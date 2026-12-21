<?php
/**
 * A variation's pictures after its main image: where they are kept.
 *
 * They are kept in WooCommerce's own gallery field of the variation
 * (_product_image_gallery), so WooCommerce's editor, its product page (every
 * store from WooCommerce 11.1), its blocks, its REST API, its CSV export and
 * other plugins all see the pictures given in BrikPanel's product editor.
 * Until 3.3.67 the editor kept them under a key of its own
 * (_brikpanel_variation_gallery) only, so the shop could show other pictures
 * than the editor did (sizulku, 21 December 2026).
 *
 * That key stays, as a copy of WooCommerce's field on the variations whose
 * pictures were given in BrikPanel:
 *
 * - Pictures given before 3.3.68 are only there. They are read from it, by
 *   WooCommerce too (the filter below), until their product is saved once in
 *   BrikPanel, which puts them in WooCommerce's field.
 * - It tells the product page that a gallery is BrikPanel's, which is changed
 *   there only where the theme can follow
 *   (front-end/products/brikpanel-variation-gallery.php).
 * - BrikMarket and an older BrikPanel read it.
 *
 * When something else changes WooCommerce's field (its editor, an import, a
 * translation plugin), the copy follows, so the two never tell two stories.
 *
 * Global: the field is read on the product page, in the REST API, in exports
 * and in marketplace jobs, and changed from all of them.
 *
 * @package BrikPanel
 * @since   3.3.68
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Whether WooCommerce shows variation galleries itself: behind an option from
 * WooCommerce 10.9, on every store from 11.1.
 *
 * @return bool
 */
function brikpanel_wc_variation_galleries_on() {
	$package = 'Automattic\\WooCommerce\\Internal\\VariationGallery\\Package';
	return class_exists( $package )
		&& is_callable( array( $package, 'is_enabled' ) )
		&& (bool) call_user_func( array( $package, 'is_enabled' ) );
}

/**
 * The image ids in a stored list, in their order, once each: WooCommerce's
 * "12,34" or BrikPanel's array.
 *
 * @param mixed $stored Stored value.
 * @return int[]
 */
function brikpanel_variation_image_ids( $stored ) {
	if ( is_string( $stored ) ) {
		$stored = explode( ',', $stored );
	}
	$ids = array();
	foreach ( is_array( $stored ) ? $stored : array() as $id ) {
		$id = is_scalar( $id ) ? (int) $id : 0;
		if ( $id > 0 ) {
			$ids[ $id ] = $id;
		}
	}
	return array_values( $ids );
}

/**
 * The pictures given to a variation in BrikPanel (the copy, see the top of
 * this file); none for a gallery given elsewhere.
 *
 * @param int $variation_id
 * @return int[]
 */
function brikpanel_variation_own_images( $variation_id ) {
	return brikpanel_variation_image_ids( get_post_meta( (int) $variation_id, '_brikpanel_variation_gallery', true ) );
}

/**
 * The field a variation's pictures after its main image are read from, and
 * those pictures: WooCommerce's, or BrikPanel's key for pictures that are only
 * there. When the two hold different pictures (written before 3.3.68, when
 * nothing kept them the same) it is the one the shop has been showing:
 * WooCommerce's where WooCommerce shows variation galleries itself, BrikPanel's
 * before that.
 *
 * @param int $variation_id
 * @return array { key: string, ids: int[] } The key is '' when there are none.
 */
function brikpanel_variation_images_field( $variation_id ) {
	$variation_id = (int) $variation_id;
	$wc_shows     = brikpanel_wc_variation_galleries_on();
	$wc           = brikpanel_variation_image_ids( get_post_meta( $variation_id, '_product_image_gallery', true ) );
	$own          = brikpanel_variation_own_images( $variation_id );
	$key          = '_product_image_gallery';
	$ids          = $wc;
	if ( $own && $own !== $wc && ( ! $wc || ! $wc_shows ) ) {
		$key = '_brikpanel_variation_gallery';
		$ids = $own;
	} elseif ( ! $wc && $wc_shows && ! metadata_exists( 'post', $variation_id, '_wc_variation_gallery_legacy_fallback_disabled' ) ) {
		// WooCommerce's retired Additional Variation Images extension, read as
		// WooCommerce reads it: until WooCommerce has moved the pictures or the
		// variation's gallery was saved once.
		$key = '_wc_additional_variation_images';
		$ids = brikpanel_variation_image_ids( get_post_meta( $variation_id, $key, true ) );
	}
	return array(
		'key' => $ids ? $key : '',
		'ids' => $ids,
	);
}

/**
 * A variation's pictures after its main image, those that are still images.
 *
 * @param int $variation_id
 * @return int[]
 */
function brikpanel_variation_extra_images( $variation_id ) {
	$field = brikpanel_variation_images_field( $variation_id );
	return array_values( array_filter( $field['ids'], 'wp_attachment_is_image' ) );
}

/**
 * Gives a variation its pictures after the main one, on the object: the caller
 * saves it. A gallery given in WooCommerce stays WooCommerce's while the
 * variation's pictures did not change: a save of the product's price does not
 * make it one of BrikPanel's.
 *
 * @param WC_Product_Variation $variation
 * @param int[]                $images    Every picture of the variation, its
 *                                        main one first (the caller sets that
 *                                        one). Attachment ids, checked by the
 *                                        caller, once each.
 * @return void
 */
function brikpanel_set_variation_gallery( $variation, array $images ) {
	$variation_id = (int) $variation->get_id();
	if ( ! $variation_id || ! brikpanel_variation_own_images( $variation_id ) ) {
		$stored = $variation_id
			? array_merge( array( (int) get_post_meta( $variation_id, '_thumbnail_id', true ) ), brikpanel_variation_extra_images( $variation_id ) )
			: array();
		if ( brikpanel_variation_image_ids( $stored ) === $images ) {
			return;
		}
	}

	$extra = array_slice( $images, 1 );
	if ( brikpanel_variation_image_ids( $variation->get_gallery_image_ids( 'edit' ) ) !== $extra ) {
		$variation->set_gallery_image_ids( $extra );
	}
	if ( $extra ) {
		$variation->update_meta_data( '_brikpanel_variation_gallery', $extra );
	} else {
		$variation->delete_meta_data( '_brikpanel_variation_gallery' );
	}
	// As WooCommerce does when it saves this field: the pictures its retired
	// extension kept stop counting for a variation whose gallery was saved.
	$legacy = array( 'Automattic\\WooCommerce\\Internal\\VariationGallery\\LegacyVariationGalleryCompatibility', 'mark_core_managed' );
	if ( brikpanel_wc_variation_galleries_on() && is_callable( $legacy ) ) {
		call_user_func( $legacy, $variation );
	}
}

/**
 * Whether variation data is being made for a product page: the page itself
 * (a block theme draws it before wp_head), or WooCommerce's lookup of a chosen
 * variation on a product with many variations. Not the admin, the REST API, a
 * feed or anything else that reads variations.
 *
 * @return bool
 */
function brikpanel_variation_data_for_page() {
	if ( doing_action( 'wc_ajax_get_variation' ) ) {
		return true;
	}
	return did_action( 'template_redirect' ) && ! is_admin() && ! wp_doing_ajax() && ! ( defined( 'REST_REQUEST' ) && REST_REQUEST );
}

/**
 * A variation's gallery as WooCommerce reads it: the pictures given in
 * BrikPanel before 3.3.68, while WooCommerce's field has none. With "Multiple
 * images per variation" off the product page gets none of the pictures given
 * in BrikPanel, as the setting says; they stay stored, and everything that
 * edits or sends them (WooCommerce's editor, the REST API) still sees them.
 *
 * Runs before WooCommerce's own fallback to its retired extension (10).
 *
 * @param mixed                $ids       Attachment ids.
 * @param WC_Product_Variation $variation
 * @return mixed
 */
function brikpanel_filter_variation_gallery_ids( $ids, $variation = null ) {
	if ( ! $variation instanceof WC_Product_Variation || 'yes' !== get_option( 'brikpanel_simple_product_editor', 'yes' ) ) {
		return $ids;
	}
	$own = brikpanel_variation_own_images( $variation->get_id() );
	if ( ! $own ) {
		return $ids;
	}
	if ( 'yes' !== get_option( 'brikpanel_variation_gallery_enabled', 'yes' ) ) {
		return brikpanel_variation_data_for_page() ? array() : $ids;
	}
	return array_filter( (array) $ids ) ? $ids : $own;
}
add_filter( 'woocommerce_product_variation_get_gallery_image_ids', 'brikpanel_filter_variation_gallery_ids', 5, 2 );

/**
 * The same with "Multiple images per variation" off for the variation data a
 * theme's quick view window asks for, which is not a page: no gallery of
 * pictures given in BrikPanel.
 *
 * @param mixed                $data      Variation data for the shop.
 * @param WC_Product           $product   Unused.
 * @param WC_Product_Variation $variation
 * @return mixed
 */
function brikpanel_variation_data_without_gallery( $data, $product = null, $variation = null ) {
	if ( ! empty( $data['gallery_images_html'] ) && $variation instanceof WC_Product_Variation
		&& 'yes' !== get_option( 'brikpanel_variation_gallery_enabled', 'yes' )
		&& 'yes' === get_option( 'brikpanel_simple_product_editor', 'yes' )
		&& brikpanel_variation_own_images( $variation->get_id() ) ) {
		$data['gallery_images_html'] = '';
		$data['gallery_image_ids']   = array();
	}
	return $data;
}
add_filter( 'woocommerce_available_variation', 'brikpanel_variation_data_without_gallery', 10, 3 );

/**
 * WooCommerce's field of a variation changed: BrikPanel's copy follows it.
 *
 * @param mixed  $meta_ids Unused.
 * @param int    $post_id
 * @param string $meta_key
 * @return void
 */
function brikpanel_follow_variation_gallery( $meta_ids, $post_id, $meta_key ) {
	if ( '_product_image_gallery' !== $meta_key || 'product_variation' !== get_post_type( $post_id ) ) {
		return;
	}
	$own = brikpanel_variation_own_images( $post_id );
	$now = brikpanel_variation_image_ids( get_post_meta( $post_id, $meta_key, true ) );
	if ( ! $own || $own === $now ) {
		return;
	}
	// WooCommerce's one-time move of its retired extension's pictures into an
	// empty field: the pictures given in BrikPanel are the newer choice.
	if ( $now && doing_action( 'woocommerce_run_update_callback' ) ) {
		update_post_meta( $post_id, $meta_key, implode( ',', $own ) );
		return;
	}
	if ( $now ) {
		update_post_meta( $post_id, '_brikpanel_variation_gallery', $now );
	} else {
		delete_post_meta( $post_id, '_brikpanel_variation_gallery' );
	}
}
add_action( 'added_post_meta', 'brikpanel_follow_variation_gallery', 10, 3 );
add_action( 'updated_post_meta', 'brikpanel_follow_variation_gallery', 10, 3 );
add_action( 'deleted_post_meta', 'brikpanel_follow_variation_gallery', 10, 3 );

/**
 * Every picture after the main one was taken off in WooCommerce (its editor or
 * its REST API) while they were still only in BrikPanel's key: WooCommerce's
 * field stays empty, so nothing above runs, and they would come back.
 *
 * @param mixed $variation Variation about to be saved.
 * @return void
 */
function brikpanel_variation_gallery_emptied( $variation ) {
	if ( $variation instanceof WC_Product_Variation && $variation->get_id() && ! $variation->get_gallery_image_ids( 'edit' ) ) {
		delete_post_meta( $variation->get_id(), '_brikpanel_variation_gallery' );
	}
}
add_action(
	'woocommerce_admin_process_variation_object',
	static function ( $variation, $index = 0 ) {
		// WooCommerce's editor saving its gallery field: the variations box on
		// its own, or the whole product.
		$box     = isset( $_POST['security'] ) ? sanitize_key( wp_unslash( $_POST['security'] ) ) : '';
		$product = isset( $_POST['woocommerce_meta_nonce'] ) ? sanitize_key( wp_unslash( $_POST['woocommerce_meta_nonce'] ) ) : '';
		if ( ! wp_verify_nonce( $box, 'save-variations' ) && ! wp_verify_nonce( $product, 'woocommerce_save_data' ) ) {
			return;
		}
		if ( isset( $_POST['variable_gallery_image_ids'][ $index ] ) ) {
			brikpanel_variation_gallery_emptied( $variation );
		}
	},
	20,
	2
);
add_filter(
	'woocommerce_rest_pre_insert_product_variation_object',
	static function ( $variation, $request = null ) {
		if ( isset( $request['gallery_image_ids'] ) ) {
			brikpanel_variation_gallery_emptied( $variation );
		}
		return $variation;
	},
	20,
	2
);
