// What the server puts in front of rum.js for a site with heatmaps on; it fills
// in the two __HEAT_…__ names (RumScriptController). Fetches heat.js from
// wherever rum.js came from, after the load event so it never competes with the
// page. Marked before sampling, so the snippet on a page twice rolls the dice
// once. Anything going wrong here must not stop rum.js, which follows it.
try {
  if (!window.__perfwatchHeat) {
    const script = document.currentScript || document.querySelector('script[src*="/rum.js"]');
    const sample = __HEAT_SAMPLE__;
    window.__perfwatchHeat = { key: __HEAT_KEY__, sample, script };
    if (Math.random() < sample) {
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
