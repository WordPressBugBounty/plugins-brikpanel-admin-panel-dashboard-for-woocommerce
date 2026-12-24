<?php
/**
 * BrikPanel - old copies of our files (3.3.71).
 *
 * Why: PHP builds an admin page anew on every visit, but its scripts and
 * stylesheets may come from a cache. When a cache hands out the copy from
 * before an update, the new page runs with an old file and looks broken:
 * eljokar.com (December 2026), every order three lines tall after 3.3.68, until
 * a hard refresh; Alex's store (November 2026), a dead dashboard after 3.3.52,
 * where the old file came from the server side and a hard refresh did not help.
 * The address of each file already changes with the file (?ver=<its time>);
 * these copies got through all the same, and nothing on the screen said why.
 *
 * What it does:
 *  - Every script and stylesheet tag of ours carries the file's size on disk
 *    (data-bp-size). A small script at the top of the page compares it with the
 *    size the browser says it really used (Resource Timing, decodedBodySize:
 *    right for a copy from the browser's own cache too). No request is made.
 *    Where the browser does not say (Safari with a cached file, files served
 *    from another domain) the file is left alone.
 *  - Only when a file differs is brikpanel-fresh-files-repair.js loaded. It
 *    asks for the file past the browser's cache, which also replaces the
 *    browser's copy, and reloads the page once.
 *  - When the server side itself keeps sending the old file, nothing here can
 *    replace it: on the next page an administrator gets a small box that says
 *    so, with the cache button's own purge when a known cache is active.
 *
 * When the page does not reload by itself: after the person touched it, after a
 * form was sent, on screens that do something when opened (updates, importers,
 * links with a nonce). The browser's copy is replaced there too, so the next
 * page is right, or repairs itself. One reload per file and tab, kept in
 * sessionStorage; without storage nothing is done at all, so it cannot loop.
 *
 * A host that squeezes our files on the way (a minifier) also changes their
 * size: such a copy has no indentation left, is recognised by that and left
 * alone until the next version.
 *
 * Filter: brikpanel_fresh_files_enabled.
 *
 * @package BrikPanel
 * @since   3.3.71
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Whether this page looks for old copies of our files.
 *
 * @return bool
 */
function brikpanel_fresh_files_enabled() {
	$on = is_admin()
		&& ! wp_doing_ajax()
		&& ! ( function_exists( 'brikpanel_net_watch_slow_by_design' ) && brikpanel_net_watch_slow_by_design() )
		&& function_exists( 'brikpanel_user_can_use_interface' ) && brikpanel_user_can_use_interface()
		&& ! ( function_exists( 'brikpanel_access_should_neutralize' ) && brikpanel_access_should_neutralize() );
	/**
	 * Turns the check for old copies of BrikPanel's files on or off.
	 *
	 * @since 3.3.71
	 * @param bool $on Whether it runs on this page.
	 */
	return (bool) apply_filters( 'brikpanel_fresh_files_enabled', $on );
}

/**
 * Whether the page may reload itself: a plain visit to a screen that only
 * shows something. A sent form, a link that does something (action, nonce) or
 * a new order's draft would be repeated. Another plugin's own page is left
 * alone: nobody here knows what opening it does.
 *
 * @return bool
 */
function brikpanel_fresh_files_may_reload() {
	$method = isset( $_SERVER['REQUEST_METHOD'] ) ? strtoupper( sanitize_key( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) ) : '';
	$now    = isset( $GLOBALS['pagenow'] ) ? (string) $GLOBALS['pagenow'] : '';
	if ( 'GET' !== $method || ! in_array( $now, [ 'index.php', 'admin.php', 'edit.php', 'post.php', 'edit-tags.php', 'term.php', 'upload.php', 'users.php', 'plugins.php' ], true ) ) {
		return false;
	}
	$address = isset( $_SERVER['REQUEST_URI'] ) ? esc_url_raw( wp_unslash( $_SERVER['REQUEST_URI'] ) ) : '';
	$args    = [];
	wp_parse_str( (string) wp_parse_url( $address, PHP_URL_QUERY ), $args );
	foreach ( $args as $key => $value ) {
		if ( preg_match( '/action|nonce|token|security/i', (string) $key ) && ! ( 'action' === $key && 'edit' === $value ) ) {
			return false;
		}
	}
	$page = isset( $args['page'] ) && is_string( $args['page'] ) ? $args['page'] : '';
	return '' === $page || 0 === strpos( $page, 'brikpanel' ) || 0 === strpos( $page, 'wc-' );
}

/**
 * Address of one of our files with its time in it.
 *
 * @param string $rel Path inside the plugin.
 * @return string
 */
function brikpanel_fresh_files_url( $rel ) {
	$time = @filemtime( BRIKPANEL_PATH . $rel ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- falls back to the plugin version.
	return BRIKPANEL_URL . $rel . '?ver=' . ( $time ? (int) $time : BRIKPANEL_VERSION );
}

/**
 * What the two scripts need. The words and the cache button only for people
 * who can clear a cache.
 *
 * @return array
 */
function brikpanel_fresh_files_config() {
	$cfg = [
		'v'      => BRIKPANEL_VERSION,
		'k'      => 'brikpanel.fresh.' . get_current_blog_id(),
		'src'    => brikpanel_fresh_files_url( 'front-end/fresh-files/brikpanel-fresh-files-repair.js' ),
		'reload' => brikpanel_fresh_files_may_reload(),
	];
	if ( ! current_user_can( 'manage_options' ) ) {
		return $cfg;
	}
	$cfg['note'] = [
		// The look of the page arrival box (includes/brikpanel-net-watch.php).
		'css'   => brikpanel_fresh_files_url( 'front-end/net-watch/brikpanel-net-watch.css' ),
		'title' => __( 'An old BrikPanel file is stuck in a cache', 'brikpanel' ),
		'text'  => __( 'This page may look broken: a cache on your site, hosting or CDN keeps sending an old file. Clear that cache, then reload the page.', 'brikpanel' ),
		'still' => __( 'The old file is still coming. Clear the cache in your CDN, such as Cloudflare, or ask your hosting company to do it.', 'brikpanel' ),
		'close' => __( 'Close', 'brikpanel' ),
	];
	if ( class_exists( 'Brikpanel_Cache_Clear' ) && Brikpanel_Cache_Clear::get_active_caches() ) {
		$cfg['note']['cache'] = [
			'url'    => admin_url( 'admin-ajax.php' ),
			'action' => Brikpanel_Cache_Clear::AJAX_ACTION,
			'nonce'  => wp_create_nonce( Brikpanel_Cache_Clear::NONCE_ACTION ),
			'clear'  => __( 'Clear cache', 'brikpanel' ),
			'busy'   => __( 'Clearing cache…', 'brikpanel' ),
		];
	}
	return $cfg;
}

/**
 * Prints the check at the top of <head>, before the first stylesheet: the
 * browser keeps a limited list of the files it loaded, so the list is made
 * longer before it fills up. Same placement and guards as the page arrival
 * watch (brikpanel_net_watch_admin_head()).
 *
 * @return void
 */
function brikpanel_fresh_files_admin_head() {
	static $done = false;
	if ( $done || ! did_action( 'admin_xml_ns' ) || did_action( 'admin_head' ) ) {
		return;
	}
	$done = true;
	if ( ! brikpanel_fresh_files_enabled() ) {
		return;
	}
	$js = (string) file_get_contents( BRIKPANEL_PATH . 'front-end/fresh-files/brikpanel-fresh-files.js' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local plugin file.
	// JSON_HEX_TAG: no "<" survives, so the settings cannot close the tag.
	$cfg = wp_json_encode( brikpanel_fresh_files_config(), JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
	if ( '' === $js || ! is_string( $cfg ) ) {
		return;
	}
	wp_print_inline_script_tag( 'window.brikpanelFresh=' . $cfg . ";\n" . $js, [ 'id' => 'brikpanel-fresh-files' ] );
	add_filter( 'script_loader_tag', 'brikpanel_fresh_files_script_tag', 20, 3 );
	add_filter( 'style_loader_tag', 'brikpanel_fresh_files_style_tag', 20, 3 );
}
add_action( 'admin_enqueue_scripts', 'brikpanel_fresh_files_admin_head', PHP_INT_MAX );

/**
 * Puts the file's size on disk on the tag of one of our own files.
 *
 * @param mixed  $tag  Script or stylesheet tag, with any inline code around it.
 * @param mixed  $url  Address in the tag, escaped as WordPress printed it.
 * @param string $attr Attribute that holds the address.
 * @return mixed
 */
function brikpanel_fresh_files_tag( $tag, $url, $attr ) {
	if ( ! is_string( $tag ) || ! is_string( $url ) || 0 !== strpos( $url, BRIKPANEL_URL ) ) {
		return $tag;
	}
	$rel = substr( $url, strlen( BRIKPANEL_URL ) );
	$rel = substr( $rel, 0, strcspn( $rel, '?#' ) );
	if ( '' === $rel || false !== strpos( $rel, '..' ) ) {
		return $tag;
	}
	$size = is_file( BRIKPANEL_PATH . $rel ) ? (int) filesize( BRIKPANEL_PATH . $rel ) : 0;
	if ( $size < 1 ) {
		return $tag;
	}
	foreach ( [ '"', "'" ] as $quote ) {
		$at = strpos( $tag, ' ' . $attr . '=' . $quote . $url . $quote );
		if ( false !== $at ) {
			return substr_replace( $tag, ' data-bp-size="' . $size . '"', $at, 0 );
		}
	}
	return $tag;
}

/**
 * @param mixed  $tag    Script tag.
 * @param string $handle Script handle.
 * @param mixed  $src    Script address.
 * @return mixed
 */
function brikpanel_fresh_files_script_tag( $tag, $handle = '', $src = '' ) {
	return brikpanel_fresh_files_tag( $tag, $src, 'src' );
}

/**
 * @param mixed  $tag    Stylesheet tag.
 * @param string $handle Stylesheet handle.
 * @param mixed  $href   Stylesheet address.
 * @return mixed
 */
function brikpanel_fresh_files_style_tag( $tag, $handle = '', $href = '' ) {
	return brikpanel_fresh_files_tag( $tag, $href, 'href' );
}
