<?php
/**
 * BrikPanel - Variation Gallery (Frontend)
 *
 * A variation's own pictures, given in BrikPanel's product editor (its image,
 * then the ones includes/brikpanel-variation-images.php keeps), take the place
 * of the product's pictures on the product page when the variation is chosen.
 *
 * The gallery is drawn the way WooCommerce draws its own variation galleries
 * (every store from WooCommerce 11.1): the theme's product image template
 * (single-product/product-image.php) renders it for those pictures, and the
 * whole gallery is swapped by WooCommerce's own code, which fires the events a
 * theme's slider follows (wc-product-gallery-after-init). Where WooCommerce
 * draws them it draws these too; before that BrikPanel does it here. Either way
 * the variation carries the gallery as brikpanel_gallery_html, not under
 * WooCommerce's own name: brikpanel-variation-gallery.js hands it to
 * WooCommerce only where the theme's gallery can follow a swap (WooCommerce's
 * own slider, a theme that follows those events, or WooCommerce's list of
 * pictures with no script on it) and leaves any other gallery alone. A gallery
 * given in WooCommerce's own editor is WooCommerce's to swap.
 *
 * Until 3.3.67 the script rebuilt the slides of WooCommerce's slider by hand.
 * On a theme with its own gallery it filled the thumbnail strip with full-size
 * pictures, one under the other (sizulku, SaudagarWP's Swiper gallery, which
 * puts WooCommerce's wrapper class on its thumbnail strip; 21 December 2026).
 *
 * @package BrikPanel
 * @since 1.6.0
 */

if (!defined('ABSPATH')) {
    exit;
}

// Tells a storefront plugin that shows these pictures itself (BrikFront's Variation gallery reads
// _brikpanel_variation_gallery) that this BrikPanel asks first, through the brikpanel_variation_gallery_storefront
// filter below, so a product page never gets two galleries. The editor keeps saving the pictures either way.
if (!defined('BRIKPANEL_VARIATION_GALLERY_ASKS')) {
    define('BRIKPANEL_VARIATION_GALLERY_ASKS', true);
}

if (get_option('brikpanel_simple_product_editor', 'yes') !== 'yes') {
    return;
}

if (get_option('brikpanel_variation_gallery_enabled', 'yes') !== 'yes') {
    return;
}

/**
 * The product's gallery as the theme's product image template draws it, with
 * these pictures (the first one as the main picture), or with the product's own
 * pictures when $ids is null.
 *
 * WooCommerce 10.8 and newer has this as wc_get_product_gallery_html(); before
 * that the same is done here: the template reads the product's image and
 * gallery through their getters, which answer with these pictures for this
 * product only while it renders.
 *
 * @param WC_Product $product Variable product.
 * @param int[]|null $ids     Attachment ids, or null for the product's own.
 * @return string
 */
function brikpanel_variation_gallery_html($product, $ids = null) {
    if (function_exists('wc_get_product_gallery_html')) {
        return trim((string) wc_get_product_gallery_html($product, $ids));
    }
    return brikpanel_variation_gallery_template_html($product, $ids);
}

/**
 * The same as WooCommerce 10.8's wc_get_product_gallery_html(), for older
 * WooCommerce: the product image template for this product, its image and
 * gallery getters answering with these pictures while it renders.
 *
 * @param WC_Product $product Variable product.
 * @param int[]|null $ids     Attachment ids, or null for the product's own.
 * @return string
 */
function brikpanel_variation_gallery_template_html($product, $ids = null) {
    $product_id = $product->get_id();
    $filters    = [];
    if (null !== $ids) {
        $ids     = array_values(array_unique(array_map('intval', array_filter((array) $ids))));
        $main    = isset($ids[0]) ? $ids[0] : 0;
        $gallery = array_slice($ids, 1);
        $filters = [
            'woocommerce_product_get_image_id'          => static function ($value, $instance) use ($product_id, $main) {
                return ($instance instanceof WC_Product && $instance->get_id() === $product_id) ? $main : $value;
            },
            'woocommerce_product_get_gallery_image_ids' => static function ($value, $instance) use ($product_id, $gallery) {
                return ($instance instanceof WC_Product && $instance->get_id() === $product_id) ? $gallery : $value;
            },
        ];
        foreach ($filters as $hook => $callback) {
            add_filter($hook, $callback, 10, 2);
        }
    }

    $had_product        = array_key_exists('product', $GLOBALS);
    $previous           = $had_product ? $GLOBALS['product'] : null;
    $GLOBALS['product'] = $product;
    try {
        return trim((string) wc_get_template_html('single-product/product-image.php'));
    } finally {
        if ($had_product) {
            $GLOBALS['product'] = $previous;
        } else {
            unset($GLOBALS['product']);
        }
        foreach ($filters as $hook => $callback) {
            remove_filter($hook, $callback, 10);
        }
    }
}

/**
 * Whether WooCommerce prints the product's own gallery for putting it back
 * after a variation's (window.wc_variation_gallery_defaults): it does where
 * its own variation galleries are on.
 *
 * @return bool
 */
function brikpanel_variation_gallery_wc_prints_defaults() {
    return function_exists('wc_get_product_gallery_html') && brikpanel_wc_variation_galleries_on();
}

/**
 * Gives the variation data WooCommerce sends to the product page (and answers
 * with for a variation it looks up later, on a product with many variations)
 * the variation's gallery, drawn by the theme's template.
 */
add_filter('woocommerce_available_variation', function ($data, $product, $variation) {
    // False while another plugin shows the variation's pictures (BrikFront's Variation gallery module).
    if (!apply_filters('brikpanel_variation_gallery_storefront', true)) {
        return $data;
    }
    if (!is_array($data) || !$product instanceof WC_Product || !$variation instanceof WC_Product_Variation) {
        return $data;
    }

    $page = brikpanel_variation_data_for_page();
    $html = '';
    if (brikpanel_wc_variation_galleries_on()) {
        // WooCommerce drew it. One given in BrikPanel goes under BrikPanel's name, for the
        // script to decide, also in a theme's quick view window (where only the script, when
        // the page has it, swaps it in); one given in WooCommerce stays as it is.
        if (!empty($data['gallery_images_html']) && brikpanel_variation_own_images($variation->get_id())) {
            $html                        = (string) $data['gallery_images_html'];
            $data['gallery_images_html'] = '';
        }
    } elseif ($page) {
        $extra = brikpanel_variation_extra_images($variation->get_id());
        if ($extra) {
            $own  = (int) $variation->get_image_id('edit');
            $ids  = ($own > 0 && wp_attachment_is_image($own)) ? array_merge([$own], $extra) : $extra;
            $html = brikpanel_variation_gallery_html($product, array_values(array_unique($ids)));
        }
    }
    if ('' === $html) {
        return $data;
    }

    $data['brikpanel_gallery_html'] = $html;
    if ($page && !doing_action('wc_ajax_get_variation')) {
        brikpanel_variation_gallery_page($product);
    }
    return $data;
}, 10, 3);

/**
 * Whether a variable product has a variation whose gallery the script above
 * may have to swap: one given in BrikPanel or, where WooCommerce does not show
 * variation galleries itself, any. One query, asked only for a product whose
 * variations the page does not carry (more than WooCommerce's threshold, 30,
 * are looked up one by one).
 *
 * @param int $product_id
 * @return bool
 */
function brikpanel_variation_gallery_product_has_one($product_id) {
    global $wpdb;
    return (bool) $wpdb->get_var($wpdb->prepare(
        "SELECT 1 FROM {$wpdb->posts} p
         INNER JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key IN ('_brikpanel_variation_gallery', %s) AND m.meta_value <> ''
         WHERE p.post_parent = %d AND p.post_type = 'product_variation'
         LIMIT 1",
        brikpanel_wc_variation_galleries_on() ? '_brikpanel_variation_gallery' : '_product_image_gallery',
        (int) $product_id
    ));
}

/**
 * On a product page with BrikPanel galleries: loads the script (printed in the
 * footer, after WooCommerce's variation script), and gives it the product's
 * own gallery to put back when the choice changes, where WooCommerce does not
 * print it itself (its own variation galleries are off). Once per product.
 *
 * @param WC_Product $product Variable product.
 * @return void
 */
function brikpanel_variation_gallery_page($product) {
    static $done = [];
    $product_id = $product->get_id();
    if (isset($done[$product_id])) {
        return;
    }
    $done[$product_id] = true;

    wp_enqueue_script(
        'brikpanel_variation_gallery',
        BRIKPANEL_URL . 'front-end/products/brikpanel-variation-gallery.js',
        ['jquery', 'wc-add-to-cart-variation'],
        BRIKPANEL_VERSION,
        true
    );
    if (brikpanel_variation_gallery_wc_prints_defaults()) {
        return;
    }
    wp_add_inline_script(
        'brikpanel_variation_gallery',
        sprintf(
            '(window.wc_variation_gallery_defaults = window.wc_variation_gallery_defaults || {})[%1$d] = window.wc_variation_gallery_defaults[%1$d] || %2$s;',
            $product_id,
            wp_json_encode(brikpanel_variation_gallery_html($product), JSON_HEX_TAG | JSON_HEX_AMP)
        ),
        'before'
    );
}

/**
 * A product with more variations than the page carries (WooCommerce's
 * threshold, 30) looks each one up when it is chosen, so the filter above has
 * not seen it while the page is drawn: one query tells whether it has a
 * BrikPanel gallery. Runs right after WooCommerce's own add to cart form.
 */
add_action('woocommerce_variable_add_to_cart', function () {
    global $product;
    if (!$product instanceof WC_Product || !$product->is_type('variable') || !apply_filters('brikpanel_variation_gallery_storefront', true)) {
        return;
    }
    $threshold = (int) apply_filters('woocommerce_ajax_variation_threshold', 30, $product);
    if (count($product->get_children()) > $threshold && brikpanel_variation_gallery_product_has_one($product->get_id())) {
        brikpanel_variation_gallery_page($product);
    }
}, 31);
