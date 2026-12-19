// Browser tests for rum.js: the built script on real pages in Chrome, with
// navigator.sendBeacon swapped for a recorder. Run with `npm test` (builds
// first). Chrome comes from CHROME_PATH or the usual install locations; without
// one the tests are skipped, not failed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const KEY = 'abcdefghij0123456789';
const bundle = readFileSync(fileURLToPath(new URL('../dist/rum.js', import.meta.url)), 'utf8');
const heatBundle = readFileSync(fileURLToPath(new URL('../dist/heat.js', import.meta.url)), 'utf8');
const heatLoader = readFileSync(fileURLToPath(new URL('../dist/heat-loader.js', import.meta.url)), 'utf8');

const chrome = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((p) => p && existsSync(p));
const skip = chrome ? false : 'no Chrome found (set CHROME_PATH)';

// What a test page's <head> holds; the server answers /rum.js like PerfWatch,
// with the site's settings in front when the test asks for them.
let pageHead = '';
let siteSettings = null;
let heatSample = null; // a number when the site has heatmaps on
let requests = [];
const server = createServer((req, res) => {
  // Each test sets its own page and settings, so nothing may come from Chrome's cache.
  res.setHeader('Cache-Control', 'no-store');
  const url = new URL(req.url, 'http://x');
  requests.push(url.pathname);
  if (url.pathname === '/rum.js') {
    res.setHeader('Content-Type', 'text/javascript');
    const prefix = siteSettings
      ? `(window.__perfwatchSites=window.__perfwatchSites||{})[${JSON.stringify(url.searchParams.get('key'))}]=${JSON.stringify(siteSettings)};\n`
      : '';
    const heat = heatSample == null ? '' : heatLoader
      .replace('__HEAT_KEY__', JSON.stringify(url.searchParams.get('key')))
      .replace('__HEAT_SAMPLE__', JSON.stringify(heatSample));
    return res.end(prefix + heat + bundle);
  }
  if (url.pathname === '/heat.js') {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(heatBundle);
  }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>t</title>${pageHead}</head><body><h1>Test page</h1><p>Some text.</p></body></html>`);
});

let browser;
let origin;
before(async () => {
  if (skip) return;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
});
after(async () => {
  await browser?.close();
  server.close();
});

const snippet = (query = '', attrs = '') => `<script async src="/rum.js?key=${KEY}${query}"${attrs}></script>`;

/** Load a page, hide it so rum.js sends, and return one beacon per page view (parsed). */
async function beacons(head, { settings = null, before: run = null, heat = null } = {}) {
  pageHead = head;
  siteSettings = settings;
  heatSample = heat;
  requests = [];
  const page = await browser.newPage();
  // Headless Chrome says HeadlessChrome, which the real server drops; here we only record.
  await page.evaluateOnNewDocument(() => {
    window.__beacons = [];
    navigator.sendBeacon = (url, body) => {
      body.text().then((t) => window.__beacons.push({ url, body: JSON.parse(t) }));
      return true;
    };
  });
  await page.goto(`${origin}/page`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.PerfWatch && window.PerfWatch.conversion, { timeout: 5000 }).catch(() => {});
  if (heat) await page.waitForFunction(() => window.__perfwatchHeat && window.__perfwatchHeat.on, { timeout: 5000 });
  if (run) await page.evaluate(run);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await new Promise((r) => setTimeout(r, 150));
  const sent = await page.evaluate(() => window.__beacons);
  await page.close();
  // Metrics that arrive after the page is hidden go out again under the same page-view id
  // (the server keeps the latest), so count page views and keep the last of each.
  const byPv = new Map();
  for (const b of sent) byPv.set(b.body.pv, b);
  return [...byPv.values()];
}

test('sends one beacon with what the page says about itself', { skip }, async () => {
  const sent = await beacons(
    '<meta name="page-type" content="product"><meta name="page-cacheable" content="false">' +
      '<meta name="perfwatch-currency" content="EUR"><meta name="perfwatch:dim:plan" content="pro">' +
      snippet('&release=v1.2'),
  );
  assert.equal(sent.length, 1);
  const [{ url, body }] = sent;
  assert.equal(url, `${origin}/api/beacon`);
  assert.equal(body.key, KEY);
  assert.equal(body.url, `${origin}/page`);
  assert.equal(body.pt, 'product');
  assert.equal(body.cur, 'EUR');
  assert.equal(body.release, 'v1.2');
  assert.deepEqual(body.cd, { plan: 'pro' });
  assert.equal(typeof body.pv, 'string');
  assert.ok(body.ttfb == null || typeof body.ttfb === 'object' || typeof body.ttfb === 'number');
});

test('the snippet twice on a page sends one beacon', { skip }, async () => {
  const sent = await beacons(snippet() + snippet());
  assert.equal(sent.length, 1);
});

test('no key, no beacon', { skip }, async () => {
  const sent = await beacons('<script async src="/rum.js"></script>');
  assert.equal(sent.length, 0);
});

test('the site settings from the server win over the URL', { skip }, async () => {
  // An old snippet with &conv=1 on a site that turned conversions off: no visit id.
  let sent = await beacons(snippet('&conv=1'), { settings: { sample: 1, conv: 0, console: 0, spa: 0 } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.sid, undefined);

  // A plain snippet on a site with conversions on: a visit id.
  sent = await beacons(snippet(), { settings: { sample: 1, conv: 1, console: 0, spa: 0 } });
  assert.equal(sent.length, 1);
  assert.match(sent[0].body.sid, /^[A-Za-z0-9-]{8,64}$/);

  // Sampling at 0 sends nothing.
  sent = await beacons(snippet(), { settings: { sample: 0, conv: 0, console: 0, spa: 0 } });
  assert.equal(sent.length, 0);
});

test('a data- attribute still wins over the site settings', { skip }, async () => {
  const sent = await beacons(snippet('', ' data-sample="1"'), { settings: { sample: 0, conv: 0, console: 0, spa: 0 } });
  assert.equal(sent.length, 1);
});

test('without server settings the URL options still work', { skip }, async () => {
  const sent = await beacons(snippet('&sample=0'));
  assert.equal(sent.length, 0);
});

test('console messages are sent only when the site asks for them', { skip }, async () => {
  const run = () => console.error('Basket failed to load');
  let sent = await beacons(snippet(), { settings: { sample: 1, conv: 0, console: 1, spa: 0 }, before: run });
  assert.ok(sent[0].body.errs.some((e) => /Basket failed/.test(e.msg || e.message || JSON.stringify(e))));
  sent = await beacons(snippet(), { settings: { sample: 1, conv: 0, console: 0, spa: 0 }, before: run });
  assert.ok(!sent[0].body.errs.some((e) => /Basket failed/.test(JSON.stringify(e))));
});

test('a conversion meta tag is sent with its value and currency', { skip }, async () => {
  const sent = await beacons(
    '<meta name="perfwatch-conversion" content="order" data-value="49.99" data-currency="GBP">' + snippet(),
    { settings: { sample: 1, conv: 1, console: 0, spa: 0 } },
  );
  assert.equal(sent[0].body.cv, 'order');
  assert.equal(sent[0].body.cvv, 49.99);
  assert.equal(sent[0].body.cvc, 'GBP');
});

test('custom timings from performance.measure and PerfWatch.timing', { skip }, async () => {
  const sent = await beacons(snippet(), {
    before: () => {
      performance.mark('a');
      performance.measure('pw:search', { start: 0, duration: 143 });
      PerfWatch.timing('Checkout Step', 250);
    },
  });
  assert.equal(sent[0].body.ct.search, 143);
  assert.equal(sent[0].body.ct['checkout_step'], 250);
});

// rum.js is on every page of every site it measures: keep it small.
test('the bundle stays under 12 KB gzipped', () => {
  const size = gzipSync(bundle).length;
  assert.ok(size < 12 * 1024, `rum.js is ${size} bytes gzipped`);
});

const isHeat = (b) => b.url.endsWith('/api/heat');

test('without heatmaps nothing asks for heat.js or sends heat data', { skip }, async () => {
  const sent = await beacons(snippet());
  assert.equal(sent.length, 1);
  assert.equal(sent.filter(isHeat).length, 0);
  assert.ok(!requests.includes('/heat.js'));
});

test('with heatmaps on, heat.js loads after the page and sends one view of its own', { skip }, async () => {
  const sent = await beacons('<meta name="page-type" content="product">' + snippet('&release=v1.2'), {
    heat: 1,
    before: () => {
      const nav = performance.getEntriesByType('navigation')[0];
      const script = performance.getEntriesByName(new URL('/heat.js', location.href).href)[0];
      if (script.startTime < nav.loadEventStart) throw new Error('heat.js was fetched before the load event');
    },
  });
  const heat = sent.filter(isHeat);
  assert.equal(heat.length, 1);
  assert.equal(sent.length, 2); // and the page view, as ever
  const { body } = heat[0];
  assert.equal(body.key, KEY);
  assert.equal(body.url, `${origin}/page`);
  assert.equal(body.pt, 'product');
  assert.equal(body.release, 'v1.2');
  assert.equal(body.device, 'desktop');
  assert.ok(body.vw > 0 && body.vh > 0 && body.ph > 0);
  assert.ok(Math.abs(body.started - Date.now()) < 60_000);
  // Nothing ties the heatmap view to the page view.
  assert.notEqual(body.pv, sent.find((b) => !isHeat(b)).body.pv);
});

test('heat data leaves out query strings and follows a custom endpoint', { skip }, async () => {
  const sent = await beacons(snippet('', ' data-endpoint="https://proxy.example/pw/api/beacon"'), {
    heat: 1,
    before: () => history.replaceState(null, '', '/page?email=jo@example.com#token'),
  });
  const heat = sent.filter(isHeat);
  assert.equal(heat[0].url, 'https://proxy.example/pw/api/heat');
  assert.ok(!JSON.stringify(heat[0].body).includes('jo@example.com'));
});

test('the snippet twice loads heat.js once, and an unsampled view not at all', { skip }, async () => {
  const sent = await beacons(snippet() + snippet(), { heat: 1 });
  assert.equal(sent.filter(isHeat).length, 1);
  assert.equal(requests.filter((p) => p === '/heat.js').length, 1);

  assert.equal((await beacons(snippet(), { heat: 0 })).filter(isHeat).length, 0);
  assert.ok(!requests.includes('/heat.js'));
});

test('heat.js stays under 3 KB gzipped', () => {
  const size = gzipSync(heatBundle).length;
  assert.ok(size <= 3 * 1024, `heat.js is ${size} bytes gzipped`);
});
