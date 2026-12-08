/**
 * BrikPanel first data with the page (3.3.61), see includes/brikpanel-first-data.php.
 *
 * Printed at the top of <head>: sends the screen's first request at once,
 * while the browser is still reading the page. The screen's own script takes
 * the answer instead of asking again:
 *
 *   brikpanelFirstData.json(action, fields)  a promise of the parsed answer
 *                                            (like fetch().then(r => r.json())),
 *                                            or null: ask yourself
 *   brikpanelFirstData.jq(ajaxOptions)       for $.ajax screens: runs success,
 *                                            error and complete like $.ajax and
 *                                            returns an object with abort(), or
 *                                            null: ask yourself
 *   brikpanelFirstData.state(action)         the fields sent (QA), or null
 *
 * Each answer is taken once, and only for exactly the same fields (the nonce
 * aside): any difference cancels the early request and the screen asks itself.
 */
(function () {
    'use strict';

    if (window.brikpanelFirstData) {
        return;
    }

    var reqs = {};
    var NONCE_FIELDS = { security: 1, _ajax_nonce: 1, nonce: 1, _wpnonce: 1 };

    // The fields as [name, value] pairs, nested objects flattened the way
    // jQuery sends them (a[b]=c, a[]=c).
    function flatten(obj, prefix, out) {
        var list = Array.isArray(obj);
        Object.keys(obj || {}).forEach(function (k) {
            var v = obj[k];
            var name = prefix ? prefix + '[' + (list ? '' : k) + ']' : k;
            if (v === null || v === undefined || typeof v === 'function') {
                return;
            }
            if (typeof v === 'object') {
                flatten(v, name, out);
                return;
            }
            out.push([name, String(v)]);
        });
        return out;
    }

    // What decides the answer: every field but the action and the nonce, an
    // empty value counted as absent (the server reads both alike).
    function signature(fields) {
        return flatten(fields, '', []).filter(function (p) {
            return p[1] !== '' && p[0] !== 'action' && !NONCE_FIELDS[p[0]];
        }).map(function (p) {
            return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]);
        }).sort().join('&');
    }

    // Values only the browser knows. A step returns the fields to send, or
    // null to send nothing (the screen then asks itself, as before 3.3.61).
    var adjust = {
        // Products list: a phone lists from the first page, and coming back
        // from a product reloads the pages it had scrolled through (its own,
        // bigger request).
        products: function (f) {
            var phone = !!(window.matchMedia && window.matchMedia('(max-width: 782px)').matches);
            if (!phone) {
                return f;
            }
            try {
                if (window.sessionStorage.getItem('bplPhoneSpot:' + window.location.pathname)) {
                    return null;
                }
            } catch (e) {
                // Storage off: no place to come back to.
            }
            f.page = 1;
            return f;
        },
        // Orders: the summary's period is kept in this browser.
        ordersRange: function (f, d) {
            try {
                var saved = window.localStorage.getItem('brikpanelOrdersOverviewRange');
                if (saved && d && Array.isArray(d.ranges) && d.ranges.indexOf(saved) > -1) {
                    f.range = saved;
                }
            } catch (e) {
                // Storage off: the default period.
            }
            return f;
        }
    };

    function go(cfg) {
        if (!cfg || !cfg.url || !Array.isArray(cfg.reqs) || typeof window.fetch !== 'function' || typeof window.URLSearchParams !== 'function') {
            return;
        }
        cfg.reqs.forEach(function (r) {
            if (!r || !r.action || reqs[r.action]) {
                return;
            }
            var fields = r.fields && typeof r.fields === 'object' ? r.fields : {};
            if (r.adjust && adjust[r.adjust]) {
                try {
                    fields = adjust[r.adjust](fields, r.data || {});
                } catch (e) {
                    fields = null;
                }
            }
            if (!fields) {
                return;
            }
            var body = new window.URLSearchParams();
            body.append('action', r.action);
            if (r.nonce) {
                body.append(r.nonceField || 'security', r.nonce);
            }
            flatten(fields, '', []).forEach(function (p) {
                body.append(p[0], p[1]);
            });
            var ctrl = typeof window.AbortController === 'function' ? new window.AbortController() : null;
            var promise = window.fetch(cfg.url, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                body: body,
                signal: ctrl ? ctrl.signal : undefined
            }).then(function (res) {
                return res.text().then(function (text) {
                    return { ok: res.ok, status: res.status, text: text };
                });
            });
            // Nobody may take it (the screen fails before it starts).
            promise.catch(function () {});
            reqs[r.action] = { sig: signature(fields), fields: fields, promise: promise, ctrl: ctrl, taken: false };
        });
    }

    // The early request for these fields, once; null (and the early request
    // cancelled) when the screen asks for anything else.
    function claim(action, fields) {
        var r = reqs[action];
        if (!r || r.taken) {
            return null;
        }
        r.taken = true;
        if (signature(fields) !== r.sig) {
            if (r.ctrl) {
                try { r.ctrl.abort(); } catch (e) { /* already over */ }
            }
            return null;
        }
        return r;
    }

    function json(action, fields) {
        var r = claim(action, fields);
        if (!r) {
            return null;
        }
        return r.promise.then(function (res) {
            return JSON.parse(res.text);
        });
    }

    function jq(opts) {
        if (!opts || !opts.data || typeof opts.data !== 'object' || !opts.data.action) {
            return null;
        }
        var r = claim(opts.data.action, opts.data);
        if (!r) {
            return null;
        }
        var settled = false;
        var timer = null;
        var ctx = opts.context || opts;
        var xhr = {
            readyState: 1,
            status: 0,
            statusText: '',
            responseText: '',
            abort: function (reason) {
                if (!settled && r.ctrl) {
                    try { r.ctrl.abort(); } catch (e) { /* already over */ }
                }
                fail(reason || 'abort');
                return xhr;
            }
        };
        function call(fn, args) {
            if (typeof fn === 'function') {
                fn.apply(ctx, args);
            }
        }
        function end() {
            settled = true;
            if (timer) {
                clearTimeout(timer);
            }
            xhr.readyState = 4;
        }
        function fail(textStatus) {
            if (settled) {
                return;
            }
            end();
            xhr.statusText = textStatus;
            call(opts.error, [xhr, textStatus, '']);
            call(opts.complete, [xhr, textStatus]);
        }
        if (opts.timeout > 0) {
            timer = setTimeout(function () { xhr.abort('timeout'); }, opts.timeout);
        }
        r.promise.then(function (res) {
            if (settled) {
                return;
            }
            xhr.status = res.status;
            xhr.responseText = res.text;
            if (!res.ok) {
                fail('error');
                return;
            }
            var data;
            try {
                var text = typeof opts.dataFilter === 'function' ? opts.dataFilter.call(ctx, res.text, 'json') : res.text;
                data = typeof text === 'string' ? JSON.parse(text) : text;
            } catch (e) {
                fail('parsererror');
                return;
            }
            end();
            xhr.statusText = 'success';
            call(opts.success, [data, 'success', xhr]);
            call(opts.complete, [xhr, 'success']);
        }, function () {
            fail('error');
        });
        return xhr;
    }

    function state(action) {
        var r = reqs[action];
        return r ? r.fields : null;
    }

    window.brikpanelFirstData = { go: go, json: json, jq: jq, state: state };
})();
