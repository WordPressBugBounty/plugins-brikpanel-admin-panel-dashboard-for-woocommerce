<?php
/**
 * Inventory: Products > Inventory, one row for every product and variation that
 * counts its stock, with the three quantities Shopify shows.
 *
 *   On hand    what is on the shelf
 *   Committed  sold, but not shipped yet
 *   Available  what can still be sold (WooCommerce's stock quantity)
 *
 * Asked for by a store that moved from Shopify (December 2026): WooCommerce
 * shows only the last one, so a shelf count never matched the screen, and
 * someone who typed the count into the stock box sold the promised units a
 * second time.
 *
 * On for everyone, no switch (owner's call, 27 December 2026). One setting:
 * which order statuses still hold stock, filled in by BrikPanel until the
 * merchant changes it (WooCommerce > Settings > BrikPanel > Products).
 *
 * Files:
 *   class-brikpanel-committed-stock.php   adds up the units of open orders.
 *   class-brikpanel-inventory-screen.php  the page, its requests, the note in
 *                                         the products list's stock boxes.
 *
 * Loaded with the other admin screens: the numbers are read when a screen asks
 * for them, so orders, checkout and scheduled tasks run nothing of this.
 *
 * @package BrikPanel
 * @since   3.3.73
 */

defined( 'ABSPATH' ) || exit;

require_once __DIR__ . '/class-brikpanel-committed-stock.php';
require_once __DIR__ . '/class-brikpanel-inventory-screen.php';

add_filter( 'brikpanel_exportable_option_keys', 'brikpanel_inventory_export_keys' );
/**
 * The status list travels in Import / Export like the other status lists; no
 * row means the automatic list, so a store that never chose sends nothing.
 *
 * @param array $map Registry entries by option name.
 * @return array
 */
function brikpanel_inventory_export_keys( $map ) {
	$map[ Brikpanel_Committed_Stock::OPTION ] = array(
		'class'    => 'portable',
		'group'    => 'products',
		'sanitize' => 'brikpanel_inventory_sanitize_statuses',
		'default'  => array(),
		'clear'    => 'delete',
	);
	return $map;
}

/**
 * A status list from a file or a form: only statuses this store has.
 *
 * @param mixed $value Raw list.
 * @return string[] With the wc- prefix.
 */
function brikpanel_inventory_sanitize_statuses( $value ) {
	if ( ! is_array( $value ) ) {
		return array();
	}
	$known = function_exists( 'wc_get_order_statuses' ) ? array_keys( (array) wc_get_order_statuses() ) : array();
	$list  = brikpanel_normalise_statuses( array_map( 'sanitize_text_field', array_filter( $value, 'is_string' ) ), array() );
	return array_values( array_intersect( $list, $known ) );
}

/**
 * The setting's row in WooCommerce > Settings > BrikPanel > Products.
 *
 * The box shows the automatic list until the merchant saves another one, so it
 * is always clear which orders count.
 *
 * @return array WooCommerce settings field.
 */
function brikpanel_inventory_settings_field() {
	return array(
		'name'        => __( 'Order statuses still on the shelf', 'brikpanel' ),
		'id'          => Brikpanel_Committed_Stock::OPTION,
		'type'        => 'multiselect',
		'class'       => 'wc-enhanced-select',
		'desc'        => sprintf(
			/* translators: 1: name of the Processing status, 2: name of the On hold status, as this store shows them. */
			__( 'Orders in these statuses count as sold but not shipped yet on the Inventory page and in the stock window. BrikPanel fills in the list: %1$s, %2$s and your own statuses, unless their name says the order has left or is over. Change it when a status is missing or should not count, and clear it to go back to the automatic list.', 'brikpanel' ),
			function_exists( 'wc_get_order_status_name' ) ? wc_get_order_status_name( 'processing' ) : 'Processing',
			function_exists( 'wc_get_order_status_name' ) ? wc_get_order_status_name( 'on-hold' ) : 'On hold'
		),
		'options'     => function_exists( 'wc_get_order_statuses' ) ? wc_get_order_statuses() : array(),
		'default'     => Brikpanel_Committed_Stock::auto_statuses(),
		'placeholder' => __( 'Filled in by BrikPanel', 'brikpanel' ),
	);
}

add_filter( 'woocommerce_admin_settings_sanitize_option_' . Brikpanel_Committed_Stock::OPTION, 'brikpanel_inventory_save_statuses', 10, 3 );
/**
 * Saves the list only when it is the merchant's own. WooCommerce writes every
 * field of a section whichever one was changed: storing the automatic list
 * then would freeze it, and a status added next month would never count.
 *
 * @param mixed $value     Value WooCommerce prepared.
 * @param array $option    Field.
 * @param mixed $raw_value Posted value.
 * @return array|null Null tells WooCommerce to store nothing.
 */
function brikpanel_inventory_save_statuses( $value, $option, $raw_value ) {
	unset( $option );
	$list = brikpanel_inventory_sanitize_statuses( null === $raw_value ? $value : wp_unslash( $raw_value ) );
	$auto = Brikpanel_Committed_Stock::auto_statuses();
	Brikpanel_Committed_Stock::flush();
	if ( ! $list || ( ! array_diff( $list, $auto ) && ! array_diff( $auto, $list ) ) ) {
		delete_option( Brikpanel_Committed_Stock::OPTION );
		return null;
	}
	return $list;
}

Brikpanel_Inventory_Screen::init();
