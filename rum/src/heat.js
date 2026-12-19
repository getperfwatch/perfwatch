// PerfWatch heatmaps: clicks and scrolling, for sites that turned them on.
// The server puts a few lines in front of rum.js that fetch this once the page
// has loaded, on the sampled share of page views. Other sites never load it.
// It sends to /api/heat when the page is hidden. Every send repeats the same
// random id, made for this page view alone, and the server keeps the newest. The
// id isn't stored anywhere and isn't the page view's id in rum.js.
// Never text, form values or keystrokes; no cookies or storage.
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
    const uad = navigator.userAgentData;
    if (uad && typeof uad.mobile === 'boolean' ? uad.mobile : /Mobi|Android|iPhone|iPod/i.test(ua)) return 'mobile';
    return /iPad|Tablet/i.test(ua) ? 'tablet' : 'desktop';
  }

  function pageType() {
    const meta = document.querySelector('meta[name="page-type"]');
    return String(opt('pageType', 'page_type') || window.PERFWATCH_PAGE_TYPE || (meta && meta.content) || doc.dataset.pageType || '').slice(0, 60);
  }

  const view = { pv: id(), url: location.origin + location.pathname, started: Math.round(performance.timeOrigin) };

  function send() {
    navigator.sendBeacon(endpoint, new Blob([JSON.stringify({
      key: heat.key,
      pv: view.pv,
      url: view.url,
      started: view.started,
      sample: heat.sample,
      pt: pageType(),
      release: String(opt('release') || window.PERFWATCH_RELEASE || '').slice(0, 100),
      device: deviceType(),
      vw: innerWidth,
      vh: innerHeight,
      ph: doc.scrollHeight,
      clicks: [],
    })], { type: 'text/plain' }));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') send();
  });
})();
