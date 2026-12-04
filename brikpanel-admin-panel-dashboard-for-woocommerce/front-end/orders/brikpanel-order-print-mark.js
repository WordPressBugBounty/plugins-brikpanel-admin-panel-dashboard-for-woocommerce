/**
 * BrikPanel: the printed mark on the orders list and the order page
 * (front-end/orders/brikpanel-order-print.php, the "Printed mark" setting).
 *
 * A summary prints in a new tab. As it opens, the print page tells the store's
 * other tabs which orders it just marked, and what their Print button now says,
 * through a BroadcastChannel (front-end/orders/brikpanel-order-print.js). This
 * script puts the green dot on every Print button of those orders: the list's
 * printer, the button in the compact list's order panel, also in panels not
 * built yet (each row keeps its panel in a template), and the order page's
 * header button. A browser without BroadcastChannel shows the dot on reload.
 *
 * No text of its own: the words come from the print page, written by PHP.
 */
(function () {
	'use strict';

	var cfg = window.brikpanelPrintMark || {};
	if (!cfg.channel || typeof window.BroadcastChannel !== 'function') {
		return;
	}

	// Every Print button of the order, including those inside row templates.
	function buttonsOf(id) {
		var selector = '[data-bp-print-order="' + id + '"]';
		var found = Array.prototype.slice.call(document.querySelectorAll(selector));
		Array.prototype.forEach.call(document.querySelectorAll('template.bp-order-detail-tpl'), function (template) {
			found = found.concat(Array.prototype.slice.call(template.content.querySelectorAll(selector)));
		});
		return found;
	}

	function mark(button, label) {
		button.classList.add('is-printed');
		if (!button.querySelector('.brikpanel-print-dot')) {
			var dot = document.createElement('span');
			dot.className = 'brikpanel-print-dot';
			dot.setAttribute('aria-hidden', 'true');
			button.appendChild(dot);
		}
		if (label) {
			button.setAttribute('title', label);
			// A button that shows only its printer is named by the label; one that
			// shows its word ("Print") keeps the word as its name.
			if (button.hasAttribute('aria-label')) {
				button.setAttribute('aria-label', label);
			}
		}
	}

	var channel;
	try {
		channel = new window.BroadcastChannel(cfg.channel);
	} catch (e) {
		return;
	}
	channel.addEventListener('message', function (event) {
		var data = event && event.data && typeof event.data === 'object' ? event.data : {};
		var label = typeof data.label === 'string' ? data.label : '';
		(Array.isArray(data.ids) ? data.ids : []).forEach(function (raw) {
			var id = parseInt(raw, 10);
			if (id > 0) {
				buttonsOf(id).forEach(function (button) {
					mark(button, label);
				});
			}
		});
	});
})();
