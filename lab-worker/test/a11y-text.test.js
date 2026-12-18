import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createGuard } from '../ipguard.js';
import { countFlashes, decodePng, flashes, luminance } from '../a11y-flashes.js';
import { chunks, isEnglish, judgeLanguage, langCode, languageVerdict, pageSummary, textChecks } from '../a11y-text.js';
import { autocompletePurpose, clickables, colourOnly, dialogs, formErrors, labelInNameCheck, widgetKeys } from '../a11y-input.js';
import { resizeText } from '../a11y-checks.js';
import { ruleOutcomes, scanPage, signalsJson, MAX_SIGNALS, toA11yRows } from '../a11y.js';
import { withPage } from '../tasks.js';

const empty = () => ({ violations: [], incomplete: [], passes: [], inapplicable: [], looked: [] });

function png(width, height, rows, filters) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]); // CRC isn't checked
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.concat(rows.map((r, i) => Buffer.from([filters[i], ...r])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('decodePng() reads Chrome-style PNGs, filters and all', () => {
  // Row 2 uses the "up" filter: each byte is added to the one above.
  const img = decodePng(png(2, 2, [[255, 0, 0, 0, 255, 0], [0, 0, 255, 0, 0, 0]], [0, 2]));
  assert.deepEqual([img.width, img.height, img.channels], [2, 2, 3]);
  assert.deepEqual([...img.data], [255, 0, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0]);
  const lum = luminance(img);
  assert.ok(Math.abs(lum[0] - 0.2126) < 1e-3 && Math.abs(lum[1] - 0.7152) < 1e-3);
});

test('countFlashes(): a big area flipping five times a second is five flashes; slow changes aren’t', () => {
  const frame = (t, v) => ({ t, width: 100, height: 60, lum: new Float32Array(6000).fill(v) });
  const fast = Array.from({ length: 21 }, (_, i) => frame(i * 100, i % 2));
  assert.equal(countFlashes(fast, 4)[0].flashes, 5);
  const slow = Array.from({ length: 6 }, (_, i) => frame(i * 900, i % 2));
  assert.equal(countFlashes(slow, 4)[0].flashes, 1, 'two changes within a second: one flash');
  const still = Array.from({ length: 6 }, (_, i) => frame(i * 100, 0.5));
  assert.deepEqual(countFlashes(still, 4), []);
  // Light grey to white is under the threshold: the darker state is above 0.8.
  const pale = Array.from({ length: 21 }, (_, i) => frame(i * 100, i % 2 ? 1 : 0.85));
  assert.deepEqual(countFlashes(pale, 4), []);
  // A small area (a tenth of the rectangle) doesn't count.
  const small = Array.from({ length: 21 }, (_, i) => {
    const f = frame(i * 100, 0);
    if (i % 2) for (let y = 0; y < 10; y++) for (let x = 0; x < 20; x++) f.lum[y * 100 + x] = 1;
    return f;
  });
  assert.deepEqual(countFlashes(small, 4), []);
});

test('English by the page’s lang only', () => {
  assert.ok(isEnglish('en') && isEnglish('en-GB') && isEnglish('EN-us'));
  assert.ok(!isEnglish('') && !isEnglish('fr') && !isEnglish('eng') && !isEnglish(null));
});

test('signals go in the row as JSON, cut down when they’re huge', () => {
  const r = empty();
  r.signals = { steps: { keyboard: 10 }, page: { nav: [['/', 'Home']], names: [], help: [] } };
  const { scan } = toA11yRows({ site_id: 1, task_id: 't', url: 'https://x.example/', device: 'desktop' }, r);
  assert.deepEqual(JSON.parse(scan.signals).page.nav, [['/', 'Home']]);
  const big = { page: { nav: [], help: [], names: Array.from({ length: 2000 }, (_, i) => ({ k: `/p${i}`, n: 'x'.repeat(60), s: 'a', h: '<a>' })) } };
  const json = signalsJson(big);
  assert.ok(json.length <= MAX_SIGNALS && JSON.parse(json).page.names.length === 40);
  assert.equal(toA11yRows({ site_id: 1, task_id: 't', url: 'https://x.example/', device: 'desktop' }, null, { error: 'x' }).scan.signals, '');
});

const chrome = process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH);
const skip = !chrome && 'no Chrome here (run in the lab-worker image)';

function serve() {
  const pages = {
    '/flash': () => readFileSync(new URL('./fixtures/a11y-flash.html', import.meta.url)),
    '/flash-ok': () => readFileSync(new URL('./fixtures/a11y-flash-ok.html', import.meta.url)),
    '/shop-fr': () => String(readFileSync(new URL('./fixtures/a11y-shop.html', import.meta.url))).replace('<html lang="en">', '<html lang="fr">'),
    '/words': () => readFileSync(new URL('./fixtures/a11y-words.html', import.meta.url)),
    '/controls': () => readFileSync(new URL('./fixtures/a11y-controls.html', import.meta.url)),
    '/dialogs': () => readFileSync(new URL('./fixtures/a11y-dialogs.html', import.meta.url)),
    '/c1': () => readFileSync(new URL('./fixtures/a11y-c1.html', import.meta.url)),
    '/bench': () => readFileSync(new URL('./fixtures/a11y-bench.html', import.meta.url)),
    '/c1-de': () => String(readFileSync(new URL('./fixtures/a11y-c1.html', import.meta.url))).replace('<html lang="en">', '<html lang="de">'),
    '/ac-ok': () => '<!doctype html><html lang="en"><title>Sign up</title><main><form><label for="e">Email</label><input id="e" type="email" autocomplete="email"><label for="n">Name</label><input id="n" name="name" autocomplete="name"></form></main>',
    '/still': () => '<!doctype html><html lang="en"><title>Still</title><main><h1>Nothing moves here</h1><p>Just text.</p></main>',
  };
  const server = createServer((req, res) => {
    const page = pages[req.url];
    if (!page) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(page());
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

test('flashes: the fast box fails, the slow one doesn’t, and the time it takes', { skip, timeout: 60000 }, async () => {
  const { server, base } = await serve();
  try {
    for (const [path, expect] of [['/flash', 'fail'], ['/flash-ok', 'looked']]) {
      await withPage(async (page) => {
        await page.setViewport({ width: 1366, height: 768 });
        await page.goto(`${base}${path}`, { waitUntil: 'load' });
        const r = empty();
        const t0 = Date.now();
        await flashes(page, r, { url: `${base}${path}` });
        console.log(`flashes ${path}: ${Date.now() - t0} ms, ${r.signals.flashFrames} frames`);
        const out = ruleOutcomes(r).find((x) => x.id === 'pw-flashes');
        assert.equal(out.outcome, expect, `${path}: ${JSON.stringify(r.violations.concat(r.incomplete).map((x) => x.nodes.map((n) => n.failureSummary)))}`);
        if (expect === 'fail') assert.ok(r.violations[0].nodes.some((n) => /#box/.test(n.target[0])), 'points at the box');
        assert.ok(r.signals.flashFrames >= 10, `enough frames: ${r.signals.flashFrames}`);
      }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
    }
  } finally {
    server.close();
  }
});

test('flashes only run when the site asks and something moved or there’s media', { skip, timeout: 120000 }, async () => {
  const { server, base } = await serve();
  const guard = () => createGuard({ allow: ['127.0.0.1'] });
  try {
    const still = await scanPage(`${base}/still`, 'desktop', { guard: guard(), flashes: true });
    assert.match(still.results.signals.flashes, /not recorded/);
    assert.equal(ruleOutcomes(still.results).find((x) => x.id === 'pw-flashes'), undefined);
    const moving = await scanPage(`${base}/flash`, 'desktop', { guard: guard(), flashes: true });
    console.log('flash page steps', JSON.stringify(moving.results.signals.steps));
    assert.equal(ruleOutcomes(moving.results).find((x) => x.id === 'pw-flashes')?.outcome, 'fail');
  } finally {
    server.close();
  }
});

test('on a page that isn’t in English, the English-only checks record nothing', { skip, timeout: 60000 }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.setViewport({ width: 1366, height: 768 }); // narrower and landscape, the shop turns itself sideways
      await page.goto(`${base}/shop-fr`, { waitUntil: 'load' });
      const r = empty();
      await pageSummary(page, r);
      await textChecks(page, r);
      const out = Object.fromEntries(ruleOutcomes(r).map((x) => [x.id, x.outcome]));
      assert.equal(out['pw-sensory'], undefined);
      assert.equal(out['pw-reading'], undefined);
      assert.equal(r.signals.notChecked['pw-sensory'], 'page isn’t in English');
      assert.equal(out['pw-link-purpose'], 'looked', 'only the checks any language allows (a link that’s a full stop), never a pass');
      assert.equal(out['pw-link-purpose-only'], undefined);
      // The rest run in any language.
      assert.equal(out['pw-abbreviations'], 'review');
      assert.equal(out['pw-headings'], 'review');
      assert.equal(out['pw-images-of-text'], 'review');
      assert.equal(out['pw-visual-presentation'], 'fail');
    }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
  } finally {
    server.close();
  }
});

test('vague links, weak text alternatives, and the title and main heading for the cross-page title check', { skip, timeout: 60000 }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.setViewport({ width: 1366, height: 768 });
      await page.goto(`${base}/words`, { waitUntil: 'load' });
      const r = empty();
      await pageSummary(page, r);
      await textChecks(page, r);
      assert.equal(r.signals.page.title, 'Wool runners – Example shop');
      assert.equal(r.signals.page.h1, 'Wool runners');
      const ids = (list, id) => (list.find((x) => x.id === id)?.nodes ?? []).map((n) => n.target[0]).sort();
      assert.deepEqual(ids(r.violations, 'pw-link-purpose'), ['#l-bare'], 'no context at all, and not the menu toggle');
      assert.deepEqual(ids(r.incomplete, 'pw-link-purpose'), ['#l-card', '#l-desc', '#l-sentence'], 'a heading, a description or a sentence to check');
      assert.deepEqual(ids(r.violations, 'pw-link-purpose-only'), ['#l-bare', '#l-card', '#l-desc', '#l-sentence'], 'not the one with an aria-label');
      assert.deepEqual(ids(r.incomplete, 'pw-link-purpose-only'), ['#l-samea'], 'the same text to two places');
      assert.deepEqual(ids(r.violations, 'pw-alt-quality'), ['#img-cms', '#img-file', '#img-ph'], 'a CMS placeholder fails; “Test kitchen…” doesn’t');
      assert.deepEqual(ids(r.incomplete, 'pw-alt-quality'), ['#img-dupb', '#img-link', '#img-of']);
      const why = (id) => r.incomplete.find((x) => x.id === 'pw-alt-quality').nodes.find((n) => n.target[0] === id).failureSummary;
      assert.match(why('#img-link'), /read out twice/);
      // On a page with nothing vague, the rules looked but don't pass.
      await page.goto(`${base}/still`, { waitUntil: 'load' });
      const ok = empty();
      await pageSummary(page, ok);
      await textChecks(page, ok);
      const out = Object.fromEntries(ruleOutcomes(ok).map((x) => [x.id, x.outcome]));
      assert.deepEqual([out['pw-link-purpose'], out['pw-alt-quality']], ['looked', 'looked']);
    }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
  } finally {
    server.close();
  }
});

test('label in name, clickable things the keyboard can’t reach, and widgets that only open with a click', { skip, timeout: 90000 }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.setViewport({ width: 1366, height: 768 });
      await page.goto(`${base}/controls`, { waitUntil: 'load' });
      const r = empty();
      const t = Date.now();
      await labelInNameCheck(page, r);
      await clickables(page, r);
      const quick = Date.now() - t;
      await widgetKeys(page, r, { max: 6 });
      const ids = (list, id) => (list.find((x) => x.id === id)?.nodes ?? []).map((n) => n.target[0]).sort();
      assert.deepEqual(ids(r.violations, 'pw-label-in-name'), ['#lin-bad', '#lin-lb'], 'not the screen-reader-only extra, the icon or the basket count');
      assert.deepEqual(ids(r.incomplete, 'pw-label-in-name'), ['#lin-partial']);
      assert.deepEqual(ids(r.violations, 'pw-clickable-not-focusable'), ['#ck-div', '#ck-role'], 'not the card holding a link, nor inside a button, nor roving tabs');
      assert.deepEqual(ids(r.incomplete, 'pw-clickable-not-focusable'), ['#ck-img', '#ck-pointer'], 'a link next to it, or only a pointer cursor');
      assert.deepEqual(ids(r.violations, 'pw-widget-keys'), ['#bt-b', '#wk-div', '#wk-md'], 'click-only div, tabs with no arrow keys, a button acting on mousedown');
      assert.deepEqual(ids(r.violations, 'pw-widget-state'), ['#wk-state']);
      // Everything put back as it was.
      const back = await page.evaluate(() => ['p1', 'p2', 'p3', 'p4', 'bt2', 'gt2'].map((i) => document.getElementById(i).hidden));
      assert.deepEqual(back, [true, true, true, true, true, true]);
      assert.ok(quick < 1500, `label and clickable checks took ${quick} ms`);
      // A page with no controls: nothing judged.
      await page.goto(`${base}/still`, { waitUntil: 'load' });
      const none = empty();
      await labelInNameCheck(page, none);
      await clickables(page, none);
      await widgetKeys(page, none);
      const out = Object.fromEntries(ruleOutcomes(none).map((x) => [x.id, x.outcome]));
      assert.deepEqual([out['pw-label-in-name'], out['pw-clickable-not-focusable'], out['pw-widget-keys']], ['na', 'looked', 'na']);
    }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
  } finally {
    server.close();
  }
});

test('dialogs: focus moves in, stays in a modal, comes back, and there’s a keyboard way out', { skip, timeout: 90000 }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.setViewport({ width: 1366, height: 768 });
      await page.goto(`${base}/dialogs`, { waitUntil: 'load' });
      const r = empty();
      const ctx = {};
      const t = Date.now();
      await dialogs(page, r, ctx, { max: 6 });
      const took = Date.now() - t;
      const nodes = (id) => r.violations.find((x) => x.id === id)?.nodes ?? [];
      const ids = (id) => nodes(id).map((n) => n.target[0]).sort();
      assert.deepEqual(ids('pw-dialog-focus'), ['#d-leak', '#d-nofocus', '#d-noreturn'], 'not the good one or the native <dialog>');
      const why = (id) => nodes('pw-dialog-focus').find((n) => n.target[0] === id).failureSummary;
      assert.match(why('#d-nofocus'), /stayed on the button/);
      assert.match(why('#d-leak'), /Tab moved focus out to a “A link behind/);
      assert.match(why('#d-noreturn'), /went to the page itself/);
      assert.deepEqual(ids('pw-dialog-trap'), ['#d-trap']);
      // Every dialog closed again, so no reload is needed.
      assert.equal(ctx.reload, undefined);
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].map((d) => d.hidden).concat(document.getElementById('dlg-native').open)),
        [true, true, true, true, true, false]);
      console.log(`dialogs took ${took} ms`);
      // No dialogs: no outcome.
      await page.goto(`${base}/still`, { waitUntil: 'load' });
      const none = empty();
      await dialogs(page, none);
      const out = Object.fromEntries(ruleOutcomes(none).map((x) => [x.id, x.outcome]));
      assert.deepEqual([out['pw-dialog-focus'], out['pw-dialog-trap']], ['na', 'na']);
    }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
  } finally {
    server.close();
  }
});

const EN = 'We deliver to most addresses in the United Kingdom within three working days. If you are not happy with your order, you can return it within thirty days for a full refund, as long as the items are unused and in their original packaging. ';
const FR = 'Nous livrons à la plupart des adresses en France sous trois jours ouvrés. Si vous n’êtes pas satisfait de votre commande, vous pouvez la retourner sous trente jours pour un remboursement complet. ';

test('language: lang codes, pieces of text, and what each piece reads as', () => {
  assert.equal(langCode('en-GB'), 'eng');
  assert.equal(langCode('zh-Hant'), 'cmn');
  assert.equal(langCode('xx'), null);
  assert.ok(chunks(EN.repeat(6)).every((c) => c.length <= 420 && c.length >= 150));
  assert.equal(judgeLanguage(EN, 'eng'), 'same');
  assert.equal(judgeLanguage(FR, 'eng'), 'fra');
  assert.equal(judgeLanguage(EN, 'fra'), 'eng');
  // Product names and prices read as anything: no verdict.
  assert.ok(['same', null].includes(judgeLanguage('Nike Air Max 90 Trainers £120 Adidas Ultraboost 22 £150 New Balance 574 £85 Puma Suede Classic £65 Converse Chuck Taylor', 'fra')));
  // Danish marked as Norwegian is too close to call a mistake.
  assert.equal(judgeLanguage('Vi leverer til de fleste adresser i Danmark inden for tre hverdage. Hvis du ikke er tilfreds med din ordre, kan du returnere den inden for tredive dage.', 'nob'), 'same');
  const block = (text, extra = {}) => ({ text, lang: '', main: true, node: { target: ['p'] }, ...extra });
  assert.equal(languageVerdict({ lang: 'en', blocks: [block(EN.repeat(6))] }).page.outcome, 'pass');
  assert.deepEqual(languageVerdict({ lang: 'de', blocks: [block(EN.repeat(6))] }).page, { outcome: 'fail', found: 'eng' });
  assert.equal(languageVerdict({ lang: 'en', blocks: [block(EN)] }).page, null, 'a short page in its own language: no verdict');
  assert.deepEqual(languageVerdict({ lang: 'fr', blocks: [block(EN)] }).page, { outcome: 'fail', found: 'eng' }, 'a short page plainly in another language');
  assert.equal(languageVerdict({ lang: 'fr', blocks: [block('Nike Air Max 90 Trainers £120 Adidas Ultraboost 22 £150 New Balance 574 £85 Puma Suede Classic £65 Converse Chuck Taylor All Star £55 Vans Old Skool £60 Reebok Classic £70')] }).page, null, 'short shop copy: no verdict');
  assert.equal(languageVerdict({ lang: 'en', blocks: [block(EN.repeat(6)), block(FR)] }).parts.length, 1);
  assert.equal(languageVerdict({ lang: 'en', blocks: [block(EN.repeat(6)), block(FR, { lang: 'fr' })] }).parts.length, 0);
  assert.match(languageVerdict({ lang: '', blocks: [] }).why, /no lang/);
});

test('C1: autocomplete, language, reading order, colour only and text zoomed to 200%', { skip, timeout: 90000 }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.setViewport({ width: 1366, height: 768 });
      await page.goto(`${base}/c1`, { waitUntil: 'load' });
      const r = empty();
      const t = Date.now();
      await autocompletePurpose(page, r);
      await textChecks(page, r);
      const quick = Date.now() - t;
      const t2 = Date.now();
      await resizeText(page, r);
      const zoom = Date.now() - t2;
      const t3 = Date.now();
      await colourOnly(page, r);
      const links = Date.now() - t3;
      await formErrors(page, r, {});
      const ids = (list, id) => list.filter((x) => x.id === id).flatMap((x) => x.nodes).map((n) => n.target[0]).sort();
      assert.deepEqual(ids(r.violations, 'pw-autocomplete-purpose'), ['#ac-email', '#ac-lname', '#ac-tel'], 'missing, off, and an email value on a phone field');
      assert.deepEqual(ids(r.incomplete, 'pw-autocomplete-purpose'), ['#ac-post', '#fld-g'], 'a related value, and a field known only by its label; not the friend’s email or the search box');
      assert.deepEqual(ids(r.incomplete, 'pw-language-parts'), ['#lang-fr'], 'not the French marked lang="fr"');
      assert.equal(ruleOutcomes(r).find((x) => x.id === 'pw-language').outcome, 'pass');
      assert.deepEqual(ids(r.incomplete, 'pw-reading-order'), ['#ro-abs', '#ro-b', '#ro-order']);
      assert.deepEqual(ids(r.violations, 'pw-resize-text'), ['#rs-clip']);
      assert.deepEqual(ids(r.incomplete, 'pw-resize-text'), ['#rs-ellipsis']);
      const overlap = ids(r.incomplete, 'pw-resize-overlap');
      assert.ok(overlap.length >= 1 && overlap.every((s) => /rs-card|rs-b|h3/.test(s)), `only the price over the card's title, not the link that wraps or the screen-reader text: ${JSON.stringify(overlap)}`);
      assert.deepEqual(ids(r.incomplete, 'pw-colour-only'), ['#co-field', '#co-link'], 'not the link underlined on hover or focus, nor the field with a message');
      assert.deepEqual(page.viewport(), { width: 1366, height: 768 }, 'viewport put back');
      console.log(`C1: autocomplete and text ${quick} ms, zoom ${zoom} ms, links ${links} ms`);

      // Marked German but written in English: the page fails.
      await page.goto(`${base}/c1-de`, { waitUntil: 'load' });
      const de = empty();
      await textChecks(page, de);
      assert.deepEqual(de.violations.find((x) => x.id === 'pw-language')?.nodes.map((n) => n.target[0]), ['html']);
      // Every field recognised and right: a pass. A page with no fields or text: nothing judged.
      await page.goto(`${base}/ac-ok`, { waitUntil: 'load' });
      const ok = empty();
      await autocompletePurpose(page, ok);
      assert.equal(ruleOutcomes(ok).find((x) => x.id === 'pw-autocomplete-purpose').outcome, 'pass');
      await page.goto(`${base}/still`, { waitUntil: 'load' });
      const none = empty();
      await autocompletePurpose(page, none);
      await textChecks(page, none);
      await resizeText(page, none);
      await colourOnly(page, none);
      const out = Object.fromEntries(ruleOutcomes(none).map((x) => [x.id, x.outcome]));
      assert.deepEqual([out['pw-autocomplete-purpose'], out['pw-language'], out['pw-reading-order'], out['pw-resize-text'], out['pw-colour-only']], ['na', 'looked', 'looked', 'pass', 'looked']);
    }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
  } finally {
    server.close();
  }
});

test('benchmark misses: punctuation and side-by-side links, tables, jQuery clicks, role=button and errors shown by colour', { skip, timeout: 90000 }, async () => {
  const { server, base } = await serve();
  try {
    await withPage(async (page) => {
      await page.setViewport({ width: 1366, height: 768 });
      await page.goto(`${base}/bench`, { waitUntil: 'load' });
      const r = empty();
      await textChecks(page, r);
      await clickables(page, r);
      await widgetKeys(page, r, { wait: 100 });
      await colourOnly(page, r);
      const ids = (list, id) => list.filter((x) => x.id === id).flatMap((x) => x.nodes).map((n) => n.target[0]).sort();
      assert.deepEqual(ids(r.violations, 'pw-link-purpose'), ['#lk-dot'], 'only the full stop, not the number');
      assert.deepEqual(ids(r.incomplete, 'pw-link-purpose'), ['#lk-pic'], 'a picture and its text going to one place; not two text links');
      assert.deepEqual(ids(r.incomplete, 'pw-table-structure'), ['#tb-inner', '#tb-layout', '#tb-noth'], 'not the table with headers, role="presentation", or one cell');
      assert.deepEqual(ids(r.violations, 'pw-clickable-not-focusable'), ['body > main > dl.concertina > dt:nth-of-type(1)', 'body > main > dl.concertina > dt:nth-of-type(2)'], 'jQuery click handlers');
      assert.deepEqual(ids(r.violations, 'pw-widget-keys'), ['#rb-link'], 'Space does nothing; not the one that handles Space, nor the native button');
      assert.deepEqual(ids(r.incomplete, 'pw-colour-only'), ['#er-colour'], 'not a thicker border, nor a field with its message');
    }, { guard: createGuard({ allow: ['127.0.0.1'] }) });
  } finally {
    server.close();
  }
});
