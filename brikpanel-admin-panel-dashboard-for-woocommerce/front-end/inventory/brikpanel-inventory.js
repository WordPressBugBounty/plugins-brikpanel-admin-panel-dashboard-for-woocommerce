/**
 * BrikPanel - the Products > Inventory page (front-end/inventory/).
 *
 * Names, numbers in words and links arrive from the server; this script only
 * places text, never markup. Every word comes from brikpanelInventory.i18n.
 *
 * A typed number is kept as the difference to the number on screen: On hand and
 * Available of a row always move together, the change survives turning a page,
 * and an order that arrives meanwhile is not undone by saving.
 */
(function () {
	'use strict';

	var cfg = window.brikpanelInventory || {};
	var t = cfg.i18n || {};
	var F = window.brikpanelFormat;

	function $(id) {
		return document.getElementById(id);
	}

	function el(tag, attrs, text) {
		var node = document.createElement(tag);
		Object.keys(attrs || {}).forEach(function (key) {
			if (key === 'className') {
				node.className = attrs[key];
			} else {
				node.setAttribute(key, attrs[key]);
			}
		});
		if (text !== undefined && text !== null) {
			node.textContent = String(text);
		}
		return node;
	}

	function fill(text, values) {
		return String(text || '').replace(/%(?:(\d)\$)?s/g, function (all, n) {
			var value = values[n ? parseInt(n, 10) - 1 : 0];
			return value === undefined ? all : String(value);
		});
	}

	function request(action, data) {
		// The first page was asked for from the top of the page
		// (includes/brikpanel-first-data.php): taken when it is this request.
		var FD = window.brikpanelFirstData;
		var answer = FD && typeof FD.json === 'function' ? FD.json(action, data || {}) : null;
		if (!answer) {
			var body = new URLSearchParams();
			body.append('action', action);
			body.append('nonce', cfg.nonce || '');
			Object.keys(data || {}).forEach(function (key) {
				body.append(key, String(data[key]));
			});
			answer = fetch(cfg.ajax_url, { method: 'POST', credentials: 'same-origin', body: body })
				.then(function (res) { return res.json(); });
		}
		return answer.then(function (json) {
			if (!json || !json.success) {
				return Promise.reject(json || {});
			}
			return json.data || {};
		});
	}

	function toast(text, tone) {
		if (window.brikpanelSnack) {
			window.brikpanelSnack.show(text, { tone: tone || 'success' });
		}
	}

	function init() {
		var root = $('brikpanel-inventory');
		var table = $('brikpanel-inv-table');
		if (!root || !table) {
			return;
		}
		var tbody = $('brikpanel-inv-tbody');
		var foot = $('brikpanel-inv-foot');
		var prev = $('brikpanel-inv-prev');
		var next = $('brikpanel-inv-next');
		var search = $('brikpanel-inv-search');
		var only = $('brikpanel-inv-only');
		var bar = $('brikpanel-inv-savebar');
		var saveBtn = $('brikpanel-inv-save');
		var discardBtn = $('brikpanel-inv-discard');
		var counted = $('brikpanel-inv-counted');
		var tabs = Array.prototype.slice.call(root.querySelectorAll('.brikpanel-inv-tab'));
		var sorts = Array.prototype.slice.call(root.querySelectorAll('.brikpanel-inv-sort'));
		var fit = window.brikpanelFitTable ? window.brikpanelFitTable(table, { slack: 0 }) : null;
		var heads = Array.prototype.map.call(table.tHead.rows[0].cells, function (th) {
			return th.textContent.replace(/\s+/g, ' ').trim();
		});

		var start = cfg.start || {};
		var state = {
			tab: start.tab || 'all',
			s: start.s || '',
			sort: start.sort || 'name',
			dir: start.dir || 'asc',
			paged: parseInt(start.paged, 10) || 1,
			product: start.product || ''
		};
		var rows = {};      // Rows on screen, by ID.
		var changes = {};   // Unsaved differences, by ID.
		var asked = 0;      // Only the newest answer is drawn.
		var saving = false;

		// ---- Numbers ----------------------------------------------------------

		function round(value) {
			return Math.round(value * 10000) / 10000;
		}

		// What a box says, or null when it is not a number.
		function typed(input) {
			var value = parseFloat(input.value);
			if (!isFinite(value)) {
				return null;
			}
			return cfg.decimals ? round(value) : Math.round(value);
		}

		// ---- Drawing ----------------------------------------------------------

		function message(text) {
			rows = {};
			tbody.textContent = '';
			var tr = el('tr', { className: 'brikpanel-inv-message' });
			tr.appendChild(el('td', { colspan: '5' }, text));
			tbody.appendChild(tr);
			foot.hidden = true;
			if (fit) {
				fit.refit();
			}
		}

		function cell(index, className) {
			return el('td', { className: className, 'data-bp-label': heads[index] });
		}

		function box(row, field) {
			var input = el('input', {
				type: 'number',
				className: 'brikpanel-control brikpanel-inv-box',
				'data-field': field,
				step: cfg.decimals ? 'any' : '1',
				inputmode: cfg.decimals ? 'decimal' : 'numeric',
				'aria-label': fill(field === 'on_hand' ? t.on_hand_of : t.available_of, [row.title])
			});
			if (field === 'on_hand') {
				input.min = '0';
			}
			if (!row.edit) {
				input.disabled = true;
			}
			return input;
		}

		function draw(row) {
			var tr = el('tr', { 'data-id': String(row.id) });

			var name = cell(0, 'brikpanel-inv-name brikpanel-fit-lead');
			var line = el('div', { className: 'brikpanel-inv-product' });
			var thumb = el('span', { className: 'brikpanel-inv-thumb', 'aria-hidden': 'true' });
			if (row.image) {
				thumb.appendChild(el('img', { src: row.image, alt: '', width: '36', height: '36', loading: 'lazy' }));
			}
			line.appendChild(thumb);
			var words = el('span', { className: 'brikpanel-inv-words' });
			words.appendChild(row.url ? el('a', { href: row.url }, row.name) : el('b', null, row.name));
			if (row.option) {
				words.appendChild(el('span', { className: 'brikpanel-inv-chip' }, row.option));
			}
			if (row.state) {
				words.appendChild(el('span', { className: 'brikpanel-inv-chip is-quiet' }, row.state));
			}
			if (row.shared) {
				words.appendChild(el('small', { className: 'brikpanel-inv-shared' }, row.shared));
			}
			line.appendChild(words);
			name.appendChild(line);
			tr.appendChild(name);

			tr.appendChild(cell(1, 'brikpanel-inv-sku')).textContent = row.sku;

			tr.appendChild(cell(2, 'brikpanel-inv-num')).appendChild(box(row, 'on_hand'));

			var open = cell(3, 'brikpanel-inv-num brikpanel-inv-open');
			if (row.committed > 0) {
				open.appendChild(el('b', null, row.units));
				open.appendChild(el('button', { type: 'button', className: 'brikpanel-inv-orders', 'aria-label': fill(t.orders_of, [row.title]) + ' (' + row.orders + ')' }, row.orders));
			} else {
				open.appendChild(el('span', { className: 'brikpanel-inv-zero' }, row.units));
			}
			tr.appendChild(open);

			var left = cell(4, 'brikpanel-inv-num');
			left.appendChild(box(row, 'available'));
			if (row.level) {
				left.appendChild(el('small', { className: 'brikpanel-inv-level is-' + row.level }, row.level_txt));
			}
			tr.appendChild(left);

			paint(tr, row);
			return tr;
		}

		// The boxes of a row: the numbers from the server plus the unsaved change.
		function paint(tr, row, except) {
			var delta = changes[row.id] ? changes[row.id].delta : 0;
			Array.prototype.forEach.call(tr.querySelectorAll('.brikpanel-inv-box'), function (input) {
				if (input !== except) {
					input.value = String(round(row[input.getAttribute('data-field')] + delta));
				}
			});
			tr.classList.toggle('is-changed', delta !== 0);
		}

		function counts(numbers) {
			Object.keys(numbers || {}).forEach(function (key) {
				var node = root.querySelector('[data-count="' + key + '"]');
				if (node) {
					node.textContent = numbers[key];
				}
			});
			// The numbers make the tabs wider: on a phone the chosen one would end
			// up half outside the row.
			var strip = window.brikpanelScrollStrip ? window.brikpanelScrollStrip($('brikpanel-inv-tabs')) : null;
			if (strip) {
				strip.reveal(strip.activeItem());
			}
		}

		function emptyText() {
			if (state.s || state.product) {
				return t.empty_filter;
			}
			return state.tab === 'committed' ? t.empty_open : (state.tab === 'low' ? t.empty_low : (state.tab === 'out' ? t.empty_out : t.empty));
		}

		function render(data) {
			counts(data.counts);
			state.paged = data.paged || 1;
			only.hidden = !state.product;
			only.firstElementChild.textContent = data.product_name || '';
			counted.hidden = !data.counted;
			counted.textContent = data.counted || '';
			if (!data.rows || !data.rows.length) {
				message(emptyText());
				address();
				return;
			}
			rows = {};
			tbody.textContent = '';
			data.rows.forEach(function (row) {
				rows[row.id] = row;
				tbody.appendChild(draw(row));
			});
			$('brikpanel-inv-range').textContent = fill(t.range, [data.first, data.last, data.of]);
			prev.disabled = data.paged <= 1;
			next.disabled = data.paged >= data.pages;
			prev.parentNode.hidden = data.pages <= 1;
			foot.hidden = false;
			if (fit) {
				fit.refit();
			}
			address();
		}

		function controls() {
			tabs.forEach(function (tab) {
				var on = tab.getAttribute('data-tab') === state.tab;
				tab.setAttribute('aria-pressed', on ? 'true' : 'false');
				tab.classList.toggle('is-active', on); // The tab row keeps this one in view.
			});
			sorts.forEach(function (button) {
				var on = button.getAttribute('data-sort') === state.sort;
				button.closest('th').setAttribute('aria-sort', on ? (state.dir === 'desc' ? 'descending' : 'ascending') : 'none');
			});
		}

		// The address names the view, so a reload or a shared link opens it again.
		function address() {
			var url = new URL(window.location.href);
			var plain = { tab: 'all', s: '', sort: 'name', dir: 'asc', paged: '1', product: '' };
			Object.keys(plain).forEach(function (key) {
				var value = String(state[key]);
				if (value === plain[key]) {
					url.searchParams.delete(key);
				} else {
					url.searchParams.set(key, value);
				}
			});
			window.history.replaceState(window.history.state, '', url.toString());
		}

		function fields() {
			return { tab: state.tab, s: state.s, sort: state.sort, dir: state.dir, paged: String(state.paged), product: String(state.product || '') };
		}

		function load(quiet) {
			var turn = ++asked;
			controls();
			if (!quiet) {
				table.classList.add('is-loading');
			}
			request('brikpanel_inv_list', fields())
				.then(function (data) {
					if (turn === asked) {
						render(data);
					}
				})
				.catch(function () {
					if (turn === asked) {
						message(t.error);
					}
				})
				.then(function () {
					if (turn === asked) {
						table.classList.remove('is-loading');
					}
				});
		}

		function go(change) {
			Object.keys(change).forEach(function (key) {
				state[key] = change[key];
			});
			if (change.paged === undefined) {
				state.paged = 1;
			}
			load();
		}

		// ---- Changing numbers -------------------------------------------------

		function showBar() {
			var n = Object.keys(changes).length;
			var appears = bar.hidden && n > 0;
			bar.hidden = n === 0;
			document.documentElement.classList.toggle('brikpanel-inv-dirty', n > 0);
			$('brikpanel-inv-unsaved').textContent = n && F ? F.count(t.unsaved, n) : '';
			// The bar can land on the very box being typed in (a phone).
			if (appears && document.activeElement && tbody.contains(document.activeElement)) {
				document.activeElement.scrollIntoView({ block: 'nearest' });
			}
		}

		// A store that oversold can start below zero; only a change that takes it
		// there, or further, is wrong. The server checks the same.
		function tooLow(row) {
			var delta = changes[row.id] ? changes[row.id].delta : 0;
			return delta < 0 && row.on_hand + delta < 0;
		}

		tbody.addEventListener('input', function (event) {
			var input = event.target;
			if (!input.classList.contains('brikpanel-inv-box')) {
				return;
			}
			var tr = input.closest('tr');
			var row = rows[tr.getAttribute('data-id')];
			var value = typed(input);
			var delta = value === null ? 0 : round(value - row[input.getAttribute('data-field')]);
			if (delta) {
				changes[row.id] = { delta: delta };
			} else {
				delete changes[row.id];
			}
			// The other box follows; the one being typed in is left alone.
			paint(tr, row, input);
			input.classList.toggle('is-wrong', tooLow(row));
			showBar();
		});

		// Leaving a box: an empty one gets its number back, On hand never goes
		// below zero.
		tbody.addEventListener('focusout', function (event) {
			var input = event.target;
			if (!input.classList || !input.classList.contains('brikpanel-inv-box')) {
				return;
			}
			var tr = input.closest('tr');
			var row = tr ? rows[tr.getAttribute('data-id')] : null;
			if (!row) {
				return;
			}
			if (tooLow(row)) {
				delete changes[row.id];
				toast(t.below_zero, 'error');
				showBar();
			}
			input.classList.remove('is-wrong');
			paint(tr, row);
		});

		tbody.addEventListener('focusin', function (event) {
			if (event.target.classList.contains('brikpanel-inv-box')) {
				event.target.select();
			}
		});

		// Counting a shelf goes down one column: Enter moves to the next row,
		// Escape takes the row's change back. The wheel scrolls the page, it never
		// turns a number.
		tbody.addEventListener('keydown', function (event) {
			var input = event.target;
			if (!input.classList.contains('brikpanel-inv-box')) {
				return;
			}
			if (event.key === 'Enter') {
				event.preventDefault();
				var all = Array.prototype.filter.call(tbody.querySelectorAll('.brikpanel-inv-box[data-field="' + input.getAttribute('data-field') + '"]'), function (node) {
					return !node.disabled;
				});
				var after = all[all.indexOf(input) + (event.shiftKey ? -1 : 1)];
				if (after) {
					after.focus();
				} else if (!bar.hidden) {
					saveBtn.focus();
				}
			} else if (event.key === 'Escape') {
				var tr = input.closest('tr');
				delete changes[tr.getAttribute('data-id')];
				paint(tr, rows[tr.getAttribute('data-id')]);
				showBar();
				input.select();
			}
		});
		tbody.addEventListener('wheel', function (event) {
			if (event.target === document.activeElement && event.target.classList.contains('brikpanel-inv-box')) {
				event.target.blur();
			}
		}, { passive: true });

		function busy(on) {
			saving = on;
			saveBtn.disabled = on;
			discardBtn.disabled = on;
			saveBtn.textContent = on ? t.saving : t.save;
		}

		function save() {
			if (saving) {
				return;
			}
			var list = Object.keys(changes).map(function (id) {
				return { id: parseInt(id, 10), delta: changes[id].delta };
			});
			if (!list.length) {
				return;
			}
			var failed = [];
			busy(true);

			function turn() {
				var part = list.splice(0, cfg.batch || 50);
				if (!part.length) {
					return Promise.resolve();
				}
				var data = fields();
				data.changes = JSON.stringify(part);
				return request('brikpanel_inv_save', data).then(function (answer) {
					(answer.saved || []).forEach(function (id) {
						delete changes[id];
					});
					Object.keys(answer.errors || {}).forEach(function (id) {
						delete changes[id];
						failed.push(answer.errors[id]);
					});
					(answer.rows || []).forEach(function (row) {
						if (rows[row.id]) {
							rows[row.id] = row;
							var old = tbody.querySelector('tr[data-id="' + row.id + '"]');
							if (old) {
								old.parentNode.replaceChild(draw(row), old);
							}
						}
					});
					counts(answer.counts);
					return turn();
				});
			}

			turn().then(function () {
				if (failed.length) {
					toast(failed.filter(function (text, i) { return failed.indexOf(text) === i; }).join(' '), 'error');
				} else {
					toast(t.saved);
				}
			}).catch(function (answer) {
				toast(answer && answer.data && answer.data.message ? answer.data.message : t.save_error, 'error');
			}).then(function () {
				busy(false);
				showBar();
				if (fit) {
					fit.refit();
				}
			});
		}

		saveBtn.addEventListener('click', save);
		discardBtn.addEventListener('click', function () {
			changes = {};
			Array.prototype.forEach.call(tbody.querySelectorAll('tr[data-id]'), function (tr) {
				paint(tr, rows[tr.getAttribute('data-id')]);
			});
			showBar();
		});
		window.addEventListener('beforeunload', function (event) {
			if (Object.keys(changes).length) {
				event.preventDefault();
				event.returnValue = t.leave;
				return t.leave;
			}
			return undefined;
		});

		// ---- Tabs, search, order, pages ----------------------------------------

		tabs.forEach(function (tab) {
			tab.addEventListener('click', function () {
				go({ tab: tab.getAttribute('data-tab') });
			});
		});
		sorts.forEach(function (button) {
			button.addEventListener('click', function () {
				var sort = button.getAttribute('data-sort');
				// Numbers open with the useful end on top: most committed, least left.
				var first = sort === 'committed' || sort === 'on_hand' ? 'desc' : 'asc';
				go({ sort: sort, dir: state.sort === sort ? (state.dir === 'asc' ? 'desc' : 'asc') : first });
			});
		});
		prev.addEventListener('click', function () {
			go({ paged: state.paged - 1 });
			table.scrollIntoView({ block: 'nearest' });
		});
		next.addEventListener('click', function () {
			go({ paged: state.paged + 1 });
			table.scrollIntoView({ block: 'nearest' });
		});
		$('brikpanel-inv-all').addEventListener('click', function () {
			go({ product: '' });
		});
		var timer = null;
		search.addEventListener('input', function () {
			clearTimeout(timer);
			timer = setTimeout(function () {
				if (search.value.trim() !== state.s) {
					go({ s: search.value.trim() });
				}
			}, 300);
		});
		search.addEventListener('keydown', function (event) {
			if (event.key === 'Enter') {
				event.preventDefault();
				clearTimeout(timer);
				go({ s: search.value.trim() });
			}
		});

		// ---- The orders behind a Committed number --------------------------------

		var dialog = null;

		function buildDialog() {
			dialog = el('dialog', { className: 'brikpanel-inv-dialog', 'aria-labelledby': 'brikpanel-inv-dialog-title' });
			var head = el('div', { className: 'brikpanel-inv-dialog__head' });
			var titles = el('div');
			titles.appendChild(el('h2', { id: 'brikpanel-inv-dialog-title' }, t.orders_title));
			titles.appendChild(el('p', { className: 'brikpanel-inv-dialog__sub' }));
			head.appendChild(titles);
			var close = el('button', { type: 'button', className: 'brikpanel-inv-dialog__close', 'aria-label': t.close }, '×'); // i18n-ignore: close sign; the button's name is aria-label.
			close.addEventListener('click', function () { dialog.close(); });
			head.appendChild(close);
			dialog.appendChild(head);
			var body = el('div', { className: 'brikpanel-inv-dialog__body' });
			body.appendChild(el('p', { className: 'brikpanel-inv-dialog__old', hidden: '' }));
			body.appendChild(el('ul', { className: 'brikpanel-inv-feed' }));
			body.appendChild(el('p', { className: 'brikpanel-inv-dialog__status', 'aria-live': 'polite' }));
			dialog.appendChild(body);
			dialog.addEventListener('click', function (event) {
				if (event.target === dialog) {
					dialog.close();
				}
			});
			document.body.appendChild(dialog);
		}

		function openOrders(row) {
			if (!dialog) {
				buildDialog();
			}
			var feed = dialog.querySelector('.brikpanel-inv-feed');
			var status = dialog.querySelector('.brikpanel-inv-dialog__status');
			var old = dialog.querySelector('.brikpanel-inv-dialog__old');
			dialog.querySelector('.brikpanel-inv-dialog__sub').textContent = row.title;
			feed.textContent = '';
			old.hidden = true;
			status.textContent = t.loading;
			if (typeof dialog.showModal === 'function') {
				dialog.showModal();
			} else {
				dialog.setAttribute('open', '');
			}
			request('brikpanel_inv_orders', { id: row.id })
				.then(function (data) {
					(data.rows || []).forEach(function (order) {
						var li = el('li', { className: 'brikpanel-inv-feed__item' + (order.old ? ' is-old' : '') });
						var text = el('span', { className: 'brikpanel-inv-feed__text' });
						text.appendChild(order.url ? el('a', { href: order.url }, order.label) : el('b', null, order.label));
						text.appendChild(el('small', null, order.date + ' · ' + order.status));
						li.appendChild(text);
						li.appendChild(el('b', { className: 'brikpanel-inv-feed__units' }, order.units));
						feed.appendChild(li);
					});
					old.textContent = data.old || '';
					old.hidden = !data.old;
					status.textContent = feed.children.length ? (data.more || '') : t.orders_empty;
				})
				.catch(function () {
					status.textContent = t.error;
				});
		}

		tbody.addEventListener('click', function (event) {
			var button = event.target.closest('.brikpanel-inv-orders');
			if (button) {
				openOrders(rows[button.closest('tr').getAttribute('data-id')]);
			}
		});

		load(true);
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init);
	} else {
		init();
	}
})();
