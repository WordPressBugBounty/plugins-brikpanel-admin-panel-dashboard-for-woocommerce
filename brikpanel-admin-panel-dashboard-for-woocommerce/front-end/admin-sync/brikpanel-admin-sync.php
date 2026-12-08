<?php
/**
 * BrikPanel admin sync (3.3.61).
 *
 * One background request per browser keeps every open BrikPanel screen up to
 * date: the top bar's live count and bell, the Store Health shield, new-order
 * alerts and the dashboard's Live card.
 *
 * Before 3.3.61 each of those polled on its own, from every open tab, and each
 * fired once more the moment a page opened: 2-3 requests at every page load and
 * 5-7 a minute per open screen, each one a full WordPress load (about a second
 * on a store with many plugins). Measured 8 December 2026 for nikash70's
 * "slow products list, many requests" report.
 *
 * Now:
 *  - a page prints the first values itself, so opening a screen asks for
 *    nothing;
 *  - one tab per browser (the one on screen last) asks for everything that is
 *    due in a single request and hands the answer to the other tabs;
 *  - while every tab is hidden, only parts that must keep running (new orders,
 *    for the cash-register sound) are asked for.
 *
 * A feature adds a part through the `brikpanel_admin_sync_parts` filter instead
 * of starting its own timer (rule file .claude/rules/hiz.md):
 *
 *   add_filter( 'brikpanel_admin_sync_parts', function ( $parts ) {
 *       $parts['my_part'] = [
 *           'every'     => 60,     // seconds between two answers (at least)
 *           'hidden'    => false,  // keeps running while every tab is hidden
 *           'available' => current_user_can( 'manage_woocommerce' ),
 *           'run'       => function ( array $args ) { return [ ... ]; },
 *       ];
 *       return $parts;
 *   } );
 *
 * and listens in JS with window.brikpanelAdminSync.on( 'my_part', fn ).
 *
 * @package BrikPanel
 * @since   3.3.61
 */

defined( 'ABSPATH' ) || exit;

/** Nonce action of the sync request. */
const BRIKPANEL_ADMIN_SYNC_NONCE = 'brikpanel_admin_sync';

/** Largest request body the endpoint reads (the parts and their arguments). */
const BRIKPANEL_ADMIN_SYNC_MAX_BYTES = 8192;

/**
 * The parts this user can receive, normalised. Each part:
 *   every   int   seconds between two answers, 10-600
 *   hidden  bool  also asked for while every tab is hidden
 *   run     callable( array $args ): array  builds the answer
 *
 * Unavailable parts (the user lacks the capability, the feature is off) are
 * left out, so the page never lists them and the endpoint never runs them.
 *
 * @return array<string, array{every:int, hidden:bool, run:callable}>
 */
function brikpanel_admin_sync_parts() {
	static $cache = array();
	$user = get_current_user_id();
	if ( isset( $cache[ $user ] ) ) {
		return $cache[ $user ];
	}
	$parts = array();
	/**
	 * Parts of the shared background request.
	 *
	 * @since 3.3.61
	 *
	 * @param array $parts id => [ every, hidden, available, run ].
	 */
	foreach ( (array) apply_filters( 'brikpanel_admin_sync_parts', array() ) as $id => $part ) {
		$id = sanitize_key( (string) $id );
		if ( '' === $id || ! is_array( $part ) || empty( $part['run'] ) || ! is_callable( $part['run'] ) ) {
			continue;
		}
		if ( array_key_exists( 'available', $part ) && ! $part['available'] ) {
			continue;
		}
		$parts[ $id ] = array(
			'every'  => max( 10, min( 600, (int) ( isset( $part['every'] ) ? $part['every'] : 30 ) ) ),
			'hidden' => ! empty( $part['hidden'] ),
			'run'    => $part['run'],
		);
	}
	$cache[ $user ] = $parts;
	return $parts;
}

/**
 * The endpoint: runs the asked parts and answers with all of them at once.
 *
 * POST: security (nonce), parts (JSON object: part id => arguments object).
 * Answer: { v, ver, t, nonce, parts: { id: data }, errors: { id: "failed" } }.
 * Every part runs on its own (a failing part does not take the others down)
 * and only when this user may receive it. The answer carries a fresh nonce, so
 * a tab left open for days keeps working.
 *
 * @return void
 */
function brikpanel_admin_sync_ajax() {
	if ( ! check_ajax_referer( BRIKPANEL_ADMIN_SYNC_NONCE, 'security', false ) ) {
		wp_send_json_error( array( 'code' => 'nonce' ), 403 );
	}
	// A small JSON object of part ids and numbers; each part checks its own values.
	$raw = isset( $_POST['parts'] ) ? sanitize_text_field( wp_unslash( $_POST['parts'] ) ) : '';
	if ( ! is_string( $raw ) || strlen( $raw ) > BRIKPANEL_ADMIN_SYNC_MAX_BYTES ) {
		wp_send_json_error( array( 'code' => 'size' ), 400 );
	}
	$asked = json_decode( $raw, true );
	if ( ! is_array( $asked ) ) {
		$asked = array();
	}

	$parts  = brikpanel_admin_sync_parts();
	$out    = array();
	$errors = array();
	foreach ( $asked as $id => $args ) {
		$id = sanitize_key( (string) $id );
		if ( ! isset( $parts[ $id ] ) ) {
			continue;
		}
		try {
			$out[ $id ] = call_user_func( $parts[ $id ]['run'], is_array( $args ) ? $args : array() );
		} catch ( Throwable $e ) {
			$errors[ $id ] = 'failed';
		}
	}

	wp_send_json_success(
		array(
			'v'      => 1,
			'ver'    => function_exists( 'brikpanel_data_cache_ver' ) ? (int) brikpanel_data_cache_ver() : 0,
			't'      => time(),
			'nonce'  => wp_create_nonce( BRIKPANEL_ADMIN_SYNC_NONCE ),
			'parts'  => (object) $out,
			'errors' => (object) $errors,
		)
	);
}
add_action( 'wp_ajax_brikpanel_admin_sync', 'brikpanel_admin_sync_ajax' );

/**
 * Registers the sync script on admin pages that have at least one part for
 * this user. Features that use it add 'brikpanel_admin_sync' to their own
 * script's dependencies (brikpanel_admin_sync_dep()), so it runs first.
 *
 * @return void
 */
function brikpanel_admin_sync_register() {
	if ( ! is_admin() || wp_doing_ajax() ) {
		return;
	}
	$parts = brikpanel_admin_sync_parts();
	if ( ! $parts ) {
		return;
	}
	$file = BRIKPANEL_PATH . 'front-end/admin-sync/brikpanel-admin-sync.js';
	wp_register_script(
		'brikpanel_admin_sync',
		BRIKPANEL_URL . 'front-end/admin-sync/brikpanel-admin-sync.js',
		array(),
		file_exists( $file ) ? (string) filemtime( $file ) : BRIKPANEL_VERSION,
		true
	);
	$list = array();
	foreach ( $parts as $id => $part ) {
		$list[ $id ] = array(
			'every'  => $part['every'],
			'hidden' => $part['hidden'],
		);
	}
	$cfg = array(
		'ajaxUrl' => admin_url( 'admin-ajax.php' ),
		'nonce'   => wp_create_nonce( BRIKPANEL_ADMIN_SYNC_NONCE ),
		// Shared state is per site and person: subdirectory multisite sites
		// share one browser origin, and two people can share a browser.
		'blog'    => get_current_blog_id(),
		'user'    => get_current_user_id(),
		'parts'   => $list,
		'ver'     => function_exists( 'brikpanel_data_cache_ver' ) ? (int) brikpanel_data_cache_ver() : 0,
	);
	wp_add_inline_script( 'brikpanel_admin_sync', 'window.brikpanelAdminSyncCfg = ' . wp_json_encode( $cfg, JSON_HEX_TAG | JSON_HEX_AMP ) . ';', 'before' );
}
add_action( 'admin_enqueue_scripts', 'brikpanel_admin_sync_register', 1 );

/**
 * Dependency list for a script that uses the sync: ['brikpanel_admin_sync']
 * when the sync runs on this page for this user, else [] (the script then
 * falls back to its own requests).
 *
 * @return string[]
 */
function brikpanel_admin_sync_dep() {
	return wp_script_is( 'brikpanel_admin_sync', 'registered' ) ? array( 'brikpanel_admin_sync' ) : array();
}
