/**
 * BrikPanel admin sync (3.3.61), see brikpanel-admin-sync.php.
 *
 * One tab per site and person (the one on screen last) asks for everything
 * the open BrikPanel screens need, in one request, and hands the answer to the
 * other tabs. The tab that asks holds a Web Lock; on http stores, where
 * browsers offer no Web Locks, a short lease in localStorage. Nothing is asked
 * when a page opens: the page printed its first values.
 *
 * Window API, window.brikpanelAdminSync:
 *   on(id, fn)                    fn(data) in every tab when part `id` arrives
 *   provide(id, {args, handle})   this tab needs part `id`: args() returns its
 *                                 arguments (in the asking tab), handle(data)
 *                                 runs only in the asking tab (one handler for
 *                                 a shared queue, like new orders)
 *   now(ids)                      ask for these parts as soon as possible
 *   state()                       what this tab knows (QA)
 *
 * Every answer also fires 'brikpanel:data-version' on document with the shared
 * data version, which the dashboard and the Orders list follow. When the
 * session ends (logged out) the requests stop and 'brikpanel:admin-sync-stop'
 * fires, so a screen can say its figures are no longer live.
 *
 * A part with a handler (provide) is asked for only by a tab that has the
 * handler: when the asking tab has none (its page loads no such script), it
 * hands the part to the tabs that have one ('serve'), in a fixed order: the
 * first asks at once, the next one 3 seconds later if nobody has asked by then
 * (a tab that died without saying so keeps its record for up to 2 minutes).
 * As a last resort a tab with the handler asks itself when nobody asked for
 * much longer than the part's interval.
 */
(function () {
    'use strict';

    var cfg = window.brikpanelAdminSyncCfg;
    if (!cfg || !cfg.ajaxUrl || !cfg.parts || window.brikpanelAdminSync) {
        return;
    }

    var BLOG = parseInt(cfg.blog, 10) || 0;
    var USER = parseInt(cfg.user, 10) || 0;
    var PREFIX = 'brikpanel_as_' + BLOG + '_' + USER + '_';
    var LOCK = 'brikpanel-admin-sync-' + BLOG + '-' + USER;
    var TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
    var TICK = 5000;            // how often the asking tab looks at what is due
    var TAB_STALE = 120000;     // a tab record older than this is a closed tab
    var LEASE_RENEW = 5000;
    // A tab on screen renews its lease every 5 seconds; browsers wake hidden
    // tabs only about once a minute, so their lease can be a minute old and
    // still be alive. A tab that closes without saying so is replaced after this.
    var LEASE_STALE_VISIBLE = 15000;
    var LEASE_STALE_HIDDEN = 90000;
    var EARLY = 0.75;           // a part due at 75% of its interval rides along
    var MAX_BACKOFF = 300000;
    var WATCH = 30000;          // how often a tab looks after the parts it handles
    var WATCH_MIN = 150000;     // ... and asks itself after this long without an answer
    var SERVE_STEP = 3000;      // a handed-over part: the next tab in line asks after this

    // ---------------------------------------------------------------------
    // Shared state: localStorage, kept in memory when storage is blocked
    // ---------------------------------------------------------------------
    var memory = {};
    var stored = true;
    function lsGet(key) {
        if (stored) {
            try { return window.localStorage.getItem(PREFIX + key); } catch (e) { stored = false; }
        }
        return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
    }
    function lsSet(key, value) {
        memory[key] = value;
        try { window.localStorage.setItem(PREFIX + key, value); } catch (e) { stored = false; }
    }
    function lsRemove(key) {
        delete memory[key];
        try { window.localStorage.removeItem(PREFIX + key); } catch (e) { /* ignore */ }
    }
    function lsJSON(key, fallback) {
        var raw = lsGet(key);
        if (!raw) return fallback;
        try {
            var v = JSON.parse(raw);
            return v == null ? fallback : v;
        } catch (e) { return fallback; }
    }

    // ---------------------------------------------------------------------
    // What this tab wants
    // ---------------------------------------------------------------------
    var listeners = {};   // id -> [fn]
    var providers = {};   // id -> { args, handle }
    var forced = {};      // id -> true: asked for with now()

    function known(id) {
        return Object.prototype.hasOwnProperty.call(cfg.parts, id);
    }
    function wanted() {
        var ids = {};
        Object.keys(listeners).forEach(function (id) { ids[id] = true; });
        Object.keys(providers).forEach(function (id) { ids[id] = true; });
        return Object.keys(ids).filter(known);
    }
    function provided() {
        return Object.keys(providers).filter(known);
    }
    function every(id) {
        return (parseInt(cfg.parts[id].every, 10) || 30) * 1000;
    }

    // Each tab says what it needs, which parts it handles and whether it is
    // on screen.
    function writeTab() {
        if (stopped) return;
        lsSet('tab_' + TAB_ID, JSON.stringify({ t: Date.now(), v: !document.hidden, n: wanted(), p: provided() }));
    }
    function removeTab() {
        lsRemove('tab_' + TAB_ID);
    }

    // The needs of every open tab: ids some visible tab wants, ids any tab
    // wants (for parts that keep running while every tab is hidden), and the
    // tabs that handle a part (lowest id first: every tab picks the same one).
    function allNeeds() {
        var visible = {};
        var any = {};
        var prov = {};
        var now = Date.now();
        var keys = [];
        if (stored) {
            try {
                for (var i = 0; i < window.localStorage.length; i++) {
                    var k = window.localStorage.key(i);
                    if (k && k.indexOf(PREFIX + 'tab_') === 0) keys.push(k.slice(PREFIX.length));
                }
            } catch (e) { stored = false; }
        }
        if (!stored) keys = Object.keys(memory).filter(function (k) { return k.indexOf('tab_') === 0; });
        keys.forEach(function (k) {
            var rec = lsJSON(k, null);
            if (!rec || (now - (rec.t || 0)) > TAB_STALE) {
                lsRemove(k);
                return;
            }
            (rec.n || []).forEach(function (id) {
                any[id] = true;
                if (rec.v) visible[id] = true;
            });
            var tab = k.slice(4);
            (rec.p || []).forEach(function (id) {
                (prov[id] = prov[id] || []).push(tab);
            });
        });
        // This tab's own needs count even before its record is written.
        wanted().forEach(function (id) {
            any[id] = true;
            if (!document.hidden) visible[id] = true;
        });
        provided().forEach(function (id) {
            var tabs = prov[id] = prov[id] || [];
            if (tabs.indexOf(TAB_ID) < 0) tabs.push(TAB_ID);
        });
        Object.keys(prov).forEach(function (id) { prov[id].sort(); });
        return { visible: visible, any: any, prov: prov };
    }

    // ---------------------------------------------------------------------
    // Messages between the tabs
    // ---------------------------------------------------------------------
    var channel = null;
    try {
        if (typeof BroadcastChannel === 'function') channel = new BroadcastChannel(LOCK);
    } catch (e) { channel = null; }

    function post(type, data) {
        if (channel) {
            try { channel.postMessage({ type: type, data: data || null }); } catch (e) { /* ignore */ }
            return;
        }
        lsSet('signal', JSON.stringify({ type: type, data: data || null, t: Date.now(), from: TAB_ID }));
    }

    function deliver(answer) {
        if (!answer || !answer.parts) return;
        Object.keys(answer.parts).forEach(function (id) {
            (listeners[id] || []).forEach(function (fn) {
                try { fn(answer.parts[id], answer); } catch (e) { /* one listener must not stop the others */ }
            });
        });
        var ver = parseInt(answer.ver, 10) || 0;
        if (ver) {
            try {
                document.dispatchEvent(new CustomEvent('brikpanel:data-version', { detail: { ver: ver, from: 'admin-sync' } }));
            } catch (e) { /* old WebView without CustomEvent */ }
        }
    }

    function onSignal(type, data) {
        if (type === 'answer') {
            deliver(data);
        } else if (type === 'now' && data && Array.isArray(data.ids)) {
            if (isLeader) askFor(data.ids);
        } else if (type === 'serve' && data && Array.isArray(data.ids) && Array.isArray(data.order)) {
            var rank = data.order.indexOf(TAB_ID);
            if (rank > -1) {
                setTimeout(function () { serve(data.ids, parseInt(data.at, 10) || 0); }, rank * SERVE_STEP);
            }
        } else if (type === 'fresh') {
            // A page just opened with a fresh nonce (a new login, say): the
            // asking tab tries again now instead of after its back-off.
            if (failures) {
                failures = 0;
                if (isLeader) tick();
            }
        } else if (type === 'stop') {
            stop();
        }
    }
    if (channel) {
        channel.onmessage = function (e) {
            if (e && e.data) onSignal(e.data.type, e.data.data);
        };
    }

    // ---------------------------------------------------------------------
    // Asking (only the leader tab)
    // ---------------------------------------------------------------------
    var isLeader = false;
    var started = false;
    var stopped = false;
    var busy = false;
    var failures = 0;
    var tickTimer = null;

    function nonce() {
        return lsGet('nonce') || cfg.nonce || '';
    }
    function lastTimes() {
        var last = lsJSON('last', {});
        return (last && typeof last === 'object') ? last : {};
    }
    function backoff(ms) {
        if (failures < 3) return ms;
        return Math.min(MAX_BACKOFF, ms * Math.pow(2, failures - 2));
    }

    // The parts due now: wanted by a tab on screen (or by any tab, for parts
    // that run hidden), and older than their interval. When one is due, the
    // others that are nearly due come along, so they share the request.
    // `mine`: asked for here. `serve`: parts other tabs handle and this one
    // cannot (asked here, their answer would have no handler), with those
    // tabs in the order they take it.
    function dueParts() {
        var needs = allNeeds();
        var last = lastTimes();
        var now = Date.now();
        var strict = [];
        var early = [];
        Object.keys(cfg.parts).forEach(function (id) {
            var part = cfg.parts[id];
            var need = needs.visible[id] || (part.hidden && needs.any[id]);
            if (!need && !forced[id]) return;
            var wait = backoff(every(id));
            var age = now - (parseInt(last[id], 10) || 0);
            if (forced[id] || age >= wait) strict.push(id);
            else if (age >= wait * EARLY) early.push(id);
        });
        var plan = { mine: [], serve: {} };
        (strict.length ? strict.concat(early) : []).forEach(function (id) {
            var tabs = needs.prov[id];
            if (providers[id] || !tabs || !tabs.length) {
                plan.mine.push(id);
            } else {
                var line = tabs.join(',');
                (plan.serve[line] = plan.serve[line] || []).push(id);
            }
        });
        return plan;
    }

    var servedAt = {};  // id -> when this tab last handed it to another tab

    function tick() {
        if (!isLeader || stopped || busy) return;
        var plan = dueParts();
        var now = Date.now();
        Object.keys(plan.serve).forEach(function (line) {
            // Once per interval: the answer moves the part's time on.
            var ids = plan.serve[line].filter(function (id) {
                return forced[id] || !servedAt[id] || now - servedAt[id] >= every(id);
            });
            if (!ids.length) return;
            ids.forEach(function (id) {
                servedAt[id] = now;
                delete forced[id];
            });
            post('serve', { ids: ids, order: line.split(','), at: now });
        });
        if (plan.mine.length) send(plan.mine, false);
    }

    // The asking tab handed over parts this tab handles: ask for the ones no
    // tab has asked for since (an earlier tab in line did, or is asking).
    function serve(ids, at) {
        if (stopped || busy) return;
        var last = lastTimes();
        ids = ids.filter(function (id) {
            if (!known(id) || !providers[id]) return false;
            var asked = Math.max(parseInt(last[id], 10) || 0, parseInt(lsGet('ask_' + id), 10) || 0);
            return asked < at;
        });
        if (ids.length) send(ids, false);
    }

    // Last resort for the parts this tab handles: nobody asked for one for
    // much longer than its interval (the asking tab cannot, or is stuck), so
    // the first tab that handles it asks itself.
    function watch() {
        if (stopped || busy || isLeader) return;
        var mine = provided();
        if (!mine.length) return;
        var needs = allNeeds();
        var last = lastTimes();
        var now = Date.now();
        var ids = mine.filter(function (id) {
            if (!cfg.parts[id].hidden && document.hidden) return false;
            var tabs = needs.prov[id] || [];
            if (tabs[0] !== TAB_ID) return false;
            return now - (parseInt(last[id], 10) || 0) > Math.max(3 * every(id), WATCH_MIN);
        });
        if (ids.length) send(ids, false);
    }

    function askFor(ids) {
        ids.filter(known).forEach(function (id) { forced[id] = true; });
        if (isLeader) tick();
        else if (started) post('now', { ids: ids });
        // Before the start the parts wait: they go with this tab's first look
        // when it takes the lead, or to the tab that has it (start()).
    }

    function send(ids, isRetry) {
        busy = true;
        var sentAt = Date.now();
        var parts = {};
        ids.forEach(function (id) {
            var p = providers[id];
            var args = {};
            if (p && typeof p.args === 'function') {
                try { args = p.args() || {}; } catch (e) { args = {}; }
            }
            parts[id] = args;
            delete forced[id];
            // Asking now: a tab later in line for a handed-over part waits.
            if (providers[id]) lsSet('ask_' + id, String(sentAt));
        });
        var token = nonce();
        var body = new FormData();
        body.append('action', 'brikpanel_admin_sync');
        body.append('security', token);
        body.append('parts', JSON.stringify(parts));
        fetch(cfg.ajaxUrl, { method: 'POST', credentials: 'same-origin', body: body })
            .then(function (r) {
                // 400 "0": logged out. 403: expired nonce or no access.
                if (r.status === 400) return { loggedOut: true };
                if (r.status === 403) return { forbidden: true };
                if (!r.ok) throw new Error('http');
                return r.json();
            })
            .then(function (res) {
                busy = false;
                if (res && res.loggedOut) {
                    post('stop');
                    stop();
                    return;
                }
                if (res && res.forbidden) {
                    // Another tab may hold a newer nonce: try it once.
                    if (!isRetry && nonce() !== token) {
                        send(ids, true);
                        return;
                    }
                    failed(ids);
                    return;
                }
                if (!res || !res.success || !res.data) {
                    failed(ids);
                    return;
                }
                failures = 0;
                var answer = res.data;
                if (answer.nonce) lsSet('nonce', String(answer.nonce));
                // Every part asked counts as answered, also one the server left
                // out (switched off since the page opened): asked again only
                // after its interval, not at the next look.
                var last = lastTimes();
                var now = Date.now();
                ids.forEach(function (id) { last[id] = now; });
                lsSet('last', JSON.stringify(last));
                // Parts with a handler here (a shared queue) are handled once,
                // in this tab; the rest go to every tab.
                var shared = { ver: answer.ver, t: answer.t, parts: {} };
                Object.keys(answer.parts || {}).forEach(function (id) {
                    if (providers[id] && typeof providers[id].handle === 'function') {
                        try { providers[id].handle(answer.parts[id]); } catch (e) { /* keep going */ }
                    } else {
                        shared.parts[id] = answer.parts[id];
                    }
                });
                deliver(shared);
                post('answer', shared);
            })
            .catch(function () {
                busy = false;
                failed(ids);
            });
    }

    function failed(ids) {
        failures++;
        // Count the failed parts as asked, so the back-off spaces the retries.
        var last = lastTimes();
        var now = Date.now();
        ids.forEach(function (id) { last[id] = now; });
        lsSet('last', JSON.stringify(last));
    }

    function startTicking() {
        if (tickTimer) return;
        tick();
        tickTimer = setInterval(tick, TICK);
    }
    function stopTicking() {
        if (tickTimer) {
            clearInterval(tickTimer);
            tickTimer = null;
        }
    }

    // ---------------------------------------------------------------------
    // Which tab asks
    // ---------------------------------------------------------------------
    var locks = (navigator.locks && typeof navigator.locks.request === 'function') ? navigator.locks : null;
    var waitCtrl = null;
    var releaseLock = null;
    var leaseTimer = null;

    function becomeLeader() {
        if (isLeader || stopped) return;
        isLeader = true;
        startTicking();
    }
    function stepDown() {
        if (!isLeader) return;
        isLeader = false;
        stopTicking();
    }

    // Web Locks: a tab coming on screen takes the lock (steal); the others
    // wait in line and take over when the holder closes.
    function requestLock(steal) {
        if (!locks || stopped) return;
        var opts = {};
        var ctrl = null;
        if (steal) {
            opts.steal = true;
        } else if (typeof AbortController === 'function') {
            ctrl = new AbortController();
            opts.signal = ctrl.signal;
            waitCtrl = ctrl;
        }
        locks.request(LOCK, opts, function () {
            if (waitCtrl === ctrl) waitCtrl = null;
            becomeLeader();
            return new Promise(function (resolve) { releaseLock = resolve; });
        }).then(function () {
            stepDown();
        }, function (err) {
            var wasLeader = isLeader;
            stepDown();
            if (wasLeader && !stopped && err && err.name === 'AbortError') requestLock(false);
        });
    }

    // Without Web Locks: a lease in localStorage, renewed every few seconds.
    // A tab on screen takes it from a tab that is not.
    function leaseTick() {
        if (stopped) return;
        var now = Date.now();
        var lease = lsJSON('lease', null);
        var visible = !document.hidden;
        var mine = lease && lease.id === TAB_ID;
        var free = !lease || (now - (lease.t || 0)) > (lease.v ? LEASE_STALE_VISIBLE : LEASE_STALE_HIDDEN);
        if (mine || free || (visible && !lease.v)) {
            lsSet('lease', JSON.stringify({ id: TAB_ID, t: now, v: visible }));
            becomeLeader();
        } else {
            stepDown();
        }
    }

    function stop() {
        if (stopped) return;
        stopped = true;
        stepDown();
        if (releaseLock) { releaseLock(); releaseLock = null; }
        if (waitCtrl) { waitCtrl.abort(); waitCtrl = null; }
        if (leaseTimer) {
            clearInterval(leaseTimer);
            leaseTimer = null;
            var lease = lsJSON('lease', null);
            if (lease && lease.id === TAB_ID) lsRemove('lease');
        }
        removeTab();
        try {
            document.dispatchEvent(new CustomEvent('brikpanel:admin-sync-stop'));
        } catch (e) { /* old WebView without CustomEvent */ }
    }

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------
    document.addEventListener('visibilitychange', function () {
        if (stopped) {
            // Logged out earlier: try once more when the person comes back.
            if (!document.hidden) restart();
            return;
        }
        writeTab();
        if (document.hidden) {
            if (!locks) leaseTick();
            return;
        }
        if (locks) {
            if (!isLeader) {
                if (waitCtrl) { waitCtrl.abort(); waitCtrl = null; }
                requestLock(true);
            } else {
                tick();
            }
        } else {
            leaseTick();
            tick();
        }
    });

    window.addEventListener('pageshow', function (e) {
        if (!e || !e.persisted || stopped) return;
        writeTab();
        if (locks && !isLeader) requestLock(!document.hidden);
    });

    window.addEventListener('pagehide', function () {
        removeTab();
        if (locks) return;
        var lease = lsJSON('lease', null);
        if (lease && lease.id === TAB_ID) lsRemove('lease');
    });

    window.addEventListener('storage', function (e) {
        if (!e || !e.key || e.key.indexOf(PREFIX) !== 0) return;
        var key = e.key.slice(PREFIX.length);
        if (key === 'signal' && !channel) {
            var s = null;
            try { s = JSON.parse(e.newValue || 'null'); } catch (x) { s = null; }
            if (s && s.from !== TAB_ID) onSignal(s.type, s.data);
        } else if (key === 'lease' && !locks) {
            leaseTick();
        }
    });

    function restart() {
        stopped = false;
        failures = 0;
        start();
    }

    // The page printed this part's values: count it as just asked for, unless
    // a tab asked more recently (then that time stands). Without this a page
    // would ask for every part a few seconds after it opened.
    function markFresh(id) {
        var last = lastTimes();
        var now = Date.now();
        if (!last[id] || now - last[id] > every(id)) {
            last[id] = now;
            lsSet('last', JSON.stringify(last));
        }
    }

    var watchTimer = null;

    function start() {
        started = true;
        // The nonce printed with this page is the freshest one.
        if (cfg.nonce) {
            lsSet('nonce', String(cfg.nonce));
            post('fresh');
        }
        writeTab();
        if (locks) requestLock(!document.hidden);
        else {
            leaseTick();
            if (!leaseTimer) leaseTimer = setInterval(function () { leaseTick(); writeTab(); }, LEASE_RENEW);
        }
        // Parts asked for before the start: a tab on screen takes the lead
        // (and asks at its first look); any other hands them to the tab that
        // has it.
        var waiting = Object.keys(forced);
        if (waiting.length && !isLeader && !(locks && !document.hidden)) post('now', { ids: waiting });
        // Keep this tab's record fresh while it is open (the lease above does
        // it in its own beat), and look after the parts this tab handles.
        if (!watchTimer) {
            watchTimer = setInterval(function () {
                if (locks) writeTab();
                watch();
            }, WATCH);
        }
    }

    window.brikpanelAdminSync = {
        // fresh: false when the page did NOT print this part's values (the
        // first answer then comes at the next look, within a few seconds).
        on: function (id, fn, fresh) {
            if (!known(id) || typeof fn !== 'function') return false;
            (listeners[id] = listeners[id] || []).push(fn);
            if (fresh !== false) markFresh(id);
            writeTab();
            return true;
        },
        provide: function (id, spec) {
            if (!known(id) || !spec) return false;
            providers[id] = { args: spec.args, handle: spec.handle };
            if (spec.fresh !== false) markFresh(id);
            writeTab();
            return true;
        },
        now: function (ids) {
            askFor(Array.isArray(ids) ? ids : [ids]);
        },
        has: known,
        state: function () {
            return {
                leader: isLeader,
                mode: locks ? 'locks' : 'lease',
                stopped: stopped,
                failures: failures,
                wanted: wanted(),
                provided: provided(),
                last: lastTimes(),
                tab: TAB_ID
            };
        }
    };

    // Features register in their own scripts (which load after this one) and
    // in their DOMContentLoaded handlers; start after those ran, so the first
    // look at "what is due" knows them all (a tab that took the lease at once
    // asked for new orders before their handler was there).
    function boot() {
        setTimeout(start, 0);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
