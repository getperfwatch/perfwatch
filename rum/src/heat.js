// PerfWatch heatmaps: clicks and scrolling, for sites that turned them on.
// The server puts a few lines in front of rum.js that fetch this once the page
// has loaded, on the sampled share of page views. Other sites never load it.
// It sends to /api/heat when the page is hidden, or sooner after 30 clicks. Each
// send holds the clicks not sent before and the deepest scroll so far, under a
// random id made for this page view alone: the server keeps the newest of each.
// The id isn't stored anywhere and isn't the page view's id in rum.js.
// Never text, form values or keystrokes; no cookies or storage, apart from
// reading whether the visitor opted out.
(function () {
  const heat = window.__perfwatchHeat;
  if (!heat || heat.on || !heat.key || !navigator.sendBeacon) return;
  heat.on = true;

  const script = heat.script;
  const cfg = window.PERFWATCH || {};
  const src = new URL(script.src);
  // The same places rum.js looks: data-*, window.PERFWATCH, then the snippet's URL.
  const opt = (name, param) => script.dataset[name] || cfg[name] || src.searchParams.get(param || name) || '';
  const doc = document.documentElement;
  // Next to wherever page views go, so a proxied or custom endpoint covers this too.
  const beacon = opt('endpoint');
  const endpoint = /\/api\/beacon$/.test(beacon) ? beacon.replace(/beacon$/, 'heat') : new URL('api/heat', src).href;

  function id() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function deviceType() {
    const ua = navigator.userAgent;
    if (/Mobi/.test(ua) && !/iPad/.test(ua)) return 'mobile';
    // Android tablets leave out "Mobile", and an iPad calls itself a Mac with a touch screen.
    return /iPad|Tablet|Android/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'tablet' : 'desktop';
  }

  function pageType() {
    const meta = document.querySelector('meta[name="page-type"]');
    return String(opt('pageType', 'page_type') || window.PERFWATCH_PAGE_TYPE || (meta && meta.content) || doc.dataset.pageType || '').slice(0, 60);
  }

  const MAX_CLICKS = 100; // per page view; the server's HeatRow has the same limit
  const SEND_AFTER = 30;
  const RESPONSE_MS = 1000; // how long the page has to respond to a click
  const SETTLE_MS = 5000; // then this long for word of a slow request, or of leaving the page
  const ACTIVE = 'a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role^=menuitem],[onclick]';
  // Clicks here are never called dead or rage: what they do can't be seen from the page's elements.
  const QUIET = 'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),select,textarea,label,video,audio,canvas,iframe,object,embed';
  const TEST_IDS = ['data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy'];
  const now = () => performance.now();

  // --- The page view. In a single-page app a changed path starts a new one. ---

  let view;
  function start(spa) {
    view = {
      pv: id(),
      path: location.pathname,
      started: Math.round(performance.timeOrigin + (spa ? now() : 0)),
      n: 0, // clicks so far
      open: [], // clicks still waiting to see whether the page responds
      ready: [], // clicks to send
      y: scrollY,
      // A new route can still be scrolled to where the last one was: only its own scrolling counts.
      depth: innerHeight + (spa ? 0 : scrollY),
      sent: -1, // the depth last sent
    };
    measure();
  }

  // Read while the view is on screen: by the time it's sent, the next route may have replaced it.
  function measure() {
    view.ph = doc.scrollHeight;
    view.pt = pageType();
  }

  function checkRoute() {
    if (location.pathname === view.path) return;
    view.open.forEach(answer);
    finish();
    start(true);
  }

  // --- Sending ---

  function send() {
    if (heat.off && heat.off()) return;
    while (view.ready.length || view.depth > view.sent) {
      // The server takes 8 KB: up to 5.5 KB of clicks leaves room for the rest.
      let count = 0;
      for (let size = 0; count < view.ready.length; count++) {
        size += JSON.stringify(view.ready[count]).length + 1;
        if (size > 5500) break;
      }
      const ok = navigator.sendBeacon(endpoint, new Blob([JSON.stringify({
        key: heat.key,
        pv: view.pv,
        url: (location.origin + view.path).slice(0, 1500),
        started: view.started,
        sample: heat.sample,
        pt: view.pt,
        release: String(opt('release') || window.PERFWATCH_RELEASE || '').slice(0, 100),
        device: deviceType(),
        vw: innerWidth,
        vh: innerHeight,
        ph: view.ph,
        sd: Math.round(view.depth),
        clicks: view.ready.slice(0, count),
      })], { type: 'text/plain' }));
      if (!ok) return; // the browser's allowance is used up: keep them for the next send
      view.ready.splice(0, count);
      view.sent = view.depth;
    }
  }

  /** Send everything, including clicks still waiting: leaving may be the page responding, so they aren't dead. */
  function finish() {
    while (view.open.length) settle(view.open[0], true);
    send();
  }

  function leave() {
    checkRoute();
    measure();
    finish();
  }

  // --- Naming an element ---

  // Not made up by a framework or a number from a database, as far as one can tell.
  const stable = (v) => !!v && /^[a-z][\w-]{0,40}$/i.test(v) && !/\d[a-z]|\d{3}/i.test(v);
  const STATE = /^(is|has)-|active|open|hover|focus|select|current|show|hid|visible|load|disabled/i;

  function part(el) {
    const tag = /^[a-z][\w-]*$/.test(el.localName) ? el.localName : '*';
    const test = TEST_IDS.find((a) => stable(el.getAttribute(a)));
    const name = test
      ? `[${test}="${el.getAttribute(test)}"]`
      : [...el.classList].filter((c) => stable(c) && !STATE.test(c)).slice(0, 2).map((c) => '.' + c).join('');
    let position = 1;
    let alone = true;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === el.localName) position++, (alone = false);
    for (let s = el.nextElementSibling; s && alone; s = s.nextElementSibling) alone = s.localName !== el.localName;
    return tag + name + (alone ? '' : `:nth-of-type(${position})`);
  }

  /** From the nearest stable id down to the element, or as far up as fits. Works in querySelector. */
  function selector(el) {
    let path = '';
    for (let e = el; e; e = e.parentElement) {
      const anchor = stable(e.id) && document.getElementById(e.id) === e;
      const next = (anchor ? '#' + e.id : part(e)) + (path && '>' + path);
      if (path && next.length > 250) break;
      path = next;
      if (anchor || e === document.body) break;
    }
    return path;
  }

  // --- Did the page respond? A best guess, leaning towards yes. ---

  function answer(c) {
    c.ok = c.own = true;
  }

  /** Something happened at this time: it answers every click in the second before, and the last of them by itself. */
  function respond(at) {
    let last;
    for (const c of view.open) {
      if (at >= c.seen && at - c.seen <= RESPONSE_MS) {
        c.ok = true;
        last = c;
      }
    }
    if (last) last.own = true;
  }
  const respondNow = () => {
    respond(now());
    checkRoute();
  };

  const mutations = new MutationObserver((records) => {
    // A tag manager adding a script isn't the page responding.
    if (records.some((r) => r.type !== 'childList' || r.removedNodes.length || [...r.addedNodes].some((n) => n.nodeName !== 'SCRIPT'))) respondNow();
  });
  let watching;
  function watch() {
    clearTimeout(watching);
    mutations.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    watching = setTimeout(() => mutations.disconnect(), RESPONSE_MS);
  }

  // Requests to the site itself. Others are mostly analytics noting the click. One
  // whose reply the page never reads may not be reported, so it can look dead.
  const site = location.hostname.replace(/^www\./, '');
  try {
    new PerformanceObserver((list) => {
      for (const r of list.getEntries()) {
        if (!/^(fetch|xmlhttprequest)$/.test(r.initiatorType)) continue;
        const host = new URL(r.name, location.href).hostname;
        if (r.name.indexOf(endpoint) && (host === site || host.endsWith('.' + site))) respond(r.startTime);
      }
    }).observe({ type: 'resource' });
  } catch (e) { /* an old browser: the other signs still work */ }

  // Focus moved by the click itself comes before the click event, so it doesn't count.
  for (const type of ['input', 'submit', 'focusin']) addEventListener(type, respondNow, true);
  // A link to just "#" goes nowhere, though the browser calls it navigating.
  for (const type of ['hashchange', 'popstate']) addEventListener(type, () => (location.hash ? respondNow() : checkRoute()));
  addEventListener('blur', respondNow); // a new window, a file picker
  if (window.navigation && navigation.addEventListener) navigation.addEventListener('navigate', (e) => e.destination.url.endsWith('#') || respond(now()));
  document.addEventListener('selectionchange', () => {
    // A double click on text is selecting it, not expecting something to happen.
    if (selected() && view.open.length && !view.open[view.open.length - 1].active) respond(now());
  });
  const selected = () => String(getSelection().type) === 'Range';

  // --- Clicks ---

  function settle(c, leaving) {
    const i = view.open.indexOf(c);
    if (i < 0) return;
    view.open.splice(i, 1);
    clearTimeout(c.timer);
    c.out.d = c.ok || c.blank || leaving ? 0 : 1;
    // Rage: one of three quick clicks in a row in one place that the page didn't answer each time.
    c.out.r = c.groups.some((group) => group.some((g) => !g.own)) ? 1 : 0;
    view.ready.push(c.out);
  }

  let recent = []; // the last second's clicks, for rage
  addEventListener('click', (e) => {
    const target = e.target;
    if (!e.isTrusted || !target || !target.closest) return;
    checkRoute();
    if (view.n >= MAX_CLICKS) return;

    const active = target.closest(ACTIVE);
    // A label passes its click on to its field: one click, not two.
    const before = recent[recent.length - 1];
    if (before && before.el.localName === 'label' && before.el.control === target && e.timeStamp - before.at < 50) return;

    const el = active || target.closest('svg') || target;
    const box = el.getBoundingClientRect();
    // Enter or space on a button: no position, so call it the middle.
    const keyboard = !e.detail;
    const share = (at, from, size) => (keyboard || !size ? 0.5 : Math.round(Math.max(0, Math.min(1, (at - from) / size)) * 1000) / 1000);
    const pointer = !!active || getComputedStyle(target).cursor === 'pointer';
    const c = {
      el,
      at: e.timeStamp,
      seen: now(),
      px: e.clientX,
      py: e.clientY,
      active: pointer,
      // Empty background: nothing there to expect anything of.
      blank: !pointer && !target.closest('svg,img,picture') && ![...target.childNodes].some((n) => n.nodeType === 3 && n.data.trim()),
      ok: false, // the page responded within a second
      own: false, // and before the next click
      groups: [],
      out: {
        n: view.n++,
        s: selector(el),
        x: share(e.clientX, box.left, box.width),
        y: share(e.clientY, box.top, box.height),
        t: Math.max(0, Math.round(performance.timeOrigin + e.timeStamp - view.started)),
      },
    };
    measure();

    // composedPath: inside a web component, what changes is out of sight.
    if (target.closest(QUIET) || target.isContentEditable || target.shadowRoot || e.composedPath()[0] !== target || (!pointer && selected())) answer(c);

    recent = recent.filter((r) => c.at - r.at <= 1000);
    if (!keyboard) {
      recent.push(c);
      const near = recent.filter((r) => Math.hypot(r.px - c.px, r.py - c.py) <= 30).slice(-3);
      if (near.length === 3 && !c.blank) near.forEach((g) => g.groups.push(near));
    }

    view.open.push(c);
    watch();
    const link = target.closest('a[href],area[href]');
    setTimeout(() => {
      // A link the page left to the browser goes somewhere, however slowly.
      if (link && !e.defaultPrevented && !/^\s*(#|javascript:)/i.test(link.getAttribute('href'))) answer(c);
    });
    c.timer = setTimeout(() => {
      checkRoute();
      settle(c);
      if (view.ready.length >= SEND_AFTER) send();
    }, SETTLE_MS);
  }, true);

  // --- Scrolling ---

  addEventListener('scroll', (e) => {
    respondNow();
    if (e.target !== document) return;
    // Only scrolling down goes deeper; a new route gliding back to the top doesn't.
    if (scrollY > view.y && scrollY + innerHeight > view.depth) {
      view.depth = scrollY + innerHeight;
      measure();
    }
    view.y = scrollY;
  }, { capture: true, passive: true });

  start(false);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leave();
  });
  addEventListener('pagehide', leave);
  // Back or forward to a page the browser kept: a new view, as in rum.js.
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    start(true);
    view.depth += scrollY; // it comes back where it was left
  });
})();
