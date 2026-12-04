<?php
/**
 * BrikPanel - Cart Share: the builder's product search.
 *
 * One box that understands what the merchant pastes or types:
 *   - a link to a product of this store, the way customers send it: pretty
 *     or plain permalinks, a variation link (`?attribute_pa_size=m`, which
 *     picks that variation), tracking parameters, http/https/www, the
 *     Instagram, Facebook and Google redirect wrappers around it, a copy of
 *     the store on another address (found by the product's slug);
 *   - a cart share link (`bp-cart=…`): its products with their quantity and
 *     variation, its coupon and its checkout switch, added in one go;
 *   - a whole customer message with several links in it;
 *   - a product or variation ID ("123", "#123"), an exact SKU or GTIN;
 *   - words: the name, the SKU, a variation's options ("tee black xl" offers
 *     that variation), with the Turkish dotless i, accents and hyphens
 *     folded ("kisa tisort" finds "Kısa Tişört", "tshirt" finds "T-Shirt").
 * Only what a customer can buy is offered: published products and enabled,
 * priced variations of published products, never a private or draft one,
 * since a link to those only shows the customer an error.
 *
 * Nothing is fetched over the network: a link is read, never opened.
 *
 * @package BrikPanel
 * @since 3.3.60
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class Brikpanel_Cart_Share_Search {

    /** Most rows a word search lists. */
    const LIMIT = 20;

    /** Links read from one paste (a customer message can hold several). */
    const MAX_LINKS = 20;

    /** Words of a search that are used; the rest is ignored. */
    const MAX_WORDS = 8;

    /**
     * Variations listed on their own for one product. More matches than this
     * ("black" in eight sizes) list the product, whose picker holds them all.
     */
    const MAX_VARIATION_ROWS = 6;

    /** Query parameters redirect wrappers carry the real address in. */
    const WRAPPER_KEYS = [ 'u', 'url', 'q', 'link', 'target', 'dest', 'destination', 'redirect', 'redirect_url', 'redirect_uri', 'to' ];

    /** @var array<int,array<int,array>> Shareable variations per product, this request. */
    private static $variations = [];

    // =========================================================================
    // ENTRY
    // =========================================================================

    /**
     * Everything the builder shows for what was typed or pasted.
     *
     * @param string $raw As sent, unslashed.
     * @return array{items:array,bundle:?array,notice:string,empty:string,strong:bool}
     */
    public static function run( $raw ) {
        $out = [
            'items'  => [],
            'bundle' => null,
            'notice' => '',
            'empty'  => '',
            'strong' => false,
        ];

        $text = self::clean( $raw );
        if ( brikpanel_strlen( $text ) < 2 ) {
            return $out;
        }

        // WooCommerce names its product lookup table (SKU, stock) on $wpdb
        // when it loads; the queries below read it from there.
        global $wpdb;
        if ( empty( $wpdb->wc_product_meta_lookup ) ) {
            $wpdb->wc_product_meta_lookup = $wpdb->prefix . 'wc_product_meta_lookup';
        }

        $links = self::links( $text );

        return $links ? self::from_links( $links, $out ) : self::from_words( $text, $out );
    }

    /**
     * The variations of a variable product a link can carry: published, with
     * a price, every option fixed (an "Any size" variation needs the customer
     * to pick, so a link cannot name it). The builder's variation picker
     * lists the same set.
     *
     * @param WC_Product $product Variable product.
     * @return array<int,array{id:int,label:string,named:string,price:string,note:string,attrs:array<string,string>,hay:string,tokens:string[]}>
     */
    public static function shareable_variations( $product ) {
        if ( ! $product instanceof WC_Product || ! $product->is_type( 'variable' ) ) {
            return [];
        }
        $product_id = (int) $product->get_id();
        if ( isset( self::$variations[ $product_id ] ) ) {
            return self::$variations[ $product_id ];
        }

        $ids = brikpanel_variation_ids( $product, [ 'publish' ] );
        if ( $ids ) {
            // One query for the posts and one for their meta, not two per variation.
            _prime_post_caches( $ids, false, true );
        }

        $out_of_stock = self::out_of_stock_label();
        $list         = [];
        foreach ( $ids as $variation_id ) {
            $variation = wc_get_product( $variation_id );
            if ( ! $variation || ! $variation->is_type( 'variation' ) || ! $variation->is_purchasable() ) {
                continue;
            }

            $names = [];
            $attrs = [];
            $hay   = [];
            foreach ( $variation->get_variation_attributes() as $key => $value ) {
                $value = (string) $value;
                if ( '' === $value ) {
                    continue 2;
                }
                // Decoded first: a taxonomy named outside ASCII is keyed
                // `attribute_pa_%d0%b2…`.
                $taxonomy = brikpanel_attr_taxonomy_from_key( $key );
                $term     = '' !== $taxonomy ? get_term_by( 'slug', $value, $taxonomy ) : false;
                $name     = $term && ! is_wp_error( $term ) ? brikpanel_plain_name( $term->name ) : $value;

                $names[] = $name;
                $attrs[ self::attr_key( substr( (string) $key, 10 ) ) ] = self::slug( $value );
                $hay[]   = $name;
                $hay[]   = rawurldecode( $value );
            }
            $hay[] = (string) $variation->get_sku( 'edit' );
            $hay[] = brikpanel_wc_gtin( $variation );
            $hay   = self::fold( implode( ' ', $hay ) );

            $list[] = [
                'id'     => (int) $variation_id,
                // The picker lists the options alone ("Black / XL"); a search
                // row names them ("Color: Black, Size: XL"), a lone "M" under
                // a product name reads like a stray letter.
                'label'  => implode( ' / ', $names ),
                'named'  => brikpanel_plain_label( brikpanel_formatted_variation( $variation, true ) ),
                'price'  => self::price_text( $variation ),
                'note'   => $variation->is_in_stock() ? '' : $out_of_stock,
                'attrs'  => $attrs,
                'hay'    => $hay,
                'tokens' => self::tokens( $hay ),
            ];
        }

        self::$variations[ $product_id ] = $list;
        return $list;
    }

    // =========================================================================
    // LINKS
    // =========================================================================

    /**
     * The links in a paste, in order, at most MAX_LINKS. A link without its
     * scheme counts when it starts with "www." or with this store's address;
     * a path alone ("/product/tee/") when it is the whole paste.
     *
     * @param string $text
     * @return string[]
     */
    private static function links( $text ) {
        $found = [];

        $host    = self::bare_host( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
        $pattern = '~https?://[^\s<>"\'`]+|(?<![\w./@-])www\.[^\s<>"\'`]+';
        if ( '' !== $host ) {
            $pattern .= '|(?<![\w./@-])' . preg_quote( $host, '~' ) . '(?::\d+)?/[^\s<>"\'`]*';
        }
        $pattern .= '~i';

        if ( preg_match_all( $pattern, $text, $matches ) ) {
            foreach ( $matches[0] as $match ) {
                // Two links glued together ("…/tee/https://…") lost the line
                // break between them in a one-line box; a link inside another's
                // query value ("?u=https://…") stays where it is.
                foreach ( preg_split( '~(?<!=)(?=https?://)~i', $match, -1, PREG_SPLIT_NO_EMPTY ) as $link ) {
                    // The sentence around a link: "…/tee/." or "(…/tee/)".
                    $link = (string) preg_replace( '~(?:[.,;:!?)\]}\'"*]|\xC2\xBB|\xE2\x80[\x99\x9D\xA6])+$~', '', $link );
                    if ( '' === $link ) {
                        continue;
                    }
                    if ( ! preg_match( '~^https?://~i', $link ) ) {
                        $link = 'https://' . $link;
                    }
                    $found[] = $link;
                }
            }
        } elseif ( preg_match( '~^/[^\s]+$~', $text ) ) {
            $found[] = home_url( $text );
        }

        return array_slice( array_values( array_unique( $found ) ), 0, self::MAX_LINKS );
    }

    /**
     * What a paste of links adds: their products in order, the same product
     * and variation once with the quantities added up.
     *
     * @param string[] $links
     * @param array    $out
     * @return array
     */
    private static function from_links( array $links, array $out ) {
        $entries  = [];
        $missed   = 0;   // links that lead to no product
        $gone     = 0;   // products in a cart link that can no longer be bought
        $coupon   = '';
        $checkout = false;
        $cart     = false;

        foreach ( $links as $link ) {
            $hit = self::resolve_link( $link );
            if ( null === $hit ) {
                $missed++;
                continue;
            }
            if ( isset( $hit['cart'] ) ) {
                $cart = true;
                foreach ( $hit['cart']['items'] as $entry ) {
                    $entry['from_cart'] = true;
                    $entries[]          = $entry;
                }
                if ( '' === $coupon ) {
                    $coupon = $hit['cart']['coupon'];
                }
                $checkout = $checkout || $hit['cart']['checkout'];
                continue;
            }
            $entries[] = $hit;
        }

        $seen = [];
        foreach ( $entries as $entry ) {
            $item = self::item( $entry['product_id'], $entry['variation_id'], $entry['quantity'] );
            if ( null === $item ) {
                if ( ! empty( $entry['from_cart'] ) ) {
                    $gone++;
                } else {
                    $missed++;
                }
                continue;
            }
            $key = $item['id'] . ':' . $item['variation_id'];
            if ( isset( $seen[ $key ] ) ) {
                $out['items'][ $seen[ $key ] ]['qty'] += $item['qty'];
                $out['items'][ $seen[ $key ] ]['qty_label'] = self::qty_label( $out['items'][ $seen[ $key ] ]['qty'] );
                continue;
            }
            $seen[ $key ]   = count( $out['items'] );
            $out['items'][] = $item;
        }

        $notices = [];
        if ( $missed > 0 && $out['items'] ) {
            $notices[] = sprintf(
                /* translators: %s: how many of the pasted links lead to no product of the store */
                _n( '%s link does not lead to a product.', '%s links do not lead to a product.', $missed, 'brikpanel' ),
                brikpanel_number( $missed )
            );
        }
        if ( $gone > 0 && $out['items'] ) {
            $notices[] = sprintf(
                /* translators: %s: how many products of a pasted cart link cannot be bought any more */
                _n( '%s product in the link is no longer for sale.', '%s products in the link are no longer for sale.', $gone, 'brikpanel' ),
                brikpanel_number( $gone )
            );
        }
        $out['notice'] = implode( ' ', $notices );

        if ( ! $out['items'] ) {
            $out['empty'] = __( 'No product found at this link.', 'brikpanel' );
            return $out;
        }

        $out['strong'] = true;

        $bundle_coupon = ( $cart && '' !== $coupon && Brikpanel_Cart_Share::coupons_enabled() ) ? self::link_coupon( $coupon ) : null;
        $count         = count( $out['items'] );
        if ( $count > 1 || $bundle_coupon || ( $cart && $checkout ) ) {
            $detail = [];
            if ( $bundle_coupon ) {
                $detail[] = [
                    /* translators: %s: a coupon code */
                    'text' => sprintf( __( 'Coupon: %s', 'brikpanel' ), $bundle_coupon['code'] ),
                    'warn' => false,
                ];
                if ( '' !== $bundle_coupon['note'] ) {
                    $detail[] = [ 'text' => $bundle_coupon['note'], 'warn' => true ];
                }
            }
            if ( $cart && $checkout ) {
                $detail[] = [ 'text' => __( 'Send straight to checkout', 'brikpanel' ), 'warn' => false ];
            }

            $out['bundle'] = [
                'label'    => sprintf(
                    /* translators: %s: how many products the pasted links hold */
                    _n( 'Add %s product', 'Add all %s products', $count, 'brikpanel' ),
                    brikpanel_number( $count )
                ),
                'detail'   => $detail,
                // Only a coupon that works today goes on the link.
                'coupon'   => ( $bundle_coupon && '' === $bundle_coupon['state'] ) ? $bundle_coupon : null,
                'checkout' => $cart && $checkout,
            ];
        }

        return $out;
    }

    /**
     * A coupon a pasted cart link names, as the coupon box shows it; one
     * that no longer exists comes back with the state "missing".
     *
     * @param string $code
     * @return array{id:int,code:string,summary:string,state:string,note:string}
     */
    private static function link_coupon( $code ) {
        $id = (int) wc_get_coupon_id_by_code( $code );
        if ( $id > 0 ) {
            $coupon = new WC_Coupon( $id );
            if ( $coupon->get_id() ) {
                return Brikpanel_Cart_Share::coupon_payload( $coupon );
            }
        }

        return [
            'id'      => 0,
            'code'    => (string) $code,
            'summary' => '',
            'state'   => 'missing',
            'note'    => _x( 'Not found', 'a coupon code that does not exist', 'brikpanel' ),
        ];
    }

    /**
     * What one link leads to: a cart share link's contents, a product (with
     * the variation and quantity it names), or null.
     *
     * @param string $url
     * @return array|null
     */
    private static function resolve_link( $url ) {
        $url   = self::unwrap( $url );
        $parts = wp_parse_url( $url );
        if ( ! is_array( $parts ) ) {
            return null;
        }

        $query = [];
        if ( isset( $parts['query'] ) && '' !== $parts['query'] ) {
            parse_str( (string) $parts['query'], $query );
        }

        $cart_var = Brikpanel_Cart_Share::QUERY_VAR;
        if ( isset( $query[ $cart_var ] ) && is_string( $query[ $cart_var ] ) ) {
            $items = [];
            foreach ( Brikpanel_Cart_Share::parse_tokens( $query[ $cart_var ] ) as $token ) {
                $items[] = [
                    'product_id'   => $token['product_id'],
                    'variation_id' => $token['variation_id'],
                    'quantity'     => $token['quantity'],
                ];
            }
            $coupon_var = Brikpanel_Cart_Share::COUPON_VAR;
            $coupon     = isset( $query[ $coupon_var ] ) && is_string( $query[ $coupon_var ] )
                ? trim( (string) wc_format_coupon_code( $query[ $coupon_var ] ) )
                : '';

            return [
                'cart' => [
                    'items'    => $items,
                    'coupon'   => strlen( $coupon ) > 200 ? '' : $coupon,
                    'checkout' => isset( $query[ Brikpanel_Cart_Share::CHECKOUT_VAR ] ) && '1' === $query[ Brikpanel_Cart_Share::CHECKOUT_VAR ],
                ],
            ];
        }

        $hit = self::product_in_url( $url, $parts, $query );
        if ( null === $hit ) {
            return null;
        }

        // A variable product's link may name the options: WooCommerce's own
        // variation links do, and so do the catalogue feeds behind Instagram
        // and Google Shopping.
        if ( 0 === $hit['variation_id'] ) {
            $hit['variation_id'] = self::variation_in_query( $hit['product_id'], $query );
        }

        // An add-to-cart link carries how many.
        $hit['quantity'] = 1;
        if ( isset( $query['quantity'] ) && is_string( $query['quantity'] ) && ctype_digit( $query['quantity'] ) ) {
            $hit['quantity'] = min( 9999, max( 1, (int) $query['quantity'] ) );
        }

        return $hit;
    }

    /**
     * The address inside a redirect wrapper (l.instagram.com/?u=…,
     * l.facebook.com/l.php?u=…, google.com/url?q=…), up to three deep.
     * This store's own links are never unwrapped.
     *
     * @param string $url
     * @return string
     */
    private static function unwrap( $url ) {
        for ( $depth = 0; $depth < 3; $depth++ ) {
            $parts = wp_parse_url( $url );
            if ( ! is_array( $parts ) || empty( $parts['host'] ) || empty( $parts['query'] ) || self::own_host( $parts['host'] ) ) {
                return $url;
            }
            parse_str( (string) $parts['query'], $query );
            $inner = '';
            foreach ( self::WRAPPER_KEYS as $key ) {
                if ( isset( $query[ $key ] ) && is_string( $query[ $key ] ) && preg_match( '~^https?://~i', trim( $query[ $key ] ) ) ) {
                    $inner = trim( $query[ $key ] );
                    break;
                }
            }
            if ( '' === $inner ) {
                return $url;
            }
            $url = $inner;
        }

        return $url;
    }

    /**
     * The product (or variation) a link points at.
     *
     * @param string $url
     * @param array  $parts wp_parse_url() of it.
     * @param array  $query Its query string.
     * @return array{product_id:int,variation_id:int}|null
     */
    private static function product_in_url( $url, array $parts, array $query ) {
        // IDs the link names outright: a variation link, an add-to-cart
        // link, a shortlink.
        foreach ( [ 'variation_id', 'add-to-cart', 'product_id', 'p', 'post' ] as $key ) {
            if ( isset( $query[ $key ] ) && is_string( $query[ $key ] ) && ctype_digit( $query[ $key ] ) ) {
                $hit = self::from_id( (int) $query[ $key ] );
                if ( $hit ) {
                    return $hit;
                }
            }
        }

        // Plain permalinks: ?product=slug, ?post_type=product&name=slug.
        foreach ( [ 'product', 'name' ] as $key ) {
            if ( isset( $query[ $key ] ) && is_string( $query[ $key ] ) ) {
                $id = self::id_by_slug( $query[ $key ] );
                if ( $id ) {
                    return [ 'product_id' => $id, 'variation_id' => 0 ];
                }
            }
        }

        // This store's own address, read the way WordPress routes it.
        if ( ! empty( $parts['host'] ) && self::own_host( (string) $parts['host'] ) ) {
            $hit = self::from_id( (int) url_to_postid( $url ) );
            if ( $hit ) {
                return $hit;
            }
        }

        // The product's slug, the last part of the path: also on another
        // address of the store (a copy, a language prefix, an AMP page).
        $segments = array_values( array_filter( explode( '/', isset( $parts['path'] ) ? (string) $parts['path'] : '' ), 'strlen' ) );
        foreach ( array_slice( array_reverse( $segments ), 0, 2 ) as $segment ) {
            $id = self::id_by_slug( $segment );
            if ( $id ) {
                return [ 'product_id' => $id, 'variation_id' => 0 ];
            }
        }

        return null;
    }

    /**
     * The one variation whose options a link's `attribute_*` parameters
     * name, among those a link can carry; 0 when none or several match.
     *
     * @param int   $product_id
     * @param array $query
     * @return int
     */
    private static function variation_in_query( $product_id, array $query ) {
        $wanted = [];
        foreach ( $query as $key => $value ) {
            if ( is_string( $key ) && 0 === strpos( $key, 'attribute_' ) && is_string( $value ) && '' !== $value ) {
                $wanted[ self::attr_key( substr( $key, 10 ) ) ] = self::slug( $value );
            }
        }
        if ( ! $wanted ) {
            return 0;
        }

        $product = wc_get_product( $product_id );
        $found   = 0;
        foreach ( self::shareable_variations( $product ) as $variation ) {
            $named = 0;
            foreach ( $variation['attrs'] as $key => $value ) {
                if ( ! isset( $wanted[ $key ] ) ) {
                    continue;
                }
                if ( $wanted[ $key ] !== $value ) {
                    continue 2;
                }
                $named++;
            }
            if ( 0 === $named ) {
                continue;
            }
            if ( $found ) {
                // Only some options named ("red", not the size): the picker decides.
                return 0;
            }
            $found = $variation['id'];
        }

        return $found;
    }

    // =========================================================================
    // WORDS
    // =========================================================================

    /**
     * Rows for typed words: an exact ID, SKU or GTIN first, then the products
     * whose name or SKU holds every word; a variable product whose variation
     * options carry the rest of the words is offered as those variations.
     *
     * @param string $text
     * @param array  $out
     * @return array
     */
    private static function from_words( $text, array $out ) {
        $term  = trim( sanitize_text_field( $text ) );
        $words = self::words( $term );
        if ( ! $words ) {
            return $out;
        }

        $order = self::exact_hits( $term );
        $exact = count( $order ) > 0;

        foreach ( self::matching_products( $words ) as $product_id ) {
            $product = wc_get_product( $product_id );
            if ( ! $product ) {
                continue;
            }
            $picked = $product->is_type( 'variable' ) ? self::pick_variations( $product, $words ) : [];
            if ( ! $picked ) {
                $order[] = [ 'product_id' => (int) $product_id, 'variation_id' => 0 ];
                continue;
            }
            foreach ( $picked as $variation_id ) {
                $order[] = [ 'product_id' => (int) $product_id, 'variation_id' => $variation_id ];
            }
        }

        $seen   = [];
        $listed = [];   // product ID => a row of it is in the list
        foreach ( $order as $entry ) {
            if ( count( $out['items'] ) >= self::LIMIT ) {
                break;
            }
            $item = self::item( $entry['product_id'], $entry['variation_id'], 1 );
            if ( null === $item ) {
                continue;
            }
            $key = $item['id'] . ':' . $item['variation_id'];
            if ( isset( $seen[ $key ] ) ) {
                continue;
            }
            // The product's own row only when none of its variations is
            // listed: those already stand for it, and its picker is a tap away.
            if ( 0 === $item['variation_id'] && isset( $listed[ $item['id'] ] ) ) {
                continue;
            }
            $seen[ $key ]          = true;
            $listed[ $item['id'] ] = true;
            $out['items'][]        = $item;
        }

        $out['strong'] = ( $exact && $out['items'] ) || 1 === count( $out['items'] );

        return $out;
    }

    /**
     * The words of a search: split at spaces, punctuation trimmed from their
     * ends ("tee," is "tee", "t-shirt" stays), each once, at most MAX_WORDS.
     *
     * @param string $term
     * @return string[]
     */
    private static function words( $term ) {
        $words = [];
        $seen  = [];
        foreach ( preg_split( '/\s+/u', (string) $term, -1, PREG_SPLIT_NO_EMPTY ) ?: [] as $word ) {
            $word = (string) preg_replace( '/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/u', '', $word );
            if ( '' === $word ) {
                continue;
            }
            $key = self::fold( $word );
            if ( '' === $key || isset( $seen[ $key ] ) ) {
                continue;
            }
            $seen[ $key ] = true;
            $words[]      = $word;
            if ( count( $words ) >= self::MAX_WORDS ) {
                break;
            }
        }
        return $words;
    }

    /**
     * Products and variations the whole term names exactly: an ID ("123",
     * "#123"), a SKU (any case), a GTIN.
     *
     * @param string $term
     * @return array<int,array{product_id:int,variation_id:int}>
     */
    private static function exact_hits( $term ) {
        global $wpdb;

        $hits = [];
        $bare = ltrim( $term, '#' );
        if ( '' !== $bare && ctype_digit( $bare ) && strlen( $bare ) <= 18 ) {
            $hit = self::from_id( (int) $bare );
            if ( $hit ) {
                $hits[] = $hit;
            }
        }

        if ( strlen( $term ) <= 100 ) {
            $ids = $wpdb->get_col( $wpdb->prepare(
                "SELECT l.product_id FROM {$wpdb->wc_product_meta_lookup} l
                 INNER JOIN {$wpdb->posts} p ON p.ID = l.product_id
                 WHERE l.sku = %s AND p.post_type IN ( 'product', 'product_variation' ) AND p.post_status = 'publish'
                 ORDER BY ( p.post_type = 'product' ) DESC, p.ID ASC
                 LIMIT 5",
                $term
            ) );
            foreach ( (array) $ids as $id ) {
                $hit = self::from_id( (int) $id );
                if ( $hit ) {
                    $hits[] = $hit;
                }
            }
        }

        // A barcode: 8 to 14 digits, spaces or hyphens as printed.
        if ( preg_match( '/^[0-9][0-9 \-]{6,18}[0-9Xx]$/', $term ) ) {
            $gtin = brikpanel_wc_gtin_sanitize( $term );
            if ( strlen( $gtin ) >= 8 ) {
                $ids = $wpdb->get_col( $wpdb->prepare(
                    "SELECT p.ID FROM {$wpdb->posts} p
                     INNER JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = %s
                     WHERE m.meta_value = %s AND p.post_type IN ( 'product', 'product_variation' ) AND p.post_status = 'publish'
                     LIMIT 5",
                    BRIKPANEL_GTIN_META_KEY,
                    $gtin
                ) );
                foreach ( (array) $ids as $id ) {
                    $hit = self::from_id( (int) $id );
                    if ( $hit ) {
                        $hits[] = $hit;
                    }
                }
            }
        }

        return $hits;
    }

    /**
     * Product IDs for the words, best first. Every word of two or more
     * characters must be in the product's name or SKU, or in one of its
     * variations' name, options or SKU; a variation only counts for what its
     * product's own name and SKU do not already say, so a long size run does
     * not crowd other products out. When no name holds the words, the
     * descriptions are read. A one-letter word ("m", "s") is left to the
     * variation options, where it means a whole option; when nothing matches
     * at all, the two-letter words go there as well ("ve", "of", "xl").
     *
     * @param string[] $words
     * @return int[]
     */
    private static function matching_products( array $words ) {
        $long = array_values( array_filter( $words, static function ( $word ) {
            return brikpanel_strlen( $word ) > 1;
        } ) );
        if ( ! $long ) {
            return [];
        }

        // The descriptions only when no name holds the words: reading every
        // description is the slow part on a big store, and next to a name
        // match it only adds noise ("cotton" in a hundred descriptions).
        $ids = self::name_matches( $long );
        if ( ! $ids ) {
            $ids = self::description_matches( $long, [], self::LIMIT );
        }

        if ( ! $ids ) {
            $longer = array_values( array_filter( $long, static function ( $word ) {
                return brikpanel_strlen( $word ) > 2;
            } ) );
            if ( $longer && count( $longer ) < count( $long ) ) {
                return self::matching_products( $longer );
            }
        }

        return $ids;
    }

    /**
     * Products whose name or SKU, or a variation's name, options or SKU, hold
     * every word. Best first: the name is the term, starts with it, holds
     * it, the SKU starts with it.
     *
     * @param string[] $long
     * @return int[]
     */
    private static function name_matches( array $long ) {
        global $wpdb;

        $ct     = self::collate( $wpdb->posts, 'post_title' );
        $ce     = self::collate( $wpdb->posts, 'post_excerpt' );

        $row_sql     = [];
        $row_args    = [];
        $parent_sql  = [];
        $parent_args = [];
        foreach ( $long as $word ) {
            $like = '%' . $wpdb->esc_like( $word ) . '%';
            $flat = self::flat( $word );
            // "tshirt" for "T-Shirt" and "t-shirt" for "Tshirt": hyphens and
            // spaces left out on both sides, for words long enough not to
            // match by accident.
            $flat_like = brikpanel_strlen( $flat ) >= 4 ? '%' . $wpdb->esc_like( $flat ) . '%' : '';

            $row         = [ "p.post_title{$ct} LIKE %s" ];
            $row_args[]  = $like;
            $par         = [ "pp.post_title{$ct} LIKE %s" ];
            $parent_args[] = $like;
            if ( '' !== $flat_like ) {
                $row[]         = "REPLACE( REPLACE( p.post_title, '-', '' ), ' ', '' ){$ct} LIKE %s";
                $row_args[]    = $flat_like;
                $par[]         = "REPLACE( REPLACE( pp.post_title, '-', '' ), ' ', '' ){$ct} LIKE %s";
                $parent_args[] = $flat_like;
            }
            $row[]         = "COALESCE( l.sku, '' ) LIKE %s";
            $row_args[]    = $like;
            // A variation's excerpt is its options ("Color: Black, Size: XL").
            $row[]         = "( p.post_type = 'product_variation' AND p.post_excerpt{$ce} LIKE %s )";
            $row_args[]    = $like;
            $par[]         = "COALESCE( pl.sku, '' ) LIKE %s";
            $parent_args[] = $like;

            $row_sql[]    = '( ' . implode( ' OR ', $row ) . ' )';
            $parent_sql[] = '( ' . implode( ' OR ', $par ) . ' )';
        }

        $whole      = implode( ' ', $long );
        $score_args = [
            $whole,
            $wpdb->esc_like( $whole ) . '%',
            '%' . $wpdb->esc_like( $whole ) . '%',
            $wpdb->esc_like( $whole ) . '%',
        ];

        // phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- table names, a COLLATE clause and placeholder lists built above.
        $rows = $wpdb->get_results( $wpdb->prepare(
            "SELECT p.ID, p.post_parent, p.post_type,
                ( ( p.post_title{$ct} = %s ) * 8 + ( p.post_title{$ct} LIKE %s ) * 4 + ( p.post_title{$ct} LIKE %s ) * 2
                  + ( COALESCE( l.sku, '' ) LIKE %s ) * 3 + ( p.post_type = 'product' ) ) AS score
             FROM {$wpdb->posts} p
             LEFT JOIN {$wpdb->wc_product_meta_lookup} l ON l.product_id = p.ID
             LEFT JOIN {$wpdb->posts} pp ON pp.ID = p.post_parent AND p.post_type = 'product_variation'
             LEFT JOIN {$wpdb->wc_product_meta_lookup} pl ON pl.product_id = pp.ID
             WHERE p.post_type IN ( 'product', 'product_variation' ) AND p.post_status = 'publish'
               AND ( p.post_type = 'product'
                     OR ( pp.post_type = 'product' AND pp.post_status = 'publish'
                          AND NOT ( " . implode( ' AND ', $parent_sql ) . " ) ) )
               AND " . implode( ' AND ', $row_sql ) . "
             ORDER BY score DESC, p.post_title ASC, p.ID ASC
             LIMIT 80",
            array_merge( $score_args, $parent_args, $row_args )
        ) );
        // phpcs:enable

        $ids = [];
        foreach ( (array) $rows as $row ) {
            $id = 'product_variation' === $row->post_type ? (int) $row->post_parent : (int) $row->ID;
            if ( $id > 0 && ! in_array( $id, $ids, true ) ) {
                $ids[] = $id;
            }
        }
        return array_slice( $ids, 0, self::LIMIT );
    }

    /**
     * Products whose name, SKU, short description or description hold every
     * word, by name, leaving out the ones already found.
     *
     * @param string[] $long
     * @param int[]    $exclude
     * @param int      $limit
     * @return int[]
     */
    private static function description_matches( array $long, array $exclude, $limit ) {
        global $wpdb;

        if ( $limit <= 0 ) {
            return [];
        }

        $ct = self::collate( $wpdb->posts, 'post_title' );
        $ce = self::collate( $wpdb->posts, 'post_excerpt' );
        $cc = self::collate( $wpdb->posts, 'post_content' );

        $sql  = [];
        $args = [];
        foreach ( $long as $word ) {
            $like   = '%' . $wpdb->esc_like( $word ) . '%';
            $sql[]  = "( p.post_title{$ct} LIKE %s OR p.post_excerpt{$ce} LIKE %s OR p.post_content{$cc} LIKE %s OR COALESCE( l.sku, '' ) LIKE %s )";
            $args[] = $like;
            $args[] = $like;
            $args[] = $like;
            $args[] = $like;
        }

        $not_in = '';
        $exclude = array_values( array_filter( array_map( 'intval', $exclude ) ) );
        if ( $exclude ) {
            $not_in = ' AND p.ID NOT IN ( ' . implode( ', ', array_fill( 0, count( $exclude ), '%d' ) ) . ' )';
            $args   = array_merge( $args, $exclude );
        }
        $args[] = (int) $limit;

        // phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- table names, a COLLATE clause and placeholder lists built above.
        $ids = $wpdb->get_col( $wpdb->prepare(
            "SELECT p.ID FROM {$wpdb->posts} p
             LEFT JOIN {$wpdb->wc_product_meta_lookup} l ON l.product_id = p.ID
             WHERE p.post_type = 'product' AND p.post_status = 'publish'
               AND " . implode( ' AND ', $sql ) . $not_in . "
             ORDER BY p.post_title ASC, p.ID ASC
             LIMIT %d",
            $args
        ) );
        // phpcs:enable

        return array_map( 'intval', (array) $ids );
    }

    /**
     * The variations of a variable product the search is about: the words
     * its name and SKU do not explain, matched against each variation's
     * options, SKU and GTIN. A word no variation knows ("tee black cotton",
     * where "cotton" is in the description) is left out; a one-letter word
     * must be a whole option ("m" is M, not Medium). Exact options win over
     * partial ones ("xl" is XL before XXL). Empty when nothing is left to
     * match, nothing matches, or more than MAX_VARIATION_ROWS do.
     *
     * @param WC_Product $product
     * @param string[]   $words
     * @return int[]
     */
    private static function pick_variations( $product, array $words ) {
        $name   = self::fold( $product->get_name() . ' ' . $product->get_sku( 'edit' ) );
        $tokens = self::tokens( $name );

        $left = [];
        foreach ( $words as $word ) {
            $folded = self::fold( $word );
            if ( '' !== $folded && ! self::word_in( $folded, $name, $tokens ) ) {
                $left[] = $folded;
            }
        }
        if ( ! $left ) {
            return [];
        }

        $variations = self::shareable_variations( $product );
        if ( ! $variations ) {
            return [];
        }

        $left = array_values( array_filter( $left, static function ( $word ) use ( $variations ) {
            foreach ( $variations as $variation ) {
                if ( self::word_in( $word, $variation['hay'], $variation['tokens'] ) ) {
                    return true;
                }
            }
            return false;
        } ) );
        if ( ! $left ) {
            return [];
        }

        $exact = [];
        $loose = [];
        foreach ( $variations as $variation ) {
            $all_exact = true;
            $all_loose = true;
            foreach ( $left as $word ) {
                if ( ! self::word_is_token( $word, $variation['tokens'] ) ) {
                    $all_exact = false;
                }
                if ( ! self::word_in( $word, $variation['hay'], $variation['tokens'] ) ) {
                    $all_loose = false;
                    break;
                }
            }
            if ( $all_exact ) {
                $exact[] = $variation['id'];
            } elseif ( $all_loose ) {
                $loose[] = $variation['id'];
            }
        }

        $picked = $exact ? $exact : $loose;

        return count( $picked ) <= self::MAX_VARIATION_ROWS ? $picked : [];
    }

    // =========================================================================
    // ROWS
    // =========================================================================

    /**
     * One row of the list, or null when the product cannot go on a link:
     * not published, not for sale (no price, external, grouped), or a
     * variation that cannot be named (then its product, without it).
     *
     * @param int $product_id
     * @param int $variation_id
     * @param int $quantity
     * @return array|null
     */
    private static function item( $product_id, $variation_id, $quantity ) {
        $product = wc_get_product( (int) $product_id );
        if ( ! $product || $product->is_type( 'variation' ) || 'publish' !== $product->get_status() ) {
            return null;
        }
        $variable = $product->is_type( 'variable' );
        if ( ! $variable && ! $product->is_purchasable() ) {
            return null;
        }

        $quantity = max( 1, (int) $quantity );
        $item     = [
            'id'              => (int) $product->get_id(),
            'label'           => Brikpanel_Cart_Share::product_label( $product ),
            'is_variable'     => $variable,
            'price'           => $variable ? '' : self::price_text( $product ),
            'variation_id'    => 0,
            'variation_label' => '',
            'qty'             => $quantity,
            'qty_label'       => self::qty_label( $quantity ),
            'note'            => $product->is_in_stock() ? '' : self::out_of_stock_label(),
        ];

        if ( $variable ) {
            if ( $variation_id ) {
                foreach ( self::shareable_variations( $product ) as $variation ) {
                    if ( $variation['id'] === (int) $variation_id ) {
                        $item['variation_id']    = $variation['id'];
                        $item['variation_label'] = '' !== $variation['named'] ? $variation['named'] : $variation['label'];
                        $item['price']           = $variation['price'];
                        $item['note']            = $variation['note'];
                        break;
                    }
                }
            }
            // Handed to the row so it does not ask again.
            if ( isset( self::$variations[ $item['id'] ] ) ) {
                $item['variations'] = self::picker_variations( self::$variations[ $item['id'] ] );
            }
        }

        return $item;
    }

    /**
     * Shareable variations as the builder's picker takes them.
     *
     * @param array $variations shareable_variations().
     * @return array<int,array{id:int,label:string,price:string,note:string}>
     */
    public static function picker_variations( array $variations ) {
        $out = [];
        foreach ( $variations as $variation ) {
            $out[] = [
                'id'    => $variation['id'],
                'label' => $variation['label'],
                'price' => $variation['price'],
                'note'  => $variation['note'],
            ];
        }
        return $out;
    }

    // =========================================================================
    // HELPERS
    // =========================================================================

    /**
     * What was typed or pasted as one plain line: invalid UTF-8 dropped, line
     * breaks, tabs and invisible marks (zero-width, direction marks, BOM, no-
     * break space) turned into spaces, at most 4,000 characters.
     *
     * @param mixed $raw
     * @return string
     */
    private static function clean( $raw ) {
        $text = is_string( $raw ) ? wp_check_invalid_utf8( $raw, true ) : '';
        $text = (string) preg_replace( '/[\x00-\x1F\x7F]|\xC2\xA0|\xE2\x80[\x8B-\x8F\xA8-\xAF]|\xE2\x81[\xA0-\xA4]|\xEF\xBB\xBF/', ' ', $text );
        $text = trim( (string) preg_replace( '/ {2,}/', ' ', $text ) );

        return brikpanel_substr( $text, 0, 4000 );
    }

    /**
     * The product (and variation) behind a post ID, or null for anything
     * else.
     *
     * @param int $id
     * @return array{product_id:int,variation_id:int}|null
     */
    private static function from_id( $id ) {
        $post = $id > 0 ? get_post( (int) $id ) : null;
        if ( ! $post ) {
            return null;
        }
        if ( 'product' === $post->post_type ) {
            return [ 'product_id' => (int) $post->ID, 'variation_id' => 0 ];
        }
        if ( 'product_variation' === $post->post_type && $post->post_parent ) {
            return [ 'product_id' => (int) $post->post_parent, 'variation_id' => (int) $post->ID ];
        }
        return null;
    }

    /**
     * A published product by the slug in a link, read the way WordPress
     * writes it: "Tişört" is "tisort", a Cyrillic slug is stored encoded.
     *
     * @param string $slug
     * @return int
     */
    private static function id_by_slug( $slug ) {
        global $wpdb;

        $slug = sanitize_title( rawurldecode( (string) $slug ) );
        if ( '' === $slug || strlen( $slug ) > 200 ) {
            return 0;
        }

        return (int) $wpdb->get_var( $wpdb->prepare(
            "SELECT ID FROM {$wpdb->posts} WHERE post_name = %s AND post_type = 'product' AND post_status = 'publish' ORDER BY ID ASC LIMIT 1",
            $slug
        ) );
    }

    /** Whether a host is this store's, with or without "www.". */
    private static function own_host( $host ) {
        static $home = null;
        if ( null === $home ) {
            $home = self::bare_host( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
        }
        return '' !== $home && self::bare_host( $host ) === $home;
    }

    /** A host in lower case without "www.". */
    private static function bare_host( $host ) {
        $host = strtolower( trim( (string) $host ) );
        return 0 === strpos( $host, 'www.' ) ? substr( $host, 4 ) : $host;
    }

    /** An attribute's key as stored, from a link or a variation ("pa_size", "pa_%d0%b2…", "color"). */
    private static function attr_key( $name ) {
        return sanitize_title( rawurldecode( (string) $name ) );
    }

    /** An option as one comparable slug: "M" and "m", "Спортен" and its encoded slug. */
    private static function slug( $value ) {
        return sanitize_title( rawurldecode( (string) $value ) );
    }

    /**
     * Text folded for comparing: plain, no accents, the Turkish dotless i as
     * "i", lower case.
     *
     * @param string $text
     * @return string
     */
    private static function fold( $text ) {
        return trim( brikpanel_strtolower( remove_accents( brikpanel_plain_label( (string) $text ) ) ) );
    }

    /** A word without hyphens and spaces, folded ("T-Shirt" is "tshirt"). */
    private static function flat( $word ) {
        return str_replace( [ '-', ' ' ], '', self::fold( $word ) );
    }

    /**
     * The words of a folded text.
     *
     * @param string $folded
     * @return string[]
     */
    private static function tokens( $folded ) {
        $tokens = preg_split( '/[^\p{L}\p{N}]+/u', (string) $folded, -1, PREG_SPLIT_NO_EMPTY );
        return is_array( $tokens ) ? $tokens : [];
    }

    /**
     * Whether a folded word is in a folded text: anywhere for a longer word,
     * as a whole word for a single character.
     *
     * @param string   $word
     * @param string   $text
     * @param string[] $tokens tokens( $text ).
     * @return bool
     */
    private static function word_in( $word, $text, array $tokens ) {
        if ( brikpanel_strlen( $word ) < 2 ) {
            return in_array( $word, $tokens, true );
        }
        return false !== strpos( $text, $word );
    }

    /**
     * Whether a folded word is whole words of a text ("xl" in "black / xl",
     * "t-shirt" in "t shirt").
     *
     * @param string   $word
     * @param string[] $tokens
     * @return bool
     */
    private static function word_is_token( $word, array $tokens ) {
        $parts = self::tokens( $word );
        if ( ! $parts ) {
            return false;
        }
        return false !== strpos( ' ' . implode( ' ', $tokens ) . ' ', ' ' . implode( ' ', $parts ) . ' ' );
    }

    /**
     * A COLLATE clause that makes a comparison ignore accents and the Turkish
     * dotless i, or '' when the column's charset has no such collation.
     * WooCommerce's tables ship as utf8mb4_unicode_520_ci, which treats "ı"
     * and "i" as different letters: a merchant on an English keyboard types
     * "kisa" and would never find "Kısa". The general collation folds both;
     * a LIKE with a leading wildcard reads every row anyway, so no index is
     * lost (the same as the command palette's name search).
     *
     * @param string $table  Table name written by BrikPanel, never a caller.
     * @param string $column Column name written by BrikPanel, never a caller.
     * @return string
     */
    private static function collate( $table, $column ) {
        global $wpdb;

        static $cache = [];
        $key = $table . '.' . $column;
        if ( isset( $cache[ $key ] ) ) {
            return $cache[ $key ];
        }

        $charset = $wpdb->get_col_charset( $table, $column );
        // Only charsets that are sure to have a general collation.
        $cache[ $key ] = ( is_string( $charset ) && in_array( $charset, [ 'utf8mb4', 'utf8mb3', 'utf8', 'latin1' ], true ) )
            ? ' COLLATE ' . $charset . '_general_ci'
            : '';

        return $cache[ $key ];
    }

    /** A price as plain text, the currency sign decoded for textContent. */
    private static function price_text( $product ) {
        return html_entity_decode( wp_strip_all_tags( wc_price( (float) wc_get_price_to_display( $product ) ) ), ENT_QUOTES, 'UTF-8' );
    }

    /** "2 ×" before a product's name; '' for one. */
    private static function qty_label( $quantity ) {
        return (int) $quantity > 1
            /* translators: %s: item quantity. Shown before the product name, e.g. "2 ×". */
            ? sprintf( __( '%s ×', 'brikpanel' ), brikpanel_number( (int) $quantity ) )
            : '';
    }

    /** WooCommerce's own "Out of stock", in the viewer's language. */
    private static function out_of_stock_label() {
        $labels = function_exists( 'wc_get_product_stock_status_options' ) ? wc_get_product_stock_status_options() : [];
        return isset( $labels['outofstock'] ) ? wp_strip_all_tags( (string) $labels['outofstock'] ) : '';
    }
}
