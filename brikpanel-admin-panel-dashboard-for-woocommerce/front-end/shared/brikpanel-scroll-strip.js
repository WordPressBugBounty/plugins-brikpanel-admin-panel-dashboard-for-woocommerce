/**
 * BrikPanel - a row of tabs that scrolls inside itself.
 *
 * Field test C: at phone widths the Google Sheets tab row pushed the whole page
 * sideways (the row neither wrapped nor scrolled), the Customer Analytics tabs
 * broke every label over two lines, and the orders status tabs faded out under
 * the search button whether or not anything was left to scroll to, while the
 * first tab was cut hard once the row was scrolled. A tab row keeps one line,
 * scrolls inside its own box and fades only at an edge that has more behind it.
 *
 * Mark a row with `data-bp-strip` (set up at DOMContentLoaded) or call
 * `brikpanelScrollStrip(el, opts)` for a row a script builds. The row's
 * children are the items. The look lives in brikpanel-scroll-strip.css.
 *
 * - The fades are a mask whose four stops the script sets as custom
 *   properties, physical left and right: in a right-to-left page the start is on
 *   the right. `scrollLeft` runs negative there, so positions use its absolute
 *   value.
 * - `endClear` / `startClear` (px, or the `data-bp-strip-end-clear` attribute):
 *   a band at that edge that stays clear of tabs, e.g. under the orders search
 *   button, which sits on top of the row. Tabs fade out before it.
 * - The active item (`active` selector) is kept fully in view on start, when it
 *   changes and when an item gets focus, by moving `scrollLeft` only: the page
 *   itself never scrolls.
 *
 * Usage:
 *   var strip = window.brikpanelScrollStrip && window.brikpanelScrollStrip(el, { endClear: 58 });
 *   strip.sync();                    // after changing the items outside the observers
 *   brikpanelScrollStrip.inspect();  // state of every strip, for the test kit
 *
 * The second half of the file is about pop-ups that hold the page still
 * (window.brikpanelScrollLock), see there.
 */
(function (window, document) {
	'use strict';

	if (window.brikpanelScrollStrip) {
		return;
	}

	var ACTIVE = '.is-active, .current, .active, [aria-selected="true"], [aria-current="page"]';
	var strips = [];
	var byEl = typeof window.WeakMap === 'function' ? new window.WeakMap() : null;
	var resizeObserver = null;

	function num(v, fallback) {
		var n = parseFloat(v);
		return isFinite(n) ? n : fallback;
	}

	function Strip(el, opts) {
		opts = opts || {};
		this.el = el;
		this.fade = num(opts.fade != null ? opts.fade : el.getAttribute('data-bp-strip-fade'), 28);
		this.endClear = num(opts.endClear != null ? opts.endClear : el.getAttribute('data-bp-strip-end-clear'), 0);
		this.startClear = num(opts.startClear != null ? opts.startClear : el.getAttribute('data-bp-strip-start-clear'), 0);
		this.active = opts.active || el.getAttribute('data-bp-strip-active') || ACTIVE;
		this.frame = 0;
		this.lastActive = null;
		this.state = { hiddenStart: false, hiddenEnd: false, fadeStart: false, fadeEnd: false };
		var self = this;
		this.onScroll = function () {
			self.schedule(false);
		};
		this.onFocus = function (e) {
			var item = self.itemOf(e.target);
			if (item) {
				self.reveal(item);
			}
		};
	}

	Strip.prototype.rtl = function () {
		return window.getComputedStyle(this.el).direction === 'rtl';
	};

	// The direct child of the strip that holds a node, or null.
	Strip.prototype.itemOf = function (node) {
		while (node && node.parentNode !== this.el) {
			node = node.parentNode;
		}
		return node && node.nodeType === 1 ? node : null;
	};

	Strip.prototype.activeItem = function () {
		var hit = null;
		try {
			hit = this.el.querySelector(this.active);
		} catch (e) {
			hit = null;
		}
		return hit ? this.itemOf(hit) || hit : null;
	};

	// Move the row (never the page) so the item sits inside the clear part.
	Strip.prototype.reveal = function (item) {
		if (!item || !this.el.isConnected) {
			return;
		}
		var box = this.el.getBoundingClientRect();
		var r = item.getBoundingClientRect();
		var rtl = this.rtl();
		var leftClear = (rtl ? this.endClear : this.startClear);
		var rightClear = (rtl ? this.startClear : this.endClear);
		var hasMore = this.el.scrollWidth > this.el.clientWidth + 1;
		if (!hasMore) {
			return;
		}
		// A fade covers the edge too: keep the item clear of it.
		var left = box.left + leftClear + this.fade;
		var right = box.right - rightClear - this.fade;
		var delta = 0;
		if (r.width > right - left) {
			delta = r.left - left;
		} else if (r.left < left) {
			delta = r.left - left;
		} else if (r.right > right) {
			delta = r.right - right;
		}
		if (Math.abs(delta) >= 1) {
			this.el.scrollLeft += delta;
		}
	};

	Strip.prototype.sync = function () {
		var el = this.el;
		if (!el.isConnected) {
			this.destroy();
			return;
		}
		var max = el.scrollWidth - el.clientWidth;
		var pos = Math.abs(el.scrollLeft);
		var hiddenStart = max > 1 && pos > 1;
		var hiddenEnd = max > 1 && max - pos > 1;
		var rtl = this.rtl();
		var hiddenLeft = rtl ? hiddenEnd : hiddenStart;
		var hiddenRight = rtl ? hiddenStart : hiddenEnd;
		var leftClear = rtl ? this.endClear : this.startClear;
		var rightClear = rtl ? this.startClear : this.endClear;
		var s = el.style;
		// Mask stops: [0 .. l0] transparent, [l0 .. l1] fade in, then opaque up
		// to [r1 .. r0] from the right edge. A side with nothing behind it keeps
		// its clear band opaque, so a last tab that rests there is not hidden.
		s.setProperty('--bp-strip-l0', (hiddenLeft ? leftClear : 0) + 'px');
		s.setProperty('--bp-strip-l1', (hiddenLeft ? leftClear + this.fade : 0) + 'px');
		s.setProperty('--bp-strip-r0', (hiddenRight ? rightClear : 0) + 'px');
		s.setProperty('--bp-strip-r1', (hiddenRight ? rightClear + this.fade : 0) + 'px');
		el.classList.toggle('bp-strip--masked', hiddenLeft || hiddenRight);
		el.classList.toggle('bp-strip--more-start', hiddenStart);
		el.classList.toggle('bp-strip--more-end', hiddenEnd);
		this.state = { hiddenStart: hiddenStart, hiddenEnd: hiddenEnd, fadeStart: hiddenStart, fadeEnd: hiddenEnd };
	};

	Strip.prototype.schedule = function (checkActive) {
		var self = this;
		if (checkActive) {
			self.pendingActive = true;
		}
		if (self.frame) {
			return;
		}
		self.frame = window.requestAnimationFrame(function () {
			self.frame = 0;
			if (self.pendingActive) {
				self.pendingActive = false;
				var a = self.activeItem();
				if (a && a !== self.lastActive) {
					self.lastActive = a;
					self.reveal(a);
				}
			}
			self.sync();
		});
	};

	Strip.prototype.destroy = function () {
		var el = this.el;
		if (!el) {
			return;
		}
		el.removeEventListener('scroll', this.onScroll);
		el.removeEventListener('focusin', this.onFocus);
		if (resizeObserver) {
			resizeObserver.unobserve(el);
		}
		if (this.mutations) {
			this.mutations.disconnect();
		}
		if (byEl) {
			byEl['delete'](el);
		}
		var i = strips.indexOf(this);
		if (i > -1) {
			strips.splice(i, 1);
		}
		this.el = null;
	};

	function find(el) {
		if (byEl) {
			return byEl.get(el) || null;
		}
		for (var i = 0; i < strips.length; i++) {
			if (strips[i].el === el) {
				return strips[i];
			}
		}
		return null;
	}

	function brikpanelScrollStrip(el, opts) {
		if (!el || el.nodeType !== 1) {
			return null;
		}
		var existing = find(el);
		if (existing) {
			return existing;
		}
		if (!el.hasAttribute('data-bp-strip')) {
			el.setAttribute('data-bp-strip', '');
		}
		var strip = new Strip(el, opts);
		strips.push(strip);
		if (byEl) {
			byEl.set(el, strip);
		}
		el.addEventListener('scroll', strip.onScroll, { passive: true });
		el.addEventListener('focusin', strip.onFocus);
		if (typeof window.ResizeObserver === 'function') {
			if (!resizeObserver) {
				resizeObserver = new window.ResizeObserver(function (entries) {
					for (var i = 0; i < entries.length; i++) {
						var s = find(entries[i].target);
						if (s) {
							s.schedule(true);
						}
					}
				});
			}
			resizeObserver.observe(el);
		} else {
			window.addEventListener('resize', function () {
				if (strip.el) {
					strip.schedule(true);
				}
			});
		}
		if (typeof window.MutationObserver === 'function') {
			// New items, or another item became the active one.
			strip.mutations = new window.MutationObserver(function () {
				strip.schedule(true);
			});
			strip.mutations.observe(el, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['class', 'aria-selected', 'aria-current']
			});
		}
		if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
			document.fonts.ready.then(function () {
				if (strip.el) {
					strip.lastActive = null;
					strip.schedule(true);
				}
			});
		}
		// First paint: the active item in view, then the fades.
		var active = strip.activeItem();
		if (active) {
			strip.lastActive = active;
			strip.reveal(active);
		}
		strip.sync();
		return strip;
	}

	// Every `[data-bp-strip]` under `root` (default: the document).
	brikpanelScrollStrip.auto = function (root) {
		var list = (root || document).querySelectorAll('[data-bp-strip]');
		for (var i = 0; i < list.length; i++) {
			brikpanelScrollStrip(list[i]);
		}
	};

	// For the test kit: where content is hidden and where the fades are.
	brikpanelScrollStrip.inspect = function () {
		return strips.filter(function (s) {
			return s.el && s.el.isConnected;
		}).map(function (s) {
			s.sync();
			var a = s.activeItem();
			var visible = null;
			if (a) {
				var box = s.el.getBoundingClientRect();
				var r = a.getBoundingClientRect();
				var rtl = s.rtl();
				var leftClear = rtl ? s.endClear : s.startClear;
				var rightClear = rtl ? s.startClear : s.endClear;
				visible = r.left >= box.left + leftClear - 1 && r.right <= box.right - rightClear + 1;
			}
			return {
				sel: s.el.tagName.toLowerCase() + '.' + String(s.el.getAttribute('class') || '').trim().split(/\s+/).slice(0, 3).join('.'),
				hiddenStart: s.state.hiddenStart,
				hiddenEnd: s.state.hiddenEnd,
				fadeStart: s.el.classList.contains('bp-strip--more-start') && s.el.classList.contains('bp-strip--masked'),
				fadeEnd: s.el.classList.contains('bp-strip--more-end') && s.el.classList.contains('bp-strip--masked'),
				activeVisible: visible
			};
		});
	};

	window.brikpanelScrollStrip = brikpanelScrollStrip;

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', function () {
			brikpanelScrollStrip.auto();
		});
	} else {
		brikpanelScrollStrip.auto();
	}
})(window, document);

/**
 * BrikPanel - pop-up scroll locks. In this file and not in one of its own: the
 * screens whose windows hold the page load the tab row anyway, and a screen's
 * files are counted (.claude/rules/hiz.md).
 *
 * 1. A pop-up stops the page behind it from scrolling with `body { overflow:
 * hidden }`, set inline (Advanced Shipment Tracking's tracking panel on the
 * orders list) or through a class (`body.modal-open` of Thickbox and the media
 * library, the products list's own drawer). That holds the page still only
 * while <html> does not clip: the browser then hands body's overflow to the
 * window. The orders and products lists clip <html> sideways (`overflow-x:
 * clip`, so a stray wide element cannot push the page sideways on a phone),
 * and there the lock clipped <body> to the height of the window instead: the
 * page jumped to the top and stayed there after the pop-up closed.
 *
 * While a pop-up holds such a lock, <html> stops clipping
 * (html.brikpanel-scroll-held in brikpanel-scroll-lock.css), so the lock
 * reaches the window again, and the scroll position is put back in case the
 * page had already jumped. Where <body> itself is the scrolling box (phones),
 * the lock already holds the page and nothing is changed.
 *
 * 2. Whatever holds the page (such a lock, or html.brikpanel-modal-lock of the
 * orders list's own windows), its scrollbar goes with it. Where the browser
 * draws scrollbars (Windows, Linux) that made the page wider: the list and the
 * bar on top moved 15px sideways as a window opened, and back as it closed. The
 * room the scrollbar took stays empty meanwhile (keepRoom()), on every screen
 * that loads this file.
 */
(function () {
	'use strict';

	function start() {
		var html = document.documentElement;
		var body = document.body;
		if (!body || !('MutationObserver' in window)) return;

		var held = false;
		// Body's overflow and own inline overflow while no pop-up holds it.
		var freeY = window.getComputedStyle(body).overflowY;
		var freeInline = body.style.overflow;
		var lastX = window.scrollX;
		var lastY = window.scrollY;

		window.addEventListener('scroll', function () {
			if (held) return;
			lastX = window.scrollX;
			lastY = window.scrollY;
		}, { passive: true });

		function clips(value) {
			return value === 'hidden' || value === 'clip';
		}

		function sync() {
			var locked = clips(window.getComputedStyle(body).overflowY);
			if (!locked) {
				if (held) {
					held = false;
					html.classList.remove('brikpanel-scroll-held');
					// WooCommerce's modals leave `overflow: auto` behind, which would
					// make <body> the scrolling box under a clipping <html>.
					if (!freeInline && /^(auto|scroll)$/.test(body.style.overflow)) body.style.overflow = '';
					window.scrollTo(lastX, lastY);
				}
				freeY = window.getComputedStyle(body).overflowY;
				freeInline = body.style.overflow;
				return;
			}
			if (held || freeY !== 'visible') return;
			var hs = window.getComputedStyle(html);
			// Nothing to do while <html> does not clip, or while another lock
			// already holds <html> itself.
			if ((hs.overflowX === 'visible' && hs.overflowY === 'visible') || clips(hs.overflowY)) return;
			held = true;
			html.classList.add('brikpanel-scroll-held');
			window.scrollTo(lastX, lastY);
		}

		// ---- the room of the page's scrollbar -------------------------------
		var room = 0; // its width, known while nothing holds the page
		var given = []; // [element, style property] standing in for it now
		var asked = false; // this lock has been looked at

		function pageHeld() {
			return clips(window.getComputedStyle(html).overflowY) || clips(window.getComputedStyle(body).overflowY);
		}

		function measure() {
			if (!pageHeld()) room = Math.max(0, window.innerWidth - html.clientWidth);
		}

		function give(element, property, px) {
			element.style[property] = px + 'px';
			given.push([element, property]);
		}

		function giveBack() {
			given.forEach(function (one) {
				one[0].style[one[1]] = '';
			});
			given = [];
		}

		function keepRoom() {
			if (!pageHeld()) {
				asked = false;
				if (!given.length) return;
				giveBack();
				window.requestAnimationFrame(measure); // the window may have changed its size meanwhile
				return;
			}
			if (asked) return;
			asked = true;
			if (!room) return;
			give(html, 'paddingRight', room);
			// A lock that leaves the scrollbar where it is takes no room.
			if (window.innerWidth - html.clientWidth >= room) {
				giveBack();
				return;
			}
			// What is pinned to the window and reaches the side the scrollbar was
			// on: the bar on top, WordPress's own, and right to left the menu.
			['brikpanel-topbar', 'wpadminbar', 'adminmenuback', 'adminmenuwrap'].forEach(function (id) {
				var element = document.getElementById(id);
				if (!element || window.getComputedStyle(element).position !== 'fixed') return;
				if (Math.abs(element.getBoundingClientRect().right - window.innerWidth) >= 1) return;
				if (id === 'wpadminbar') give(element, 'width', window.innerWidth - room); // 100% wide
				else give(element, 'right', room);
			});
		}

		function syncAll() {
			sync();
			keepRoom();
		}

		// The scrollbar comes and goes with the length of the page. The observer
		// also answers once by itself, after the browser's own layout: measuring
		// here would lay the page out while the lists are still being built.
		if ('ResizeObserver' in window) new window.ResizeObserver(measure).observe(html);
		else measure();

		var watch = { attributes: true, attributeFilter: ['class', 'style'] };
		var observer = new MutationObserver(syncAll);
		observer.observe(body, watch);
		observer.observe(html, watch);
		window.addEventListener('resize', function () {
			sync();
			measure();
		});

		// For a window that measures itself in the same breath as it holds the
		// page: the observer's turn comes only after its script.
		window.brikpanelScrollLock = { sync: syncAll };
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start);
	} else {
		start();
	}
})();
