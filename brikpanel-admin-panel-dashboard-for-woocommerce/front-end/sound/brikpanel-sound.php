<?php
/**
 * BrikPanel - New Order Notifications
 *
 * Slide-in popup, chime sound, and confetti burst whenever a new order
 * arrives. Driven by an admin-side poll against an HPOS-compatible AJAX
 * endpoint that returns every order in a new-order status
 * (brikpanel_new_order_statuses(): processing, completed, on-hold) created
 * since the caller's last-seen ID.
 *
 * One tab per site and user polls, also while it sits in the background
 * (front-end/sound/brikpanel-order-notify.js): the sound plays once and the
 * card shows once, in whichever tab is on screen.
 *
 * Three or more orders waiting at once come as one summary card (how many,
 * their total, the newest three) instead of a card each: after a few hours
 * away a busy store would otherwise get a long row of cards to click away.
 *
 * An order another program is still writing waits until it is whole
 * (brikpanel_order_notify_unfinished(), 3.3.78): its card would say $0.00 and
 * leave out the products and the customer.
 *
 * Behaviour is fully gated by the BrikPanel settings tab:
 *   - brikpanel_order_notify_popup     (yes/no, default yes)
 *   - brikpanel_order_notify_sound     (yes/no, default yes)
 *   - brikpanel_order_notify_confetti  (yes/no, default yes)
 *   - brikpanel_order_notify_volume    (0-100, default 70)
 *   - brikpanel_order_notify_interval  (10-300 seconds, default 30)
 *
 * Works for both simple and variable products — detection runs at the order
 * level, not the line-item level.
 *
 * @package BrikPanel
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

/** Seconds a half-written order may wait for the rest of itself; then its card comes the way it is. */
const BRIKPANEL_ORDER_NOTIFY_MAX_WAIT = 60;

/** Seconds without a change after which an order counts as whole. */
const BRIKPANEL_ORDER_NOTIFY_SETTLE = 5;

/**
 * Resolved notification settings — read once per request, cached in a static.
 *
 * @return array{popup:bool,sound:bool,confetti:bool,volume:int,interval:int,enabled:bool}
 */
function brikpanel_order_notify_settings() {
    static $cached = null;
    if ( $cached !== null ) {
        return $cached;
    }
    $popup    = get_option( 'brikpanel_order_notify_popup', 'yes' ) === 'yes';
    $sound    = get_option( 'brikpanel_order_notify_sound', 'yes' ) === 'yes';
    $confetti = get_option( 'brikpanel_order_notify_confetti', 'yes' ) === 'yes';
    $volume   = (int) get_option( 'brikpanel_order_notify_volume', 70 );
    $interval = (int) get_option( 'brikpanel_order_notify_interval', 30 );

    $volume   = max( 0, min( 100, $volume ) );
    $interval = max( 10, min( 300, $interval ) );

    $cached = [
        'popup'    => $popup,
        'sound'    => $sound,
        'confetti' => $confetti,
        'volume'   => $volume,
        'interval' => $interval,
        'enabled'  => ( $popup || $sound || $confetti ),
    ];
    return $cached;
}

/**
 * How often one of the admin's background refreshes runs, in seconds.
 *
 * The "Polling interval" setting paces every request the admin sends on its
 * own while a screen is open: the new-order check, the top bar's numbers, the
 * Store Health shield, the dashboard's Live visitors box and the Orders list.
 * A store on a small server slows all of them with that one setting. None of
 * them runs faster than `$floor`, its pace before the setting reached it, so
 * the default (30 seconds) changes nothing.
 *
 * @param int $floor Fastest pace this refresh may run at, in seconds.
 * @return int Seconds between two refreshes.
 */
function brikpanel_admin_refresh_seconds( $floor ) {
    $settings = brikpanel_order_notify_settings();
    return max( max( 10, (int) $floor ), (int) $settings['interval'] );
}

/**
 * Enqueue popup assets in the WordPress admin (not inside the front end).
 *
 * Skipped entirely when:
 *   - the user lacks `manage_woocommerce`
 *   - all three notification surfaces (popup, sound, confetti) are off
 *   - we're on the WC settings tab where the user is editing these toggles —
 *     showing a toast over a settings save is jarring
 */
function brikpanel_order_notify_enqueue( $hook ) {
    unset( $hook );

    if ( ! is_admin() ) {
        return;
    }
    if ( ! current_user_can( 'manage_woocommerce' ) ) {
        return;
    }

    $settings = brikpanel_order_notify_settings();
    if ( ! $settings['enabled'] ) {
        return;
    }

    $base_url = plugin_dir_url( __FILE__ );
    $base_dir = plugin_dir_path( __FILE__ );

    $css_ver = file_exists( $base_dir . 'brikpanel-order-notify.css' )
        ? filemtime( $base_dir . 'brikpanel-order-notify.css' )
        : BRIKPANEL_VERSION;
    $js_ver = file_exists( $base_dir . 'brikpanel-order-notify.js' )
        ? filemtime( $base_dir . 'brikpanel-order-notify.js' )
        : BRIKPANEL_VERSION;

    if ( $settings['popup'] ) {
        wp_enqueue_style(
            'brikpanel-order-notify',
            $base_url . 'brikpanel-order-notify.css',
            [],
            $css_ver
        );
    }

    // brikpanelFormat counts the items in the store's number format and with
    // the right plural form of the admin language.
    $deps = function_exists( 'brikpanel_narrow_dep' ) ? brikpanel_narrow_dep( 'format' ) : [];
    // New orders come through the shared background request (3.3.61).
    if ( function_exists( 'brikpanel_admin_sync_dep' ) ) {
        $deps = array_merge( $deps, brikpanel_admin_sync_dep() );
    }
    // The confetti script is loaded by the first order card that needs it
    // (brikpanel-order-notify.js), not by every admin page (3.3.61).
    $confetti_url  = '';
    $confetti_path = BRIKPANEL_PATH . 'assets/js/confetti.browser.min.js';
    if ( $settings['confetti'] && file_exists( $confetti_path ) ) {
        $confetti_url = BRIKPANEL_URL . 'assets/js/confetti.browser.min.js?ver=' . filemtime( $confetti_path );
    }

    wp_enqueue_script(
        'brikpanel-order-notify',
        $base_url . 'brikpanel-order-notify.js',
        $deps,
        $js_ver,
        true
    );

    // MP3 since 8 Nov 2026: the old WAV was 428 KB and every admin page
    // preloads the chime, which was more than half of what BrikPanel sends
    // on a plain admin screen. Same sound, 40 KB; every browser plays MP3.
    $sound_url = '';
    if ( $settings['sound'] ) {
        $sound_path = $base_dir . 'brikpanel-sound.mp3';
        if ( file_exists( $sound_path ) ) {
            $sound_url = $base_url . 'brikpanel-sound.mp3?v=' . filemtime( $sound_path );
        }
    }

    wp_localize_script(
        'brikpanel-order-notify',
        'BrikpanelOrderNotify',
        [
            'ajaxUrl'  => admin_url( 'admin-ajax.php' ),
            'nonce'    => wp_create_nonce( 'brikpanel_order_notify' ),
            // Shared state (last seen order, waiting cards, which tab polls)
            // is kept per site and person: subdirectory multisite sites share
            // one browser origin.
            'blog'     => get_current_blog_id(),
            'user'     => get_current_user_id(),
            'soundUrl' => $sound_url,
            'popup'    => $settings['popup'] ? '1' : '0',
            'sound'    => ( $settings['sound'] && $sound_url ) ? '1' : '0',
            'confetti' => ( $settings['confetti'] && '' !== $confetti_url ) ? '1' : '0',
            'confettiUrl' => $confetti_url,
            // The newest order's id, printed with the page: a browser that never
            // looked takes it as its baseline, and a newer one than it has seen
            // asks right away (3.3.61, no request when the page opens).
            'seed'     => brikpanel_order_notify_latest_seed(),
            'volume'   => $settings['volume'],
            'interval' => $settings['interval'],
            'viewing'  => brikpanel_order_notify_viewing(),
            // The summary card adds up totals only in the store currency,
            // and links to the orders list.
            'currency'  => get_woocommerce_currency(),
            'ordersUrl' => function_exists( 'brikpanel_wc_orders_list_url' )
                ? brikpanel_wc_orders_list_url()
                : admin_url( 'edit.php?post_type=shop_order' ),
            'i18n'     => [
                'title'         => __( 'New order!', 'brikpanel' ),
                'subtitle'      => __( 'Order #%number%', 'brikpanel' ),
                'totalLabel'    => __( 'Total', 'brikpanel' ),
                'itemsLabel'    => __( 'Items', 'brikpanel' ),
                'customerLabel' => __( 'Customer', 'brikpanel' ),
                'paymentLabel'  => __( 'Payment', 'brikpanel' ),
                'channelLabel'  => _x( 'Channel', 'new order card: where the order was sold, e.g. Amazon, eBay or the website', 'brikpanel' ),
                'view'          => __( 'View order', 'brikpanel' ),
                'dismiss'       => __( 'Dismiss', 'brikpanel' ),
                // Plural forms of the admin language (Russian and Polish have three).
                'items'         => function_exists( 'brikpanel_js_plural' )
                    ? brikpanel_js_plural( _n_noop( '%s item', '%s items', 'brikpanel' ) )
                    : [ 'forms' => [ '%s' ], 'en' => true ],
                'awaiting'      => __( 'Awaiting payment', 'brikpanel' ),
                // The summary card for three or more waiting orders.
                'pileTitle'     => function_exists( 'brikpanel_js_plural' )
                    /* translators: %s: number of new orders. */
                    ? brikpanel_js_plural( _n_noop( '%s new order', '%s new orders', 'brikpanel' ) )
                    : [ 'forms' => [ '%s' ], 'en' => true ],
                /* translators: %d: number of further items that are not listed by name. */
                'pileMore'      => __( '+%d more', 'brikpanel' ),
                /* translators: %s: total amount of the new orders, e.g. $122.00. */
                'pileTotal'     => __( 'Total %s', 'brikpanel' ),
                'viewOrders'    => __( 'View orders', 'brikpanel' ),
            ],
        ]
    );
}
add_action( 'admin_enqueue_scripts', 'brikpanel_order_notify_enqueue', 20 );

/**
 * The order this screen edits, 0 on every other screen. That order gets no
 * card and no sound: the person is already looking at it (a tap on its phone
 * notification lands here, front-end/push).
 *
 * @return int Order id.
 */
function brikpanel_order_notify_viewing() {
    // phpcs:disable WordPress.Security.NonceVerification.Recommended -- read-only: which order this screen shows, used as a number.
    $action = isset( $_GET['action'] ) ? sanitize_key( wp_unslash( $_GET['action'] ) ) : '';
    $screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
    if ( 'edit' !== $action || ! $screen ) {
        return 0;
    }
    $id = 0;
    if ( 'post' === $screen->base && 'shop_order' === $screen->post_type && isset( $_GET['post'] ) ) {
        $id = absint( $_GET['post'] );
    } elseif ( isset( $_GET['page'], $_GET['id'] ) && 'wc-orders' === sanitize_key( wp_unslash( $_GET['page'] ) ) ) {
        $id = absint( $_GET['id'] );
    }
    // phpcs:enable WordPress.Security.NonceVerification.Recommended
    return $id;
}

/**
 * Cache the most recent processing-order ID so a brand-new admin session can
 * use it as a baseline without scanning the orders table on first load.
 *
 * `woocommerce_order_status_processing` fires for both simple and variable
 * orders — variation data lives at the line-item level, never on the order
 * itself, so detection at the order level covers both.
 */
function brikpanel_order_notify_track_processing( $order_id ) {
    $order_id = (int) $order_id;
    if ( $order_id <= 0 ) {
        return;
    }
    $current = (int) get_option( 'brikpanel_order_notify_latest_id', 0 );
    if ( $order_id > $current ) {
        update_option( 'brikpanel_order_notify_latest_id', $order_id, false );
    }
}
add_action( 'woocommerce_order_status_processing', 'brikpanel_order_notify_track_processing', 10, 1 );

// =============================================================================
// MARKETPLACE ORDERS
// =============================================================================
//
// A store that also sells on marketplaces through BrikMarket gets most of its
// orders from there, and those are handled in the marketplace's own panel.
// With "Skip marketplace orders" on, they do not announce themselves, so an
// order placed on the store itself is not lost among them.

/**
 * Meta keys that mark an order a marketplace integration brought in.
 * BrikMarket keeps the marketplace in `_brksoft_marketplace`.
 *
 * @return string[]
 */
function brikpanel_marketplace_order_meta_keys() {
    /**
     * Filter the order meta keys that mark a marketplace order.
     *
     * @param string[] $keys Meta keys.
     */
    $keys = (array) apply_filters( 'brikpanel_marketplace_order_meta_keys', [ '_brksoft_marketplace' ] );
    return array_values( array_unique( array_filter( array_map( 'strval', $keys ) ) ) );
}

/**
 * Whether new order alerts leave marketplace orders out.
 *
 * @return bool
 */
function brikpanel_order_notify_skips_marketplace() {
    return 'yes' === get_option( 'brikpanel_order_notify_skip_marketplace', 'no' )
        && [] !== brikpanel_marketplace_order_meta_keys();
}

/**
 * Whether the order came from a marketplace.
 *
 * @param mixed $order Order.
 * @return bool
 */
function brikpanel_is_marketplace_order( $order ) {
    if ( ! $order instanceof WC_Order ) {
        return false;
    }
    if ( 'brikmarket' === $order->get_created_via() ) {
        return true;
    }
    foreach ( brikpanel_marketplace_order_meta_keys() as $key ) {
        if ( '' !== (string) $order->get_meta( $key, true, 'edit' ) ) {
            return true;
        }
    }
    return false;
}

/**
 * The `meta_query` that leaves marketplace orders out of a wc_get_orders()
 * call, or an empty array when they are announced like any other order.
 * Filtering in the query, not afterwards, keeps a burst of marketplace orders
 * from pushing a store order out of the newest five.
 *
 * @return array
 */
function brikpanel_order_notify_marketplace_clause() {
    if ( ! brikpanel_order_notify_skips_marketplace() ) {
        return [];
    }
    $clause = [ 'relation' => 'AND' ];
    foreach ( brikpanel_marketplace_order_meta_keys() as $key ) {
        $clause[] = [
            'key'     => $key,
            'compare' => 'NOT EXISTS',
        ];
    }
    return $clause;
}

/**
 * The setting sits under the other order alert options, and only on stores
 * where BrikMarket brings orders in.
 *
 * @param array $fields WC settings field definitions.
 * @return array
 */
function brikpanel_order_notify_marketplace_field( $fields ) {
    if ( ! function_exists( 'brikpanel_brikmarket_active' ) || ! brikpanel_brikmarket_active() ) {
        return $fields;
    }
    $field = [
        'name'    => __( 'Skip marketplace orders', 'brikpanel' ),
        'id'      => 'brikpanel_order_notify_skip_marketplace',
        'type'    => 'checkbox',
        'desc'    => __( 'Orders that BrikMarket brings in from marketplaces such as Trendyol, Hepsiburada or Amazon do not trigger a new order alert, so orders placed on your own store stand out.', 'brikpanel' ),
        'default' => 'no',
    ];
    $fields = array_values( (array) $fields );
    foreach ( $fields as $i => $existing ) {
        if ( is_array( $existing ) && isset( $existing['id'] ) && 'brikpanel_order_notify_confetti' === $existing['id'] ) {
            array_splice( $fields, $i + 1, 0, [ $field ] );
            break;
        }
    }
    return $fields;
}
add_filter( 'brikpanel_settings_fields', 'brikpanel_order_notify_marketplace_field' );

/**
 * Phone notifications follow the same setting.
 *
 * @param bool     $notify Whether the order gets a phone notification.
 * @param WC_Order $order  The order.
 * @return bool
 */
function brikpanel_order_notify_push_marketplace( $notify, $order ) {
    if ( $notify && brikpanel_order_notify_skips_marketplace() && brikpanel_is_marketplace_order( $order ) ) {
        return false;
    }
    return $notify;
}
add_filter( 'brikpanel_push_should_notify', 'brikpanel_order_notify_push_marketplace', 10, 2 );

/**
 * Where each order was sold, for the "Channel" line of the new order cards:
 * the marketplace's name, or "Website" for the store's own checkout.
 *
 * Only for a store that sells on a marketplace too: anywhere else every card
 * would say "Website". An order that does not tell (added by hand, brought in
 * by another program) gets no line rather than a wrong one.
 *
 * @since 3.3.76
 *
 * @param WC_Order[] $orders Orders by id.
 * @return array<int,string> Name by order id; '' for no line.
 */
function brikpanel_order_notify_channels( array $orders ) {
    $names   = [];
    $website = [];
    foreach ( $orders as $id => $order ) {
        $marketplace  = brikpanel_order_marketplace( $order );
        $names[ $id ] = $marketplace ? $marketplace['label'] : '';
        // The classic and the block checkout; a renewal belongs to a
        // subscription that was sold there.
        if ( ! $marketplace && in_array( $order->get_created_via(), [ 'checkout', 'store-api', 'subscription' ], true ) ) {
            $website[] = $id;
        }
    }
    $seen = [] !== array_filter( $names );
    // "Skip marketplace orders" leaves the store's own orders only: nothing to tell apart.
    if ( ! $seen && brikpanel_order_notify_skips_marketplace() ) {
        return $names;
    }
    if ( ( $seen || $website ) && brikpanel_sells_on_marketplaces( $seen ) ) {
        foreach ( $website as $id ) {
            $names[ $id ] = __( 'Website', 'brikpanel' );
        }
    }
    return $names;
}

// =============================================================================
// ORDERS STILL BEING WRITTEN
// =============================================================================
//
// WooCommerce fills an order in first and gives it its status last. Some
// importers do it the other way around: they save the order as "processing"
// and add the products, the customer and the total after that, up to several
// seconds later. A look in between found an empty order, and since an order is
// announced once, the whole one never had a card (Chris, 30 December 2026).
//
// Such an order waits. The browser keeps the list (this side stores nothing):
// it gets a record per order, [ when it first met the order, a mark of what the
// card would show, since when it shows that ], and sends it back with its next
// look.

/**
 * Whether a new order is still being written.
 *
 * @since 3.3.78
 *
 * @param WC_Order $order  The order.
 * @param int|null $waited Seconds since the browser first met it; null: it meets it now.
 * @param int      $steady Seconds its card has stayed the same.
 * @param bool     $pile   It would come on the summary card of three or more orders.
 * @return bool
 */
function brikpanel_order_notify_unfinished( $order, $waited, $steady, $pile = false ) {
    if ( null !== $waited && $waited >= BRIKPANEL_ORDER_NOTIFY_MAX_WAIT ) {
        return false;
    }
    $lines = $order->get_items( [ 'line_item', 'fee', 'shipping' ] );
    if ( ! $lines ) {
        return true;
    }
    // These give an order its status last: the checkout (classic and block),
    // WooCommerce's REST API, its app and its Add order screen, Subscriptions
    // and BrikMarket.
    $status_last = in_array( $order->get_created_via(), [ 'checkout', 'store-api', 'rest-api', 'pos-rest-api', 'admin', 'subscription', 'brikmarket' ], true );
    // Products with a price and no total: the total is on its way. (A checkout
    // order paid with a gift card looks like this too.)
    if ( ! $status_last && (float) $order->get_total() <= 0 ) {
        foreach ( $lines as $line ) {
            if ( (float) $line->get_total() > 0 ) {
                return true;
            }
        }
    }
    // Met half-written: whole once two looks would draw the same card.
    if ( null !== $waited ) {
        return $steady < BRIKPANEL_ORDER_NOTIFY_SETTLE;
    }
    if ( $status_last || $pile ) {
        return false;
    }
    // Saved a moment ago: the customer or the marketplace may still be missing.
    // (The summary card does without: in an import the newest five orders are
    // all seconds old, and it would come without a single name.)
    $saved = $order->get_date_modified();
    return $saved && time() - $saved->getTimestamp() < BRIKPANEL_ORDER_NOTIFY_SETTLE;
}

/**
 * The record of an order that has to wait, null when its card may come now.
 *
 * @since 3.3.78
 *
 * @param WC_Order   $order  The order.
 * @param array      $row    What its card shows.
 * @param array|null $record Its record from the last look, null on the first.
 * @param bool       $pile   It would come on the summary card of three or more orders.
 * @return array{0:int,1:string,2:int}|null
 */
function brikpanel_order_notify_wait( $order, array $row, $record, $pile ) {
    $now  = time();
    $mark = substr( md5( (string) wp_json_encode( [ $row, $order->get_created_via(), brikpanel_order_marketplace( $order ) ] ) ), 0, 12 );
    $met  = $record ? $record[0] : $now;
    $same = $record && $record[1] === $mark ? $record[2] : $now;
    if ( ! brikpanel_order_notify_unfinished( $order, $record ? $now - $met : null, $now - $same, $pile ) ) {
        return null;
    }
    // This look must not leave its half-written copy in the store's object
    // cache: a program that writes the lines with its own SQL clears nothing,
    // and the whole admin would go on showing an order without products.
    $id = $order->get_id();
    wp_cache_delete( 'order-items-' . $id, 'orders' );
    wp_cache_delete( $id, 'posts' );
    wp_cache_delete( $id, 'post_meta' );
    WC_Data_Store::load( 'order' )->clear_cached_data( [ $id ] ); // WooCommerce's order tables; older versions have no such cache.
    return [ $met, $mark, $same ];
}

/**
 * The records a browser sent back.
 *
 * @since 3.3.78
 *
 * @param mixed $raw The `waiting` argument: JSON text, or the array read from it.
 * @return array<int,array{0:int,1:string,2:int}>|null By order id. null: a page
 *         opened before 3.3.78 cannot wait and gets every order at once.
 */
function brikpanel_order_notify_read_waiting( $raw ) {
    if ( is_string( $raw ) ) {
        $raw = json_decode( $raw, true );
    }
    if ( ! is_array( $raw ) ) {
        return null;
    }
    $now = time();
    $out = [];
    foreach ( array_slice( $raw, 0, 50, true ) as $id => $record ) {
        $id = absint( $id );
        if ( ! $id ) {
            continue;
        }
        $record     = is_array( $record ) ? array_map( static function ( $v ) { return is_scalar( $v ) ? $v : 0; }, array_values( $record ) ) : [];
        $out[ $id ] = [
            min( $now, absint( $record[0] ?? 0 ) ?: $now ),
            sanitize_key( (string) ( $record[1] ?? '' ) ),
            min( $now, absint( $record[2] ?? 0 ) ?: $now ),
        ];
    }
    return $out;
}

/**
 * AJAX endpoint — return every new order (brikpanel_new_order_statuses())
 * created since `last_seen`.
 *
 * Request:
 *   action     = brikpanel_check_new_orders
 *   security   = nonce (`brikpanel_order_notify`)
 *   last_seen  = integer order ID; 0 means "first run, just give me a baseline"
 *   known      = "1" when the browser already took its baseline: with
 *                last_seen 0 that means the shop had no new order then
 *   waiting    = JSON, the half-written orders this browser waits for, as the
 *                last answer gave them ("{}" for none)
 *
 * Response (success):
 *   {
 *     firstRun: bool,
 *     baseline: int,        // newest new-order ID known
 *     nonce:    string,     // fresh nonce: tabs left open for days keep working
 *     orders:   array<{
 *       id, number, total, amount, currency, itemCount, customer, payment,
 *       awaiting, editUrl, channel
 *     }>,
 *     more:     null|{ count, sums: { currency: amount } }, // new orders not sent
 *     waiting:  { id: record },  // orders still being written, to send back
 *     again:    int              // look again in so many seconds; 0: at the usual time
 *   }
 */
function brikpanel_order_notify_ajax_check() {
    if ( ! current_user_can( 'manage_woocommerce' ) ) {
        wp_send_json_error( [ 'message' => 'Unauthorized' ], 403 );
    }
    check_ajax_referer( 'brikpanel_order_notify', 'security' );
    $last_seen = isset( $_POST['last_seen'] ) ? absint( $_POST['last_seen'] ) : 0;
    $known     = isset( $_POST['known'] ) && '1' === sanitize_text_field( wp_unslash( $_POST['known'] ) );
    $waiting   = isset( $_POST['waiting'] ) ? sanitize_text_field( wp_unslash( $_POST['waiting'] ) ) : null;
    wp_send_json_success( brikpanel_order_notify_check( $last_seen, $known, brikpanel_order_notify_read_waiting( $waiting ) ) );
}

/**
 * The new orders a browser has not seen yet: the answer of the old endpoint
 * above (pages still open from before 3.3.61) and of the "orders" part of the
 * shared background request.
 *
 * @param int        $last_seen Highest order id the browser has seen (0: none).
 * @param bool       $known     The browser took its baseline already (with 0).
 * @param array|null $waiting   Orders it waits for (brikpanel_order_notify_read_waiting());
 *                              null: the page cannot wait.
 * @return array{firstRun:bool, baseline:int, nonce:string, orders:array, more?:array|null, waiting?:array, again?:int}
 */
function brikpanel_order_notify_check( $last_seen, $known, $waiting = null ) {
    $last_seen = absint( $last_seen );
    // A browser that took its baseline while the shop had no new order yet
    // also sends 0, with "known". Its shop's first orders are news: before,
    // the very first order silently became the baseline and never had a card.
    $known     = $last_seen <= 0 && (bool) $known;
    $statuses  = function_exists( 'brikpanel_new_order_statuses' ) ? brikpanel_new_order_statuses() : [ 'processing' ];
    $nonce     = wp_create_nonce( 'brikpanel_order_notify' );

    // Resolve the newest processing order ID once — used both as the baseline
    // and as an early-exit when there is nothing new to report.
    //
    // Order by ID, NOT by date_created. The whole last-seen / baseline contract
    // is an integer ID comparison ($baseline > $last_seen), and order IDs are
    // assigned strictly in creation order, so the highest ID is always the
    // genuinely newest order. date_created is NOT reliable for this: it can be
    // backdated, imported, edited, or set out of ID order (demo/seeded stores,
    // CSV migrations, sequential-order-number plugins), in which case the
    // newest-by-date order is an OLD low-ID order — that desync silently
    // suppressed real notifications and replayed stale orders as if new.
    $skip_marketplace = brikpanel_order_notify_marketplace_clause();
    $latest_query     = [
        'status'  => $statuses,
        'type'    => 'shop_order',
        'limit'   => 1,
        'orderby' => 'ID',
        'order'   => 'DESC',
        'return'  => 'ids',
    ];
    if ( $skip_marketplace ) {
        $latest_query['meta_query'] = $skip_marketplace; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
    }
    $latest_ids = wc_get_orders( $latest_query );
    $baseline   = ! empty( $latest_ids ) ? (int) $latest_ids[0] : 0;

    if ( $last_seen <= 0 && ! $known ) {
        return [
            'firstRun' => true,
            'baseline' => $baseline,
            'nonce'    => $nonce,
            'orders'   => [],
        ];
    }

    if ( $baseline <= $last_seen && ! $waiting ) {
        return [
            'firstRun' => false,
            'baseline' => $baseline,
            'nonce'    => $nonce,
            'orders'   => [],
        ];
    }

    // Fetch up to 5 newest unseen new orders. We cap so a long-idle tab
    // returning from sleep can't trigger dozens of toasts at once. Ordered by
    // ID DESC for the same reason as the baseline above — the comparison that
    // gates each toast ( $id > $last_seen ) is an ID comparison, so the
    // candidate set must be the highest IDs, never the newest dates.
    //
    // From an empty start only the last day counts: orders brought in later
    // with their old dates (a move from another shop system) are no news.
    $since = $known ? time() - DAY_IN_SECONDS : 0;
    $limit = 5;
    $query = [
        'status'  => $statuses,
        'type'    => 'shop_order',
        'limit'   => $limit,
        'orderby' => 'ID',
        'order'   => 'DESC',
        'return'  => 'ids',
    ];
    if ( $since ) {
        $query['date_created'] = '>=' . $since;
    }
    if ( $skip_marketplace ) {
        $query['meta_query'] = $skip_marketplace; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
    }
    $unseen_ids = $baseline > $last_seen ? wc_get_orders( $query ) : [];

    $new_ids = [];
    foreach ( $unseen_ids as $id ) {
        if ( (int) $id > $last_seen ) {
            $new_ids[] = (int) $id;
        }
    }

    $orders  = [];
    $sold_on = [];
    $hold    = [];
    foreach ( array_unique( array_merge( $new_ids, array_keys( (array) $waiting ) ) ) as $id ) {
        $order = wc_get_order( $id );
        if ( ! $order ) {
            continue;
        }
        // Looked up by id, not by the query above. Cancelled meanwhile, or now
        // marked as the marketplace order the store wants no alert for: no card.
        if ( isset( $waiting[ $id ] ) && (
            ! $order instanceof WC_Order
            || 'shop_order' !== $order->get_type()
            || ! $order->has_status( $statuses )
            || ( $skip_marketplace && brikpanel_is_marketplace_order( $order ) )
        ) ) {
            continue;
        }

        $customer = trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() );
        if ( $customer === '' ) {
            $customer = $order->get_billing_email();
        }

        $row = [
            'id'        => $id,
            'number'    => $order->get_order_number(),
            // Total contains currency markup (e.g. <span class="...">) — keep
            // it as a small whitelisted HTML fragment so the symbol renders.
            // Built with wc_price(), not get_formatted_order_total(): that one
            // runs a filter multi-currency plugins write into. CURCY adds
            // "Currency: USD" (and a red base-currency line) on every admin
            // request without a screen, which this AJAX call is, and wp_kses()
            // keeps the text of the tags it drops.
            'total'     => wp_kses(
                wc_price( $order->get_total(), [ 'currency' => $order->get_currency() ] ),
                [
                    'span' => [ 'class' => true ],
                    'bdi'  => [],
                    'sup'  => [],
                ]
            ),
            // The summary card adds the totals up.
            'amount'    => (float) $order->get_total(),
            'currency'  => $order->get_currency(),
            'itemCount' => (int) $order->get_item_count(),
            'customer'  => $customer,
            // Gateway titles are saved through wp_kses_post(): "&" is "&amp;".
            'payment'   => brikpanel_plain_label( $order->get_payment_method_title() ),
            // A bank transfer waits on-hold: the card says the money is not in yet.
            'awaiting'  => $order->has_status( 'on-hold' ),
            'editUrl'   => $order->get_edit_order_url(),
        ];
        if ( null !== $waiting ) {
            $record = brikpanel_order_notify_wait( $order, $row, $waiting[ $id ] ?? null, count( $new_ids ) > 2 );
            if ( $record ) {
                $hold[ $id ] = $record;
                continue;
            }
        }
        $sold_on[ $id ] = $order;
        $orders[ $id ]  = $row;
    }

    $channels = brikpanel_order_notify_channels( $sold_on );
    foreach ( $orders as $id => $row ) {
        $orders[ $id ]['channel'] = $channels[ $id ] ?? '';
    }

    // Caller animates oldest → newest.
    ksort( $orders );

    // Only the newest five are sent. When all five are new, more may have
    // come in since the caller's last look: the summary card counts them and
    // adds their totals, so it says how many orders really arrived.
    $more = null;
    if ( count( $new_ids ) === $limit ) {
        $more = brikpanel_order_notify_unsent( $statuses, $last_seen, min( $new_ids ), null, $since );
        if ( $more['count'] < 1 ) {
            $more = null;
        }
    }

    $answer = [
        'firstRun' => false,
        'baseline' => $baseline,
        'nonce'    => $nonce,
        'orders'   => array_values( $orders ),
        'more'     => $more,
    ];
    if ( null !== $waiting ) {
        // Nothing but half-written orders: the browser looks again as soon as
        // they may be whole. Next to other new orders they come with its next
        // usual look, or an import of fifty orders would ring every few
        // seconds instead of coming as one summary card.
        $again = 0;
        if ( $hold && ! $orders && ! $more ) {
            $now   = time();
            $again = BRIKPANEL_ORDER_NOTIFY_MAX_WAIT;
            foreach ( $hold as $record ) {
                $left  = BRIKPANEL_ORDER_NOTIFY_MAX_WAIT - ( $now - $record[0] );
                $again = min( $again, max( BRIKPANEL_ORDER_NOTIFY_SETTLE, min( $now - $record[2], $left ) ) );
            }
        }
        $answer['waiting'] = $hold;
        $answer['again']   = $again;
    }
    return $answer;
}
add_action( 'wp_ajax_brikpanel_check_new_orders', 'brikpanel_order_notify_ajax_check' );

/**
 * The newest order that counts as new (the statuses and the marketplace rule
 * of the alerts), printed with every admin page so a page needs no request to
 * learn it. Cached in an option until the shared data version moves (every
 * new order and status change moves it) or the rule changes, so a page view
 * adds no query while nothing happened.
 *
 * @since 3.3.61
 *
 * @return int Order id, 0 when the store has none.
 */
function brikpanel_order_notify_latest_seed() {
    $statuses = function_exists( 'brikpanel_new_order_statuses' ) ? brikpanel_new_order_statuses() : [ 'processing' ];
    $skip     = brikpanel_order_notify_marketplace_clause();
    $sig      = md5( wp_json_encode( [ $statuses, (bool) $skip ] ) );
    $ver      = function_exists( 'brikpanel_data_cache_ver' ) ? (int) brikpanel_data_cache_ver() : 0;
    $cached   = get_option( 'brikpanel_order_notify_seed' );
    if ( is_array( $cached ) && isset( $cached['ver'], $cached['sig'], $cached['id'] ) && (int) $cached['ver'] === $ver && $cached['sig'] === $sig && $ver > 0 ) {
        return (int) $cached['id'];
    }
    $query = [
        'status'  => $statuses,
        'type'    => 'shop_order',
        'limit'   => 1,
        'orderby' => 'ID',
        'order'   => 'DESC',
        'return'  => 'ids',
    ];
    if ( $skip ) {
        $query['meta_query'] = $skip; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
    }
    $ids = function_exists( 'wc_get_orders' ) ? wc_get_orders( $query ) : [];
    $id  = ! empty( $ids ) ? (int) $ids[0] : 0;
    update_option( 'brikpanel_order_notify_seed', [ 'ver' => $ver, 'sig' => $sig, 'id' => $id ], false );
    return $id;
}

/**
 * New-order alerts as a part of the shared background request (3.3.61): the
 * same answer as the old endpoint, at the "Polling interval" pace, also while
 * every tab is hidden (the cash-register sound is the point).
 *
 * @param array $parts Parts so far.
 * @return array
 */
function brikpanel_order_notify_sync_part( $parts ) {
    if ( ! current_user_can( 'manage_woocommerce' ) ) {
        return $parts;
    }
    $settings = brikpanel_order_notify_settings();
    if ( ! $settings['enabled'] ) {
        return $parts;
    }
    $parts['orders'] = [
        'every'  => (int) $settings['interval'],
        'hidden' => true,
        'run'    => static function ( array $args ) {
            return brikpanel_order_notify_check(
                isset( $args['last_seen'] ) ? absint( $args['last_seen'] ) : 0,
                ! empty( $args['known'] ),
                brikpanel_order_notify_read_waiting( $args['waiting'] ?? null )
            );
        },
    ];
    return $parts;
}
add_filter( 'brikpanel_admin_sync_parts', 'brikpanel_order_notify_sync_part' );

/**
 * New orders a poll does not send: it sends the newest five, and after a
 * busy few hours away there can be more. Counts the orders whose ID lies
 * between the two given ones and adds up their totals per currency.
 *
 * @param string[]  $statuses  Status slugs without "wc-" (brikpanel_new_order_statuses()).
 * @param int       $after_id  Last order the browser saw (not counted).
 * @param int       $before_id Oldest order the poll sends (not counted).
 * @param bool|null $hpos      Order storage; null reads WooCommerce's setting.
 * @param int       $since     Only orders created at or after this Unix time; 0 for any.
 * @return array{count:int,sums:array<string,float>}
 */
function brikpanel_order_notify_unsent( $statuses, $after_id, $before_id, $hpos = null, $since = 0 ) {
    global $wpdb;

    $out       = [ 'count' => 0, 'sums' => [] ];
    $after_id  = absint( $after_id );
    $before_id = absint( $before_id );
    $statuses  = array_values( array_filter( array_map( 'sanitize_key', (array) $statuses ) ) );
    if ( ! $statuses || $before_id <= $after_id + 1 ) {
        return $out;
    }
    if ( null === $hpos ) {
        $hpos = function_exists( 'brikpanel_wc_hpos_enabled' ) && brikpanel_wc_hpos_enabled();
    }

    // Both tables keep the status with its "wc-" prefix.
    $wc_statuses = array_map(
        static function ( $status ) {
            return 'wc-' . $status;
        },
        $statuses
    );
    $in    = implode( ', ', array_fill( 0, count( $wc_statuses ), '%s' ) );
    $args  = array_merge( $wc_statuses, [ $after_id, $before_id ] );
    $since = absint( $since );
    $date  = '';
    if ( $since ) {
        $date   = $hpos ? ' AND date_created_gmt >= %s' : ' AND p.post_date_gmt >= %s';
        $args[] = gmdate( 'Y-m-d H:i:s', $since );
    }

    // Marketplace orders are left out here too when the poll leaves them out.
    $skip = '';
    $keys = brikpanel_order_notify_skips_marketplace() ? brikpanel_marketplace_order_meta_keys() : [];
    if ( $keys ) {
        $key_in = implode( ', ', array_fill( 0, count( $keys ), '%s' ) );
        $skip   = $hpos
            ? " AND NOT EXISTS ( SELECT 1 FROM {$wpdb->prefix}wc_orders_meta mk WHERE mk.order_id = {$wpdb->prefix}wc_orders.id AND mk.meta_key IN ({$key_in}) )"
            : " AND NOT EXISTS ( SELECT 1 FROM {$wpdb->postmeta} mk WHERE mk.post_id = p.ID AND mk.meta_key IN ({$key_in}) )";
        $args   = array_merge( $args, $keys );
    }

    // The ID range starts at the last order the browser saw, so the scan is
    // a short walk along the primary key.
    if ( $hpos ) {
        $sql = "SELECT currency AS cur, COUNT(*) AS n, SUM(total_amount) AS amount
            FROM {$wpdb->prefix}wc_orders
            WHERE type = 'shop_order' AND status IN ({$in}) AND id > %d AND id < %d{$date}{$skip}
            GROUP BY currency";
    } else {
        $sql = "SELECT cur.meta_value AS cur, COUNT(*) AS n, SUM(tot.meta_value) AS amount
            FROM {$wpdb->posts} p
            LEFT JOIN {$wpdb->postmeta} tot ON tot.post_id = p.ID AND tot.meta_key = '_order_total'
            LEFT JOIN {$wpdb->postmeta} cur ON cur.post_id = p.ID AND cur.meta_key = '_order_currency'
            WHERE p.post_type = 'shop_order' AND p.post_status IN ({$in}) AND p.ID > %d AND p.ID < %d{$date}{$skip}
            GROUP BY cur.meta_value";
    }

    // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- only the placeholder list is interpolated.
    $rows = $wpdb->get_results( $wpdb->prepare( $sql, $args ) );
    foreach ( (array) $rows as $row ) {
        $n = (int) $row->n;
        if ( $n < 1 ) {
            continue;
        }
        $out['count'] += $n;
        // Very old orders may lack the currency field: they were placed in
        // the store currency.
        $cur = strtoupper( (string) preg_replace( '/[^A-Za-z0-9]/', '', (string) $row->cur ) );
        if ( '' === $cur ) {
            $cur = get_woocommerce_currency();
        }
        $out['sums'][ $cur ] = round( ( $out['sums'][ $cur ] ?? 0 ) + (float) $row->amount, 4 );
    }
    return $out;
}
