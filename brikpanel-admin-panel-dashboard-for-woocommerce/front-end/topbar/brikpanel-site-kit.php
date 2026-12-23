<?php
/**
 * BrikPanel - Site Kit by Google in the top bar
 *
 * On the edit screen of a published product, page or post, Site Kit puts a
 * button in WordPress's own bar. It opens that page's Google numbers for the
 * last 28 days: impressions and clicks from Search Console, users and sessions
 * from Analytics. BrikPanel's bar hides WordPress's, and BrikPanel's product
 * screen is not the screen Site Kit waits for, so the button was missing there
 * (wp.org, sizulku, 23 December 2026). Its files were not: the product screen
 * poses as WordPress's own while other plugins load their files
 * (includes/brikpanel-enqueue.php), so products opened with 25 Site Kit
 * scripts, 1.7 MB compressed, for a button that never came.
 *
 * How it works now:
 *
 *  - Site Kit is asked, not copied. brikpanel_site_kit_markup() runs Site Kit's
 *    own admin bar code as on WordPress's edit screen of that post and takes
 *    what it adds. Every rule of Site Kit's holds by itself: its own switch
 *    ("Display relevant page stats in the Admin bar"), who is connected, which
 *    roles may see shared numbers, published pages only.
 *  - Its files come when the button is first pressed. Wherever ours is the bar
 *    on the screen Site Kit is told not to load them with the page
 *    (brikpanel_site_kit_hold_back()); the press fetches them from
 *    brikpanel_site_kit_serve() and Site Kit's own script draws the box
 *    (initSiteKit() in brikpanel-topbar.js).
 *  - The button is an item of the "Top bar items" setting, on by default, next
 *    to Site Kit's own switch (owner decision, 23 December 2026: both).
 *
 * Nothing here runs, and nothing is printed, without Site Kit.
 *
 * @package BrikPanel
 * @since 3.3.69
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** The button's key in the "Top bar items" setting. */
const BRIKPANEL_SITE_KIT_ITEM = 'site_kit';

/** admin-post.php action that hands out Site Kit's files; also the nonce's prefix. */
const BRIKPANEL_SITE_KIT_ACTION = 'brikpanel_site_kit';

/**
 * Whether Site Kit is running on this site.
 *
 * @return bool
 */
function brikpanel_site_kit_active() {
	return defined( 'GOOGLESITEKIT_PLUGIN_MAIN_FILE' ) && is_string( GOOGLESITEKIT_PLUGIN_MAIN_FILE );
}

/**
 * Site Kit's "G", in the colour of the text around it.
 *
 * @return string
 */
function brikpanel_site_kit_icon() {
	return '<svg width="13" height="13" viewBox="0 0 43 44" fill="currentColor" aria-hidden="true"><path d="M42.5 18H22v8.5h11.8C32.7 31.9 28.1 35 22 35c-7.2 0-13-5.8-13-13S14.8 9 22 9c3.1 0 5.9 1.1 8.1 2.9l6.4-6.4C32.6 2.1 27.6 0 22 0 9.8 0 0 9.8 0 22s9.8 22 22 22c11 0 21-8 21-22 0-1.3-.2-2.7-.5-4z"/></svg>';
}

/**
 * Whether Site Kit is being asked by us right now. brikpanel_site_kit_hold_back()
 * lets Site Kit's own answer through while it is.
 *
 * @param bool|null $set True when a question starts, false when it ends, null to read.
 * @return bool
 */
function brikpanel_site_kit_asking( $set = null ) {
	static $depth = 0;
	if ( null !== $set ) {
		$depth = max( 0, $depth + ( $set ? 1 : -1 ) );
	}
	return $depth > 0;
}

/**
 * Whether this is BrikPanel's own product screen.
 *
 * @return bool
 */
function brikpanel_site_kit_on_product_screen() {
	return function_exists( 'brikpanel_isolation_current_page' ) && 'brikpanel-product-editor' === brikpanel_isolation_current_page();
}

/**
 * Keeps Site Kit's files off the page, and its button out of WordPress's hidden
 * bar, wherever BrikPanel's bar carries the button instead. On BrikPanel's
 * product screen always: with BrikPanel's bar switched off Site Kit has no
 * button there either.
 *
 * Site Kit's own filter, asked last of all its rules: a "no" of Site Kit's stays
 * a "no". The block editor, where BrikPanel's bar stands down, and the shop's
 * pages keep Site Kit as it is.
 *
 * @param mixed $show Site Kit's answer so far.
 * @return mixed
 */
function brikpanel_site_kit_hold_back( $show ) {
	if ( ! $show || ! is_admin() || brikpanel_site_kit_asking() ) {
		return $show;
	}
	if ( brikpanel_site_kit_on_product_screen() || ( function_exists( 'brikpanel_topbar_is_rendering' ) && brikpanel_topbar_is_rendering() ) ) {
		return false;
	}
	return $show;
}
add_filter( 'googlesitekit_show_admin_bar_menu', 'brikpanel_site_kit_hold_back', PHP_INT_MAX );

/**
 * The saved post this screen is open on: a product on BrikPanel's product
 * screen, or any post on WordPress's own edit screen. Null elsewhere and for a
 * post that is only being created.
 *
 * @return WP_Post|null
 */
function brikpanel_site_kit_post() {
	if ( brikpanel_site_kit_on_product_screen() ) {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the product being edited; Site Kit checks who may see its numbers.
		$id   = isset( $_GET['product_id'] ) && is_scalar( $_GET['product_id'] ) ? absint( wp_unslash( $_GET['product_id'] ) ) : 0;
		$post = $id ? get_post( $id ) : null;
		return $post instanceof WP_Post && 'product' === $post->post_type ? $post : null;
	}
	$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
	if ( ! $screen instanceof WP_Screen || 'post' !== $screen->base || 'add' === $screen->action ) {
		return null;
	}
	$post = get_post();
	return $post instanceof WP_Post ? $post : null;
}

/**
 * Site Kit's own callbacks on a hook, in the order WordPress runs them.
 *
 * @param string $hook Hook name.
 * @return callable[]
 */
function brikpanel_site_kit_callbacks( $hook ) {
	global $wp_filter;
	$out = array();
	if ( ! brikpanel_site_kit_active() || ! function_exists( 'brikpanel_callback_plugin_dir' ) || empty( $wp_filter[ $hook ] ) || ! is_object( $wp_filter[ $hook ] ) ) {
		return $out;
	}
	$dir = strtolower( dirname( plugin_basename( GOOGLESITEKIT_PLUGIN_MAIN_FILE ) ) );
	foreach ( (array) $wp_filter[ $hook ]->callbacks as $list ) {
		foreach ( (array) $list as $entry ) {
			if ( ! empty( $entry['function'] ) && brikpanel_callback_plugin_dir( $entry['function'] ) === $dir ) {
				$out[] = $entry['function'];
			}
		}
	}
	return $out;
}

/**
 * Runs a task as on WordPress's own edit screen of a post, then puts the page's
 * own screen back. The screen is set without the current_screen action, so no
 * other plugin is told that the page changed.
 *
 * @param WP_Post  $post Post to be edited.
 * @param callable $task What to run there.
 * @return mixed The task's answer, null when it failed.
 */
function brikpanel_site_kit_on_edit_screen( WP_Post $post, callable $task ) {
	$saved = array();
	foreach ( array( 'current_screen', 'pagenow', 'hook_suffix', 'typenow', 'post' ) as $name ) {
		$saved[ $name ] = isset( $GLOBALS[ $name ] ) ? $GLOBALS[ $name ] : null;
	}
	brikpanel_site_kit_asking( true );
	try {
		$GLOBALS['current_screen'] = WP_Screen::get( $post->post_type );
		$GLOBALS['pagenow']        = 'post.php';
		$GLOBALS['hook_suffix']    = 'post.php';
		$GLOBALS['typenow']        = $post->post_type;
		$GLOBALS['post']           = $post;
		return call_user_func( $task );
	} catch ( \Throwable $e ) {
		error_log( '[BrikPanel] Site Kit could not be asked for its top bar button: ' . $e->getMessage() );
		return null;
	} finally {
		foreach ( $saved as $name => $value ) {
			$GLOBALS[ $name ] = $value;
		}
		brikpanel_site_kit_asking( false );
	}
}

/**
 * The box Site Kit would hang under its button on WordPress's own edit screen
 * of this post. '' when Site Kit shows no button there: not published, not
 * connected, no right to the numbers, or switched off in Site Kit's settings.
 *
 * @param WP_Post $post Post being edited.
 * @return string
 */
function brikpanel_site_kit_markup( WP_Post $post ) {
	static $asked = array();
	$key = $post->ID . ':' . get_current_user_id();
	if ( ! isset( $asked[ $key ] ) ) {
		if ( ! class_exists( 'WP_Admin_Bar' ) ) {
			require_once ABSPATH . WPINC . '/class-wp-admin-bar.php';
		}
		$html = brikpanel_site_kit_on_edit_screen(
			$post,
			static function () {
				$bar = new WP_Admin_Bar();
				foreach ( brikpanel_site_kit_callbacks( 'admin_bar_menu' ) as $callback ) {
					call_user_func( $callback, $bar );
				}
				$node = $bar->get_node( 'google-site-kit' );
				return $node && is_array( $node->meta ) && isset( $node->meta['html'] ) ? $node->meta['html'] : '';
			}
		);
		$asked[ $key ] = is_string( $html ) ? $html : '';
	}
	return $asked[ $key ];
}

/**
 * The post whose Google numbers the button opens on this screen, or null when
 * there is no button: no Site Kit, not an edit screen, hidden in "Top bar
 * items" (for everybody or for this person's role), or Site Kit says no.
 *
 * @return WP_Post|null
 */
function brikpanel_site_kit_button_post() {
	if ( ! brikpanel_site_kit_active() || ! function_exists( 'brikpanel_topbar_item_is_visible' ) ) {
		return null;
	}
	$post = brikpanel_site_kit_post();
	if ( ! $post || ! brikpanel_topbar_item_is_visible( BRIKPANEL_SITE_KIT_ITEM ) || '' === brikpanel_site_kit_markup( $post ) ) {
		return null;
	}
	return $post;
}

/**
 * The button and its box, at the end of the bar's left side: it is there on
 * edit screens only, and at any other place its coming and going would push the
 * other controls from one page to the next.
 *
 * @return void
 */
function brikpanel_site_kit_render_button() {
	$post = brikpanel_site_kit_button_post();
	if ( ! $post ) {
		return;
	}
	$files = add_query_arg(
		array(
			'action'   => BRIKPANEL_SITE_KIT_ACTION,
			'post'     => $post->ID,
			'_wpnonce' => wp_create_nonce( BRIKPANEL_SITE_KIT_ACTION . '_' . $post->ID ),
		),
		admin_url( 'admin-post.php' )
	);
	// The page's own report in Site Kit, where "More details" leads too.
	$report = add_query_arg( 'permaLink', rawurlencode( (string) get_permalink( $post ) ), admin_url( 'admin.php?page=googlesitekit-dashboard' ) );
	$name   = __( 'Site Kit: Google stats for this page', 'brikpanel' );
	// Its message for browsers without JavaScript has no place in a box that
	// only JavaScript opens.
	$box = (string) preg_replace( '#<noscript\b.*?</noscript>#is', '', brikpanel_site_kit_markup( $post ) );
	// The wrapper's id is the one Site Kit's script looks for.
	?>
	<div class="brikpanel-topbar-menu brikpanel-topbar-sitekit" id="wp-admin-bar-google-site-kit" data-topbar-menu="site-kit" data-files="<?php echo esc_url( $files ); ?>">
		<button type="button" class="brikpanel-topbar-sitekit-btn" data-topbar-toggle="site-kit" aria-haspopup="dialog" aria-expanded="false" aria-label="<?php echo esc_attr( $name ); ?>" title="<?php echo esc_attr( $name ); ?>">
			<?php brikpanel_site_kit_print_icon(); ?>
			<span class="brikpanel-topbar-sitekit-label"><?php esc_html_e( 'Site Kit', 'brikpanel' ); ?></span>
		</button>
		<div class="brikpanel-topbar-dropdown brikpanel-topbar-sitekit-panel" role="dialog" aria-label="<?php echo esc_attr( $name ); ?>">
			<div class="brikpanel-topbar-sitekit-wait" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
			<p class="brikpanel-topbar-sitekit-failed" role="alert" hidden><?php esc_html_e( 'Something went wrong. Please try again.', 'brikpanel' ); ?> <a href="<?php echo esc_url( $report ); ?>"><?php esc_html_e( 'Open Site Kit', 'brikpanel' ); ?></a></p>
			<?php echo wp_kses_post( $box ); ?>
		</div>
	</div>
	<?php
}

/**
 * On a phone the button is a row of the profile menu, with its name.
 *
 * @return void
 */
function brikpanel_site_kit_render_phone_row() {
	if ( ! brikpanel_site_kit_button_post() ) {
		return;
	}
	?>
	<button type="button" class="brikpanel-topbar-dropdown-item brikpanel-topbar-phone-row" role="menuitem" data-topbar-open="site-kit">
		<?php brikpanel_site_kit_print_icon(); ?>
		<span><?php esc_html_e( 'Site Kit', 'brikpanel' ); ?></span>
	</button>
	<?php
}

/**
 * Prints the "G".
 *
 * @return void
 */
function brikpanel_site_kit_print_icon() {
	echo wp_kses(
		brikpanel_site_kit_icon(),
		array(
			'svg'  => array( 'width' => true, 'height' => true, 'viewbox' => true, 'fill' => true, 'aria-hidden' => true ),
			'path' => array( 'd' => true ),
		)
	);
}

/**
 * Answers the button's first press: Site Kit's stylesheet, data and scripts for
 * this post, as tags in the order they have to run. admin-post.php and not
 * admin-ajax.php: Site Kit shows nothing where WordPress has no admin bar, and
 * WordPress says so for every AJAX request.
 *
 * Only reads. Whoever cannot see the button gets nothing: the same item rules,
 * Site Kit's own, the right to edit the post, and a nonce for this one post.
 *
 * @return void
 */
function brikpanel_site_kit_serve() {
	$id    = isset( $_GET['post'] ) && is_scalar( $_GET['post'] ) ? absint( wp_unslash( $_GET['post'] ) ) : 0;
	$nonce = isset( $_GET['_wpnonce'] ) && is_string( $_GET['_wpnonce'] ) ? sanitize_text_field( wp_unslash( $_GET['_wpnonce'] ) ) : '';
	$post  = $id && wp_verify_nonce( $nonce, BRIKPANEL_SITE_KIT_ACTION . '_' . $id ) ? get_post( $id ) : null;

	nocache_headers();
	header( 'Content-Type: text/html; charset=' . get_option( 'blog_charset' ) );
	header( 'X-Content-Type-Options: nosniff' );
	header( 'X-Robots-Tag: noindex' );

	if ( ! $post instanceof WP_Post
		|| ! current_user_can( 'edit_post', $post->ID )
		|| ! brikpanel_site_kit_active()
		|| ! brikpanel_topbar_item_is_visible( BRIKPANEL_SITE_KIT_ITEM )
		|| '' === brikpanel_site_kit_markup( $post )
	) {
		status_header( 403 );
		exit;
	}

	$sent = brikpanel_site_kit_on_edit_screen(
		$post,
		static function () {
			$before = array( wp_styles()->queue, wp_scripts()->queue );
			foreach ( brikpanel_site_kit_callbacks( 'admin_enqueue_scripts' ) as $callback ) {
				call_user_func( $callback, 'post.php' );
			}
			// Site Kit fills in its data (the page's address, its numbers' dates,
			// the request keys) when WordPress is about to print.
			foreach ( array( 'admin_print_styles', 'admin_print_scripts' ) as $hook ) {
				foreach ( brikpanel_site_kit_callbacks( $hook ) as $callback ) {
					call_user_func( $callback );
				}
			}
			$styles  = array_values( array_diff( (array) wp_styles()->queue, (array) $before[0] ) );
			$scripts = array_values( array_diff( (array) wp_scripts()->queue, (array) $before[1] ) );
			if ( ! in_array( 'googlesitekit-adminbar', $scripts, true ) ) {
				return false;
			}
			// The box uses the bar's own typeface, so Google's fonts are left out.
			wp_styles()->done[] = 'googlesitekit-fonts';
			wp_styles()->do_items( $styles );
			wp_scripts()->do_items( $scripts );
			return true;
		}
	);
	if ( $sent ) {
		// The browser runs nothing before this mark has arrived.
		echo '<template id="brikpanel-site-kit-end"></template>';
	} elseif ( ! headers_sent() ) {
		status_header( 500 );
	}
	exit;
}
add_action( 'admin_post_' . BRIKPANEL_SITE_KIT_ACTION, 'brikpanel_site_kit_serve' );
