var _ordersI18n = (window.brikpanelOrdersOverview && window.brikpanelOrdersOverview.i18n) || {};

// Counts with the store's separators (front-end/shared/brikpanel-format.js),
// not the browser's language (field test E2).
function brikpanelOrdersNumber(n) {
	return window.brikpanelFormat ? window.brikpanelFormat.number(n || 0) : String(Number(n) || 0);
}

function makeElement(tagName, attributes = {}, properties = {}, listeners = []) {
	const $element = document.createElement(tagName);
	Object.entries(attributes).forEach(([key, value]) => {
		$element.setAttribute(key, value);
	});
	Object.entries(properties).forEach(([key, value]) => {
		$element[key] = value;
	});
	listeners.forEach(({ event, handler }) => {
		$element.addEventListener(event, handler);
	});
	return $element;
}

/**
 * Columns WordPress, WooCommerce, WooCommerce Subscriptions and BrikPanel own.
 * Anything else on the orders list was put there by another plugin, and is a
 * candidate for the icon-action treatment (see brikpanelIconActionColumns).
 */
const BP_ICONBAR_KNOWN_COLUMNS = new Set([
	// WordPress / WooCommerce
	'primary', 'cb', 'comments',
	'order_number', 'order_date', 'order_status', 'origin',
	'billing_address', 'shipping_address', 'order_total', 'wc_actions',
	// WooCommerce Subscriptions
	'subscription_status', 'order_title', 'recurring_total', 'start_date',
	'trial_end_date', 'next_payment_date', 'last_payment_date', 'end_date', 'orders',
	// BrikPanel
	'payment_method', 'order_items', 'tax_total', 'brikpanel_whatsapp',
	'brikpanel_print', 'brikpanel_customer', 'brikpanel_shipping_method',
	'brikpanel_quick_view',
]);

/* A run of this many icon controls turns the treatment on. A lone icon cannot
   stack, so it is never worth reserving width for. */
const BP_ICONBAR_MIN_ITEMS = 2;
/* A cell carrying more visible text of its own than this is a content column
   that happens to hold a couple of icons, not an action column. */
const BP_ICONBAR_MAX_TEXT = 40;
/* Icons per row. Two keeps the column narrow, which is the whole point: the
   merchant who reported this needs room for many columns at once. */
const BP_ICONBAR_COLS = 2;
/* ...but a plugin offering a dozen documents would be twelve rows tall at two
   per row, so the grid widens instead of growing past this many rows. */
const BP_ICONBAR_MAX_ROWS = 3;
/* Hard ceiling on the reserved width, counted in icon slots. */
const BP_ICONBAR_MAX_COLS = 4;

/* What the boot has to measure, while the boot runs (null before and after).
   Reading a width makes the browser lay out the whole list first, and the next
   move throws that layout away. The passes move one thing after another, so a
   pass that measured right after its own move laid the table out again: a dozen
   times on one load, more than half of the list's start-up (December 2026). A
   pass only moves and marks. What it has to measure waits here, in the same
   order, until every pass has put its parts in place. The page is still hidden
   then (#wpbody-content without .show), so the first paint is the final one. */
let brikpanelOrdersMeasures = null;

/**
 * Run something that reads sizes or positions once every boot pass has moved
 * its parts; at once when the boot is over.
 *
 * @param {Function} measure What to run.
 * @returns {void}
 */
function brikpanelOrdersAfterMoves(measure) {
	if (brikpanelOrdersMeasures) {
		brikpanelOrdersMeasures.push(measure);
	} else {
		measure();
	}
}

function brikpanelOrderTableFilters() {
	// Date filter
	brikpanelFilterCustomDropdown('date', 'date', '#filter-by-date', '[selected="selected"]:not([value="0"])');

	// Order Tags by 99w
	brikpanelFilterCustomDropdown('order-tags-99w', (_ordersI18n.filter_order_tag || 'order tag'), 'select[name="wcot_order_tags_filter"]', '[selected=""]:not([value=""])');

	// Shipping method filter
	brikpanelFilterCustomDropdown('shipping-method', (_ordersI18n.filter_shipping_method || 'shipping method'), '#brikpanel_shipping_method', '[selected="selected"]:not([value=""])');

	// Customer filter
	brikpanelFilterSelect2SubmitEvent('.wc-customer-search');

	// Custom dropdowns are positioned under their chip on open
	// (see brikpanelAdjustCustomDropdownPosition), so the layout stays
	// correct after the filter row wraps on mobile/tablet.

	// Clear filters button
	brikpanelClearFilters(['#filter-by-date', 'select[name="wcot_order_tags_filter"]', '#brikpanel_shipping_method', '.wc-customer-search', '#dropdown_shop_order_subtype']);
}

/* The list is laid out here and stays hidden until then (#wpbody-content.show),
   so this runs as soon as the list is in the page instead of waiting for every
   other script on it. The list's own scripts print first in the footer
   (brikpanel_orders_print_list_scripts_early()), when the whole list has
   arrived; on a store with many plugins the rest of the footer (the theme's,
   Elementor's, WooCommerce's admin packages, WordPress's command palette) kept
   the list blank for seconds after it was there (merynhome, December 2026).
   jQuery's ready callbacks still come after this, as they always did. Anywhere
   this file loads earlier than the list, it waits for the page as before. */
function brikpanelOrdersBoot() {
	if (brikpanelOrdersBoot.done) return;
	brikpanelOrdersBoot.done = true;
	brikpanelOrdersMeasures = [];

	try {
		brikpanelOrderTableFilters();
	} catch (error) {
		console.error(error);
	}

	// First, and behind its own guard: it needs nothing the calls below build,
	// and any one of them throwing on a page it did not expect would otherwise
	// skip it and leave a store's icon columns stacked.
	try {
		brikpanelIconActionColumns();
	} catch (error) {
		console.error(error);
	}

	// After the icon columns, which it leaves alone. It has to read the headings'
	// styles, so it is the first in the measuring queue: ahead of everything
	// that measures the columns (the sticky order column).
	try {
		brikpanelForeignHeadings();
	} catch (error) {
		console.error(error);
	}

	// Each pass runs behind its own guard: one pass throwing on a page it did
	// not expect (a store with no orders yet has no list table) must not skip
	// every pass after it. A pass never reads a size or a position itself:
	// brikpanelOrdersAfterMoves() is for that.
	const hasTable = !!document.querySelector('.wp-list-table');
	// [pass, needs the list table]
	const passes = [
		[brikpanelModalScrollLock, false],
		[brikpanelTableScroll, true],
		[brikpanelPageHeader, false],
		[brikpanelOrdersOverviewSection, false],
		[brikpanelTableHeader, true],
		[brikpanelOrderSearch, true],
		[brikpanelFilters, true],
		[brikpanelOrdersExplorerLink, true],
		[() => brikpanelBulkActions(getBulkActions()), true],
		[brikpanelPagination, true],
		[brikpanelOrderNumberNamePreview, true],
		[brikpanelCompactRows, true],
		// After brikpanelOrderNumberNamePreview(), which empties the eye's text.
		[brikpanelOrderQuickView, true],
		[brikpanelStickyOrderColumn, true],
		[brikpanelOrderStatus, true],
		[brikpanelFooter, true],
		[brikpanelEmptyTrashButton, false],
		[brikpanelAddFiltersToOrderLinks, true],
		[brikpanelListTableSearchResultCount, true],
		[brikpanelNewOrdersBar, true],
	].filter(([, needsTable]) => hasTable || !needsTable).map(([pass]) => pass);
	const run = pass => {
		try {
			pass();
		} catch (error) {
			console.error(error);
		}
	};
	try {
		passes.forEach(run);
		// Everything is in its place: measure, once. From here on anything
		// that asks to measure does it at once.
		const measures = brikpanelOrdersMeasures;
		brikpanelOrdersMeasures = null;
		measures.forEach(run);
	} finally {
		brikpanelOrdersMeasures = null;
		showBrikpanel();
	}
}

/**
 * Build an SVG area-sparkline (smooth curve + gradient fill + dotted baseline)
 * from a numeric series. The viewBox stretches to the host element.
 *
 * @param {number[]} values Series values (counts or revenue), oldest first.
 * @param {string}   uid    Unique id fragment for the gradient.
 * @returns {string} SVG markup.
 */
function brikpanelSparklineSvg(values, uid) {
	const W = 100, H = 34, padTop = 5, padBottom = 3;
	let pts = Array.isArray(values) ? values.slice() : [];
	if (pts.length === 0) pts = [0, 0];
	if (pts.length === 1) pts = [pts[0], pts[0]];

	const max = Math.max.apply(null, pts.concat([0]));
	const span = max > 0 ? max : 1;
	const innerH = H - padTop - padBottom;
	const n = pts.length;

	const coords = pts.map((v, i) => ({
		x: n === 1 ? W / 2 : (i / (n - 1)) * W,
		y: padTop + (innerH - (v / span) * innerH),
	}));

	// Catmull-Rom -> cubic bezier for a smooth line.
	let line = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
	for (let i = 0; i < coords.length - 1; i++) {
		const p0 = coords[i - 1] || coords[i];
		const p1 = coords[i];
		const p2 = coords[i + 1];
		const p3 = coords[i + 2] || p2;
		const c1x = p1.x + (p2.x - p0.x) / 6;
		const c1y = p1.y + (p2.y - p0.y) / 6;
		const c2x = p2.x - (p3.x - p1.x) / 6;
		const c2y = p2.y - (p3.y - p1.y) / 6;
		line += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
	}

	const area = `${line} L ${W} ${H} L 0 ${H} Z`;
	const baseY = (H - padBottom).toFixed(2);
	const gid = `bpspark-${uid}`;

	return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="brikpanel-spark-svg" aria-hidden="true" focusable="false">`
		+ `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">`
		+ `<stop offset="0%" stop-color="#303030" stop-opacity="0.1"/>`
		+ `<stop offset="100%" stop-color="#303030" stop-opacity="0"/>`
		+ `</linearGradient></defs>`
		+ `<line x1="0" y1="${baseY}" x2="${W}" y2="${baseY}" class="brikpanel-spark-base"/>`
		+ `<path d="${area}" fill="url(#${gid})" stroke="none"/>`
		+ `<path d="${line}" fill="none" class="brikpanel-spark-line"/>`
		+ `</svg>`;
}

/**
 * Orders overview section: selectable-range summary cards with sparklines
 * (Total orders, Completed, Refunded, Revenue) + marketplace stats.
 */
function brikpanelOrdersOverviewSection() {
	if (typeof brikpanelOrdersOverview === 'undefined') return;
	// Hidden for this user's role (e.g. branch staff who must not see store-wide totals).
	if (brikpanelOrdersOverview.hide_overview) return;

	const i18n = brikpanelOrdersOverview.i18n || {};
	const RANGES = [
		{ key: 'today', label: i18n.today || '' },
		{ key: '24h', label: i18n.last_24_hours || '' },
		{ key: '7d', label: i18n.last_7_days || '' },
		{ key: '30d', label: i18n.last_30_days || '' },
	];
	const METRICS = [
		{ key: 'total', label: i18n.total_orders || '', revenue: false },
		{ key: 'completed', label: i18n.completed || '', revenue: false },
		{ key: 'refunded', label: i18n.refunded || '', revenue: false },
		{ key: 'revenue', label: i18n.revenue || '', revenue: true },
	];

	const STORAGE_KEY = 'brikpanelOrdersOverviewRange';
	let currentRange = 'today';
	try {
		const saved = window.localStorage.getItem(STORAGE_KEY);
		if (saved && RANGES.some(r => r.key === saved)) currentRange = saved;
	} catch (e) { /* storage may be unavailable */ }

	const $wrapper = makeElement('div', { class: 'brikpanel-overview' });
	const $summaryCard = makeElement('div', { class: 'brikpanel-overview-summary is-loading' });

	// Date-range picker (calendar pill + dropdown).
	const $range = makeElement('div', { class: 'brikpanel-range' });
	const calIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
	const chevIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="brikpanel-range-chevron"><polyline points="6 9 12 15 18 9"/></svg>`;

	const $rangeBtn = makeElement('button', {
		class: 'brikpanel-range-btn',
		type: 'button',
		'aria-haspopup': 'true',
		'aria-expanded': 'false',
		'aria-label': i18n.date_range || '',
	});
	$rangeBtn.innerHTML = `<span class="brikpanel-range-ico">${calIcon}</span><span class="brikpanel-range-label"></span>${chevIcon}`;
	const $rangeLabel = $rangeBtn.querySelector('.brikpanel-range-label');

	const $rangeMenu = makeElement('div', { class: 'brikpanel-range-menu', role: 'menu', hidden: 'hidden' });
	RANGES.forEach(r => {
		const $opt = makeElement('button', {
			class: 'brikpanel-range-opt',
			type: 'button',
			role: 'menuitemradio',
			'data-range': r.key,
			'aria-checked': r.key === currentRange ? 'true' : 'false',
		}, { textContent: r.label });
		$opt.insertAdjacentHTML('afterbegin', '<span class="brikpanel-range-radio" aria-hidden="true"></span>');
		$rangeMenu.append($opt);
	});

	$range.append($rangeBtn, $rangeMenu);

	// Metric cards.
	const $metrics = makeElement('div', { class: 'brikpanel-metrics' });
	const metricEls = {};
	METRICS.forEach((m, idx) => {
		const $m = makeElement('div', { class: `brikpanel-metric brikpanel-metric--${m.key}` });
		$m.innerHTML = `<span class="brikpanel-metric-label">${m.label}</span>`
			+ `<div class="brikpanel-metric-body">`
			+ `<span class="brikpanel-metric-value">—</span>`
			+ `<span class="brikpanel-metric-spark is-flat">${brikpanelSparklineSvg([0, 0], m.key + idx)}</span>`
			+ `</div>`;
		metricEls[m.key] = {
			value: $m.querySelector('.brikpanel-metric-value'),
			spark: $m.querySelector('.brikpanel-metric-spark'),
		};
		$metrics.append($m);
	});

	$summaryCard.append($range, $metrics);
	$wrapper.append($summaryCard);

	// Insert after the page header, and after the Screen Options panel that
	// opens right under it.
	const $pageTop = document.querySelector('.brikpanel-page-top');
	if ($pageTop) {
		const $next = $pageTop.nextElementSibling;
		($next && $next.id === 'screen-meta' ? $next : $pageTop).insertAdjacentElement('afterend', $wrapper);
	}

	function setRangeLabel(key) {
		const r = RANGES.find(x => x.key === key);
		$rangeLabel.textContent = r ? r.label : '';
		$rangeMenu.querySelectorAll('.brikpanel-range-opt').forEach($o => {
			$o.setAttribute('aria-checked', $o.getAttribute('data-range') === key ? 'true' : 'false');
		});
	}

	function closeMenu() {
		$rangeMenu.setAttribute('hidden', 'hidden');
		$rangeBtn.setAttribute('aria-expanded', 'false');
		$range.classList.remove('open');
		document.removeEventListener('click', onOutside, true);
	}

	function onOutside(e) {
		if (!$range.contains(e.target)) closeMenu();
	}

	$rangeBtn.addEventListener('click', (e) => {
		e.stopPropagation();
		const isOpen = !$rangeMenu.hasAttribute('hidden');
		if (isOpen) { closeMenu(); return; }
		$rangeMenu.removeAttribute('hidden');
		$rangeBtn.setAttribute('aria-expanded', 'true');
		$range.classList.add('open');
		document.addEventListener('click', onOutside, true);
	});

	$rangeMenu.addEventListener('click', (e) => {
		const $opt = e.target.closest('.brikpanel-range-opt');
		if (!$opt) return;
		const key = $opt.getAttribute('data-range');
		closeMenu();
		if (key === currentRange) return;
		currentRange = key;
		try { window.localStorage.setItem(STORAGE_KEY, key); } catch (err) { /* ignore */ }
		setRangeLabel(key);
		loadOverview(key);
	});

	function renderSummary(summary) {
		const series = summary.series || {};
		METRICS.forEach((m, idx) => {
			const el = metricEls[m.key];
			if (!el) return;
			el.value.textContent = m.revenue
				? summary.revenue_formatted
				: brikpanelOrdersNumber(summary[m.key]);
			const values = Array.isArray(series[m.key]) ? series[m.key] : [];
			// An all-zero series only draws a flat line next to the number:
			// hide it, the box keeps its size so nothing jumps.
			el.spark.classList.toggle('is-flat', !values.some(v => (parseFloat(v) || 0) !== 0));
			el.spark.innerHTML = brikpanelSparklineSvg(values.length ? values : [0, 0], m.key + idx);
		});
	}

	// Data version of the figures on screen, and a quiet reload in flight.
	let shownVer = parseInt(brikpanelOrdersOverview.data_ver, 10) || 0;
	let quietBusy = false;

	// quiet: the store moved on while the page stood open. The figures stay
	// (no loading look) until the new ones arrive.
	function loadOverview(range, quiet = false) {
		if (quiet) {
			if (quietBusy) return;
			quietBusy = true;
		} else {
			$summaryCard.classList.add('is-loading');
		}
		// The first summary was asked for from the top of the page (3.3.61,
		// includes/brikpanel-first-data.php): taken when it is this period.
		const FD = window.brikpanelFirstData;
		let request = (!quiet && FD && typeof FD.json === 'function') ? FD.json('brikpanel_orders_overview', { range }) : null;
		if (!request) {
			const body = new FormData();
			body.append('action', 'brikpanel_orders_overview');
			body.append('_ajax_nonce', brikpanelOrdersOverview.nonce);
			body.append('range', range);
			request = fetch(brikpanelOrdersOverview.ajax_url, { method: 'POST', body }).then(r => r.json());
		}

		request
			.then(response => {
				if (quiet) quietBusy = false;
				if (!response.success) { $summaryCard.classList.remove('is-loading'); return; }
				// A newer request may have superseded this one.
				if (response.data.range && response.data.range !== currentRange) return;
				shownVer = Math.max(shownVer, parseInt(response.data.ver, 10) || 0);
				$summaryCard.classList.remove('is-loading');
				renderSummary(response.data.summary);
				renderMarketplaces(response.data.marketplaces);
			})
			.catch(() => {
				if (quiet) quietBusy = false;
				$summaryCard.classList.remove('is-loading');
			});
	}

	// A page left open follows the store: the top bar (or the new-orders bar's
	// own poll) reports the data version, the order alert says an order came in.
	document.addEventListener('brikpanel:data-version', (e) => {
		const ver = parseInt(e && e.detail ? e.detail.ver : 0, 10) || 0;
		if (ver > shownVer && !document.hidden) loadOverview(currentRange, true);
	});
	document.addEventListener('brikpanel:new-orders', () => {
		if (!document.hidden) loadOverview(currentRange, true);
	});

	let $mpCard = null;
	/* Marketplace card (BrikMarket): one row per marketplace under the summary.
	   Built with DOM nodes so names and logo URLs coming from the marketplace
	   integration are never parsed as HTML. */
	function renderMarketplaces(marketplaces) {
		if ($mpCard) { $mpCard.remove(); $mpCard = null; }
		if (!Array.isArray(marketplaces) || marketplaces.length === 0) return;

		$mpCard = makeElement('div', { class: 'brikpanel-overview-marketplaces' });

		const $head = makeElement('div', { class: 'brikpanel-mp-head' });
		$head.append(makeElement('span', { class: 'brikpanel-overview-title' }, { textContent: i18n.marketplaces || '' }));
		$mpCard.append($head);

		const sorted = [...marketplaces].sort((a, b) => (b.revenue_raw || 0) - (a.revenue_raw || 0));
		const maxVisible = 3;
		const $list = makeElement('div', { class: 'brikpanel-mp-list' });

		sorted.forEach((mp, idx) => {
			const $row = makeElement('div', { class: `brikpanel-mp-row${idx >= maxVisible ? ' brikpanel-mp-hidden' : ''}` });

			const $name = makeElement('div', { class: 'brikpanel-mp-name' });
			const logo = String(mp.logo || '');
			if (/^https?:\/\//i.test(logo)) {
				$name.append(makeElement('img', { src: logo, alt: '', class: 'brikpanel-mp-logo', loading: 'lazy' }));
			}
			$name.append(makeElement('span', {}, { textContent: String(mp.name || '') }));

			const $stats = makeElement('div', { class: 'brikpanel-mp-stats' });
			const addStat = (value, label, extraClass = '') => {
				const $stat = makeElement('span', { class: `brikpanel-mp-stat ${extraClass}`.trim() });
				$stat.append(makeElement('strong', {}, { textContent: String(value) }));
				if (label) $stat.append(document.createTextNode(' ' + label));
				$stats.append($stat);
			};
			addStat(brikpanelOrdersNumber(mp.products), i18n.products || '');
			addStat(brikpanelOrdersNumber(mp.orders), i18n.orders_low || '');
			addStat(String(mp.revenue || ''), '', 'revenue');

			$row.append($name, $stats);
			$list.append($row);
		});
		$mpCard.append($list);

		if (sorted.length > maxVisible) {
			const $toggle = makeElement('button', { type: 'button', class: 'brikpanel-mp-toggle', 'aria-expanded': 'false' }, { textContent: i18n.show_all || '' });
			$toggle.addEventListener('click', () => {
				const expanded = $mpCard.classList.toggle('expanded');
				$toggle.textContent = expanded ? (i18n.show_less || '') : (i18n.show_all || '');
				$toggle.setAttribute('aria-expanded', String(expanded));
			});
			$head.append($toggle);
		}

		$wrapper.append($mpCard);
	}

	// Initial render.
	setRangeLabel(currentRange);
	loadOverview(currentRange);
}

/**
 * The list as WooCommerce first shows it: first page, newest first, no search
 * and no filter (a status tab is fine). Only there do new orders surely land
 * on top, so only there the new-orders bar counts them. Form fields the
 * filter button sends with their "everything" value count as no filter; any
 * other filled-in parameter, another plugin's filter included, turns it off.
 *
 * @return {boolean}
 */
function brikpanelPlainOrdersView() {
	const free = new Set([
		'page', 'status', 'post_type', 'post_status', 'filter_action', '_wpnonce', '_wp_http_referer', 'mode',
		// One-time notices after a bulk action.
		'changed', 'bulk_action', 'ids', 'message', 'deleted', 'trashed', 'untrashed', 'updated',
	]);
	const neutral = {
		paged: ['1'],
		orderby: ['date'],
		order: ['desc', 'DESC'],
		m: ['0'],
		action: ['-1'],
		action2: ['-1'],
		'search-filter': ['all'],
	};
	for (const [key, value] of new URLSearchParams(window.location.search)) {
		if (free.has(key) || value === '') continue;
		if (Object.prototype.hasOwnProperty.call(neutral, key) && neutral[key].includes(value)) continue;
		return false;
	}
	return true;
}

/**
 * "1 new order · Show" above an Orders list left open (field report, 23 Oct
 * 2026: the alert came, the list did not change). The rows never move under
 * the merchant's hand: the bar counts the orders that came in after the
 * newest one on this page, and Show opens the same tab again.
 *
 * Woken by the data version the top bar reports and by the new-order alert.
 * With neither (no top bar for this user) it asks for the version itself
 * once a minute while the page is on screen, and passes a newer one on, so
 * the summary above follows too.
 */
function brikpanelNewOrdersBar() {
	const cfg = window.brikpanelOrdersOverview;
	const $form = document.querySelector('#wc-orders-filter') ?? document.querySelector('#posts-filter');
	if (!cfg || !cfg.ajax_url || !cfg.nonce || !$form) return;
	const i18n = cfg.i18n || {};

	// The newest order on this page. A list whose rows cannot be read counts
	// nothing, or it would count every order in the tab.
	let afterId = 0;
	let rows = 0;
	document.querySelectorAll('#the-list > tr').forEach($tr => {
		const m = /^(?:order|post)-(\d+)$/.exec($tr.id || '');
		if (!m) return;
		rows++;
		afterId = Math.max(afterId, parseInt(m[1], 10) || 0);
	});
	const empty = !rows && !!document.querySelector('#the-list > tr.no-items');
	const params = new URLSearchParams(window.location.search);
	const tab = params.get('status') || params.get('post_status') || 'all';
	const counts = brikpanelPlainOrdersView() && (rows > 0 || empty);

	let knownVer = parseInt(cfg.data_ver, 10) || 0;
	let heardAt = 0;
	let busy = false;
	let again = false;
	let $bar = null;
	let $text = null;

	function show(count) {
		if (!(count > 0)) {
			if ($bar) $bar.hidden = true;
			return;
		}
		if (!$bar) {
			$bar = makeElement('div', { class: 'brikpanel-orders-newbar', role: 'status', 'aria-live': 'polite', hidden: 'hidden' });
			$bar.append(makeElement('span', { class: 'brikpanel-orders-newbar__dot', 'aria-hidden': 'true' }));
			// dir="auto": an English text in a right-to-left admin keeps its own
			// order ("12 new orders", not "new orders 12").
			$text = makeElement('span', { class: 'brikpanel-orders-newbar__text', dir: 'auto' });
			const $show = makeElement('button', {
				type: 'button',
				class: 'brikpanel-btn brikpanel-btn--secondary brikpanel-orders-newbar__show',
			}, { textContent: i18n.show_new_orders || '' });
			$show.addEventListener('click', () => {
				$show.disabled = true;
				// The same tab again, without the one-time notices of a bulk action.
				const here = new URL(window.location.href);
				const next = new URL(here.origin + here.pathname);
				['page', 'status', 'post_type', 'post_status'].forEach(key => {
					const value = here.searchParams.get(key);
					if (value) next.searchParams.set(key, value);
				});
				window.location.assign(next.toString());
			});
			$bar.append($text, $show);
			$form.insertAdjacentElement('beforebegin', $bar);
		}
		$text.textContent = window.brikpanelFormat && typeof window.brikpanelFormat.count === 'function'
			? window.brikpanelFormat.count(i18n.new_orders, count)
			: String(count);
		$bar.hidden = false;
	}

	// polled: the list's own poll (below), which sends the version it knows (the server
	// then skips the count while nothing changed) and passes a newer one on.
	function ask(polled = false) {
		if (busy) {
			again = true;
			return;
		}
		busy = true;
		const body = new FormData();
		body.append('action', 'brikpanel_orders_new_count');
		body.append('_ajax_nonce', cfg.nonce);
		body.append('known_ver', polled ? String(knownVer) : '0');
		if (counts) {
			body.append('after_id', String(afterId));
			body.append('status', tab);
		}
		fetch(cfg.ajax_url, { method: 'POST', body, credentials: 'same-origin' })
			.then(r => r.json())
			.then(res => {
				if (!res || !res.success || !res.data) return;
				const ver = parseInt(res.data.ver, 10) || 0;
				const moved = ver > knownVer;
				knownVer = Math.max(knownVer, ver);
				if (typeof res.data.count !== 'undefined') show(parseInt(res.data.count, 10) || 0);
				if (polled && moved) {
					try {
						document.dispatchEvent(new CustomEvent('brikpanel:data-version', { detail: { ver, from: 'orders-list' } }));
					} catch (e) { /* old WebView: the summary keeps its figures */ }
				}
			})
			.catch(() => {})
			.finally(() => {
				busy = false;
				if (again) {
					again = false;
					ask();
				}
			});
	}

	document.addEventListener('brikpanel:data-version', (e) => {
		const detail = e && e.detail ? e.detail : {};
		if (detail.from === 'orders-list') return;
		heardAt = Date.now();
		const ver = parseInt(detail.ver, 10) || 0;
		if (counts && ver > knownVer && !document.hidden) ask();
	});
	document.addEventListener('brikpanel:new-orders', () => {
		if (counts && !document.hidden) ask();
	});
	// The list asks on its own only while no news comes from the top bar (the
	// bar is off). Both follow the "Polling interval" setting: the bar sends
	// its news at that pace, so a list that heard from it within one interval
	// (and a little slack) stays quiet. At least once a minute.
	const gap = Math.max(60, Math.min(300, parseInt(cfg.refresh, 10) || 60)) * 1000;
	setInterval(() => {
		if (document.hidden || Date.now() - heardAt < gap + 10000) return;
		ask(true);
	}, gap);
}

/**
 * Makes adjustments to the orders table to make it scroll horizontally
 */
function brikpanelTableScroll() {
	if (!document.querySelector('.wp-list-table')) return;
	const $tableContainer = makeElement('div', { class: 'wp-list-table-container', ['scroll-x']: '0' }, {}, [{
		event: 'scroll',
		handler: (event) => {
			event.currentTarget.setAttribute('scroll-x', `${event.currentTarget.scrollLeft}`);
			syncEnd();
		}
	}]);
	document.querySelector('.wp-list-table').insertAdjacentElement('beforebegin', $tableContainer);
	$tableContainer.append(document.querySelector('.wp-list-table'));

	// Which of the row's buttons show (Print starts hidden, Screen Options hides
	// any): pinned to the end, they close up on each other (THE ROW'S BUTTONS in
	// brikpanel-orders.css).
	const syncButtons = () => {
		[['wa', 'brikpanel_whatsapp'], ['print', 'brikpanel_print'], ['eye', 'brikpanel_quick_view']].forEach(([name, key]) => {
			const $th = $tableContainer.querySelector(`thead .column-${key}`);
			$tableContainer.classList.toggle(`bp-no-${name}`, !$th || $th.classList.contains('hidden'));
		});
	};
	syncButtons();
	document.addEventListener('change', event => {
		if (event.target.matches?.('.hide-column-tog')) setTimeout(syncButtons); // after WordPress's own handler
	});

	// While more of the row waits past the end, the buttons pinned there draw an
	// edge over what slides under them.
	const syncEnd = () => {
		$tableContainer.classList.toggle('bp-more-end', $tableContainer.scrollWidth - $tableContainer.clientWidth - Math.abs($tableContainer.scrollLeft) > 1);
	};
	brikpanelOrdersAfterMoves(() => {
		syncEnd();
		if ('ResizeObserver' in window) {
			const observer = new ResizeObserver(syncEnd);
			observer.observe($tableContainer);
			observer.observe($tableContainer.querySelector('.wp-list-table')); // a column shown or hidden
		}
	});
}

// header-end-ok: WooCommerce prints `hr.wp-header-end` after the orders list title
// (ListTable.php, legacy edit.php). This only wraps the title and its buttons in a
// row and leaves that hr where it is, so notices still land under the row.
function brikpanelPageHeader() {
	const $heading = document.querySelector('.wp-heading-inline');
	if (!$heading) return;
	const $header = makeElement('div', { class: 'brikpanel-page-top' });
	$heading.insertAdjacentElement('beforebegin', $header);
	$header.insertAdjacentElement('afterbegin', $heading);
	const $pageActions = makeElement('div', { class: 'brikpanel-page-actions' });

	/* Add order (the first title button, WooCommerce's own) ends the row. The
	   secondary ones, Export (front-end/orders/brikpanel-order-export.js) and
	   the buttons other plugins add to the title, sit in a "More actions" menu
	   before it: open in the row while it has room, folded into "..." when it
	   has not (front-end/shared/brikpanel-overflow.js). Two tracking plugins
	   used to push the row off a phone's screen. */
	const $titleActions = Array.from(document.querySelectorAll('.page-title-action'));
	const $primary = $titleActions.shift() || null;
	const more = brikpanelOrdersMoreMenu();
	if (more) {
		const $export = window.brikpanelOrderExport && typeof window.brikpanelOrderExport.button === 'function'
			? window.brikpanelOrderExport.button()
			: null;
		if ($export) more.menu.append($export);
		$titleActions.forEach($pageAction => more.menu.append($pageAction));
		$pageActions.append(more.wrap);
	} else {
		$titleActions.forEach($pageAction => $pageActions.append($pageAction));
	}
	if ($primary) $pageActions.append($primary);

	/* WordPress's Screen Options toggle joins the page actions, so the title row
	   holds everything instead of the toggle floating on a row of its own. The
	   node moves with its id and WordPress's own handlers, so it keeps working;
	   its panel moves under the title row so it opens below the button. The
	   legacy screen's WooCommerce clip on the toggle is undone in the CSS. */
	const $screenMetaLinks = document.getElementById('screen-meta-links');
	if ($screenMetaLinks && $screenMetaLinks.querySelector('.show-settings')) {
		$pageActions.insertAdjacentElement('afterbegin', $screenMetaLinks);
		const $screenMeta = document.getElementById('screen-meta');
		if ($screenMeta) {
			$header.insertAdjacentElement('afterend', $screenMeta);
		}
	}

	$header.insertAdjacentElement('beforeend', $pageActions);

	if (more) {
		brikpanelOrdersAdoptTitleActions($pageActions, more, $primary);
	}

	/* The row gives way in a fixed order, measured on its real width (CLAUDE.md,
	   "Başlık satırı kuralı"): one line while it fits; then the secondary
	   buttons fold into "..."; then the buttons take their own row under the
	   title. Measured on the row itself ('live'): Screen Options is styled
	   through WordPress ids that a measuring copy would not keep, and the page
	   is still hidden (#wpbody-content without .show) on the first fit. */
	if (window.brikpanelFitRow) {
		brikpanelOrdersAfterMoves(() => window.brikpanelFitRow($header, {
			measure: 'live',
			title: '.wp-heading-inline',
			lines: [''],
			levels: ['', 'is-fold', { cls: 'is-fold is-two-rows', lines: ['.brikpanel-page-actions'] }],
		}));
	}
}

/**
 * The "More actions" menu of the title row, built from the shared markup; the
 * trigger comes from PHP (brikpanel_overflow_trigger()). Null when the page has
 * no trigger markup (BrikPanel's script config missing).
 *
 * @returns {{wrap: HTMLElement, menu: HTMLElement}|null}
 */
function brikpanelOrdersMoreMenu() {
	const trigger = window.brikpanelOrdersOverview && window.brikpanelOrdersOverview.more_trigger;
	if (typeof trigger !== 'string' || trigger.indexOf('brikpanel-overflow__trigger') === -1) return null;
	const wrap = makeElement('div', { class: 'brikpanel-overflow bp-orders-more' });
	wrap.insertAdjacentHTML('afterbegin', trigger);
	const menu = makeElement('div', { class: 'brikpanel-overflow__menu', id: 'bp-orders-more-menu' });
	wrap.append(menu);
	return { wrap, menu };
}

/**
 * Keep the menu in step with the buttons in it: hidden while empty, and a
 * title button another plugin adds later (the Orders Tracking plugin puts two
 * after the first title button on jQuery ready, after this script ran) joins
 * the menu instead of standing after Add order.
 *
 * @param {HTMLElement} $pageActions The row's button group.
 * @param {{wrap: HTMLElement, menu: HTMLElement}} more The menu.
 * @param {HTMLElement|null} $primary Add order.
 */
function brikpanelOrdersAdoptTitleActions($pageActions, more, $primary) {
	const sync = () => {
		Array.from($pageActions.children).forEach($child => {
			if ($child !== $primary && $child.classList.contains('page-title-action')) {
				more.menu.append($child);
			}
		});
		// Something else may have been put after Add order: it stays the last.
		if ($primary && $primary.parentElement === $pageActions && $pageActions.lastElementChild !== $primary) {
			$pageActions.append($primary);
		}
		more.wrap.hidden = more.menu.children.length === 0;
	};
	sync();
	if (typeof window.MutationObserver === 'function') {
		new window.MutationObserver(sync).observe($pageActions, { childList: true });
	}
}

/**
 * WooCommerce's modals (the order preview) lock scrolling with
 * `body { overflow: hidden }`. BrikPanel's top bar gives <body> a fixed height,
 * so that clipped the page and threw it back to the top; closing the modal
 * then left <body> as the scrolling box. The lock is moved to <html> and the
 * scroll position is restored.
 */
function brikpanelModalScrollLock() {
	if (!window.jQuery) return;

	let lastX = 0;
	let lastY = 0;
	let lastBodyTop = 0;
	let locked = false;

	// The page can already be scrolled: a reload puts it back where it was.
	brikpanelOrdersAfterMoves(() => {
		lastX = window.scrollX;
		lastY = window.scrollY;
		lastBodyTop = document.body.scrollTop;
	});

	window.addEventListener('scroll', () => {
		if (locked) return;
		lastX = window.scrollX;
		lastY = window.scrollY;
	}, { passive: true });
	document.body.addEventListener('scroll', () => {
		if (!locked) lastBodyTop = document.body.scrollTop;
	}, { passive: true });

	const restore = () => {
		window.scrollTo(lastX, lastY);
		document.body.scrollTop = lastBodyTop;
	};

	window.jQuery(document.body)
		.on('wc_backbone_modal_loaded', () => {
			locked = true;
			document.body.style.overflow = '';
			document.documentElement.classList.add('brikpanel-modal-lock');
			restore();
		})
		.on('wc_backbone_modal_removed', () => {
			document.body.style.overflow = '';
			document.documentElement.classList.remove('brikpanel-modal-lock');
			restore();
			locked = false;
		});
}

/**
 * Makes the table top header with 'All', 'Processing', 'Drafts' filters
 */
function brikpanelTableHeader() {
	// Make table top header
	const $header1 = makeElement('div', { class: 'brikpanel-orders-table-header-1' });
	(document.querySelector('#posts-filter') ?? document.querySelector('#wc-orders-filter')).insertAdjacentElement('afterbegin', $header1);

	// Move 'All', 'Processing', 'Drafts' header inside the form
	const $subsubsub = document.querySelector('.subsubsub');
	$header1.append($subsubsub);

	// Remove pipe characters between 'All', 'Processing', 'Drafts'
	$subsubsub.querySelectorAll('li:not(:last-child)').forEach($li => {
		$li.innerHTML = $li.innerHTML.slice(0, -1);
	});

	// Highlight 'All' tab if no other is selected
	if (!document.querySelector('.subsubsub .current')) {
		document.querySelector('.subsubsub .all a')?.classList.add('current');
	}

	// One scrolling row (front-end/shared/brikpanel-scroll-strip.js): the tabs
	// fade only at an edge that has more behind it, and stop short of the search
	// button on the row's end (58px). A fixed end fade used to cover the last
	// tabs even with nothing left to scroll, and the first tab was cut hard once
	// the row was scrolled (field test C11). The current tab is kept in view.
	if (window.brikpanelScrollStrip) {
		brikpanelOrdersAfterMoves(() => window.brikpanelScrollStrip($subsubsub, { endClear: 58, fade: 32 }));
	}

	// The search opens by itself when a search or filter is active on load;
	// that must not play the opening animation.
	$header1.classList.add('bp-anim-off');
	window.setTimeout(() => $header1.classList.remove('bp-anim-off'), 700);
}

/**
 * Enhances the search UI and moves it to the table top header
 */
function brikpanelOrderSearch() {
	// If filters are selected such that there are no filtered results, the
	// original WooCommerce search disappears, so here we create an empty div
	// as a backup.
	const $search = document.querySelector('.search-box') || document.createElement('div');

	const $searchContainer = makeElement('div', { class: 'brikpanel-search' }, {}, [{
		event: 'click', handler: (event) => {
			if (!event.currentTarget.classList.contains('expanded')) {
				event.currentTarget.classList.add('expanded');
				(document.querySelector('#post-search-input') ?? document.querySelector('#orders-search-input-search-input')).focus();
				// Hide Empty Trash button
				const $emptyTrash = document.querySelector('.brikpanel-empty-trash');
				if ($emptyTrash) {
					$emptyTrash.style.display = 'none';
				}
			}
		}
	}]);

	if (typeof openSearchAndFilterByDefault !== 'undefined' && openSearchAndFilterByDefault) {
		$searchContainer.classList.add('expanded');
	}

	// Wrap the original search bar in the button we just made.
	$searchContainer.append($search);

	// Move the search bar inside the top header
	document.querySelector('.brikpanel-orders-table-header-1').insertAdjacentElement('beforeend', $searchContainer);

	if (document.querySelector('#order-search-filter')) {
		// Search bar placeholder initial text if there's search a search filter dropdown for HPOS setting
		const setSearchFilter = (val) => {
			let searchMessage = '';
			if (val === 'all') {
				searchMessage = _ordersI18n.search || 'Search';
			} else {
				const prettySearchFilter = document.querySelector(`#order-search-filter option[value="${val}"]`).innerHTML;
				searchMessage = (_ordersI18n.searching_by || 'Searching by') + ' ' + prettySearchFilter;
			}
			document.querySelector('#orders-search-input-search-input').setAttribute('placeholder', searchMessage);
		};
		setSearchFilter(document.querySelector('#order-search-filter').value);
		document.querySelector('#order-search-filter').addEventListener('change', (event) => {
			setSearchFilter(event.target.value);
		});
	} else {
		// Search bar placeholder if there's no search filter dropdown
		(document.querySelector('#post-search-input') ?? document.querySelector('#orders-search-input-search-input'))?.setAttribute('placeholder', _ordersI18n.search || 'Search');
	}

	// Remove search submit button
	document.querySelector('#search-submit')?.remove();

	// If the search box is rendered, add search-related elements
	if (document.querySelector('.search-box')) {
		// Make divs for the search and filter icons
		const $searchIcon = makeElement('div', { class: 'search-icon' });
		const $filterIcon = makeElement('div', { class: 'filter-icon' });
		const $searchAndFilterIcons = makeElement('div', { class: 'icons' });
		$searchAndFilterIcons.append($searchIcon);
		$searchAndFilterIcons.append($filterIcon);
		$searchContainer.insertAdjacentElement('afterbegin', $searchAndFilterIcons);

		// Add tooltip to search button (as wide as its text, in the CSS)
		$searchContainer.append(makeElement('div', { class: 'brikpanel-tooltip top' }, { innerHTML: _ordersI18n.search_and_filter || 'Search and filter (F)' }));

		// Cancel search button
		const $cancel = makeElement('div', { class: 'brikpanel-search-cancel' }, { innerHTML: _ordersI18n.cancel || 'Cancel' }, [{
			event: 'click',
			handler: (event) => {
				event.stopPropagation();

				const searchInput = document.querySelector('#orders-search-input-search-input') ?? document.querySelector('#post-search-input');
				if (searchInput) {
					if (searchInput.value === '') {
						event.currentTarget.closest('.brikpanel-search').classList.remove('expanded');
					} else {
						brikpanelClearSearch();
					}

					const $emptyTrash = document.querySelector('.brikpanel-empty-trash');
					if ($emptyTrash) {
						// Show Empty Trash button
						$emptyTrash.style.display = 'inline';
					}
				} else {
					event.currentTarget.closest('.brikpanel-search').classList.remove('expanded');
				}
			}
		}]);
		document.querySelector('.search-box').insertAdjacentElement('beforeend', $cancel);
	}

	// If a search query is active when the page is reloaded, which happens
	// when first entering a search, expand the search area. The form's Filter
	// button sends its label, which is translated ("Filtrele", "Süz"), so
	// matching the English word kept the search closed in every other
	// language: the query and the result count were out of sight.
	const params = new URLSearchParams(window.location.search);
	if (params.has('filter_action') || (params.get('s') || '').trim() !== '') {
		document.querySelector('.brikpanel-search').classList.add('expanded');
	}

	// Escape closes an empty search, like Cancel.
	document.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape' || document.querySelector('.select2-container--open, .wc-backbone-modal')) return;
		const $container = document.querySelector('.brikpanel-search.expanded');
		const input = document.querySelector('#orders-search-input-search-input') ?? document.querySelector('#post-search-input');
		if (!$container || (input && input.value !== '')) return;
		const params = new URLSearchParams(window.location.search);
		if (params.get('filter_action') || document.querySelector('.brikpanel-filters .brikpanel-filter-remove')) return;
		$container.classList.remove('expanded');
		input?.blur();
	});

	// Add event listener for expanding search on 'F' key press
	document.addEventListener('keydown', (event) => {
		if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName) || event.key.toLowerCase() !== 'f' || document.querySelector('.select2-container--open')) {
			return;
		}
		event.preventDefault();
		document.querySelector('.brikpanel-search').classList.add('expanded');
		(document.querySelector('#post-search-input') ?? document.querySelector('#orders-search-input-search-input')).focus();
	});
}

function brikpanelClearSearch() {
	const input = document.querySelector('#orders-search-input-search-input') ?? document.querySelector('#post-search-input');
	const submit = document.querySelector('#order-query-submit') ?? document.querySelector('#post-query-submit');
	input.value = '';
	submit.click();
}

function brikpanelAdjustCustomDropdownPosition(key) {
	const $filterButton = document.querySelector(`.brikpanel-${key}-filter`);
	const $dropdown = document.querySelector(`.brikpanel-${key}-dropdown`);
	if (!$filterButton || !$dropdown) {
		return;
	}
	// The dropdown is absolutely positioned inside the filter form (its
	// offset parent). Anchor it directly under its own chip using live
	// layout offsets so it stays correct whether the filter row sits on a
	// single line (desktop) or wraps onto several lines (mobile/tablet).
	const $form = $filterButton.closest('#posts-filter, #wc-orders-filter');
	if (!$form) {
		return;
	}
	const top = $filterButton.offsetTop + $filterButton.offsetHeight + 4;
	let left = $filterButton.offsetLeft;
	// Keep the panel fully inside the form on narrow viewports.
	const maxLeft = $form.clientWidth - $dropdown.offsetWidth - 8;
	if (left > maxLeft) {
		left = Math.max(4, maxLeft);
	}
	$dropdown.style.transform = 'none';
	$dropdown.style.left = `${left}px`;
	$dropdown.style.top = `${top}px`;
}

function brikpanelFilterCustomDropdown(key, prettyText, selectSelector, selectedOptionSelector) {
	// A store with no orders yet shows WooCommerce's blank slate: no list
	// table and no filter form to attach to.
	if (!document.querySelector('.wp-list-table')) return;
	// Filter button
	const $filterButton = makeElement('div', { class: `brikpanel-${key}-filter` }, { innerHTML: (_ordersI18n.filter_by || 'Filter by') + ' ' + prettyText }, [{
		event: 'click',
		handler: () => {
			const $dropdown = document.querySelector(`.brikpanel-${key}-dropdown`);
			$dropdown.classList.toggle('expanded');
			if ($dropdown.classList.contains('expanded')) {
				// Re-anchor under the chip every time it opens — the row may
				// have re-wrapped since init (resize, orientation change).
				brikpanelAdjustCustomDropdownPosition(key);
				const closeDropdownListener = (event) => {
					if (!event.target.closest(`.brikpanel-${key}-dropdown`) && !event.target.closest(`.brikpanel-${key}-filter`)) {
						document.querySelector(`.brikpanel-${key}-dropdown`).classList.remove('expanded');
						window.removeEventListener('click', closeDropdownListener);
					}
				};
				window.addEventListener('click', closeDropdownListener);
			}
		}
	}]);
	waitForElement('.brikpanel-filters').then(() => {
		document.querySelector('.brikpanel-filters').prepend($filterButton);
	});

	// Filter dropdown
	const $dropdown = makeElement('div', { class: `brikpanel-filter-dropdown brikpanel-${key}-dropdown` });
	document.querySelectorAll(`${selectSelector} option:not([value=""])`).forEach($option => {
		const $dropdownLabel = makeElement('label', { for: `brikpanel-${key}-` + $option.value }, { innerHTML: $option.innerHTML });
		const $dropdownItem = makeElement('input', {
			nodeType: 'INPUT',
			type: 'radio',
			value: $option.value,
			id: `brikpanel-${key}-${$option.value}`
		}, {}, [{
			event: 'input',
			handler: () => {
				document.querySelector(`${selectSelector}`).value = $option.value;
				(document.querySelector('#order-query-submit') ?? document.querySelector('#post-query-submit')).click();
			}
		}]);
		$dropdownLabel.append($dropdownItem);
		$dropdown.append($dropdownLabel);
	});
	const $form = (document.querySelector('#posts-filter') ?? document.querySelector('#wc-orders-filter'));
	$form.append($dropdown);

	// Filter initial state
	const $selectedOption = document.querySelector(`${selectSelector} ${selectedOptionSelector}`);
	if ($selectedOption) {
		$filterButton.innerHTML = `${$selectedOption.innerHTML}<span class="brikpanel-filter-remove"></span>`;
		$filterButton.querySelector('.brikpanel-filter-remove').addEventListener('click', (event) => {
			event.stopPropagation();
			document.querySelector(`${selectSelector}`).value = '0';
			(document.querySelector('#order-query-submit') ?? document.querySelector('#post-query-submit')).click();
		});
		if (!document.querySelector('.no-items')) {
			waitForElement('.brikpanel-search').then(() => {
				document.querySelector('.brikpanel-search').classList.add('expanded');
			});
		}
		document.querySelector(`#brikpanel-${key}-${$selectedOption.value}`).checked = true;
	}
}

function brikpanelSelect2FilterRemovers() {
	// Add a custom clear X to the Select2 filters.
	waitForElement('.select2-selection__clear').then(addCustomFilterRemovers);

	function addCustomFilterRemovers() {
		const originalRemovers = document.querySelectorAll('.brikpanel-filters .select2-selection__clear');
		if (originalRemovers.length > 0) {
			document.querySelector('.brikpanel-search')?.classList.add('expanded');
			originalRemovers.forEach(original => {
				const customRemover = createCustomRemover();
				original.insertAdjacentElement('afterend', customRemover);
				original.remove();
			});
		}
	}

	function createCustomRemover() {
		return makeElement('span', { class: 'brikpanel-filter-remove' }, {}, [{
			event: 'click',
			handler: event => handleCustomRemoverClick(event)
		}]);
	}

	function handleCustomRemoverClick(event) {
		const dropdown = document.querySelector('.select2-dropdown');
		// Product filter gets added with WooCommerce Subscriptions.
		const searchInput =
			event.target.parentElement.id.includes('product')
				? document.querySelector('.wc-product-search')
				: document.querySelector('.wc-customer-search');
		const submitButton = document.querySelector('#order-query-submit') ?? document.querySelector('#post-query-submit');

		// If there is a way to do this without having the dropdown flash for a
		// second before this gets applied…
		dropdown.style.display = 'none';
		searchInput.value = '';
		submitButton.click();
	}
}

function brikpanelFilterSelect2SubmitEvent(selectSelector) {
	const $selectElement = document.querySelector(selectSelector);
	if ($selectElement) {
		const customerFilterObserver = new MutationObserver(() => {
			(document.querySelector('#order-query-submit') ?? document.querySelector('#post-query-submit')).click();
		});
		customerFilterObserver.observe($selectElement, {
			attributeFilter: ['selected'],
			childList: true
		});
	}
}

function brikpanelClearFilters(selectSelectors) {
	const $clearFilters = makeElement('button', { class: 'brikpanel-clear-filter' }, { innerHTML: _ordersI18n.clear_filters || 'Clear filters' }, [{
		event: 'click',
		handler: () => {
			selectSelectors.forEach(selector => {
				const $select = document.querySelector(selector);
				if ($select) {
					$select.value = '';
				}
			});

			(document.querySelector('#order-query-submit') ?? document.querySelector('#post-query-submit')).click();
		}
	}]);
	waitForElement('.brikpanel-filters').then(() => {
		document.querySelector('.brikpanel-filters').append($clearFilters);
	});
}

/**
 * Creates a Shopify-style filters tool and places it in the table top header (collapsed under 'Search and 'Filter' button)
 */
function brikpanelFilters() {
	// Move filters to below the search
	const $filters = document.querySelector('.tablenav.top .actions:not(.bulkactions)');
	$filters.classList.remove('alignleft');
	$filters.classList.add('brikpanel-filters');
	// The row opens and closes by animating a grid track, which (unlike
	// max-height) follows the real height of the chips at any width.
	const $collapse = makeElement('div', { class: 'brikpanel-filters-collapse' });
	$collapse.append($filters);
	document.querySelector('.brikpanel-orders-table-header-1').insertAdjacentElement('afterend', $collapse);

	// Hide filter form elements
	for (const $filter of $filters.children) {
		if (!$filter.classList.contains('select2')) {
			$filter.style.display = 'none';
		}
	}

	brikpanelSelect2FilterRemovers();
}

/**
 * The Orders explorer (the Segments screen's order list) has no sidebar row:
 * brikpanel-segments.php prints its link after WooCommerce's Filter button.
 * Here it sits in the tab row, beside the search button, while the tabs keep
 * room for their first two; otherwise it goes to the end of the filter row the
 * search button opens. Decided from widths, never from the screen size: the
 * language, the store's statuses and their counts change them.
 */
function brikpanelOrdersExplorerLink() {
	const $link = document.querySelector('.bp-orders-explorer');
	const $header1 = document.querySelector('.brikpanel-orders-table-header-1');
	const $subsubsub = $header1?.querySelector('.subsubsub');
	if (!$link || !$subsubsub) return;

	// The list's own look replaces WordPress's button; brikpanelFilters() hid
	// everything of the filter box that is not a dropdown.
	$link.classList.remove('button');
	$link.style.display = '';
	const $wrap = $link.closest('.bp-orders-explorer-wrap');
	// Until place() has measured, it waits in the filter row: the tabs are laid
	// out, and scrolled to the current one, with the whole row to themselves.
	const $filterRow = document.querySelector('.brikpanel-filters');
	if ($filterRow) {
		$filterRow.append($link);
	} else {
		$header1.insertBefore($link, $subsubsub.nextSibling);
	}
	$wrap?.remove();

	// The search button is hidden when WooCommerce printed no search box.
	const hasSearch = !!document.querySelector('.brikpanel-search .search-box');
	$header1.classList.toggle('bp-orders-explorer-nosearch', !hasSearch);
	// The strip brikpanelTableHeader() makes; it exists once the measuring starts.
	let strip = null;

	// The row's 8px gap, and the 54px search button with the gap before it
	// (brikpanel-orders.css). Fixed numbers, not read from the page: an open
	// search drops the row's gap, and the link has no end margin in the
	// filter row, so reading them would give another answer in each place.
	const gap = 8;
	const band = hasSearch ? 62 : 0;
	let inRow = null;
	const place = () => {
		const style = window.getComputedStyle($header1);
		const inner = $header1.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		const tabs = Array.from($subsubsub.children).slice(0, 2);
		const tabsWidth = tabs.reduce((w, $li) => w + $li.getBoundingClientRect().width, 0)
			+ (tabs.length > 1 ? parseFloat(window.getComputedStyle($subsubsub).columnGap) || 0 : 0);
		const fits = inner - band - gap - $link.getBoundingClientRect().width >= tabsWidth;
		if (fits === inRow) return;
		inRow = fits;
		if (fits) {
			$header1.insertBefore($link, $subsubsub.nextSibling);
		} else {
			document.querySelector('.brikpanel-filters')?.append($link);
		}
		$header1.classList.toggle('bp-orders-explorer-in-row', fits);
		if (strip) {
			// The tabs end before the link; without it they run under the search button.
			strip.endClear = fits ? 0 : 58;
			strip.lastActive = null;
			strip.schedule(true);
		}
	};

	// "Clear filters" joins the filter row a frame later: the link stays last.
	waitForElement('.brikpanel-filters .brikpanel-clear-filter').then(() => {
		if (inRow === false) document.querySelector('.brikpanel-filters')?.append($link);
	});

	let frame = 0;
	const schedule = () => {
		if (frame) return;
		frame = window.requestAnimationFrame(() => {
			frame = 0;
			place();
		});
	};
	brikpanelOrdersAfterMoves(() => {
		strip = window.brikpanelScrollStrip ? window.brikpanelScrollStrip($subsubsub) : null;
		place();
		if (typeof window.ResizeObserver === 'function') {
			new window.ResizeObserver(schedule).observe($header1);
		} else {
			window.addEventListener('resize', schedule);
		}
		document.fonts?.ready?.then(schedule);
	});
}

/**
 * Get the bulk actions from the native WooCommerce dropdown for use in ours.
 * By grabbing them from here, we ensure compatibility with any plugin that adds
 * bulk actions as well as users of WooCommerce in all languages.
 * @returns {Array<Object>}
 */
function getBulkActions() {
	const options = document.querySelectorAll('#bulk-action-selector-top option');
	if (!options) {
		return;
	}
	const keysToSkip = new Set([
		'-1',
	]);
	const actions = [];
	for (const option of options) {
		if (keysToSkip.has(option.value)) {
			continue;
		}
		actions.push(
			{ value: option.value, innerHTML: option.innerHTML }
		);
	}
	return actions;
}

/* Buttons other plugins put on the orders page for the ticked orders. They join
   the bulk action bar, before "Bulk actions", instead of standing where the
   plugin put them: AgenWebsite Shipping's "Pengiriman Massal" floats right
   before hr.wp-header-end, which BrikPanel's title row leaves under the
   overview card, so it squeezed the orders card and pushed columns out of the
   row (wp.org, sizulku, 20 Oct 2026). */
const BP_BULK_BAR_BUTTONS = '.aw-bulk-ship-trigger'; // i18n-ignore: CSS selector, not user-facing text

/**
 * Creates Shopify-style bulk actions that shows only when items are selected
 * @param {Array<Object>} actions - The array of actions from getBulkActions().
 */
function brikpanelBulkActions(actions) {
	// Move bulk actions to after .wrap
	const $bulkActions = document.querySelector('.tablenav.bottom .bulkactions');
	if (!$bulkActions) return;
	document.querySelector('.wrap').insertAdjacentElement('afterend', $bulkActions);

	// Give bulk actions the brikpanel classname and reorder stuff within
	$bulkActions.classList.add('brikpanel-bulk-actions');
	// No page links under the list: the bar sits lower.
	$bulkActions.classList.toggle('bp-one-page', !!document.querySelector('.wrap .one-page'));
	$bulkActions.querySelector('#bulk-action-selector-bottom').style.display = "none";
	$bulkActions.querySelector('#doaction2').style.display = "none";

	/* Merging needs at least two orders, so its button stays disabled until two
	   rows are ticked. Nothing else here cares how many are selected. */
	let $mergeButton = null;

	// How many orders the actions below will apply to.
	const $selectedCount = makeElement('span', { class: 'brikpanel-bulk-count', 'aria-live': 'polite' });
	/* When the actions do not fit on one row (many statuses, narrow screens)
	   they fold into a "Bulk actions" menu that opens above the bar. */
	const $menuToggle = makeElement('button', {
		type: 'button',
		class: 'brikpanel-bulk-more',
		'aria-expanded': 'false',
		'aria-controls': 'brikpanel-bulk-menu',
	}, { textContent: _ordersI18n.bulk_actions || '' });
	const $menu = makeElement('div', { class: 'brikpanel-bulk-menu', id: 'brikpanel-bulk-menu' });
	$bulkActions.append($selectedCount, $menuToggle, $menu);

	actions.forEach(({ value, innerHTML }) => {
		const $bulkAction = makeElement('button', { value: value }, { innerHTML: innerHTML }, [{
			event: 'click', handler: (event) => {
				document.querySelector('#bulk-action-selector-bottom').value = event.currentTarget.value;
				document.querySelector('#bulk-action-selector-top').value = event.currentTarget.value;
				document.querySelector('#doaction2').click();
			}
		}]);
		if (value === 'brikpanel_merge_orders') {
			$mergeButton = $bulkAction;
		}
		if (value === 'trash' || value === 'delete') {
			$bulkAction.classList.add('is-destructive');
		}
		$menu.append($bulkAction);
	});

	/* Counted live off the DOM rather than off the `checked` array below: WP
	   core's shift-click range select flips the boxes with jQuery, which never
	   fires a native change event, so the array would under-report. */
	function brikpanelSelectedRowCount() {
		return document.querySelectorAll(
			'.check-column input[name="post[]"]:checked, .check-column input[name="id[]"]:checked'
		).length;
	}

	function updateMergeState() {
		const count = brikpanelSelectedRowCount();
		$selectedCount.textContent = (_ordersI18n.selected_count || '%d').replace('%d', String(count));
		$selectedCount.hidden = count === 0;
		if (!$mergeButton) return;
		const enough = brikpanelSelectedRowCount() >= 2;
		$mergeButton.disabled = !enough;
		$mergeButton.classList.toggle('is-disabled', !enough);
		$mergeButton.title = enough ? '' : (_ordersI18n.merge_needs_two || '');
	}

	// Move hidden form elements to bulk actions space (so it's inside form)
	const $bulkActionsBg = makeElement('div', { class: 'bulkactions-bg' });
	document.querySelector('#the-list').insertAdjacentElement('afterend', $bulkActionsBg);
	$bulkActions.querySelectorAll('select, input').forEach($el => {
		$bulkActionsBg.append($el);
	});

	// Add event listener to checkboxes
	let checked = [];
	document.querySelectorAll('[name="id[]"], [name="post[]"]').forEach($checkbox => {
		$checkbox.addEventListener('change', (event) => {
			const $checkbox = event.currentTarget;
			if (checked.includes($checkbox.id) && !$checkbox.checked) {
				checked.splice(checked.indexOf($checkbox.id), 1);
			} else if (!checked.includes($checkbox.id) && $checkbox.checked) {
				checked.push($checkbox.id);
			}
			if (checked.length > 0) {
				document.querySelector('.brikpanel-bulk-actions')?.classList.add('show');
				document.querySelector('.bulkactions-bg')?.classList.add('show');
			} else {
				document.querySelector('.brikpanel-bulk-actions')?.classList.remove('show');
				document.querySelector('.bulkactions-bg')?.classList.remove('show');
			}
			updateMergeState();
		});
	});

	/* Catches the selections that never fire `change` — shift-click ranges. */
	document.querySelector('#the-list')?.addEventListener('click', () => {
		window.requestAnimationFrame(updateMergeState);
	});
	document.querySelector('#cb-select-all-1').addEventListener('change', (event) => {
		const $checkbox = event.currentTarget;
		if ($checkbox.checked) {
			document.querySelectorAll('.check-column input[name="post[]"], .check-column input[name="id[]"]').forEach($cb => {
				$cb.checked = true;
			});
			checked = Array.from(document.querySelectorAll('.check-column input[name="post[]"], .check-column input[name="id[]"]')).map(($cb) => {
				return $cb.id;
			});
			document.querySelector('.brikpanel-bulk-actions')?.classList.add('show');
			document.querySelector('.bulkactions-bg')?.classList.add('show');
			updateMergeState();
		} else {
			document.querySelectorAll('.check-column input[name="post[]"], .check-column input[name="id[]"]').forEach($cb => {
				$cb.checked = false;
			});
			checked = [];
			document.querySelector('.brikpanel-bulk-actions')?.classList.remove('show');
			document.querySelector('.bulkactions-bg')?.classList.remove('show');
		}
		updateMergeState();
	});

	updateMergeState();

	const closeMenu = () => {
		$bulkActions.classList.remove('menu-open');
		$menuToggle.setAttribute('aria-expanded', 'false');
	};
	$menuToggle.addEventListener('click', (event) => {
		event.stopPropagation();
		const open = !$bulkActions.classList.contains('menu-open');
		$bulkActions.classList.toggle('menu-open', open);
		$menuToggle.setAttribute('aria-expanded', String(open));
	});
	$menu.addEventListener('click', () => closeMenu());
	document.addEventListener('click', (event) => {
		if (!$bulkActions.contains(event.target)) closeMenu();
	});
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && $bulkActions.classList.contains('menu-open')) {
			closeMenu();
			$menuToggle.focus();
		}
	});

	/* Other plugins' buttons for the ticked orders (BP_BULK_BAR_BUTTONS) sit in
	   the bar before "Bulk actions" while it has room for them, else at the top
	   of the menu. A node moved in the DOM loses focus, so one already in the
	   right place stays put. */
	const $pinned = [];
	const placePinned = (inMenu) => {
		const $parent = inMenu ? $menu : $bulkActions;
		const $anchor = inMenu
			? ([...$menu.children].find($child => !$pinned.includes($child)) || null)
			: $menuToggle;
		$pinned.forEach($button => {
			if ($button.parentElement !== $parent) $parent.insertBefore($button, $anchor);
		});
	};

	const syncCompact = () => {
		const $card = document.querySelector('#wc-orders-filter') ?? document.querySelector('#posts-filter');
		const available = window.matchMedia('(max-width: 520px)').matches
			? window.innerWidth - 24
			: Math.max(240, ($card ? $card.clientWidth : window.innerWidth) - 24);
		$bulkActions.style.maxWidth = `${available}px`;
		placePinned(false);
		$bulkActions.classList.remove('is-compact');
		const width = $el => $el.getBoundingClientRect().width;
		const pinnedWidth = $pinned.reduce((sum, $button) => sum + width($button) + 6, 0);
		const natural = width($selectedCount) + pinnedWidth + $menu.scrollWidth + 48;
		const compact = natural > available;
		$bulkActions.classList.toggle('is-compact', compact);
		// Folded, the bar still holds the count, these buttons and "Bulk
		// actions"; where even that does not fit (a phone) they lead the menu.
		if (compact && $pinned.length && width($selectedCount) + pinnedWidth + width($menuToggle) + 48 > available) {
			placePinned(true);
		}
		if (!compact) closeMenu();
	};
	brikpanelOrdersAfterMoves(() => {
		syncCompact();
		// Again when a font that is still loading arrives. With none on its way
		// `ready` has resolved already and only measured the same bar twice.
		if (document.fonts && document.fonts.status === 'loading') document.fonts.ready.then(syncCompact);
	});
	window.addEventListener('resize', syncCompact);

	// Refit at most once a frame when a pinned button changes size.
	let syncQueued = false;
	const queueSync = () => {
		if (syncQueued) return;
		syncQueued = true;
		window.requestAnimationFrame(() => {
			syncQueued = false;
			syncCompact();
		});
	};

	const adopt = $button => {
		if (!($button instanceof HTMLButtonElement) || $pinned.includes($button)) return;
		// WordPress's own button look would win over the bar's.
		$button.classList.remove('button', 'button-primary');
		$button.classList.add('brikpanel-bulk-primary');
		// Set by the plugin to line the button up with "Add order".
		$button.style.removeProperty('margin-top');
		$pinned.push($button);
		brikpanelOrdersAfterMoves(syncCompact);
		if (typeof window.MutationObserver === 'function') {
			// Its count badge appears with the first tick and its label changes
			// while it checks the orders: the bar is measured again.
			new window.MutationObserver(queueSync).observe($button, {
				subtree: true,
				childList: true,
				characterData: true,
				attributes: true,
				attributeFilter: ['hidden', 'disabled'],
			});
		}
	};

	/* AgenWebsite adds its button on jQuery ready, after this pass ran, as a
	   child of .wrap. Its click handler and count badge are bound by class on
	   document, so the moved node keeps working. */
	document.querySelectorAll(BP_BULK_BAR_BUTTONS).forEach(adopt);
	const $wrap = document.querySelector('#wpbody-content .wrap') ?? document.querySelector('.wrap');
	if ($wrap && typeof window.MutationObserver === 'function') {
		new window.MutationObserver(records => {
			records.forEach(record => record.addedNodes.forEach($node => {
				if ($node.nodeType === Node.ELEMENT_NODE && $node.matches(BP_BULK_BAR_BUTTONS)) adopt($node);
			}));
		}).observe($wrap, { childList: true });
	}
}

/**
 * Hides top pagination and adjusts bottom pagination
 */
function brikpanelPagination() {
	// Hide top pagination
	const $topPagination = document.querySelector('.tablenav.top');
	if ($topPagination) {
		$topPagination.style.display = 'none';
	}

	// Give pagination the brikpanel classname and reorder stuff within.
	// WordPress 7.1 prints no bottom bar for an empty list (a search that
	// found nothing), which used to end this pass with an error.
	const $bottomPagination = document.querySelector('.tablenav.bottom');
	if (!$bottomPagination) {
		return;
	}
	$bottomPagination.classList.add('brikpanel-pagination');

	$bottomPagination.querySelector('.pagination-links')
		?.querySelectorAll('.button span[aria-hidden], .button:not(:has(.screen-reader-text))')
		.forEach(($chevron, index) => {
			$chevron.innerHTML = '';
			$chevron.classList.add('chevron');
			switch (index) {
				case 0:
					$chevron.classList.add('double-left');
					break;
				case 1:
					$chevron.classList.add('left');
					break;
				case 2:
					$chevron.classList.add('right');
					break;
				case 3:
					$chevron.classList.add('double-right');
					break;
				default:
					break;
			}
		});
}

/**
 * Adjusts details for the table cell with order number, order name, and preview button
 */
function brikpanelOrderNumberNamePreview() {
	// A click just beside one of the row's buttons must not open the order
	// ("no-link" is WooCommerce's own mark for that).
	document.querySelectorAll('#the-list > tr > :is(.column-brikpanel_whatsapp, .column-brikpanel_print, .column-brikpanel_quick_view)').forEach($cell => {
		if ($cell.querySelector('a')) $cell.classList.add('no-link');
	});

	// The quick view button has a column of its own at the end of the row
	// (brikpanel_orders_buttons_last()): WooCommerce's eye beside the number
	// would be a second one. With the compact rows off it stays for phones,
	// where that column does not show (.bp-eye-phone).
	const compact = document.body.classList.contains('bp-orders-compact');
	document.querySelectorAll('#the-list > tr > .column-brikpanel_quick_view .order-preview').forEach($own => {
		$own.closest('tr').querySelectorAll('.column-order_number .order-preview').forEach($eye => {
			if (compact) $eye.remove();
			else $eye.classList.add('bp-eye-phone');
		});
	});

	// Remove 'Preview' text from the preview buttons
	document.querySelectorAll('.order_number .order-preview').forEach($preview => {
		$preview.innerHTML = '';
		$preview.closest('.order_number').querySelector('.order-view')?.insertAdjacentElement('afterend', $preview);
	});

	// Lay out the order number cell. Only the order link and the preview button
	// go into the flex row (link on the left, preview on the right). Any other
	// content in the cell — e.g. meta that other plugins add to the order column
	// such as an invoice number or a "Chat on WhatsApp" link — is left in normal
	// flow below the row, so it stacks inside the column instead of being spread
	// out by the row's space-between and mistaken for separate columns.
	document.querySelectorAll('.wp-list-table tbody .column-order_number').forEach($cell => {
		if ($cell.querySelector('.brikpanel-order-number')) return; // already laid out

		const $view = $cell.querySelector('.order-view');
		if (!$view) return;

		const $row = makeElement('div', { class: 'brikpanel-order-number' });
		$view.before($row);
		$row.append($view);

		const $preview = $cell.querySelector('.order-preview');
		if ($preview) $row.append($preview);

		// Compact mode's copy of the buyer name, shown only while the Customer
		// column is off, reads on the number's line instead of below it.
		const $buyer = $cell.querySelector(':scope > .bp-order-buyer');
		if ($buyer) $row.append($buyer);
	});
}

/**
 * Compact order list: an arrow in each order number cell opens a detail panel
 * (addresses, phone, items, actions) in a row of its own under the order.
 *
 * The panel markup is printed as an inert <template> in the Customer cell by
 * front-end/orders/brikpanel-orders-compact.php, because WooCommerce offers no
 * hook after a row. The row is built on first open and only shown/hidden after.
 */
function brikpanelCompactRows() {
	if (!document.body.classList.contains('bp-orders-compact')) return;

	const $table = document.querySelector('.wp-list-table');
	const $list = $table?.querySelector('#the-list');
	if (!$list) return;

	const labelShow = _ordersI18n.show_details || '';
	const labelHide = _ordersI18n.hide_details || '';
	const svgNS = 'http://www.w3.org/2000/svg';

	const makeChevron = () => {
		const $svg = document.createElementNS(svgNS, 'svg');
		$svg.setAttribute('viewBox', '0 0 20 20');
		$svg.setAttribute('width', '16');
		$svg.setAttribute('height', '16');
		$svg.setAttribute('aria-hidden', 'true');
		$svg.setAttribute('focusable', 'false');
		const $path = document.createElementNS(svgNS, 'path');
		$path.setAttribute('d', 'M7.5 5l5 5-5 5');
		$path.setAttribute('fill', 'none');
		$path.setAttribute('stroke', 'currentColor');
		$path.setAttribute('stroke-width', '1.75');
		$path.setAttribute('stroke-linecap', 'round');
		$path.setAttribute('stroke-linejoin', 'round');
		$svg.append($path);
		return $svg;
	};

	/* The short row shows only these columns. Every other column (WooCommerce's
	   Origin and Actions, other plugins' columns) keeps rendering, so Screen
	   Options and those plugins keep working, but its content moves into the
	   panel and appears when the order is opened. The status column is
	   WooCommerce's order_status unless a plugin swapped it for its own
	   (brikpanel-orders.php names it; mirrors brikpanel_orders_compact_base_row_columns()).
	   The two address columns are WooCommerce's own and off until they are
	   ticked in Screen Options. */
	const statusColumn = window.brikpanelStatusInline?.column || 'order_status';
	const ADDRESS_COLUMNS = ['billing_address', 'shipping_address'];
	const ROW_COLUMNS = new Set(['cb', 'order_number', 'brikpanel_whatsapp', 'brikpanel_print', 'brikpanel_customer', 'order_date', statusColumn, 'payment_method', ...ADDRESS_COLUMNS, 'brikpanel_shipping_method', 'order_total', 'brikpanel_quick_view']);
	// Columns whose content never moves to the panel.
	const DROPPED_COLUMNS = new Set();
	// Columns the user keeps in the row ("Show in the row" in Screen Options).
	const rowColumnsConfig = window.brikpanelOrdersOverview?.row_columns;
	const pinned = new Set(Array.isArray(rowColumnsConfig) ? rowColumnsConfig.map(String) : []);
	// Phones show a fixed card, so every extra column opens in the panel there.
	const phoneQuery = window.matchMedia('(max-width: 782px)');
	const inRow = key => pinned.has(key) && !phoneQuery.matches;

	const columnKey = $cell => {
		const name = [...$cell.classList].find(cls => cls.startsWith('column-'));
		return name ? name.slice('column-'.length) : '';
	};

	// Where the open/close arrow lives. Normally the order number cell, but
	// Screen Options can hide that column: the cell is then display:none and
	// the arrow with it, leaving no way at all to open an order's panel.
	// It falls back to the customer cell, then to the first cell still shown.
	const toggleHost = $row => {
		const usable = $cell => !!$cell && !$cell.classList.contains('hidden') && !$cell.classList.contains('bp-col-extra');
		const $number = $row.querySelector(':scope > .column-order_number');
		if (usable($number)) return $number.querySelector('.brikpanel-order-number') || $number;
		const $customer = $row.querySelector(':scope > .column-brikpanel_customer');
		if (usable($customer)) return $customer;
		const $spare = [...$row.children].find($cell => usable($cell) && !$cell.classList.contains('check-column') && !$cell.classList.contains('column-cb'));
		return $spare || $number || $row.firstElementChild;
	};

	const headerLabel = $th => {
		if (!$th) return '';
		const $copy = $th.cloneNode(true);
		$copy.querySelectorAll('.screen-reader-text, .sorting-indicators, .sorting-indicator, input').forEach($el => $el.remove());
		return $copy.textContent.replace(/\s+/g, ' ').trim();
	};

	const hasContent = $node => $node.textContent.trim() !== '' || !!$node.querySelector('img, svg, a, button, input, select, [style*="background"]'); // i18n-ignore: CSS selector

	const $headRow = $table.querySelector('thead tr'); // i18n-ignore: CSS selector
	const extraColumns = [];
	for (const $th of $headRow?.children || []) {
		const key = columnKey($th);
		if (!key || ROW_COLUMNS.has(key) || $th.classList.contains('check-column')) continue;
		extraColumns.push({ key, label: headerLabel($th), $th });
	}
	const totalLabel = headerLabel($headRow?.querySelector('.column-order_total'));
	const dateLabel = headerLabel($headRow?.querySelector('.column-order_date'));

	// Columns currently shown (Screen Options can hide some), so the panel
	// spans the whole row.
	// Counted by rendered width: narrow screens hide some columns with CSS.
	const visibleColumns = () => [...$table.querySelectorAll('thead tr:first-child > *')].filter($th => $th.getBoundingClientRect().width > 0).length || 1;
	// The panel row spans the table; so does WordPress's "no items found"
	// row, whose own count does not know about the columns compact mode
	// hides with `bp-col-extra`.
	const syncColspans = () => {
		const $cells = $list.querySelectorAll(':scope > tr.bp-order-detail > td, :scope > tr.no-items > td');
		// Nothing spans the table until an order is opened: do not measure it.
		if (!$cells.length) return;
		const span = String(visibleColumns());
		$cells.forEach($cell => {
			if ($cell.getAttribute('colspan') !== span) $cell.setAttribute('colspan', span);
		});
	};

	const makeExtra = (key, label, extraClass = '') => {
		// The column class lets WordPress's Screen Options show/hide the item
		// together with its column.
		const $item = makeElement('div', { class: `bp-od-extra ${key ? 'column-' + key : ''} ${extraClass}`.trim() });
		$item.append(makeElement('div', { class: 'bp-od-label' }, { textContent: label }));
		const $value = makeElement('div', { class: 'bp-od-extra-value' });
		$item.append($value);
		return [$item, $value];
	};

	// The panel stays in view while the table scrolls sideways: it is sticky
	// to the left edge and as wide as the visible part of the table. The width
	// is set on the panel's own row. On the table, where it used to be, every
	// cell of the list inherited it and was restyled for it on each load.
	const $container = $table.closest('.wp-list-table-container');

	const extrasByRow = new WeakMap();
	const movesByRow = new WeakMap();
	// Rows whose panel has been built; only those hold column content.
	const builtRows = new WeakSet();
	// Panel item -> the cell it came from. WordPress's Screen Options only
	// updates the column classes of elements in the page, and a panel that was
	// never opened is not, so the item copies the cell's state when shown.
	const itemSource = new WeakMap();

	$list.querySelectorAll(':scope > tr').forEach($row => {
		const $host = toggleHost($row);
		if (!$host || !$row.querySelector('template.bp-order-detail-tpl') || $row.querySelector('.bp-order-toggle')) return;

		const id = ($row.id || '').replace(/^(order|post)-/, '');
		const $button = makeElement('button', {
			type: 'button',
			class: 'bp-order-toggle',
			'aria-expanded': 'false',
			'aria-controls': `bp-order-detail-${id}`,
			'aria-label': labelShow,
			title: labelShow,
		});
		$button.append(makeChevron());
		$host.prepend($button);

		const extras = [];
		const moves = [];
		extraColumns.forEach(({ key, label }) => {
			const $source = $row.querySelector(`:scope > .column-${CSS.escape(key)}`);
			if (!$source) return;
			if (DROPPED_COLUMNS.has(key)) {
				moves.push({ key, $source, $item: null, $value: null });
				return;
			}
			// The content stays in its (hidden) cell until the panel is first
			// opened: other plugins that bind their buttons or fill the cell once
			// the page is ready still find it in the page.
			const [$item, $value] = makeExtra(key, label);
			if ($source.classList.contains('hidden')) $item.classList.add('hidden');
			itemSource.set($item, $source);
			moves.push({ key, $source, $item, $value });
			extras.push($item);
		});
		movesByRow.set($row, moves);

		// Anything other plugins print next to the amount (e.g. a currency
		// note) would make the short row tall; it moves to the panel too.
		const $total = $row.querySelector(':scope > .column-order_total');
		if ($total) {
			// WooCommerce wraps the amount in a tooltip span; notes can sit inside it.
			const candidates = [...$total.children].flatMap($child => ($child.matches('.tips') ? [...$child.children] : [$child]));
			const notes = candidates.filter($child =>
				!$child.matches('.amount, .woocommerce-Price-amount, del, ins, .tips, .screen-reader-text, .toggle-row')
				&& !$child.querySelector('.amount, .woocommerce-Price-amount'));
			if (notes.length) {
				const [$item, $value] = makeExtra('', totalLabel);
				notes.forEach($note => $value.append($note));
				extras.push($item);
			}
		}

		// Phones leave the date out of the short card; it shows in the panel.
		const $date = $row.querySelector(':scope > .column-order_date');
		if ($date && hasContent($date)) {
			const [$item, $value] = makeExtra('', dateLabel, 'bp-od-extra--phone');
			$value.append(...[...$date.childNodes].map($node => $node.cloneNode(true)));
			extras.push($item);
		}

		extrasByRow.set($row, extras);
	});

	const buildPanel = ($row, detailId) => {
		const $template = $row.querySelector('template.bp-order-detail-tpl');
		if (!$template) return null;
		// "no-link": WooCommerce opens the order when a row cell is clicked;
		// clicks inside the panel must not.
		const $cell = makeElement('td', { class: 'no-link', colspan: String(visibleColumns()) });
		const $wrap = makeElement('div', { class: 'bp-order-detail-wrap' });
		$wrap.append($template.content.cloneNode(true));
		// The Print button shows and hides with its column, and Screen Options
		// only reaches what is already in the page: take the column's state now.
		const $printHead = $headRow?.querySelector(':scope > .column-brikpanel_print');
		if ($printHead) {
			$wrap.querySelectorAll('.bp-od-actions > .column-brikpanel_print').forEach($btn => {
				$btn.classList.toggle('hidden', $printHead.classList.contains('hidden'));
			});
		}

		builtRows.add($row);
		placeRow($row);
		const extras = extrasByRow.get($row) || [];
		const $card = $wrap.querySelector('.bp-od');
		if ($card && extras.length) {
			const $extras = makeElement('div', { class: 'bp-od-extras' });
			$extras.append(...extras);
			$card.append($extras);
			syncExtras($extras);
		}

		$cell.append($wrap);
		const $detail = makeElement('tr', { class: 'bp-order-detail', id: detailId });
		$detail.append($cell);
		if ($container) $detail.style.setProperty('--bp-detail-width', `${$container.clientWidth}px`);
		$row.after($detail);
		return $detail;
	};

	// The extras block hides when every item sits in the row, and shows only on
	// narrow widths when all that is left is the date.
	const syncExtras = $extras => {
		[...$extras.children].forEach($item => {
			const $source = itemSource.get($item);
			if ($source) $item.classList.toggle('hidden', $source.classList.contains('hidden'));
		});
		const live = [...$extras.children].filter($item => !['bp-od-extra--in-row', 'bp-od-extra--empty', 'hidden'].some(cls => $item.classList.contains(cls)));
		$extras.hidden = live.length === 0;
		$extras.classList.toggle('bp-od-extras--phone', live.length > 0 && live.every($item => $item.classList.contains('bp-od-extra--phone')));
	};

	// Put each extra column's content where it belongs: in its own cell when the
	// user keeps the column in the row, otherwise in the order's panel. Content is
	// moved, never copied, so other plugins' buttons keep their handlers.
	const placeRow = $row => {
		const moves = movesByRow.get($row);
		if (!moves) return;
		const built = builtRows.has($row);
		moves.forEach(({ key, $source, $item, $value }) => {
			const row = inRow(key);
			$source.classList.toggle('bp-col-extra', !row);
			if (!$item) return;
			if (row) {
				while ($value.firstChild) $source.append($value.firstChild);
			} else if (built) {
				while ($source.firstChild) $value.append($source.firstChild);
			}
			$item.classList.toggle('bp-od-extra--in-row', row);
			$item.classList.toggle('bp-od-extra--empty', !row && built && !hasContent($value));
		});
	};

	// Move the arrow, never rebuild it, so its expanded state and the panel it
	// controls survive a Screen Options change.
	const placeToggles = () => {
		$list.querySelectorAll(':scope > tr').forEach($row => {
			if (!movesByRow.has($row)) return;
			const $button = $row.querySelector('.bp-order-toggle');
			if (!$button) return;
			const $host = toggleHost($row);
			if ($host && $button.parentElement !== $host) $host.prepend($button);
		});
	};

	const applyPlacement = () => {
		extraColumns.forEach(({ key, $th }) => $th.classList.toggle('bp-col-extra', !inRow(key)));
		$list.querySelectorAll(':scope > tr').forEach($row => {
			if (!movesByRow.has($row)) return;
			placeRow($row);
			const $extras = document.getElementById(`bp-order-detail-${($row.id || '').replace(/^(order|post)-/, '')}`)?.querySelector('.bp-od-extras');
			if ($extras) syncExtras($extras);
		});
		placeToggles();
		syncColspans();
		document.dispatchEvent(new CustomEvent('brikpanel:order-columns-changed'));
	};
	applyPlacement();
	phoneQuery.addEventListener?.('change', applyPlacement);

	// New content for one of a row's extra columns, handed over by another
	// script (the tracking window in brikpanel-order-tracking.js). The content
	// sits in its cell or in the panel depending on where the column is shown,
	// and only this code knows which, so it swaps both and places the result:
	// the old copy never stays next to the new one, and an item hidden as empty
	// comes back. preventDefault() tells the sender the swap is done.
	document.addEventListener('brikpanel:order-cell-replace', event => {
		const { row: $row, key, fragment } = event.detail || {};
		const move = (movesByRow.get($row) || []).find(entry => entry.key === key);
		if (!move || !(fragment instanceof DocumentFragment)) return;
		event.preventDefault();
		move.$source.replaceChildren(fragment);
		move.$value?.replaceChildren();
		placeRow($row);
		const $extras = document.getElementById(`bp-order-detail-${($row.id || '').replace(/^(order|post)-/, '')}`)?.querySelector('.bp-od-extras');
		if ($extras) syncExtras($extras);
	});

	// Screen Options "Show in the row" boxes: apply at once, then save for the user.
	const $rowPrefs = document.querySelector('#screen-options-wrap .bp-row-columns');
	if ($rowPrefs) {
		// Right under WordPress's own Columns list.
		const $columnPrefs = $rowPrefs.parentElement?.querySelector(':scope > .metabox-prefs:not(.bp-row-columns)');
		if ($columnPrefs) $columnPrefs.after($rowPrefs);

		const $error = makeElement('p', { class: 'bp-row-columns__error', role: 'alert', hidden: '' });
		$rowPrefs.append($error);
		const $boxes = [...$rowPrefs.querySelectorAll('.bp-row-column-tog')];

		// One request at a time, always carrying the latest choice, so quick
		// clicks can never reach the server out of order and store an old set.
		let saved = new Set(pinned);
		let busy = false;
		let dirty = false;
		const save = () => {
			if (busy) {
				dirty = true;
				return;
			}
			busy = true;
			dirty = false;
			const sent = new Set(pinned);
			const body = new URLSearchParams({ action: 'brikpanel_orders_row_columns', nonce: $rowPrefs.dataset.nonce || '' });
			sent.forEach(key => body.append('columns[]', key));
			fetch(window.brikpanelOrdersOverview?.ajax_url || '', { method: 'POST', credentials: 'same-origin', body })
				.then(response => response.json())
				.then(result => {
					if (!result?.success) throw new Error();
					saved = sent;
				})
				.catch(() => {
					// Put back what is stored, so the page never shows a choice that
					// will be gone after a reload.
					dirty = false;
					pinned.clear();
					saved.forEach(key => pinned.add(key));
					$boxes.forEach($box => { $box.checked = pinned.has($box.value); });
					applyPlacement();
					$error.textContent = _ordersI18n.row_columns_error || '';
					$error.hidden = false;
				})
				.finally(() => {
					busy = false;
					if (dirty) save();
				});
		};

		$rowPrefs.addEventListener('change', event => {
			const $box = event.target;
			if (!$box.matches?.('.bp-row-column-tog')) return;
			if ($box.checked) pinned.add($box.value);
			else pinned.delete($box.value);
			applyPlacement();
			$error.hidden = true;
			save();
		});
	}

	const toggleRow = ($row, $button) => {
		const open = $button.getAttribute('aria-expanded') !== 'true';
		const detailId = $button.getAttribute('aria-controls');
		let $detail = document.getElementById(detailId);
		if (open && !$detail) {
			$detail = buildPanel($row, detailId);
			if (!$detail) return;
		}
		if ($detail) $detail.hidden = !open;
		$row.classList.toggle('bp-order-open', open);
		$button.setAttribute('aria-expanded', String(open));
		$button.setAttribute('aria-label', open ? labelHide : labelShow);
		$button.title = open ? labelHide : labelShow;
	};

	$list.addEventListener('click', event => {
		const $button = event.target.closest('.bp-order-toggle');
		if ($button && $list.contains($button)) {
			event.preventDefault();
			toggleRow($button.closest('tr'), $button);
			return;
		}

		// On phones the whole card opens its details, like the arrow. Links,
		// the checkbox and the status badge keep their own behaviour.
		if (!phoneQuery.matches) return;
		const $row = event.target.closest('#the-list > tr');
		if (!$row || $row.classList.contains('bp-order-detail')) return;
		if (event.target.closest('a, button, input, label, select, textarea, .check-column, .order-status, .row-actions')) return;
		const $rowButton = $row.querySelector('.bp-order-toggle');
		if (!$rowButton) return;
		event.stopPropagation(); // keeps WooCommerce from opening the order
		toggleRow($row, $rowButton);
	});

	// WordPress saves the columns left unticked. That does not tell an address
	// column that was ticked from one this page never had, so the page's own go
	// along (brikpanel_orders_compact_remember_address_columns()).
	const offeredAddresses = ADDRESS_COLUMNS.filter(key => $headRow?.querySelector(`:scope > .column-${key}`));
	if (offeredAddresses.length) {
		window.jQuery?.ajaxPrefilter((options, original) => {
			if (original.data?.action !== 'hidden-columns' || typeof options.data !== 'string') return;
			options.data += `&brikpanel_address_columns=${encodeURIComponent(offeredAddresses.join(','))}`;
		});
	}

	// Screen Options: after a column is shown or hidden, re-home the arrow (its
	// cell may have just disappeared) and keep the full-width rows spanning the
	// table. WordPress updates the header in its own change handler.
	document.addEventListener('change', event => {
		if (!event.target.matches?.('.hide-column-tog')) return;
		setTimeout(() => {
			placeToggles();
			syncColspans();
			$list.querySelectorAll(':scope > tr.bp-order-detail .bp-od-extras').forEach(syncExtras);
		});
	});

	// Keep the open panels as wide as the visible part of the table, and the
	// full-width rows spanning it, when the container changes size.
	if ($container && 'ResizeObserver' in window) {
		new ResizeObserver(() => {
			const $details = $list.querySelectorAll(':scope > tr.bp-order-detail');
			if ($details.length) {
				const width = `${$container.clientWidth}px`;
				$details.forEach($detail => $detail.style.setProperty('--bp-detail-width', width));
			}
			syncColspans();
		}).observe($container);
	}
}

/**
 * Keep the order number column, and any column in front of it, pinned to the
 * left edge while the table scrolls sideways.
 *
 * The stylesheet assumes only the checkbox sits before the order number, which
 * is not true once another column (e.g. WhatsApp) is placed there: the order
 * number then stuck at the wrong offset and the column in between slid under
 * it. Offsets are measured from the header instead.
 */
function brikpanelStickyOrderColumn() {
	const $table = document.querySelector('.wp-list-table');
	const $head = $table?.querySelector('thead .column-order_number');
	// Right-to-left admin turns sticky columns off (assets/css/brikpanel-rtl.css).
	if (!$head || document.body.classList.contains('rtl')) return;

	const $style = document.createElement('style');
	$style.id = 'brikpanel-sticky-order-columns';
	document.head.append($style);

	// The same rules again would still restyle the columns.
	const apply = css => {
		if ($style.textContent !== css) $style.textContent = css;
	};

	const sync = () => {
		// Screen Options can hide the order number column. There is then nothing
		// to pin, and the loop below would never reach its anchor: skipping a
		// cell must not skip the stop condition, or every column turns sticky.
		if ($head.classList.contains('hidden')) {
			apply('');
			return;
		}
		const rules = [];
		let left = 0;
		for (const $cell of $head.parentElement.children) {
			const skipped = $cell.classList.contains('hidden') || $cell.classList.contains('bp-col-extra');
			const key = [...$cell.classList].find(name => name.startsWith('column-'));
			if (!skipped && ($cell === $head || (key && !$cell.classList.contains('check-column') && key !== 'column-cb'))) {
				if (key && /^column-[a-z0-9_-]+$/i.test(key)) {
					rules.push(`table.wp-list-table .${key}{position:sticky!important;left:${Math.floor(left)}px!important;}`);
					if ($cell !== $head) {
						rules.push(`table.wp-list-table tbody .${key}{background-color:#fff;z-index:1;}`, `table.wp-list-table thead .${key}{background-color:#f7f7f7;}`);
					}
				}
			}
			if ($cell === $head) break;
			if (!skipped) left += $cell.getBoundingClientRect().width;
		}
		apply(rules.join('\n'));
	};

	brikpanelOrdersAfterMoves(() => {
		sync();
		if ('ResizeObserver' in window) {
			const observer = new ResizeObserver(sync);
			for (const $cell of $head.parentElement.children) {
				observer.observe($cell);
				if ($cell === $head) break;
			}
		}
	});
	document.addEventListener('change', event => {
		if (event.target.matches?.('.hide-column-tog')) setTimeout(sync);
	});
	document.addEventListener('brikpanel:order-columns-changed', sync);
}

/**
 * Visible text length of a subtree: whitespace collapsed, screen-reader-only
 * labels and icon media ignored.
 *
 * An icon button's accessible name normally lives in a .screen-reader-text span
 * (and an inline icon's in <svg><title>), so counting either would misread every
 * properly labelled icon button as a text button.
 *
 * @param {Element}      $node   Subtree root.
 * @param {Set<Element>} [$skip] Elements whose whole subtree is left out: the
 *                               icons themselves, when what matters is the text
 *                               around them rather than the labels they hide.
 * @returns {number} Number of visible characters.
 */
function brikpanelIconbarTextLength($node, $skip = null) {
	let length = 0;

	for (const $child of $node.childNodes) {
		if ($child.nodeType === Node.TEXT_NODE) {
			length += $child.nodeValue.replace(/\s+/g, ' ').trim().length;
			continue;
		}

		if ($child.nodeType !== Node.ELEMENT_NODE || $skip?.has($child)) continue;

		if ($child.classList.contains('screen-reader-text')
			|| $child.localName === 'svg'
			|| $child.localName === 'script'
			|| $child.localName === 'style'
			|| $child.localName === 'template') {
			continue;
		}

		length += brikpanelIconbarTextLength($child, $skip);
	}

	return length;
}

/**
 * How a control shows its icon, or null when it is not an icon-only control.
 *
 * - 'media': an <img> or <svg> inside, and no visible label.
 * - 'bg': the icon is a CSS background image. Plugins that draw icons this way
 *   usually still print a label for screen readers and hide it visually with
 *   `font-size: 0` or the classic far-negative `text-indent`, so the control
 *   only counts when that label really is hidden: a text button that merely
 *   has a decorative background stays a text button. "PDF Invoices and Packing
 *   Slips For WooCommerce" by Acowebs renders its Documents column exactly like
 *   this, and was the plugin behind the original report.
 *
 * Only computed style is read, and none of these properties depend on layout,
 * so this never forces a reflow.
 *
 * @param {Element} $control
 * @returns {'media'|'bg'|null}
 */
function brikpanelIconbarIconKind($control) {
	const hasLabel = brikpanelIconbarTextLength($control) > 0;

	if (!hasLabel && $control.querySelector('img, svg')) return 'media';

	const style = getComputedStyle($control);
	if (!style.backgroundImage.includes('url(')) return null;

	const hidesLabel = parseFloat(style.fontSize) === 0 || parseFloat(style.textIndent) <= -999;

	return !hasLabel || hidesLabel ? 'bg' : null;
}

/**
 * Reads one cell and returns the icon run this pass can lay out, or null when
 * the cell is not one: no run, a labelled control among the icons, copy of its
 * own, or a container between an icon and the cell that cannot be made
 * inline-level.
 *
 * It is all or nothing on purpose. Half-treating a cell -- squaring the icons
 * off but leaving them stacked because they sit in list items -- buys the
 * merchant nothing and costs them a narrower column, so such a cell is better
 * left exactly as the other plugin rendered it.
 *
 * @param {HTMLTableCellElement} $cell Body cell of a column BrikPanel does not own.
 * @returns {{$cell: HTMLTableCellElement, $items: Element[], kinds: string[], $wraps: Element[]}|null}
 */
function brikpanelIconbarReadCell($cell) {
	if ($cell.classList.contains('brikpanel-iconbar-cell')) return null;

	const $items = [];
	const kinds = [];

	for (const $control of $cell.querySelectorAll('a[href], button')) {
		// WordPress' hover links ("Edit | Trash"), the order preview button and
		// the mobile row toggle are already laid out by core and by BrikPanel.
		if ($control.closest('.row-actions, .order-preview, .toggle-row')) continue;

		// A control nested inside another control is one visual thing.
		if ($control.parentElement?.closest('a[href], button')) continue;

		// One control that is not an icon rules the whole cell out, because
		// squaring a text button off at 2rem would cut its label in half.
		const kind = brikpanelIconbarIconKind($control);
		if (!kind) return null;

		$items.push($control);
		kinds.push(kind);
	}

	if ($items.length < BP_ICONBAR_MIN_ITEMS) return null;

	// The labels background icons hide for screen readers are not text anyone
	// sees, so they count neither as the cell's own copy nor as a wrapper's.
	const $icons = new Set($items);

	// A cell with real copy of its own is a content column that happens to carry
	// a couple of icons. Pinning it to the width of two icons would be a worse
	// problem than the one being fixed.
	if (brikpanelIconbarTextLength($cell, $icons) > BP_ICONBAR_MAX_TEXT) return null;

	const $wraps = [];

	// Every container between an icon and the cell has to be one this pass can
	// make inline-level. Anything else -- a list item, a table, a form control --
	// ends the attempt: changing its outer display would change what it means or
	// drop its marker, and leaving it alone would leave the run stacked anyway.
	for (const $item of $items) {
		for (let $wrap = $item.parentElement; $wrap && $wrap !== $cell; $wrap = $wrap.parentElement) {
			if (($wrap.localName !== 'div' && $wrap.localName !== 'p')
				|| brikpanelIconbarTextLength($wrap, $icons) > 0) {
				return null;
			}

			$wraps.push($wrap);
		}
	}

	return { $cell, $items, kinds, $wraps };
}

/**
 * Lays out third-party icon-action columns ("Documents", "Labels", "Invoices"...)
 * as a compact grid instead of a one-icon-per-line stack.
 *
 * BrikPanel pins the table to the width of its scroll container and clears every
 * per-column width, so a column it does not know about gets squeezed towards its
 * min-content width. A cell holding nothing but icon links then breaks that run
 * one icon per line, and the row grows several times taller than it needs to be.
 * A merchant running many columns at once reported exactly this.
 *
 * Nothing is moved, replaced or re-emitted: the other plugin's markup keeps its
 * exact position in the DOM, so its event handlers, its tooltips, its
 * target="_blank" links and any CSS it scopes to `td.column-x > div > a` all keep
 * working. This only adds marker classes and one custom property; the layout
 * itself lives in CSS (see "THIRD-PARTY ICON-ACTION COLUMNS" in
 * brikpanel-orders.css).
 *
 * Every column is read before anything is written, and the reads are DOM walks
 * plus layout-independent computed style, so the pass costs at most one style
 * recalculation and never a reflow.
 */
function brikpanelIconActionColumns() {
	const $table = document.querySelector('.wp-list-table');
	if (!$table) return;

	// A plugin's replacement for WooCommerce's status column is still the status.
	const statusColumn = window.brikpanelStatusInline?.column;
	if (statusColumn) BP_ICONBAR_KNOWN_COLUMNS.add(String(statusColumn));

	const plans = [];

	// Which columns are not ours? Read once from the header row. On a store with
	// no third-party order columns -- the overwhelming majority -- this loop is
	// the entire cost of the feature.
	for (const $th of $table.querySelectorAll('thead th.manage-column')) { // i18n-ignore: CSS selector, not user-facing text
		for (const name of $th.classList) {
			if (!name.startsWith('column-')) continue;

			const column = name.slice('column-'.length);
			if (!column || BP_ICONBAR_KNOWN_COLUMNS.has(column)) continue;

			const runs = [];
			let longest = 0;

			for (const $cell of $table.querySelectorAll(`tbody td.column-${CSS.escape(column)}`)) {
				const run = brikpanelIconbarReadCell($cell);
				if (!run) continue;

				runs.push(run);
				longest = Math.max(longest, run.$items.length);
			}

			if (runs.length === 0) continue;

			// One width for the whole column. A table column is as wide as its
			// widest cell, so deciding this per cell would let a long run in one
			// row silently re-pack every other row -- a four-icon cell would
			// break 3 + 1 because some other row asked for three columns. The
			// grid is two icons wide as a rule, and widens only so that a very
			// long run cannot tower over the rest of the table.
			const cols = String(Math.min(
				Math.max(BP_ICONBAR_COLS, Math.ceil(longest / BP_ICONBAR_MAX_ROWS)),
				BP_ICONBAR_MAX_COLS
			));

			plans.push({ $th, runs, cols });
		}
	}

	// Only now write. A class added for one column would otherwise invalidate
	// style, and the next column's computed-style reads would recalculate it.
	for (const { $th, runs, cols } of plans) {
		for (const { $cell, $items, kinds, $wraps } of runs) {
			for (const $wrap of $wraps) $wrap.classList.add('brikpanel-iconbar-wrap');

			$items.forEach(($item, index) => {
				$item.classList.add('brikpanel-iconbar-item', `brikpanel-iconbar-item--${kinds[index]}`);
			});

			$cell.classList.add('brikpanel-iconbar-cell');
			$cell.style.setProperty('--bp-iconbar-cols', cols);
		}

		// A long header label would otherwise hold the narrowed column open on
		// its own, and the blanket nowrap on thead th is meant for the columns
		// BrikPanel lays out itself. Columns this pass left alone keep the
		// header they had.
		$th.classList.add('brikpanel-iconbar-col');
	}
}

/**
 * Other plugins' column headings wrap instead of holding their column open.
 *
 * BrikPanel keeps every heading on one line, which suits the short labels of
 * the columns it lays out itself. A plugin's two-word heading then made its
 * column far wider than what is in it: "Konfirmasi Pembayaran" over a "View
 * File" button (wp.org, sizulku, 20 Oct 2026). The heading's text moves into a
 * block that does not count towards the column's width (contain: inline-size,
 * in the CSS), so the column takes the width of its cells and the heading
 * wraps to fit; a heading narrower than its cells keeps its one line. A hidden
 * copy of the heading (::after, from data-bp-heading) keeps the column at
 * least as wide as the heading's longest word, so no word is cut.
 *
 * Only headings that are text. A sort link, an icon, a control, something the
 * plugin positions itself, a label kept for screen readers or a plugin's own
 * ::after is left as the plugin drew it, and so is a one-word heading, which
 * cannot wrap. Icon-action columns wrap already (brikpanelIconActionColumns,
 * which runs first).
 */
function brikpanelForeignHeadings() {
	const $table = document.querySelector('.wp-list-table');
	if (!$table) return;

	// Only a heading of two words or more can wrap. A store with none of them
	// has nothing to read below, and reading a style lays the list out.
	const $headings = [...$table.querySelectorAll('thead th.manage-column')].filter($th => { // i18n-ignore: CSS selector, not user-facing text
		if ($th.classList.contains('brikpanel-iconbar-col')) return false;
		const columnClass = [...$th.classList].find(name => name.startsWith('column-'));
		const column = columnClass ? columnClass.slice('column-'.length) : '';
		return column && !BP_ICONBAR_KNOWN_COLUMNS.has(column) && /\S\s+\S/.test($th.textContent);
	});
	if ($headings.length) brikpanelOrdersAfterMoves(() => brikpanelWrapHeadings($headings));
}

/**
 * The second half of brikpanelForeignHeadings(): which of these headings are
 * text and nothing else, and the wrapping itself.
 *
 * @param {HTMLElement[]} $headings Heading cells of other plugins' columns.
 * @returns {void}
 */
function brikpanelWrapHeadings($headings) {
	// Every heading is read before any is written, as in brikpanelIconActionColumns.
	const plans = [];
	for (const $th of $headings) {
		// Markup in the heading is fine while it only carries text. An icon (an
		// element with no text), anything placed on its own or anything to click
		// stays as the plugin drew it: Orders Tracking pins a refresh icon to the
		// end of its heading, which a wrapped heading would send astray.
		const $inner = [...$th.querySelectorAll('*')];
		if ($inner.some($el => $el.matches('a, button, input, select, textarea, img, svg, canvas, video, .screen-reader-text, [title], [role], [tabindex], [onclick]') // i18n-ignore: CSS selector, not user-facing text
			|| $el.textContent.trim() === ''
			|| ['absolute', 'fixed'].includes(window.getComputedStyle($el).position))) continue;

		const after = window.getComputedStyle($th, '::after').content;
		if (after && after !== 'none' && after !== 'normal') continue;

		plans.push({ $th, text: $th.textContent.replace(/\s+/g, ' ').trim() });
	}

	for (const { $th, text } of plans) {
		const $label = makeElement('span', { class: 'bp-th-label' });
		$label.append(...$th.childNodes);
		$th.append($label);
		$th.dataset.bpHeading = text;
		$th.classList.add('bp-th-wrap');
	}
}

/**
 * Status pills stay WooCommerce's <mark>. Other plugins colour and decorate
 * their statuses through that tag (mark.status-x, mark.order-status.status-x:
 * Bright Plugins, Booster, Tyche) and bind to it, and BrikPanel's own pill rules
 * only need the class. Rebuilding them as <div> used to wipe those colours.
 *
 * Only WooCommerce's hover description goes, as before: it opens under the
 * pill, over the status menu. This runs on DOMContentLoaded, ahead of
 * WooCommerce's jQuery-ready tooltip setup, so the tip is never bound.
 */
function brikpanelOrderStatus() {
	document.querySelectorAll('.wp-list-table mark.order-status.tips').forEach($mark => {
		$mark.classList.remove('tips');
		$mark.removeAttribute('data-tip');
	});
}

/**
 * Removes the table footer
 */
function brikpanelFooter() {
	// Remove table footer
	document.querySelector('.wp-list-table tfoot')?.remove();
}

/**
 * Makes the analytics section
 */


function brikpanelEmptyTrashButton() {
	const params = new URLSearchParams(window.location.search);
	const status = params.get('status') ?? params.get('post_status');
	if (status !== 'trash') {
		return;
	}
	// A store that took the delete permission away from this user hides
	// WooCommerce's own button (brikpanel-order-delete-guard.php); the copy
	// must not bring it back.
	if (document.body.classList.contains('brikpanel-order-delete-locked')) {
		return;
	}
	const $original = document.querySelector('input#delete_all');
	if (!$original || !$original.form) {
		return;
	}
	// We copy it here to keep the filter hiding code in filters() clean. The
	// copy sits in the tab row, ahead of every other button in the form, and
	// the search box has no submit button of its own (brikpanelOrderSearch()
	// removes it). A submit button there became the form's default button, so
	// Enter in the search box sent "Empty Trash" and deleted every trashed
	// order for good. The copy is a plain button that submits the form through
	// WooCommerce's own button, so Enter stays a search.
	const $button = $original.cloneNode();
	$button.type = 'button';
	$button.removeAttribute('id');
	$button.removeAttribute('name');
	$button.classList.add('brikpanel-empty-trash');
	$button.style.display = 'inline';
	$button.addEventListener('click', () => {
		if (typeof $original.form.requestSubmit === 'function') {
			$original.form.requestSubmit($original);
		} else {
			$original.click();
		}
	});
	document.querySelector('.brikpanel-search').insertAdjacentElement(
		'beforebegin',
		$button
	);
}

/**
 * If an order status filter is applied, we add the query param to each link
 * to an individual order, allowing us to maintain that filtering for the next
 * and previous buttons inside the single order view.
 */
function brikpanelAddFiltersToOrderLinks() {
	const params = new URLSearchParams(window.location.search);
	const status = params.get('status') ?? params.get('post_status');
	if (!status) {
		return;
	}
	const orderLinks = document.querySelectorAll('a.order-view');
	for (const link of orderLinks) {
		// We carry over the two different query params for HPOS and non-HPOS
		// because if someone navigates using the back button from inside the
		// order view, we'll need the original query param for the filtering to
		// work.
		link.href = `${link.href}&${params.has('status') ? 'status' : 'post_status'}=${status}`;
	}
}

/**
 * Helper function for analytics. Draws the graph in the corresponding canvas element.
 * @param {object} section - The section for which we’re making the graph.
 */
function makeGraph(section) {
	const $canvas = document.querySelector(`canvas#brikpanel-${section.key}`);
	const ctx = $canvas.getContext('2d');
	const canvasPadding = 4;
	const graphFill = (canvasWidth, canvasHeight, colorStop1 = 0.2, colorStop2 = 1) => {
		const fill = ctx.createLinearGradient(canvasWidth / 2, 0, canvasWidth / 2, canvasHeight);
		fill.addColorStop(colorStop1, '#51b0FF88');
		fill.addColorStop(colorStop2, '#ffffff00');
		return fill;
	}
	if (section.value === 0 || section.value === '$0.00') {
		const flatGraphInnerWidth = 100;
		const flatGraphInnerHeight = 36;
		const flatGraphCanvasWidth = flatGraphInnerWidth + canvasPadding * 2;
		const flatGraphCanvasHeight = flatGraphInnerHeight + canvasPadding * 2;
		$canvas.setAttribute('width', `${flatGraphCanvasWidth}`);
		$canvas.setAttribute('height', `${flatGraphCanvasHeight}`);
		ctx.beginPath();
		ctx.moveTo(canvasPadding, flatGraphCanvasHeight * 2 / 3);
		ctx.lineTo(canvasPadding + flatGraphInnerWidth, flatGraphCanvasHeight * 2 / 3);
		ctx.lineWidth = 2.5;
		ctx.lineCap = 'round';
		ctx.strokeStyle = '#3AA3FF';
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(canvasPadding, flatGraphCanvasHeight * 2 / 3);
		ctx.lineTo(canvasPadding + flatGraphInnerWidth, flatGraphCanvasHeight * 2 / 3);
		ctx.lineTo(canvasPadding + flatGraphInnerWidth, canvasPadding + flatGraphInnerHeight);
		ctx.lineTo(canvasPadding, canvasPadding + flatGraphInnerHeight);
		ctx.closePath();
		ctx.fillStyle = graphFill(flatGraphCanvasWidth, flatGraphCanvasHeight, 0.6);
		ctx.fill();
		return;
	}
	const graphDivisions = brikpanelAnalyticsData.graphDivisions;
	const innerWidth = graphDivisions > 12 ? 200 : 148;
	const innerHeight = 36;
	const unit = (innerWidth / graphDivisions).toFixed(2);
	const canvasWidth = innerWidth + canvasPadding * 2;
	const canvasHeight = innerHeight + canvasPadding * 2;
	$canvas.setAttribute('width', `${canvasWidth}`);
	$canvas.setAttribute('height', `${canvasHeight}`);
	const heightAtDivision = (i) => {
		const data = brikpanelAnalyticsData.intervalData[i] ? brikpanelAnalyticsData.intervalData[i][section.key] : 0;
		const ratio = data / brikpanelAnalyticsData.divisionMaxima[section.key];
		return (1 - ratio.toFixed(2)) * innerHeight;
	}
	ctx.beginPath();
	const graphXCoord = (graphDivision) => graphDivision * unit + canvasPadding;
	const graphYCoord = (graphDivision) => heightAtDivision(graphDivision) + canvasPadding;
	for (let i = 0; i < graphDivisions; i++) {
		if (graphYCoord(i) < innerHeight + canvasPadding) {
			ctx.moveTo(graphXCoord(i) - 0.5, innerHeight + canvasPadding - 1);
			ctx.lineTo(graphXCoord(i) + 0.5, innerHeight + canvasPadding - 1);
			ctx.stroke();
			ctx.moveTo(graphXCoord(i - 1), graphYCoord(i - 1));
		}
		if (i === 0) {
			ctx.moveTo(graphXCoord(i), graphYCoord(i));
		} else {
			ctx.bezierCurveTo(graphXCoord(i - 1) + 2.5, graphYCoord(i - 1), graphXCoord(i) - 2.5, graphYCoord(i), graphXCoord(i), graphYCoord(i));
		}
	}
	const strokeGradient = ctx.createLinearGradient(canvasWidth / 2, 0, canvasWidth / 2, canvasHeight);
	strokeGradient.addColorStop(.3, '#44B6FF');
	strokeGradient.addColorStop(.9, '#3896F0');
	ctx.strokeStyle = strokeGradient;
	ctx.lineWidth = 3;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.stroke();
	ctx.beginPath();
	for (let i = 0; i < graphDivisions; i++) {
		if (i === 0) {
			ctx.moveTo(graphXCoord(i), graphYCoord(i));
		} else {
			ctx.bezierCurveTo(graphXCoord(i - 1) + 2.5, graphYCoord(i - 1), graphXCoord(i) - 2.5, graphYCoord(i), graphXCoord(i), graphYCoord(i));
		}
	}
	ctx.lineTo(graphXCoord(graphDivisions - 1), innerHeight + canvasPadding);
	ctx.lineTo(graphXCoord(0), innerHeight + canvasPadding);
	ctx.lineTo(graphXCoord(0), graphYCoord(0));
	ctx.closePath();
	ctx.lineWidth = 1;
	ctx.fillStyle = graphFill(canvasWidth, canvasHeight);
	ctx.fill();
}

function addEventListenersForAnalyticsRangeSelection() {
	for (const radio of document.querySelectorAll('input[name="days"]')) {
		radio.addEventListener('click', async () => {
			brikpanelAnalyticsData = await fetchGraphData(radio.value);

			// wp_send_json_success() puts these into strings, so we have to turn
			// them back to JSON here. This could be refactored so it's not necessary.
			brikpanelAnalyticsData.intervalData = JSON.parse(brikpanelAnalyticsData.intervalData);
			brikpanelAnalyticsData.divisionMaxima = JSON.parse(brikpanelAnalyticsData.divisionMaxima);

			document.querySelector('.brikpanel-analytics').remove();
		});
	}
}

async function fetchGraphData(days) {
	const body = new FormData();
	body.append('_ajax_nonce', brikpanelAnalyticsAJAX.nonce);
	body.append('action', 'brikpanel_order_list_analytics');
	body.append('days', days);
	body.append('is_subscriptions', isBrikpanelSubscriptionList);

	// brikpanelAjax is globally available in the admin: https://developer.wordpress.org/plugins/javascript/ajax/#url
	const response = await fetch(brikpanelAjax, {
		method: 'POST',
		body,
	});

	return (await response.json()).data;
}

/**
 * Unhides the page content
 */
function showBrikpanel() {
	// Unhide page elements
	document.querySelector('#wpbody-content')?.classList.add('show');
}

// Looks once a frame until the page has loaded, and 10 seconds more: what it
// waits for comes from this page's own start-up or WooCommerce's (a Select2
// clear button only exists while that filter has a value). It used to look
// every frame for as long as the list was open when the thing never came.
function waitForElement(selector) {
	return new Promise((resolve) => {
		let until = 0;
		const checkElement = () => {
			const element = document.querySelector(selector);
			if (element !== null) {
				resolve(element);
				return;
			}
			if (document.readyState === 'complete' && !until) {
				until = Date.now() + 10000;
			}
			if (!until || Date.now() < until) {
				requestAnimationFrame(checkElement);
			}
		};

		checkElement();
	});
}

/**
 * Order quick view: the eye at the end of each row, and the compact panel's
 * "Quick view" button, open a side panel with the whole order instead of
 * WooCommerce's centred preview (owner's request, 14 Dec 2026).
 *
 * Like the products list's quick edit, it opens at once: the row already holds
 * the addresses, the items and the buttons (the compact list's <template>), so
 * the panel paints from them and one request then brings what the row does not
 * have (pictures, prices, totals, payment, notes, other plugins' buttons;
 * front-end/orders/brikpanel-order-quick-view.php). Previous and next walk the
 * rows of this page without closing it. On a phone it is a bottom sheet
 * (front-end/shared/brikpanel-sheet.js, loaded at the first tap in the list:
 * the screen is at its file budget).
 *
 * WooCommerce binds its preview on the document, in the bubble phase; this
 * listens in the capture phase and stops the click, so the two never both
 * open. If the panel cannot open, the click goes on to WooCommerce's preview.
 *
 * @returns void
 */
function brikpanelOrderQuickView() {
	const cfg = window.brikpanelOrderQuickViewData;
	const $list = document.getElementById('the-list');
	if (!cfg || !cfg.ajax_url || !cfg.nonce || !$list || brikpanelOrderQuickView.ready) {
		return;
	}
	brikpanelOrderQuickView.ready = true;

	const t = cfg.i18n || {};
	const statusCfg = window.brikpanelStatusInline || null;
	const phone = window.matchMedia('(max-width: 782px)');
	const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
	const TTL = 60000;
	const cache = new Map(); // order id -> { data, at }
	const inflight = new Map(); // order id -> Promise
	const drafts = new Map(); // order id -> { text, type }
	const noPicture = new Set(); // picture addresses that did not load; not asked for again on this page
	let seq = 0;
	let current = 0;
	let opener = null;
	let isOpen = false;
	let inerted = [];
	let lockedScroll = false;
	let sheet = null;
	let sheetLoading = null;
	let loadTimer = 0;
	let ui = null;

	const svg = (d) => `<svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
	const ICON_UP = 'M5 12.5l5-5 5 5';
	const ICON_DOWN = 'M5 7.5l5 5 5-5';
	const ICON_CLOSE = 'M5 5l10 10M15 5L5 15';

	const el = (tag, className, text) => {
		const $el = document.createElement(tag);
		if (className) $el.className = className;
		if (text != null) $el.textContent = text;
		return $el;
	};
	const sprintf1 = (format, value) => String(format || '').replace('%s', String(value));
	const rowOf = (id) => document.getElementById('order-' + id) || document.getElementById('post-' + id);
	const idOfRow = ($row) => {
		const m = /^(?:order|post)-(\d+)$/.exec($row.id || '');
		return m ? parseInt(m[1], 10) : 0;
	};
	// Rows of this page that offer the quick view (a trashed order offers none).
	const entries = () => [...$list.children].filter(($row) => {
		if (!idOfRow($row)) return false;
		if ($row.querySelector('.order-preview[data-order-id]')) return true;
		const $tpl = $row.querySelector('template.bp-order-detail-tpl');
		return !!($tpl && $tpl.content.querySelector('.order-preview[data-order-id]'));
	}).map(idOfRow);

	// ---- the eye's name ---------------------------------------------------
	$list.querySelectorAll('a.order-preview[data-order-id]').forEach(($eye) => {
		if (t.quick_view) {
			$eye.setAttribute('title', t.quick_view);
			$eye.setAttribute('aria-label', t.quick_view);
		}
		$eye.setAttribute('aria-haspopup', 'dialog');
	});

	// ---- building ---------------------------------------------------------
	function build() {
		if (ui) return ui;
		ui = {};
		ui.scrim = el('div', 'bp-oqv-scrim');
		ui.scrim.hidden = true;
		ui.root = el('section', 'bp-oqv');
		ui.root.setAttribute('role', 'dialog');
		ui.root.setAttribute('aria-modal', 'true');
		ui.root.setAttribute('aria-labelledby', 'bp-oqv-title');
		ui.root.setAttribute('tabindex', '-1');
		ui.root.inert = true;

		ui.head = el('header', 'bp-oqv-head');
		const $nav = el('div', 'bp-oqv-nav');
		ui.prev = el('button', 'bp-oqv-icon bp-oqv-prev');
		ui.next = el('button', 'bp-oqv-icon bp-oqv-next');
		ui.close = el('button', 'bp-oqv-icon bp-oqv-close');
		[[ui.prev, t.previous, ICON_UP], [ui.next, t.next, ICON_DOWN], [ui.close, t.close, ICON_CLOSE]].forEach(([$b, label, icon]) => {
			$b.type = 'button';
			$b.innerHTML = svg(icon);
			if (label) {
				$b.setAttribute('aria-label', label);
				$b.title = label;
			}
		});
		$nav.append(ui.prev, ui.next);
		const $heading = el('div', 'bp-oqv-heading');
		ui.title = el('h2', 'bp-oqv-title');
		ui.title.id = 'bp-oqv-title';
		ui.sub = el('div', 'bp-oqv-sub');
		ui.pill = el('span', 'bp-oqv-pill');
		ui.date = el('span', 'bp-oqv-date');
		ui.total = el('span', 'bp-oqv-total');
		ui.sub.append(ui.pill, ui.date, ui.total);
		$heading.append(ui.title, ui.sub);
		ui.head.append($nav, $heading, ui.close);

		ui.body = el('div', 'bp-oqv-body');

		// Status.
		ui.statusBox = el('div', 'bp-oqv-section bp-oqv-status');
		const $statusLabel = el('label', 'bp-oqv-label', t.status || '');
		$statusLabel.htmlFor = 'bp-oqv-status-select';
		ui.statusRow = el('div', 'bp-oqv-status-row');
		ui.statusSelect = el('select', 'brikpanel-control bp-oqv-status-select');
		ui.statusSelect.id = 'bp-oqv-status-select';
		ui.statusSave = el('button', 'brikpanel-btn brikpanel-btn--secondary bp-oqv-status-save', t.save || '');
		ui.statusSave.type = 'button';
		ui.statusSave.disabled = true;
		ui.statusRow.append(ui.statusSelect, ui.statusSave);
		ui.statusMsg = el('p', 'bp-oqv-msg');
		ui.statusMsg.setAttribute('role', 'alert');
		ui.statusMsg.hidden = true;
		ui.statusBox.append($statusLabel, ui.statusRow, ui.statusMsg);
		if (!statusCfg || !statusCfg.nonce || !statusCfg.statuses) ui.statusBox.hidden = true;

		ui.addresses = el('div', 'bp-oqv-section bp-oqv-addresses');
		ui.customerNote = el('div', 'bp-oqv-section bp-oqv-cnote');
		ui.customerNote.hidden = true;
		ui.items = el('div', 'bp-oqv-section bp-oqv-items');
		ui.totals = el('div', 'bp-oqv-section bp-oqv-totals');
		ui.payment = el('div', 'bp-oqv-section bp-oqv-payment');
		ui.payment.hidden = true;
		ui.more = el('div', 'bp-oqv-section bp-oqv-more');
		ui.more.hidden = true;

		// Notes.
		ui.notes = el('div', 'bp-oqv-section bp-oqv-notes');
		const $notesTitle = el('h3', 'bp-oqv-label', t.notes || '');
		ui.noteList = el('ul', 'bp-oqv-note-list');
		ui.notesMore = el('a', 'bp-oqv-notes-more', t.notes_more || '');
		ui.notesMore.hidden = true;
		ui.noteForm = el('form', 'bp-oqv-note-form');
		ui.noteForm.noValidate = true;
		ui.noteText = el('textarea', 'brikpanel-control bp-oqv-note-text');
		ui.noteText.rows = 3;
		ui.noteText.id = 'bp-oqv-note-text';
		if (t.add_note) ui.noteText.setAttribute('aria-label', t.add_note);
		if (t.add_note) ui.noteText.placeholder = t.add_note;
		const $noteRow = el('div', 'bp-oqv-note-row');
		ui.noteType = el('select', 'brikpanel-control bp-oqv-note-type');
		[['private', t.private_note], ['customer', t.note_customer]].forEach(([value, label]) => {
			const $o = el('option', '', label || '');
			$o.value = value;
			ui.noteType.append($o);
		});
		if (t.add_note) ui.noteType.setAttribute('aria-label', t.add_note);
		ui.noteAdd = el('button', 'brikpanel-btn brikpanel-btn--secondary bp-oqv-note-add', t.add || '');
		ui.noteAdd.type = 'submit';
		$noteRow.append(ui.noteType, ui.noteAdd);
		ui.noteHint = el('p', 'bp-oqv-hint', t.email_hint || '');
		ui.noteHint.hidden = true;
		ui.noteMsg = el('p', 'bp-oqv-msg');
		ui.noteMsg.setAttribute('role', 'alert');
		ui.noteMsg.hidden = true;
		ui.noteForm.append(ui.noteText, $noteRow, ui.noteHint, ui.noteMsg);
		ui.notes.append($notesTitle, ui.noteList, ui.notesMore, ui.noteForm);

		ui.error = el('div', 'bp-oqv-error');
		ui.error.setAttribute('role', 'alert');
		ui.error.hidden = true;
		ui.errorText = el('p', 'bp-oqv-error-text');
		ui.retry = el('button', 'brikpanel-btn brikpanel-btn--secondary bp-oqv-retry', t.try_again || '');
		ui.retry.type = 'button';
		ui.error.append(ui.errorText, ui.retry);

		ui.body.append(ui.error, ui.statusBox, ui.addresses, ui.customerNote, ui.items, ui.totals, ui.payment, ui.notes, ui.more);
		ui.foot = el('footer', 'bp-oqv-foot');
		ui.live = el('div', 'screen-reader-text');
		ui.live.setAttribute('aria-live', 'polite');
		ui.root.append(ui.head, ui.body, ui.foot, ui.live);
		document.body.append(ui.scrim, ui.root);

		ui.prev.addEventListener('click', () => step(-1));
		ui.next.addEventListener('click', () => step(1));
		ui.close.addEventListener('click', () => close());
		ui.scrim.addEventListener('click', () => close());
		ui.retry.addEventListener('click', () => {
			show(current); // back to the loading lines; the button goes with the error
			ui.root.focus({ preventScroll: true });
			load(current, { force: true });
		});
		ui.statusSelect.addEventListener('change', () => {
			ui.statusSave.disabled = ui.statusSelect.value === ui.statusSelect.dataset.current;
			ui.statusMsg.hidden = true;
		});
		ui.statusSave.addEventListener('click', saveStatus);
		ui.noteType.addEventListener('change', () => {
			ui.noteHint.hidden = ui.noteType.value !== 'customer';
			keepDraft();
		});
		ui.noteText.addEventListener('input', () => {
			ui.noteMsg.hidden = true;
			keepDraft();
		});
		ui.noteText.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
				event.preventDefault();
				addNote();
			}
		});
		ui.noteForm.addEventListener('submit', (event) => {
			event.preventDefault();
			addNote();
		});
		// Keys typed in the panel stay in it: the list's own shortcuts ("F"
		// opens the search, Escape closes it) must not act behind it.
		ui.root.addEventListener('keydown', (event) => {
			event.stopPropagation();
			if (event.key !== 'Escape' || event.defaultPrevented) return;
			if (document.querySelector('.select2-container--open, .flatpickr-calendar.open')) return;
			event.preventDefault();
			close();
		});
		return ui;
	}

	// ---- painting -----------------------------------------------------------
	// A copy of a list part for the panel: no Screen Options column class (it
	// would hide the copy with the column), no `hidden` it took from there, and
	// no `order-preview` (a click on it would go to WooCommerce's preview).
	const adopt = ($node) => {
		const $copy = $node.cloneNode(true);
		[$copy, ...$copy.querySelectorAll('[class]')].forEach(($n) => {
			[...$n.classList].forEach((c) => {
				if (c.indexOf('column-') === 0 || c === 'order-preview') $n.classList.remove(c);
			});
			$n.classList.remove('hidden');
		});
		$copy.removeAttribute('hidden');
		return $copy;
	};

	const skeleton = (lines) => {
		const $wrap = el('div', 'bp-oqv-skel-lines');
		$wrap.setAttribute('aria-hidden', 'true');
		for (let i = 0; i < lines; i++) $wrap.append(el('span', 'bp-oqv-skel'));
		return $wrap;
	};

	const pill = (slug, label) => {
		const $mark = el('mark', 'order-status status-' + String(slug || '').replace(/[^a-z0-9_-]/gi, ''));
		$mark.append(el('span', '', label || ''));
		return $mark;
	};

	// The detail markup of one order: the row's <template>, or what the
	// request sent for a list that prints none (Compact order list off).
	const fragmentOf = (id, data) => {
		const $row = rowOf(id);
		const $tpl = $row ? $row.querySelector('template.bp-order-detail-tpl') : null;
		if ($tpl) return $tpl.content.querySelector('.bp-od');
		if (data && typeof data.panel_html === 'string' && data.panel_html) {
			const $t = document.createElement('template');
			$t.innerHTML = data.panel_html;
			return $t.content.querySelector('.bp-od');
		}
		return null;
	};

	function paintHeader(id, data) {
		const $row = rowOf(id);
		let number = data && data.number ? data.number : '';
		if (!number && statusCfg && statusCfg.numbers && statusCfg.numbers[id]) number = String(statusCfg.numbers[id]);
		if (!number && $row) {
			const text = ($row.querySelector('.order-view strong')?.textContent || '').trim();
			const m = /^#\s*(\S+)/.exec(text);
			if (m) number = m[1];
		}
		ui.title.textContent = sprintf1(t.order_title, number || id);

		ui.pill.replaceChildren();
		if (data && data.status) {
			ui.pill.append(pill(data.status, data.status_label));
		} else if ($row) {
			const $mark = $row.querySelector('mark.order-status');
			if ($mark && !$mark.classList.contains('brikpanel-status-pending')) {
				const slug = ([...$mark.classList].find((c) => c.indexOf('status-') === 0) || '').slice(7);
				ui.pill.append(pill(slug, ($mark.textContent || '').trim()));
			}
		}

		// The row's date as the list writes it; the store's own format only
		// when the row has none, so the line does not change under the eye.
		const rowDate = (($row && $row.querySelector('.column-order_date time')?.textContent) || '').trim();
		ui.date.textContent = rowDate || (data && data.date ? data.date : '');
		ui.total.replaceChildren();
		if (data && data.total_html) {
			ui.total.innerHTML = data.total_html;
		} else if ($row) {
			const $cell = $row.querySelector('.column-order_total');
			const $amount = $cell ? ($cell.querySelector('ins .woocommerce-Price-amount') || $cell.querySelector('.woocommerce-Price-amount')) : null;
			if ($amount) ui.total.append($amount.cloneNode(true));
		}
	}

	function paintStatus(id, data) {
		if (ui.statusBox.hidden) return;
		let slug = data && data.status ? data.status : '';
		if (!slug) {
			const $mark = rowOf(id)?.querySelector('mark.order-status');
			const c = $mark ? [...$mark.classList].find((x) => x.indexOf('status-') === 0) : '';
			slug = c ? c.slice(7) : '';
		}
		const statuses = statusCfg.statuses || {};
		ui.statusSelect.replaceChildren();
		const keys = Object.keys(statuses);
		if (slug && !keys.includes('wc-' + slug)) {
			const $o = el('option', '', (data && data.status_label) || slug);
			$o.value = slug;
			ui.statusSelect.append($o);
		}
		keys.forEach((key) => {
			const $o = el('option', '', statuses[key]);
			$o.value = key.replace(/^wc-/, '');
			ui.statusSelect.append($o);
		});
		ui.statusSelect.value = slug;
		ui.statusSelect.dataset.current = slug;
		ui.statusSelect.disabled = !slug;
		ui.statusSave.disabled = true;
		ui.statusSave.textContent = t.save || '';
	}

	// Addresses, the customer's note and the buttons: the same parts as the
	// row's panel, so they read the same in both places.
	function paintFragment(id, $od) {
		ui.addresses.replaceChildren();
		ui.foot.replaceChildren();
		if (!$od) {
			// Nothing more is coming once the answer is here.
			if (ui.items.dataset.loaded) return;
			ui.addresses.append(skeleton(4));
			paintItems('', null);
			return;
		}
		const cols = [...$od.querySelectorAll(':scope > .bp-od-col')];
		const $billing = $od.querySelector(':scope > .bp-od-col-billing') || cols[0];
		const $ship = $od.querySelector(':scope > .bp-od-col-ship') || cols[1];
		[$billing, $ship].forEach(($col) => {
			if ($col) ui.addresses.append(adopt($col));
		});
		ui.addresses.querySelectorAll('.bp-od-col').forEach(($c) => $c.classList.add('bp-oqv-col'));

		const $note = $od.querySelector('.bp-od-note');
		if ($note && !ui.customerNote.dataset.full) {
			const $copy = $note.cloneNode(true);
			const $label = $copy.querySelector('.bp-od-label');
			if ($label) $label.remove();
			paintCustomerNote(($copy.textContent || '').trim(), false);
		}

		const $actions = $od.querySelector('.bp-od-actions');
		if ($actions) {
			$actions.querySelectorAll(':scope > a, :scope > button').forEach(($b) => {
				if ($b.classList.contains('order-preview')) return;
				const $copy = adopt($b);
				const primary = $copy.classList.contains('bp-od-btn-primary');
				$copy.classList.remove('bp-od-btn', 'bp-od-btn-primary', 'bp-od-btn-secondary');
				$copy.classList.add('brikpanel-btn', primary ? 'brikpanel-btn--primary' : 'brikpanel-btn--secondary', 'bp-oqv-action');
				ui.foot.append($copy);
			});
		}

		// The items as the row lists them, laid out as they will stay once
		// pictures and prices arrive.
		if (!ui.items.dataset.loaded) {
			const $col = $od.querySelector('.bp-od-col-items');
			const label = ($col?.querySelector(':scope > .bp-od-label')?.textContent || '').trim();
			const rows = !$col ? null : [...$col.querySelectorAll('.bp-od-items > li:not(.bp-od-more)')].map(($li) => {
				const $name = $li.querySelector('.bp-od-item');
				const $opts = $name ? $name.querySelector('.bp-od-options') : null;
				const options = $opts ? ($opts.textContent || '').trim() : '';
				let name = '';
				if ($name) {
					const $nameCopy = $name.cloneNode(true);
					$nameCopy.querySelector('.bp-od-options')?.remove();
					name = ($nameCopy.textContent || '').trim();
				}
				return { name, options: options ? [options] : [], qty: ($li.querySelector('.bp-od-qty')?.textContent || '').trim(), pending: true };
			});
			paintItems(label, rows);
		}
	}

	function paintCustomerNote(text, full) {
		ui.customerNote.replaceChildren();
		if (!text) {
			ui.customerNote.hidden = true;
			return;
		}
		ui.customerNote.hidden = false;
		ui.customerNote.append(el('h3', 'bp-oqv-label', t.customer_note || ''));
		const long = full && text.length > 280;
		const $text = el('p', 'bp-oqv-cnote-text', long ? text.slice(0, 280).trimEnd() + '…' : text);
		ui.customerNote.append($text);
		if (long) {
			const $toggle = el('button', 'bp-oqv-link', t.show_all || '');
			$toggle.type = 'button';
			$toggle.setAttribute('aria-expanded', 'false');
			$toggle.addEventListener('click', () => {
				const open = $toggle.getAttribute('aria-expanded') !== 'true';
				$text.textContent = open ? text : text.slice(0, 280).trimEnd() + '…';
				$toggle.textContent = open ? (t.show_less || '') : (t.show_all || '');
				$toggle.setAttribute('aria-expanded', String(open));
			});
			ui.customerNote.append($toggle);
		}
		if (full) ui.customerNote.dataset.full = '1';
	}

	// rows: null while they are not known yet; empty for an order without a
	// product line (a manual order with only a fee, an import), which says so
	// instead of looking as if it never finished loading.
	function paintItems(label, rows) {
		ui.items.replaceChildren();
		if (label) ui.items.append(el('h3', 'bp-oqv-label', label));
		if (!rows) {
			ui.items.append(skeleton(2));
			return;
		}
		if (!rows.length) {
			ui.items.append(el('p', 'bp-oqv-empty', t.no_items || ''));
			return;
		}
		const $ul = el('ul', 'bp-oqv-item-list');
		rows.forEach((item) => {
			const $li = el('li', 'bp-oqv-item' + (item.child ? ' is-child' : ''));
			const $thumb = el('span', 'bp-oqv-thumb');
			if (item.image && !noPicture.has(item.image)) {
				const $img = el('img');
				// Its file is gone, or the server refuses it: the box of a product
				// without a picture, not the browser's broken one.
				$img.addEventListener('error', () => {
					noPicture.add(item.image);
					$img.remove();
					$thumb.classList.add('brikpanel-no-image');
				}, { once: true });
				$img.alt = '';
				$img.width = 44;
				$img.height = 44;
				$img.loading = 'lazy';
				$img.src = item.image;
				$thumb.append($img);
			} else if (!item.pending) {
				// Not while the line is still loading: it may well have a picture.
				$thumb.classList.add('brikpanel-no-image');
			}
			const $text = el('div', 'bp-oqv-item-text');
			const $name = el('p', 'bp-oqv-item-name');
			$name.append(el('bdi', '', item.name || ''));
			$text.append($name);
			if (item.options && item.options.length) {
				const $opts = el('p', 'bp-oqv-item-meta');
				$opts.append(el('bdi', '', item.options.join(' · ')));
				$text.append($opts);
			}
			const $sku = el('p', 'bp-oqv-item-sku');
			if (item.sku_html) {
				const $bdi = el('bdi');
				$bdi.innerHTML = item.sku_html;
				$sku.append($bdi);
			} else if (item.pending) {
				$sku.append(el('span', 'bp-oqv-skel is-short'));
			}
			if ($sku.childNodes.length) $text.append($sku);
			if (item.refund) $text.append(el('p', 'bp-oqv-item-meta', item.refund));
			const $num = el('div', 'bp-oqv-item-num');
			const $qty = el('span', 'bp-oqv-qty', item.qty || '');
			const $unit = el('span', 'bp-oqv-unit');
			const $line = el('strong', 'bp-oqv-line');
			if (item.pending) {
				$unit.append(el('span', 'bp-oqv-skel is-short'));
				$line.append(el('span', 'bp-oqv-skel is-short'));
			} else {
				$unit.innerHTML = item.unit_html || '';
				$line.innerHTML = item.total_html || '';
			}
			const $each = el('span', 'bp-oqv-each');
			$each.append($qty, $unit);
			$num.append($line, $each);
			$li.append($thumb, $text, $num);
			$ul.append($li);
		});
		ui.items.append($ul);
	}

	function paintTotals(rows) {
		ui.totals.replaceChildren();
		if (!rows) {
			ui.totals.append(skeleton(3));
			return;
		}
		const $dl = el('dl', 'bp-oqv-total-list');
		rows.forEach((row) => {
			const $row = el('div', 'bp-oqv-total-row' + (row.total ? ' is-total' : ''));
			const $dt = el('dt', '', row.label || '');
			if (row.note_html) {
				const $note = el('span', 'bp-oqv-total-note');
				$note.innerHTML = row.note_html;
				$dt.append($note);
			}
			const $dd = el('dd');
			$dd.innerHTML = row.value_html || '';
			$row.append($dt, $dd);
			$dl.append($row);
		});
		ui.totals.append($dl);
	}

	function paintPayment(payment) {
		ui.payment.replaceChildren();
		const lines = [];
		if (payment && payment.method) lines.push(document.createTextNode(payment.method));
		if (payment && payment.transaction) {
			const $tx = el('span', 'bp-oqv-tx');
			$tx.append(el('span', 'bp-oqv-tx-label', t.transaction || ''), document.createTextNode(' '));
			if (payment.transaction_url) {
				const $a = el('a', '', payment.transaction);
				$a.href = payment.transaction_url;
				$a.target = '_blank';
				$a.rel = 'noopener noreferrer';
				$tx.append($a);
			} else {
				$tx.append(el('bdi', '', payment.transaction));
			}
			lines.push($tx);
		}
		if (payment && payment.paid) lines.push(document.createTextNode(payment.paid));
		ui.payment.hidden = !lines.length;
		if (!lines.length) return;
		ui.payment.append(el('h3', 'bp-oqv-label', t.payment || ''));
		lines.forEach(($line) => {
			const $p = el('p', 'bp-oqv-line-text');
			$p.append($line);
			ui.payment.append($p);
		});
	}

	function paintNotes(data) {
		ui.noteList.replaceChildren();
		if (!data) {
			ui.noteList.append(skeleton(2));
			ui.notesMore.hidden = true;
			return;
		}
		const notes = Array.isArray(data.notes) ? data.notes : [];
		if (!notes.length) ui.noteList.append(el('li', 'bp-oqv-note is-empty', t.no_notes || ''));
		notes.forEach((note) => {
			const $li = el('li', 'bp-oqv-note' + (note.customer ? ' is-customer' : '') + (note.system ? ' is-system' : ''));
			const $text = el('div', 'bp-oqv-note-body');
			$text.innerHTML = note.html || '';
			const $meta = el('p', 'bp-oqv-note-meta', note.meta || '');
			if (note.customer && t.sent) $meta.append(el('span', 'bp-oqv-note-badge', t.sent));
			$li.append($text, $meta);
			ui.noteList.append($li);
		});
		ui.notesMore.hidden = !data.notes_more || !data.edit_url;
		if (data.edit_url) ui.notesMore.href = data.edit_url;
	}

	function paintMore(groups) {
		ui.more.replaceChildren();
		const list = Array.isArray(groups) ? groups : [];
		ui.more.hidden = !list.length;
		list.forEach((group) => {
			const $group = el('div', 'bp-oqv-more-group');
			$group.setAttribute('role', 'group');
			if (group.label) {
				$group.setAttribute('aria-label', group.label);
				$group.append(el('h3', 'bp-oqv-label', group.label));
			}
			const $buttons = el('div', 'bp-oqv-more-buttons');
			(group.items || []).forEach((item) => {
				const $a = el('a', 'brikpanel-btn brikpanel-btn--secondary bp-oqv-ext', item.name || '');
				$a.href = item.url;
				if (item.title) $a.title = item.title;
				if (item.action) $a.classList.add('wc-action-button-' + item.action);
				if (item.mark_status) {
					$a.addEventListener('click', (event) => {
						event.preventDefault();
						markStatus(current, item, $a);
					});
				}
				$buttons.append($a);
			});
			$group.append($buttons);
			ui.more.append($group);
		});
	}

	function render(id, data) {
		paintHeader(id, data);
		paintStatus(id, data);
		ui.items.dataset.loaded = '1';
		paintFragment(id, fragmentOf(id, data));
		paintItems(data.items_label || '', (data.items || []).map((item) => ({ ...item, pending: false })));
		if (data.customer_note) paintCustomerNote(data.customer_note, true);
		else paintCustomerNote('', true);
		paintTotals(Array.isArray(data.totals) ? data.totals : []);
		paintPayment(data.payment || null);
		paintNotes(data);
		paintMore(data.actions);
		if (typeof data.tracking_html === 'string' && data.tracking_html) {
			const $t = document.createElement('template');
			$t.innerHTML = data.tracking_html;
			const $fresh = $t.content.querySelector('.bp-od-track');
			const $old = ui.foot.querySelector('.bp-od-track');
			if ($fresh) {
				const $copy = adopt($fresh);
				$copy.classList.remove('bp-od-btn', 'bp-od-btn-primary', 'bp-od-btn-secondary');
				$copy.classList.add('brikpanel-btn', 'brikpanel-btn--secondary', 'bp-oqv-action');
				if ($old) $old.replaceWith($copy);
				else ui.foot.append($copy);
			}
		}
		if (data.whatsapp) {
			document.dispatchEvent(new CustomEvent('brikpanel:order-whatsapp', {
				detail: { orderId: id, url: data.whatsapp, followup: !!data.whatsapp_followup },
			}));
		}
		ui.error.hidden = true;
		ui.root.removeAttribute('aria-busy');
	}

	// ---- loading --------------------------------------------------------------
	const post = (data) => {
		const body = new URLSearchParams();
		Object.keys(data).forEach((key) => body.append(key, data[key] == null ? '' : String(data[key])));
		return fetch(cfg.ajax_url, { method: 'POST', credentials: 'same-origin', body })
			.then((response) => response.json().catch(() => null).then((json) => {
				if (json && json.success) return json.data;
				const error = new Error((json && json.data && json.data.message) || (response.status === 403 ? (t.session || '') : (t.error || '')));
				error.code = json && json.data ? json.data.code : '';
				throw error;
			}));
	};

	function fresh(id) {
		const hit = cache.get(id);
		if (!hit || Date.now() - hit.at > TTL) return null;
		// A status changed on the row's badge since: the copy is stale.
		const $mark = rowOf(id)?.querySelector('mark.order-status');
		if ($mark && hit.data.status && !$mark.classList.contains('status-' + hit.data.status) && !$mark.classList.contains('brikpanel-status-pending')) return null;
		return hit.data;
	}

	function load(id, { force = false, quiet = false } = {}) {
		window.clearTimeout(loadTimer);
		const mine = ++seq;
		if (!force) {
			const hit = fresh(id);
			if (hit) {
				render(id, hit);
				return Promise.resolve(hit);
			}
		} else {
			cache.delete(id);
		}
		if (!quiet) ui.root.setAttribute('aria-busy', 'true');
		let request = inflight.get(id);
		if (!request || force) {
			request = post({ action: 'brikpanel_order_quick_view', nonce: cfg.nonce, order_id: id, panel: fragmentOf(id, null) ? '0' : '1' })
				.then((data) => {
					cache.set(id, { data, at: Date.now() });
					return data;
				})
				.finally(() => inflight.delete(id));
			inflight.set(id, request);
		}
		return request.then((data) => {
			if (mine === seq && current === id && isOpen) render(id, data);
			return data;
		}).catch((error) => {
			if (mine !== seq || current !== id) return null;
			ui.root.removeAttribute('aria-busy');
			if (quiet) return null;
			// The server's own words when it refused (session, Trash, not found);
			// the general one when the request did not get through.
			ui.errorText.textContent = (error && error.code && error.message) ? error.message : (t.load_error || '');
			ui.error.hidden = false;
			// Nothing is on its way any more: no line may keep looking like it.
			ui.body.querySelectorAll('.bp-oqv-skel-lines, .bp-oqv-skel').forEach(($s) => $s.remove());
			return null;
		});
	}

	// ---- showing an order -------------------------------------------------------
	function show(id) {
		current = id;
		ui.items.dataset.loaded = '';
		ui.customerNote.dataset.full = '';
		ui.error.hidden = true;
		ui.statusMsg.hidden = true;
		ui.noteMsg.hidden = true;
		const hit = fresh(id);
		paintHeader(id, hit);
		paintStatus(id, hit);
		paintCustomerNote('', false);
		paintFragment(id, fragmentOf(id, hit));
		if (!hit) {
			paintTotals(null);
			ui.payment.hidden = true;
			paintNotes(null);
			ui.more.hidden = true;
		}
		const draft = drafts.get(id) || { text: '', type: 'private' };
		ui.noteText.value = draft.text;
		ui.noteType.value = draft.type;
		ui.noteHint.hidden = draft.type !== 'customer';
		ui.notes.hidden = false;
		syncNav();
		$list.querySelectorAll('.bp-oqv-current').forEach(($r) => $r.classList.remove('bp-oqv-current'));
		rowOf(id)?.classList.add('bp-oqv-current');
		if (hit) {
			render(id, hit);
		} else {
			ui.root.setAttribute('aria-busy', 'true');
		}
	}

	function syncNav() {
		const ids = entries();
		const at = ids.indexOf(current);
		ui.prev.disabled = at <= 0;
		ui.next.disabled = at < 0 || at >= ids.length - 1;
	}

	function step(direction) {
		const ids = entries();
		const at = ids.indexOf(current);
		const id = ids[at + direction];
		if (!id) return;
		show(id);
		// At the end of the list the button just pressed turns off: focus stays in the panel.
		if ((direction < 0 ? ui.prev : ui.next).disabled) ui.root.focus();
		ui.live.textContent = ui.title.textContent;
		// Walking quickly through the list asks only for the order it stops on.
		window.clearTimeout(loadTimer);
		if (!fresh(id)) loadTimer = window.setTimeout(() => load(id), 120);
	}

	// ---- opening and closing ----------------------------------------------------
	const KEEP = '[data-bp-sheet-keep], dialog, .brikpanel-tip, .select2-container, .flatpickr-calendar, script, style, link, template, noscript';

	// The page behind the panel does not scroll. The shared part
	// (front-end/shared/brikpanel-scroll-strip.js) keeps the room of its
	// scrollbar, so nothing moves sideways; told at once, because the panel is
	// laid out right after.
	function holdPage() {
		const $html = document.documentElement;
		lockedScroll = !$html.classList.contains('brikpanel-modal-lock');
		if (!lockedScroll) return;
		$html.classList.add('brikpanel-modal-lock');
		window.brikpanelScrollLock?.sync();
	}
	function letPageGo() {
		if (!lockedScroll) return;
		lockedScroll = false;
		document.documentElement.classList.remove('brikpanel-modal-lock');
		window.brikpanelScrollLock?.sync();
	}

	function open(id, $opener) {
		build();
		opener = $opener || opener;
		show(id);
		if (!fresh(id)) load(id);
		if (isOpen) return;
		isOpen = true;
		if (phone.matches && !sheet) loadSheet();
		if (phone.matches && sheet) {
			ui.root.inert = false;
			sheet.open();
			return;
		}
		ui.scrim.hidden = false;
		ui.root.inert = false;
		inerted = [...document.body.children].filter(($n) => $n !== ui.root && $n !== ui.scrim && !$n.inert && !$n.matches(KEEP));
		inerted.forEach(($n) => {
			$n.inert = true;
		});
		holdPage();
		if (window.brikpanelOverflow && window.brikpanelOverflow.close) window.brikpanelOverflow.close(null);
		// Focus once it is visible: a hidden element takes none.
		const reveal = () => {
			if (!isOpen) return;
			ui.root.classList.add('is-open');
			ui.scrim.classList.add('is-open');
			ui.root.focus({ preventScroll: true });
		};
		void ui.root.offsetWidth; // laid out closed first, so it slides in
		if (reduced.matches) reveal();
		else window.requestAnimationFrame(reveal);
	}

	function close() {
		if (!isOpen) return;
		isOpen = false;
		window.clearTimeout(loadTimer);
		seq++;
		$list.querySelectorAll('.bp-oqv-current').forEach(($r) => $r.classList.remove('bp-oqv-current'));
		if (sheet && sheet.isOpen()) {
			sheet.close();
		}
		ui.root.classList.remove('is-open');
		ui.scrim.classList.remove('is-open');
		ui.scrim.hidden = true;
		ui.root.inert = true;
		inerted.forEach(($n) => {
			$n.inert = false;
		});
		inerted = [];
		letPageGo();
		returnFocus();
	}

	// Back to where the panel was opened from, or to the order it ended on.
	function returnFocus() {
		const $row = rowOf(current);
		const visible = ($n) => !!($n && $n.isConnected && $n.getClientRects().length);
		const candidates = [];
		if (opener && $row && $row.contains(opener)) candidates.push(opener);
		if ($row) {
			candidates.push(
				...$row.querySelectorAll('a.order-preview'),
				document.getElementById('bp-order-detail-' + current)?.querySelector('.order-preview'),
				$row.querySelector('.bp-order-toggle'),
				$row.querySelector('.order-view')
			);
		}
		candidates.push(opener);
		const $to = candidates.find(visible);
		if ($to) $to.focus({ preventScroll: false });
	}

	// ---- phone sheet --------------------------------------------------------------
	function loadSheet() {
		if (window.brikpanelSheet) {
			attachSheet();
			return Promise.resolve(window.brikpanelSheet);
		}
		if (sheetLoading || !cfg.sheet || !cfg.sheet.js) return sheetLoading;
		if (!window.brikpanelSheetL10n && cfg.sheet.l10n) window.brikpanelSheetL10n = cfg.sheet.l10n;
		const add = (tag, attrs) => new Promise((resolve, reject) => {
			const $n = document.createElement(tag);
			Object.keys(attrs).forEach((key) => $n.setAttribute(key, attrs[key]));
			$n.addEventListener('load', resolve);
			$n.addEventListener('error', reject);
			document.head.append($n);
		});
		const parts = [add('script', { src: cfg.sheet.js, async: '' })];
		if (cfg.sheet.css) parts.push(add('link', { rel: 'stylesheet', href: cfg.sheet.css }));
		// The sheet's page slide must not play when Back returns to this list.
		window.addEventListener('pagereveal', (event) => {
			if (event.viewTransition && phone.matches) event.viewTransition.skipTransition();
		});
		sheetLoading = Promise.all(parts).then(() => {
			attachSheet();
			return window.brikpanelSheet || null;
		}).catch(() => null);
		return sheetLoading;
	}

	function attachSheet() {
		if (sheet || !window.brikpanelSheet || !window.brikpanelSheet.attach) return;
		build();
		sheet = window.brikpanelSheet.attach(ui.root, {
			dragHandles: [ui.head],
			onRequestClose: () => {
				close();
				return false;
			},
		});
	}

	// ---- status -----------------------------------------------------------------
	function saveStatus() {
		const id = current;
		const slug = ui.statusSelect.value;
		if (!statusCfg || !slug || slug === ui.statusSelect.dataset.current) return;
		ui.statusSave.disabled = true;
		ui.statusSelect.disabled = true;
		ui.statusSave.textContent = t.saving || '';
		ui.statusMsg.hidden = true;
		const body = new URLSearchParams({ action: 'brikpanel_change_order_status', _ajax_nonce: statusCfg.nonce, order_id: String(id), new_status: slug });
		fetch(statusCfg.ajax_url || cfg.ajax_url, { method: 'POST', credentials: 'same-origin', body })
			.then((response) => response.json().catch(() => null).then((json) => {
				if (!json || !json.success) throw new Error((json && json.data && json.data.message) || (response.status === 403 ? (t.session || '') : (t.error || '')));
				return json.data;
			}))
			.then((data) => {
				statusChanged(id, data.status || slug, data.label || '');
				if (data.whatsapp) {
					document.dispatchEvent(new CustomEvent('brikpanel:order-whatsapp', {
						detail: { orderId: id, url: data.whatsapp, followup: !!data.whatsapp_followup },
					}));
				}
				ui.live.textContent = t.status_updated || '';
			})
			.catch((error) => {
				if (current !== id) return;
				ui.statusSelect.disabled = false;
				ui.statusSelect.value = ui.statusSelect.dataset.current;
				ui.statusSave.textContent = t.save || '';
				ui.statusMsg.textContent = (error && error.message) || t.error || '';
				ui.statusMsg.hidden = false;
			});
	}

	// The status moved (here, or by a plugin's button below): the row's badge
	// follows, and the panel asks again for the note the change left.
	function statusChanged(id, slug, label) {
		cache.delete(id);
		document.dispatchEvent(new CustomEvent('brikpanel:order-status-changed', { detail: { orderId: id, slug, label } }));
		if (current === id && isOpen) {
			ui.statusSelect.disabled = false;
			load(id, { force: true, quiet: true });
		}
	}

	// A WooCommerce "mark status" link a plugin added (Advanced Shipment
	// Tracking's "Delivered"): the same address, without leaving the page.
	function markStatus(id, item, $a) {
		$a.setAttribute('aria-disabled', 'true');
		fetch(item.url, { credentials: 'same-origin', redirect: 'manual' })
			.then(() => load(id, { force: true, quiet: true }))
			.then((data) => {
				if (!data || data.status !== item.mark_status) throw new Error('');
				statusChanged(id, data.status, data.status_label || '');
				ui.live.textContent = t.status_updated || '';
			})
			.catch(() => {
				window.location.assign(item.url);
			});
	}

	// ---- notes ------------------------------------------------------------------
	function keepDraft() {
		if (current) drafts.set(current, { text: ui.noteText.value, type: ui.noteType.value });
	}

	function addNote() {
		const id = current;
		const text = ui.noteText.value.trim();
		if (!text) {
			ui.noteMsg.textContent = t.note_empty || '';
			ui.noteMsg.hidden = false;
			ui.noteText.focus();
			return;
		}
		if (ui.noteAdd.disabled) return;
		ui.noteAdd.disabled = true;
		ui.noteAdd.textContent = t.adding || '';
		ui.noteMsg.hidden = true;
		post({ action: 'brikpanel_order_quick_note', nonce: cfg.note_nonce, order_id: id, note: text, type: ui.noteType.value, panel: fragmentOf(id, null) ? '0' : '1' })
			.then((data) => {
				cache.set(id, { data, at: Date.now() });
				drafts.delete(id);
				if (current !== id) return;
				ui.noteText.value = '';
				ui.noteType.value = 'private';
				ui.noteHint.hidden = true;
				render(id, data);
				ui.live.textContent = t.note_added || '';
			})
			.catch((error) => {
				if (current !== id) return;
				ui.noteMsg.textContent = (error && error.message) || t.error || '';
				ui.noteMsg.hidden = false;
			})
			.finally(() => {
				ui.noteAdd.disabled = false;
				ui.noteAdd.textContent = t.add || '';
			});
	}

	// ---- hooks ------------------------------------------------------------------
	document.addEventListener('click', (event) => {
		const $button = event.target && event.target.closest ? event.target.closest('.order-preview[data-order-id]') : null;
		if (!$button || !$list.contains($button) || event.defaultPrevented) return;
		const id = parseInt($button.getAttribute('data-order-id'), 10);
		if (!id) return;
		try {
			open(id, $button);
		} catch (error) {
			console.error(error);
			return; // WooCommerce's preview opens instead
		}
		event.preventDefault();
		event.stopPropagation();
	}, true);

	// On a phone the sheet part comes with the first tap in the list.
	$list.addEventListener('pointerdown', () => {
		if (phone.matches && !sheet) loadSheet();
	}, { passive: true });

	document.addEventListener('brikpanel:order-status-changed', (event) => {
		const id = parseInt(event.detail && event.detail.orderId, 10);
		if (id) cache.delete(id);
	});
	document.addEventListener('brikpanel:order-tracking-saved', (event) => {
		const id = parseInt(event.detail && event.detail.orderId, 10);
		if (!id) return;
		cache.delete(id);
		if (isOpen && current === id) load(id, { force: true, quiet: true });
	});
	window.addEventListener('pageshow', (event) => {
		if (event.persisted) cache.clear();
	});
	// Escape with the focus outside the panel (on the page behind, which is
	// inert, so on <body>): the panel's own handler cannot hear it there.
	document.addEventListener('keydown', (event) => {
		if (!isOpen || event.key !== 'Escape' || event.defaultPrevented) return;
		if (ui.root.contains(event.target) || (event.target.closest && event.target.closest('dialog'))) return;
		if (document.querySelector('.select2-container--open, .flatpickr-calendar.open, dialog[open]')) return;
		if (sheet && sheet.isOpen()) return;
		event.preventDefault();
		close();
	});
	// Crossing to a wide screen while the sheet is open: the sheet closes
	// itself; the panel follows.
	phone.addEventListener('change', () => {
		if (isOpen && sheet && !sheet.isOpen()) close();
	});
}

/**
 * Show how many orders a search found, next to the search field.
 *
 * BrikPanel hides the top pagination, so WordPress's own count ("15 items")
 * would only be at the bottom of the list, where it is easy to miss. The text
 * is WordPress's, already translated with its plural rules in every language,
 * so nothing is parsed or rebuilt here: the English "N results" this replaced
 * was never translated and read "1,245 result" past a thousand.
 *
 * @returns void
 */
function brikpanelListTableSearchResultCount() {
	const params = new URLSearchParams(window.location.search);
	// Only after a search: every filter submit sends an empty "s" too.
	if ((params.get('s') || '').trim() === '') {
		return;
	}

	// A search that found nothing says so in the list itself (WordPress's
	// "0 items" is not translated in every language).
	if (!document.querySelector('#the-list > tr:not(.no-items)')) {
		return;
	}

	// The top bar is hidden (brikpanelPagination()) but always printed; the
	// bottom one is missing on an empty list and hidden on a single page.
	const $count = document.querySelector('.tablenav.top .displaying-num') || document.querySelector('.displaying-num');
	const text = ($count?.textContent || '').trim();
	if (!text) {
		return;
	}

	const searchInput =
		document.querySelector('#orders-search-input-search-input')
		|| document.querySelector('#post-search-input');
	if (!searchInput) {
		return;
	}

	searchInput.insertAdjacentElement('afterend', makeElement('span', { class: 'brikpanel-search-count' }, { textContent: text }));
}

// Last in the file: every constant above is set by now (brikpanelOrdersBoot()).
if (document.readyState !== 'loading' || document.getElementById('wpfooter')) {
	brikpanelOrdersBoot();
} else {
	document.addEventListener('DOMContentLoaded', brikpanelOrdersBoot);
}
