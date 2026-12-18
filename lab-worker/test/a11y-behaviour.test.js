import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { createGuard } from '../ipguard.js';
import { CUSTOM_RULES, guarded, installHelpers, keyboardWalk, listeners, place } from '../a11y-checks.js';
import { criteriaOf, ruleOutcomes, scanPage } from '../a11y.js';
import { withPage } from '../tasks.js';

const empty = () => ({ violations: [], incomplete: [], passes: [], inapplicable: [], looked: [] });

test('every rule says how much it can say', () => {
  for (const [id, r] of Object.entries(CUSTOM_RULES)) assert.ok(['judge', 'hint', 'presence'].includes(r.kind), id);
  assert.deepEqual(criteriaOf(CUSTOM_RULES['pw-media'].tags), ['1.2.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.2.6', '1.2.7', '1.2.8', '1.2.9', '1.4.2', '1.4.7']);
  assert.deepEqual(criteriaOf(CUSTOM_RULES['pw-auth'].tags), ['3.3.8', '3.3.9']);
  assert.deepEqual(criteriaOf(CUSTOM_RULES['pw-focus-obscured-enhanced'].tags), ['2.4.12']);
  assert.deepEqual(criteriaOf(CUSTOM_RULES['pw-target-size-enhanced'].tags), ['2.5.5']);
});

test('a hint that finds nothing records no outcome, never a pass', () => {
  const r = empty();
  place(r, 'pw-status-messages', {});
  place(r, 'pw-media', {});
  place(r, 'pw-hover-content', { pass: false });
  place(r, 'pw-auth', { tested: false });
  place(r, 'pw-orientation', {});
  assert.deepEqual(r.passes.map((x) => x.id), ['pw-orientation']);
  const out = Object.fromEntries(ruleOutcomes(r).map((x) => [x.id, x.outcome]));
  assert.deepEqual(out, { 'pw-status-messages': 'looked', 'pw-media': 'na', 'pw-hover-content': 'looked', 'pw-auth': 'na', 'pw-orientation': 'pass' });
  // Something found beats "looked".
  place(r, 'pw-status-messages', { review: [{ target: ['.toast'], html: '<div>' }] });
  assert.equal(ruleOutcomes(r).find((x) => x.id === 'pw-status-messages').outcome, 'review');
  // A presence rule that finds the thing needs a check.
  const m = empty();
  place(m, 'pw-media', { review: [{ target: ['video'], html: '<video>' }] });
  assert.equal(ruleOutcomes(m)[0].outcome, 'review');
});

// Real Chrome against the shop fixtures. Runs where Chrome is (the worker image).
const chrome = process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH);
const skip = !chrome && 'no Chrome here (run in the lab-worker image)';

function serve() {
  const seen = [];
  const pages = { '/shop': 'a11y-shop.html', '/shop-ok': 'a11y-shop-ok.html' };
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const file = pages[req.url];
    if (req.url === '/safety') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><html lang="en"><title>Safety</title><form id="buy" method="post" action="/order"><input name="x" value="1"><button>Buy</button></form>
        <select id="go" onchange="location.href='/next?' + this.value"><option value="a">A</option><option value="b">B</option></select>
        <a id="away" href="/away" target="_blank">Away</a>`);
      return;
    }
    if (!file) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(readFileSync(new URL(`./fixtures/${file}`, import.meta.url)));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, base: `http://127.0.0.1:${server.address().port}` })));
}

const targets = (results, list, id) => (results[list].find((r) => r.id === id)?.nodes ?? []).map((n) => [].concat(...n.target).join(' '));
const has = (ts, re) => ts.some((t) => re.test(t));

test('guarded() blocks a form POST, a fetch POST, a navigation and a new window', { skip }, async () => {
  const { server, seen, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.goto(`${base}/safety`, { waitUntil: 'load' });
      const r = await guarded(page, async () => {
        await page.evaluate(() => document.getElementById('buy').submit());
        await new Promise((ok) => setTimeout(ok, 500));
        await page.select('#go', 'b');
        await new Promise((ok) => setTimeout(ok, 500));
        await page.evaluate(() => fetch('/api/order', { method: 'POST', body: 'x' }).catch(() => {}));
        await page.click('#away');
        await new Promise((ok) => setTimeout(ok, 700));
      });
      assert.equal(page.url(), `${base}/safety`, 'the page stayed put');
      assert.ok(r.posted && r.navigated);
      assert.ok(r.watch.tried.some((t) => t.method === 'POST' && t.url.endsWith('/order')));
      assert.ok(r.watch.tried.some((t) => t.type === 'Document' && t.url.includes('/next?b')));
      // Afterwards the page works as normal again.
      await page.goto(`${base}/shop-ok`, { waitUntil: 'load' });
    });
    assert.deepEqual(seen.filter((s) => !s.startsWith('GET /safety') && !s.startsWith('GET /shop-ok') && !s.startsWith('GET /favicon')), [], 'nothing reached the server');
  } finally {
    server.close();
  }
});

test('element paths name one element, even for two identical deep widgets', { skip }, async () => {
  await withPage(async (page) => {
    const deep = '<div class="w"><div class="a"><div class="b"><div class="c"><div class="d"><div class="e"><button class="go">Go</button></div></div></div></div></div></div>';
    await page.setContent(`<main><section>${deep}</section><section>${deep}</section></main><nav><a class="x">One</a></nav>`);
    await page.evaluate(installHelpers);
    const out = await page.evaluate(() => [...document.querySelectorAll('button.go, a.x')].map((el) => {
      const p = window.__pw.cssPath(el);
      return { p, n: document.querySelectorAll(p).length, same: document.querySelector(p) === el };
    }));
    for (const o of out) assert.ok(o.n === 1 && o.same, `${o.p} matches ${o.n}`);
    assert.notEqual(out[0].p, out[1].p);
    assert.ok(out[2].p.split(' > ').length <= 5, 'a path that is already unique stays short (and so does its fingerprint)');
  });
});

test('a body with overflow-x: hidden clips nothing: a link scrolled under a fixed bar is still found', { skip }, async () => {
  await withPage(async (page) => {
    await page.setViewport({ width: 1000, height: 600 });
    await page.setContent(`<html lang="en"><style>html, body { height: 100%; margin: 0 } body { overflow-x: hidden }
      .bar { position: fixed; left: 0; right: 0; bottom: 0; height: 60px; background: #036 }</style>
      <a href="#top" id="high">Top</a><div style="height: 2000px"></div><a href="#low" id="low" style="display: inline-block; height: 24px">Low</a><div class="bar"></div></html>`);
    await page.evaluate(installHelpers);
    const results = empty();
    await keyboardWalk(page, results);
    assert.ok(has(targets(results, 'violations', 'pw-focus-obscured'), /#low/), `hidden: ${JSON.stringify(targets(results, 'violations', 'pw-focus-obscured'))}`);
  });
});

test('focus appearance: a thin or faint ring fails, a 2 px 3:1 ring and the browser’s own pass, a shadow goes to a person', { skip }, async () => {
  await withPage(async (page) => {
    await page.setViewport({ width: 1000, height: 600 });
    await page.setContent(`<html lang="en"><style>body { background: #fff } a { display: inline-block; margin: 10px; color: #036 }
      #thin:focus { outline: 1px solid #000 } #faint:focus { outline: 3px solid #ccc } #good:focus { outline: 2px solid #036 }
      #glow:focus { outline: none; box-shadow: 0 0 0 4px #036 }</style>
      <a href="#a" id="thin">Thin</a><a href="#b" id="faint">Faint</a><a href="#c" id="good">Good</a><a href="#d" id="own">Own</a><a href="#e" id="glow">Glow</a></html>`);
    await page.evaluate(installHelpers);
    const results = empty();
    await keyboardWalk(page, results);
    assert.deepEqual(targets(results, 'violations', 'pw-focus-appearance').sort(), ['#faint', '#thin']);
    assert.deepEqual(targets(results, 'incomplete', 'pw-focus-appearance'), ['#glow']);
    await page.setContent('<html lang="en"><a href="#a" id="good" style="outline-offset: 2px">Good</a><a href="#b">Own</a><style>#good:focus { outline: 3px solid #000 }</style></html>');
    const ok = empty();
    await keyboardWalk(page, ok);
    assert.equal(ruleOutcomes(ok).find((r) => r.id === 'pw-focus-appearance').outcome, 'pass');
  });
});

test('listeners() finds hover and scroll handlers over DevTools', { skip }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.goto(`${base}/shop`, { waitUntil: 'load' });
      const els = await listeners(page, '#jsTip, #timedTip, .tip');
      assert.deepEqual(els.map((e) => e.path), ['#jsTip', '#timedTip']);
      assert.ok(els.every((e) => e.types.includes('mouseenter')));
      assert.ok((await listeners(page))[0].types.includes('scroll'));
    });
  } finally {
    server.close();
  }
});

test('the shop fixture trips every behaviour check and the fixed one trips none', { skip, timeout: 240000 }, async () => {
  const { server, seen, base } = await serve();
  const guard = () => createGuard({ allow: ['127.0.0.1'] });
  const ours = ['pw-status-messages', 'pw-hover-content', 'pw-on-focus', 'pw-on-input', 'pw-orientation', 'pw-target-size-enhanced',
    'pw-focus-obscured-enhanced', 'pw-reduced-motion', 'pw-auth', 'pw-media', 'css-orientation-lock',
    'pw-form-errors', 'pw-error-suggestion', 'pw-gestures', 'pw-pointer-down', 'pw-motion', 'pw-key-shortcuts', 'pw-focus-order', 'pw-non-text-contrast',
    'pw-sensory', 'pw-headings', 'pw-section-headings', 'pw-abbreviations', 'pw-reading', 'pw-images-of-text', 'pw-visual-presentation', 'pw-flashes'];
  const log = (...a) => console.log(...a);
  try {
    for (const device of ['desktop', 'mobile']) {
      const t0 = Date.now();
      const { results: r } = await scanPage(`${base}/shop`, device, { guard: guard(), log });
      const ms = Date.now() - t0;
      console.log(`shop ${device}: ${ms} ms`, JSON.stringify(r.signals?.steps));
      const fail = (id) => targets(r, 'violations', id);
      const check = (id) => targets(r, 'incomplete', id);
      const status = check('pw-status-messages');
      assert.ok(has(status, /\.message/), `${device} message: ${status}`);
      assert.ok(has(status, /\.count/), `${device} basket count: ${status}`);
      assert.ok(has(status, /toolbar-amount/), `${device} results count: ${status}`);
      assert.ok(r.incomplete.find((x) => x.id === 'pw-status-messages').nodes.some((n) => /same moment/.test(n.failureSummary)), `${device}: live region added with its text`);
      const media = check('pw-media');
      assert.ok(has(media, /video/) && has(media, /iframe/), `${device} media: ${media}`);
      assert.ok(has(fail('pw-target-size-enhanced'), /\.icon/), `${device} target size`);
      const swipe = check('pw-gestures');
      assert.ok(has(swipe, /#looks/) && has(swipe, /#gallery/) && has(swipe, /#price/) && has(swipe, /#wishlist/), `${device} gestures: ${swipe}`);
      if (device === 'desktop') {
        assert.ok(has(status, /toast/), `desktop toast: ${status}`);
        const hover = fail('pw-hover-content');
        assert.ok(has(hover, /\.tip/) && has(hover, /#jsTip/) && has(hover, /#timedTip/), `Escape: ${hover}`);
        const hoverHints = r.incomplete.find((x) => x.id === 'pw-hover-content')?.nodes ?? [];
        assert.ok(hoverHints.some((n) => /#jsTip/.test(n.target[0]) && /moves onto it/.test(n.failureSummary)), 'hoverable');
        assert.ok(hoverHints.some((n) => /#timedTip/.test(n.target[0]) && /by itself/.test(n.failureSummary)), 'persistent');
        assert.ok(has(fail('pw-on-focus'), /#jump/), `on focus: ${fail('pw-on-focus')}`);
        const input = fail('pw-on-input');
        assert.ok(has(input, /#sort/) && has(input, /#currency/), `on input: ${input}`);
        assert.ok(has(check('pw-on-input'), /#red/), 'the filter that fetches is a hint');
        assert.ok(has(fail('pw-focus-obscured-enhanced'), /\.under/), `partly obscured: ${fail('pw-focus-obscured-enhanced')}`);
        assert.deepEqual(fail('pw-focus-obscured'), [], 'only partly covered');
        const under = r.violations.find((x) => x.id === 'pw-focus-obscured-enhanced').nodes.find((n) => /\.under/.test(n.target[0]));
        assert.match(under.failureSummary ?? under.why ?? '', /\(div\.top\)/, 'names what covers it');
        assert.ok(has(fail('pw-reduced-motion'), /#hero/), 'parallax with reduced motion on');
        const authFail = r.violations.find((x) => x.id === 'pw-auth')?.nodes ?? [];
        assert.ok(authFail.some((n) => /#password/.test(n.target[0]) && /Pasting/.test(n.failureSummary) && /new-password/.test(n.failureSummary)), 'paste blocked and new-password');
        assert.ok(has(check('pw-auth'), /recaptcha/), 'CAPTCHA');
        assert.ok(has(fail('pw-form-errors'), /error/), `form errors: ${fail('pw-form-errors')}`);
        assert.ok(has(check('pw-error-suggestion'), /error/), 'a general error');
        assert.ok(has(status, /error/), `the error appeared outside a live region: ${status}`);
        assert.ok(has(check('pw-pointer-down'), /#buyNow/), `pointer down: ${check('pw-pointer-down')}`);
        assert.equal(check('pw-motion').length, 1, 'shake to undo');
        // For "not on the pages scanned": the shop has fields, a form, things to drag, motion and a page-wide shortcut.
        const present = r.signals.present ?? {};
        assert.ok(present.fields > 0 && present.formFields > 0 && present.drag !== 0 && present.motion === 1 && present.keys > 0, `present: ${JSON.stringify(present)}`);
        const keys = r.incomplete.find((x) => x.id === 'pw-key-shortcuts')?.nodes ?? [];
        assert.ok(keys.some((n) => /#q/.test(n.target[0]) && /"\/"/.test(n.failureSummary)), `"/" to search: ${JSON.stringify(keys.map((n) => n.failureSummary))}`);
        const order = check('pw-focus-order');
        assert.ok(has(order, /footer|help/i) && has(order, /\.ghost/), `focus order: ${order}`);
        assert.ok(has(fail('pw-non-text-contrast'), /#promo/), `field edge: ${fail('pw-non-text-contrast')}`);
        const faint = check('pw-non-text-contrast');
        assert.ok(has(faint, /\.close/) && has(faint, /pale-focus/), `icon and focus outline: ${faint}`);
        // Batch 3: the text checks and the summary for the checks across pages.
        assert.ok(has(check('pw-sensory'), /\.sensory/), `sensory: ${check('pw-sensory')}`);
        const heads = r.incomplete.find((x) => x.id === 'pw-headings')?.nodes ?? [];
        assert.ok(heads.some((n) => /doesn’t say what the section/.test(n.failureSummary)), 'a generic heading');
        assert.ok(heads.some((n) => /#last/.test(n.target[0]) && /same label/.test(n.failureSummary)), `two fields called Name: ${JSON.stringify(heads.map((n) => n.target))}`);
        assert.ok(has(check('pw-section-headings'), /terms/), `400 words with no heading: ${check('pw-section-headings')}`);
        const abbr = r.incomplete.find((x) => x.id === 'pw-abbreviations')?.nodes ?? [];
        assert.deepEqual(abbr.map((n) => /“(\w+)”/.exec(n.failureSummary)[1]), ['VAT'], 'VAT, and nothing else');
        assert.equal(check('pw-reading').length, 1, 'a hard read');
        assert.ok(r.signals.reading.grade > 9, `grade ${r.signals.reading.grade}`);
        assert.ok(has(check('pw-images-of-text'), /\.banner/), 'a banner that is a picture of text');
        assert.ok(has(fail('pw-visual-presentation'), /terms/), `justified: ${fail('pw-visual-presentation')}`);
        const pageSig = r.signals.page;
        assert.equal(pageSig.lang, 'en');
        assert.deepEqual(pageSig.nav.map((x) => x[0]), ['/', '/cart']);
        assert.deepEqual(pageSig.help.map((h) => [h.k, h.r]), [['/help', 'footer']]);
        assert.equal(pageSig.search, true);
        assert.equal(pageSig.breadcrumb || pageSig.current, false, 'nothing says where you are');
      } else {
        assert.ok(has(fail('pw-orientation'), /\.page|rotate-msg/), `orientation: ${fail('pw-orientation')}`);
        assert.ok(r.violations.some((x) => x.id === 'css-orientation-lock'), 'axe\u2019s experimental css-orientation-lock is switched on');
      }

      const { results: ok } = await scanPage(`${base}/shop-ok`, device, { guard: guard(), log });
      const found = [...ok.violations, ...ok.incomplete].filter((x) => ours.includes(x.id)).map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      assert.deepEqual(found, [], `${device} fixed shop`);
      const out = Object.fromEntries(ruleOutcomes(ok).map((x) => [x.id, x.outcome]));
      assert.equal(out['pw-status-messages'], 'looked', 'a hint with nothing found is not a pass');
      assert.equal(out['pw-media'], 'na', 'no media: not applicable');
      assert.equal(out['pw-target-size-enhanced'], 'pass');
      if (device === 'desktop') {
        for (const id of ['pw-hover-content', 'pw-on-focus', 'pw-on-input', 'pw-focus-obscured-enhanced', 'pw-reduced-motion', 'pw-auth', 'pw-form-errors', 'pw-non-text-contrast']) assert.equal(out[id], 'pass', id);
        for (const id of ['pw-error-suggestion', 'pw-pointer-down', 'pw-motion', 'pw-key-shortcuts', 'pw-focus-order', 'pw-gestures',
          'pw-sensory', 'pw-headings', 'pw-section-headings', 'pw-abbreviations', 'pw-reading', 'pw-images-of-text', 'pw-visual-presentation']) assert.equal(out[id], 'looked', id);
        assert.ok(ok.signals.reading.grade < 6, `an easy read: ${ok.signals.reading.grade}`);
        assert.equal(ok.signals.page.current, true, 'the current page is marked');
        assert.equal(out['pw-flashes'], undefined, 'flashes are off unless the site asks');
      } else {
        assert.equal(out['pw-orientation'], 'pass');
      }
    }
    // Nothing the scan did reached the server: no POST, no page loads, no background requests.
    const extra = seen.filter((s) => !/^GET \/shop(-ok)?$/.test(s) && s !== 'GET /favicon.ico');
    assert.deepEqual(extra, [], 'only the pages themselves were fetched');
  } finally {
    server.close();
  }
});

test('with interaction off, controls are left alone and pw-on-input has no outcome', { skip, timeout: 120000 }, async () => {
  const { server, base } = await serve();
  try {
    const { results } = await scanPage(`${base}/shop`, 'desktop', { guard: createGuard({ allow: ['127.0.0.1'] }), interact: false });
    assert.equal(ruleOutcomes(results).find((x) => x.id === 'pw-on-input'), undefined);
    assert.equal(ruleOutcomes(results).find((x) => x.id === 'pw-form-errors'), undefined, 'no forms submitted');
    assert.equal(results.signals.interact, false);
  } finally {
    server.close();
  }
});
