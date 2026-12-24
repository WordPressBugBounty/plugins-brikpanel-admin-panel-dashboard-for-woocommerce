<?php
/**
 * BrikPanel - the scripts behind other plugins' notices (3.3.72).
 *
 * Why: BrikPanel's own pages leave other plugins' scripts out, so that they
 * open fast (includes/brikpanel-asset-isolation.php). Their notices come all
 * the same, WordPress prints those on every admin screen, and a notice's button
 * is often nothing but a call into its plugin's script. So it stood there dead:
 * on the dashboard Wordfence's red "Do you want Wordfence to stay up-to-date
 * automatically?" took neither "Yes" nor "No thanks", because both call
 * wordfenceExt, which lives in a file that was not on the page (24 December
 * 2026). A notice in the top bar's bell could be closed, but its plugin never
 * heard of it and brought it back on the next page.
 *
 * The rule: a plugin's scripts come with its notice. The other plugins' stay
 * out as before.
 *
 *  - While WordPress prints the notices, every callback of a plugin (or theme)
 *    whose scripts were left out is watched: did it print something, and what.
 *  - A notice on the page (red ones, or all of them when "Hide third-party
 *    admin notices" is off) that has something to press: its plugin's scripts go
 *    back in line and WordPress prints them at the end of the page, as on any
 *    other admin screen.
 *  - The same in the bell: most visits never open it, and one store has ten
 *    notices in there. Those scripts travel asleep, in a <template> at the end
 *    of the page, and run when the bell is opened for the first time
 *    (initNoticeScripts() in front-end/topbar/brikpanel-topbar.js).
 *  - A notice with only text and real links needs nothing and brings nothing.
 *
 * No plugin is named here on purpose: which one a notice comes from is read from
 * the code that prints it.
 *
 * Runs only on pages where the sweep took something off. Nothing is stored.
 *
 * @package BrikPanel
 * @since   3.3.72
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Brings the scripts of the plugins whose notices are on the page.
 */
final class Brikpanel_Notice_Scripts {

	/**
	 * Scripts the sweep took off this page: handle => address, lower-cased.
	 *
	 * @var array<string, string>
	 */
	private static $left_out = array();

	/**
	 * What the watched callbacks printed: the folders each one's scripts are
	 * served from, and its output.
	 *
	 * @var array<int, array{0: string[], 1: string}>
	 */
	private static $printed = array();

	/**
	 * Notices that went into the bell, as they were printed.
	 *
	 * @var string[]
	 */
	private static $collected = array();

	/**
	 * Scripts that wait for the bell to be opened.
	 *
	 * @var string[]
	 */
	private static $for_bell = array();

	/**
	 * Callbacks being watched on the current hook: priority, key, callback.
	 *
	 * @var array<int, array{0: int, 1: string, 2: callable}>
	 */
	private static $watched = array();

	/**
	 * How deep our own output buffer is, 0 when none is open.
	 *
	 * @var int
	 */
	private static $level = 0;

	/**
	 * How many notes there were before the current hook.
	 *
	 * @var int
	 */
	private static $since = 0;

	/**
	 * Notes a script the sweep took off this page. The first one starts the watch.
	 *
	 * @param string $handle Script handle.
	 * @param string $src    Its address.
	 * @return void
	 */
	public static function left_out( $handle, $src ) {
		if ( ! self::$left_out ) {
			foreach ( array( 'admin_notices', 'user_admin_notices', 'network_admin_notices', 'all_admin_notices' ) as $hook ) {
				// One step inside the collector's own buffer (brikpanel_suppress_foreign_notices()).
				add_action( $hook, array( __CLASS__, 'start' ), 1 - PHP_INT_MAX );
				add_action( $hook, array( __CLASS__, 'stop' ), PHP_INT_MAX - 1 );
				// Some print at the very last priority (WPML): the watch stays on until then.
				add_action( $hook, array( __CLASS__, 'restore' ), PHP_INT_MAX );
			}
			// First of all in the footer: some plugins print a part there only while their script is in line.
			add_action( 'admin_footer', array( __CLASS__, 'bring' ), -PHP_INT_MAX );
			add_action( 'admin_print_footer_scripts', array( __CLASS__, 'print_for_bell' ), PHP_INT_MAX );
		}
		self::$left_out[ (string) $handle ] = strtolower( (string) $src );
	}

	/**
	 * Before a notice hook's callbacks run: puts a watch on those whose
	 * scripts were left out. The callback keeps its key, so has_action() and
	 * remove_action() go on working; restore() puts the original back.
	 *
	 * @return void
	 */
	public static function start() {
		global $wp_filter;
		$hook = current_action();
		if ( empty( $wp_filter[ $hook ] ) || ! $wp_filter[ $hook ] instanceof WP_Hook ) {
			return;
		}
		self::$watched = array();
		foreach ( $wp_filter[ $hook ]->callbacks as $priority => $entries ) {
			foreach ( (array) $entries as $key => $entry ) {
				$folders = empty( $entry['function'] ) ? array() : self::folders( $entry['function'] );
				if ( ! $folders || ! self::scripts_of( $folders ) ) {
					continue;
				}
				self::$watched[] = array( $priority, $key, $entry['function'] );
				$wp_filter[ $hook ]->callbacks[ $priority ][ $key ]['function'] = self::watch( $entry['function'], $folders );
			}
		}
		self::$since = count( self::$printed );
		ob_start();
		self::$level = ob_get_level();
	}

	/**
	 * The callbacks of a notice hook have run, but for those at the very last
	 * priority: hands the output on, so that the collector finds it there.
	 *
	 * @return void
	 */
	public static function stop() {
		// Only our own buffer: a plugin that hides notices may have one open on top.
		if ( self::$level && ob_get_level() === self::$level ) {
			$output = (string) ob_get_contents();
			foreach ( array_slice( self::$printed, self::$since, null, true ) as $i => $one ) {
				if ( ! self::survives( $one[1], $output ) ) {
					unset( self::$printed[ $i ] );
				}
			}
			ob_end_flush();
		}
		self::$level = 0;
	}

	/**
	 * The hook is over: every callback is its own again.
	 *
	 * @return void
	 */
	public static function restore() {
		global $wp_filter;
		$hook = current_action();
		foreach ( self::$watched as $one ) {
			list( $priority, $key, $callback ) = $one;
			if ( isset( $wp_filter[ $hook ]->callbacks[ $priority ][ $key ] ) ) {
				$wp_filter[ $hook ]->callbacks[ $priority ][ $key ]['function'] = $callback;
			}
		}
		self::$watched = array();
	}

	/**
	 * Whether what a callback printed is still in the output. A "hide all
	 * notices" snippet throws it away again, and then nobody can press it. A
	 * notice that was only changed on the way keeps its words.
	 *
	 * @param string $html   What the callback printed.
	 * @param string $output What is left of the hook's output.
	 * @return bool
	 */
	private static function survives( $html, $output ) {
		if ( false !== strpos( $output, $html ) ) {
			return true;
		}
		$words = '';
		foreach ( (array) preg_split( '/<[^>]*>/', $html ) as $piece ) {
			$piece = trim( (string) $piece );
			$words = strlen( $piece ) > strlen( $words ) ? $piece : $words;
		}
		return '' === $words || false !== strpos( $output, $words );
	}

	/**
	 * The callback, with a note of what it prints.
	 *
	 * @param callable $callback Notice callback of another plugin or the theme.
	 * @param string[] $folders  Where its scripts are served from.
	 * @return Closure
	 */
	private static function watch( $callback, array $folders ) {
		return static function () use ( $callback, $folders ) {
			// At the last priority every buffer may be closed already, or only PHP's own be
			// open, which empties itself as it fills. Never one on top of another plugin's:
			// this callback may be the one that closes it.
			$status = ob_get_status();
			$own    = ! $status || ! empty( $status['chunk_size'] );
			if ( $own ) {
				ob_start();
			}
			$level  = ob_get_level();
			$before = (int) ob_get_length();
			$answer = call_user_func_array( $callback, func_get_args() );
			// A callback that opens or closes a buffer itself: what it printed cannot be told.
			if ( ob_get_level() === $level ) {
				$html = (string) substr( (string) ob_get_contents(), $before );
				if ( $own ) {
					ob_end_flush();
				}
				if ( '' !== trim( $html ) ) {
					self::$printed[] = array( $folders, $html );
				}
			}
			return $answer;
		};
	}

	/**
	 * Notes a notice the collector moved into the bell.
	 *
	 * @param string $block The notice, as it was printed.
	 * @return void
	 */
	public static function collected( $block ) {
		if ( self::$printed ) {
			self::$collected[] = (string) $block;
		}
	}

	/**
	 * The page is drawn, its scripts are not printed yet: sorts out whose
	 * scripts it needs after all, now or when the bell is opened.
	 *
	 * @return void
	 */
	public static function bring() {
		// Without BrikPanel's bar the collected notices wait in a box on the page itself.
		$bar  = function_exists( 'brikpanel_topbar_is_rendering' ) && brikpanel_topbar_is_rendering();
		$bell = $bar && ( ! function_exists( 'brikpanel_topbar_item_is_visible' ) || brikpanel_topbar_item_is_visible( 'hidden_notices' ) );

		$page = array();
		$wait = array();
		foreach ( self::$printed as $one ) {
			list( $folders, $html ) = $one;
			$on_page = self::$collected && $bar ? str_replace( self::$collected, '', $html ) : $html;
			if ( self::needs_script( $on_page ) ) {
				$page = array_merge( $page, self::scripts_of( $folders ) );
			} elseif ( $bell && $on_page !== $html && self::needs_script( $html ) ) {
				$wait = array_merge( $wait, self::scripts_of( $folders ) );
			}
		}
		// In the order the plugins queued them: some count on it without saying so.
		$order = array_map( 'strval', array_keys( self::$left_out ) );
		array_map( 'wp_enqueue_script', array_intersect( $order, $page ) );
		self::$for_bell = array_values( array_diff( array_intersect( $order, $wait ), $page ) );
	}

	/**
	 * After everything else on the page: the scripts for the bell, printed the
	 * way WordPress prints them (their data, translations and whatever they are
	 * built on, unless the page has it) but inside a <template>, where the
	 * browser neither fetches nor runs them.
	 *
	 * @return void
	 */
	public static function print_for_bell() {
		// A copy: the page's own list must not count these as printed.
		$scripts = clone wp_scripts();
		$handles = array_diff( self::$for_bell, $scripts->done );
		if ( ! $handles ) {
			return;
		}
		$scripts->do_concat = false;
		echo '<template id="brikpanel-notice-scripts">';
		$scripts->do_items( $handles );
		echo "</template>\n";
	}

	/**
	 * The scripts that go with a notice: those served from its plugin's folder
	 * and, from any plugin, those named after notices. Some plugins share a
	 * small library for closing notices, and only one plugin's copy of it runs.
	 *
	 * @param string[] $folders Folders from folders().
	 * @return string[] Handles, in the order they were queued.
	 */
	private static function scripts_of( array $folders ) {
		$out = array();
		foreach ( self::$left_out as $handle => $src ) {
			$name = $handle . ' ' . basename( (string) strtok( $src, '?' ) );
			if ( preg_match( '/notice|dismiss/i', $name ) || str_replace( $folders, '', $src ) !== $src ) {
				$out[] = (string) $handle;
			}
		}
		return $out;
	}

	/**
	 * The folders the scripts of a callback's plugin (or theme) are served
	 * from, as they stand in an address: '/plugins/wordfence/'. Two when an
	 * object of one plugin runs a method it took over from another's class.
	 * Empty for WordPress itself and for the plugins whose scripts are never
	 * left out (BrikPanel, WooCommerce, BrikMentor).
	 *
	 * @param mixed $callback A WP_Hook callback.
	 * @return string[]
	 */
	private static function folders( $callback ) {
		if ( ! class_exists( 'Brikpanel_Foreign_Hooks' ) || ! function_exists( 'brikpanel_file_plugin_dir' ) ) {
			return array();
		}
		$files = array( Brikpanel_Foreign_Hooks::callback_file( $callback ) );
		if ( is_array( $callback ) && isset( $callback[0] ) && is_object( $callback[0] ) ) {
			$class   = new ReflectionClass( $callback[0] );
			$files[] = wp_normalize_path( (string) $class->getFileName() );
		}
		$kept = brikpanel_isolation_trusted_dirs( brikpanel_isolation_plugin_dir( BRIKPANEL_BASENAME ) );
		$out  = array();
		foreach ( array_unique( array_filter( $files ) ) as $file ) {
			$dir = brikpanel_file_plugin_dir( $file );
			if ( '' !== $dir ) {
				if ( ! in_array( $dir, $kept, true ) ) {
					$out[] = '/plugins/' . $dir . '/';
				}
				continue;
			}
			foreach ( array( get_stylesheet_directory(), get_template_directory() ) as $theme ) {
				$real = trailingslashit( wp_normalize_path( (string) ( realpath( $theme ) ?: $theme ) ) );
				if ( 0 === strpos( $file, $real ) ) {
					$out[] = '/themes/' . strtolower( basename( $theme ) ) . '/';
					break;
				}
			}
		}
		return array_values( array_unique( $out ) );
	}

	/**
	 * Whether something in this markup does nothing without a script: a button,
	 * a field, an inline handler, anything named for closing (WordPress's own X
	 * too: only the plugin's script can remember it), or a link that leads
	 * nowhere a person wants to go. A notice with nothing but text and real links
	 * works as it is, and brings no scripts to the page.
	 *
	 * In doubt the answer is yes: a script too many costs a moment, one too few
	 * leaves a dead button.
	 *
	 * @param string $html Markup that is on the page.
	 * @return bool
	 */
	private static function needs_script( $html ) {
		$plain = preg_replace( '#<(script|style|template)\b.*?</\1\s*>|<!--.*?-->#is', '', $html );
		$html  = self::without_hidden( null === $plain ? $html : $plain );
		$signs = array(
			'<(?:button|select|textarea)\b',
			'<input\b(?![^>]*\btype=["\']?hidden\b)',
			'<[^>]+\son[a-z]+\s*=',
			'<[^>]+\srole=["\']?button\b',
			'<[^>]+\s(?:class|id)=["\'][^"\']*(?:dismiss|close)',
		);
		if ( preg_match( '#' . implode( '|', $signs ) . '#i', $html ) ) {
			return true;
		}
		preg_match_all( '#<a\b[^>]*>#i', $html, $links );
		foreach ( $links[0] as $link ) {
			$href = preg_match( '#\shref\s*=\s*(["\']?)\s*([^"\'\s>]*)#i', $link, $m ) ? $m[2] : '';
			if ( '' === $href || '#' === $href[0] || 0 === stripos( $href, 'javascript:' ) || false !== stripos( $href, 'admin-ajax.php' ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The markup without the <div>s that are printed hidden, for a script to
	 * show when their moment comes: there is nothing to press in them yet.
	 *
	 * @param string $html Markup.
	 * @return string
	 */
	private static function without_hidden( $html ) {
		$at = 0;
		while ( preg_match( '#<div\b[^>]*>#i', $html, $tag, PREG_OFFSET_CAPTURE, $at ) ) {
			list( $open, $start ) = $tag[0];
			$at     = $start + strlen( $open );
			$class  = preg_match( '#\sclass\s*=\s*(["\'])(.*?)\1#is', $open, $m ) ? preg_split( '/\s+/', $m[2] ) : array();
			$hidden = in_array( 'hidden', $class, true )
				|| preg_match( '#\sstyle\s*=\s*["\'][^"\']*\bdisplay\s*:\s*none#i', $open )
				|| preg_match( '#\shidden(?=[\s/>])#i', (string) preg_replace( '#=\s*(["\']).*?\1#s', ' ', $open ) );
			if ( ! $hidden ) {
				continue;
			}
			// To its own closing tag, over the ones nested in it.
			$end   = $at;
			$depth = 1;
			while ( $depth > 0 && preg_match( '#<(/?)div\b[^>]*>#i', $html, $next, PREG_OFFSET_CAPTURE, $end ) ) {
				$end    = $next[0][1] + strlen( $next[0][0] );
				$depth += '/' === $next[1][0] ? -1 : 1;
			}
			$html = substr( $html, 0, $start ) . substr( $html, $end );
			$at   = $start;
		}
		return $html;
	}
}
