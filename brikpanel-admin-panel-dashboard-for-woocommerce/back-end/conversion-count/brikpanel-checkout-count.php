<?php
if( ! defined( 'ABSPATH' ) ) exit;

/**
 * Checkout visits for the funnel: one per visitor per day.
 *
 * Counted on the checkout page itself (template_redirect, after WooCommerce
 * sent an empty cart back), so only a client that reached checkout with
 * something in its cart gets here. Since 3.3.30 it must also be a browser
 * carrying the "this is a person" mark or a signed-in customer; anyone else
 * waits in the session until the checkout page's own tracker proves it.
 *
 * A speculative request (prefetch, prerender) is skipped here, as the bot
 * filter says. Since WordPress 6.8 every guest page asks Chromium browsers to
 * prefetch a link the moment it is pressed, and when the press becomes a
 * click the browser shows that very response without asking again: this
 * hook never sees the visit. The page reports itself instead, through the
 * visit counter once it is on screen (brikpanel_count_checkout_from_page(),
 * 3.3.64); the day's "c" flag keeps the two at one count. Before that, every
 * guest checkout reached through a pressed link went uncounted while its
 * order was counted (merynhome, December 2026).
 *
 * @return void
 */
function brikpanel_checkout_counter() {
    // Sadece sitenin ön yüzünde ve ana ödeme sayfasında çalışır.
    if ( is_admin() || wp_doing_ajax() || ! brikpanel_is_checkout_page() ) {
        return;
    }

    // Master tracking switch and cookie-consent gate. Server-side hook, so
    // the consent state is read from BrikPanel's own consent record cookie
    // (or the WP Consent API), never from the tracker script.
    if ( function_exists( 'brikpanel_frontend_tracking_allowed' ) && ! brikpanel_frontend_tracking_allowed( 'checkout' ) ) {
        return;
    }

    // Store staff are never counted.
    if ( brikpanel_is_admin_user() ) {
        return;
    }

    if ( function_exists( '_brikpanel_is_bot_ua' ) && _brikpanel_is_bot_ua() ) {
        return;
    }

    if ( function_exists( 'brikpanel_request_is_human' ) && ! brikpanel_request_is_human() ) {
        if ( function_exists( 'brikpanel_pending_add' ) ) {
            brikpanel_pending_add( 'checkout' );
        }
        return;
    }

    brikpanel_count_checkout_visit();
}
add_action('template_redirect', 'brikpanel_checkout_counter');

/**
 * Whether the current storefront page is the checkout page itself, not its
 * order-pay or order-received address. The page counter above and the visit
 * counter's settings (brikpanel_unified_tracker_config()) share this answer.
 *
 * @return bool
 */
function brikpanel_is_checkout_page() {
    if ( ! function_exists( 'is_checkout' ) || ! is_checkout() ) {
        return false;
    }
    return ! ( function_exists( 'is_wc_endpoint_url' ) && is_wc_endpoint_url() );
}

/**
 * The checkout page's own report, sent by the visit counter once the page is
 * on screen (3.3.64). See brikpanel_checkout_counter() for why the page
 * request alone misses visits a browser loaded ahead of the click.
 *
 * Called by brikpanel_ajax_unified_track() after its person check passed and
 * the day's mark went out (staff, bots and the consent gate are handled
 * there), never on the "counted when the page opened" path. The checks run
 * before brikpanel_count_checkout_visit(), whose once-per-request latch would
 * otherwise also swallow a parked visit released in the same request.
 *
 * Counts only a session that still holds a cart, the same rule the page
 * request follows: WooCommerce sends an empty cart away from checkout, so a
 * report without one is not a checkout visit. WooCommerce loads its session
 * for admin-ajax requests, so this reads what is already in memory.
 *
 * @return bool Whether a count was written.
 */
function brikpanel_count_checkout_from_page() {
    if ( function_exists( 'brikpanel_frontend_tracking_allowed' ) && ! brikpanel_frontend_tracking_allowed( 'checkout' ) ) {
        return false;
    }
    if ( ! function_exists( 'WC' ) || ! WC() || empty( WC()->session ) || ! is_object( WC()->session ) ) {
        return false;
    }
    $cart = WC()->session->get( 'cart' );
    if ( empty( $cart ) || ! is_array( $cart ) ) {
        return false;
    }
    return brikpanel_count_checkout_visit();
}

/**
 * Count one checkout visit for this browser today, unless it already has one.
 * Shared by the hook above and by the release of parked counts.
 *
 * Callers apply the tracking, staff, bot and person checks.
 *
 * @return bool Whether a count was written.
 */
function brikpanel_count_checkout_visit() {
    static $done = false;
    if ( $done ) {
        return false;
    }
    $done = true;

    // Counted today already: the mark's flag, or the cookie earlier releases
    // set (still honoured on the day this release arrives).
    if ( ( function_exists( 'brikpanel_human_has_flag' ) && brikpanel_human_has_flag( 'c' ) )
        || isset( $_COOKIE['brikpanel_checkout_count_cookie'] ) ) {
        return false;
    }

    global $wpdb;
    $table_name   = $wpdb->prefix . 'brikpanel_visitors';
    $current_date = brikpanel_store_date( 'Y-m-d' );

    $updated = $wpdb->query( $wpdb->prepare(
        "UPDATE {$table_name} SET checkout_count = checkout_count + 1 WHERE date_column = %s",
        $current_date
    ) );

    if ( ! $updated ) {
        $wpdb->insert(
            $table_name,
            [ 'date_column' => $current_date, 'checkout_count' => 1 ],
            [ '%s', '%d' ]
        );
    }

    if ( function_exists( 'brikpanel_human_mark' ) ) {
        brikpanel_human_mark( 'c' );
    }
    return true;
}


/**
 * ANA YARDIMCI FONKSİYON
 * Belirtilen tarih aralığındaki toplam ödeme sayfası ziyaretini hesaplar.
 *
 * @param string|null $start_date Başlangıç tarihi (Y-m-d formatında).
 * @param string|null $end_date Bitiş tarihi (Y-m-d formatında).
 * @return int Toplam ziyaretçi sayısı.
 */
function brikpanel_get_checkout_count($start_date = null, $end_date = null) {
    global $wpdb;
    $table_name = $wpdb->prefix . "brikpanel_visitors";

    $query = "SELECT SUM(checkout_count) FROM {$table_name} WHERE 1=1";
    $query_args = array();

    if ($start_date && $end_date) {
        $query .= " AND date_column BETWEEN %s AND %s";
        $query_args[] = $start_date;
        $query_args[] = $end_date;
    } elseif ($start_date) {
        $query .= " AND date_column = %s";
        $query_args[] = $start_date;
    }

    if (!empty($query_args)) {
        $total_visitors = $wpdb->get_var($wpdb->prepare($query, $query_args));
    } else {
        $total_visitors = $wpdb->get_var($query);
    }

    return is_null($total_visitors) ? 0 : (int) $total_visitors;
}
