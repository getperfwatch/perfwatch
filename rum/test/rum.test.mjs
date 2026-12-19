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
let pageBody = '<h1>Test page</h1><p>Some text.</p>';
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
  // A link the browser follows, but which leaves it on the page.
  if (url.pathname === '/stay') return setTimeout(() => res.writeHead(204).end(), 2000);
  if (url.pathname === '/data') return setTimeout(() => res.end('{}'), Number(url.searchParams.get('wait')) || 0);
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>t</title>${pageHead}</head><body>${pageBody}</body></html>`);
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
async function beacons(head, { settings = null, before: run = null, heat = null, waitForHeat = !!heat } = {}) {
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
  if (waitForHeat) await page.waitForFunction(() => window.__perfwatchHeat && window.__perfwatchHeat.on, { timeout: 5000 });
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
test('a visitor can opt out, on a measured page or not, and back in', { skip }, async () => {
  const BOX = '<label><input type="checkbox" data-perfwatch-opt-out> Don\'t measure my visits</label>';
  const context = await browser.createBrowserContext();
  const visit = async (act, { settings = { conv: '1' }, heat = 1 } = {}) => {
    [pageHead, pageBody, siteSettings, heatSample, requests] = [snippet(), BOX, settings, heat, []];
    const page = await context.newPage();
    await page.evaluateOnNewDocument(() => {
      window.__beacons = [];
      navigator.sendBeacon = (url) => window.__beacons.push(url);
    });
    await page.goto(`${origin}/page`, { waitUntil: 'networkidle0' });
    if (act) await act(page);
    const out = await page.evaluate(() => {
      const state = { ticked: document.querySelector('input').checked, off: PerfWatch.optedOut(), session: sessionStorage.getItem('perfwatch_sid') };
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      return { ...state, sent: window.__beacons };
    });
    await page.close();
    return { ...out, heat: requests.includes('/heat.js') };
  };
  try {
    const first = await visit();
    assert.equal(first.ticked, false);
    assert.ok(first.session);
    assert.ok(first.sent.some((u) => u.endsWith('/api/beacon')) && first.sent.some((u) => u.endsWith('/api/heat')));

    const opting = await visit((page) => page.click('input'));
    assert.deepEqual(opting, { ticked: true, off: true, session: null, sent: [], heat: true }, 'not even the view they opted out on');
    assert.deepEqual(await visit(), { ticked: true, off: true, session: null, sent: [], heat: false }, 'remembered, and heat.js is not fetched');

    // Opting back in counts from the next page.
    assert.deepEqual((await visit((page) => page.click('input'))).sent, []);
    assert.ok((await visit()).sent.length);
    // Works on a page view left out of the sample, and from a site's own button.
    const unsampled = await visit((page) => page.evaluate(() => PerfWatch.optOut()), { settings: { sample: '0' }, heat: 0 });
    assert.deepEqual([unsampled.ticked, unsampled.off, unsampled.sent], [true, true, []]);
  } finally {
    await context.close();
    pageBody = '<h1>Test page</h1><p>Some text.</p>';
  }
});

test('a browser asking not to be tracked gets no heatmap, only page speed', { skip }, async () => {
  const gpc = "<script>Object.defineProperty(navigator, 'globalPrivacyControl', { value: true })</script>";
  const sent = await beacons(gpc + snippet(), { heat: 1, waitForHeat: false });
  assert.ok(!requests.includes('/heat.js'));
  assert.deepEqual(sent.map((b) => b.url.split('/').pop()), ['beacon']);
});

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

const HEAT_PAGE = `
  <style>
    body { margin: 0; font: 16px sans-serif } button, a, .card, .blank, p { display: block; width: 200px; height: 40px; margin: 10px; padding: 0; border: 0 }
    .card { cursor: pointer; background: #eee } #tall { height: 3000px }
  </style>
  <button id="dead">Nothing</button>
  <button id="works">Works</button>
  <button id="fetches">Fetches</button>
  <button id="analytics">Tracked</button>
  <button id="plus">+</button><output id="qty">1</output>
  <a id="away" href="/other">Elsewhere</a>
  <a id="hash" href="#">Stuck</a>
  <ul class="grid"><li class="card">One</li><li class="card">Two</li><li class="card is-active">Three</li><li class="card">Four</li></ul>
  <div class="blank" id="blank"></div>
  <input id="field" name="email">
  <p id="text">Plain words here</p>
  <div id="tall"></div>
  <script>
    const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);
    on('works', (e) => { e.target.textContent = 'Done'; });
    on('fetches', () => { fetch('/data?wait=1500').then((r) => r.text()); });
    on('analytics', () => { fetch('https://stats.invalid/collect').catch(() => {}); });
    on('plus', () => { document.getElementById('qty').textContent++; });
    on('away', (e) => { e.preventDefault(); });
  </script>`;

/** Open the click test page with heat.js running, do something on it, and return every heat send in order. */
async function heatSends(run, { body = HEAT_PAGE, hide = true } = {}) {
  pageHead = snippet();
  const normal = pageBody;
  pageBody = body;
  siteSettings = null;
  heatSample = 1;
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.setViewport({ width: 1000, height: 800 });
    await page.evaluateOnNewDocument(() => {
      window.__beacons = [];
      navigator.sendBeacon = (url, data) => {
        data.text().then((t) => window.__beacons.push({ url, size: t.length, body: JSON.parse(t) }));
        return true;
      };
    });
    await page.goto(`${origin}/page`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__perfwatchHeat && window.__perfwatchHeat.on, { timeout: 5000 });
    await run(page);
    if (hide) {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await pause(150);
    const sends = (await page.evaluate(() => window.__beacons)).filter(isHeat);
    assert.deepEqual(errors, []);
    return sends;
  } finally {
    pageBody = normal;
    await page.close();
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const clicksOf = (sends) => sends.flatMap((s) => s.body.clicks);
const SETTLED = 5300; // every click has been judged by then

test('a click says which element, where in it and when', { skip }, async () => {
  const sends = await heatSends(async (page) => {
    const box = await (await page.$('.card:nth-of-type(3)')).boundingBox();
    await page.mouse.click(box.x + 50, box.y + 30);
    await pause(1100);
    await page.click('.card:nth-of-type(4)');
  });
  const [third, fourth] = clicksOf(sends);
  assert.equal(third.s, 'body>ul.grid>li.card:nth-of-type(3)');
  assert.equal(fourth.s, 'body>ul.grid>li.card:nth-of-type(4)');
  assert.ok(Math.abs(third.x - 0.25) < 0.01 && Math.abs(third.y - 0.75) < 0.03, JSON.stringify(third));
  assert.deepEqual([third.n, fourth.n], [0, 1]);
  assert.ok(fourth.t - third.t > 1000 && third.t > 0);
});

test('dead clicks: only those the page never answers', { skip }, async () => {
  const ids = ['dead', 'hash', 'analytics', 'works', 'fetches', 'plus', 'blank', 'field', 'text'];
  const sends = await heatSends(async (page) => {
    for (const id of ids) {
      await page.click('#' + id);
      await pause(1100);
    }
    await page.click('#text', { count: 2 }); // selects a word
    await pause(SETTLED);
  });
  const dead = {};
  for (const c of clicksOf(sends)) (dead[c.s] ??= []).push(c.d);
  assert.deepEqual(dead['#dead'], [1]);
  assert.deepEqual(dead['#hash'], [1]);
  assert.deepEqual(dead['#analytics'], [1]); // a request elsewhere isn't the page answering
  for (const id of ['works', 'fetches', 'plus', 'blank', 'field']) assert.deepEqual(dead['#' + id], [0], id);
  assert.equal(dead['#text'].at(-1), 0);
  assert.ok(clicksOf(sends).every((c) => c.r === 0));
});

test('a link inside the page is an answer, and so is one the browser follows slowly', { skip }, async () => {
  const sends = await heatSends(async (page) => {
    await page.click('#jump');
    await pause(1100);
    await page.click('#slow');
    await pause(SETTLED);
  }, {
    body: '<a id="jump" href="#there">Jump</a><br><a id="slow" href="/stay">Slow</a><p id="there">There</p>',
  });
  assert.deepEqual(clicksOf(sends).map((c) => [c.s, c.d]), [['#jump', 0], ['#slow', 0]]);
});

test('rage clicks: three quick ones without an answer, not a quantity button', { skip }, async () => {
  const sends = await heatSends(async (page) => {
    for (const id of ['dead', 'plus']) {
      for (let i = 0; i < 4; i++) {
        await page.click('#' + id);
        await pause(120);
      }
      await pause(1100);
    }
    for (let i = 0; i < 2; i++) await page.click('#hash'); // two aren't enough
    await pause(SETTLED);
  });
  const rage = (s) => clicksOf(sends).filter((c) => c.s === s).map((c) => c.r);
  assert.deepEqual(rage('#dead'), [1, 1, 1, 1]);
  assert.deepEqual(rage('#plus'), [0, 0, 0, 0]);
  assert.deepEqual(rage('#hash'), [0, 0]);
});

test('leaving the page straight after a click is not a dead click', { skip }, async () => {
  const sends = await heatSends((page) => page.click('#dead'));
  assert.equal(clicksOf(sends).length, 1);
  assert.equal(clicksOf(sends)[0].d, 0);
});

test('scroll depth is the deepest point, and later sends never go back', { skip }, async () => {
  const sends = await heatSends(async (page) => {
    const hide = (v) => page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, v);
    await hide('hidden');
    await hide('visible');
    await page.evaluate(() => scrollTo(0, 1000));
    await pause(200);
    await page.evaluate(() => scrollTo(0, 100));
    await pause(200);
  });
  assert.deepEqual(sends.map((s) => s.body.sd), [800, 1800]);
  assert.equal(new Set(sends.map((s) => s.body.pv)).size, 1);
});

test('many clicks are sent early, in small parts, each once, up to 100', { skip }, async () => {
  let early;
  const sends = await heatSends(async (page) => {
    for (let i = 0; i < 110; i++) await page.click('#plus');
    await pause(SETTLED);
    early = await page.evaluate(() => window.__beacons.filter((b) => b.url.endsWith('/api/heat')).length);
  });
  assert.ok(early >= 1, 'nothing was sent before the page was hidden');
  assert.deepEqual(clicksOf(sends).map((c) => c.n), [...Array(100).keys()]);
  assert.ok(sends.every((s) => s.size <= 8192), `sizes ${sends.map((s) => s.size)}`);
});

test('a changed path in a single-page app is a new view with its own clicks and depth', { skip }, async () => {
  const sends = await heatSends(async (page) => {
    await page.evaluate(() => scrollTo(0, 1000));
    await pause(200);
    await page.evaluate(() => scrollTo(0, 0));
    await page.click('#works');
    await page.evaluate(() => {
      history.pushState(null, '', '/basket');
      document.getElementById('qty').textContent = 'new';
    });
    await pause(100);
    await page.click('#plus');
  });
  assert.equal(sends.length, 2);
  const [first, second] = sends.map((s) => s.body);
  assert.notEqual(first.pv, second.pv);
  assert.deepEqual([first.url, second.url], [`${origin}/page`, `${origin}/basket`]);
  assert.deepEqual([first.sd, second.sd], [1800, 800]);
  assert.deepEqual([first.clicks[0].s, second.clicks[0].s], ['#works', '#plus']);
  assert.equal(second.clicks[0].n, 0);
  assert.ok(second.started > first.started);
});

test('nothing typed, read or stored gets into a send', { skip }, async () => {
  const sends = await heatSends(async (page) => {
    await page.click('#field');
    await page.keyboard.type('jo@example.com');
    await page.click('#text');
    await page.click('#works');
    const kept = await page.evaluate(() => [document.cookie, localStorage.length, sessionStorage.length]);
    assert.deepEqual(kept, ['', 0, 0]);
  });
  const all = JSON.stringify(sends);
  for (const s of ['jo@', 'example.com', 'Plain words', 'Works', 'Done']) assert.ok(!all.includes(s), s);
  assert.equal(clicksOf(sends).length, 3);
  for (const c of clicksOf(sends)) assert.deepEqual(Object.keys(c).sort(), ['d', 'n', 'r', 's', 't', 'x', 'y']);
});

test('heat.js tells tablets from phones and computers', { skip }, async () => {
  const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  for (const [ua, touch, device] of [
    [IPAD, 5, 'tablet'],
    [IPAD, 0, 'desktop'],
    ['Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1', 5, 'tablet'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 5, 'tablet'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 5, 'mobile'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 5, 'mobile'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 10, 'desktop'],
  ]) {
    const set = `<script>for (const [k, v] of [['userAgent', ${JSON.stringify(ua)}], ['maxTouchPoints', ${touch}]]) Object.defineProperty(navigator, k, { value: v })</script>`;
    const sent = (await beacons(set + snippet(), { heat: 1 })).filter(isHeat);
    assert.equal(sent[0].body.device, device, ua);
  }
});

test('heat.js stays under 3 KB gzipped', () => {
  const size = gzipSync(heatBundle).length;
  assert.ok(size <= 3 * 1024, `heat.js is ${size} bytes gzipped`);
});
