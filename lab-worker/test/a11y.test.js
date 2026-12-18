import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { createGuard } from '../ipguard.js';
import { withPage } from '../tasks.js';
import {
  BEST_PRACTICE, criteriaOf, criterionOf, fingerprint, generatedClass, handleA11y, isNoise, mergeRuns, quietGuard, RETRY_NOTE, runExtras, normaliseSelector, ruleOutcomes, scanPage, scrub, selectorOf, settle, tierOf, toA11yRows,
} from '../a11y.js';

test('tierOf reads a job\'s tier, and heavy from jobs queued before tiers', async () => {
  assert.equal(tierOf({ tier: 'light' }), 'light');
  assert.equal(tierOf({ tier: 'light', heavy: true }), 'light');
  assert.equal(tierOf({ heavy: false }), 'standard');
  assert.equal(tierOf({ heavy: true }), 'full');
  assert.equal(tierOf({}), 'full');
  assert.equal(tierOf({ tier: 'bogus', heavy: false }), 'standard');
  let asked;
  await handleA11y({ url: 'https://x.example/', device: 'mobile', tier: 'light' }, async (url, device, opts) => { asked = opts.tier; throw new Error('stop'); }, { retryDelay: 0 });
  assert.equal(asked, 'light');
});

test('criterionOf reads WCAG success criteria from axe tags', () => {
  assert.equal(criterionOf('wcag143'), '1.4.3');
  assert.equal(criterionOf('wcag1410'), '1.4.10');
  assert.equal(criterionOf('wcag2411'), '2.4.11');
  assert.equal(criterionOf('wcag2aa'), null);
  assert.equal(criterionOf('wcag21aa'), null);
  assert.equal(criterionOf('cat.color'), null);
  assert.deepEqual(criteriaOf(['wcag2a', 'wcag412', 'wcag244', 'wcag412', 'ACT']), ['2.4.4', '4.1.2']);
});

test('normaliseSelector drops what changes from page to page', () => {
  assert.equal(normaliseSelector('ul > li:nth-child(3) > a'), 'ul > li > a');
  assert.equal(normaliseSelector('#product-12345 > .price'), '.price');
  assert.equal(normaliseSelector('div > #ember123 > button'), 'div button');
  assert.equal(normaliseSelector('#main-nav > button.menu-toggle'), '#main-nav > button.menu-toggle');
  assert.equal(normaliseSelector('.Header_nav__a8F3k > a'), 'a');
  assert.equal(normaliseSelector('button.sc-bdVaJa.menu'), 'button.menu');
  assert.equal(normaliseSelector('div.md\\:flex.w-\\[10px\\].card'), 'div.card');
  assert.equal(normaliseSelector('input[id="qty-981"]'), 'input');
  assert.equal(normaliseSelector('iframe#chat-77 >>> button'), 'iframe >>> button');
  assert.equal(normaliseSelector(''), '');
});

test('generatedClass keeps names people chose', () => {
  for (const c of ['menu-toggle', 'col-12', 'btn-primary', 'product-item-photo', 'h-10']) assert.equal(generatedClass(c), false, c);
  for (const c of ['css-1q2w3e', 'sc-bdVaJa', 'Header_nav__a8F3k', 'card_x9Fk2a', 'md\\:flex', 'tile-a8f3k2']) assert.equal(generatedClass(c), true, c);
});

test('the same component on two pages gets one fingerprint', () => {
  const a = fingerprint({ rule: 'button-name', pageType: 'Product page', selector: 'ul > li:nth-child(2) > button', structure: 'button||li<ul<div|class,type' });
  const b = fingerprint({ rule: 'button-name', pageType: 'Product page', selector: 'ul > li:nth-child(7) > button', structure: 'button||li<ul<div|class,type' });
  assert.equal(a, b);
  assert.notEqual(a, fingerprint({ rule: 'button-name', pageType: 'Home', selector: 'ul > li > button', structure: 'button||li<ul<div|class,type' }));
  assert.notEqual(a, fingerprint({ rule: 'link-name', pageType: 'Product page', selector: 'ul > li > button', structure: 'button||li<ul<div|class,type' }));
  assert.match(a, /^[0-9a-f]{20}$/);
});

test('scrub takes personal details out of snippets', () => {
  assert.equal(scrub('<a href="mailto:jo@shop.example">jo@shop.example</a>'), '<a href="mailto:[email]">[email]</a>');
  assert.equal(scrub('<span>4111 1111 1111 1111</span>'), '<span>[number]</span>');
  assert.equal(scrub('<span>+44 (0)20 7946 0000</span>'), '<span>[phone]</span>');
  assert.equal(scrub('x'.repeat(700)).length, 600);
});

test('ruleOutcomes: a failure beats a pass on the same rule', () => {
  const out = ruleOutcomes({
    violations: [{ id: 'image-alt', impact: 'critical', tags: ['wcag111'] }],
    incomplete: [{ id: 'color-contrast', impact: 'serious', tags: ['wcag143'] }],
    passes: [{ id: 'image-alt', tags: ['wcag111'] }, { id: 'html-has-lang', tags: ['wcag311'] }],
    inapplicable: [{ id: 'video-caption', tags: ['wcag122'] }],
  });
  assert.deepEqual(out.map((r) => [r.id, r.outcome]), [['color-contrast', 'review'], ['html-has-lang', 'pass'], ['image-alt', 'fail'], ['video-caption', 'na']]);
  assert.deepEqual(out.find((r) => r.id === 'image-alt').criteria, ['1.1.1']);
});

test('selectorOf joins iframe and shadow DOM paths', () => {
  assert.equal(selectorOf({ target: ['#a'] }), '#a');
  assert.equal(selectorOf({ target: ['iframe', 'button'] }), 'iframe >>> button');
  assert.equal(selectorOf({ target: [['my-el', 'button']] }), 'my-el >>> button');
});

const job = { site_id: 3, task_id: 'task-1', url: 'https://shop.example/p/1', device: 'mobile', page_type: 'Product page' };

test('toA11yRows makes a scan row and one row per element', () => {
  const results = {
    testEngine: { version: '4.14.0' },
    violations: [{ id: 'button-name', impact: 'critical', tags: ['wcag2a', 'wcag412'], help: 'Buttons must have discernible text', helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/button-name',
      nodes: [{ target: ['button.x'], html: '<button class="x"></button>', impact: 'critical', failureSummary: 'Fix any of the following', structure: 'button||div|class' }] }],
    incomplete: [{ id: 'color-contrast', impact: 'serious', tags: ['wcag143'], nodes: [{ target: ['p'], html: '<p>hi</p>', structure: 'p||main|' }] }],
    passes: [{ id: 'html-has-lang', tags: ['wcag311'] }],
    inapplicable: [],
  };
  const { scan, instances } = toA11yRows(job, results, { ms: 1200, finalUrl: 'https://shop.example/p/1?x=1' });
  assert.equal(scan.path, '/p/1');
  assert.equal(scan.violations, 1);
  assert.equal(scan.incomplete, 1);
  assert.equal(JSON.parse(scan.rules).length, 3);
  assert.deepEqual(instances.map((i) => [i.rule, i.kind, i.criteria.join()]), [['button-name', 'fail', '4.1.2'], ['color-contrast', 'review', '1.4.3']]);
  assert.equal(instances[0].page_type, 'Product page');
  assert.equal(instances[0].task_id, 'task-1');
  assert.deepEqual(toA11yRows(job, results).readouts, [], 'no screen reader view, no row');
  const [row] = toA11yRows(job, { ...results, readout: ['document', 'end of document'] }).readouts;
  assert.deepEqual([row.lines, row.device, row.task_id], [['document', 'end of document'], job.device, 'task-1']);
});

test('handleA11y turns a failed scan into a row with the error', async () => {
  const { scan, instances } = await handleA11y(job, async () => { throw new Error('The page answered 404'); });
  assert.equal(scan.error, 'The page answered 404');
  assert.deepEqual(instances, []);
});

test('a page that fails to load, or whose checks run out of time, is scanned once more; a refusal is not', async () => {
  let n = 0;
  const flaky = async () => { n++; if (n === 1) throw new Error('Navigation timeout of 45000 ms exceeded'); return { results: { violations: [], incomplete: [], passes: [], signals: {} }, finalUrl: job.url }; };
  const { scan } = await handleA11y(job, flaky, { retryDelay: 0 });
  assert.equal(n, 2);
  assert.equal(scan.error, '');
  assert.match(JSON.parse(scan.signals).retried.why, /Navigation timeout/);

  n = 0;
  await handleA11y(job, async () => { n++; throw new Error('The page answered 403'); }, { retryDelay: 0 });
  assert.equal(n, 1, 'a 403 will answer 403 again');

  // Three checks out of time: again. Two: once is enough.
  const slow = (k) => async () => { n++; return { results: { violations: [], incomplete: [], passes: [], signals: { unfinished: Object.fromEntries([...Array(k)].map((_, i) => [`step ${i}`, 'timed out'])) } } }; };
  n = 0;
  await handleA11y(job, slow(2), { retryDelay: 0 });
  assert.equal(n, 1);
  n = 0;
  const { scan: twice } = await handleA11y(job, slow(3), { retryDelay: 0 });
  assert.equal(n, 2);
  assert.deepEqual(Object.keys(JSON.parse(twice.signals).unfinished), ['step 0', 'step 1', 'step 2'], 'still unfinished on both runs');

  n = 0;
  const { scan: errored } = await handleA11y(job, async () => { n++; throw new Error('net::ERR_CONNECTION_RESET'); }, { retryDelay: 0 });
  assert.equal(n, 2);
  assert.equal(errored.error, 'net::ERR_CONNECTION_RESET');
});

test('chat widgets and ad networks are blocked and noted, never the page itself', async () => {
  const seen = [];
  const inner = { blocked: [], decide: async (u) => { seen.push(u); return { blocked: false }; } };
  const g = quietGuard(inner, 'https://shop.example/');
  assert.equal((await g.decide('https://widget.intercom.io/widget/abc', 'Script')).blocked, true);
  assert.equal((await g.decide('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'Script')).blocked, true);
  assert.equal((await g.decide('https://shop.example/app.js', 'Script')).blocked, false);
  assert.equal((await g.decide('https://notdoubleclick.net/x.js', 'Script')).blocked, false);
  assert.deepEqual([...g.quieted].sort(), ['securepubads.g.doubleclick.net', 'widget.intercom.io']);
  assert.deepEqual(seen, ['https://shop.example/app.js', 'https://notdoubleclick.net/x.js'], 'everything else still goes through the guard');
  assert.equal(g.blocked, inner.blocked, 'the guard\'s own list is the one blockedMessage reads');
  assert.equal((await quietGuard(inner, 'https://www.tawk.to/').decide('https://www.tawk.to/', 'Document')).blocked, false, 'a scan of the chat company\'s own site');
  assert.ok(isNoise('a.b.criteo.com') && !isNoise('criteo.com.example'));
});

test('two runs of a page merge: missing rules come from the other run, a rule that failed only once needs review', () => {
  const rule = (id, nodes = 1) => ({ id, tags: ['wcag2aa', 'wcag143'], impact: 'serious', nodes: [...Array(nodes)].map(() => ({ target: ['p'], html: '<p>', failureSummary: 'Too faint' })) });
  const a = { violations: [rule('color-contrast'), rule('pw-flaky')], incomplete: [], passes: [{ id: 'image-alt', tags: ['wcag111'] }], inapplicable: [], looked: [],
    signals: { tier: 'full', unfinished: { hover: 'timed out', dialogs: 'timed out' } } };
  const b = { violations: [rule('color-contrast'), rule('pw-hover-content')], incomplete: [], passes: [{ id: 'image-alt', tags: ['wcag111'] }, { id: 'pw-flaky', tags: ['wcag143'] }], inapplicable: [], looked: [],
    signals: { tier: 'full', unfinished: { dialogs: 'timed out' } } };
  const m = mergeRuns(a, b);
  const out = new Map(ruleOutcomes(m).map((r) => [r.id, r.outcome]));
  assert.equal(out.get('color-contrast'), 'fail', 'failed both times');
  assert.equal(out.get('pw-hover-content'), 'fail', 'b is the base: fewer unfinished checks');
  assert.equal(out.get('pw-flaky'), 'review', 'failed once, passed once: never a pass');
  assert.ok(m.incomplete.find((r) => r.id === 'pw-flaky').nodes[0].failureSummary.endsWith(RETRY_NOTE));
  assert.deepEqual(m.signals.unfinished, { dialogs: 'timed out' }, 'only what neither run finished');
  assert.deepEqual(m.signals.retried.changed, ['pw-flaky']);
  // A rule the base never got to comes from the other run.
  const c = mergeRuns({ ...b, signals: { unfinished: {} }, violations: [] }, { ...a, signals: { unfinished: { x: 'timed out' } } });
  assert.equal(new Map(ruleOutcomes(c).map((r) => [r.id, r.outcome])).get('color-contrast'), 'fail');
});

test('a check that throws or runs over its time is recorded as unfinished, and the rest go on', async () => {
  const results = { violations: [], incomplete: [], passes: [], signals: {} };
  const page = { url: () => 'https://x.example/', evaluate: async () => { throw new Error('Execution context was destroyed'); } };
  await runExtras(page, 'mobile', results, async () => results, () => {}, { tier: 'light', stepMs: 50 });
  const u = results.signals.unfinished ?? {};
  assert.ok(Object.keys(u).length >= 1, JSON.stringify(u));
  assert.ok(Object.values(u).every((why) => why === 'timed out' || /destroyed|not a function|undefined/i.test(why)), JSON.stringify(u));
  assert.ok(Object.keys(results.signals.steps).length > Object.keys(u).length - 1);
});

test('a steady page: animations end or pause, videos pause, carousels hear the page is hidden', { skip: !(process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) && 'no Chrome here' }, async () => {
  const { withPage } = await import('../tasks.js');
  const { steady } = await import('../a11y.js');
  await withPage(async (page) => {
    await page.setContent(`<style>
      @keyframes spin { to { transform: rotate(360deg) } } @keyframes fade { from { opacity: 0 } to { opacity: 1 } }
      #spin { animation: spin 1s linear infinite } #fade { animation: fade 60s forwards }
    </style><div id="spin">⟳</div><p id="fade">Hello</p><div id="slide">1</div>
    <script>
      let n = 1; const t = setInterval(() => { document.getElementById('slide').textContent = ++n; }, 50);
      document.addEventListener('visibilitychange', () => { if (document.hidden) clearInterval(t); });
    </script>`);
    const r = await steady(page);
    assert.deepEqual([r.finished, r.paused], [1, 1]);
    const after = await page.evaluate(() => [getComputedStyle(document.getElementById('fade')).opacity, document.hidden, document.getElementById('slide').textContent]);
    assert.equal(after[0], '1', 'the fade jumped to its end, not left half-faded');
    assert.equal(after[1], true);
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(await page.evaluate(() => document.getElementById('slide').textContent), after[2], 'the carousel stopped');
  });
});

// Known answers: real Chrome and axe against the fixture pages. Runs where Chrome is (the worker image).
const chrome = process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH);
test('the broken fixture fails exactly its seeded rules and the clean one passes', { skip: !chrome && 'no Chrome here (run in the lab-worker image)' }, async () => {
  const pages = { '/broken': 'a11y-broken.html', '/ok': 'a11y-ok.html', '/extras': 'a11y-extras.html' };
  const NO_H1 = '<!doctype html><html lang="en"><title>No h1</title><main><h2>Section</h2><h4>Skipped a level</h4><p>Text</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Image of a cat"></main>';
  const server = createServer((req, res) => {
    const file = pages[req.url];
    if (!file && req.url !== '/no-h1') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(file ? readFileSync(new URL(`./fixtures/${file}`, import.meta.url)) : NO_H1);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const guard = () => createGuard({ allow: ['127.0.0.1'] });
  // The behaviour checks (a11y-behaviour.test.js has their own fixtures) are left out of these exact lists.
  const behaviour = new Set(['pw-status-messages', 'pw-hover-content', 'pw-on-focus', 'pw-on-input', 'pw-orientation', 'css-orientation-lock',
    'pw-target-size-enhanced', 'pw-focus-obscured-enhanced', 'pw-reduced-motion', 'pw-auth', 'pw-media',
    'pw-form-errors', 'pw-error-suggestion', 'pw-gestures', 'pw-pointer-down', 'pw-motion', 'pw-key-shortcuts', 'pw-focus-order', 'pw-non-text-contrast',
    'pw-sensory', 'pw-headings', 'pw-section-headings', 'pw-abbreviations', 'pw-reading', 'pw-images-of-text', 'pw-visual-presentation', 'pw-flashes']);
  const ids = (list) => list.map((v) => v.id).filter((id) => !behaviour.has(id));
  try {
    for (const device of ['desktop', 'mobile']) {
      const broken = await scanPage(`${base}/broken`, device, { guard: guard() });
      assert.deepEqual(ids(broken.results.violations).sort(),
        ['button-name', 'color-contrast', 'document-title', 'html-has-lang', 'image-alt', 'label', 'link-name'], device);
      const ok = await scanPage(`${base}/ok`, device, { guard: guard() });
      assert.deepEqual(ids(ok.results.violations), [], device);
      // A few of axe's best-practice rules, for review under a criterion; never failures, and finding nothing isn't a pass.
      const bp = await scanPage(`${base}/no-h1`, device, { guard: guard(), extras: false });
      assert.deepEqual(bp.results.incomplete.map((r) => r.id).filter((id) => id in BEST_PRACTICE).sort(), ['heading-order', 'page-has-heading-one'], device);
      assert.ok(bp.results.incomplete.find((r) => r.id === 'page-has-heading-one').tags.includes('wcag131'));
      assert.ok(!bp.results.violations.some((r) => r.id in BEST_PRACTICE) && !bp.results.passes.some((r) => r.id in BEST_PRACTICE));
      assert.ok(bp.results.looked.some((r) => r.id === 'empty-heading'), 'looked, not passed');
      // Our own checks: keyboard focus and text spacing on desktop, reflow on mobile, and the menu opened on both.
      const extras = await scanPage(`${base}/extras`, device, { guard: guard(), log: (...a) => console.log(...a) });
      const failing = Object.fromEntries(extras.results.violations.map((v) => [v.id, v]));
      assert.deepEqual(Object.keys(failing).filter((id) => !behaviour.has(id)).sort(), device === 'desktop'
        ? ['image-alt', 'label', 'link-name', 'pw-dialog-focus', 'pw-focus-appearance', 'pw-focus-visible', 'pw-text-spacing'] : ['image-alt', 'label', 'link-name', 'pw-reflow'], device);
      assert.ok(['image-alt', 'link-name'].every((id) => failing[id].nodes.every((n) => n.state === 'menu open')), 'the menu link is only there with the menu open');
      // The basket drawer is a dialog that doesn't take focus when it opens.
      if (device === 'desktop') assert.deepEqual(failing['pw-dialog-focus'].nodes.map((n) => n.target[0]), ['#basket']);
      assert.ok(failing.label.nodes.every((n) => n.state === 'basket open'), 'the basket drawer is opened as a page state');
      assert.ok(!failing['select-name'], 'add to basket is never pressed');
      if (device === 'desktop') {
        assert.equal(failing['pw-focus-visible'].nodes.length, 1);
        assert.match(failing['pw-focus-visible'].nodes[0].target[0], /a\.nofocus$/);
        assert.equal(failing['pw-text-spacing'].nodes.length, 1, `only the tight box, not the logo: ${failing['pw-text-spacing'].nodes.map((n) => n.target[0]).join(', ')}`);
        assert.ok(extras.results.passes.some((p) => p.id === 'pw-keyboard-trap'));
        assert.ok(['hover', 'key shortcuts', 'reduced motion'].every((k) => k in extras.results.signals.steps), 'slow checks run by default');
        const light = await scanPage(`${base}/extras`, device, { guard: guard(), heavy: false });
        assert.deepEqual(['hover', 'key shortcuts', 'reduced motion'].filter((k) => k in light.results.signals.steps), [], 'and are left out on other pages of a type');
        assert.ok('keyboard' in light.results.signals.steps);
        assert.match(failing['image-alt'].nodes[0].shot ?? 'none', /none/, 'no pictures of elements only seen in a page state');
        const shot = broken.results.violations.flatMap((v) => v.nodes).find((n) => n.shot);
        assert.match(shot?.shot ?? '', /^data:image\/jpeg;base64,/, 'pictures of failing elements');
      } else {
        assert.match(failing['pw-reflow'].nodes[0].target[0], /div\.wide(:nth-of-type\(1\))?$/);
        assert.equal(failing['pw-reflow'].nodes.length, 1, `only the wide box, not what's clipped: ${failing['pw-reflow'].nodes.map((n) => n.target[0]).join(', ')}`);
      }
      // Light: the page's own content is checked, but no menus or drawers are opened and nothing is pictured.
      const lite = await scanPage(`${base}/extras`, device, { guard: guard(), tier: 'light' });
      assert.deepEqual(lite.results.signals.input, device === 'mobile' ? { hover: false, fine: false, touch: 5 } : { hover: true, fine: true, touch: 0 }, 'a desktop with a mouse, a phone with touch');
      const present = lite.results.signals.present ?? {};
      assert.deepEqual(Object.keys(present).filter((k) => Number.isInteger(present[k])).sort(), (device === 'mobile' ? ['drag', 'fields', 'formFields'] : ['drag', 'fields', 'formFields', 'keys', 'motion']), `what the page has, counted on every tier: ${JSON.stringify(present)}`);
      const liteFailing = new Set(lite.results.violations.map((v) => v.id));
      assert.equal(lite.results.signals.tier, 'light');
      assert.equal(lite.results.signals.heavy, false);
      assert.ok(!liteFailing.has('label'), 'the basket drawer is not opened');
      assert.ok(lite.results.violations.flatMap((v) => v.nodes).every((n) => !n.state && !n.shot), 'no page states and no pictures');
      assert.deepEqual(['hover', 'screenshots', 'changing controls', 'form errors', 'orientation', 'flashes'].filter((k) => k in lite.results.signals.steps), [], device);
      assert.ok(['page summary', 'screen reader', 'status messages (what appeared)', device === 'desktop' ? 'keyboard' : 'reflow'].every((k) => k in lite.results.signals.steps), device);
      assert.ok(liteFailing.has(device === 'desktop' ? 'pw-focus-visible' : 'pw-reflow'), `${device}: its own checks still run`);
      const rows = toA11yRows({ ...job, url: `${base}/broken` }, broken.results);
      assert.ok(rows.instances.every((i) => i.fingerprint && i.criteria.length), 'every element has a fingerprint and a criterion');
      // What a screen reader says: the unnamed image and button are read out with no name.
      const said = rows.readouts[0]?.lines ?? [];
      assert.equal(said[0], 'document', device);
      assert.equal(said.at(-1), 'end of document', device);
      assert.ok(said.includes('image') && said.includes('button'), `${device}: ${said.join(' | ')}`);
      assert.equal(rows.readouts[0].device, job.device);
    }
  } finally {
    server.close();
  }
});

test('settle waits until the page stops changing, never longer than the old fixed wait', { skip: !chrome && 'no Chrome here (run in the lab-worker image)' }, async () => {
  await withPage(async (page) => {
    // A fresh page each time: setContent keeps the window and its timers.
    const load = async (html) => { await page.goto('about:blank'); await page.setContent(html); };
    // Nothing changing: about the quiet time.
    await load('<p>Still</p>');
    const still = await settle(page);
    assert.ok(still >= 300 && still < 800, `still page waited ${still} ms`);
    // Changes for 600 ms, then stops: waits past the last change.
    await load('<p id=p>0</p><script>{let n=0;const t=setInterval(()=>{p.textContent=++n;if(n===6)clearInterval(t)},100)}</script>');
    const busy = await settle(page);
    assert.ok(busy >= 800 && busy < 1500, `page that settles waited ${busy} ms`);
    // Never stops (a ticker): the cap.
    await load('<p id=p>0</p><script>{let n=0;setInterval(()=>{p.textContent=++n},50)}</script>');
    const ticker = await settle(page);
    assert.ok(ticker >= 1450 && ticker < 1700, `ticker waited ${ticker} ms`);
    // Style-only animation doesn't count as changing.
    await load('<p id=p>x</p><script>{let n=0;setInterval(()=>{p.style.opacity=(++n%10)/10},30)}</script>');
    assert.ok((await settle(page)) < 800);
  });
});
