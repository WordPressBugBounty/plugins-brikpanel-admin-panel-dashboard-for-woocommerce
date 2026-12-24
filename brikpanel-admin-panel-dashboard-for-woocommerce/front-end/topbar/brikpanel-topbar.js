/**
 * BrikPanel Global Topbar
 *
 * - Relocates the BrikPanel search overlay out of #wpadminbar so it still
 *   opens when the admin bar is hidden.
 * - Wires dropdown menus (Create, notifications, user).
 * - On phones, opens a panel from its row in the bell's list or the profile
 *   menu, where its button is not in the bar.
 * - Fetches Site Kit's files when its button is first pressed.
 * - Runs the scripts behind other plugins' notices when the bell is first
 *   opened, on the pages that leave those scripts out.
 * - Polls the `brikpanel_topbar_stats` endpoint every 30s for live
 *   visitors and the notification bell counts.
 *
 * @since 2.2.3
 */
(function () {
    'use strict';

    var topbarInterval = null;
    // Since 3.3.61 the numbers come through the shared background request
    // (front-end/admin-sync): the page printed the first ones, and one tab
    // per browser asks for all open screens. This script polls on its own
    // only where that request is missing.
    var usingSync = false;

    document.addEventListener('DOMContentLoaded', function () {
        initTopbar();

        // Pause polling when tab is hidden to save resources.
        document.addEventListener('visibilitychange', function () {
            if (usingSync || !statsWanted()) return;
            if (document.visibilityState === 'hidden') {
                stopTopbarPolling();
            } else {
                fetchTopbarStats();
                startTopbarPolling();
            }
        });
    });

    // A person who gets no live count and no bell (only manage_options, or
    // both items hidden) asks for nothing at all.
    function statsWanted() {
        var cfg = window.brikpanelTopbar || {};
        return cfg.stats !== false;
    }

    function initTopbar() {
        var topbar = document.getElementById('brikpanel-topbar');
        if (!topbar) return;

        initMobileMenu();

        // Ctrl/Cmd key label inside the search chip.
        var modKey = document.getElementById('brikpanel-topbar-kbd-mod');
        if (modKey) {
            var isMac = false;
            if (navigator.userAgentData) {
                isMac = navigator.userAgentData.platform === 'macOS';
            } else {
                isMac = /Mac|iPod|iPhone|iPad/.test(navigator.userAgent);
            }
            modKey.innerHTML = isMac ? '&#8984;' : 'Ctrl';
        }

        // Relocate the BrikPanel search overlay out of #wpadminbar (which is
        // display:none when the topbar is active) so Ctrl+K and our button
        // can still open it.
        var overlay = document.querySelector('.brikpanel-search-overlay');
        if (overlay && overlay.parentElement && overlay.parentElement.closest('#wpadminbar')) {
            document.body.appendChild(overlay);
        }

        // Search trigger → open the existing BrikPanel search modal.
        var searchBtn = document.getElementById('brikpanel-topbar-search');
        if (searchBtn) {
            searchBtn.addEventListener('click', function () {
                var ov = document.querySelector('.brikpanel-search-overlay');
                var input = document.querySelector('.brikpanel-search-modal input');
                if (ov) ov.classList.remove('hidden');
                if (input) input.focus();
            });
        }

        // Dropdown toggles.
        var toggles = topbar.querySelectorAll('[data-topbar-toggle]');
        toggles.forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                var menu = btn.closest('.brikpanel-topbar-menu');
                if (!menu) return;
                var isOpen = menu.classList.contains('is-open');
                closeAllTopbarMenus();
                if (!isOpen) {
                    btn.setAttribute('aria-expanded', 'true');
                    openTopbarMenu(menu);
                }
            });
        });

        document.addEventListener('click', function (e) {
            if (!e.target.closest('.brikpanel-topbar-menu')) {
                closeAllTopbarMenus();
            }
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') closeAllTopbarMenus();
        });

        initPhoneRows(topbar);
        initCacheClear();
        initHiddenNotices(topbar);
        initActionOverflow(topbar);
        initLeftPills(topbar);
        initSiteKit(topbar);

        if (!statsWanted()) {
            return;
        }
        var sync = window.brikpanelAdminSync;
        if (sync && typeof sync.has === 'function' && sync.has('topbar')) {
            usingSync = true;
            sync.on('topbar', function (data) {
                if (data) renderTopbarStats(data);
            });
            return;
        }
        fetchTopbarStats();
        startTopbarPolling();
    }

    /**
     * Rows of the bell's list and the profile menu that open another panel of
     * the bar. On a phone that panel's own button is not in the bar (see
     * "Phones" in brikpanel-topbar.css); the row opens it in the same place.
     */
    function initPhoneRows(topbar) {
        topbar.querySelectorAll('[data-topbar-open]').forEach(function (row) {
            row.addEventListener('click', function (e) {
                e.stopPropagation();
                var menu = topbar.querySelector('.brikpanel-topbar-menu[data-topbar-menu="' + row.getAttribute('data-topbar-open') + '"]');
                var host = row.closest('.brikpanel-topbar-menu');
                var panel = menu ? menu.querySelector('.brikpanel-topbar-dropdown') : null;
                if (!panel) return;
                closeAllTopbarMenus();
                openTopbarMenu(menu);
                // Closing it hands the focus to the button of the list it came
                // from: its own button is not on screen (closeAllTopbarMenus()).
                menu.bpOpener = host ? host.querySelector('[data-topbar-toggle]') : null;
                panel.setAttribute('tabindex', '-1');
                panel.focus({ preventScroll: true });
            });
        });
    }

    /** The count at the end of a bell row, as the server prints it. */
    function setRowCount(row, n) {
        var count = row ? row.querySelector('.brikpanel-topbar-dropdown-row-count') : null;
        if (!count) return;
        count.textContent = formatNumber(n);
        if (n > 0) row.setAttribute('data-has-count', 'true');
        else row.removeAttribute('data-has-count');
    }

    /**
     * Hidden third-party notices.
     *
     * BrikPanel suppresses other plugins'/themes' admin notices and parks them
     * in an off-screen holder (#brikpanel-foreign-notices-holder, rendered by
     * brikpanel_render_hidden_notices_box() in the page body). The topbar
     * renders on `in_admin_header` — before those notices exist — so we relocate
     * them here, once the DOM is ready: move each notice into the topbar panel,
     * stamp the badge count, and reveal the otherwise-hidden button.
     *
     * If no notices were suppressed the holder is absent and the button stays
     * hidden. On admin screens without the topbar, the holder renders as a
     * self-contained <details> fallback instead (see brikpanel.php).
     */
    function initHiddenNotices(topbar) {
        var menu = topbar.querySelector('[data-topbar-menu="hidden-notices"]');
        if (!menu) return;

        var panelList = menu.querySelector('.brikpanel-fn-panel-list');
        if (!panelList) return;

        // The modern .notice family, the legacy .updated/.error containers, and
        // the core update nag (.update-nag, sometimes printed without a .notice
        // class).
        var CHILD_SEL = ':scope > .notice, :scope > .updated, :scope > .error, :scope > .update-nag';

        // 1) Notices BrikPanel collected server-side wait in an off-screen
        //    holder rendered into the page body. Move them into the panel and
        //    mark them ours so the declutter rules (all `:not(.brikpanel-notice)`)
        //    keep them visible here.
        var holder = document.getElementById('brikpanel-foreign-notices-holder');
        if (holder) {
            var source = holder.querySelector('.brikpanel-fn-list') || holder;
            Array.prototype.forEach.call(source.querySelectorAll(CHILD_SEL), function (n) {
                if (isErrorNotice(n)) return;     // red/error notices stay on screen
                if (!noticeHasContent(n)) return; // skip empty placeholder wrappers
                n.classList.add('brikpanel-notice');
                panelList.appendChild(n);
            });
            holder.parentNode && holder.parentNode.removeChild(holder);
        }

        var badge = menu.querySelector('.brikpanel-topbar-badge');
        var row = topbar.querySelector('[data-topbar-open="hidden-notices"]');

        // Sync the badge with the live notice count. The button stays in place
        // and only mutes while there is nothing to show (field test D19); after
        // the last notice is dismissed an open panel says so instead of
        // vanishing. A MutationObserver keeps us honest without per-button
        // wiring: WordPress's own X takes the notice out of the page, many
        // plugins only hide it (Wordfence fades it out) and it stays in the list.
        var watch = new MutationObserver(function () { refresh(); });
        var refresh = function () {
            var n = 0;
            Array.prototype.forEach.call(panelList.querySelectorAll(CHILD_SEL), function (el) {
                if (!isPutAway(el)) n++;
                watch.observe(el, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
            });
            if (badge) {
                badge.hidden = n === 0;
                badge.textContent = n > 99 ? '99+' : String(n);
            }
            menu.classList.toggle('is-empty', n === 0);
            setRowCount(row, n);
        };

        // 2) Sweep up any foreign notices the server-side buffer could not
        //    reach — ones a page template printed inline, or that a plugin
        //    injected after the notices hook. These are exactly the notices
        //    BrikPanel's CSS fallback would otherwise hide with no trace, so
        //    surfacing them here keeps the panel complete: nothing the store
        //    needs to see silently disappears. Runs once now and again shortly
        //    after, to catch notices added late by other plugins' scripts.
        sweepForeignNotices(panelList);
        refresh();
        watch.observe(panelList, { childList: true });
        initNoticeScripts(menu, panelList);
        // Re-sweep a couple of times so notices other plugins' scripts inject or
        // fill in late are caught once they actually have content.
        setTimeout(function () { sweepForeignNotices(panelList); }, 800);
        setTimeout(function () { sweepForeignNotices(panelList); }, 2500);
    }

    /**
     * Relocate stray third-party notices into the hidden-notices panel.
     *
     * Targets the same surfaces BrikPanel's CSS fallback hides (top-of-page
     * notices in `.wrap` / `#wpbody-content`), but deliberately skips:
     *  - BrikPanel's own panel (already relocated) and `.brikpanel-notice`,
     *  - inline / below-title form notices that belong next to a field,
     *  - WordPress's JS-controlled control notices (connection-lost,
     *    local-storage, anything still `hidden`) which must stay where they are.
     */
    function sweepForeignNotices(panelList) {
        var SWEEP_SEL = [
            '#wpbody-content > .notice', '#wpbody-content > .updated', '#wpbody-content > .error',
            '.wrap > .notice', '.wrap > .updated', '.wrap > .error', '.wrap > .update-nag'
        ].join(', ');

        Array.prototype.forEach.call(document.querySelectorAll(SWEEP_SEL), function (n) {
            if (n.closest('#brikpanel-topbar')) return;            // already in our panel
            if (n.classList.contains('brikpanel-notice')) return;  // ours
            if (n.classList.contains('inline') || n.classList.contains('below-h2')) return;
            if (n.classList.contains('hidden')) return;            // JS-controlled, leave it
            if (n.id === 'lost-connection-notice' || n.id === 'local-storage-notice') return;
            if (isCoreUpdatedMessage(n)) return;                   // WP/WC own "Order updated." etc. stay in place
            if (isErrorNotice(n)) return;                          // red/error notices stay on screen
            if (!noticeHasContent(n)) return;                      // empty placeholder, leave in place
            n.classList.add('brikpanel-notice');
            // "Hide third-party admin notices" is off: the notice stays on the
            // page. The class above keeps the screens' own notice-hiding rules
            // (products, coupons, taxonomy) off it, so it is shown as promised.
            if (!hidesForeignNotices()) return;
            // `inline` too, like the server-side collector: this first sweep runs
            // before WordPress's common.js, which on jQuery ready moves every
            // notice that is not `.inline` under the page header. Without it the
            // notice left the bell again and landed in the title row (B5).
            n.classList.add('inline');
            panelList.appendChild(n);
        });
    }

    /**
     * Whether the store owner keeps "Hide third-party admin notices" on (the
     * default). Missing settings mean off, so nothing is hidden by mistake.
     */
    function hidesForeignNotices() {
        return !!(window.brikpanelTopbar && window.brikpanelTopbar.hide_foreign);
    }

    /**
     * Red "error" notices (modern `.notice-error` or the legacy `.error`
     * container) flag something genuinely broken, so by default they are left on
     * screen rather than tucked behind the bell. The store owner can opt in
     * (Settings → "Also hide error notices") to collect them like any other
     * notice, in which case this stops treating them specially.
     */
    function isErrorNotice(n) {
        if (window.brikpanelTopbar && window.brikpanelTopbar.hide_errors) return false;
        return n.classList.contains('notice-error') || n.classList.contains('error');
    }

    /**
     * WordPress and WooCommerce print their own first-party "updated"
     * confirmation bar with id="message" (e.g. "Order updated.", "Post
     * updated.") directly in the page body, not via a third-party banner. These
     * are the action feedback the user is waiting for after saving, so they must
     * never be tucked behind the bell or hidden — keep them exactly where the
     * screen rendered them.
     */
    function isCoreUpdatedMessage(n) {
        return n.id === 'message';
    }

    /**
     * Whether a plugin's script has put a notice away without taking it out of
     * the page. Read from the notice itself, not from its computed style: this
     * runs while the page opens. Keep in step with the "put away" rule in
     * brikpanel-topbar.css.
     */
    function isPutAway(n) {
        return n.hidden || n.classList.contains('hidden') || n.style.display === 'none';
    }

    /**
     * Whether a notice actually has something worth showing. Many plugins (and
     * WordPress itself) print empty `<div class="notice">` shells that their own
     * scripts fill in later, or leave behind after content is removed — pulling
     * those into the panel produces blank rows. We treat a notice as meaningful
     * only if it has visible text, or real content like an image/icon/link/
     * control (the dismiss "x" every dismissible notice carries does not count).
     */
    function noticeHasContent(n) {
        if ((n.textContent || '').trim() !== '') return true;
        return !!n.querySelector('img, svg, a[href], input, select, textarea, button:not(.notice-dismiss), .button');
    }

    /**
     * Wires the cache-clear control(s) rendered into the topbar.
     *
     * Supports these layouts:
     *  - Single bare icon button (one cache plugin active).
     *  - Icon button + dropdown of plugin-specific entries (2+ active).
     *  - Icon button + dropdown of LiteSpeed's own purge options, alone or
     *    as a group in the 2+ dropdown ("Cache button" setting on its menu).
     */
    function initCacheClear() {
        var topbar = document.getElementById('brikpanel-topbar');
        if (!topbar) return;

        // Single-button form: the button itself carries data-cache-id and is
        // not wired into a dropdown toggle.
        topbar.querySelectorAll('.brikpanel-topbar-cache-btn[data-cache-id]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                clearCache(btn.getAttribute('data-cache-id'), btn);
            });
        });

        // Phones: the profile menu's "Clear cache" row does what that button does.
        topbar.querySelectorAll('[data-topbar-purge]').forEach(function (row) {
            row.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                var btn = topbar.querySelector('.brikpanel-topbar-cache-btn[data-cache-id]');
                if (!btn) return;
                closeAllTopbarMenus();
                clearCache(btn.getAttribute('data-cache-id'), btn);
            });
        });

        // Dropdown form: each item inside the dropdown carries data-cache-id.
        topbar.querySelectorAll('.brikpanel-topbar-cache-item[data-cache-id]').forEach(function (item) {
            item.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                var trigger = topbar.querySelector('.brikpanel-topbar-cache-btn[data-topbar-toggle="cache"]');
                closeAllTopbarMenus();
                clearCache(item.getAttribute('data-cache-id'), trigger || item);
            });
        });

        // LiteSpeed's purge options: LiteSpeed's own links, run in the
        // background. A modified or middle click keeps the browser's default,
        // which follows the link: LiteSpeed purges and comes back with its
        // notice. A link that leaves this site is never fetched.
        topbar.querySelectorAll('.brikpanel-topbar-cache-type[href]').forEach(function (link) {
            link.addEventListener('click', function (e) {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                var url = litespeedPurgeUrl(link);
                if (!url) return;
                e.preventDefault();
                e.stopPropagation();
                var trigger = topbar.querySelector('.brikpanel-topbar-cache-btn[data-topbar-toggle="cache"]');
                closeAllTopbarMenus();
                purgeLiteSpeedOption(url, link.getAttribute('data-cache-label') || '', trigger);
            });
        });
    }

    /**
     * The broom's spinner for the length of a purge. Returns false when a purge
     * is already running, so a second click cannot start another one.
     */
    function setCacheBusy(trigger, busy) {
        if (!trigger) return true;
        if (busy) {
            if (trigger.classList.contains('is-loading')) return false;
            trigger.classList.add('is-loading');
            trigger.setAttribute('aria-busy', 'true');
        } else {
            trigger.classList.remove('is-loading');
            trigger.removeAttribute('aria-busy');
        }
        return true;
    }

    /**
     * On a phone the broom is not in the bar, so there is no spinner to see: a
     * note says that the cache is being cleared until the result replaces it.
     * Returns the function that takes the note away.
     */
    function showCachePending(trigger) {
        var i18n = (window.brikpanelTopbar || {}).i18n || {};
        if (!trigger || trigger.getClientRects().length || !i18n.cache_clearing) return function () {};
        return showTopbarToast(i18n.cache_clearing, 'info');
    }

    /**
     * The URL to fetch for one of LiteSpeed's purge links, or null when it
     * cannot be fetched from here (another origin, no beacon). With
     * `_litespeed_ori` LiteSpeed sends the request on to `_wp_http_referer`
     * once it has purged; pointing that at a tiny core image keeps an admin
     * page from rendering in the background, and arriving there is the proof
     * that LiteSpeed accepted the purge (its nonce and capability checks).
     */
    function litespeedPurgeUrl(link) {
        var cfg = window.brikpanelTopbar || {};
        if (!cfg.cache_beacon || typeof URL !== 'function') return null;
        var url;
        try {
            url = new URL(link.href, window.location.href);
        } catch (err) {
            return null;
        }
        if (url.origin !== window.location.origin) return null;
        url.searchParams.set('_litespeed_ori', '1');
        url.searchParams.set('_wp_http_referer', cfg.cache_beacon);
        return url;
    }

    /**
     * Runs one LiteSpeed purge option and reports it as a toast. LiteSpeed
     * answers a purge with a redirect; a request that did not end up at the
     * beacon was turned away (a nonce gone stale on a page left open, a lost
     * session) and purged nothing, so it asks for a reload instead.
     */
    function purgeLiteSpeedOption(url, label, trigger) {
        var cfg = window.brikpanelTopbar || {};
        var i18n = cfg.i18n || {};
        if (!setCacheBusy(trigger, true)) return;
        var pending = showCachePending(trigger);

        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, 60000) : null;

        fetch(url.toString(), {
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'follow',
            signal: controller ? controller.signal : undefined
        })
        .then(function (r) {
            // Only a refused request has a page as its body: never download it.
            if (r.body && typeof r.body.cancel === 'function') {
                r.body.cancel().catch(function () {});
            }
            var landed = '';
            try {
                landed = new URL(r.url).pathname;
            } catch (err) {
                landed = '';
            }
            if (landed === cfg.cache_beacon) {
                var format = window.brikpanelFormat && window.brikpanelFormat.format;
                showTopbarToast(format ? format(i18n.cache_type_purged, [label]) : label, 'success');
            } else {
                showTopbarToast(i18n.cache_retry, 'error');
            }
        })
        .catch(function () {
            showTopbarToast(i18n.cache_failed, 'error');
        })
        .finally(function () {
            if (timer) clearTimeout(timer);
            setCacheBusy(trigger, false);
            pending();
        });
    }

    /**
     * Sends the cache-clear AJAX request and surfaces the result as a toast.
     * The trigger button enters a "loading" state for the duration of the
     * request to prevent double-fires.
     */
    function clearCache(cacheId, trigger) {
        var cfg = window.brikpanelTopbar || {};
        if (!cfg.ajax_url || !cfg.cache_nonce || !cfg.cache_action) return;
        if (!setCacheBusy(trigger, true)) return;
        var pending = showCachePending(trigger);

        var i18n = cfg.i18n || {};
        var body = new URLSearchParams();
        body.append('action', cfg.cache_action);
        body.append('security', cfg.cache_nonce);
        body.append('cache_id', cacheId || '');

        fetch(cfg.ajax_url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString()
        })
        .then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (json) {
            if (json && json.success && json.data && json.data.message) {
                showTopbarToast(json.data.message, 'success');
            } else if (json && !json.success && json.data && json.data.message) {
                showTopbarToast(json.data.message, 'error');
            } else {
                showTopbarToast(i18n.cache_failed || 'Cache could not be cleared.', 'error');
            }
        })
        .catch(function () {
            showTopbarToast(i18n.cache_failed || 'Cache could not be cleared.', 'error');
        })
        .finally(function () {
            setCacheBusy(trigger, false);
            pending();
        });
    }

    /**
     * Lightweight self-contained toast — kept inside the topbar module so we
     * don't depend on per-page toast utilities (which aren't loaded on every
     * admin screen). An 'info' toast stays until the returned function, or its
     * X, takes it away; the others leave by themselves.
     */
    function showTopbarToast(message, type) {
        type = type === 'error' || type === 'info' ? type : 'success';
        var container = document.getElementById('brikpanel-topbar-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'brikpanel-topbar-toast-container';
            container.className = 'brikpanel-topbar-toast-container';
            document.body.appendChild(container);
        }

        var toast = document.createElement('div');
        toast.className = 'brikpanel-topbar-toast brikpanel-topbar-toast-' + type;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

        var text = document.createElement('span');
        text.className = 'brikpanel-topbar-toast-text';
        text.textContent = String(message);
        toast.appendChild(text);

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'brikpanel-topbar-toast-close';
        close.setAttribute('aria-label', (window.brikpanelTopbar && window.brikpanelTopbar.i18n && window.brikpanelTopbar.i18n.close) || 'Close');
        close.innerHTML = '&times;';
        close.addEventListener('click', function () { dismiss(); });
        toast.appendChild(close);

        container.appendChild(toast);
        // Trigger CSS enter animation on next frame.
        requestAnimationFrame(function () { toast.classList.add('is-visible'); });

        var dismissTimer = type === 'info' ? 0 : setTimeout(dismiss, 3500);

        function dismiss() {
            clearTimeout(dismissTimer);
            if (!toast.parentElement) return;
            toast.classList.remove('is-visible');
            setTimeout(function () {
                if (toast.parentElement) toast.parentElement.removeChild(toast);
            }, 300);
        }
        return dismiss;
    }

    /**
     * Keep the end of the action cluster in view when it overflows.
     *
     * Below 600px `.brikpanel-topbar-right` becomes a horizontally scrollable
     * strip (see brikpanel-topbar.css) so that a store carrying more controls
     * than a narrow phone can hold — the cache-clear button, a custom shortcut,
     * a third-party `brikpanel_topbar_items` entry — never pushes one of them
     * off-screen where it cannot be tapped at all. A scroll container starts at
     * scrollLeft 0, i.e. showing its *first* items, which would leave the user
     * menu (profile, log out) hidden behind a swipe nobody knows to make. The
     * cluster reads right-to-left in importance, so park it at the end instead;
     * the earlier icons are the ones a swipe then reveals.
     *
     * Purely corrective: when nothing overflows, scrollWidth === clientWidth
     * and this is a no-op.
     */
    function initActionOverflow(topbar) {
        var right = topbar.querySelector('.brikpanel-topbar-right');
        if (!right) return;

        var pin = function () {
            if (right.scrollWidth > right.clientWidth) {
                right.scrollLeft = right.scrollWidth;
            }
        };

        pin();
        window.addEventListener('resize', pin);
    }

    /**
     * The pills after the store name (the coming soon badge, Site Kit's button)
     * fall back to their icon when the bar is too crowded.
     *
     * At 960px and below the stylesheet always shows the icons alone. Above
     * that the labels normally fit, but extra controls in the bar (cache clear,
     * a custom shortcut, third-party items), a long store name or a wide logo
     * can run the left cluster out of room. The store name gives way first by
     * ellipsizing, so "crowded" means the name is cut short by the layout or
     * the cluster still clips. Site Kit's button then drops its label, and if
     * that is not enough the badge does; each gets it back once showing it no
     * longer crowds the bar.
     */
    function initLeftPills(topbar) {
        var left = topbar.querySelector('.brikpanel-topbar-left');
        // In the order they give way.
        var pills = Array.prototype.slice.call(topbar.querySelectorAll('.brikpanel-topbar-sitekit-btn'))
            .concat(Array.prototype.slice.call(topbar.querySelectorAll('.brikpanel-topbar-coming-soon')));
        if (!pills.length || !left) return;

        var right = topbar.querySelector('.brikpanel-topbar-right');
        var name = topbar.querySelector('.brikpanel-topbar-brand-name');
        var iconOnly = window.matchMedia('(max-width: 960px)');
        var frame = 0;

        // Smallest max-width the stylesheet gives the store name: clamp(180px, ...).
        var READABLE_NAME = 180;

        var crowded = function () {
            if (left.scrollWidth > left.clientWidth) return true;
            if (!name || !name.getClientRects().length) return false;
            if (name.scrollWidth <= name.clientWidth) return false;
            // A short name should show in full. A long one is cut at its own
            // max-width anyway, so it only has to keep a readable part.
            return name.getBoundingClientRect().width < Math.min(name.scrollWidth, READABLE_NAME) - 0.5;
        };

        var fit = function () {
            frame = 0;
            if (iconOnly.matches) return;
            // Try every label again and keep those that still fit. All steps
            // land before the next paint, so nothing flickers.
            pills.forEach(function (pill) { pill.classList.remove('is-compact'); });
            pills.forEach(function (pill) {
                if (crowded()) pill.classList.add('is-compact');
            });
        };

        var schedule = function () {
            if (!frame) frame = window.requestAnimationFrame(fit);
        };

        fit();

        if (typeof window.ResizeObserver === 'function') {
            // The bar follows the viewport; the clusters change width when a
            // control appears later (hidden notices bell) or a count grows.
            var observer = new window.ResizeObserver(schedule);
            observer.observe(topbar);
            observer.observe(left);
            if (right) observer.observe(right);
        } else {
            window.addEventListener('resize', schedule);
        }
    }

    /**
     * Puts one tag of an answer or a <template> into the page, where it runs.
     * A file is waited for; a tag whose id is in the page already is passed over.
     *
     * @param {Element} tag A <script>, <style> or stylesheet <link>.
     * @return {Promise|null} The file's arrival; null when there is nothing to wait for.
     */
    function adoptTag(tag) {
        if (tag.id && document.getElementById(tag.id)) return null;
        var url = tag.getAttribute('src') || tag.getAttribute('href');
        var el = document.createElement(tag.tagName);
        Array.prototype.forEach.call(tag.attributes, function (attr) {
            el.setAttribute(attr.name, attr.value);
        });
        if (!url) {
            el.textContent = tag.textContent;
            document.head.appendChild(el);
            return null;
        }
        return new Promise(function (resolve, reject) {
            el.async = false;
            el.onload = resolve;
            el.onerror = function () {
                // Gone again, so that the next try asks for it anew.
                el.remove();
                reject(new Error(url));
            };
            document.head.appendChild(el);
        });
    }

    /** Lets the browser download the scripts side by side; they still run one after the other. */
    function preloadScripts(tags) {
        tags.forEach(function (tag) {
            var src = tag.tagName === 'SCRIPT' && tag.getAttribute('src');
            if (!src || (tag.id && document.getElementById(tag.id))) return;
            var hint = document.createElement('link');
            hint.rel = 'preload';
            hint.as = 'script';
            hint.href = src;
            document.head.appendChild(hint);
        });
    }

    /**
     * Lets files that were written for the opening of a page run long after it,
     * as if they had come with it. Until the returned function is called the
     * page says that it is still loading, and whoever waits for it to be ready is
     * noted: DOMContentLoaded, load, jQuery's $( fn ) and $( window ).on( 'load' ).
     * That moment is over for the browser and would never come, and jQuery would
     * call at once, before the files after this one are here. The returned
     * function gives each its moment, in the browser's order, then calls `then`.
     */
    function replayPageOpening() {
        var $ = window.jQuery;
        var opened = document.readyState === 'complete'; // Else the browser's own load is still to come.
        var asked = [];
        var ready = [];
        var jqueryReady = $ && $.fn ? $.fn.ready : null;
        // jQuery listens to the window's load once for everybody and keeps the
        // list itself; WordPress's common.js is on it from the start.
        var onLoad = function () {
            var all = $ && $._data ? $._data(window, 'events') : null;
            return all && all.load ? all.load.slice() : [];
        };
        var onLoadBefore = onLoad();

        var targets = [document, window].map(function (target) {
            var own = Object.prototype.hasOwnProperty.call(target, 'addEventListener') ? target.addEventListener : null;
            var add = target.addEventListener;
            target.addEventListener = function (type, fn) {
                var over = type === 'DOMContentLoaded' || (opened && ((type === 'load' && target === window) || type === 'readystatechange'));
                if (!over || !fn) return add.apply(target, arguments);
                asked.push({ target: target, type: type, fn: fn });
            };
            return { target: target, own: own };
        });
        try {
            Object.defineProperty(document, 'readyState', { configurable: true, get: function () { return 'loading'; } });
        } catch (error) { /* Another script holds it: the files see the page as it is. */ }
        if (jqueryReady) {
            $.fn.ready = function (fn) {
                ready.push(fn);
                return this;
            };
        }

        var give = function (one, event) {
            try {
                if (typeof one.fn === 'function') one.fn.call(one.target, event);
                else one.fn.handleEvent(event);
            } catch (error) {
                // One plugin's mistake is not the next one's: reported, not thrown here.
                setTimeout(function () { throw error; });
            }
        };
        return function (then) {
            targets.forEach(function (one) {
                if (one.own) one.target.addEventListener = one.own;
                else delete one.target.addEventListener;
            });
            delete document.readyState;
            if (jqueryReady) $.fn.ready = jqueryReady;
            asked.forEach(function (one) {
                if (one.type !== 'load') give(one, new Event(one.type));
            });
            var last = function () {
                asked.forEach(function (one) {
                    if (one.type === 'load') give(one, new Event('load'));
                });
                if (opened && onLoadBefore.length) {
                    onLoad().forEach(function (one) {
                        if (onLoadBefore.indexOf(one) > -1) return;
                        var event = $.Event('load');
                        event.data = one.data;
                        give({ target: window, fn: one.handler }, event);
                    });
                }
                // What these asked jQuery for in turn comes first.
                setTimeout(then, 0);
            };
            if (!jqueryReady) {
                last();
                return;
            }
            ready.forEach(function (fn) { $(fn); });
            $(last);
        };
    }

    /**
     * The scripts behind the notices in the bell.
     *
     * BrikPanel's own pages leave other plugins' scripts out, and a notice's
     * button is dead without its plugin's. The page carries the scripts of the
     * plugins whose notices are in here asleep, in a <template> at its end
     * (includes/brikpanel-notice-scripts.php); every other page has them running
     * already and no template. They run when the bell is opened for the first
     * time. What is pressed before they are here is held and given then, in its
     * order.
     *
     * A file that fails is asked for once more, then the rest goes on without it,
     * as on any page. Nobody waits longer than 10 seconds for one that hangs. The
     * next opening of the bell brings what is still missing.
     */
    function initNoticeScripts(menu, panelList) {
        var store = document.getElementById('brikpanel-notice-scripts');
        if (!store || !store.content) return;
        var tags = Array.prototype.slice.call(store.content.querySelectorAll('script'));
        var state = '';
        var pressed = [];

        // Before anything of the notice itself hears the press. A link with an
        // address goes there by itself, whoever holds a key down wants the
        // browser's own answer.
        panelList.addEventListener('click', function (e) {
            if (state !== 'loading' || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            var link = e.target.closest('a[href]');
            if (link && !link.hasAttribute('onclick') && !/^\s*($|#|javascript:|\S*admin-ajax\.php)/i.test(link.getAttribute('href'))) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            // The icon and the word of one button are one press.
            var control = e.target.closest('a, button, input, select, textarea, label, [role="button"], [onclick]') || e.target;
            if (!pressed.some(function (one) { return one.control === control; })) pressed.push({ control: control, target: e.target });
            panelList.setAttribute('aria-busy', 'true');
        }, true);

        menu.addEventListener('brikpanelTopbarOpen', function () {
            if (state) return;
            var endReplay = replayPageOpening();
            var until = Date.now() + 10000;
            var missing = false;
            state = 'loading';

            var bring = function (tag) {
                var left = until - Date.now();
                // What stands behind a file that is not here waits for it.
                var file = /-js-after$/.test(tag.id) ? tag.id.slice(0, -6) : '';
                if (left <= 0 || (file && !document.getElementById(file) && store.content.getElementById(file))) {
                    missing = true;
                    return null;
                }
                var arrival = adoptTag(tag);
                if (!arrival) return null;
                return Promise.race([
                    arrival.catch(function () { return adoptTag(tag); }),
                    new Promise(function (resolve, reject) { setTimeout(reject, left); })
                ]).catch(function () { missing = true; });
            };

            preloadScripts(tags);
            tags.reduce(function (before, tag) {
                return before.then(function () { return bring(tag); });
            }, Promise.resolve()).then(function () {
                endReplay(function () {
                    state = missing ? '' : 'ready';
                    panelList.removeAttribute('aria-busy');
                    pressed.splice(0).forEach(function (one) {
                        if (!one.target.isConnected) return;
                        if (typeof one.target.click === 'function') one.target.click();
                        else one.target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    });
                });
            });
        });
    }

    /**
     * Site Kit by Google's button (front-end/topbar/brikpanel-site-kit.php).
     *
     * Site Kit's stylesheet, data and scripts (1.7 MB compressed) come when the
     * box is first opened, from its button or, on a phone, its row in the
     * profile menu. They are put into the page one by one in the order the
     * server sent them, because a script's data stands right before it; a
     * preload for each lets the browser download them side by side. Site Kit's
     * script then waits for the mouse to come over the element with its id, our
     * wrapper: that is the sign it is given, and it draws its box. When anything
     * fails the box says so with a link to the same numbers in Site Kit, and the
     * next opening tries again.
     */
    function initSiteKit(topbar) {
        var menu = topbar.querySelector('[data-topbar-menu="site-kit"]');
        if (!menu) return;
        var btn = menu.querySelector('[data-topbar-toggle]');
        var panel = menu.querySelector('.brikpanel-topbar-sitekit-panel');
        var failed = menu.querySelector('.brikpanel-topbar-sitekit-failed');
        var stage = document.getElementById('js-googlesitekit-adminbar-modules');
        var files = menu.getAttribute('data-files');
        var state = '';
        var signal = false;
        if (!btn || !panel) return;

        // Site Kit's script listens from the moment it runs, and the files of
        // its modules come after it. The mouse is on the button already, so its
        // next move would make Site Kit draw without them, once and for all.
        // These two stand before Site Kit's own listeners: until everything is
        // here, only the sign drawn() gives gets through.
        ['mouseover', 'focusin'].forEach(function (type) {
            menu.addEventListener(type, function (e) {
                if ((state === 'loading' || state === 'failed') && !signal) e.stopImmediatePropagation();
            });
        });

        // Under the button, inside the window. The stylesheet ignores this on a
        // phone, where every panel is a sheet across the screen.
        var place = function () {
            var width = panel.offsetWidth;
            var edge = btn.getBoundingClientRect();
            var x = document.documentElement.dir === 'rtl' ? edge.right - width : edge.left;
            var most = document.documentElement.clientWidth - width - 12;
            panel.style.setProperty('--bp-sitekit-x', Math.round(Math.max(12, Math.min(x, most))) + 'px');
        };

        var show = function (now) {
            state = now;
            menu.classList.toggle('is-loading', now === 'loading');
            menu.classList.toggle('is-failed', now === 'failed');
            if (failed) failed.hidden = now !== 'failed';
            if (now === 'loading') panel.setAttribute('aria-busy', 'true');
            else panel.removeAttribute('aria-busy');
        };

        // Site Kit has drawn once something stands in its place in the box.
        var drawn = function () {
            return new Promise(function (resolve, reject) {
                if (!stage) { reject(new Error('stage')); return; }
                // From a try that was given up a moment too early.
                if (stage.childNodes.length) { resolve(); return; }
                var watch = new MutationObserver(function () {
                    if (!stage.childNodes.length) return;
                    watch.disconnect();
                    clearTimeout(limit);
                    resolve();
                });
                var limit = setTimeout(function () {
                    watch.disconnect();
                    reject(new Error('timeout'));
                }, 15000);
                watch.observe(stage, { childList: true });
                signal = true;
                menu.dispatchEvent(new MouseEvent('mouseover'));
                signal = false;
            });
        };

        var load = function () {
            if (state === 'loading' || state === 'ready' || !files || !window.fetch) return;
            show('loading');
            fetch(files, { credentials: 'same-origin' }).then(function (response) {
                if (!response.ok) throw new Error(String(response.status));
                return response.text();
            }).then(function (html) {
                var answer = new DOMParser().parseFromString(html, 'text/html');
                // The last tag of a complete answer.
                if (!answer.getElementById('brikpanel-site-kit-end')) throw new Error('cut');
                // Site Kit loads one or two of these everywhere: adoptTag() passes over them.
                var tags = Array.prototype.slice.call(answer.querySelectorAll('link[rel="stylesheet"], style, script'));
                preloadScripts(tags);
                return tags.reduce(function (before, tag) {
                    return before.then(function () { return adoptTag(tag); });
                }, Promise.resolve());
            }).then(drawn).then(function () {
                show('ready');
            }).catch(function () {
                show('failed');
            });
        };

        menu.addEventListener('brikpanelTopbarOpen', function () {
            place();
            load();
        });
        window.addEventListener('resize', function () {
            if (menu.classList.contains('is-open')) place();
        });
    }

    /**
     * Sidebar toggle.
     *
     * Above 960px it hides / shows the fixed desktop sidebar and remembers the
     * choice per user. At 960px and below it is the off-canvas hamburger, which
     * replaces the WP admin-bar's `#wp-admin-bar-menu-toggle` (gone because we
     * hide #wpadminbar entirely). The `[` key does the same as a click.
     */
    function initMobileMenu() {
        var btn = document.getElementById('brikpanel-topbar-menu-btn');
        if (!btn) return;

        var body = document.body;
        var cfg = window.brikpanelTopbar || {};
        var i18n = cfg.i18n || {};
        // Must match the CSS breakpoint exactly; matchMedia (unlike innerWidth
        // arithmetic) measures the same way the stylesheet does.
        var desktopMql = window.matchMedia ? window.matchMedia('(min-width: 961px)') : null;
        var isDesktop = function () {
            return desktopMql ? desktopMql.matches : window.innerWidth > 960;
        };
        // wp_localize_script() sends PHP false as "" (true as "1").
        var desktopToggleOn = cfg.sidebar_toggle !== '' && cfg.sidebar_toggle !== false
            && !btn.classList.contains('is-desktop-off');

        // Insert a backdrop so tapping outside the sidebar closes it.
        var backdrop = document.createElement('div');
        backdrop.className = 'brikpanel-topbar-mobile-backdrop';
        backdrop.id = 'brikpanel-topbar-mobile-backdrop';
        body.appendChild(backdrop);

        var tip = document.getElementById('brikpanel-topbar-sidebar-tip');
        var tipLabel = tip ? tip.querySelector('.brikpanel-topbar-sidebar-tip-label') : null;
        var topbarEl = document.getElementById('brikpanel-topbar');

        var syncButton = function () {
            if (isDesktop()) {
                var hidden = body.classList.contains('brikpanel-sidebar-hidden');
                var label = hidden ? i18n.show_sidebar : i18n.hide_sidebar;
                if (label) {
                    btn.setAttribute('aria-label', label);
                    if (tipLabel) tipLabel.textContent = label;
                }
                btn.setAttribute('aria-expanded', hidden ? 'false' : 'true');
            } else {
                if (i18n.toggle_nav) btn.setAttribute('aria-label', i18n.toggle_nav);
                btn.setAttribute('aria-expanded', body.classList.contains('brikpanel-mobile-nav-open') ? 'true' : 'false');
            }
        };

        var setOpen = function (open) {
            body.classList.toggle('brikpanel-mobile-nav-open', open);
            syncButton();
        };

        var animTimer = 0;
        // Saving is debounced into one request carrying the final state: fast
        // repeated toggles would otherwise fire parallel requests that can
        // reach the server out of order and store a stale choice.
        var saveTimer = 0;
        var pendingHidden = null;
        var flushSave = function () {
            clearTimeout(saveTimer);
            if (pendingHidden === null || !cfg.ajax_url || !cfg.nonce || !window.fetch) return;
            var data = new URLSearchParams();
            data.append('action', 'brikpanel_topbar_sidebar_state');
            data.append('security', cfg.nonce);
            data.append('hidden', pendingHidden ? 'yes' : 'no');
            pendingHidden = null;
            // keepalive: the choice still lands if the page is left right away.
            // A failure only costs the memory of the choice, never the
            // on-screen state, so it is left silent.
            fetch(cfg.ajax_url, { method: 'POST', credentials: 'same-origin', body: data, keepalive: true })
                .catch(function () {});
        };
        var saveState = function (hidden) {
            // Bridge until the save lands: the next page request carries this
            // cookie, so navigating right after a toggle keeps the new state.
            var ck = cfg.sidebar_cookie;
            if (ck && ck.name && ck.user) {
                document.cookie = ck.name + '=' + encodeURIComponent(ck.user + ':' + (hidden ? 'yes' : 'no'))
                    + '; path=' + (ck.path || '/') + '; max-age=120; SameSite=Lax' // i18n-ignore: cookie attributes, not UI text
                    + (location.protocol === 'https:' ? '; Secure' : ''); // i18n-ignore: cookie attribute, not UI text
            }
            pendingHidden = hidden;
            clearTimeout(saveTimer);
            saveTimer = setTimeout(flushSave, 400);
        };
        window.addEventListener('pagehide', flushSave);

        var setDesktopHidden = function (hidden) {
            if (hidden === body.classList.contains('brikpanel-sidebar-hidden')) return;

            // Focus must not stay on a link that is about to become invisible.
            var nav = document.getElementById('adminmenuwrap');
            if (hidden && nav && nav.contains(document.activeElement)) {
                btn.focus();
            }

            // Transitions exist only while this class is present, and it has to
            // be applied (and flushed) before the state flips or nothing animates.
            body.classList.add('brikpanel-sidebar-animating');
            void body.offsetWidth; // eslint-disable-line no-void
            body.classList.toggle('brikpanel-sidebar-hidden', hidden);
            syncButton();
            saveState(hidden);

            clearTimeout(animTimer);
            animTimer = setTimeout(function () {
                body.classList.remove('brikpanel-sidebar-animating');
                // Content-width consumers that only listen to resize (charts,
                // sticky table headers, the order edit bar) re-measure now.
                window.dispatchEvent(new Event('resize'));
            }, 280);
        };

        var toggle = function () {
            if (isDesktop()) {
                if (desktopToggleOn) setDesktopHidden(!body.classList.contains('brikpanel-sidebar-hidden'));
            } else {
                setOpen(!body.classList.contains('brikpanel-mobile-nav-open'));
            }
        };

        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            hideTip();
            // stopPropagation keeps the document click from closing an open
            // top bar dropdown, so close it here like every other bar button.
            closeAllTopbarMenus();
            toggle();
        });

        // Tooltip (label + shortcut), shown after a short hover delay.
        var tipTimer = 0;
        var showTip = function () {
            if (!topbarEl || !tip || !isDesktop()) return;
            clearTimeout(tipTimer);
            tipTimer = setTimeout(function () { topbarEl.classList.add('is-sidebar-tip-open'); }, 350);
        };
        var hideTip = function () {
            clearTimeout(tipTimer);
            if (topbarEl) topbarEl.classList.remove('is-sidebar-tip-open');
        };
        btn.addEventListener('mouseenter', showTip);
        btn.addEventListener('mouseleave', hideTip);
        btn.addEventListener('focus', function () {
            // Older browsers throw on an unknown pseudo-class; skip the tip there.
            try {
                if (btn.matches(':focus-visible')) showTip();
            } catch (err) {}
        });
        btn.addEventListener('blur', hideTip);

        // `[` shortcut. Skipped while typing, while a modal or the search
        // palette is open, and for Ctrl/Cmd chords. Alt / AltGr stay allowed:
        // on Turkish and several other layouts `[` itself is typed with them.
        document.addEventListener('keydown', function (e) {
            if (e.key !== '[' || e.defaultPrevented || e.repeat || e.isComposing || e.metaKey) return;
            if (e.ctrlKey && !e.altKey) return;
            var t = e.target;
            if (t && t.nodeType === 1) {
                if (t.isContentEditable || t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
            }
            if (body.classList.contains('modal-open')) return;
            var overlay = document.querySelector('.brikpanel-search-overlay');
            if (overlay && !overlay.classList.contains('hidden')) return;
            if (document.querySelector('dialog[open]')) return;
            if (isDesktop() && !desktopToggleOn) return;
            e.preventDefault();
            toggle();
        });

        syncButton();
        var onBreakpoint = function () { hideTip(); syncButton(); };
        if (desktopMql && desktopMql.addEventListener) {
            desktopMql.addEventListener('change', onBreakpoint);
        } else if (desktopMql && desktopMql.addListener) {
            desktopMql.addListener(onBreakpoint);
        }
        backdrop.addEventListener('click', function () { setOpen(false); });

        // Close when navigating via a sidebar link (small screens).
        document.addEventListener('click', function (e) {
            if (!document.body.classList.contains('brikpanel-mobile-nav-open')) return;
            var link = e.target.closest('#adminmenu a, #brikpanel-navigation a');
            if (!link) return;
            // First tap on a classic-menu parent that has children expands its
            // submenu inline instead of navigating (WordPress core suppresses the
            // jump at <=782px). Keep the off-canvas panel open so the revealed
            // children are actually usable — only a leaf tap should close it.
            var isClassicParentTap = link.classList.contains('menu-top')
                && link.closest('#adminmenu li.wp-has-submenu')
                && window.innerWidth <= 782;
            if (isClassicParentTap) return;
            setOpen(false);
        });

        // Auto-close when resizing back up to the full desktop sidebar. The
        // off-canvas hamburger now spans WP's whole auto-fold range (<=960px),
        // so only a width past 960px means the static sidebar is back.
        window.addEventListener('resize', function () {
            if (window.innerWidth > 960 && document.body.classList.contains('brikpanel-mobile-nav-open')) {
                setOpen(false);
            }
        });

        // Escape closes the sidebar too.
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && document.body.classList.contains('brikpanel-mobile-nav-open')) {
                setOpen(false);
            }
        });
    }

    /** Opens one panel of the bar and tells it so (Site Kit's loads on it). */
    function openTopbarMenu(menu) {
        menu.classList.add('is-open');
        menu.dispatchEvent(new CustomEvent('brikpanelTopbarOpen'));
    }

    function closeAllTopbarMenus() {
        var topbar = document.getElementById('brikpanel-topbar');
        if (!topbar) return;
        topbar.querySelectorAll('.brikpanel-topbar-menu.is-open').forEach(function (menu) {
            menu.classList.remove('is-open');
            var btn = menu.querySelector('[data-topbar-toggle]');
            if (!btn) return;
            btn.setAttribute('aria-expanded', 'false');
            // Opened from a row on a phone (initPhoneRows()).
            btn = menu.bpOpener || btn;
            menu.bpOpener = null;
            // A closed menu can be gone from the Tab order (the cache menu is
            // visibility: hidden then): hand focus back to its button instead
            // of letting it drop to the page.
            var focused = document.activeElement;
            if (focused && focused !== btn && menu.contains(focused)) btn.focus();
        });
    }

    // The "Polling interval" setting (Notifications) paces this refresh as
    // well, so a store on a small server can slow it down. Never faster than
    // every 30 seconds, never slower than the setting's 300.
    function topbarRefreshMs() {
        var cfg = window.brikpanelTopbar || {};
        var sec = parseInt(cfg.refresh, 10) || 30;
        return Math.max(30, Math.min(300, sec)) * 1000;
    }

    function startTopbarPolling() {
        stopTopbarPolling();
        topbarInterval = setInterval(fetchTopbarStats, topbarRefreshMs());
    }

    function stopTopbarPolling() {
        if (topbarInterval) {
            clearInterval(topbarInterval);
            topbarInterval = null;
        }
    }

    function fetchTopbarStats() {
        var cfg = window.brikpanelTopbar || {};
        if (!cfg.ajax_url || !cfg.nonce) return;

        var body = new URLSearchParams();
        body.append('action', 'brikpanel_topbar_stats');
        body.append('security', cfg.nonce);

        fetch(cfg.ajax_url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString()
        })
        .then(function (r) { return r.json(); })
        .then(function (json) {
            if (!json || !json.success || !json.data) return;
            renderTopbarStats(json.data);
            announceDataVersion(json.data.ver);
        })
        .catch(function () { /* silent */ });
    }

    // The shared data version moves on with every order event. A screen left
    // open (the dashboard, the Orders summary) listens on document and fetches
    // its figures again when the version is newer than the one it shows, so
    // it needs no poll of its own.
    function announceDataVersion(ver) {
        ver = parseInt(ver, 10) || 0;
        if (!ver) return;
        try {
            document.dispatchEvent(new CustomEvent('brikpanel:data-version', { detail: { ver: ver } }));
        } catch (e) { /* old WebView without CustomEvent: the screens keep their figures */ }
    }

    function renderTopbarStats(data) {
        var liveCount = document.getElementById('brikpanel-topbar-live-count');
        var livePill  = document.getElementById('brikpanel-topbar-live');
        if (liveCount) liveCount.textContent = formatNumber(data.live || 0);
        if (livePill) {
            if ((data.live || 0) > 0) livePill.classList.remove('is-empty');
            else livePill.classList.add('is-empty');
        }

        var n = data.notifications || {};
        setText('brikpanel-topbar-notif-processing', formatNumber(n.processing || 0));
        setText('brikpanel-topbar-notif-pending',    formatNumber(n.pending    || 0));
        setText('brikpanel-topbar-notif-onhold',     formatNumber(n.onhold     || 0));
        setText('brikpanel-topbar-notif-oos',        formatNumber(n.oos        || 0));
        setText('brikpanel-topbar-notif-customers',  formatNumber(n.customers  || 0));

        // Mark rows with actual counts so they highlight.
        ['processing', 'pending', 'onhold', 'oos', 'customers'].forEach(function (k) {
            var el = document.getElementById('brikpanel-topbar-notif-' + k);
            if (!el) return;
            var row = el.closest('.brikpanel-topbar-dropdown-row');
            if (!row) return;
            if ((n[k] || 0) > 0) row.setAttribute('data-has-count', 'true');
            else row.removeAttribute('data-has-count');
        });

        var badge = document.getElementById('brikpanel-topbar-notif-badge');
        if (badge) {
            var total = (n.processing || 0) + (n.pending || 0) + (n.onhold || 0);
            if (total > 0) {
                badge.hidden = false;
                badge.textContent = total > 99 ? '99+' : String(total);
            } else {
                badge.hidden = true;
            }
        }
    }

    function setText(id, value) {
        var el = document.getElementById(id);
        if (!el) return;
        if (value == null) { el.textContent = '—'; return; }
        if (typeof value === 'string' && value.indexOf('<') !== -1) {
            el.innerHTML = value;
        } else {
            el.textContent = String(value);
        }
    }

    // The store's separators, not the browser's language (field test E2).
    function formatNumber(n) {
        n = Number(n) || 0;
        return window.brikpanelFormat ? window.brikpanelFormat.number(n) : String(n);
    }

})();
