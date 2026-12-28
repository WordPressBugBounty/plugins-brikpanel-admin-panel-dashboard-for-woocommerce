/**
 * BrikPanel – WooCommerce's own products list
 *
 * The screen of a store that keeps "Modern products list" off: its title row,
 * and the columns other plugins add, which stay off until they are ticked in
 * Screen Options (Brikpanel_Product_Editor::set_columns()).
 *
 * Only moves WordPress's own nodes: they keep their ids, so its Screen Options
 * toggle and its column boxes work as before.
 *
 * header-end-ok: WordPress prints `hr.wp-header-end` after the title of every
 * list. It stays where it is, right after the title row, so notices land under it.
 *
 * @package BrikPanel
 */
(function () {
	'use strict';

	/**
	 * Title, Screen Options and the title buttons in one row, as on the orders
	 * list and the tags screen.
	 *
	 * The Screen Options button could not be reached here: newer WooCommerce
	 * versions clip WordPress's button away because their own header carries one,
	 * and BrikPanel replaces that header; on older ones it lay on the page title.
	 */
	function buildTitleRow() {
		var wrap = document.querySelector('#wpbody-content > .wrap');
		var title = wrap && wrap.querySelector(':scope > .wp-heading-inline');
		if (!title) {
			return;
		}

		var row = document.createElement('div');
		row.className = 'brikpanel-wc-list-top';
		wrap.insertBefore(row, title);
		row.appendChild(title);

		// "Search results for …"
		var subtitle = wrap.querySelector(':scope > .subtitle');
		if (subtitle) {
			row.appendChild(subtitle);
		}

		var actions = document.createElement('div');
		actions.className = 'brikpanel-wc-list-actions';

		var links = document.getElementById('screen-meta-links');
		var panel = document.getElementById('screen-meta');
		if (links && panel && links.querySelector('.show-settings')) {
			actions.appendChild(links);
			row.insertAdjacentElement('afterend', panel);
		}

		// "Add new product". WooCommerce adds Import and Export next to it later,
		// on jQuery's ready, so they land in this row as well.
		wrap.querySelectorAll(':scope > .page-title-action').forEach(function (button) {
			actions.appendChild(button);
		});
		row.appendChild(actions);
	}

	/**
	 * A box around the table, for when more columns are ticked than fit: the
	 * table scrolls sideways in it, not the page with its title and filters.
	 */
	function boxTable() {
		var table = document.querySelector('#posts-filter > .wp-list-table');
		if (!table) {
			return;
		}
		var box = document.createElement('div');
		box.className = 'brikpanel-wc-list-table';
		table.parentNode.insertBefore(box, table);
		box.appendChild(table);
	}

	/**
	 * The columns other plugins add.
	 *
	 * @param {Object}   $       jQuery.
	 * @param {Object}   config  From Brikpanel_Product_Editor::send_plugin_columns().
	 * @param {string[]} config.offered Ids of the plugin columns this page has.
	 * @param {string[]} config.empty   Ids of the columns whose cells were not
	 *                                  built, because nobody sees them.
	 */
	function bindPluginColumns($, config) {
		var empty = config.empty || [];

		// Leaving the page cuts a request short, and Firefox reports that as a
		// failed one. Loading the list again then would undo the click that left.
		var leaving = false;
		window.addEventListener('beforeunload', function () {
			leaving = true;
		});

		// WordPress posts only the columns left unticked. That does not tell a
		// plugin column that was ticked from one this page never had, so the
		// page's own set goes along (remember_plugin_columns()).
		$.ajaxPrefilter(function (options, original, request) {
			if (!original.data || original.data.action !== 'hidden-columns' || typeof options.data !== 'string') {
				return;
			}
			options.data += '&brikpanel_plugin_columns=' + encodeURIComponent((config.offered || []).join(','));
			request.done(fillShown);
		});

		function shown(id, page) {
			var head = page.getElementById(id);
			return !!head && !head.classList.contains('hidden');
		}

		function cells(id, page, each) {
			page.querySelectorAll('#the-list > tr[id]').forEach(function (row) {
				Array.prototype.forEach.call(row.cells, function (cell) {
					if (cell.classList.contains('column-' + id)) {
						each(cell, row.id);
					}
				});
			});
		}

		// A column that was just switched on gets its values from the same page,
		// asked for once more: the table, the open panel and whatever is being
		// edited in a row stay as they are.
		function fillShown() {
			var wanted = empty.filter(function (id) {
				return shown(id, document);
			});
			if (!wanted.length) {
				return;
			}
			wanted.forEach(function (id) {
				cells(id, document, function (cell) {
					if (!cell.innerHTML.trim()) {
						cell.textContent = '…';
					}
				});
			});

			window.fetch(window.location.href, { credentials: 'same-origin' }).then(function (response) {
				if (!response.ok) {
					throw new Error(String(response.status));
				}
				return response.text();
			}).then(function (html) {
				var page = new window.DOMParser().parseFromString(html, 'text/html');
				wanted.forEach(function (id) {
					// Not saved yet when that page was built: the request that
					// saves it calls this again.
					if (!shown(id, page)) {
						return;
					}
					var values = {};
					cells(id, page, function (cell, row) {
						values[row] = cell.innerHTML;
					});
					cells(id, document, function (cell, row) {
						cell.innerHTML = Object.prototype.hasOwnProperty.call(values, row) ? values[row] : '';
					});
					empty = empty.filter(function (other) {
						return other !== id;
					});
				});
			}).catch(function () {
				if (!leaving) {
					window.location.reload();
				}
			});
		}
	}

	buildTitleRow();
	boxTable();
	if (window.jQuery && window.brikpanelWcList) {
		bindPluginColumns(window.jQuery, window.brikpanelWcList);
	}
}());
