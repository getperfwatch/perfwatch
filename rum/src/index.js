// PerfWatch RUM loader.
// Collects Core Web Vitals with attribution for one page view and sends a
// single beacon when the page is hidden. Usage (works in HTML, GTM, any CMS):
//   <script async src="https://perf.example.com/rum.js?key=SITE_KEY"></script>
// The server serves this script with the site's settings (sampling,
// conversions, console messages, single-page app) in front of it, so the
// snippet only needs the key. Copies served elsewhere fall back to the URL.
// Options can go in the URL (&sample=0.25&release=v1.42.0), as data-*
// attributes (data-key, data-sample, data-release, data-page-type,
// data-endpoint), or in window.PERFWATCH = { key, sample, release, pageType }.
// Page type is also read from <meta name="page-type" content="...">,
// <html data-page-type="...">, or window.PERFWATCH_PAGE_TYPE; without one,
// the server groups URLs automatically (/products/* etc.).
// Whether the page can be served from a full-page cache comes from
// <meta name="page-cacheable" content="true|false"> (the PerfWatch Magento
// module adds it), data-cacheable or window.PERFWATCH = { cacheable }.
// Cache hits: add a Server-Timing header such as `cdn-cache;desc=HIT` or
// `varnish;desc=MISS` to the page response; its description is sent along.
// Conversions (when the site turns them on, the snippet carries &conv=1):
// mark the page that converts with <meta name="perfwatch-conversion"
// content="order" data-value="49.99" data-currency="GBP">, window.PERFWATCH =
// { conversion: 'order', conversionValue: 49.99, conversionCurrency: 'GBP' },
// or call PerfWatch.conversion('order', 49.99, 'GBP').
// Currency: <meta name="perfwatch-currency" content="EUR"> (or data-currency /
// window.PERFWATCH.currency) on every page says what the visitor is shopping
// in, for the Currency filter. A conversion without its own currency uses it.
// Page views in one browser tab are linked by a random id in sessionStorage.
// Errors: uncaught errors and promise rejections, failed scripts, images and
// stylesheets, Content Security Policy blocks and the browser's deprecation and
// intervention reports are sent with the page view (at most 10 distinct ones).
// With &console=1 (a site setting) console.error and console.warn calls are
// sent too. Messages are cleaned of emails, numbers and tokens on the server.
// Web fonts: when each font the page used started and finished loading.
// Custom timings: performance.measure('pw:checkout') (names starting "pw:") or
// PerfWatch.timing('search', 143) send your own milliseconds with the page view.
// Custom dimensions: PerfWatch.dimension('plan', 'pro') or <meta
// name="perfwatch:dim:plan" content="pro"> label the page view, so any
// dashboard can be filtered by them. At most 10 timings and 5 dimensions a page
// view; names are lower-cased to [a-z0-9_.-], values are cut at 100 characters.
// `perfwatch` is the same object as `PerfWatch`.
// The snippet can safely end up on a page twice: only the first copy runs.
// Single-page apps (when the site turns it on, the snippet carries &spa=1):
// each route change Chrome reports as a soft navigation becomes a page view of
// its own, with nav "soft-navigation", its own URL, metrics and errors. The
// page before it is sent as soon as the route changes, since its numbers are
// final by then.
// Opting out: a visitor who ticks <input type="checkbox"
// data-perfwatch-opt-out> on any page isn't measured again in that browser, by
// this or by heatmaps. PerfWatch.optOut(), .optIn() and .optedOut() do the same
// from your own button. It's remembered in localStorage, so once per origin.
import { onCLS, onFCP, onINP, onLCP, onTTFB } from 'web-vitals/attribution';

(function () {
  // Tag managers re-create script tags, so find ourselves by src as a fallback.
  const script = document.currentScript || document.querySelector('script[src*="/rum.js"]');
  const cfg = window.PERFWATCH || {};
  let src = null;
  try { src = script && script.src ? new URL(script.src, location.href) : null; } catch (e) { /* ignore */ }
  const opt = (name, param) =>
    (script && script.dataset[name]) || cfg[name] || (src && src.searchParams.get(param || name)) || '';

  const key = opt('key');
  if (!key || !navigator.sendBeacon) return;
  // Loaded twice (say pasted into a CMS and a theme), the second copy would send
  // every page view again and roll the sampling dice a second time. Only the
  // first copy with a key runs; it's marked before sampling so the second one
  // stays out even when the first wasn't sampled.
  if (window.__perfwatchLoaded) return;
  window.__perfwatchLoaded = true;

  // The site's settings, which the server puts in front of this script. They win
  // over the URL, so an old snippet that still says &conv=1 follows the site's
  // current settings; data-* attributes and window.PERFWATCH still win over them.
  const site = (window.__perfwatchSites || {})[key];
  const setting = (name) => {
    const own = (script && script.dataset[name]) || cfg[name];
    if (own != null && own !== '') return String(own);
    return site && site[name] != null ? String(site[name]) : opt(name);
  };
  const sample = parseFloat(setting('sample') || '1');
  const conv = setting('conv') === '1';
  const captureConsole = setting('console') === '1';
  const spa = setting('spa') === '1';
  let data;
  // Custom timings and dimensions (see the header). Dimensions belong to the
  // visit and carry over to later page views of a single-page app; timings
  // belong to one page view.
  const MAX_TIMINGS = 10;
  const MAX_DIMS = 5;
  const dims = {};
  const cleanName = (n, len, dots) => String(n == null ? '' : n).trim().toLowerCase()
    .replace(dots ? /[^a-z0-9_.-]/g : /[^a-z0-9_-]/g, '_').slice(0, len);
  // Callable before or after sampling; it only records anything on sampled page views.
  window.PerfWatch = window.PerfWatch || {};
  window.PerfWatch.conversion = (name, value, currency) => {
    if (!data) return;
    data.cv = String(name || 'conversion').slice(0, 60);
    data.cvv = typeof value === 'number' && isFinite(value) ? value : null;
    data.cvc = currency ? String(currency).slice(0, 3) : '';
    maybeFlush();
  };

  window.PerfWatch.timing = (name, ms) => {
    if (!data) return;
    const n = cleanName(name, 40, true);
    if (!n || typeof ms !== 'number' || !isFinite(ms) || ms < 0 || ms > 120000) return;
    const mt = cur.mt || (cur.mt = {});
    if (!(n in mt) && Object.keys(mt).length >= MAX_TIMINGS) return;
    mt[n] = Math.round(ms);
    maybeFlush();
  };
  window.PerfWatch.dimension = (key, value) => {
    if (!data) return;
    const k = cleanName(key, 32, false);
    if (!k) return;
    const v = String(value == null ? '' : value).trim().slice(0, 100);
    if (v === '') delete dims[k];
    else if (k in dims || Object.keys(dims).length < MAX_DIMS) dims[k] = v;
    else return;
    maybeFlush();
  };
  window.perfwatch = window.PerfWatch;

  // Before sampling, so the checkbox works on page views that aren't measured too.
  const OFF = 'perfwatch_off'; // heat-loader.js reads it as well
  let stopped = false; // nothing more from this page view, even if they opt in again
  window.PerfWatch.optedOut = () => {
    try { return localStorage.getItem(OFF) === '1'; } catch (e) { return stopped; }
  };
  const choose = (off) => {
    stopped = stopped || off;
    try {
      if (off) {
        localStorage.setItem(OFF, '1');
        sessionStorage.removeItem('perfwatch_sid');
        sessionStorage.removeItem('perfwatch_in');
      } else localStorage.removeItem(OFF);
    } catch (e) { /* storage blocked: holds for this page view */ }
    showChoice();
  };
  window.PerfWatch.optOut = () => choose(true);
  window.PerfWatch.optIn = () => choose(false);
  const BOX = 'input[data-perfwatch-opt-out]';
  const showChoice = () => document.querySelectorAll(BOX).forEach((box) => { box.checked = window.PerfWatch.optedOut(); });
  showChoice();
  document.addEventListener('DOMContentLoaded', showChoice);
  document.addEventListener('change', (e) => {
    if (e.target.matches && e.target.matches(BOX)) choose(e.target.checked);
  });
  if (window.PerfWatch.optedOut()) return;

  // With conversions on, sampling is decided once per tab session, so a sampled
  // visit keeps all its page views and the conversion isn't lost.
  const session = conv ? sessionInfo() : null;
  if (!(session ? session.in : Math.random() < sample)) return;

  const endpoint = opt('endpoint') || (src ? new URL('/api/beacon', src).href : '');
  if (!endpoint) return;
  const round = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? Number(n.toFixed(d)) : null);
  const conn = navigator.connection || {};

  data = {
    v: 1,
    key,
    pv: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2),
    started: Date.now(),
    url: location.href,
    ref: document.referrer || '',
    release: opt('release') || window.PERFWATCH_RELEASE || '',
    device: deviceType(),
    conn: conn.effectiveType || '',
    rtt: round(conn.rtt),
    mem: navigator.deviceMemory || null,
    cpu: navigator.hardwareConcurrency || null,
    sample,
    errors: 0,
  };
  if (session) {
    data.sid = session.id;
    data.land = session.landing ? 1 : 0;
  }
  // The fields every page view starts with; later ones are metrics.
  const baseKeys = Object.keys(data);
  function newId() {
    return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
  }

  function sessionInfo() {
    try {
      const ss = window.sessionStorage;
      let id = ss.getItem('perfwatch_sid');
      const landing = !id;
      if (!id) {
        id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
        ss.setItem('perfwatch_sid', id);
        ss.setItem('perfwatch_in', Math.random() < sample ? '1' : '0');
      }
      return { id, landing, in: ss.getItem('perfwatch_in') === '1' };
    } catch (e) {
      return null; // storage blocked: fall back to per-page sampling, no session
    }
  }

  function deviceType() {
    if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
      if (navigator.userAgentData.mobile) return 'mobile';
    } else if (/Mobi|Android|iPhone|iPod/i.test(navigator.userAgent)) {
      return 'mobile';
    }
    if (/iPad|Tablet/i.test(navigator.userAgent)) return 'tablet';
    return 'desktop';
  }

  // Fallback selector when web-vitals can't name the INP element: remember
  // the targets of recent interactions and match by event timestamp.
  const recent = [];
  function selectorOf(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) {
      let s = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(s + '#' + n.id); break; }
      if (n.classList && n.classList.length) s += '.' + [...n.classList].slice(0, 2).join('.');
      parts.unshift(s);
    }
    return parts.join('>');
  }
  ['pointerdown', 'click', 'keydown'].forEach((type) => addEventListener(type, (e) => {
    if (!(e.target instanceof Element)) return;
    recent.push({ t: e.timeStamp, sel: selectorOf(e.target) });
    if (recent.length > 30) recent.shift();
  }, { capture: true, passive: true }));
  function targetAt(time) {
    if (typeof time !== 'number') return '';
    let best = null;
    for (const r of recent) {
      const d = Math.abs(r.t - time);
      if (d < 100 && (!best || d < best.d)) best = { d, sel: r.sel };
    }
    return best ? best.sel : '';
  }

  // Distinct problems on this page view, keyed by kind + message + file + line.
  const MAX_ERRS = 10;
  let errs = new Map();
  const cut = (v, n) => String(v == null ? '' : v).slice(0, n);
  function record(k, m, f, l, c, st, quiet) {
    m = cut(m, 400);
    if (!m) return;
    const id = k + '|' + m + '|' + (f || '') + '|' + (l || '');
    const e = errs.get(id);
    if (e) { if (e.n < 999) e.n++; return; }
    if (errs.size >= MAX_ERRS) return;
    errs.set(id, { k, m, f: cut(f, 500), l: l || 0, c: c || 0, s: cut(st, 1500), n: 1 });
    if (!quiet) maybeFlush();
  }
  // "at fn (https://x/app.js:12:3)" or "fn@https://x/app.js:12:3": the first frame that isn't rum.js.
  function caller(stack) {
    const lines = String(stack || '').split('\n');
    for (const line of lines) {
      const m = line.match(/(https?:\/\/[^\s)]+?):(\d+):(\d+)/);
      if (m && !/\/rum\.js/.test(m[1])) return { f: m[1], l: +m[2], c: +m[3] };
    }
    return {};
  }

  addEventListener('error', (e) => {
    const t = e.target;
    // Failed <script>, <img>, <link> etc: these don't bubble, so this listener runs in the capture phase.
    if (t && t !== window && t.nodeType === 1) {
      const url = t.currentSrc || t.src || t.href || '';
      if (url && !String(url).startsWith('data:')) record('resource', 'Failed to load ' + t.tagName.toLowerCase(), url);
      return;
    }
    data.errors++;
    const err = e.error;
    record('error', (err && err.name && err.message ? err.name + ': ' + err.message : e.message) || 'Error',
      e.filename, e.lineno, e.colno, err && err.stack);
  }, true);
  addEventListener('unhandledrejection', (e) => {
    data.errors++;
    const r = e.reason;
    const msg = r instanceof Error ? (r.name + ': ' + r.message) : typeof r === 'string' ? r : 'Unhandled rejection' + (r && r.constructor ? ' (' + r.constructor.name + ')' : '');
    const at = r instanceof Error ? caller(r.stack) : {};
    record('rejection', msg, at.f, at.l, at.c, r instanceof Error ? r.stack : '');
  });
  // Content Security Policy blocks: the directive and the blocked host only.
  addEventListener('securitypolicyviolation', (e) => {
    let blocked = e.blockedURI || '';
    try { blocked = /^https?:/.test(blocked) ? new URL(blocked).host : blocked; } catch (x) { /* keep it */ }
    record('csp', 'Blocked ' + (e.effectiveDirective || e.violatedDirective || '') + (blocked ? ' ' + blocked : ''), e.sourceFile, e.lineNumber, e.columnNumber);
  });
  // Deprecations and interventions the browser reports (Chromium).
  try {
    if (window.ReportingObserver) {
      new ReportingObserver((reports) => {
        for (const r of reports) {
          const b = r.body || {};
          record(r.type, b.message || b.id || r.type, b.sourceFile, b.lineNumber, b.columnNumber);
        }
      }, { types: ['deprecation', 'intervention'], buffered: true }).observe();
    }
  } catch (e) { /* not supported */ }
  // The site's own console.error / console.warn, only when the site turns it on.
  if (captureConsole && window.console) {
    const text = (args) => Array.prototype.map.call(args, (a) =>
      a instanceof Error ? a.name + ': ' + a.message
        : typeof a === 'string' ? a
          : typeof a === 'number' || typeof a === 'boolean' ? String(a)
            : a == null ? String(a) : '[' + (a.constructor && a.constructor.name || typeof a) + ']'
    ).join(' ');
    [['error', 'console'], ['warn', 'warning']].forEach(([fn, kind]) => {
      const orig = console[fn];
      if (typeof orig !== 'function') return;
      console[fn] = function () {
        try {
          const err = Array.prototype.find.call(arguments, (a) => a instanceof Error);
          const stack = err ? err.stack : new Error().stack;
          const at = caller(stack);
          record(kind, text(arguments), at.f, at.l, at.c, err ? err.stack : '');
        } catch (e) { /* never break the page's logging */ }
        return orig.apply(this, arguments);
      };
    });
  }

  // Requests that came back 4xx/5xx (Chromium reports the status for same-origin and CORS resources),
  // and the web fonts the page loaded. Read when the beacon is sent.
  const FONT = /\.(woff2?|ttf|otf|eot)(\?|#|$)/i;
  const seenHttp = new Set();
  function resources() {
    let entries = [];
    try { entries = performance.getEntriesByType('resource'); } catch (e) { return; }
    const fonts = [];
    for (const r of entries) {
      if (r.responseStatus >= 400 && !seenHttp.has(r.name)) {
        seenHttp.add(r.name);
        // A failed <img> or <script> was already recorded with its tag; this adds the status.
        let dup = null;
        errs.forEach((e) => { if (e.k === 'resource' && e.f === cut(r.name, 500)) dup = e; });
        if (dup) dup.m += ' (HTTP ' + r.responseStatus + ')';
        else record('http', 'HTTP ' + r.responseStatus, r.name, 0, 0, '', true);
      }
      if (FONT.test(r.name) && r.startTime >= cur.t0 && fonts.length < 8) {
        fonts.push({ u: cut(r.name, 500), s: round(r.startTime - cur.t0), e: round(r.responseEnd - cur.t0), z: r.transferSize || 0 });
      }
    }
    data.fonts = fonts;
  }

  // Keep the latest value of every metric; we only send when the page is hidden.
  const opts = { reportAllChanges: true, reportSoftNavs: spa };

  // One record per navigation. Without &spa=1 there is only ever one (reset in
  // place by a back/forward-cache restore). With it, a metric carrying a new
  // soft-navigation id starts a new record; a late metric for an earlier
  // navigation still goes to that one and re-sends it.
  let cur = { id: null, t0: 0, data, errs, sent: '', mt: {}, mi: 0 };
  let recs = [cur];
  const isSoft = (m) => m.navigationType === 'soft-navigation';
  function recFor(m) {
    if (!spa || !m.navigationId) return cur;
    for (const r of recs) if (r.id === m.navigationId) return r;
    if (isSoft(m)) return softNav(m);
    if (cur.id === null) {
      cur.id = m.navigationId;
      return cur;
    }
    return sink; // a navigation too old to still be kept
  }
  const sink = { id: null, t0: 0, data: {}, errs: new Map(), sent: '' };
  function softNav(m) {
    stamp(); // page type and the rest, read now: the old page's are about to go
    flush(cur, true);
    const prev = data;
    data = {};
    for (const k of baseKeys) data[k] = prev[k];
    data.pv = newId();
    data.started = Date.now();
    data.url = m.navigationURL || location.href;
    data.ref = prev.url;
    data.errors = 0;
    data.nav = 'soft-navigation';
    if (session) data.land = 0;
    errs = new Map();
    cur = { id: m.navigationId, t0: m.navigationStartTime || 0, data, errs, sent: '', mt: {}, mi: measureCount() };
    recs.push(cur);
    if (recs.length > 5) recs.shift();
    return cur;
  }

  onTTFB((m) => {
    const r = recFor(m);
    const d = r.data;
    d.nav = m.navigationType;
    // A route change makes no request for the page, so there's no TTFB to report.
    if (isSoft(m)) return;
    d.ttfb = round(m.value);
    const t = m.attribution.navigationEntry;
    if (t && t.serverTiming && t.serverTiming.length) {
      d.server_timing = t.serverTiming.slice(0, 10).map((s) => ({ n: s.name, d: round(s.duration, 1), s: (s.description || '').slice(0, 40) }));
    }
    maybeFlush(r);
  }, opts);

  onFCP((m) => { const r = recFor(m); r.data.fcp = round(m.value); maybeFlush(r); }, opts);

  onLCP((m) => {
    const r = recFor(m);
    const data = r.data;
    const a = m.attribution;
    data.lcp = round(m.value);
    data.lcp_el = (a.target || '').slice(0, 300);
    data.lcp_url = (a.url || '').slice(0, 500);
    data.lcp_ttfb = isSoft(m) ? null : round(a.timeToFirstByte);
    data.lcp_load_delay = round(a.resourceLoadDelay);
    data.lcp_load_time = round(a.resourceLoadDuration);
    data.lcp_render_delay = round(a.elementRenderDelay);
    maybeFlush(r);
  }, opts);

  onCLS((m) => {
    const r = recFor(m);
    r.data.cls = round(m.value, 4);
    r.data.cls_el = (m.attribution.largestShiftTarget || '').slice(0, 300);
    maybeFlush(r);
  }, opts);

  onINP((m) => {
    const r = recFor(m);
    const data = r.data;
    const a = m.attribution;
    data.inp = round(m.value);
    data.inp_el = (a.interactionTarget || targetAt(a.interactionTime) || '').slice(0, 300);
    data.inp_type = a.interactionType || '';
    data.inp_time = round(a.interactionTime);
    data.inp_load_state = a.loadState || '';
    data.inp_input_delay = round(a.inputDelay);
    data.inp_processing = round(a.processingDuration);
    data.inp_presentation = round(a.presentationDelay);
    data.inp_script_total = round(a.totalScriptDuration);
    const ls = a.longestScript;
    if (ls && ls.entry) {
      data.inp_script_url = (ls.entry.sourceURL || '').slice(0, 500);
      data.inp_script_fn = (ls.entry.sourceFunctionName || '').slice(0, 200);
      data.inp_script_invoker = (ls.entry.invoker || '').slice(0, 200);
      data.inp_script_dur = round(ls.entry.duration);
      data.inp_script_subpart = ls.subpart || '';
    }
    maybeFlush(r);
  }, opts);

  // Send when the page is hidden. Timers don't run while a page unloads, so
  // this is synchronous; any metric web-vitals reports after our send (its
  // own hidden listener may run after ours) triggers a re-send. Re-sends carry
  // the same pv id and the warehouse keeps the newest copy.
  function pageType() {
    const meta = document.querySelector('meta[name="page-type"]');
    return String(
      opt('pageType', 'page_type') || window.PERFWATCH_PAGE_TYPE || (meta && meta.content) ||
      document.documentElement.dataset.pageType || ''
    ).slice(0, 60);
  }

  // "1" / "0", or "" when the page doesn't say.
  function cacheable() {
    const meta = document.querySelector('meta[name="page-cacheable"]');
    const v = String(opt('cacheable') || (meta && meta.content) || '').trim().toLowerCase();
    return ['true', '1', 'yes'].includes(v) ? '1' : ['false', '0', 'no'].includes(v) ? '0' : '';
  }

  // The ISO code the visitor is shopping in, or "" when the page doesn't say.
  function currency() {
    const meta = document.querySelector('meta[name="perfwatch-currency"]');
    return String(opt('currency') || (meta && meta.content) || '').trim().slice(0, 3);
  }

  // A conversion declared on the page; one recorded with PerfWatch.conversion() wins.
  // In a single-page app the declaration can outlive its page, so each one counts once.
  let convTaken = null;
  function conversion() {
    if (data.cv) return;
    const meta = document.querySelector('meta[name="perfwatch-conversion"]');
    const name = cfg.conversion || (meta && meta.content) || '';
    if (!name) return;
    const v = parseFloat(cfg.conversionValue != null ? cfg.conversionValue : meta && meta.dataset.value);
    const sig = name + '|' + v + '|' + (cfg.conversion ? 'cfg' : '') + '|' + (meta ? 'meta' : '');
    if (spa && convTaken && convTaken[0] === sig && convTaken[1] !== data.pv) return;
    convTaken = [sig, data.pv];
    data.cv = String(name).slice(0, 60);
    data.cvv = isFinite(v) ? v : null;
    data.cvc = String(cfg.conversionCurrency || (meta && meta.dataset.currency) || '').trim().slice(0, 3);
  }

  const measures = () => { try { return performance.getEntriesByType('measure'); } catch (e) { return []; } };
  const measureCount = () => measures().length;

  // This page view's custom timings: performance.measure('pw:...') entries made
  // since it began, then PerfWatch.timing() calls (which win). Dimensions: meta
  // tags, then PerfWatch.dimension() calls (which win). Left out when empty.
  function custom() {
    const ct = {};
    const add = (name, ms) => {
      const n = cleanName(name, 40, true);
      if (n && typeof ms === 'number' && isFinite(ms) && ms >= 0 && ms <= 120000 && (n in ct || Object.keys(ct).length < MAX_TIMINGS)) ct[n] = Math.round(ms);
    };
    const all = measures();
    for (let i = cur.mi || 0; i < all.length; i++) {
      if (all[i].name.slice(0, 3) === 'pw:') add(all[i].name.slice(3), all[i].duration);
    }
    for (const n in cur.mt) add(n, cur.mt[n]);
    const cd = {};
    document.querySelectorAll('meta[name^="perfwatch:dim:"]').forEach((el) => {
      const k = cleanName(el.getAttribute('name').slice(14), 32, false);
      const v = String(el.content || '').trim().slice(0, 100);
      if (k && v && (k in cd || Object.keys(cd).length < MAX_DIMS)) cd[k] = v;
    });
    for (const k in dims) if (k in cd || Object.keys(cd).length < MAX_DIMS) cd[k] = dims[k];
    if (Object.keys(ct).length) data.ct = ct; else delete data.ct;
    if (Object.keys(cd).length) data.cd = cd; else delete data.cd;
  }

  // What the page says about itself, read from the DOM as it is now.
  function stamp() {
    data.pt = pageType();
    data.pc = cacheable();
    data.cur = currency();
    conversion();
    resources();
    custom();
  }
  // Send a record. The current one is stamped first unless the page has
  // already moved on (a route change stamps it just before).
  function flush(r, stamped) {
    if (stopped || window.PerfWatch.optedOut()) return; // they may have opted out in another tab
    r = r && r.data ? r : cur;
    if (r === cur && !stamped) stamp();
    r.data.errs = Array.from(r.errs.values());
    const body = JSON.stringify(r.data);
    if (body === r.sent) return;
    r.sent = body;
    // text/plain avoids a CORS preflight.
    navigator.sendBeacon(endpoint, new Blob([body], { type: 'text/plain' }));
  }
  // An earlier navigation is over, so its late changes go straight out.
  function maybeFlush(r) {
    r = r || cur;
    if (r !== sink && r.sent && (r !== cur || document.visibilityState === 'hidden')) flush(r, r !== cur);
  }

  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); }, true);
  addEventListener('pagehide', () => flush(), true);

  // A back/forward-cache restore is a new page view: web-vitals reports fresh
  // metrics for it, so start a new record instead of overwriting this one.
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    for (const k of Object.keys(data)) if (!baseKeys.includes(k)) delete data[k];
    data.pv = newId();
    data.started = Date.now();
    data.url = location.href;
    data.errors = 0;
    errs.clear();
    data.nav = 'back-forward-cache';
    if (session) data.land = 0;
    // The restored page's metrics carry the original navigation id again.
    cur.id = null;
    cur.t0 = 0;
    cur.sent = '';
    cur.mt = {};
    cur.mi = measureCount();
    recs = [cur];
  }, true);
})();
