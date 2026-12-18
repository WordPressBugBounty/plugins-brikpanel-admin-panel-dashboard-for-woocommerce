<?php
/**
 * BrikPanel: which code a request loads (3.3.61).
 *
 * Every admin-ajax request is an admin request to WordPress (is_admin() is
 * true), so up to 3.3.60 a storefront visitor's "still here" ping loaded every
 * BrikPanel admin screen's code: 187 files and about 8 MB of PHP, the same as
 * the dashboard, for a request that writes one row. On a busy store those pings
 * are most of the requests the server gets (measured 8 December 2026 for
 * nikash70's "slow admin" report).
 *
 * The actions below are sent by storefront pages (visitors, carts, the phone
 * app's files) and need only what a storefront request loads, so they skip the
 * admin modules (brikpanel_admin_modules_wanted()). Each one keeps its handler:
 * tools/test-hook-parity.php checks that, and that nothing else changes.
 * `define( 'BRIKPANEL_LIGHT_AJAX', false );` in wp-config.php turns this off.
 *
 * Rule file .claude/rules/hiz.md.
 *
 * @package BrikPanel
 * @since   3.3.61
 */

defined( 'ABSPATH' ) || exit;

/**
 * Admin-ajax actions that load like a storefront request.
 *
 * @return string[]
 */
function brikpanel_light_ajax_actions() {
	return array(
		// Visitor counting (back-end/tracking): the combined request and the
		// four names pages cached before 3.3.x may still send.
		'brikpanel_unified_track',
		'brikpanel_track_page_view',
		'brikpanel_track_live_visitor',
		'brikpanel_product_view',
		'brikpanel_visitor_view',
		// Abandoned carts: the address typed at checkout and in the popup.
		'brikpanel_cartab_capture',
		'brikpanel_cartab_popup_update_email',
		// The popup's signed time token (3.3.66).
		'brikpanel_cartab_token',
		// Cart share: the link of the cart on screen.
		'brikpanel_cartshare_current',
		// Consent: "forget me".
		'brikpanel_forget',
		// The phone app's files (manifest, icon, service worker) and the
		// receipt of a delivered notification.
		'brikpanel_manifest',
		'brikpanel_app_icon',
		'brikpanel_push_sw',
		'brikpanel_push_receipt',
	);
}

/**
 * The admin-ajax action of this request ('' for any other request). Only
 * decides which code loads; every handler checks its own nonce and rights.
 *
 * @return string
 */
function brikpanel_request_action() {
	static $action = null;
	if ( null === $action ) {
		$action = '';
		if ( function_exists( 'wp_doing_ajax' ) && wp_doing_ajax() ) {
			// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- only picks which code loads.
			$raw    = isset( $_REQUEST['action'] ) && is_string( $_REQUEST['action'] ) ? wp_unslash( $_REQUEST['action'] ) : '';
			$action = sanitize_key( $raw );
		}
	}
	return $action;
}

/**
 * Whether this request is one of the light admin-ajax actions.
 *
 * @return bool
 */
function brikpanel_light_request() {
	static $light = null;
	if ( null === $light ) {
		$light = false;
		if ( defined( 'BRIKPANEL_LIGHT_AJAX' ) && ! BRIKPANEL_LIGHT_AJAX ) {
			return $light;
		}
		$action = brikpanel_request_action();
		$light  = '' !== $action && in_array( $action, brikpanel_light_ajax_actions(), true );
	}
	return $light;
}

/**
 * Whether this request loads BrikPanel's admin modules: an admin request that
 * is not a light action. Used wherever the code asked is_admin() only to
 * decide what to load.
 *
 * @return bool
 */
function brikpanel_admin_modules_wanted() {
	return is_admin() && ! brikpanel_light_request();
}
