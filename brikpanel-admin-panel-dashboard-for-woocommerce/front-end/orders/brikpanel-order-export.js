/**
 * BrikPanel - the orders list's Export window (Excel / CSV).
 *
 * The title row asks for the button (brikpanelPageHeader() in
 * brikpanel-orders.js calls window.brikpanelOrderExport.button() before the
 * page is shown, so the row never jumps). The window picks the orders (the
 * ticked ones, or the whole list as it is filtered now) and the file type,
 * then:
 *   1. posts to the list's own address, which reads the list with all its
 *      filters and starts a job (front-end/orders/brikpanel-order-export.php);
 *   2. asks admin-ajax for steps until the file is ready, showing the count;
 *   3. downloads it through admin-post with a hidden download link, so the
 *      page is never left.
 * Every sentence comes from brikpanelOrderExportConfig.i18n (PHP); numbers are
 * written by window.brikpanelFormat.
 */
(function (window, document) {
	'use strict';

	var C = window.brikpanelOrderExportConfig;
	if (!C || window.brikpanelOrderExport) {
		return;
	}
	var t = C.i18n || {};
	var F = window.brikpanelFormat || null;
	var FORMAT_KEY = 'brikpanelOrderExportFormat';
	var RETRIES = 2;

	var ICON = '<svg class="bp-oexp-open__icon" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M10 3.5v9"/><path d="m6.25 9 3.75 3.75L13.75 9"/><path d="M4 15.5h12"/></svg>';
	var CLOSE = '<svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';

	function number(n) {
		return F ? F.number(n) : String(n);
	}

	function count(msg, n) {
		return F ? F.count(msg, n) : String(n);
	}

	// "412 of 1,234 orders": the plural follows the total.
	function progressText(done, total) {
		if (!F) {
			return String(done) + ' / ' + String(total);
		}
		return F.format(F.plural(t.progress, total), [F.number(done), F.number(total)]);
	}

	function make(tag, attrs, text) {
		var el = document.createElement(tag);
		Object.keys(attrs || {}).forEach(function (name) {
			var value = attrs[name];
			if (value === true) {
				el.setAttribute(name, '');
			} else if (value !== false && value != null) {
				el.setAttribute(name, String(value));
			}
		});
		if (text != null) {
			el.textContent = text;
		}
		return el;
	}

	function readFormat() {
		try {
			var saved = window.localStorage.getItem(FORMAT_KEY);
			return saved === 'csv' || saved === 'xlsx' || saved === 'csv_lines' ? saved : '';
		} catch (e) {
			return '';
		}
	}

	function saveFormat(format) {
		try {
			window.localStorage.setItem(FORMAT_KEY, format);
		} catch (e) {
			// A private window: the choice is only not remembered.
		}
	}

	// Ticked rows, in the list's order (HPOS: id[], posts storage: post[]).
	function selectedIds() {
		var boxes = document.querySelectorAll('#the-list .check-column input[name="id[]"]:checked, #the-list .check-column input[name="post[]"]:checked');
		var ids = [];
		Array.prototype.forEach.call(boxes, function (box) {
			var id = parseInt(box.value, 10);
			if (id > 0 && ids.indexOf(id) === -1) {
				ids.push(id);
			}
		});
		return ids;
	}

	// The list's own address, without what would make WordPress or WooCommerce
	// treat the start request as a bulk action. The other parts are kept byte
	// for byte: WooCommerce redirects a list address whose query is not written
	// the way it writes it (a raw "@", a "*" left unencoded), and a redirected
	// POST comes back as the list page instead of the job.
	var DROP = ['action', 'action2', '_wpnonce', '_wp_http_referer', 'paged', 'filter_action'];
	function listUrl() {
		var href = window.location.href.split('#')[0];
		var q = href.indexOf('?');
		if (q === -1) {
			return href;
		}
		var parts = href.slice(q + 1).split('&').filter(function (part) {
			var key = part.split('=')[0];
			try {
				key = decodeURIComponent(key.replace(/\+/g, ' '));
			} catch (e) {
				// A malformed escape: keep the part as it is.
			}
			return part !== '' && DROP.indexOf(key) === -1;
		});
		return href.slice(0, q) + (parts.length ? '?' + parts.join('&') : '');
	}

	var $dialog = null;
	var ui = {};
	var busy = false;
	var job = '';
	var run = 0;
	var opener = null;

	function onBeforeUnload(event) {
		event.preventDefault();
		event.returnValue = '';
	}

	function setBusy(on) {
		busy = on;
		ui.close.hidden = on;
		ui.submit.hidden = on;
		ui.form.setAttribute('aria-busy', on ? 'true' : 'false');
		if (on) {
			window.addEventListener('beforeunload', onBeforeUnload);
		} else {
			window.removeEventListener('beforeunload', onBeforeUnload);
		}
	}

	function showError(message) {
		ui.error.textContent = message || '';
		ui.error.hidden = !message;
	}

	function showChoices() {
		ui.choose.hidden = false;
		ui.progress.hidden = true;
	}

	function showProgress(done, total, status) {
		ui.choose.hidden = true;
		ui.progress.hidden = false;
		var known = total > 0;
		ui.bar.classList.toggle('is-waiting', !known);
		var pct = known ? Math.round((done / total) * 100) : 0;
		ui.fill.style.width = known ? pct + '%' : '';
		if (known) {
			ui.bar.setAttribute('aria-valuenow', String(pct));
			ui.bar.setAttribute('aria-valuetext', progressText(done, total));
		} else {
			ui.bar.removeAttribute('aria-valuenow');
			ui.bar.removeAttribute('aria-valuetext');
		}
		ui.count.textContent = known ? progressText(done, total) : '';
		ui.count.hidden = !known;
		ui.status.textContent = status || '';
		ui.status.hidden = !status;
	}

	function lockScroll(on) {
		var html = document.documentElement;
		if (on) {
			html.classList.add('brikpanel-modal-lock');
		} else if (!document.querySelector('.wc-backbone-modal')) {
			// The order preview (WooCommerce's modal) may hold the same lock.
			html.classList.remove('brikpanel-modal-lock');
		}
	}

	function build() {
		$dialog = make('dialog', { class: 'bp-oexp', 'aria-labelledby': 'bp-oexp-title' });
		ui.form = make('form', { class: 'bp-oexp__form', novalidate: true });

		var head = make('div', { class: 'bp-oexp__head' });
		head.appendChild(make('h2', { class: 'bp-oexp__title', id: 'bp-oexp-title' }, t.title || ''));
		ui.close = make('button', { type: 'button', class: 'bp-oexp__close', 'aria-label': t.close || '', title: t.close || '' });
		ui.close.innerHTML = CLOSE;
		head.appendChild(ui.close);

		var body = make('div', { class: 'bp-oexp__body' });

		// The two questions.
		ui.choose = make('div', { class: 'bp-oexp__choose' });

		var scope = make('fieldset', { class: 'bp-oexp__group' });
		scope.appendChild(make('legend', { class: 'bp-oexp__legend' }, t.orders || ''));
		ui.selected = option('scope', 'selected');
		ui.list = option('scope', 'list');
		// The list's status tab: the export takes the list's orders, so the
		// status is picked there and named here.
		ui.listStatus = make('span', { class: 'bp-oexp__hint', hidden: true });
		ui.list.text.appendChild(ui.listStatus);
		scope.appendChild(ui.selected.label);
		scope.appendChild(ui.list.label);
		scope.addEventListener('change', updateDates);

		// The date range, on top of the list's own filters.
		ui.dateGroup = make('fieldset', { class: 'bp-oexp__group' });
		ui.dateGroup.appendChild(make('legend', { class: 'bp-oexp__legend', id: 'bp-oexp-date' }, t.date || ''));
		ui.range = make('select', { class: 'brikpanel-control bp-oexp__select', id: 'bp-oexp-range', 'aria-labelledby': 'bp-oexp-date' });
		[
			['', t.any_date], ['today', t.today], ['yesterday', t.yesterday], ['last_7_days', t.last_7],
			['last_30_days', t.last_30], ['this_month', t.this_month], ['last_month', t.last_month], ['custom', t.custom]
		].forEach(function (pair) {
			ui.range.appendChild(make('option', { value: pair[0] }, pair[1] || ''));
		});
		ui.range.addEventListener('change', updateDates);
		ui.dateGroup.appendChild(ui.range);
		ui.dates = make('div', { class: 'bp-oexp__dates', hidden: true });
		ui.from = dateField('bp-oexp-from', t.from);
		ui.to = dateField('bp-oexp-to', t.to);
		ui.dates.appendChild(ui.from.wrap);
		ui.dates.appendChild(ui.to.wrap);
		ui.dateGroup.appendChild(ui.dates);

		var type = make('fieldset', { class: 'bp-oexp__group' });
		type.appendChild(make('legend', { class: 'bp-oexp__legend' }, t.file_type || ''));
		ui.xlsx = option('format', 'xlsx', t.xlsx, t.xlsx_hint);
		ui.csv = option('format', 'csv', t.csv, t.csv_hint);
		ui.lines = option('format', 'csv_lines', t.csv_lines, t.csv_lines_hint);
		type.appendChild(ui.xlsx.label);
		type.appendChild(ui.csv.label);
		type.appendChild(ui.lines.label);
		ui.noZip = make('p', { class: 'bp-oexp__note', hidden: true }, t.no_zip || '');
		type.appendChild(ui.noZip);
		type.addEventListener('change', updateColumns);

		// The columns, folded: most exports keep every column.
		var offer = C.columns || {};
		ui.cols = make('details', { class: 'bp-oexp__cols' });
		var summary = make('summary', { class: 'bp-oexp__cols-summary' });
		summary.appendChild(make('span', { class: 'bp-oexp__cols-title' }, t.columns || ''));
		ui.colsCount = make('span', { class: 'bp-oexp__cols-count' });
		summary.appendChild(ui.colsCount);
		ui.cols.appendChild(summary);
		var colsBody = make('div', { class: 'bp-oexp__cols-body' });
		ui.groups = {
			order: columnGroup('order', t.cols_order, offer.order),
			line: columnGroup('line', t.cols_line, offer.line)
		};
		colsBody.appendChild(ui.groups.order.box);
		colsBody.appendChild(ui.groups.line.box);
		ui.cols.appendChild(colsBody);
		ui.colsEmpty = make('p', { class: 'bp-oexp__cols-empty', role: 'alert', hidden: true }, t.cols_empty || '');

		ui.choose.appendChild(scope);
		ui.choose.appendChild(ui.dateGroup);
		ui.choose.appendChild(type);
		ui.choose.appendChild(ui.cols);
		ui.choose.appendChild(ui.colsEmpty);

		// The progress, in the same place.
		ui.progress = make('div', { class: 'bp-oexp__progress', hidden: true });
		ui.bar = make('div', { class: 'bp-oexp__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-labelledby': 'bp-oexp-title' });
		ui.fill = make('span', { class: 'bp-oexp__fill' });
		ui.bar.appendChild(ui.fill);
		ui.count = make('p', { class: 'bp-oexp__count', 'aria-live': 'polite' });
		ui.status = make('p', { class: 'bp-oexp__status' });
		ui.progress.appendChild(ui.bar);
		ui.progress.appendChild(ui.count);
		ui.progress.appendChild(ui.status);

		ui.error = make('p', { class: 'bp-oexp__error', role: 'alert', hidden: true });

		body.appendChild(ui.choose);
		body.appendChild(ui.progress);
		body.appendChild(ui.error);

		var foot = make('div', { class: 'bp-oexp__foot' });
		ui.cancel = make('button', { type: 'button', class: 'brikpanel-btn brikpanel-btn--secondary bp-oexp__btn' }, t.cancel || '');
		ui.submit = make('button', { type: 'submit', class: 'brikpanel-btn brikpanel-btn--primary bp-oexp__btn' }, t.export || '');
		foot.appendChild(ui.cancel);
		foot.appendChild(ui.submit);

		ui.form.appendChild(head);
		ui.form.appendChild(body);
		ui.form.appendChild(foot);
		$dialog.appendChild(ui.form);
		// Outside the list: its row clicks and phone card taps stay out.
		document.body.appendChild($dialog);

		// Keys typed in the window are the window's: the orders page's own
		// shortcuts ("F" for search) listen on the document. Tab goes round
		// inside the window.
		$dialog.addEventListener('keydown', function (event) {
			event.stopPropagation();
			if (event.key !== 'Tab') {
				return;
			}
			var stops = Array.prototype.filter.call($dialog.querySelectorAll('button, input, select, summary'), function (el) {
				return !el.disabled && el.getClientRects().length && (el.type !== 'radio' || el.checked);
			});
			if (!stops.length) {
				return;
			}
			var first = stops[0];
			var last = stops[stops.length - 1];
			if (event.shiftKey && document.activeElement === first) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && document.activeElement === last) {
				event.preventDefault();
				first.focus();
			}
		});
		// Escape closes the window, except while a file is being written:
		// Cancel says what happens to it.
		$dialog.addEventListener('cancel', function (event) {
			if (busy) {
				event.preventDefault();
			}
		});
		$dialog.addEventListener('close', function () {
			lockScroll(false);
			restoreFocus();
		});
		// A click on the dimmed page around the window closes it.
		$dialog.addEventListener('click', function (event) {
			if (event.target === $dialog && !busy) {
				$dialog.close();
			}
		});
		ui.close.addEventListener('click', function () {
			if (!busy) {
				$dialog.close();
			}
		});
		ui.cancel.addEventListener('click', function () {
			if (busy) {
				stop();
			} else {
				$dialog.close();
			}
		});
		ui.form.addEventListener('submit', function (event) {
			event.preventDefault();
			if (!busy) {
				start();
			}
		});
	}

	// One labelled radio with an optional line under it.
	function option(group, value, title, hint) {
		var label = make('label', { class: 'bp-oexp__option' });
		var input = make('input', { type: 'radio', name: 'bp-oexp-' + group, value: value });
		var text = make('span', { class: 'bp-oexp__option-text' });
		var name = make('span', { class: 'bp-oexp__option-title' }, title || '');
		text.appendChild(name);
		if (hint) {
			text.appendChild(make('span', { class: 'bp-oexp__hint' }, hint));
		}
		label.appendChild(input);
		label.appendChild(text);
		return { label: label, input: input, name: name, text: text };
	}

	// A labelled date box (From, To).
	function dateField(id, title) {
		var wrap = make('label', { class: 'bp-oexp__date', for: id });
		wrap.appendChild(make('span', { class: 'bp-oexp__date-label' }, title || ''));
		var input = make('input', { type: 'date', id: id, class: 'brikpanel-control bp-oexp__date-input' });
		wrap.appendChild(input);
		return { wrap: wrap, input: input };
	}

	// One group of column boxes with "All" and "None".
	function columnGroup(group, title, list) {
		var box = make('div', { class: 'bp-oexp__cols-group', role: 'group', 'aria-labelledby': 'bp-oexp-cols-' + group });
		var head = make('div', { class: 'bp-oexp__cols-head' });
		head.appendChild(make('span', { class: 'bp-oexp__cols-name', id: 'bp-oexp-cols-' + group }, title || ''));
		var all = make('button', { type: 'button', class: 'brikpanel-btn brikpanel-btn--link bp-oexp__cols-act' }, t.cols_all || '');
		var none = make('button', { type: 'button', class: 'brikpanel-btn brikpanel-btn--link bp-oexp__cols-act' }, t.cols_none || '');
		head.appendChild(all);
		head.appendChild(none);
		var note = make('p', { class: 'bp-oexp__cols-note', hidden: true }, t.cols_unused || '');
		var grid = make('div', { class: 'bp-oexp__cols-grid' });
		var boxes = [];
		(list || []).forEach(function (pair) {
			var label = make('label', { class: 'bp-oexp__check' });
			var input = make('input', { type: 'checkbox', value: String(pair[0]) });
			label.appendChild(input);
			label.appendChild(make('span', { class: 'bp-oexp__check-text' }, pair[1] || ''));
			grid.appendChild(label);
			boxes.push(input);
		});
		box.appendChild(head);
		box.appendChild(note);
		box.appendChild(grid);
		var tick = function (on) {
			boxes.forEach(function (input) {
				input.checked = on;
			});
			updateColumns();
		};
		all.addEventListener('click', function () {
			tick(true);
		});
		none.addEventListener('click', function () {
			tick(false);
		});
		grid.addEventListener('change', updateColumns);
		return { box: box, boxes: boxes, note: note, all: all, none: none };
	}

	function chosenFormat() {
		if (ui.lines.input.checked) {
			return 'csv_lines';
		}
		return ui.csv.input.checked || !C.can_xlsx ? 'csv' : 'xlsx';
	}

	function ticked(group) {
		return ui.groups[group].boxes.filter(function (input) {
			return input.checked;
		}).map(function (input) {
			return input.value;
		});
	}

	// The count on the folded list, the product line group greyed where the
	// file has no product lines, and Export only with a column to write.
	function updateColumns() {
		if (!ui.groups) {
			return;
		}
		var format = chosenFormat();
		var lineUsed = format !== 'csv';
		var line = ui.groups.line;
		line.box.classList.toggle('is-unused', !lineUsed);
		line.note.hidden = lineUsed;
		line.all.disabled = !lineUsed;
		line.none.disabled = !lineUsed;
		line.boxes.forEach(function (input) {
			input.disabled = !lineUsed;
		});
		var orderOn = ticked('order').length;
		var lineOn = lineUsed ? ticked('line').length : 0;
		var of = ui.groups.order.boxes.length + (lineUsed ? line.boxes.length : 0);
		var template = t.columns_count || '%1$s / %2$s';
		ui.colsCount.textContent = F ? F.format(template, [number(orderOn + lineOn), number(of)]) : (orderOn + lineOn) + ' / ' + of;
		var writable = format === 'csv_lines' ? orderOn + lineOn : orderOn;
		ui.colsEmpty.hidden = writable > 0;
		ui.submit.disabled = writable === 0;
	}

	// The date group only for the list (ticked orders are taken as they are);
	// the custom days only for "Custom range"; the list's count only when no
	// date narrows it, since the real count comes with the file.
	function updateDates() {
		if (!ui.range) {
			return;
		}
		var forList = !(ui.selected.input.checked && !ui.selected.label.hidden);
		ui.dateGroup.hidden = !forList;
		ui.dates.hidden = ui.range.value !== 'custom';
		var total = parseInt(C.total, 10) || 0;
		if (ui.range.value) {
			ui.list.name.textContent = C.filtered ? (t.in_list_plain || '') : (t.all_plain || '');
		} else {
			ui.list.name.textContent = count(C.filtered ? t.in_list : t.all, total);
		}
	}

	function restoreFocus() {
		var target = opener;
		opener = null;
		if (!target || !target.isConnected) {
			return;
		}
		// Folded into "...": the button is hidden with the closed menu.
		var visible = target.getClientRects().length && window.getComputedStyle(target).visibility !== 'hidden';
		if (!visible) {
			var wrap = target.closest('.brikpanel-overflow');
			target = wrap ? wrap.querySelector('.brikpanel-overflow__trigger') : null;
		}
		if (target) {
			target.focus();
		}
	}

	function open(button) {
		if (!$dialog) {
			build();
		}
		if (typeof $dialog.showModal !== 'function') {
			return;
		}
		opener = button || null;
		if (!busy) {
			var ids = selectedIds();
			var total = parseInt(C.total, 10) || 0;
			ui.selected.label.hidden = ids.length === 0;
			ui.selected.name.textContent = count(t.selected, ids.length);
			ui.list.name.textContent = count(C.filtered ? t.in_list : t.all, total);
			ui.list.label.hidden = total === 0;
			(ids.length ? ui.selected.input : ui.list.input).checked = true;
			var status = String(C.status_label || '');
			ui.listStatus.textContent = status && F ? F.format(t.status_line || '%s', [status]) : status;
			ui.listStatus.hidden = !status;

			// Every opening starts from any date.
			ui.range.value = '';
			ui.from.input.value = '';
			ui.to.input.value = '';

			var canXlsx = !!C.can_xlsx;
			ui.xlsx.input.disabled = !canXlsx;
			ui.xlsx.label.classList.toggle('is-disabled', !canXlsx);
			ui.noZip.hidden = canXlsx;
			var saved = readFormat();
			if (saved === 'csv_lines') {
				ui.lines.input.checked = true;
			} else if (saved === 'csv' || !canXlsx) {
				ui.csv.input.checked = true;
			} else {
				ui.xlsx.input.checked = true;
			}

			// The columns of this person's last export, the list folded.
			var chosen = C.chosen || {};
			['order', 'line'].forEach(function (group) {
				var on = chosen[group] || [];
				ui.groups[group].boxes.forEach(function (input) {
					input.checked = on.indexOf(input.value) !== -1;
				});
			});
			ui.cols.open = false;
			updateDates();
			updateColumns();

			showError('');
			showChoices();
			setBusy(false);
		}
		lockScroll(true);
		$dialog.showModal();
		var focus = busy ? ui.cancel : ui.choose.querySelector('input:checked');
		if (focus) {
			focus.focus();
		}
	}

	function post(url, fields) {
		var body = new window.FormData();
		Object.keys(fields).forEach(function (key) {
			body.append(key, fields[key]);
		});
		return window.fetch(url, { method: 'POST', body: body, credentials: 'same-origin' }).then(function (response) {
			return response.text().then(function (text) {
				var json = null;
				try {
					json = JSON.parse(text);
				} catch (e) {
					json = null;
				}
				if (!json || typeof json !== 'object') {
					var error = new Error('response');
					error.retry = true;
					throw error;
				}
				if (!json.success) {
					var failed = new Error('failed');
					failed.code = json.data && json.data.code ? String(json.data.code) : 'failed';
					throw failed;
				}
				return json.data || {};
			});
		}, function () {
			var offline = new Error('network');
			offline.retry = true;
			throw offline;
		});
	}

	// A step that failed on the way (a timeout, a dropped connection) is asked
	// again: the server cuts its files back to the last saved length first.
	function postWithRetry(url, fields, tries) {
		return post(url, fields).catch(function (error) {
			if (!error.retry || tries >= RETRIES) {
				throw error;
			}
			return new Promise(function (resolve) {
				window.setTimeout(resolve, 1500);
			}).then(function () {
				return postWithRetry(url, fields, tries + 1);
			});
		});
	}

	function messageFor(error) {
		var code = error && error.code ? error.code : '';
		if (code === 'expired') {
			return t.err_expired || '';
		}
		if (code === 'empty') {
			return t.err_empty || '';
		}
		if (code === 'disk') {
			return t.err_disk || '';
		}
		if (code === 'list') {
			return t.err_list || '';
		}
		if (code === 'dates') {
			return t.err_dates || '';
		}
		if (code === 'columns') {
			return t.cols_empty || '';
		}
		return t.err_failed || '';
	}

	function start() {
		var scope = ui.selected.input.checked && !ui.selected.label.hidden ? 'selected' : 'list';
		var format = chosenFormat();
		var range = scope === 'list' ? ui.range.value : '';
		if (range === 'custom') {
			var from = ui.from.input.value;
			var to = ui.to.input.value;
			// Y-m-d sorts as text.
			if (!from || !to || from > to) {
				showError(t.err_dates || '');
				(from ? ui.to.input : ui.from.input).focus();
				return;
			}
		}
		var cols = { order: ticked('order'), line: ticked('line') };
		saveFormat(format);
		var fields = {
			brikpanel_order_export: 'prepare',
			brikpanel_oexp_nonce: C.nonce || '',
			scope: scope,
			format: format,
			date_range: range,
			cols_order: cols.order.join(','),
			cols_line: cols.line.join(','),
		};
		if (range === 'custom') {
			fields.date_from = ui.from.input.value;
			fields.date_to = ui.to.input.value;
		}
		if (scope === 'selected') {
			fields.ids = selectedIds().join(',');
		}
		// The server keeps the same choice for the next export.
		C.chosen = cols;

		var mine = ++run;
		job = '';
		showError('');
		setBusy(true);
		showProgress(0, 0, t.preparing || '');

		post(listUrl(), fields).then(function (data) {
			if (mine !== run) {
				return null;
			}
			job = String(data.job || '');
			var total = parseInt(data.total, 10) || 0;
			showProgress(0, total, '');
			return step(mine, total);
		}).catch(function (error) {
			if (mine !== run) {
				return;
			}
			fail(error);
		});
	}

	function step(mine, total, last, stalls) {
		return postWithRetry(C.ajax_url, {
			action: 'brikpanel_order_export_step',
			_wpnonce: C.nonce || '',
			job: job,
		}, 0).then(function (data) {
			if (mine !== run) {
				return null;
			}
			var done = parseInt(data.done, 10) || 0;
			total = parseInt(data.total, 10) || total;
			if (data.ready) {
				finish(total, !!data.capped);
				return null;
			}
			// Every step writes orders or builds the file; three answers in a
			// row that do neither mean the server is stuck, not slow.
			stalls = done > (last || 0) ? 0 : (stalls || 0) + 1;
			if (stalls >= 3) {
				throw new Error('stalled');
			}
			showProgress(done, total, done >= total ? (t.building || '') : '');
			return step(mine, total, done, stalls);
		});
	}

	function finish(total, capped) {
		showProgress(total, total, '');
		var link = document.createElement('a');
		link.href = C.download_url + '&job=' + encodeURIComponent(job) + '&_wpnonce=' + encodeURIComponent(C.nonce || '');
		link.setAttribute('download', '');
		link.hidden = true;
		document.body.appendChild(link);
		setBusy(false);
		link.click();
		link.remove();
		job = '';
		$dialog.close();
		toast(capped ? (t.capped || '') : count(t.done, total), capped);
	}

	function stop() {
		run++;
		var cancelled = job;
		job = '';
		setBusy(false);
		showChoices();
		$dialog.close();
		if (cancelled) {
			post(C.ajax_url, {
				action: 'brikpanel_order_export_cancel',
				_wpnonce: C.nonce || '',
				job: cancelled,
			}).catch(function () {
				// Left over files are swept within a few hours anyway.
			});
		}
	}

	function fail(error) {
		var abandoned = job;
		job = '';
		setBusy(false);
		showChoices();
		showError(messageFor(error));
		if (abandoned) {
			post(C.ajax_url, {
				action: 'brikpanel_order_export_cancel',
				_wpnonce: C.nonce || '',
				job: abandoned,
			}).catch(function () {});
		}
		if ($dialog.open) {
			ui.submit.focus();
		}
	}

	var $toast = null;
	var toastTimer = 0;
	function toast(message, warn) {
		if (!message) {
			return;
		}
		if (!$toast) {
			$toast = make('div', { class: 'bp-oexp-toast', role: 'status', 'aria-live': 'polite' });
			document.body.appendChild($toast);
		}
		// Just under whichever bar is at the top of the window.
		var bar = document.getElementById('brikpanel-topbar') || document.getElementById('wpadminbar');
		var top = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
		$toast.style.setProperty('--bp-oexp-top', Math.round(top + 12) + 'px');
		$toast.classList.toggle('is-warn', !!warn);
		$toast.textContent = message;
		$toast.classList.add('is-in');
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(function () {
			$toast.classList.remove('is-in');
			// Emptied once it has slid away, so a screen reader finds no stale text.
			toastTimer = window.setTimeout(function () {
				$toast.textContent = '';
			}, 400);
		}, warn ? 9000 : 3500);
	}

	// The title row's button; null when there is nothing to export.
	function button() {
		if (!(parseInt(C.total, 10) > 0)) {
			return null;
		}
		var el = make('button', { type: 'button', class: 'bp-oexp-open' });
		el.innerHTML = ICON;
		el.appendChild(make('span', { class: 'bp-oexp-open__label' }, t.export || ''));
		el.addEventListener('click', function () {
			open(el);
		});
		return el;
	}

	window.brikpanelOrderExport = {
		button: button,
		open: open,
	};
})(window, document);
