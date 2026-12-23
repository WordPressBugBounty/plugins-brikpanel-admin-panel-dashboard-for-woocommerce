/**
 * BrikPanel — BrikControl Topbar
 *
 * Drives the shield button + dropdown rendered by Brikpanel_BrikControl::render_topbar_button.
 * Server pre-renders the markup with stale-but-valid data; this script:
 *   - polls /wp-admin/admin-ajax.php for fresh status every minute, or at the
 *     "Polling interval" setting when that is longer (refresh_interval)
 *   - updates badge color, count, and dropdown rows in place
 *   - handles the "Rescan now" button (kicks off Action Scheduler async scan)
 *
 * Defensive: if the global config object is missing the script no-ops rather
 * than blowing up the topbar for everyone else.
 */
(function () {
    'use strict';

    var cfg = window.brikpanelBrikControlTopbar;
    if (!cfg || !cfg.ajax_url) {
        return;
    }

    var menuEl = document.querySelector('[data-topbar-menu="brikcontrol"]');
    if (!menuEl) {
        return;
    }

    var btn = menuEl.querySelector('.brikpanel-bc-btn');
    var dropdown = menuEl.querySelector('[data-bc-dropdown]');
    var listEl = menuEl.querySelector('[data-bc-list]');
    var lastScanEl = menuEl.querySelector('[data-bc-last-scan]');
    var rescanBtn = menuEl.querySelector('[data-bc-rescan]');

    // Phones: the shield is a row in the bell's list, and a critical issue puts
    // a dot on the bell (brikpanel-dashboard-topbar.php).
    var phoneRow = document.querySelector('[data-topbar-health-row]');
    var phoneDot = document.querySelector('[data-topbar-health-dot]');

    function setPhoneRow(state, badgeText) {
        if (phoneDot) phoneDot.hidden = state !== 'critical';
        if (!phoneRow) return;
        phoneRow.setAttribute('data-state', state);
        if (badgeText) phoneRow.setAttribute('data-has-count', 'true');
        else phoneRow.removeAttribute('data-has-count');
        var count = phoneRow.querySelector('.brikpanel-topbar-dropdown-row-count');
        if (count) count.textContent = badgeText || '0';
    }

    function setState(state, badgeText) {
        setPhoneRow(state, badgeText);
        if (!btn) return;
        btn.classList.remove('brikpanel-bc-state-ok', 'brikpanel-bc-state-warning', 'brikpanel-bc-state-critical');
        btn.classList.add('brikpanel-bc-state-' + state);

        var existing = btn.querySelector('.brikpanel-bc-badge');
        if (badgeText) {
            if (existing) {
                existing.textContent = badgeText;
            } else {
                var span = document.createElement('span');
                span.className = 'brikpanel-topbar-badge brikpanel-bc-badge';
                span.textContent = badgeText;
                btn.appendChild(span);
            }
        } else if (existing) {
            existing.remove();
        }
    }

    function renderRows(checks) {
        if (!listEl) return;
        listEl.innerHTML = '';

        if (!checks || checks.length === 0) {
            var empty = document.createElement('div');
            empty.className = 'brikpanel-bc-empty';
            empty.textContent = cfg.i18n.all_ok;
            listEl.appendChild(empty);
            return;
        }

        checks.forEach(function (c) {
            var row = document.createElement('div');
            row.className = 'brikpanel-bc-row brikpanel-bc-row-' + (c.status || 'unknown');

            var dot = document.createElement('span');
            dot.className = 'brikpanel-bc-dot brikpanel-bc-dot-' + (c.status || 'unknown');
            dot.setAttribute('aria-hidden', 'true');

            var text = document.createElement('div');
            text.className = 'brikpanel-bc-row-text';

            var label = document.createElement('span');
            label.className = 'brikpanel-bc-row-label';
            label.textContent = c.label || c.id;
            text.appendChild(label);

            if (c.summary) {
                var summary = document.createElement('span');
                summary.className = 'brikpanel-bc-row-summary';
                summary.textContent = c.summary;
                text.appendChild(summary);
            }

            row.appendChild(dot);
            row.appendChild(text);
            listEl.appendChild(row);
        });
    }

    // lastScanText: "5 min ago", written on the server with _n().
    function applyPayload(bundle, lastScanText) {
        var summary = (bundle && bundle.status_summary) || { critical: 0, warning: 0, ok: 0 };
        var critical = summary.critical || 0;
        var warning = summary.warning || 0;

        if (critical > 0) {
            setState('critical', String(critical));
        } else if (warning > 0) {
            setState('warning', String(warning));
        } else {
            setState('ok', '');
        }

        if (lastScanEl) {
            lastScanEl.textContent = (bundle.last_scan && lastScanText) ? lastScanText : cfg.i18n.never_scanned;
        }

        var rows = [];
        if (bundle.checks) {
            Object.keys(bundle.checks).forEach(function (id) {
                var c = bundle.checks[id];
                rows.push({
                    id: id,
                    label: c.label || id,
                    status: c.status || 'unknown',
                    summary: c.summary || ''
                });
            });
        }
        // Sort: critical → warning → unknown → ok. Up to 3.3.60 a critical
        // check (0) read as "no rank" and went last.
        var order = { critical: 0, warning: 1, unknown: 2, ok: 3 };
        var rank = function (s) { return Object.prototype.hasOwnProperty.call(order, s) ? order[s] : 4; };
        rows.sort(function (a, b) {
            return rank(a.status) - rank(b.status);
        });
        renderRows(rows);
    }

    function fetchStatus() {
        var fd = new FormData();
        fd.append('action', 'brikpanel_brikcontrol_data');
        fd.append('security', cfg.nonce);

        fetch(cfg.ajax_url, { method: 'POST', credentials: 'same-origin', body: fd })
            .then(function (r) { return r.json(); })
            .then(function (json) {
                if (json && json.success && json.data && json.data.bundle) {
                    applyPayload(json.data.bundle, json.data.last_scan_relative);
                }
            })
            .catch(function () { /* network error — keep stale state */ });
    }

    function triggerRescan() {
        if (!rescanBtn) return;
        rescanBtn.disabled = true;
        var orig = rescanBtn.textContent;
        rescanBtn.textContent = cfg.i18n.scan_running;

        var fd = new FormData();
        fd.append('action', 'brikpanel_brikcontrol_rescan');
        fd.append('security', cfg.nonce);

        fetch(cfg.ajax_url, { method: 'POST', credentials: 'same-origin', body: fd })
            .then(function (r) { return r.json(); })
            .then(function () {
                setTimeout(function () {
                    if (sync) sync.now(['shield']);
                    else fetchStatus();
                    rescanBtn.disabled = false;
                    rescanBtn.textContent = orig;
                }, 2500);
            })
            .catch(function () {
                rescanBtn.disabled = false;
                rescanBtn.textContent = orig;
            });
    }

    if (rescanBtn) {
        rescanBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            triggerRescan();
        });
    }

    // Since 3.3.61 the shield is refreshed by the shared background request
    // (front-end/admin-sync): the page printed the current state, and one tab
    // per browser asks for every open screen. The shield's own timer below
    // runs only where that request is missing.
    var sync = (window.brikpanelAdminSync && typeof window.brikpanelAdminSync.has === 'function' && window.brikpanelAdminSync.has('shield'))
        ? window.brikpanelAdminSync
        : null;
    if (sync) {
        sync.on('shield', function (data) {
            if (data && data.bundle) applyPayload(data.bundle, data.last_scan_relative);
        });
        return;
    }

    // Periodic refresh, paused while the tab is hidden so a forgotten
    // background tab stops waking the server every minute. No refresh when
    // the page opens: the server printed the same state.
    var interval = (cfg.refresh_interval && cfg.refresh_interval >= 15000) ? cfg.refresh_interval : 60000;
    var timer = setInterval(fetchStatus, interval);
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
            clearInterval(timer);
            timer = null;
        } else if (!timer) {
            fetchStatus();
            timer = setInterval(fetchStatus, interval);
        }
    });
})();
