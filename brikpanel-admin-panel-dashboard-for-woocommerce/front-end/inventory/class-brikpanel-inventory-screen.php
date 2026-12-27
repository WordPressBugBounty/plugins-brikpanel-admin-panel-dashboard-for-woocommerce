<?php
/**
 * The Products > Inventory page and its requests.
 *
 * One row per product or variation that counts its own stock; a product whose
 * variations sell from one shared stock is one row. What is listed, searched
 * and sorted comes from WooCommerce's product lookup table (the index
 * WooCommerce's own screens use); the numbers of the rows on screen come from
 * the products themselves.
 *
 * A change is saved as a difference, not as a number: On hand 150 counted as
 * 148 takes 2 off the stock. An order placed while the page was open keeps its
 * units that way, which a plain "set to" would give back to the shop. Changing
 * On hand or Available moves the other one by the same amount; Committed only
 * moves with the orders.
 *
 * Seeing the page needs manage_woocommerce, changing a row also needs the right
 * to edit that product.
 *
 * @package BrikPanel
 * @since   3.3.73
 */

defined( 'ABSPATH' ) || exit;

if ( ! class_exists( 'Brikpanel_Inventory_Screen' ) ) {

	class Brikpanel_Inventory_Screen {

		const PAGE  = 'brikpanel-inventory';
		const NONCE = 'brikpanel_inventory';

		/** Rows per page. */
		const PER_PAGE = 50;

		/** Changes one request saves; the script sends more in turns. */
		const MAX_CHANGES = 50;

		/** Orders the window behind a Committed number lists. */
		const MAX_ORDERS = 50;

		/** Hooks (wp-admin only). */
		public static function init() {
			// Before Products > Stock history (60).
			add_action( 'admin_menu', array( __CLASS__, 'register_page' ), 59 );
			add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
			add_action( 'wp_ajax_brikpanel_inv_list', array( __CLASS__, 'ajax_list' ) );
			add_action( 'wp_ajax_brikpanel_inv_save', array( __CLASS__, 'ajax_save' ) );
			add_action( 'wp_ajax_brikpanel_inv_orders', array( __CLASS__, 'ajax_orders' ) );
			add_action( 'wp_ajax_brikpanel_inv_note', array( __CLASS__, 'ajax_note' ) );
		}

		/** @return bool Whether the current user may see the page. */
		public static function can_view() {
			return current_user_can( 'manage_woocommerce' );
		}

		/** @return string The page's address. */
		public static function url( array $args = array() ) {
			return add_query_arg( array_merge( array( 'page' => self::PAGE ), $args ), admin_url( 'admin.php' ) );
		}

		/** @return bool Whether WooCommerce counts stock at all on this store. */
		private static function store_counts_stock() {
			return 'yes' === get_option( 'woocommerce_manage_stock', 'yes' );
		}

		/** Products > Inventory. */
		public static function register_page() {
			add_submenu_page(
				'edit.php?post_type=product',
				__( 'Inventory', 'brikpanel' ),
				__( 'Inventory', 'brikpanel' ),
				'manage_woocommerce',
				self::PAGE,
				array( __CLASS__, 'render_page' )
			);
		}

		// =====================================================================
		// ASSETS
		// =====================================================================

		/**
		 * The page's script and style.
		 *
		 * @param string $hook Admin page hook.
		 */
		public static function enqueue( $hook ) {
			if ( false === strpos( (string) $hook, self::PAGE ) || ! self::can_view() ) {
				return;
			}
			$base = BRIKPANEL_URL . 'front-end/inventory/';
			$path = BRIKPANEL_PATH . 'front-end/inventory/';
			$ver  = static function ( $file ) use ( $path ) {
				return file_exists( $path . $file ) ? (string) filemtime( $path . $file ) : BRIKPANEL_VERSION;
			};
			wp_enqueue_style(
				'brikpanel-inventory',
				$base . 'brikpanel-inventory.css',
				array_merge( brikpanel_fit_table_dep( 'style' ), brikpanel_narrow_deps( array( 'ui', 'scroll_strip', 'snack' ), 'style' ) ),
				$ver( 'brikpanel-inventory.css' )
			);
			wp_enqueue_script(
				'brikpanel-inventory',
				$base . 'brikpanel-inventory.js',
				array_merge( brikpanel_fit_table_dep(), brikpanel_narrow_deps( array( 'scroll_strip', 'snack', 'format' ) ) ),
				$ver( 'brikpanel-inventory.js' ),
				true
			);

			$nonce = wp_create_nonce( self::NONCE );
			$start = self::start_state();
			wp_localize_script(
				'brikpanel-inventory',
				'brikpanelInventory',
				array(
					'ajax_url' => admin_url( 'admin-ajax.php' ),
					'nonce'    => $nonce,
					'start'    => $start,
					'decimals' => self::decimals_allowed(),
					'batch'    => self::MAX_CHANGES,
					'i18n'     => self::i18n(),
				)
			);
			// The first rows are asked for from the top of the page (3.3.61),
			// with exactly the fields the script starts with.
			if ( function_exists( 'brikpanel_first_data' ) && self::store_counts_stock() ) {
				brikpanel_first_data(
					'brikpanel_inv_list',
					$start,
					array(
						'nonce'       => $nonce,
						'nonce_field' => 'nonce',
					)
				);
			}
		}

		/**
		 * What the address asks for: the same for the script and the early request.
		 *
		 * @return array{tab:string,s:string,sort:string,dir:string,paged:string,product:string}
		 */
		private static function start_state() {
			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only view state of the page.
			$query = self::read_query( map_deep( wp_unslash( $_GET ), 'sanitize_text_field' ) );
			return array(
				'tab'     => $query['tab'],
				's'       => $query['s'],
				'sort'    => $query['sort'],
				'dir'     => $query['dir'],
				'paged'   => (string) $query['paged'],
				'product' => $query['product'] ? (string) $query['product'] : '',
			);
		}

		/** @return bool Whether this store counts fractions (a filter of WooCommerce's). */
		private static function decimals_allowed() {
			return 0.5 === (float) wc_stock_amount( 0.5 );
		}

		/**
		 * Every text the script shows.
		 *
		 * @return array
		 */
		private static function i18n() {
			return array(
				'loading'       => __( 'Loading…', 'brikpanel' ),
				'error'         => __( 'The list could not be loaded. Please try again.', 'brikpanel' ),
				'save_error'    => __( 'The changes could not be saved. Please try again.', 'brikpanel' ),
				'empty'         => __( 'None of your products count their stock yet. Turn on stock tracking on a product and it appears here.', 'brikpanel' ),
				'empty_filter'  => __( 'No products match.', 'brikpanel' ),
				'empty_open'    => __( 'Nothing is waiting to be shipped.', 'brikpanel' ),
				'empty_low'     => __( 'Nothing is running low.', 'brikpanel' ),
				'empty_out'     => __( 'Nothing is out of stock.', 'brikpanel' ),
				/* translators: 1: first row, 2: last row, 3: number of rows. */
				'range'         => __( '%1$s-%2$s of %3$s', 'brikpanel' ),
				/* translators: %s: product name. */
				'on_hand_of'    => __( 'On hand: %s', 'brikpanel' ),
				/* translators: %s: product name. */
				'available_of'  => __( 'Available: %s', 'brikpanel' ),
				/* translators: %s: product name. */
				'orders_of'     => __( 'Orders waiting to be shipped: %s', 'brikpanel' ),
				'unsaved'       => brikpanel_js_plural(
					/* translators: %s: number of products. */
					_n_noop( '%s unsaved change', '%s unsaved changes', 'brikpanel' )
				),
				'saving'        => __( 'Saving…', 'brikpanel' ),
				'save'          => __( 'Save', 'brikpanel' ),
				'saved'         => __( 'Stock saved.', 'brikpanel' ),
				'leave'         => __( 'You have unsaved changes.', 'brikpanel' ),
				'below_zero'    => __( 'On hand cannot be below zero.', 'brikpanel' ),
				'orders_title'  => __( 'Waiting to be shipped', 'brikpanel' ),
				'orders_empty'  => __( 'No order is waiting for this product any more. Reload the page to see the new numbers.', 'brikpanel' ),
				'close'         => __( 'Close', 'brikpanel' ),
			);
		}

		// =====================================================================
		// PAGE
		// =====================================================================

		/** Products > Inventory. */
		public static function render_page() {
			if ( ! self::can_view() ) {
				wp_die( esc_html__( 'Sorry, you are not allowed to see the inventory.', 'brikpanel' ), 403 );
			}
			$start = self::start_state();
			$tabs  = array(
				'all'       => __( 'All', 'brikpanel' ),
				'committed' => _x( 'Committed', 'inventory: sold but not shipped yet', 'brikpanel' ),
				'low'       => __( 'Low stock', 'brikpanel' ),
				'out'       => __( 'Out of stock', 'brikpanel' ),
			);
			$heads = array(
				'name'      => __( 'Product', 'brikpanel' ),
				'sku'       => __( 'SKU', 'brikpanel' ),
				'on_hand'   => _x( 'On hand', 'inventory: units on the shelf', 'brikpanel' ),
				'committed' => _x( 'Committed', 'inventory: sold but not shipped yet', 'brikpanel' ),
				'available' => _x( 'Available', 'inventory: units that can still be sold', 'brikpanel' ),
			);
			?>
			<div class="wrap brikpanel-inv brikpanel-shell__page" id="brikpanel-inventory">
				<div class="brikpanel-inv-header">
					<div class="brikpanel-inv-header__text">
						<h1><?php esc_html_e( 'Inventory', 'brikpanel' ); ?></h1>
						<p class="brikpanel-inv-subtitle"><?php esc_html_e( 'On hand is what is on your shelves. Committed is sold but not shipped yet. Available is what you can still sell.', 'brikpanel' ); ?></p>
					</div>
					<?php if ( class_exists( 'Brikpanel_Stock_History_Screen' ) && Brikpanel_Stock_History_Screen::can_view() ) : ?>
						<a class="brikpanel-btn brikpanel-btn--secondary" href="<?php echo esc_url( Brikpanel_Stock_History_Screen::url() ); ?>"><?php esc_html_e( 'Stock history', 'brikpanel' ); ?></a>
					<?php endif; ?>
				</div>
				<?php brikpanel_header_end(); ?>

				<?php if ( ! self::store_counts_stock() ) : ?>
					<div class="brikpanel-inv-card brikpanel-inv-off">
						<p><?php esc_html_e( 'WooCommerce does not count stock on this store right now, so there is nothing to show here. Turn on stock management in WooCommerce\'s product settings.', 'brikpanel' ); ?></p>
						<a class="brikpanel-btn brikpanel-btn--primary" href="<?php echo esc_url( admin_url( 'admin.php?page=wc-settings&tab=products&section=inventory' ) ); ?>"><?php esc_html_e( 'Open the setting', 'brikpanel' ); ?></a>
					</div>
				</div>
					<?php
					return;
				endif;
				?>

				<div class="brikpanel-inv-card">
					<div class="brikpanel-inv-bar">
						<div class="brikpanel-inv-tabs" data-bp-strip id="brikpanel-inv-tabs">
							<?php foreach ( $tabs as $key => $label ) : ?>
								<button type="button" class="brikpanel-inv-tab<?php echo $key === $start['tab'] ? ' is-active' : ''; ?>" data-tab="<?php echo esc_attr( $key ); ?>" aria-pressed="<?php echo $key === $start['tab'] ? 'true' : 'false'; ?>"><?php echo esc_html( $label ); ?> <span class="brikpanel-inv-count" data-count="<?php echo esc_attr( $key ); ?>"></span></button>
							<?php endforeach; ?>
						</div>
						<div class="brikpanel-inv-search">
							<label class="screen-reader-text" for="brikpanel-inv-search"><?php esc_html_e( 'Search by name or SKU', 'brikpanel' ); ?></label>
							<input type="search" class="brikpanel-control" id="brikpanel-inv-search" placeholder="<?php esc_attr_e( 'Search by name or SKU', 'brikpanel' ); ?>" value="<?php echo esc_attr( $start['s'] ); ?>" autocomplete="off" />
						</div>
					</div>
					<div class="brikpanel-inv-only" id="brikpanel-inv-only" hidden>
						<span class="brikpanel-inv-only__name"></span>
						<button type="button" class="brikpanel-btn brikpanel-btn--link" id="brikpanel-inv-all"><?php esc_html_e( 'Show all products', 'brikpanel' ); ?></button>
					</div>
					<table class="brikpanel-inv-table brikpanel-fit-table" id="brikpanel-inv-table">
						<thead>
							<tr>
								<?php foreach ( $heads as $key => $label ) : ?>
									<th scope="col" class="brikpanel-inv-th-<?php echo esc_attr( $key ); ?>"<?php echo 'sku' === $key ? '' : ' aria-sort="none"'; ?>>
										<?php if ( 'sku' === $key ) : ?>
											<?php echo esc_html( $label ); ?>
										<?php else : ?>
											<button type="button" class="brikpanel-inv-sort" data-sort="<?php echo esc_attr( $key ); ?>"><?php echo esc_html( $label ); ?><span class="brikpanel-inv-sort__mark" aria-hidden="true"></span></button>
										<?php endif; ?>
									</th>
								<?php endforeach; ?>
							</tr>
						</thead>
						<tbody id="brikpanel-inv-tbody">
							<tr class="brikpanel-inv-message"><td colspan="5"><?php esc_html_e( 'Loading…', 'brikpanel' ); ?></td></tr>
						</tbody>
					</table>
					<div class="brikpanel-inv-foot" id="brikpanel-inv-foot" hidden>
						<span class="brikpanel-inv-range" id="brikpanel-inv-range"></span>
						<span class="brikpanel-inv-pager">
							<button type="button" class="brikpanel-btn brikpanel-btn--secondary" id="brikpanel-inv-prev" disabled><?php esc_html_e( 'Previous', 'brikpanel' ); ?></button>
							<button type="button" class="brikpanel-btn brikpanel-btn--secondary" id="brikpanel-inv-next" disabled><?php esc_html_e( 'Next', 'brikpanel' ); ?></button>
						</span>
					</div>
				</div>

				<p class="brikpanel-inv-note"><?php esc_html_e( 'After counting a shelf, type what you counted under On hand: Available follows by itself. Only products that count their stock are listed.', 'brikpanel' ); ?></p>
				<p class="brikpanel-inv-note" id="brikpanel-inv-counted" hidden></p>

				<div class="brikpanel-inv-savebar" id="brikpanel-inv-savebar" role="region" aria-label="<?php esc_attr_e( 'Unsaved changes', 'brikpanel' ); ?>" hidden>
					<span class="brikpanel-inv-savebar__text" id="brikpanel-inv-unsaved" aria-live="polite"></span>
					<span class="brikpanel-inv-savebar__actions">
						<button type="button" class="brikpanel-btn brikpanel-btn--secondary" id="brikpanel-inv-discard"><?php echo esc_html_x( 'Discard', 'button: forget the unsaved changes', 'brikpanel' ); ?></button>
						<button type="button" class="brikpanel-btn brikpanel-btn--primary" id="brikpanel-inv-save"><?php esc_html_e( 'Save', 'brikpanel' ); ?></button>
					</span>
				</div>
			</div>
			<?php
		}

		// =====================================================================
		// REQUESTS
		// =====================================================================

		/**
		 * The one door every request of the page comes through: its fields, when
		 * it carries the nonce and comes from somebody who may see the page.
		 * Anything else ends here.
		 *
		 * @return array Unslashed, plain text.
		 */
		private static function request_fields() {
			check_ajax_referer( self::NONCE, 'nonce' );
			if ( ! self::can_view() ) {
				wp_send_json_error( array( 'message' => __( 'Permission denied.', 'brikpanel' ) ), 403 );
			}
			return map_deep( wp_unslash( $_POST ), 'sanitize_text_field' );
		}

		/**
		 * The list's fields, from the address or a request.
		 *
		 * @param array $fields Unslashed, plain text.
		 * @return array{tab:string,s:string,sort:string,dir:string,paged:int,product:int}
		 */
		private static function read_query( array $fields ) {
			$text = static function ( $key ) use ( $fields ) {
				return isset( $fields[ $key ] ) && is_scalar( $fields[ $key ] ) ? (string) $fields[ $key ] : '';
			};
			$tab  = $text( 'tab' );
			$sort = $text( 'sort' );
			return array(
				'tab'     => in_array( $tab, array( 'all', 'committed', 'low', 'out' ), true ) ? $tab : 'all',
				's'       => brikpanel_substr( trim( $text( 's' ) ), 0, 120 ),
				'sort'    => in_array( $sort, array( 'name', 'on_hand', 'committed', 'available' ), true ) ? $sort : 'name',
				'dir'     => 'desc' === $text( 'dir' ) ? 'desc' : 'asc',
				'paged'   => max( 1, absint( $text( 'paged' ) ) ),
				'product' => absint( $text( 'product' ) ),
			);
		}

		/** One page of rows and the tab counts. */
		public static function ajax_list() {
			wp_send_json_success( self::listing( self::read_query( self::request_fields() ) ) );
		}

		/**
		 * The list for one view.
		 *
		 * @param array $query See read_query().
		 * @return array
		 */
		public static function listing( array $query ) {
			$stock  = self::scan( $query['s'], $query['product'] );
			$totals = Brikpanel_Committed_Stock::totals();
			$sorted = self::sort_out( $stock, $totals );
			$ids    = $sorted['ids'][ $query['tab'] ];
			$total  = count( $ids );
			$pages  = max( 1, (int) ceil( $total / self::PER_PAGE ) );
			$paged  = min( $query['paged'], $pages );
			$page   = self::page_of( $ids, $stock, $totals, $query['sort'], $query['dir'], ( $paged - 1 ) * self::PER_PAGE );
			$out    = array(
				'rows'   => self::rows( $page ),
				'counts' => array_map( 'brikpanel_number', $sorted['counts'] ),
				'total'  => $total,
				'paged'  => $paged,
				'pages'  => $pages,
				'first'  => $total ? brikpanel_number( ( $paged - 1 ) * self::PER_PAGE + 1 ) : '0',
				'last'   => brikpanel_number( min( $total, $paged * self::PER_PAGE ) ),
				'of'     => brikpanel_number( $total ),
			);
			if ( $query['product'] ) {
				$only                = wc_get_product( $query['product'] );
				$out['product_name'] = $only ? brikpanel_plain_name( $only->get_name() ) : '';
			}
			$counted = Brikpanel_Committed_Stock::counted_at();
			if ( $counted ) {
				/* translators: %s: time of day. */
				$out['counted'] = sprintf( __( 'This store has very many open orders, so Committed is counted every five minutes. Last count: %s.', 'brikpanel' ), wp_date( brikpanel_time_format(), $counted ) );
			}
			return $out;
		}

		/** Saves changed rows. */
		public static function ajax_save() {
			$fields  = self::request_fields();
			$changes = isset( $fields['changes'] ) && is_string( $fields['changes'] ) ? json_decode( $fields['changes'], true ) : null;
			if ( ! is_array( $changes ) || ! $changes ) {
				wp_send_json_error( array( 'message' => __( 'Nothing to save.', 'brikpanel' ) ), 400 );
			}
			$saved    = array();
			$errors   = array();
			$products = array();
			foreach ( array_slice( $changes, 0, self::MAX_CHANGES ) as $change ) {
				$id    = is_array( $change ) && isset( $change['id'] ) ? absint( $change['id'] ) : 0;
				$delta = is_array( $change ) && isset( $change['delta'] ) && is_numeric( $change['delta'] ) ? (float) wc_stock_amount( (float) $change['delta'] ) : 0.0;
				if ( ! $id || ! $delta || abs( $delta ) > 999999999 ) {
					continue;
				}
				$done = self::change( $id, $delta );
				if ( is_wp_error( $done ) ) {
					$errors[ $id ] = $done->get_error_message();
				} else {
					$saved[]           = $id;
					$products[ $done ] = true;
				}
			}
			foreach ( array_keys( $products ) as $product_id ) {
				// A variable product follows its variations (price range, stock
				// status), a translation follows its original.
				$parent = wc_get_product( $product_id );
				if ( $parent && $parent->is_type( 'variable' ) ) {
					WC_Product_Variable::sync( $product_id );
				}
				if ( function_exists( 'brikpanel_wpml_sync_translations' ) ) {
					brikpanel_wpml_sync_translations( $product_id );
				}
			}
			$query  = self::read_query( $fields );
			$sorted = self::sort_out( self::scan( $query['s'], $query['product'] ), Brikpanel_Committed_Stock::totals() );
			wp_send_json_success(
				array(
					'saved'  => $saved,
					'errors' => (object) $errors,
					'rows'   => self::rows( array_merge( $saved, array_keys( $errors ) ) ),
					'counts' => array_map( 'brikpanel_number', $sorted['counts'] ),
				)
			);
		}

		/**
		 * Adds to or takes from one stock.
		 *
		 * @param int   $id    Product or variation that counts the stock.
		 * @param float $delta Difference, not zero.
		 * @return int|WP_Error The product's ID (a variation's parent).
		 */
		private static function change( $id, $delta ) {
			$item = wc_get_product( $id );
			if ( ! $item ) {
				return new WP_Error( 'gone', __( 'This product no longer exists.', 'brikpanel' ) );
			}
			// WooCommerce would leave the stock alone without saying so.
			if ( ! self::store_counts_stock() ) {
				return new WP_Error( 'off', __( 'WooCommerce does not count stock on this store right now.', 'brikpanel' ) );
			}
			$product_id = $item->is_type( 'variation' ) ? (int) $item->get_parent_id() : $id;
			if ( ! $product_id || ! current_user_can( 'edit_post', $product_id ) ) {
				return new WP_Error( 'denied', __( 'You are not allowed to change this product.', 'brikpanel' ) );
			}
			if ( true !== $item->get_manage_stock( 'edit' ) || $item->is_type( array( 'grouped', 'external' ) ) ) {
				return new WP_Error( 'untracked', __( 'This product no longer counts its own stock. Reload the page.', 'brikpanel' ) );
			}
			if ( function_exists( 'brikpanel_wpml_original_of' ) && brikpanel_wpml_original_of( $product_id ) ) {
				return new WP_Error( 'translation', __( 'This is a translation. Change the stock of the original product.', 'brikpanel' ) );
			}
			$on_hand = (float) $item->get_stock_quantity( 'edit' ) + Brikpanel_Committed_Stock::units( $id );
			if ( $delta < 0 && $on_hand + $delta < 0 ) {
				return new WP_Error( 'below_zero', __( 'On hand cannot be below zero.', 'brikpanel' ) );
			}
			$result = wc_update_product_stock( $item, abs( $delta ), $delta > 0 ? 'increase' : 'decrease' );
			if ( false === $result || is_wp_error( $result ) ) {
				return new WP_Error( 'failed', __( 'WooCommerce could not change this stock.', 'brikpanel' ) );
			}
			return $product_id;
		}

		/** The orders behind one Committed number. */
		public static function ajax_orders() {
			$fields = self::request_fields();
			wp_send_json_success( self::orders( isset( $fields['id'] ) && is_scalar( $fields['id'] ) ? absint( $fields['id'] ) : 0 ) );
		}

		/**
		 * The orders that hold units of one product or variation, oldest first.
		 *
		 * @param int $id Product or variation that counts the stock.
		 * @return array{rows:array[], more:string, old:string}
		 */
		public static function orders( $id ) {
			$found = Brikpanel_Committed_Stock::orders_of( $id );
			$edge  = time() - Brikpanel_Committed_Stock::OLD_DAYS * DAY_IN_SECONDS;
			$rows  = array();
			$old   = 0;
			foreach ( array_slice( $found, 0, self::MAX_ORDERS, true ) as $order_id => $units ) {
				$order = wc_get_order( $order_id );
				if ( ! $order ) {
					continue;
				}
				$created = $order->get_date_created();
				$is_old  = $created && $created->getTimestamp() < $edge;
				$old    += $is_old ? 1 : 0;
				$rows[]  = array(
					/* translators: %s: order number. */
					'label'  => sprintf( __( 'Order #%s', 'brikpanel' ), $order->get_order_number() ),
					'url'    => esc_url_raw( brikpanel_wc_order_edit_url( $order_id ) ),
					'date'   => $created ? wp_date( brikpanel_date_format(), $created->getTimestamp() ) : '',
					'status' => wc_get_order_status_name( $order->get_status() ),
					/* translators: %s: number of units. */
					'units'  => sprintf( _n( '%s unit', '%s units', brikpanel_plural_n( $units, self::decimals( $units ) ), 'brikpanel' ), self::units_text( $units ) ),
					'old'    => $is_old,
				);
			}
			$more = count( $found ) - self::MAX_ORDERS;
			return array(
				'rows' => $rows,
				/* translators: %s: number of orders. */
				'more' => $more > 0 ? sprintf( _n( 'and %s more order', 'and %s more orders', $more, 'brikpanel' ), brikpanel_number( $more ) ) : '',
				'old'  => $old ? sprintf(
					/* translators: 1: number of orders, 2: number of days. */
					_n( '%1$s order here is older than %2$s days. If it has left, complete it and it stops counting.', '%1$s orders here are older than %2$s days. If they have left, complete them and they stop counting.', $old, 'brikpanel' ),
					brikpanel_number( $old ),
					brikpanel_number( Brikpanel_Committed_Stock::OLD_DAYS )
				) : '',
			);
		}

		/**
		 * The note under the stock box of a product without variations in the
		 * products list. The list asks when the box opens, so opening the list
		 * costs nothing more; a variable product's window brings its notes along
		 * (Brikpanel_Products_List::ajax_get_variations()).
		 */
		public static function ajax_note() {
			check_ajax_referer( 'brikpanel_products_list_nonce', 'security' );
			$id = isset( $_POST['product_id'] ) ? absint( $_POST['product_id'] ) : 0;
			if ( ! $id || ! current_user_can( 'edit_products' ) || ! current_user_can( 'edit_post', $id ) ) {
				wp_send_json_error( array( 'message' => __( 'Permission denied.', 'brikpanel' ) ), 403 );
			}
			$product = wc_get_product( $id );
			wp_send_json_success(
				array(
					'note' => $product && true === $product->get_manage_stock( 'edit' ) ? self::note( Brikpanel_Committed_Stock::units( $id ) ) : '',
					'url'  => self::can_view() ? esc_url_raw( self::url( array( 'product' => $id ) ) ) : '',
				)
			);
		}

		/**
		 * "12 sold, not shipped yet", '' for none.
		 *
		 * @param float $units Committed units.
		 * @return string
		 */
		public static function note( $units ) {
			if ( $units <= 0 ) {
				return '';
			}
			return sprintf(
				/* translators: %s: number of units. */
				_n( '%s sold, not shipped yet', '%s sold, not shipped yet', brikpanel_plural_n( $units, self::decimals( $units ) ), 'brikpanel' ),
				self::units_text( $units )
			);
		}

		// =====================================================================
		// THE LIST
		// =====================================================================

		/**
		 * Every stock the view covers: what counts it and how much is left.
		 *
		 * Read by ID in steps of 20,000, three numbers a row, so a very large
		 * catalogue stays small in memory.
		 *
		 * @param string $search     Words to find in the name or SKU.
		 * @param int    $product_id Only this product and its variations, or 0.
		 * @return array<int, array{0:float, 1:int}> Product or variation ID =>
		 *         [ stock, the variation's product or 0 ].
		 */
		private static function scan( $search, $product_id ) {
			global $wpdb;
			list( $words, $sizes, $barcode ) = self::search_words( $search );
			$only = array( $product_id, $product_id, $product_id );
			foreach ( array_merge( $words, $sizes ) as $like ) {
				array_push( $only, $like, $like, $like, $like );
			}
			$step     = 20000;
			$last     = 0;
			$out      = array();
			$products = array();
			do {
				// A word is looked for in the name (a variation's name carries its
				// options), the product's name, the options and the SKU; a size in
				// the same places, with everything between the words made a space.
				$rows = $wpdb->get_results(
					$wpdb->prepare(
						"SELECT p.ID, p.post_parent, l.stock_quantity, p.post_type
						 FROM {$wpdb->prefix}wc_product_meta_lookup l
						 INNER JOIN {$wpdb->posts} p ON p.ID = l.product_id
						 LEFT JOIN {$wpdb->posts} pp ON pp.ID = p.post_parent AND p.post_type = 'product_variation'
						 WHERE l.product_id > %d AND l.stock_quantity IS NOT NULL
						   AND ( ( p.post_type = 'product' AND p.post_status NOT IN ( 'trash', 'auto-draft' ) )
						      OR ( p.post_type = 'product_variation' AND p.post_status IN ( 'publish', 'private' ) AND pp.post_status NOT IN ( 'trash', 'auto-draft' ) ) )
						   AND ( 0 = %d OR p.ID = %d OR p.post_parent = %d )
						   AND ( ( 1 = 1" . implode(
							'',
							array_fill( 0, count( $words ), " AND ( p.post_title LIKE %s OR pp.post_title LIKE %s OR l.sku LIKE %s OR ( p.post_type = 'product_variation' AND p.post_excerpt LIKE %s ) )" )
						) . implode(
							'',
							array_fill(
								0,
								count( $sizes ),
								" AND ( CONCAT( ' ', REPLACE( REPLACE( REPLACE( p.post_title, ',', ' ' ), '-', ' ' ), '/', ' ' ), ' ' ) LIKE %s
								     OR CONCAT( ' ', REPLACE( REPLACE( REPLACE( pp.post_title, ',', ' ' ), '-', ' ' ), '/', ' ' ), ' ' ) LIKE %s
								     OR CONCAT( ' ', REPLACE( REPLACE( REPLACE( l.sku, ',', ' ' ), '-', ' ' ), '/', ' ' ), ' ' ) LIKE %s
								     OR ( p.post_type = 'product_variation' AND CONCAT( ' ', REPLACE( REPLACE( REPLACE( p.post_excerpt, ',', ' ' ), '-', ' ' ), '/', ' ' ), ' ' ) LIKE %s ) )"
							)
						) . ' )' . implode(
							'',
							array_fill( 0, count( $barcode ), " OR p.ID IN ( SELECT g.post_id FROM {$wpdb->postmeta} g WHERE g.meta_key = '_global_unique_id' AND g.meta_value = %s )" )
						) . ' )
						 ORDER BY l.product_id ASC LIMIT %d',
						array_merge( array( $last ), $only, $barcode, array( $step ) )
					),
					ARRAY_N
				);
				foreach ( (array) $rows as $row ) {
					$id         = (int) $row[0];
					$last       = $id;
					$is_product = 'product' === $row[3];
					$out[ $id ] = array( (float) $row[2], $is_product ? 0 : (int) $row[1] );
					if ( $is_product ) {
						$products[] = $id;
					}
				}
			} while ( is_array( $rows ) && count( $rows ) === $step );

			// A product whose variations all count their own stock still carries
			// WooCommerce's old product-level number: nothing sells from it.
			foreach ( self::followers( $products ) as $id => $followers ) {
				if ( 0 === $followers ) {
					unset( $out[ $id ] );
				}
			}
			return self::without_translations( $out );
		}

		/**
		 * What scan() looks for: every word must be found, the first six count. A
		 * word of one or two letters is usually a size: it must stand on its own,
		 * or "hoodie m" would find every size of anything with an m in it. A
		 * barcode number also finds the product that carries it.
		 *
		 * @param string $search Search text.
		 * @return array{0:string[], 1:string[], 2:string[]} LIKE patterns of the
		 *         words, of the sizes, and the barcode (one or none).
		 */
		private static function search_words( $search ) {
			global $wpdb;
			$words = array();
			$sizes = array();
			foreach ( (array) preg_split( '/\s+/u', $search ) as $word ) {
				if ( ! preg_match( '/[\p{L}\p{N}]/u', (string) $word ) || count( $words ) + count( $sizes ) >= 6 ) {
					continue;
				}
				if ( brikpanel_strlen( $word ) < 3 ) {
					$sizes[] = '% ' . $wpdb->esc_like( $word ) . ' %';
				} else {
					$words[] = '%' . $wpdb->esc_like( $word ) . '%';
				}
			}
			return array( $words, $sizes, preg_match( '/^\d{8,14}$/', $search ) ? array( $search ) : array() );
		}

		/**
		 * How many variations sell from each product's own stock.
		 *
		 * @param int[] $product_ids Product IDs.
		 * @return array<int, int> Only products that have variations.
		 */
		private static function followers( array $product_ids ) {
			global $wpdb;
			$out = array();
			foreach ( array_chunk( $product_ids, 1000 ) as $chunk ) {
				$rows = $wpdb->get_results(
					$wpdb->prepare(
						"SELECT v.post_parent, SUM( CASE WHEN l.stock_quantity IS NULL THEN 1 ELSE 0 END )
						 FROM {$wpdb->posts} v
						 LEFT JOIN {$wpdb->prefix}wc_product_meta_lookup l ON l.product_id = v.ID
						 WHERE v.post_type = 'product_variation' AND v.post_status IN ( 'publish', 'private' )
						   AND v.post_parent IN (" . implode( ',', array_fill( 0, count( $chunk ), '%d' ) ) . ')
						 GROUP BY v.post_parent',
						$chunk
					),
					ARRAY_N
				);
				foreach ( (array) $rows as $row ) {
					$out[ (int) $row[0] ] = (int) $row[1];
				}
			}
			return $out;
		}

		/**
		 * WPML keeps a translation's stock equal to its original's: listing both
		 * would show every shelf once per language.
		 *
		 * @param array $stock See scan().
		 * @return array
		 */
		private static function without_translations( array $stock ) {
			if ( ! $stock || ! function_exists( 'brikpanel_wpml_products_translated' ) || ! brikpanel_wpml_products_translated() ) {
				return $stock;
			}
			$products = array();
			foreach ( $stock as $id => $row ) {
				$products[ $row[1] ? $row[1] : $id ] = true;
			}
			$languages = brikpanel_wpml_product_languages( array_keys( $products ) );
			foreach ( $stock as $id => $row ) {
				$product = $row[1] ? $row[1] : $id;
				if ( ! empty( $languages[ $product ]['original'] ) ) {
					unset( $stock[ $id ] );
				}
			}
			return $stock;
		}

		/**
		 * Which tab each stock belongs to. Low and out of stock follow
		 * WooCommerce's own thresholds, as brikpanel_stock_alert_level() does.
		 *
		 * @param array $stock  See scan().
		 * @param array $totals Brikpanel_Committed_Stock::totals().
		 * @return array{ids:array<string,int[]>, counts:array<string,int>}
		 */
		private static function sort_out( array $stock, array $totals ) {
			global $wpdb;
			$none  = brikpanel_no_stock_amount();
			$store = (float) absint( get_option( 'woocommerce_notify_low_stock_amount', 2 ) );
			$own   = array();
			// Only thresholds somebody set; every product has an empty row.
			foreach ( (array) $wpdb->get_results( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = '_low_stock_amount' AND meta_value <> '' ORDER BY meta_id DESC", ARRAY_N ) as $row ) {
				$own[ (int) $row[0] ] = (float) $row[1];
			}
			$ids = array( 'all' => array(), 'committed' => array(), 'low' => array(), 'out' => array() );
			foreach ( $stock as $id => $row ) {
				$ids['all'][] = $id;
				if ( isset( $totals[ $id ] ) && $totals[ $id ]['units'] > 0 ) {
					$ids['committed'][] = $id;
				}
				if ( $row[0] <= $none ) {
					$ids['out'][] = $id;
				} else {
					$low = isset( $own[ $id ] ) ? $own[ $id ] : ( $row[1] && isset( $own[ $row[1] ] ) ? $own[ $row[1] ] : $store );
					if ( $row[0] <= $low ) {
						$ids['low'][] = $id;
					}
				}
			}
			return array(
				'ids'    => $ids,
				'counts' => array_map( 'count', $ids ),
			);
		}

		/**
		 * The IDs of one page in the chosen order. By name the database sorts (it
		 * knows the language's letters): products by name, a product's variations
		 * under it in WooCommerce's order.
		 *
		 * @param int[]  $ids    IDs of the tab.
		 * @param array  $stock  See scan().
		 * @param array  $totals Committed totals.
		 * @param string $sort   name, on_hand, committed or available.
		 * @param string $dir    asc or desc.
		 * @param int    $offset First row.
		 * @return int[]
		 */
		private static function page_of( array $ids, array $stock, array $totals, $sort, $dir, $offset ) {
			global $wpdb;
			if ( ! $ids ) {
				return array();
			}
			if ( 'name' !== $sort ) {
				$values = array();
				foreach ( $ids as $id ) {
					$units    = isset( $totals[ $id ] ) ? (float) $totals[ $id ]['units'] : 0.0;
					$values[] = 'committed' === $sort ? $units : ( 'on_hand' === $sort ? $stock[ $id ][0] + $units : $stock[ $id ][0] );
				}
				array_multisort( $values, 'desc' === $dir ? SORT_DESC : SORT_ASC, SORT_NUMERIC, $ids, SORT_ASC, SORT_NUMERIC );
				return array_slice( $ids, $offset, self::PER_PAGE );
			}
			// Z to A turns the names around, a product's variations keep their order.
			return array_map(
				'intval',
				(array) $wpdb->get_col(
					$wpdb->prepare(
						"SELECT p.ID FROM {$wpdb->posts} p
						 LEFT JOIN {$wpdb->posts} pp ON pp.ID = p.post_parent AND p.post_type = 'product_variation'
						 WHERE p.ID IN (" . implode( ',', array_fill( 0, count( $ids ), '%d' ) ) . ')
						 ORDER BY CASE WHEN 1 = %d THEN COALESCE( pp.post_title, p.post_title ) END DESC,
						          COALESCE( pp.post_title, p.post_title ) ASC, COALESCE( pp.ID, p.ID ) ASC, p.post_type ASC, p.menu_order ASC, p.ID ASC
						 LIMIT %d, %d',
						array_merge( $ids, array( 'desc' === $dir ? 1 : 0, $offset, self::PER_PAGE ) )
					)
				)
			);
		}

		/**
		 * Rows as the page shows them.
		 *
		 * @param int[] $ids Product or variation IDs, in order.
		 * @return array[]
		 */
		private static function rows( array $ids ) {
			$ids = array_values( array_unique( array_filter( array_map( 'absint', $ids ) ) ) );
			if ( ! $ids ) {
				return array();
			}
			_prime_post_caches( $ids, true, true );
			$items   = array();
			$parents = array();
			foreach ( $ids as $id ) {
				$item = wc_get_product( $id );
				if ( ! $item ) {
					continue;
				}
				$items[ $id ]           = $item;
				$parent                 = $item->is_type( 'variation' ) ? (int) $item->get_parent_id() : $id;
				$parents[ $parent ]     = $parent;
			}
			_prime_post_caches( array_values( $parents ), true, true );
			$images = array();
			foreach ( $items as $id => $item ) {
				$images[ $id ] = (int) $item->get_image_id();
			}
			if ( array_filter( $images ) ) {
				_prime_post_caches( array_values( array_unique( array_filter( $images ) ) ), false, true );
			}
			$followers = self::followers( array_values( array_intersect( $ids, $parents ) ) );
			$totals    = Brikpanel_Committed_Stock::totals();

			$out = array();
			foreach ( $items as $id => $item ) {
				$is_variation = $item->is_type( 'variation' );
				$parent_id    = $is_variation ? (int) $item->get_parent_id() : $id;
				$parent       = $is_variation ? wc_get_product( $parent_id ) : $item;
				if ( ! $parent ) {
					continue;
				}
				$available = (float) $item->get_stock_quantity( 'edit' );
				$units     = isset( $totals[ $id ] ) ? (float) $totals[ $id ]['units'] : 0.0;
				$orders    = isset( $totals[ $id ] ) ? (int) $totals[ $id ]['orders'] : 0;
				$level     = brikpanel_stock_alert_level( $item );
				$can_edit  = current_user_can( 'edit_post', $parent_id );
				$name      = brikpanel_plain_name( $parent->get_name() );
				$option    = $is_variation ? brikpanel_variation_short_label( $item ) : '';
				$thumb     = $images[ $id ] ? wp_get_attachment_image_src( $images[ $id ], 'thumbnail' ) : false;
				$shared    = ! $is_variation && ! empty( $followers[ $id ] ) ? $followers[ $id ] : 0;
				$out[]     = array(
					'id'        => $id,
					'name'      => $name,
					'option'    => $option,
					'title'     => '' !== $option ? $name . ' - ' . $option : $name,
					/* translators: %s: number of variations. */
					'shared'    => $shared ? sprintf( _n( 'Shared by %s variation', 'Shared by %s variations', $shared, 'brikpanel' ), brikpanel_number( $shared ) ) : '',
					'state'     => self::state_text( $parent, $is_variation ? $item : null ),
					'sku'       => (string) $item->get_sku( 'edit' ),
					'image'     => $thumb ? esc_url_raw( $thumb[0] ) : '',
					'url'       => $can_edit ? esc_url_raw( brikpanel_module_direct_url( (string) get_edit_post_link( $parent_id, 'raw' ) ) ) : '',
					'edit'      => $can_edit && true === $item->get_manage_stock( 'edit' ),
					'on_hand'   => $available + $units,
					'available' => $available,
					'committed' => $units,
					'units'     => self::units_text( $units ),
					/* translators: %s: number of orders. */
					'orders'    => $orders ? sprintf( _n( '%s order', '%s orders', $orders, 'brikpanel' ), brikpanel_number( $orders ) ) : '',
					'level'     => $level,
					'level_txt' => 'out' === $level ? __( 'Out of stock', 'brikpanel' ) : ( 'low' === $level ? __( 'Low stock', 'brikpanel' ) : '' ),
				);
			}
			return $out;
		}

		/**
		 * A word for a product customers cannot see: its status, or a variation
		 * that is switched off. '' for everything on sale.
		 *
		 * @param WC_Product      $product   Product.
		 * @param WC_Product|null $variation Variation of the row.
		 * @return string
		 */
		private static function state_text( $product, $variation ) {
			$status = $product->get_status();
			if ( 'publish' !== $status ) {
				$object = get_post_status_object( $status );
				return $object ? (string) $object->label : '';
			}
			return $variation && 'publish' !== $variation->get_status() ? __( 'Switched off', 'brikpanel' ) : '';
		}

		/**
		 * A quantity as the store writes numbers.
		 *
		 * @param float $units Quantity.
		 * @return string
		 */
		private static function units_text( $units ) {
			return brikpanel_number( $units, self::decimals( $units ), true );
		}

		/** Decimals a quantity needs (stock is whole for most stores). */
		private static function decimals( $units ) {
			return floor( (float) $units ) === (float) $units ? 0 : 4;
		}
	}
}
