/**
 * BrikPanel: replaces old copies of our files. Loaded by
 * brikpanel-fresh-files.js only on a page that got one; see
 * includes/brikpanel-fresh-files.php.
 */
(function (w, d) {
	'use strict';

	var C = w.brikpanelFresh;
	var files = C && C.files;
	if (!files || !files.length || !w.fetch) return;

	var here, tab;
	try {
		here = read(w.localStorage); // this browser: { v, skip, wait, seen }
		tab = read(w.sessionStorage); // this tab: { v, done: { address: 1 } }
	} catch (e) {
		return; // without a memory a page could reload again and again
	}

	function read(store) {
		var o = null;
		try { o = JSON.parse(store.getItem(C.k)); } catch (e) { /* not ours */ }
		if (!o || o.v !== C.v) o = { v: C.v };
		store.setItem(C.k, JSON.stringify(o)); // throws where nothing is kept
		return o;
	}
	function keep(store, o) {
		store.setItem(C.k, JSON.stringify(o));
	}

	/** The file past the browser's cache; the browser's own copy is replaced on the way. */
	function ask(file) {
		return fetch(file.url, { cache: 'reload', credentials: 'same-origin' }).then(function (r) {
			if (!r.ok) throw new Error(String(r.status));
			return r.arrayBuffer();
		}).then(function (body) {
			file.got = body.byteLength;
			file.right = file.got === file.size;
			if (!file.right) file.whole = whole(body);
			return file;
		}).catch(function () {
			file.lost = true; // not there, or no connection: not ours to say
			return file;
		});
	}
	/** Our own files are indented; a copy that a host squeezed on the way is not. */
	function whole(body) {
		var lines = new TextDecoder().decode(body).split('\n');
		var indented = lines.filter(function (line) { return /^[\t ]+\S/.test(line); }).length;
		return lines.length >= 20 && indented / lines.length >= 0.2;
	}

	// One file tells which case this is; a host that squeezes them all changes every size.
	ask(files[0]).then(function (first) {
		if (!first.right && !first.lost && !first.whole) {
			here.skip = 1;
			keep(w.localStorage, here);
			return;
		}
		// Known to be stuck, and it still is: no need to ask for all of them again.
		if (first.whole && here.seen) files = [first];
		Promise.all(files.slice(1).map(ask)).then(decide);
	});

	function decide() {
		tab.done = tab.done || {};
		var now = Date.now();
		var right = files.filter(function (f) { return f.right; });
		if (right.some(function (f) { return !tab.done[f.url]; })) {
			// Not now: the browser's copy is right already, and the next page looks again.
			if (!C.reload || C.used) return;
			right.forEach(function (f) { tab.done[f.url] = 1; });
			keep(w.sessionStorage, tab);
			// true: Firefox keeps stylesheets in its memory too and would use the old
			// one again; only a full reload goes past that. Other browsers ignore it.
			w.location.reload(true);
			return;
		}
		// The server side sends the old one even when asked past every browser cache.
		var stuck = files.filter(function (f) { return f.whole; });
		// A page opened while BrikPanel was being updated differs once. Twice is a cache.
		var again = here.seen && now - here.seen > 5000;
		if (stuck.length) here.seen = here.seen || now;
		// Nobody to tell, or right on the server and old here all the same: look again in a while.
		if (!stuck.length || !C.note) here.wait = now + 600000;
		keep(w.localStorage, here);
		if (stuck.length && again && C.note) note(stuck);
	}

	function el(tag, cls, text) {
		var e = d.createElement(tag);
		if (cls) e.className = cls;
		if (text) e.textContent = text;
		return e;
	}
	function note(stuck) {
		var N = C.note;
		if (d.querySelector('.bp-netw:not([hidden]), dialog[open]')) return;
		var box = el('div', 'bp-netw');
		var card = el('div', 'bp-netw__card');
		var title = el('p', 'bp-netw__title', N.title);
		var text = el('p', 'bp-netw__text', N.text);
		var x = el('button', 'bp-netw__x', '×');
		// Words that are not translated keep their own order in a right-to-left admin.
		title.dir = text.dir = 'auto';
		box.id = 'brikpanel-fresh-note';
		box.setAttribute('role', 'status');
		x.type = 'button';
		x.setAttribute('aria-label', N.close);
		x.addEventListener('click', function () {
			here.skip = 1;
			keep(w.localStorage, here);
			box.remove();
		});
		card.append(x, title, text);
		if (N.cache) card.append(button(N, stuck, text));
		box.append(card);
		// The look comes past the caches too, and the box only with it.
		var css = el('link');
		css.rel = 'stylesheet';
		css.href = N.css + '&t=' + Date.now();
		css.addEventListener('load', function () { d.body.append(box); });
		d.head.append(css);
	}
	/** The top bar's own cache button, then another look at the files. */
	function button(N, stuck, text) {
		var b = el('button', 'bp-netw__copy', N.cache.clear);
		b.type = 'button';
		b.addEventListener('click', function () {
			b.disabled = true;
			b.textContent = N.cache.busy;
			fetch(N.cache.url, {
				method: 'POST',
				credentials: 'same-origin',
				body: new URLSearchParams({ action: N.cache.action, security: N.cache.nonce, cache_id: 'all' })
			}).catch(function () { /* the files tell */ }).then(function () {
				return Promise.all(stuck.map(ask));
			}).then(function () {
				if (stuck.every(function (f) { return f.right; })) {
					w.location.reload();
					return;
				}
				text.textContent = N.still;
				b.remove();
			});
		});
		return b;
	}
}(window, document));
