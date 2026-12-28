<?php
/**
 * Polylang compatibility.
 *
 * BrikPanel's screens manage the whole catalog. Polylang shows one language at
 * a time, and it takes a background request (admin-ajax) for one from the shop
 * front unless its own script marks it, which it does on WordPress's screens
 * only. On the front it limits every product query to one language and swaps the
 * product and category ids asked for with their translations in it. So the
 * products list held 16 of 20 products under a tab that said "All 20", and a
 * search or a filter found nothing in the other languages (up to 3.3.73).
 *
 * Here BrikPanel's own screens and requests ask for every language, the way
 * Polylang documents it (an empty `lang`). A query that names a language keeps
 * it, saving a product never changes its language, and the shop front and
 * WordPress's own screens are not touched.
 *
 * WPML has its own file (brikpanel-wpml.php) and answers none of this.
 *
 * @package BrikPanel
 * @since 3.3.74
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Whether this request is one of BrikPanel's own screens, or a request such a
 * screen sends. The light requests of the shop front are not.
 *
 * @return bool
 */
function brikpanel_polylang_own_request() {
	static $own = null;
	if ( null === $own ) {
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- only tells whose request this is; every handler checks its own nonce and rights.
		$action = isset( $_REQUEST['action'] ) && is_string( $_REQUEST['action'] ) ? sanitize_key( wp_unslash( $_REQUEST['action'] ) ) : '';
		$page   = isset( $_GET['page'] ) && is_string( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
		// phpcs:enable
		$sent = wp_doing_ajax() || ( isset( $GLOBALS['pagenow'] ) && 'admin-post.php' === $GLOBALS['pagenow'] );
		$own  = brikpanel_admin_modules_wanted() && 0 === strpos( $sent ? $action : $page, 'brikpanel' );
	}
	return $own;
}

if ( brikpanel_polylang_own_request() ) {
	// Before Polylang's own (2 to 100), which leave a query alone once it says a language.
	add_action( 'parse_query', 'brikpanel_polylang_every_language', 1 );
	add_filter( 'get_terms_args', 'brikpanel_polylang_every_language_of_terms', 1 );
	add_filter( 'get_terms_args', 'brikpanel_polylang_keep_every_language_of_terms', 100 );
}

/**
 * A query that names no language gets every one of them.
 *
 * @param WP_Query $query Query, its arguments just read.
 * @return void
 */
function brikpanel_polylang_every_language( $query ) {
	if ( function_exists( 'PLL' ) && $query instanceof WP_Query && ! isset( $query->query_vars['lang'] ) ) {
		$query->query_vars['lang'] = '';
	}
}

/**
 * The same for categories, tags, brands and attributes.
 *
 * @param array $args Arguments of get_terms().
 * @return array
 */
function brikpanel_polylang_every_language_of_terms( $args ) {
	if ( function_exists( 'PLL' ) && is_array( $args ) && ! isset( $args['lang'] ) ) {
		$args['lang']                     = '';
		$args['brikpanel_every_language'] = true;
	}
	return $args;
}

/**
 * Inside a product query Polylang looks a category's slug up in one language
 * whatever the query says (PLL_CRUD_Terms::adjust_query_lang()): undone here.
 *
 * @param array $args Arguments of get_terms().
 * @return array
 */
function brikpanel_polylang_keep_every_language_of_terms( $args ) {
	if ( is_array( $args ) && ! empty( $args['brikpanel_every_language'] ) ) {
		$args['lang'] = '';
	}
	return $args;
}

/**
 * The language of each product of a list, for the small tag beside its name.
 * Empty without Polylang, with one language, or when products are not
 * translated with it.
 *
 * A row's languages come with its categories: WordPress has them in memory
 * once the list's query ran, so this costs no query of its own there.
 *
 * @param int[] $ids Product ids.
 * @return array<int,array{code:string,name:string}>
 */
function brikpanel_polylang_product_languages( array $ids ) {
	if ( ! function_exists( 'PLL' ) || ! function_exists( 'pll_get_post_language' ) || ! function_exists( 'pll_is_translated_post_type' )
		|| ! pll_is_translated_post_type( 'product' ) ) {
		return [];
	}
	$names = [];
	foreach ( Brikpanel_Languages::languages() as $language ) {
		$names[ (string) $language['code'] ] = (string) $language['name'];
	}
	if ( count( $names ) < 2 ) {
		return [];
	}
	$out = [];
	foreach ( $ids as $id ) {
		$code = (string) pll_get_post_language( (int) $id, 'slug' );
		if ( isset( $names[ $code ] ) ) {
			$out[ (int) $id ] = [
				'code' => $code,
				'name' => '' !== $names[ $code ] ? $names[ $code ] : strtoupper( $code ),
			];
		}
	}
	return $out;
}
