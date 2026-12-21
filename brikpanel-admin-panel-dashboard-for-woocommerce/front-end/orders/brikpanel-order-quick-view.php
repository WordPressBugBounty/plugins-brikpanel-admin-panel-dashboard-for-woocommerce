<?php
/**
 * Order quick view: the server side of the orders list's side panel.
 *
 * The eye at the end of each row opens the panel (brikpanel-orders.js,
 * brikpanelOrderQuickView()). It paints at once from what the list row holds,
 * then asks here, in one request, for what the row does not have: item
 * pictures, SKUs and prices, the order totals, payment details, the order
 * notes and the buttons other plugins add to WooCommerce's own preview. A note
 * added in the panel comes here too.
 *
 * Loaded only by the two admin-ajax actions registered in
 * front-end/orders/brikpanel-orders.php, so no admin page pays for this file.
 *
 * @package BrikPanel
 * @since   3.3.68
 */

defined( 'ABSPATH' ) || exit;

/** Notes the panel lists; the order page has the rest. */
const BRIKPANEL_ORDER_QUICK_VIEW_NOTES = 20;

/**
 * Answer one quick view request and end it.
 *
 * @param string $what 'view' (the order's details) or 'note' (add a note, then the details).
 * @return void
 */
function brikpanel_order_quick_view_handle( $what ) {
	list( $order, $input ) = brikpanel_order_quick_view_guard( 'note' === $what ? 'brikpanel_order_quick_note' : 'brikpanel_order_quick_view' );

	$added = null;
	if ( 'note' === $what ) {
		$added = brikpanel_order_quick_view_add_note( $order, $input['note'], $input['type'] );
	}

	$payload = brikpanel_order_quick_view_payload( $order, $input['panel'] );
	if ( null !== $added ) {
		$payload['added'] = $added;
	}
	wp_send_json_success( $payload );
}

/**
 * End the request with an error the panel can show.
 *
 * @param string $code    Short code the script can act on.
 * @param string $message Translated message.
 * @param int    $status  HTTP status.
 * @return void
 */
function brikpanel_order_quick_view_fail( $code, $message, $status ) {
	wp_send_json_error(
		array(
			'code'    => $code,
			'message' => $message,
		),
		$status
	);
}

/**
 * Checks shared by both requests: the nonce, the permission, the setting, an
 * order of the list (a refund or a subscription id is not one), the right to
 * edit that order, and not in the Trash (the list offers no way in there, but
 * a page left open can be older than the order's move to the Trash).
 *
 * The request's other fields are read here too, once the nonce has passed:
 * the note and its kind (adding a note), and whether the compact list's detail
 * markup is wanted (a list that does not print it).
 *
 * @param string $nonce_action Nonce action of this request.
 * @return array{0: WC_Order, 1: array{panel: bool, note: string, type: string}}
 */
function brikpanel_order_quick_view_guard( $nonce_action ) {
	if ( ! check_ajax_referer( $nonce_action, 'nonce', false ) ) {
		brikpanel_order_quick_view_fail( 'nonce', __( 'Your session expired. Reload the page and try again.', 'brikpanel' ), 403 );
	}
	if ( ! current_user_can( 'edit_shop_orders' ) ) {
		brikpanel_order_quick_view_fail( 'cap', __( 'Permission denied.', 'brikpanel' ), 403 );
	}
	if ( ! function_exists( 'brikpanel_order_quick_view_enabled' ) || ! brikpanel_order_quick_view_enabled() ) {
		brikpanel_order_quick_view_fail( 'off', __( 'Permission denied.', 'brikpanel' ), 403 );
	}

	$order_id = isset( $_POST['order_id'] ) ? absint( wp_unslash( $_POST['order_id'] ) ) : 0;
	$order    = $order_id ? wc_get_order( $order_id ) : false;
	if ( ! $order instanceof WC_Order || 'shop_order' !== $order->get_type() ) {
		brikpanel_order_quick_view_fail( 'not_found', __( 'Order not found.', 'brikpanel' ), 404 );
	}

	// The order's own permission where WordPress can answer it: on HPOS before
	// WooCommerce 10.7 it would ask a placeholder post and refuse custom roles
	// (the same rule as front-end/orders/brikpanel-order-delete-guard.php).
	$known = function_exists( 'brikpanel_order_delete_guard_object_caps_known' ) && brikpanel_order_delete_guard_object_caps_known( $order_id );
	if ( $known && ! current_user_can( 'edit_shop_order', $order_id ) ) {
		brikpanel_order_quick_view_fail( 'cap', __( 'Permission denied.', 'brikpanel' ), 403 );
	}

	if ( 'trash' === $order->get_status() ) {
		brikpanel_order_quick_view_fail( 'trash', __( 'This order is in the Trash.', 'brikpanel' ), 409 );
	}

	$input = array(
		'panel' => isset( $_POST['panel'] ) && '1' === sanitize_text_field( wp_unslash( $_POST['panel'] ) ),
		'note'  => isset( $_POST['note'] ) && is_string( $_POST['note'] ) ? trim( wp_kses_post( wp_unslash( $_POST['note'] ) ) ) : '',
		'type'  => isset( $_POST['type'] ) && is_string( $_POST['type'] ) ? sanitize_key( wp_unslash( $_POST['type'] ) ) : 'private',
	);

	return array( $order, $input );
}

/**
 * Add the note sent with the request, as WooCommerce's own order page does:
 * the same cleaning and the same call, so the same hooks run. A note to the
 * customer sends WooCommerce's "Customer note" email.
 *
 * @param WC_Order $order Order.
 * @param string   $note  The note, cleaned with wp_kses_post().
 * @param string   $type  'customer' for a note to the customer, else private.
 * @return array{customer: bool, emailed: bool}
 */
function brikpanel_order_quick_view_add_note( WC_Order $order, $note, $type ) {
	if ( '' === trim( wp_strip_all_tags( $note ) ) ) {
		brikpanel_order_quick_view_fail( 'empty', __( 'Write a note first.', 'brikpanel' ), 400 );
	}

	$customer = 'customer' === $type;
	$order->add_order_note( $note, $customer ? 1 : 0, true );

	return array(
		'customer' => $customer,
		'emailed'  => $customer && '' !== (string) $order->get_billing_email(),
	);
}

/**
 * Everything the panel shows that the list row does not hold. Keys ending in
 * _html carry markup cleaned here; every other string is plain text, which the
 * script writes with textContent.
 *
 * @param WC_Order $order      Order.
 * @param bool     $with_panel Also the compact list's detail markup, for a list
 *                             that does not print it (Compact order list off).
 * @return array<string, mixed>
 */
function brikpanel_order_quick_view_payload( WC_Order $order, $with_panel ) {
	$order_id = $order->get_id();
	$status   = (string) $order->get_status();
	$money    = array( 'currency' => $order->get_currency() );
	$created  = $order->get_date_created();

	if ( function_exists( 'brikpanel_order_print_prime' ) ) {
		brikpanel_order_print_prime( array( $order ) );
	}

	$items     = array();
	$qty_total = 0.0;
	$lines     = function_exists( 'brikpanel_order_print_lines' ) ? brikpanel_order_print_lines( $order ) : array();
	foreach ( $lines as $line ) {
		$qty        = (float) $line['qty'];
		$refunded   = (float) $line['refunded'];
		$qty_total += $qty;
		$items[]    = array(
			'name'       => (string) $line['name'],
			'options'    => array_values( array_map( 'strval', (array) $line['options'] ) ),
			'sku_html'   => '' !== (string) $line['sku'] ? wp_kses( brikpanel_order_print_breakable( (string) $line['sku'] ), array( 'wbr' => array() ) ) : '',
			/* translators: %s: item quantity. Shown before the product name, e.g. "2 ×". */
			'qty'        => sprintf( __( '%s ×', 'brikpanel' ), brikpanel_order_print_qty( $qty ) ),
			'refund'     => $refunded > 0
				/* translators: 1: quantity ordered, 2: quantity refunded. */
				? sprintf( __( '%1$s ordered, %2$s refunded', 'brikpanel' ), brikpanel_order_print_qty( $qty ), brikpanel_order_print_qty( $refunded ) )
				: '',
			'unit_html'  => wp_kses_post( (string) $line['unit'] ),
			'total_html' => wp_kses_post( (string) $line['total'] ),
			// Empty for a product without a picture: the script draws that box itself.
			'image'      => esc_url_raw( (string) $line['image'] ),
			'child'      => ! empty( $line['child'] ),
		);
	}

	$totals = array();
	$rows   = function_exists( 'brikpanel_order_print_totals' ) ? brikpanel_order_print_totals( $order ) : array();
	foreach ( $rows as $row ) {
		$totals[] = array(
			'label'      => (string) $row['label'],
			'value_html' => wp_kses_post( (string) $row['value'] ),
			'note_html'  => isset( $row['note'] ) ? wp_kses_post( (string) $row['note'] ) : '',
			'total'      => ! empty( $row['total'] ),
		);
	}

	$notes = array();
	$raw   = function_exists( 'wc_get_order_notes' ) ? wc_get_order_notes(
		array(
			'order_id' => $order_id,
			'limit'    => BRIKPANEL_ORDER_QUICK_VIEW_NOTES + 1,
		)
	) : array();
	foreach ( array_slice( (array) $raw, 0, BRIKPANEL_ORDER_QUICK_VIEW_NOTES ) as $note ) {
		$notes[] = brikpanel_order_quick_view_note( $note );
	}

	$payload = array(
		'id'            => $order_id,
		'number'        => (string) $order->get_order_number(),
		'status'        => $status,
		'status_label'  => wc_get_order_status_name( $status ),
		'date'          => $created ? wp_date( brikpanel_date_format(), $created->getTimestamp() ) : '',
		'total_html'    => wp_kses_post( wc_price( (float) $order->get_total(), $money ) ),
		'edit_url'      => esc_url_raw( $order->get_edit_order_url() ),
		/* translators: %s: total quantity of items in the order. */
		'items_label'   => sprintf( __( 'Items (%s)', 'brikpanel' ), brikpanel_order_print_qty( $qty_total ) ),
		'items'         => $items,
		'totals'        => $totals,
		'payment'       => brikpanel_order_quick_view_payment( $order ),
		'customer_note' => trim( wp_strip_all_tags( (string) $order->get_customer_note() ) ),
		'notes'         => $notes,
		'notes_more'    => count( (array) $raw ) > BRIKPANEL_ORDER_QUICK_VIEW_NOTES,
		'actions'       => brikpanel_order_quick_view_actions( $order ),
		'print_url'     => ( function_exists( 'brikpanel_order_print_active' ) && brikpanel_order_print_active() ) ? esc_url_raw( brikpanel_order_print_url( array( $order_id ) ) ) : '',
		'tracking_html' => function_exists( 'brikpanel_order_tracking_button_html' ) ? wp_kses_post( brikpanel_order_tracking_button_html( $order ) ) : '',
	);

	// The order's WhatsApp buttons keep their draft in step (brikpanel-order-whatsapp.js).
	if ( function_exists( 'brikpanel_orders_compact_whatsapp_visible' ) && brikpanel_orders_compact_whatsapp_visible() && function_exists( 'brikpanel_whatsapp_order_state' ) ) {
		$payload = array_merge( $payload, brikpanel_whatsapp_order_state( $order ) );
	}

	if ( $with_panel && function_exists( 'brikpanel_orders_compact_detail_html' ) ) {
		// The same markup the compact list prints in each row, without its
		// <template> wrapper; every part of it is escaped where it is built.
		$panel = (string) brikpanel_orders_compact_detail_html( $order );
		$panel = (string) preg_replace( '#^<template class="bp-order-detail-tpl">|</template>$#', '', $panel );

		$payload['panel_html'] = wp_kses( $panel, brikpanel_order_quick_view_panel_kses() );
	}

	return $payload;
}

/**
 * Tags and attributes the compact detail markup uses (front-end/orders/
 * brikpanel-orders-compact.php and the buttons it pulls in): the post set plus
 * the SVG of the WhatsApp and print icons.
 *
 * @return array<string, array<string, bool>>
 */
function brikpanel_order_quick_view_panel_kses() {
	$allowed = wp_kses_allowed_html( 'post' );
	$svg     = array(
		'svg'    => array( 'class' => true, 'width' => true, 'height' => true, 'viewbox' => true, 'fill' => true, 'stroke' => true, 'stroke-width' => true, 'stroke-linecap' => true, 'stroke-linejoin' => true, 'aria-hidden' => true, 'focusable' => true, 'xmlns' => true, 'role' => true ),
		'path'   => array( 'd' => true, 'fill' => true, 'stroke' => true, 'stroke-width' => true, 'stroke-linecap' => true, 'stroke-linejoin' => true, 'fill-rule' => true, 'clip-rule' => true ),
		'circle' => array( 'cx' => true, 'cy' => true, 'r' => true, 'fill' => true, 'stroke' => true, 'stroke-width' => true ),
		'rect'   => array( 'x' => true, 'y' => true, 'width' => true, 'height' => true, 'rx' => true, 'fill' => true, 'stroke' => true, 'stroke-width' => true ),
		'g'      => array( 'fill' => true, 'stroke' => true ),
	);
	$allowed = array_merge( $allowed, $svg );

	$allowed['a']      = array_merge( (array) ( $allowed['a'] ?? array() ), array( 'target' => true, 'rel' => true, 'title' => true ) );
	$allowed['button'] = array_merge( (array) ( $allowed['button'] ?? array() ), array( 'type' => true, 'title' => true, 'aria-haspopup' => true ) );
	$allowed['bdi']    = array( 'dir' => true );
	return $allowed;
}

/**
 * Payment method, transaction and when it was paid, as plain text and one
 * address. The transaction link is the payment method's own, as WooCommerce
 * builds it on the order page.
 *
 * @param WC_Order $order Order.
 * @return array{method: string, transaction: string, transaction_url: string, paid: string}
 */
function brikpanel_order_quick_view_payment( WC_Order $order ) {
	$out = array(
		'method'          => trim( wp_strip_all_tags( (string) $order->get_payment_method_title() ) ),
		'transaction'     => trim( wp_strip_all_tags( (string) $order->get_transaction_id() ) ),
		'transaction_url' => '',
		'paid'            => '',
	);

	if ( '' !== $out['transaction'] && function_exists( 'WC' ) && WC()->payment_gateways() ) {
		$gateways = WC()->payment_gateways()->payment_gateways();
		$gateway  = $gateways[ $order->get_payment_method() ] ?? null;
		if ( $gateway && method_exists( $gateway, 'get_transaction_url' ) ) {
			$out['transaction_url'] = esc_url_raw( (string) $gateway->get_transaction_url( $order ) );
		}
	}

	$paid = $order->get_date_paid();
	if ( $paid ) {
		/* translators: %s: date the order was paid. */
		$out['paid'] = sprintf( __( 'Paid on %s', 'brikpanel' ), wp_date( brikpanel_date_format(), $paid->getTimestamp() ) );
	} elseif ( ! $order->is_paid() ) {
		$out['paid'] = __( 'Not paid yet', 'brikpanel' );
	}

	return $out;
}

/**
 * One order note for the panel: the text as WooCommerce's order page shows it,
 * and a line with its date and, unless WooCommerce wrote it, who wrote it.
 *
 * @param object $note Note from wc_get_order_notes().
 * @return array{id: int, html: string, meta: string, customer: bool, system: bool}
 */
function brikpanel_order_quick_view_note( $note ) {
	// As WooCommerce's order notes box writes it (html-order-notes.php).
	$content = wp_kses_post( (string) ( $note->content ?? '' ) );
	$content = wpautop( function_exists( 'wc_wptexturize_order_note' ) ? wc_wptexturize_order_note( $content ) : wptexturize( $content ) );

	$by     = (string) ( $note->added_by ?? '' );
	$system = '' === $by || 'system' === $by;
	$date   = ( $note->date_created ?? null ) instanceof WC_DateTime ? $note->date_created : null;
	$meta   = $date ? wp_date( brikpanel_datetime_format(), $date->getTimestamp() ) : '';
	if ( ! $system ) {
		/* translators: %s: name of the person who wrote an order note. */
		$meta = trim( $meta . ' ' . sprintf( __( 'by %s', 'brikpanel' ), $by ) );
	}

	return array(
		'id'       => (int) ( $note->id ?? 0 ),
		'html'     => wp_kses_post( $content ),
		'meta'     => $meta,
		'customer' => ! empty( $note->customer_note ),
		'system'   => $system,
	);
}

/**
 * The buttons other plugins add to WooCommerce's order preview
 * (woocommerce_admin_order_preview_actions), so they keep working when the eye
 * opens this panel. WooCommerce's own status buttons are left out: the panel's
 * status box does that job. Advanced Shipment Tracking, for one, adds
 * "Delivered" to the same status group; it stays.
 *
 * @param WC_Order $order Order.
 * @return array<int, array{label: string, items: array<int, array<string, string>>}>
 */
function brikpanel_order_quick_view_actions( WC_Order $order ) {
	$order_id = $order->get_id();
	$url      = static function ( $status ) use ( $order_id ) {
		return wp_nonce_url( admin_url( 'admin-ajax.php?action=woocommerce_mark_order_status&status=' . $status . '&order_id=' . $order_id ), 'woocommerce-mark-order-status' );
	};

	// The defaults WooCommerce hands the filter (WC_Admin_List_Table_Orders::
	// get_order_preview_actions_html(), the same in 4.0 and 11).
	$defaults = array();
	if ( $order->has_status( array( 'pending' ) ) ) {
		$defaults['on-hold'] = $url( 'on-hold' );
	}
	if ( $order->has_status( array( 'pending', 'on-hold' ) ) ) {
		$defaults['processing'] = $url( 'processing' );
	}
	if ( $order->has_status( array( 'pending', 'on-hold', 'processing' ) ) ) {
		$defaults['complete'] = $url( 'completed' );
	}

	$actions = array();
	if ( $defaults ) {
		$names              = array(
			'on-hold'    => 'on-hold',
			'processing' => 'processing',
			'complete'   => 'completed',
		);
		$actions['status'] = array(
			'group'   => __( 'Change status', 'brikpanel' ),
			'actions' => array(),
		);
		foreach ( $defaults as $key => $address ) {
			$actions['status']['actions'][ $key ] = array(
				'url'    => $address,
				'name'   => wc_get_order_status_name( $names[ $key ] ),
				'title'  => wc_get_order_status_name( $names[ $key ] ),
				'action' => $key,
			);
		}
	}

	$actions = apply_filters( 'woocommerce_admin_order_preview_actions', $actions, $order );

	$groups = array();
	foreach ( (array) $actions as $group_key => $group ) {
		$entries = array();
		if ( is_array( $group ) && isset( $group['actions'] ) && is_array( $group['actions'] ) ) {
			$entries = $group['actions'];
		} elseif ( is_array( $group ) && isset( $group['url'] ) ) {
			$entries = array( $group_key => $group );
		}

		$items = array();
		foreach ( $entries as $key => $action ) {
			if ( ! is_array( $action ) || empty( $action['url'] ) ) {
				continue;
			}
			$address = (string) $action['url'];
			// WooCommerce's own button, as it was handed out: the status box covers it.
			if ( 'status' === $group_key && isset( $defaults[ $key ] ) && $address === $defaults[ $key ] ) {
				continue;
			}
			// wp_nonce_url() hands out "&amp;"; WooCommerce escapes it again when it
			// prints the link, so the browser gets "&". The panel builds the link
			// itself, so it takes the address as the browser would.
			$address = esc_url_raw( wp_specialchars_decode( $address, ENT_QUOTES ) );
			if ( '' === $address ) {
				continue;
			}
			$name = trim( wp_strip_all_tags( (string) ( $action['name'] ?? '' ) ) );
			if ( '' === $name ) {
				continue;
			}

			$mark  = '';
			$query = (string) wp_parse_url( $address, PHP_URL_QUERY );
			if ( '' !== $query ) {
				parse_str( $query, $args );
				if ( isset( $args['action'], $args['status'] ) && 'woocommerce_mark_order_status' === $args['action'] ) {
					$mark = sanitize_key( (string) $args['status'] );
				}
			}

			$items[] = array(
				'name'        => $name,
				'title'       => trim( wp_strip_all_tags( (string) ( $action['title'] ?? '' ) ) ),
				'url'         => $address,
				'action'      => sanitize_html_class( (string) ( $action['action'] ?? $key ) ),
				'mark_status' => $mark,
			);
		}

		if ( $items ) {
			$groups[] = array(
				'label' => trim( wp_strip_all_tags( (string) ( is_array( $group ) && isset( $group['group'] ) ? $group['group'] : '' ) ), " \t\n\r\0\x0B:" ),
				'items' => $items,
			);
		}
	}

	return $groups;
}
