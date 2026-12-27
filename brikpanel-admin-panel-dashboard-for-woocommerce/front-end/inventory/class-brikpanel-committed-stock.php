<?php
/**
 * Committed stock: units that are sold but still on the shelf.
 *
 * WooCommerce takes a unit out of a product's stock the moment an order is
 * paid or put on hold, and remembers on the order line how many it took
 * (`_reduced_stock`). Its stock quantity is therefore what can still be sold;
 * the units of orders that have not left yet are on the shelf, but no screen
 * says so. This class adds them up again:
 *
 *   Available = WooCommerce's stock quantity
 *   Committed = units of open orders that have not left the shelf
 *   On hand   = Available + Committed
 *
 * Nothing is stored or kept in step: a new order, a shipped one, a cancelled
 * one and a refund all move these numbers by themselves, because the order's
 * status and the order line change.
 *
 * One line gives max( 0, min( taken, ordered - refunded - shipped ) ):
 *   - taken: `_reduced_stock`. WooCommerce lowers it when a refund puts units
 *     back and deletes it when a cancelled order gives them all back.
 *   - refunded: units refunded without putting them back. They will not be
 *     shipped, so they are not committed any more.
 *   - shipped: units sent with a partial shipment, where the store uses
 *     WooCommerce's own order fulfillments.
 * Ordered, refunded and shipped count sales; a pack of 5 takes 5 units per sale
 * (includes/brikpanel-pack-sizes.php), so they are turned into units first.
 *
 * The units belong to whoever counts the stock: the variation, or the product
 * when the variation sells from the product's shared stock
 * (WC_Product::get_stock_managed_by_id()).
 *
 * Read in small steps (500 orders at a time, through the indexes both order
 * stores have), so memory stays flat. The cost follows the number of open
 * orders, not the size of the store: 17 ms with 390 open orders.
 * Above SLOW_LINES open lines the totals are kept for CACHE_TTL.
 *
 * @package BrikPanel
 * @since   3.3.73
 */

defined( 'ABSPATH' ) || exit;

if ( ! class_exists( 'Brikpanel_Committed_Stock' ) ) {

	class Brikpanel_Committed_Stock {

		/** The merchant's own list of statuses; no row means the automatic list. */
		const OPTION = 'brikpanel_inventory_open_statuses';

		/** Totals of a store with very many open order lines. */
		const CACHE     = 'brikpanel_committed_stock';
		const CACHE_TTL = 300;

		/** From this many open order lines on, the totals are kept for CACHE_TTL. */
		const SLOW_LINES = 5000;

		/** Orders read per step. */
		const BATCH = 500;

		/** An open order older than this many days is probably a forgotten one. */
		const OLD_DAYS = 30;

		/** @var array|null This request's totals: [ 'time' => int, 'owners' => array ]. */
		private static $memo = null;

		/** Forget what this request remembered (tests, a changed setting). */
		public static function flush() {
			self::$memo = null;
			delete_transient( self::CACHE );
		}

		// =====================================================================
		// WHICH ORDERS STILL HOLD STOCK
		// =====================================================================

		/**
		 * The statuses whose orders are still on the shelf.
		 *
		 * @return string[] With the wc- prefix.
		 */
		public static function statuses() {
			$stored = get_option( self::OPTION, null );
			$list   = is_array( $stored ) ? brikpanel_normalise_statuses( $stored, array() ) : array();
			if ( ! $list ) {
				$list = self::auto_statuses();
			}

			/**
			 * The order statuses whose units count as sold but not shipped yet.
			 *
			 * @since 3.3.73
			 *
			 * @param string[] $list Statuses with the wc- prefix.
			 */
			$list = apply_filters( 'brikpanel_inventory_open_statuses', $list );
			return is_array( $list ) ? brikpanel_normalise_statuses( $list, array() ) : array();
		}

		/**
		 * The automatic list: Processing, On hold and every status of the store's
		 * own whose name says neither that the order has left nor that it is over.
		 * A status BrikPanel cannot read stays in: the units were taken from
		 * stock and nothing says they are gone.
		 *
		 * @return string[] With the wc- prefix.
		 */
		public static function auto_statuses() {
			$out  = array();
			$over = array(
				'wc-pending',
				'wc-completed',
				'wc-cancelled',
				'wc-refunded',
				'wc-failed',
				'wc-checkout-draft',
				'wc-return-draft',
			);
			$all  = function_exists( 'wc_get_order_statuses' ) ? (array) wc_get_order_statuses() : array();
			foreach ( $all as $status => $label ) {
				$status = (string) $status;
				if ( in_array( $status, $over, true ) ) {
					continue;
				}
				if ( 'wc-processing' === $status || 'wc-on-hold' === $status || self::name_means_on_shelf( $status, $label ) ) {
					$out[] = $status;
				}
			}
			return $out;
		}

		/**
		 * Whether a status name leaves the goods on the shelf.
		 *
		 * brikpanel_status_name_means_shipped() is too wide for this: it is about
		 * sales, so "Packed", "Ready to ship" and "Partially shipped" are shipped
		 * to it. Here a name must say that the parcel is gone (shipped, on its
		 * way, delivered, collected) or that the order is over (returned,
		 * cancelled, refunded), and a word that says it still waits (ready,
		 * awaiting, packed, partly, not) wins over both.
		 *
		 * @param string $status Status, with or without the wc- prefix.
		 * @param string $label  Its name.
		 * @return bool
		 */
		public static function name_means_on_shelf( $status, $label ) {
			$slug = preg_replace( '/^wc-/', '', (string) $status );
			$text = ' ' . brikpanel_status_fold_text( $slug ) . ' ' . brikpanel_status_fold_text( $label ) . ' ';

			$waits = array(
				// English.
				'\bready\b', '\bawait', '\bwaiting\b', '\bto be\b', '\bto (?:ship|send|dispatch|deliver|collect|fulfil)', '\bpartial', '\bpartly\b',
				'\bnot\b', '\bun(?:shipped|delivered|sent|fulfil)', '\bprepar', '\bpack(?:ed|ing|aging)\b', '\bpick(?:ing)?\b', '\bprocessing\b', '\bbackorder',
				'\bproduction\b', '\bprinting\b', '\bscheduled\b', '\bpre ?order',
				// Turkish.
				'\bhazir', '\bbekl', '\bkismi', '\bkismen\b', '\bparcali\b', '\w*m[ae]di\b', '\bpaketle', '\bdegil\b', '\b\w+(?:ecek|acak)\b', '\buretim',
				// German.
				'\bbereit', '\babholbereit', '\bteilweise', '\bteil(?:lieferung|versand)', '\bnicht\b', '\bwarte', '\bverpackt', '\bvorbereit', '\bin bearbeitung\b', '\bvorbestell',
				// French.
				'\bpret', '\bpartiel', '\ben attente\b', '\bnon\b', '\bpas\b', '\ba (?:expedier|envoyer|livrer)\b', '\bpreparation\b', '\bemball',
				// Spanish and Portuguese.
				'\blisto', '\bparcial', '\bpendiente', '\bpendente', '\bno\b', '\bnao\b', '\bpor (?:enviar|entregar)\b', '\bpara (?:enviar|envio|entregar)\b', '\bpreparando', '\bpreparacion', '\bpreparacao',
				'\bempaquetad', '\bembalad', '\bpronto', '\baguard', '\bsepara',
				// Italian.
				'\bparzial', '\bin attesa\b', '\bda (?:spedire|consegnare)\b', '\bpreparazione', '\bimballat',
				// Dutch.
				'\bklaar', '\bgedeelt', '\bwacht', '\bniet\b', '\bte verzenden\b', '\bvoorbereid', '\bingepakt', '\bverpakt',
				// Polish.
				'\bgotow', '\bczesciow', '\boczek', '\bnie\b', '\bdo (?:wysylki|wyslania|odbioru)\b', '\bprzygotow', '\bspakowan', '\bpakowan',
				// Russian.
				'готов', 'частичн', 'ожида', '(?:^|\s)не(?:\s|$)', 'к отправке', 'подготов', 'собира', 'упаков',
				// Arabic.
				'جاهز', 'جزئي', 'انتظار', 'تجهيز', 'تحضير', '(?:^|\s)(?:لم|غير)\s',
			);

			$gone = array(
				// English: left, arrived, over.
				'\bshipped\b', '\bsent\b', '\bdispatched\b', '\bdelivered\b', '\bin ?transit\b', '\bout for delivery\b', '\bon (?:the|its) way\b', '\bpicked up\b', '\bcollected\b',
				'\bhanded over\b', '\bfulfilled\b', '\bcompleted?\b', '\bfinished\b', '\bclosed\b', '\barchived\b', '\bdone\b',
				'\brefund', '\breturn', '\bcancel', '\bfail', '\breject', '\bdeclin', '\blost\b', '\bfraud\b', '\bspam\b', '\bvoid\b', '\bchargeback',
				// Turkish.
				'\bkargoda\b', '\bkargolandi', '\bkargoya (?:verildi|teslim)', '\bgonderildi', '\bsevk ?edildi', '\byolda\b', '\bdagitim', '\bteslim (?:edildi|alindi)', '\bkuryede\b',
				'\btamamlandi', '\bkapandi', '\biade', '\biptal', '\breddedildi', '\bkayip', '\bdondu\b',
				// German.
				'\bversendet', '\bversandt', '\bverschickt', '\bzugestellt', '\b(?:aus)?geliefert', '\bunterwegs', '\babgeholt', '\babgeschlossen', '\bretour', '\bstorn', '\berstattet', '\bzuruck',
				// French.
				'\bexpedi', '\blivre', '\ben (?:transit|livraison|cours de livraison)\b', '\benvoye', '\bretire', '\btermine', '\bretourne', '\bannul', '\brembours',
				// Spanish and Portuguese.
				'\benviad', '\bentregad', '\bentregue', '\ben camino\b', '\ba caminho\b', '\be[nm] transito\b', '\bdespachad', '\brecogid', '\bretirad', '\bcompletad', '\bconcluid', '\bfinaliz',
				'\bdevuel', '\bdevolv', '\bdevoluc', '\bcancelad', '\banulad', '\breembols',
				// Italian.
				'\bspedit', '\bconsegnat', '\bin transito\b', '\britirat', '\bevas', '\bcompletat', '\breso\b', '\brestituit', '\bannullat', '\brimbors',
				// Dutch.
				'\bverzonden', '\bverstuurd', '\bgeleverd', '\bbezorgd', '\bonderweg', '\b(?:af|op)gehaald', '\bvoltooid', '\bretour', '\bgeannuleerd', '\bterugbetaald',
				// Polish.
				'\bwyslan', '\bdostarcz', '\bdoreczon', '\bw drodze\b', '\bodebran', '\bnadan', '\bzrealizow', '\bzakoncz', '\bzwroc', '\bzwrot', '\banulow',
				// Russian.
				'отправлен', 'доставлен', 'в пути', 'передан', 'выдан', 'получен', 'заверш', 'выполнен', 'возвра', 'отмен',
				// Arabic.
				'تم (?:الشحن|شحن|التوصيل|التسليم|الارسال|الإرسال)', 'في الطريق', 'مكتمل', 'ملغ', 'مرتجع', 'استرداد', 'استرجاع',
			);

			if ( preg_match( '/(?:' . implode( '|', $waits ) . ')/iu', $text ) ) {
				// "Not delivered" waits, "returned, not refunded" does not: a
				// name that is over stays over whatever else it says.
				return ! preg_match( '/(?:\brefunded\b|\breturned\b|\bcancel|\biade\b|\biade edildi|\biptal|\bretour|\bstorn|\brembours|\breembols|\brimbors|возвра|отмен)/iu', $text );
			}
			return ! preg_match( '/(?:' . implode( '|', $gone ) . ')/iu', $text );
		}

		// =====================================================================
		// TOTALS
		// =====================================================================

		/**
		 * Committed units and orders of every product or variation that has any.
		 *
		 * @param bool $fresh Count again even when kept totals are still valid.
		 * @return array<int, array{units:float, orders:int}> Keyed by the ID of
		 *         the product or variation that counts the stock.
		 */
		public static function totals( $fresh = false ) {
			if ( null !== self::$memo && ! $fresh ) {
				return self::$memo['owners'];
			}
			$statuses = self::statuses();
			$sig      = md5( implode( ',', $statuses ) );
			if ( ! $fresh ) {
				$kept = get_transient( self::CACHE );
				if ( is_array( $kept ) && isset( $kept['sig'], $kept['time'], $kept['owners'] ) && $sig === $kept['sig'] && is_array( $kept['owners'] ) ) {
					self::$memo = array(
						'time'   => (int) $kept['time'],
						'owners' => $kept['owners'],
					);
					return self::$memo['owners'];
				}
			}

			$lines  = 0;
			$items  = array();
			$orders = array();
			self::walk(
				$statuses,
				0,
				static function ( $product_id, $variation_id, $order_id, $units ) use ( &$lines, &$items, &$orders ) {
					++$lines;
					$key = $product_id . ':' . $variation_id;
					if ( ! isset( $items[ $key ] ) ) {
						$items[ $key ]  = 0.0;
						$orders[ $key ] = array();
					}
					$items[ $key ]              += $units;
					$orders[ $key ][ $order_id ] = true;
				}
			);

			$owner_of = self::owners( array_keys( $items ) );
			$sets     = array();
			$owners   = array();
			foreach ( $items as $key => $units ) {
				$owner = isset( $owner_of[ $key ] ) ? $owner_of[ $key ] : 0;
				if ( ! $owner ) {
					continue;
				}
				$owners[ $owner ] = ( isset( $owners[ $owner ] ) ? $owners[ $owner ] : 0.0 ) + $units;
				$sets[ $owner ]   = isset( $sets[ $owner ] ) ? $sets[ $owner ] + $orders[ $key ] : $orders[ $key ];
			}
			foreach ( $owners as $owner => $units ) {
				$owners[ $owner ] = array(
					'units'  => $units,
					'orders' => count( $sets[ $owner ] ),
				);
			}

			if ( $lines >= self::slow_lines() ) {
				$now = time();
				set_transient(
					self::CACHE,
					array(
						'sig'    => $sig,
						'time'   => $now,
						'owners' => $owners,
					),
					self::CACHE_TTL
				);
				self::$memo = array( 'time' => $now, 'owners' => $owners );
			} else {
				self::$memo = array( 'time' => 0, 'owners' => $owners );
			}
			return $owners;
		}

		/**
		 * When the totals of this request were counted.
		 *
		 * @return int Unix time of kept totals, 0 when they are from this moment.
		 */
		public static function counted_at() {
			return null === self::$memo ? 0 : (int) self::$memo['time'];
		}

		/**
		 * Committed units of one product or variation that counts its own stock.
		 *
		 * @param int $owner_id Product or variation ID.
		 * @return float
		 */
		public static function units( $owner_id ) {
			$totals = self::totals();
			$owner_id = (int) $owner_id;
			return isset( $totals[ $owner_id ] ) ? (float) $totals[ $owner_id ]['units'] : 0.0;
		}

		/** @return int From this many open order lines on, totals are kept. */
		private static function slow_lines() {
			/**
			 * How many open order lines a store may have before its committed
			 * totals are kept for five minutes instead of counted every time.
			 *
			 * @since 3.3.73
			 *
			 * @param int $lines Default 5000.
			 */
			return max( 1, (int) apply_filters( 'brikpanel_inventory_slow_lines', self::SLOW_LINES ) );
		}

		/**
		 * The open orders that hold units of one product or variation, oldest
		 * first: the ones to pack first, and the ones somebody forgot to complete.
		 *
		 * @param int $owner_id Product or variation that counts the stock.
		 * @return array<int, float> Order ID => units.
		 */
		public static function orders_of( $owner_id ) {
			$owner_id = (int) $owner_id;
			$post     = $owner_id > 0 ? get_post( $owner_id ) : null;
			if ( ! $post ) {
				return array();
			}
			$product_id = 'product_variation' === $post->post_type ? (int) $post->post_parent : $owner_id;
			$found      = array();
			self::walk(
				self::statuses(),
				$product_id,
				static function ( $line_product, $variation_id, $order_id, $units ) use ( &$found ) {
					$found[] = array( $line_product . ':' . $variation_id, $order_id, $units );
				}
			);
			$owner_of = self::owners( array_unique( array_column( $found, 0 ) ) );
			$out      = array();
			foreach ( $found as $line ) {
				if ( isset( $owner_of[ $line[0] ] ) && $owner_id === $owner_of[ $line[0] ] ) {
					$out[ $line[1] ] = ( isset( $out[ $line[1] ] ) ? $out[ $line[1] ] : 0.0 ) + $line[2];
				}
			}
			ksort( $out );
			return $out;
		}

		// =====================================================================
		// READING THE ORDERS
		// =====================================================================

		/**
		 * Calls $each( product ID, variation ID, order ID, units ) for every open
		 * order line that still holds units, a batch of orders at a time.
		 *
		 * @param string[] $statuses   Statuses with the wc- prefix.
		 * @param int      $product_id Only lines of this product (its variations included), or 0.
		 * @param callable $each       Receives one line.
		 */
		private static function walk( array $statuses, $product_id, $each ) {
			if ( ! $statuses ) {
				return;
			}
			$last = 0;
			do {
				$orders = self::next_orders( $statuses, $last );
				if ( ! $orders ) {
					return;
				}
				$last = end( $orders );
				self::read_batch( $orders, (int) $product_id, $each );
			} while ( count( $orders ) === self::BATCH );
		}

		/**
		 * The next step of open orders, by ID.
		 *
		 * @param string[] $statuses Statuses with the wc- prefix.
		 * @param int      $after    Highest order ID of the step before.
		 * @return int[]
		 */
		private static function next_orders( array $statuses, $after ) {
			global $wpdb;
			$values = array_merge( $statuses, array( (int) $after, self::BATCH ) );
			if ( brikpanel_wc_hpos_enabled() ) {
				$ids = $wpdb->get_col(
					$wpdb->prepare(
						"SELECT id FROM {$wpdb->prefix}wc_orders
						 WHERE type = 'shop_order' AND status IN (" . implode( ',', array_fill( 0, count( $statuses ), '%s' ) ) . ') AND id > %d
						 ORDER BY id ASC LIMIT %d',
						$values
					)
				);
			} else {
				$ids = $wpdb->get_col(
					$wpdb->prepare(
						"SELECT ID FROM {$wpdb->posts}
						 WHERE post_type = 'shop_order' AND post_status IN (" . implode( ',', array_fill( 0, count( $statuses ), '%s' ) ) . ') AND ID > %d
						 ORDER BY ID ASC LIMIT %d',
						$values
					)
				);
			}
			return array_map( 'intval', (array) $ids );
		}

		/**
		 * One batch of orders: its lines, what was refunded, what was sent.
		 *
		 * @param int[]    $orders     Order IDs.
		 * @param int      $product_id See walk().
		 * @param callable $each       See walk().
		 */
		private static function read_batch( array $orders, $product_id, $each ) {
			global $wpdb;

			// Lines WooCommerce took stock for. A line it never did (stock not
			// counted, an imported order) has nothing to give back either.
			$rows  = $wpdb->get_results(
				$wpdb->prepare(
					"SELECT i.order_item_id, i.order_id, r.meta_value
					 FROM {$wpdb->prefix}woocommerce_order_items i
					 INNER JOIN {$wpdb->prefix}woocommerce_order_itemmeta r ON r.order_item_id = i.order_item_id AND r.meta_key = '_reduced_stock'
					 WHERE i.order_item_type = 'line_item' AND i.order_id IN (" . implode( ',', array_fill( 0, count( $orders ), '%d' ) ) . ")
					   AND ( 0 = %d OR EXISTS (
							SELECT 1 FROM {$wpdb->prefix}woocommerce_order_itemmeta p
							WHERE p.order_item_id = i.order_item_id AND p.meta_key = '_product_id' AND p.meta_value = %s
					   ) )
					 ORDER BY r.meta_id ASC",
					array_merge( $orders, array( $product_id, (string) $product_id ) )
				),
				ARRAY_N
			);
			$lines = array();
			foreach ( (array) $rows as $row ) {
				$item = (int) $row[0];
				// A meta key stored twice counts once, by its first row, as
				// WordPress and WooCommerce read it.
				if ( ! isset( $lines[ $item ] ) && (float) $row[2] > 0 ) {
					$lines[ $item ] = array(
						'order'  => (int) $row[1],
						'taken'  => (float) $row[2],
						'meta'   => array(),
						'closed' => 0.0,
					);
				}
			}
			if ( ! $lines ) {
				return;
			}

			foreach ( array_chunk( array_keys( $lines ), 1000 ) as $chunk ) {
				$found = $wpdb->get_results(
					$wpdb->prepare(
						"SELECT order_item_id, meta_key, meta_value FROM {$wpdb->prefix}woocommerce_order_itemmeta
						 WHERE order_item_id IN (" . implode( ',', array_fill( 0, count( $chunk ), '%d' ) ) . ")
						   AND meta_key IN ('_qty', '_product_id', '_variation_id', '_brikpanel_pack_units')
						 ORDER BY meta_id ASC",
						$chunk
					),
					ARRAY_N
				);
				foreach ( (array) $found as $row ) {
					$item = (int) $row[0];
					if ( ! isset( $lines[ $item ]['meta'][ $row[1] ] ) ) {
						$lines[ $item ]['meta'][ $row[1] ] = $row[2];
					}
				}
			}

			foreach ( self::refunded( $orders ) as $item => $qty ) {
				if ( isset( $lines[ $item ] ) ) {
					$lines[ $item ]['closed'] += $qty;
				}
			}
			foreach ( self::shipped( $orders ) as $item => $qty ) {
				if ( isset( $lines[ $item ] ) ) {
					$lines[ $item ]['closed'] += $qty;
				}
			}

			foreach ( $lines as $line ) {
				$pack  = isset( $line['meta']['_brikpanel_pack_units'] ) ? max( 1, (int) $line['meta']['_brikpanel_pack_units'] ) : 1;
				$sold  = isset( $line['meta']['_qty'] ) ? (float) $line['meta']['_qty'] : $line['taken'] / $pack;
				$units = max( 0.0, min( $line['taken'], ( $sold - $line['closed'] ) * $pack ) );
				$pid   = isset( $line['meta']['_product_id'] ) ? (int) $line['meta']['_product_id'] : 0;
				if ( $units > 0 && $pid > 0 ) {
					$each( $pid, isset( $line['meta']['_variation_id'] ) ? (int) $line['meta']['_variation_id'] : 0, $line['order'], $units );
				}
			}
		}

		/**
		 * Quantities refunded on the lines of these orders, put back in stock or
		 * not (WooCommerce keeps them as negative quantities on the refund's own
		 * lines, which name the line they belong to).
		 *
		 * @param int[] $orders Order IDs.
		 * @return array<int, float> Order line ID => quantity.
		 */
		private static function refunded( array $orders ) {
			global $wpdb;
			if ( brikpanel_wc_hpos_enabled() ) {
				$refunds = $wpdb->get_col(
					$wpdb->prepare(
						"SELECT id FROM {$wpdb->prefix}wc_orders WHERE type = 'shop_order_refund' AND parent_order_id IN (" . implode( ',', array_fill( 0, count( $orders ), '%d' ) ) . ')',
						$orders
					)
				);
			} else {
				$refunds = $wpdb->get_col(
					$wpdb->prepare(
						"SELECT ID FROM {$wpdb->posts} WHERE post_type = 'shop_order_refund' AND post_parent IN (" . implode( ',', array_fill( 0, count( $orders ), '%d' ) ) . ')',
						$orders
					)
				);
			}
			$out = array();
			foreach ( array_chunk( array_map( 'intval', (array) $refunds ), 1000 ) as $chunk ) {
				// Two columns called meta_value would become one: wpdb keys a row
				// by column name before it numbers it.
				$rows = $wpdb->get_results(
					$wpdb->prepare(
						"SELECT im.meta_value AS item, qm.meta_value AS qty
						 FROM {$wpdb->prefix}woocommerce_order_items ri
						 INNER JOIN {$wpdb->prefix}woocommerce_order_itemmeta im ON im.order_item_id = ri.order_item_id AND im.meta_key = '_refunded_item_id'
						 INNER JOIN {$wpdb->prefix}woocommerce_order_itemmeta qm ON qm.order_item_id = ri.order_item_id AND qm.meta_key = '_qty'
						 WHERE ri.order_item_type = 'line_item' AND ri.order_id IN (" . implode( ',', array_fill( 0, count( $chunk ), '%d' ) ) . ')',
						$chunk
					),
					ARRAY_N
				);
				foreach ( (array) $rows as $row ) {
					$item         = (int) $row[0];
					$out[ $item ] = ( isset( $out[ $item ] ) ? $out[ $item ] : 0.0 ) + abs( (float) $row[1] );
				}
			}
			return $out;
		}

		/**
		 * Quantities already sent with a partial shipment, on stores that use
		 * WooCommerce's own order fulfillments (10.1, off by default).
		 *
		 * @param int[] $orders Order IDs.
		 * @return array<int, float> Order line ID => quantity.
		 */
		private static function shipped( array $orders ) {
			global $wpdb;
			if ( 'yes' !== get_option( 'woocommerce_feature_fulfillments_enabled', 'no' ) || ! self::fulfillments_table() ) {
				return array();
			}
			$rows = $wpdb->get_col(
				$wpdb->prepare(
					"SELECT m.meta_value
					 FROM {$wpdb->prefix}wc_order_fulfillments f
					 INNER JOIN {$wpdb->prefix}wc_order_fulfillment_meta m ON m.fulfillment_id = f.fulfillment_id AND m.meta_key = '_items' AND m.date_deleted IS NULL
					 WHERE f.entity_type = 'WC_Order' AND f.is_fulfilled = 1 AND f.date_deleted IS NULL
					   AND f.entity_id IN (" . implode( ',', array_fill( 0, count( $orders ), '%d' ) ) . ')',
					$orders
				)
			);
			$out = array();
			foreach ( (array) $rows as $json ) {
				foreach ( (array) json_decode( (string) $json, true ) as $line ) {
					if ( is_array( $line ) && isset( $line['item_id'], $line['qty'] ) ) {
						$item         = (int) $line['item_id'];
						$out[ $item ] = ( isset( $out[ $item ] ) ? $out[ $item ] : 0.0 ) + max( 0.0, (float) $line['qty'] );
					}
				}
			}
			return $out;
		}

		/** @return bool Whether WooCommerce created its fulfillments table here. */
		private static function fulfillments_table() {
			global $wpdb;
			static $known = array();
			$table = $wpdb->prefix . 'wc_order_fulfillments';
			if ( ! isset( $known[ $table ] ) ) {
				$known[ $table ] = $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );
			}
			return $known[ $table ];
		}

		/**
		 * Who counts the stock of each "product:variation" pair: the variation
		 * when it counts its own, else the product. Pairs whose product or
		 * variation no longer exists are left out (WooCommerce cannot give their
		 * units back either).
		 *
		 * @param string[] $pairs "product ID:variation ID", variation 0 for none.
		 * @return array<string, int> Pair => product or variation ID.
		 */
		private static function owners( array $pairs ) {
			global $wpdb;
			$ids = array();
			foreach ( $pairs as $pair ) {
				list( $pid, $vid ) = array_map( 'intval', explode( ':', $pair ) );
				$ids[ $pid ]       = true;
				if ( $vid ) {
					$ids[ $vid ] = true;
				}
			}
			$own = array();
			foreach ( array_chunk( array_keys( $ids ), 1000 ) as $chunk ) {
				$found = $wpdb->get_results(
					$wpdb->prepare(
						"SELECT p.ID, ( SELECT m.meta_value FROM {$wpdb->postmeta} m WHERE m.post_id = p.ID AND m.meta_key = '_manage_stock' ORDER BY m.meta_id ASC LIMIT 1 ) AS own
						 FROM {$wpdb->posts} p
						 WHERE p.post_type IN ('product', 'product_variation') AND p.ID IN (" . implode( ',', array_fill( 0, count( $chunk ), '%d' ) ) . ')',
						$chunk
					),
					ARRAY_N
				);
				foreach ( (array) $found as $row ) {
					$own[ (int) $row[0] ] = 'yes' === $row[1];
				}
			}
			$out = array();
			foreach ( $pairs as $pair ) {
				list( $pid, $vid ) = array_map( 'intval', explode( ':', $pair ) );
				if ( ! isset( $own[ $pid ] ) || ( $vid && ! isset( $own[ $vid ] ) ) ) {
					continue;
				}
				$out[ $pair ] = ( $vid && $own[ $vid ] ) ? $vid : $pid;
			}
			return $out;
		}
	}
}
