<?php
/**
 * BrikPanel: "Where did you first hear about BrikPanel?" on the welcome tour's
 * last screen.
 *
 * Nine answers, one tap each, no Send button. Nothing leaves the site until
 * the owner taps one; then the answer goes to the Brksoft Survey endpoint on
 * brksoft.com with a random token made for this one tour, the BrikPanel version
 * and the admin language. The token lets a changed answer, or a note typed
 * after it, replace the first row instead of adding a second. Five answers
 * (the WordPress plugin search, Google search, YouTube, social media or a
 * forum, somewhere else) offer an optional note: what they searched for,
 * which channel, which site, where.
 *
 * A tap also brings a second question under the first (since 3.3.60, Salih,
 * 4 December 2026: "O soruyu sorduktan sonra ikinci bir soru daha olsun ona
 * cevap verenler için. Bizi hangi özellik için kullanacaksınız?"): "What will
 * you use BrikPanel for most?", one tap again, eleven features. The answered
 * question shrinks to the picked answer and a Change button, so the panel does
 * not grow. The feature goes on the same tour's row with the same token, and
 * only when it is tapped. Its keys are the deactivation survey's, order export
 * (a word of BrikPanel's title) and something else, so what brings a store
 * can be read next to what made one leave. No site address, email or store data:
 * WordPress's default user agent carries the site address, so the request sets
 * its own, as the deactivation survey does (includes/brikpanel-exit-survey.php).
 * readme.txt documents this under "What data does BrikPanel send outside my
 * site?" (wp.org guideline 7: data leaves only on the user's own action).
 *
 * Asked once per site, and only in the first 30 days after BrikPanel was first
 * activated: the question is how the store found BrikPanel, so a second admin,
 * or an admin added to an old install later, gets the tour without it.
 *
 * Results: brksoft.com wp-admin, Survey > BrikPanel sources (the Brksoft Survey
 * plugin, source in the BrikMentor repo under tools/brksoft-survey/).
 *
 * Why (owner, 23 November 2026): an install from wp.org carries no trace of
 * where the merchant heard about BrikPanel, so a channel that brings a few
 * installs a week (a YouTube video, a post) is lost in the daily install count.
 *
 * @package BrikPanel
 * @since   3.3.56
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! defined( 'BRIKPANEL_WELCOME_SOURCE_ENDPOINT' ) ) {
	define( 'BRIKPANEL_WELCOME_SOURCE_ENDPOINT', 'https://brksoft.com/wp-json/brksoft-survey/v1/source' );
}

/** Longest note, in characters (the endpoint cuts at the same length). */
if ( ! defined( 'BRIKPANEL_WELCOME_SOURCE_NOTE_MAX' ) ) {
	define( 'BRIKPANEL_WELCOME_SOURCE_NOTE_MAX', 200 );
}

/** Days after the first activation during which the tour asks. */
if ( ! defined( 'BRIKPANEL_WELCOME_SOURCE_DAYS' ) ) {
	define( 'BRIKPANEL_WELCOME_SOURCE_DAYS', 30 );
}

/**
 * The answers in the order the tour shows them (two columns, read row by row).
 * The keys are the endpoint's allow-list. `prompt` is the placeholder of the
 * optional note box, '' for an answer that has none.
 *
 * @return array<string, array{label: string, icon: string, prompt: string}>
 */
function brikpanel_welcome_source_answers() {
	return [
		'wp_search' => [
			'label'  => __( 'WordPress plugin search', 'brikpanel' ),
			'icon'   => 'plug',
			'prompt' => __( 'What did you search for? (optional)', 'brikpanel' ),
		],
		'google'    => [
			'label'  => __( 'Google search', 'brikpanel' ),
			'icon'   => 'search',
			'prompt' => __( 'What did you search for? (optional)', 'brikpanel' ),
		],
		'youtube'   => [
			'label'  => __( 'YouTube', 'brikpanel' ),
			'icon'   => 'play',
			'prompt' => __( 'Which channel or video? (optional)', 'brikpanel' ),
		],
		'ai'        => [
			'label'  => __( 'ChatGPT or another AI', 'brikpanel' ),
			'icon'   => 'sparkle',
			'prompt' => '',
		],
		'friend'    => [
			'label'  => __( 'A friend or colleague', 'brikpanel' ),
			'icon'   => 'people',
			'prompt' => '',
		],
		'agency'    => [
			'label'  => __( 'My developer or agency', 'brikpanel' ),
			'icon'   => 'code',
			'prompt' => '',
		],
		// An email Salih wrote to the store (24 December 2026: "Bizi nereden duyduğun kısmına da bunu ekleyebilirsin").
		'email'     => [
			/* translators: an answer to "Where did you first hear about BrikPanel?": the store owner got an email from BrikPanel's developer. "you" is BrikPanel's team. */
			'label'  => __( 'An email from you', 'brikpanel' ),
			'icon'   => 'mail',
			'prompt' => '',
		],
		'social'    => [
			'label'  => __( 'Social media or a forum', 'brikpanel' ),
			'icon'   => 'chat',
			'prompt' => __( 'Which site or group? (optional)', 'brikpanel' ),
		],
		'other'     => [
			'label'  => __( 'Somewhere else', 'brikpanel' ),
			'icon'   => 'more',
			'prompt' => __( 'Where? (optional)', 'brikpanel' ),
		],
	];
}

/**
 * The second question's features, "What will you use BrikPanel for most?", in
 * the order the page prints them (the script shuffles all but the last, so the
 * first place in the list wins no extra taps). The keys are the endpoint's
 * allow-list: the deactivation survey's (includes/brikpanel-exit-survey.php,
 * same words, so the translations are shared), order export, something else.
 *
 * @return array<string, array{label: string, icon: string}>
 */
function brikpanel_welcome_source_uses() {
	return [
		'dashboard'      => [
			'label' => __( 'Dashboard and reports', 'brikpanel' ),
			'icon'  => 'dashboard',
		],
		'abandoned_cart' => [
			'label' => __( 'Abandoned cart recovery', 'brikpanel' ),
			'icon'  => 'cart',
		],
		'order_export'   => [
			'label' => __( 'Order export', 'brikpanel' ),
			'icon'  => 'export',
		],
		'orders'         => [
			'label' => __( 'Orders', 'brikpanel' ),
			'icon'  => 'orders',
		],
		'products'       => [
			'label' => __( 'Product list and bulk editing', 'brikpanel' ),
			'icon'  => 'products',
		],
		'inventory'      => [
			'label' => __( 'Stock and suppliers', 'brikpanel' ),
			'icon'  => 'inventory',
		],
		'google_sheets'  => [
			'label' => __( 'Google Sheets sync', 'brikpanel' ),
			'icon'  => 'sheets',
		],
		'ads_profit'     => [
			'label' => __( 'Ad spend and profit', 'brikpanel' ),
			'icon'  => 'ads',
		],
		'coupons'        => [
			'label' => __( 'Coupons', 'brikpanel' ),
			'icon'  => 'coupons',
		],
		'login'          => [
			'label' => __( 'Login page', 'brikpanel' ),
			'icon'  => 'login',
		],
		'other'          => [
			'label' => _x( 'Something else', 'deactivation survey: what BrikPanel was installed for', 'brikpanel' ),
			'icon'  => 'more',
		],
	];
}

/**
 * Whether the tour on this request asks the question: nobody on this site has
 * answered it yet, BrikPanel was first activated at most 30 days ago (or the
 * date is not known) and the answer has somewhere to go.
 *
 * @return bool
 */
function brikpanel_welcome_source_applies() {
	$first   = (int) get_option( 'brikpanel_activated_at', 0 );
	$applies = ! get_option( 'brikpanel_welcome_source_sent' ) // prime-ignore: read only while the one-time tour renders.
		&& ( $first <= 0 || time() - $first <= BRIKPANEL_WELCOME_SOURCE_DAYS * DAY_IN_SECONDS )
		&& '' !== brikpanel_welcome_source_endpoint();
	/**
	 * Whether the tour's last panel asks where the owner heard about BrikPanel.
	 * Tests and staging sites turn it on for an old install.
	 *
	 * @param bool $applies Default: nobody answered here yet, first activation at most 30 days ago.
	 */
	return (bool) apply_filters( 'brikpanel_welcome_source_applies', $applies );
}

/**
 * Where the answer goes. Staging and tests point it elsewhere; '' asks nothing.
 *
 * @return string
 */
function brikpanel_welcome_source_endpoint() {
	/**
	 * Full URL of the /source route.
	 *
	 * @param string $endpoint Default: brksoft.com.
	 */
	return (string) apply_filters( 'brikpanel_welcome_source_endpoint', BRIKPANEL_WELCOME_SOURCE_ENDPOINT );
}

/**
 * One answer's or feature's icon: static line art in the tour's style (the
 * features' are the first screen's, front-end/welcome/brikpanel-welcome-intent.php).
 *
 * @param string $name An icon name from brikpanel_welcome_source_answers() or brikpanel_welcome_source_uses().
 * @param int    $size Width and height in px.
 * @return string Trusted static SVG.
 */
function brikpanel_welcome_source_icon( $name, $size = 18 ) {
	$paths = [
		'plug'      => '<path d="M9 3v4M15 3v4"/><path d="M6.5 7h11v3.5a5.5 5.5 0 0 1-11 0V7z"/><path d="M12 16v5"/>',
		'search'    => '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.4-4.4"/>',
		'play'      => '<rect x="2.75" y="5.5" width="18.5" height="13" rx="3.5"/><path d="M10.25 9.4v5.2l4.4-2.6z"/>',
		'sparkle'   => '<path d="M11 3.5l1.7 4.8 4.8 1.7-4.8 1.7L11 16.5l-1.7-4.8L4.5 10l4.8-1.7z"/><path d="M18 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
		'people'    => '<circle cx="9" cy="8" r="3.25"/><path d="M3 19.5a6 6 0 0 1 12 0"/><path d="M15.5 5a3.25 3.25 0 0 1 0 6.3M17.5 14.2a6 6 0 0 1 3.5 5.3"/>',
		'code'      => '<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14"/>',
		'mail'      => '<rect x="3" y="5.5" width="18" height="13" rx="2.6"/><path d="M4 7.6l8 5.9 8-5.9"/>',
		'chat'      => '<path d="M20.5 11.5a8 8 0 0 1-11.7 7.1L4 19.8l1.2-4.4a8 8 0 1 1 15.3-3.9z"/>',
		'more'      => '<circle cx="12" cy="12" r="8.75"/><path d="M8.2 12h.01M12 12h.01M15.8 12h.01" stroke-width="2.6"/>',
		'dashboard' => '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="4" rx="1"/><rect x="14" y="11" width="7" height="10" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
		'cart'      => '<path d="M3 4h2.2l2.1 10.1a1.6 1.6 0 0 0 1.6 1.3h8.2a1.6 1.6 0 0 0 1.6-1.2L20.5 8H6.1"/><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>',
		'export'    => '<path d="M14.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14.5 3.5V8H19"/><path d="M12 11v6M9.25 14.25L12 17l2.75-2.75"/>',
		'orders'    => '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 14l2 2 4-4"/>',
		'products'  => '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l7.9 7.9a1.5 1.5 0 0 1 0 2.1l-6.9 6.9a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8.2" cy="8.2" r="1.5"/>',
		'inventory' => '<path d="M3.5 7.8L12 3.5l8.5 4.3v8.4L12 20.5l-8.5-4.3z"/><path d="M3.5 7.8L12 12l8.5-4.2M12 12v8.5"/>',
		'sheets'    => '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 9v12"/>',
		'ads'       => '<path d="M3.5 17.5l6-6 4 4 7-7"/><path d="M15 8.5h5.5V14"/>',
		'coupons'   => '<path d="M3.5 7.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2V10a2 2 0 0 0 0 4v2.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V14a2 2 0 0 0 0-4z"/><path d="M9.5 14.5l5-5"/><circle cx="9.7" cy="9.7" r=".9"/><circle cx="14.3" cy="14.3" r=".9"/>',
		'login'     => '<path d="M14 4h3.5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H14"/><path d="M10 16l4-4-4-4M14 12H4"/>',
	];
	if ( ! isset( $paths[ $name ] ) ) {
		return '';
	}
	$size = (int) $size;
	return '<svg viewBox="0 0 24 24" width="' . $size . '" height="' . $size . '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' . $paths[ $name ] . '</svg>';
}

/**
 * The question, its answers and the optional note box, for the last panel.
 * The heading and the sentence above them are the panel's own.
 *
 * @param string $title_id Id of the panel heading that names the group.
 * @return string Escaped HTML.
 */
function brikpanel_welcome_source_markup( $title_id ) {
	$check = '<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 10l3 3 7-7"/></svg>';
	$lock  = '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="4.5" y="9" width="11" height="8" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>';
	// The hint's arrow and the tick that replaces it, drawn like the tour's
	// sketches (the delays are in brikpanel-welcome.css: no inline style).
	$arrow = '<svg class="brikpanel-welcome-source-ink" viewBox="0 0 40 30" width="40" height="30" aria-hidden="true" focusable="false" data-bw-source-arrow><path pathLength="1" d="M35 4 C 30 18, 20 24, 7 23"/><path pathLength="1" d="M13 17.5 L 6.5 23 L 13.5 27.5"/></svg>';
	$tick  = '<svg class="brikpanel-welcome-source-ink brikpanel-welcome-source-ink--tick" viewBox="0 0 40 30" width="40" height="30" aria-hidden="true" focusable="false" data-bw-source-tick hidden><path pathLength="1" d="M9 15.5 L 16.5 23 L 33 6"/></svg>';

	$html  = '<div class="brikpanel-welcome-source" role="group" aria-labelledby="' . esc_attr( $title_id ) . '" data-bw-source>';
	$html .= '<p class="brikpanel-welcome-source-hint" aria-hidden="true">'
		. '<span class="brikpanel-welcome-source-hint-text" dir="auto" data-bw-source-hint>' . esc_html_x( 'just one tap', 'welcome tour handwritten note', 'brikpanel' ) . '</span>'
		. '<span class="brikpanel-welcome-source-hint-text" dir="auto" data-bw-source-thanks hidden>' . esc_html_x( 'thank you!', 'welcome tour handwritten note', 'brikpanel' ) . '</span>'
		. $arrow . $tick
		. '</p>';

	$html .= '<div class="brikpanel-welcome-source-grid">';
	foreach ( brikpanel_welcome_source_answers() as $key => $answer ) {
		$html .= '<button type="button" class="brikpanel-welcome-source-opt" aria-pressed="false" data-bw-answer="' . esc_attr( $key ) . '"'
			. ( '' !== $answer['prompt'] ? ' data-bw-prompt="' . esc_attr( $answer['prompt'] ) . '"' : '' ) . '>'
			// A picked answer's icon turns into a tick, so the tick takes no width.
			. '<span class="brikpanel-welcome-source-icon">' . brikpanel_welcome_source_icon( $answer['icon'] )
			. '<span class="brikpanel-welcome-source-check">' . $check . '</span></span>'
			. '<span class="brikpanel-welcome-source-label">' . esc_html( $answer['label'] ) . '</span>'
			. '</button>';
	}
	// Once answered, the grid shows the picked answer and this button: the second question takes the room of the rest.
	$html .= '<button type="button" class="brikpanel-welcome-source-change" data-bw-source-change hidden>'
		. esc_html_x( 'Change', 'welcome tour: show the other answers to pick another one', 'brikpanel' ) . '</button>';
	$html .= '</div>';

	// The second question, shown by the first tap: one tap again, the same token, sent only when tapped.
	$html .= '<div class="brikpanel-welcome-use" role="group" aria-labelledby="brikpanel-welcome-use-q" data-bw-use-box hidden>'
		. '<p class="brikpanel-welcome-use-kicker" data-bw-use-ask>' . esc_html__( 'One more, if you like', 'brikpanel' ) . '</p>'
		. '<p class="brikpanel-welcome-use-kicker brikpanel-welcome-use-kicker--done" data-bw-use-thanks hidden>' . $check
		. '<span>' . esc_html__( 'Thank you! That helps us a lot.', 'brikpanel' ) . '</span></p>'
		. '<p class="brikpanel-welcome-use-q" id="brikpanel-welcome-use-q">' . esc_html__( 'What will you use BrikPanel for most?', 'brikpanel' ) . '</p>'
		. '<div class="brikpanel-welcome-use-grid" data-bw-use-grid>';
	foreach ( brikpanel_welcome_source_uses() as $key => $use ) {
		$html .= '<button type="button" class="brikpanel-welcome-use-opt" aria-pressed="false" data-bw-use="' . esc_attr( $key ) . '">'
			. '<span class="brikpanel-welcome-use-icon">' . brikpanel_welcome_source_icon( $use['icon'], 16 )
			. '<span class="brikpanel-welcome-use-check">' . $check . '</span></span>'
			. '<span class="brikpanel-welcome-use-label">' . esc_html( $use['label'] ) . '</span>'
			. '</button>';
	}
	$html .= '</div></div>';

	// The note box under the answers that offer one: after the second question, so its one tap comes first.
	$html .= '<div class="brikpanel-welcome-source-more" data-bw-source-more hidden>'
		. '<input type="text" class="brikpanel-control brikpanel-welcome-source-input" maxlength="' . (int) BRIKPANEL_WELCOME_SOURCE_NOTE_MAX . '" autocomplete="off" dir="auto" aria-label="' . esc_attr__( 'Your note', 'brikpanel' ) . '" data-bw-source-input>'
		. '<button type="button" class="brikpanel-btn brikpanel-btn--secondary brikpanel-welcome-source-send" data-bw-source-send>' . esc_html_x( 'Send', 'welcome tour note button', 'brikpanel' ) . '</button>'
		. '</div>';

	$html .= '<p class="brikpanel-welcome-source-foot">' . $lock
		. '<span>' . esc_html__( 'Sent anonymously. No email, no site address.', 'brikpanel' ) . '</span>'
		. '</p>';
	$html .= '<p class="brikpanel-welcome-sr" aria-live="polite" data-bw-source-live></p>';
	$html .= '</div>';
	return $html;
}

/**
 * What brikpanel_welcome_source_markup() may print: its own tags and
 * attributes, nothing else. Attribute names are lowercase because wp_kses
 * lowercases them; the HTML parser gives viewBox and pathLength their case
 * back inside an svg.
 *
 * @return array
 */
function brikpanel_welcome_source_kses() {
	$common = [
		'class'           => true,
		'id'              => true,
		'role'            => true,
		'hidden'          => true,
		'dir'             => true,
		'aria-hidden'     => true,
		'aria-label'      => true,
		'aria-labelledby' => true,
		'aria-live'       => true,
		'aria-pressed'    => true,
		'data-*'          => true,
	];
	$shape  = [
		'd'          => true,
		'pathlength' => true,
		'x'          => true,
		'y'          => true,
		'width'      => true,
		'height'     => true,
		'rx'         => true,
		'cx'         => true,
		'cy'         => true,
		'r'          => true,
		'stroke-width' => true,
	];
	return [
		'div'    => $common,
		'p'      => $common,
		'span'   => $common,
		'button' => $common + [ 'type' => true ],
		'input'  => $common + [
			'type'         => true,
			'maxlength'    => true,
			'autocomplete' => true,
		],
		'svg'    => $common + [
			'viewbox'         => true,
			'width'           => true,
			'height'          => true,
			'fill'            => true,
			'stroke'          => true,
			'stroke-width'    => true,
			'stroke-linecap'  => true,
			'stroke-linejoin' => true,
			'focusable'       => true,
		],
		'path'   => $shape,
		'rect'   => $shape,
		'circle' => $shape,
	];
}

/* ── AJAX: the tap ───────────────────────────────────────────────────────────── */

/**
 * Receives one tap (or a note) from the tour and passes it on to brksoft.com.
 * The browser sends it with sendBeacon and reads no answer.
 */
function brikpanel_welcome_source_ajax() {
	check_ajax_referer( 'brikpanel_welcome_nonce' );
	// The same people the tour is shown to (brikpanel_should_show_welcome()).
	$allowed = function_exists( 'brikpanel_user_can_open_settings' ) ? brikpanel_user_can_open_settings() : current_user_can( 'manage_woocommerce' );
	if ( ! $allowed || ( function_exists( 'brikpanel_access_is_disabled_for_user' ) && brikpanel_access_is_disabled_for_user() ) ) {
		wp_send_json_error( null, 403 );
	}

	$answers = brikpanel_welcome_source_answers();
	// phpcs:disable WordPress.Security.NonceVerification.Missing -- checked above.
	$answer = isset( $_POST['answer'] ) ? sanitize_key( wp_unslash( $_POST['answer'] ) ) : '';
	$token  = isset( $_POST['token'] ) ? sanitize_key( wp_unslash( $_POST['token'] ) ) : '';
	$note   = isset( $_POST['detail'] ) ? sanitize_text_field( wp_unslash( $_POST['detail'] ) ) : '';
	// The second answer, once tapped: one of the listed features, anything else is left out.
	$use = isset( $_POST['feature'] ) ? sanitize_key( wp_unslash( $_POST['feature'] ) ) : '';
	$use = array_key_exists( $use, brikpanel_welcome_source_uses() ) ? $use : '';
	// The tour numbers its requests: they can arrive out of order, and the
	// endpoint keeps only the newest one.
	$seq = isset( $_POST['seq'] ) ? min( 1000, absint( $_POST['seq'] ) ) : 0;
	// phpcs:enable
	if ( ! isset( $answers[ $answer ] ) || ! preg_match( '/^[a-f0-9]{32}$/', $token ) ) {
		wp_send_json_error( null, 400 );
	}
	// Only the answers that ask for a note carry one.
	$note = '' === $answers[ $answer ]['prompt'] ? '' : ( function_exists( 'brikpanel_substr' ) ? brikpanel_substr( $note, 0, BRIKPANEL_WELCOME_SOURCE_NOTE_MAX ) : substr( $note, 0, BRIKPANEL_WELCOME_SOURCE_NOTE_MAX ) );

	// The tour may already be closing; the answer should still leave.
	ignore_user_abort( true );

	$sent = brikpanel_welcome_source_send(
		[
			'answer'  => $answer,
			'detail'  => $note,
			'feature' => $use,
			'token'   => $token,
			'seq'     => $seq,
			'bp'      => BRIKPANEL_VERSION,
			'locale'  => get_user_locale(),
		]
	);
	if ( $sent && ! get_option( 'brikpanel_welcome_source_sent' ) ) { // prime-ignore: written once, on the first answer.
		add_option( 'brikpanel_welcome_source_sent', time(), '', false );
	}
	wp_send_json_success( [ 'sent' => $sent ] );
}
add_action( 'wp_ajax_brikpanel_welcome_source', 'brikpanel_welcome_source_ajax' );

/**
 * Posts one answer to the endpoint.
 *
 * @param array $payload Answer and context, already sanitized.
 * @return bool Whether the endpoint stored it.
 */
function brikpanel_welcome_source_send( array $payload ) {
	$endpoint = brikpanel_welcome_source_endpoint();
	if ( '' === $endpoint ) {
		return false;
	}
	$response = wp_remote_post(
		$endpoint,
		[
			'timeout'             => 4,
			'redirection'         => 0,
			'blocking'            => true,
			'sslverify'           => true,
			// WordPress's default user agent ends with the site address.
			'user-agent'          => 'BrikPanel/' . BRIKPANEL_VERSION,
			'headers'             => [ 'Content-Type' => 'application/json; charset=utf-8' ],
			'body'                => wp_json_encode( $payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ),
			'limit_response_size' => 4096,
		]
	);
	return ! is_wp_error( $response ) && 200 === (int) wp_remote_retrieve_response_code( $response );
}
