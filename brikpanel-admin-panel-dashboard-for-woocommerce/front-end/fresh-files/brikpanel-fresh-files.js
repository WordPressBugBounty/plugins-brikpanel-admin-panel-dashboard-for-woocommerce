/* BrikPanel: did the page get an old copy of one of our files? Printed inline
 * at the top of <head> by includes/brikpanel-fresh-files.php (read that file's
 * header first). Makes no request; the repair is loaded only when needed. */
(function (w, d, p) {
	var C = w.brikpanelFresh;
	if (!C || !p || !p.getEntriesByType || w.top !== w.self) return;
	try { p.setResourceTimingBufferSize(1000); } catch (e) { /* the browser's own length stays */ }
	['pointerdown', 'keydown'].forEach(function (type) {
		w.addEventListener(type, function () { C.used = true; }, { capture: true, once: true, passive: true });
	});
	// Left alone in this browser: for this version (skip) or for a while (wait).
	function quiet() {
		try {
			var o = JSON.parse(w.localStorage.getItem(C.k));
			return !!o && o.v === C.v && (o.skip || o.wait > Date.now());
		} catch (e) { return false; }
	}
	function check() {
		if (C.files) return;
		var got = {}, old = [];
		p.getEntriesByType('resource').forEach(function (r) { got[r.name] = r.decodedBodySize; });
		[].forEach.call(d.querySelectorAll('[data-bp-size]'), function (el) {
			var url = el.src || el.href, size = +el.getAttribute('data-bp-size');
			// Nothing or 0: the browser does not say.
			if (got[url] && got[url] !== size) old.push({ url: url, size: size });
		});
		if (!old.length || quiet()) return;
		C.files = old;
		var s = d.createElement('script');
		s.src = C.src + '&t=' + Date.now();
		(d.head || d.documentElement).appendChild(s);
	}
	d.addEventListener('DOMContentLoaded', check);
	w.addEventListener('load', check);
}(window, document, window.performance));
