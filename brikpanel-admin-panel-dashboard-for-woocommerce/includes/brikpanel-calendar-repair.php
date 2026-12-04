<?php
/**
 * BrikPanel: visit counts a calendar plugin dated in another calendar.
 *
 * Up to 3.3.59 the visitor counters took the store's day from wp_date(), the
 * display function, and calendar plugins rewrite that for the whole site:
 * WP-Parsidate and Persian WooCommerce answer 2026-12-04 with "1405-09-13".
 * A DATE column reads it as the year 1405, so on those stores every visitor,
 * country, traffic source and campaign count since BrikPanel was installed
 * sits 621 years back, where no date window reaches it. The counters now take
 * the day from brikpanel_store_date() (includes/brikpanel-helpers.php); this
 * moves the rows already written to the day they belong to, once per site.
 *
 * Only the Solar Hijri (Jalali) calendar is read back: it is the one those
 * plugins write. Its years 1300 to 1499 (1921 to 2121) cannot be a day
 * BrikPanel counted in the Gregorian calendar, so a stored day in that range
 * is read as Jalali. A day written in Persian digits never reached the tables
 * as a date (MySQL keeps 0000-00-00 for it), so there is nothing to recover.
 *
 * Counts move, they are never dropped: a row whose right day already has a
 * row (counted after the update) adds its numbers to that row, then goes.
 * Page views and cart additions are not touched: their rows always carried
 * current_time( 'mysql' ), a plain date.
 *
 * Runs as a background job from brikpanel_maybe_upgrade_db(), so no visitor
 * waits for it; a slice is time boxed and queues the next one.
 *
 * @package BrikPanel
 * @since   3.3.60
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! defined( 'BRIKPANEL_CALENDAR_REPAIR_OPTION' ) ) {
	/** '' not looked yet, 'pending' rows to move, 'done'. */
	define( 'BRIKPANEL_CALENDAR_REPAIR_OPTION', 'brikpanel_calendar_days_repair' );
}
if ( ! defined( 'BRIKPANEL_CALENDAR_REPAIR_HOOK' ) ) {
	define( 'BRIKPANEL_CALENDAR_REPAIR_HOOK', 'brikpanel_calendar_days_repair' );
}

/**
 * Gregorian date to Jalali, the 33-year arithmetic rule (the same rule as
 * WP-Parsidate and Persian WooCommerce's Morilog library for these years).
 *
 * @param int $gy Year.
 * @param int $gm Month, 1-12.
 * @param int $gd Day, 1-31.
 * @return int[] [ year, month, day ].
 */
function brikpanel_gregorian_to_jalali( $gy, $gm, $gd ) {
	$gy     = (int) $gy;
	$gm     = (int) $gm;
	$gd     = (int) $gd;
	$before = array( 0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334 );
	$gy2    = $gm > 2 ? $gy + 1 : $gy;
	$days   = 355666 + ( 365 * $gy ) + intdiv( $gy2 + 3, 4 ) - intdiv( $gy2 + 99, 100 ) + intdiv( $gy2 + 399, 400 ) + $gd + $before[ max( 0, min( 11, $gm - 1 ) ) ];
	$jy     = -1595 + ( 33 * intdiv( $days, 12053 ) );
	$days  %= 12053;
	$jy    += 4 * intdiv( $days, 1461 );
	$days  %= 1461;
	if ( $days > 365 ) {
		$jy  += intdiv( $days - 1, 365 );
		$days = ( $days - 1 ) % 365;
	}
	if ( $days < 186 ) {
		return array( $jy, 1 + intdiv( $days, 31 ), 1 + ( $days % 31 ) );
	}
	return array( $jy, 7 + intdiv( $days - 186, 30 ), 1 + ( ( $days - 186 ) % 30 ) );
}

/**
 * Jalali date to Gregorian 'Y-m-d', or '' for a day that does not exist
 * (Esfand 30 in a common year, month 13).
 *
 * @param int $jy Year.
 * @param int $jm Month, 1-12.
 * @param int $jd Day, 1-31.
 * @return string
 */
function brikpanel_jalali_to_gregorian( $jy, $jm, $jd ) {
	$jy = (int) $jy;
	$jm = (int) $jm;
	$jd = (int) $jd;
	if ( $jm < 1 || $jm > 12 || $jd < 1 || $jd > ( $jm <= 6 ? 31 : 30 ) ) {
		return '';
	}

	$y    = $jy + 1595;
	$days = -355668 + ( 365 * $y ) + ( intdiv( $y, 33 ) * 8 ) + intdiv( ( $y % 33 ) + 3, 4 ) + $jd + ( $jm < 7 ? ( $jm - 1 ) * 31 : ( ( $jm - 7 ) * 30 ) + 186 );
	$gy   = 400 * intdiv( $days, 146097 );
	$days %= 146097;
	if ( $days > 36524 ) {
		$days--;
		$gy  += 100 * intdiv( $days, 36524 );
		$days %= 36524;
		if ( $days >= 365 ) {
			$days++;
		}
	}
	$gy   += 4 * intdiv( $days, 1461 );
	$days %= 1461;
	if ( $days > 365 ) {
		$gy  += intdiv( $days - 1, 365 );
		$days = ( $days - 1 ) % 365;
	}
	$gd     = $days + 1;
	$leap   = ( 0 === $gy % 4 && 0 !== $gy % 100 ) || 0 === $gy % 400;
	$months = array( 31, $leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 );
	$gm     = 0;
	while ( $gm < 11 && $gd > $months[ $gm ] ) {
		$gd -= $months[ $gm ];
		$gm++;
	}

	// The arithmetic rolls a day that does not exist into the next one; the
	// way back finds it out.
	if ( array( $jy, $jm, $jd ) !== brikpanel_gregorian_to_jalali( $gy, $gm + 1, $gd ) ) {
		return '';
	}
	return sprintf( '%04d-%02d-%02d', $gy, $gm + 1, $gd );
}

/**
 * A stored day read back from the Jalali calendar.
 *
 * @param mixed $day Stored 'Y-m-d'.
 * @return string Gregorian 'Y-m-d', or '' when it is not a Jalali day
 *                BrikPanel can have written.
 */
function brikpanel_calendar_repair_day( $day ) {
	if ( ! is_string( $day ) || ! preg_match( '/^(1[34]\d\d)-(\d\d)-(\d\d)$/D', $day, $m ) ) {
		return '';
	}
	return brikpanel_jalali_to_gregorian( (int) $m[1], (int) $m[2], (int) $m[3] );
}

/**
 * The tables the counters dated with the store's day, and how a row there
 * joins a row already on its right day.
 *
 * keys: the columns that make a row unique with its day (null: one row per
 * day, no unique key, the counts are summed into one row).
 *
 * @return array<string, array{keys: string[]|null, counts: string[]}>
 */
function brikpanel_calendar_repair_tables() {
	return array(
		'brikpanel_visitors'          => array(
			'keys'   => null,
			'counts' => array( 'visitor_count', 'product_count', 'add_to_cart_count', 'checkout_count', 'mobile_count', 'tablet_count', 'desktop_count' ),
		),
		'brikpanel_visitor_countries' => array(
			'keys'   => array( 'country' ),
			'counts' => array( 'visitors' ),
		),
		'brikpanel_referrers'         => array(
			'keys'   => array( 'channel', 'host' ),
			'counts' => array( 'hits' ),
		),
		'brikpanel_campaign_visits'   => array(
			'keys'   => array( 'campaign' ),
			'counts' => array( 'hits' ),
		),
	);
}

/**
 * The spec of one table narrowed to the columns this site has, or null when
 * the table is not there or misses a column the move needs.
 *
 * @param string $table Full table name.
 * @param array  $spec  One entry of brikpanel_calendar_repair_tables().
 * @return array{keys: string[]|null, counts: string[]}|null
 */
function brikpanel_calendar_repair_spec( $table, array $spec ) {
	global $wpdb;
	if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) !== $table ) {
		return null;
	}
	// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- internal table name.
	$have = array_map( 'strval', (array) $wpdb->get_col( "SHOW COLUMNS FROM `{$table}`" ) );
	if ( ! in_array( 'id', $have, true ) || ! in_array( 'date_column', $have, true ) ) {
		return null;
	}
	if ( null !== $spec['keys'] && array_diff( $spec['keys'], $have ) ) {
		return null;
	}
	$counts = array_values( array_intersect( $spec['counts'], $have ) );
	if ( ! $counts ) {
		return null;
	}
	return array( 'keys' => $spec['keys'], 'counts' => $counts );
}

/**
 * Whether anything on this site carries a Jalali day. A few indexed LIMIT 1
 * reads, so a store that never had a calendar plugin pays only those once.
 *
 * @return bool
 */
function brikpanel_calendar_repair_needed() {
	global $wpdb;
	foreach ( brikpanel_calendar_repair_tables() as $name => $spec ) {
		$table = $wpdb->prefix . $name;
		if ( null === brikpanel_calendar_repair_spec( $table, $spec ) ) {
			continue;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- internal table name; values prepared.
		if ( $wpdb->get_var( $wpdb->prepare( "SELECT 1 FROM `{$table}` WHERE date_column BETWEEN %s AND %s LIMIT 1", '1300-01-01', '1499-12-31' ) ) ) {
			return true;
		}
	}
	return brikpanel_calendar_repair_options( false );
}

/**
 * Move one day of a table without a unique key (one row per day).
 *
 * The right day's row is read FOR UPDATE inside the transaction: a counter
 * writing that day meanwhile waits, then finds the one row instead of adding
 * a second one (it updates every row of the day, which would count twice).
 *
 * @param string   $table  Full table name.
 * @param string   $day    Stored (Jalali) day.
 * @param string   $to     Gregorian day.
 * @param string[] $counts Count columns.
 * @return bool
 */
function brikpanel_calendar_repair_move_summed( $table, $day, $to, array $counts ) {
	global $wpdb;
	$wpdb->query( 'START TRANSACTION' );
	// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- internal table and column names; values prepared.
	$rows   = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM `{$table}` WHERE date_column = %s ORDER BY id ASC", $day ), ARRAY_A );
	$target = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM `{$table}` WHERE date_column = %s ORDER BY id ASC LIMIT 1 FOR UPDATE", $to ) );
	$ok     = is_array( $rows ) && '' === (string) $wpdb->last_error;
	if ( $ok && $rows ) {
		$sum = array_fill_keys( $counts, 0 );
		foreach ( $rows as $row ) {
			foreach ( $counts as $col ) {
				$sum[ $col ] += (int) ( $row[ $col ] ?? 0 );
			}
		}
		$set  = array();
		$args = array();
		if ( $target ) {
			foreach ( $counts as $col ) {
				$set[]  = "`{$col}` = COALESCE(`{$col}`, 0) + %d";
				$args[] = $sum[ $col ];
			}
			$args[] = $target;
			$ok     = false !== $wpdb->query( $wpdb->prepare( "UPDATE `{$table}` SET " . implode( ', ', $set ) . ' WHERE id = %d', $args ) );
			$ok     = $ok && false !== $wpdb->query( $wpdb->prepare( "DELETE FROM `{$table}` WHERE date_column = %s", $day ) );
		} else {
			// The first row moves (its id stays), carrying the others' counts.
			$set[]  = '`date_column` = %s';
			$args[] = $to;
			foreach ( $counts as $col ) {
				$set[]  = "`{$col}` = %d";
				$args[] = $sum[ $col ];
			}
			$args[] = (int) $rows[0]['id'];
			$ok     = false !== $wpdb->query( $wpdb->prepare( "UPDATE `{$table}` SET " . implode( ', ', $set ) . ' WHERE id = %d', $args ) );
			if ( $ok && count( $rows ) > 1 ) {
				$ok = false !== $wpdb->query( $wpdb->prepare( "DELETE FROM `{$table}` WHERE date_column = %s", $day ) );
			}
		}
	}
	// phpcs:enable
	$wpdb->query( $ok ? 'COMMIT' : 'ROLLBACK' );
	return $ok;
}

/**
 * Move one day of a table with a unique key on (day, keys). Rows whose key
 * has nothing on the right day yet move as they are; a row whose key is
 * there already adds its counts to that row, then goes.
 *
 * @param string   $table  Full table name.
 * @param string   $day    Stored (Jalali) day.
 * @param string   $to     Gregorian day.
 * @param string[] $keys   Key columns.
 * @param string[] $counts Count columns.
 * @return bool
 */
function brikpanel_calendar_repair_move_keyed( $table, $day, $to, array $keys, array $counts ) {
	global $wpdb;
	$wpdb->query( 'START TRANSACTION' );
	// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- internal table and column names; values prepared.
	// IGNORE leaves the rows that would collide with the unique key in place.
	$ok = false !== $wpdb->query( $wpdb->prepare( "UPDATE IGNORE `{$table}` SET date_column = %s WHERE date_column = %s", $to, $day ) );
	if ( $ok ) {
		$left = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM `{$table}` WHERE date_column = %s ORDER BY id ASC", $day ), ARRAY_A );
		foreach ( (array) $left as $row ) {
			$set   = array();
			$where = array( '`date_column` = %s' );
			$args  = array();
			foreach ( $counts as $col ) {
				$set[]  = "`{$col}` = COALESCE(`{$col}`, 0) + %d";
				$args[] = (int) ( $row[ $col ] ?? 0 );
			}
			$args[] = $to;
			foreach ( $keys as $key ) {
				$where[] = "`{$key}` = %s";
				$args[]  = (string) ( $row[ $key ] ?? '' );
			}
			$ok = false !== $wpdb->query( $wpdb->prepare( "UPDATE `{$table}` SET " . implode( ', ', $set ) . ' WHERE ' . implode( ' AND ', $where ), $args ) );
			$ok = $ok && false !== $wpdb->query( $wpdb->prepare( "DELETE FROM `{$table}` WHERE id = %d", (int) $row['id'] ) );
			if ( ! $ok ) {
				break;
			}
		}
	}
	// phpcs:enable
	$wpdb->query( $ok ? 'COMMIT' : 'ROLLBACK' );
	return $ok;
}

/**
 * Move Jalali days to their Gregorian ones until done or the time is up.
 *
 * @param float $budget Seconds this slice may take.
 * @return bool True when no table has a Jalali day left to move.
 */
function brikpanel_calendar_repair_run( $budget = 10.0 ) {
	global $wpdb;
	$until = microtime( true ) + (float) $budget;
	$batch = 100;

	foreach ( brikpanel_calendar_repair_tables() as $name => $raw ) {
		$table = $wpdb->prefix . $name;
		$spec  = brikpanel_calendar_repair_spec( $table, $raw );
		if ( null === $spec ) {
			continue;
		}
		// A day that is not a real Jalali date stays where it is; the cursor
		// walks past it so it is not read again in this slice.
		$after = '1299-12-31';
		do {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- internal table name; values prepared.
			$days = (array) $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT date_column FROM `{$table}` WHERE date_column > %s AND date_column <= %s ORDER BY date_column ASC LIMIT %d", $after, '1499-12-31', $batch ) );
			foreach ( $days as $day ) {
				$day   = (string) $day;
				$after = $day;
				$to    = brikpanel_calendar_repair_day( $day );
				if ( '' === $to ) {
					continue;
				}
				$ok = null === $spec['keys']
					? brikpanel_calendar_repair_move_summed( $table, $day, $to, $spec['counts'] )
					: brikpanel_calendar_repair_move_keyed( $table, $day, $to, $spec['keys'], $spec['counts'] );
				if ( ! $ok || microtime( true ) > $until ) {
					return false;
				}
			}
		} while ( count( $days ) === $batch );
	}
	return true;
}

/**
 * Days kept in options: the day visitor countries started being counted, and
 * Store Health's bot traffic lists (days marked real, the findings a cleanup
 * changed or the merchant kept, "source|ref|Y-m-d").
 *
 * @param bool $write False only reports whether anything would change.
 * @return bool Whether anything carried a Jalali day.
 */
function brikpanel_calendar_repair_options( $write = true ) {
	$found = false;

	$since = (string) get_option( 'brikpanel_visitor_countries_since', '' );
	$to    = brikpanel_calendar_repair_day( $since );
	if ( '' !== $to ) {
		$found = true;
		if ( $write ) {
			update_option( 'brikpanel_visitor_countries_since', $to, false );
		}
	}

	$days = get_option( 'brikpanel_bot_traffic_real_days', null );
	if ( is_array( $days ) ) {
		$new = array();
		foreach ( $days as $day ) {
			$to    = brikpanel_calendar_repair_day( (string) $day );
			$new[] = '' !== $to ? $to : (string) $day;
		}
		$new = array_values( array_unique( $new ) );
		rsort( $new, SORT_STRING );
		if ( $new !== array_values( array_map( 'strval', $days ) ) ) {
			$found = true;
			if ( $write ) {
				update_option( 'brikpanel_bot_traffic_real_days', $new, false );
			}
		}
	}

	foreach ( array( 'brikpanel_bot_traffic_applied', 'brikpanel_bot_traffic_kept' ) as $option ) {
		$keys = get_option( $option, null );
		if ( ! is_array( $keys ) ) {
			continue;
		}
		$new     = array();
		$changed = false;
		foreach ( $keys as $key ) {
			$key = (string) $key;
			if ( preg_match( '/^(.*\|)(\d{4}-\d{2}-\d{2})$/D', $key, $m ) ) {
				$to = brikpanel_calendar_repair_day( $m[2] );
				if ( '' !== $to ) {
					$key     = $m[1] . $to;
					$changed = true;
				}
			}
			$new[] = $key;
		}
		if ( $changed ) {
			$found = true;
			if ( $write ) {
				update_option( $option, array_values( array_unique( $new ) ), false );
			}
		}
	}

	return $found;
}

/**
 * Called by brikpanel_maybe_upgrade_db() on a version change: look once, and
 * queue the move when there is something to move.
 *
 * @return void
 */
function brikpanel_calendar_repair_schedule() {
	if ( 'done' === get_option( BRIKPANEL_CALENDAR_REPAIR_OPTION, '' ) ) {
		return;
	}
	if ( ! brikpanel_calendar_repair_needed() ) {
		brikpanel_update_option( BRIKPANEL_CALENDAR_REPAIR_OPTION, 'done' );
		return;
	}
	brikpanel_update_option( BRIKPANEL_CALENDAR_REPAIR_OPTION, 'pending' );
	// Action Scheduler takes jobs from init on (cron registration is at 20).
	add_action( 'init', 'brikpanel_calendar_repair_queue', 30 );
}

/**
 * Queue a slice of the move.
 *
 * @param bool $unique False when a running slice queues the next one: Action
 *                     Scheduler counts the running action as a duplicate.
 * @return void
 */
function brikpanel_calendar_repair_queue( $unique = true ) {
	if ( class_exists( 'Brikpanel_Cron' ) && Brikpanel_Cron::is_available() ) {
		Brikpanel_Cron::enqueue_async( BRIKPANEL_CALENDAR_REPAIR_HOOK, array(), array( 'unique' => (bool) $unique ) );
	}
}

/**
 * The background job: one time boxed slice, then the next one, then the
 * option days and a fresh start for the cached figures.
 *
 * @return void
 */
function brikpanel_calendar_repair_job() {
	if ( 'pending' !== get_option( BRIKPANEL_CALENDAR_REPAIR_OPTION, '' ) ) {
		return;
	}
	if ( ! brikpanel_calendar_repair_run( 10.0 ) ) {
		brikpanel_calendar_repair_queue( false );
		return;
	}
	brikpanel_calendar_repair_options( true );
	brikpanel_update_option( BRIKPANEL_CALENDAR_REPAIR_OPTION, 'done' );
	if ( function_exists( 'brikpanel_bump_data_cache_ver' ) ) {
		brikpanel_bump_data_cache_ver();
	}
}

/**
 * Register the job for the Scheduled tasks screen.
 *
 * @return void
 */
function brikpanel_calendar_repair_register() {
	if ( ! class_exists( 'Brikpanel_Cron' ) ) {
		return;
	}
	Brikpanel_Cron::register_handler(
		BRIKPANEL_CALENDAR_REPAIR_HOOK,
		'brikpanel_calendar_repair_job',
		static function () {
			return array(
				'label'       => __( 'Visitor dates repair', 'brikpanel' ),
				'description' => __( 'Moves visitor counts that a calendar plugin dated in the Persian calendar to the right day. Runs once.', 'brikpanel' ),
			);
		}
	);
}
add_action( 'brikpanel_cron_register', 'brikpanel_calendar_repair_register' );

/**
 * Safety net while a move is pending: an admin page queues it again at most
 * once an hour, in case Action Scheduler was not ready when the update ran.
 * The state is one autoloaded read, so finished sites pay nothing.
 *
 * @return void
 */
function brikpanel_calendar_repair_nudge() {
	if ( 'pending' !== get_option( BRIKPANEL_CALENDAR_REPAIR_OPTION, '' ) || wp_doing_ajax() ) {
		return;
	}
	if ( get_transient( 'brikpanel_calendar_repair_nudged' ) ) {
		return;
	}
	set_transient( 'brikpanel_calendar_repair_nudged', 1, HOUR_IN_SECONDS );
	brikpanel_calendar_repair_queue( true );
}
add_action( 'admin_init', 'brikpanel_calendar_repair_nudge' );
