// What the server puts in front of rum.js for a site with heatmaps on; it fills
// in the two __HEAT_…__ names (RumScriptController). Fetches heat.js from
// wherever rum.js came from, after the load event so it never competes with the
// page. Marked before sampling, so the snippet on a page twice rolls the dice
// once. Left out for visitors who opted out (rum.js has the choice) and for
// browsers that send Global Privacy Control, a request not to be tracked.
// Anything going wrong here must not stop rum.js, which follows it.
try {
  if (!window.__perfwatchHeat) {
    const script = document.currentScript || document.querySelector('script[src*="/rum.js"]');
    const sample = __HEAT_SAMPLE__;
    // heat.js asks again before each send.
    const off = () => localStorage.getItem('perfwatch_off') === '1';
    window.__perfwatchHeat = { key: __HEAT_KEY__, sample, script, off };
    if (!navigator.globalPrivacyControl && !off() && Math.random() < sample) {
      const src = new URL('heat.js', script.src).href;
      const load = () => {
        const tag = document.createElement('script');
        tag.async = true;
        tag.src = src;
        document.head.appendChild(tag);
      };
      if (document.readyState === 'complete') load();
      else window.addEventListener('load', load);
    }
  }
} catch (e) { /* no heatmap for this page view */ }
