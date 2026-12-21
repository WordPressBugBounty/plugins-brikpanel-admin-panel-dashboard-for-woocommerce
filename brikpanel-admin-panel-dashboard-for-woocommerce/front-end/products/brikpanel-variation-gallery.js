/**
 * BrikPanel: a variation's own pictures on the product page
 * (front-end/products/brikpanel-variation-gallery.php).
 *
 * Each variation with a BrikPanel gallery carries that gallery as the theme's
 * own product image template draws it (brikpanel_gallery_html). WooCommerce
 * 10.8 and newer swaps a variation's gallery itself when the variation data has
 * one (gallery_images_html): it replaces the whole gallery, sets its slider up
 * again (wc_product_gallery), fires the events a theme's slider follows
 * (wc-product-gallery-after-init), and puts the product's own gallery back
 * when another option is chosen or the choice is cleared. Here a variation with
 * a BrikPanel gallery gets it as gallery_images_html, so WooCommerce does all
 * of that. Before 10.8 this script takes the same steps itself.
 *
 * Only where the gallery can follow a swap: WooCommerce's own slider runs on
 * it, the theme follows WooCommerce's gallery events, or no script runs on
 * WooCommerce's own list of pictures at all (one under the other, or in a
 * grid). A gallery that knows nothing of a swap (a theme's own gallery) is left
 * alone, and the theme or WooCommerce changes its main picture, as for any
 * variation. Until 3.3.67 the slides
 * of WooCommerce's slider were rebuilt here by hand, which on such a theme put
 * full-size pictures one under the other (sizulku, 21 December 2026).
 *
 * @package BrikPanel
 */
(function ($) {
	'use strict';

	// WooCommerce 10.8 and newer swaps variation galleries itself.
	var wcSwaps = typeof $.fn.wc_variations_gallery_replace === 'function';

	// The gallery WooCommerce swaps for this form (its wc_find_gallery_root()).
	function galleryOf($form) {
		return $form.closest('.product').find('.woocommerce-product-gallery').addBack('.woocommerce-product-gallery').first();
	}

	// The product's own gallery, as WooCommerce reads it to put it back.
	function productGalleryHtml($form) {
		var $template = $form.find('.wc-product-gallery-default-template');
		if ($template.length) {
			return String($template.html() || '').trim();
		}
		var defaults = window.wc_variation_gallery_defaults || {};
		return defaults[$form.data('product_id')] || '';
	}

	// The gallery element of a drawn gallery (parsed apart from the page).
	function rootOf(html) {
		return $($.parseHTML(String(html || '').trim())).find('.woocommerce-product-gallery').addBack('.woocommerce-product-gallery').first();
	}

	// Whether a script set to draw the gallery again listens for WooCommerce's event.
	function followsGalleryEvents(el) {
		if (typeof $._data !== 'function') {
			return false;
		}
		var nodes = [window];
		for (var node = el.parentNode; node; node = node.parentNode) {
			nodes.push(node);
		}
		for (var i = 0; i < nodes.length; i++) {
			var events = $._data(nodes[i], 'events');
			if (events && events['wc-product-gallery-after-init']) {
				return true;
			}
		}
		return false;
	}

	// The parts of a gallery a slider would build on: not its pictures, nor the
	// button WooCommerce adds for its lightbox.
	function parts($root) {
		return $root.find('*').addBack().not('img, picture, source, noscript, .woocommerce-product-gallery__trigger, .woocommerce-product-gallery__trigger *'); // i18n-ignore: CSS selector, not user-facing text
	}

	function classesOf(el) {
		return (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
	}

	/*
	 * No script runs on the gallery: its parts carry only the classes the
	 * template draws, and nothing moves them. A slider leaves its own mark there
	 * (swiper-initialized, slick-slider, flickity-viewport, a transform…).
	 * Told only where the theme draws WooCommerce's own list of pictures: a
	 * gallery a theme draws itself may start when the visitor gets to it (Blocksy
	 * waits for the pointer or a finger), and nothing on the page tells before.
	 */
	function untouched($gallery, $drawn) {
		if (!$drawn.find('.woocommerce-product-gallery__wrapper').length) {
			return false;
		}
		var known = {};
		parts($drawn).each(function () {
			classesOf(this).forEach(function (name) {
				known[name] = true;
			});
		});
		return parts($gallery).toArray().every(function (el) {
			return !(el.style && el.style.transform) && classesOf(el).every(function (name) {
				return known[name] === true;
			});
		});
	}

	/*
	 * Whether the page's gallery follows a swap. It has to be the one the
	 * template draws (it carries the classes of the drawn one). `settled`: the
	 * page has loaded, so a slider that starts late has started, and a gallery
	 * without one can be told.
	 */
	function swappable($form, settled) {
		var $gallery = galleryOf($form);
		var $drawn = rootOf(productGalleryHtml($form));
		var params = window.wc_single_product_params || {};
		if (!$gallery.length || !$drawn.length) {
			return false;
		}
		var sameGallery = classesOf($drawn[0]).every(function (name) {
			return $gallery.hasClass(name);
		});
		if (!sameGallery) {
			return false;
		}
		if ($gallery.data('flexslider') || followsGalleryEvents($gallery[0])) {
			return true;
		}
		// WooCommerce's slider is on but has not started: a product with one
		// picture shows it without the slider, which starts on the variation's
		// gallery once that has more (wc_product_gallery()).
		if (params.flexslider_enabled && $gallery.children('.woocommerce-product-gallery__wrapper').children('.woocommerce-product-gallery__image').length === 1) {
			return true;
		}
		return settled && untouched($gallery, $drawn);
	}

	// Once the page has loaded, or right after what is going on now.
	function whenSettled(fn) {
		if (document.readyState === 'complete') {
			window.setTimeout(fn, 0);
		} else {
			$(window).one('load', function () {
				window.setTimeout(fn, 0);
			});
		}
	}

	// Before WooCommerce 10.8: its wc_variations_gallery_replace(), step by step.
	function swap($form, html) {
		var $gallery = galleryOf($form);
		var $next = rootOf(html);
		var params = window.wc_single_product_params;
		if (!$gallery.length || !$next.length) {
			return false;
		}
		if (params) {
			$gallery.trigger('wc-product-gallery-before-destroy', [$gallery[0], params]);
		}
		$gallery.replaceWith($next);
		if (typeof $.fn.wc_product_gallery === 'function' && params) {
			$next.trigger('wc-product-gallery-before-init', [$next[0], params]);
			$next.wc_product_gallery(params);
			$next.trigger('wc-product-gallery-after-init', [$next[0], params]);
		} else {
			$next.css('opacity', 1);
		}
		window.setTimeout(function () {
			$(window).trigger('resize');
		}, 20);
		return true;
	}

	// The variation's BrikPanel gallery as the one WooCommerce swaps in.
	function give(variation) {
		if (variation && variation.brikpanel_gallery_html && !variation.gallery_images_html) {
			variation.gallery_images_html = variation.brikpanel_gallery_html;
			return true;
		}
		return false;
	}

	function setUp($form) {
		if (!$form.length || $form.data('bpVariationGallery')) {
			return;
		}
		$form.data('bpVariationGallery', true);

		var follows = false;
		// Whether this form's gallery follows a swap, asked until it does.
		// WooCommerce 10.8 and newer then swaps the variations the page carries.
		function ready(settled) {
			if (!follows && swappable($form, settled)) {
				follows = true;
				var list = $form.data('product_variations');
				if (wcSwaps && Array.isArray(list)) {
					list.forEach(give);
				}
			}
			return follows;
		}
		function stillChosen(variation) {
			var $id = $form.find('input[name="variation_id"]');
			return !$id.length || String($id.val()) === String(variation.variation_id);
		}
		ready(false);

		if (wcSwaps) {
			// One WooCommerce has just handled without its gallery: it was looked up
			// when it was chosen (a product with many variations), or it is the first
			// one chosen on a gallery no script runs on. Swapped here, the way
			// WooCommerce does it, which also lets WooCommerce put it back.
			$form.on('found_variation.brikpanel', function (event, variation) {
				if (!variation || !variation.brikpanel_gallery_html || variation.gallery_images_html) {
					return;
				}
				var swapIt = function () {
					if (!ready(true) || !stillChosen(variation)) {
						return;
					}
					give(variation);
					if ($form.wc_variations_gallery_replace(variation.gallery_images_html, variation)) {
						window.setTimeout(function () {
							$(window).trigger('resize');
						}, 20);
					}
				};
				if (follows) {
					window.setTimeout(swapIt, 0);
				} else {
					whenSettled(swapIt);
				}
			});
			return;
		}

		// Before WooCommerce 10.8, after WooCommerce's own handlers (which change
		// the main picture): the variation's gallery, or the product's own back.
		var shown = false;
		$form.on('found_variation.brikpanel', function (event, variation) {
			var swapIt = function () {
				if (!variation || !stillChosen(variation)) {
					return;
				}
				if (variation.brikpanel_gallery_html) {
					shown = (ready(true) && swap($form, variation.brikpanel_gallery_html)) || shown;
				} else if (shown && swap($form, productGalleryHtml($form))) {
					shown = false;
					$form.wc_variations_image_update(variation);
				}
			};
			if (follows || shown) {
				window.setTimeout(swapIt, 0);
			} else {
				whenSettled(swapIt);
			}
		});
		$form.on('reset_data.brikpanel', function () {
			window.setTimeout(function () {
				if (shown && swap($form, productGalleryHtml($form))) {
					shown = false;
				}
			}, 0);
		});
	}

	// After WooCommerce's own setup on the page (its slider, the variation form).
	$(function () {
		window.setTimeout(function () {
			$('form.variations_form').each(function () {
				setUp($(this));
			});
		}, 0);
	});
	// A form set up later (a window that loads a product).
	$(document).on('wc_variation_form', function (event) {
		var $form = $(event.target);
		if ($form.is('form.variations_form')) {
			setUp($form);
		}
	});
})(jQuery);
