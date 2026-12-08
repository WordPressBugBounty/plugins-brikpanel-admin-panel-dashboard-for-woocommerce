<?php
/**
 * BrikPanel first data with the page (3.3.61).
 *
 * A BrikPanel screen whose content comes from one AJAX request (the products
 * list, the dashboard figures, the orders summary, the coupons list) sent that
 * request only after every stylesheet and script of the page had loaded and
 * run: on a store with many plugins, a second or more before the server even
 * started on it. Measured 8 December 2026 for nikash70's "the products list
 * takes 6-7 seconds" report.
 *
 * Now the screen names that request while it enqueues its scripts
 * (brikpanel_first_data()), and a small script at the top of <head> sends it
 * at once (front-end/shared/brikpanel-first-data.js), while the browser is
 * still reading the rest of the page. The screen's script then takes the
 * answer instead of asking again, but only for exactly the fields it would
 * have sent: any difference (a period kept in the browser, a phone coming back
 * to its place in the list) cancels the early request and the screen asks as
 * it always did.
 *
 * The rows are not printed into the page itself: other plugins' list columns
 * (Yoast, Rank Math, SEOPress, Admin Columns...) are only safe to build inside
 * an AJAX request, which is why these screens load their data that way.
 *
 * Rule file .claude/rules/hiz.md.
 *
 * @package BrikPanel
 * @since   3.3.61
 */

defined( 'ABSPATH' ) || exit;

/**
 * The requests named for this page (one per action).
 *
 * @param array|null $add A request to add.
 * @return array[]
 */
function brikpanel_first_data_queue( $add = null ) {
	static $queue = array();
	if ( is_array( $add ) && ! empty( $add['action'] ) ) {
		$queue[ $add['action'] ] = $add;
	}
	return array_values( $queue );
}

/**
 * Names the screen's first request: sent from <head>, taken by the screen's
 * script with brikpanelFirstData.json() or .jq().
 *
 * Call it from the screen's admin_enqueue_scripts callback (before priority
 * PHP_INT_MAX), with every field the script sends except the action and the
 * nonce, as the script will have them when it starts.
 *
 * @since 3.3.61
 *
 * @param string $action Admin-ajax action.
 * @param array  $fields Fields as the script sends them (nested arrays as jQuery sends them).
 * @param array  $args {
 *     Optional.
 *
 *     @type string $nonce       The nonce the script sends.
 *     @type string $nonce_field Its field name. Default 'security'.
 *     @type string $adjust      A browser-side step in brikpanel-first-data.js
 *                               for values only the browser knows.
 *     @type array  $data        Values for that step.
 * }
 * @return void
 */
function brikpanel_first_data( $action, array $fields, array $args = array() ) {
	if ( ! is_admin() || wp_doing_ajax() || did_action( 'admin_head' ) ) {
		return;
	}
	/**
	 * Whether a screen's first request is sent from the top of the page.
	 * Return false to let every screen ask for it once its scripts run, as
	 * before 3.3.61.
	 *
	 * @since 3.3.61
	 *
	 * @param bool   $send   Default true.
	 * @param string $action The request's admin-ajax action.
	 */
	if ( ! apply_filters( 'brikpanel_first_data_enabled', true, (string) $action ) ) {
		return;
	}
	brikpanel_first_data_queue(
		array(
			'action'     => sanitize_key( (string) $action ),
			'fields'     => (object) $fields,
			'nonce'      => isset( $args['nonce'] ) ? (string) $args['nonce'] : '',
			'nonceField' => isset( $args['nonce_field'] ) ? sanitize_key( (string) $args['nonce_field'] ) : 'security',
			// A step name of brikpanel-first-data.js, case kept ('ordersRange').
			'adjust'     => isset( $args['adjust'] ) ? (string) preg_replace( '/[^A-Za-z0-9_]/', '', (string) $args['adjust'] ) : '',
			'data'       => isset( $args['data'] ) && is_array( $args['data'] ) ? (object) $args['data'] : new stdClass(),
		)
	);
}

/**
 * The helper script, read once per request.
 *
 * @return string
 */
function brikpanel_first_data_script() {
	static $code = null;
	if ( null === $code ) {
		$file = BRIKPANEL_PATH . 'front-end/shared/brikpanel-first-data.js';
		$code = is_readable( $file ) ? (string) file_get_contents( $file ) : ''; // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- a local file of this plugin, printed inline.
	}
	return $code;
}

/**
 * Prints the helper and the named requests at the top of <head>: after the
 * screens enqueued their scripts (admin_enqueue_scripts) and the early
 * viewport meta, before the stylesheets (print_admin_styles, priority 20).
 *
 * @return void
 */
function brikpanel_first_data_print() {
	static $printed = false;
	if ( $printed || wp_doing_ajax() || ! did_action( 'admin_xml_ns' ) || did_action( 'admin_head' ) ) {
		return;
	}
	$queue = brikpanel_first_data_queue();
	$code  = $queue ? brikpanel_first_data_script() : '';
	if ( '' === $code ) {
		return;
	}
	$printed = true;
	$cfg     = array(
		'url'  => admin_url( 'admin-ajax.php' ),
		'reqs' => $queue,
	);
	wp_print_inline_script_tag(
		$code . "\nwindow.brikpanelFirstData.go(" . wp_json_encode( $cfg, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES ) . ');',
		array( 'id' => 'brikpanel-first-data' )
	);
}
add_action( 'admin_print_styles', 'brikpanel_first_data_print', 1 );
