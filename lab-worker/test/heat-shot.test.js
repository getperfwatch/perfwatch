import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { createGuard } from '../ipguard.js';
import { withPage } from '../tasks.js';
import { handleHeatShot, sameAddress, takeShot, tidyName } from '../heat-shot.js';

const skip = !existsSync(process.env.CHROME_PATH || '/usr/bin/chromium') && 'no Chrome here';

const PAGE = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Shop</title>
<style>body{margin:0}#hero{height:100vh;background:#eee}#bar{position:fixed;bottom:0;left:0;width:100%;height:50px;background:rgb(0,0,255);border:0}
#buy{position:absolute;top:1500px;left:20px;width:100px;height:40px;background:rgb(255,0,0);border:0;font-size:0}
#tall{height:9000px}#deep{position:absolute;top:8500px}#menu{display:none}#consent{position:fixed;inset:0;background:#000}</style>
<div id="hero"></div><div id="tall"></div><button id="bar">Chat</button>
<button id="buy" aria-label="Add  to
 basket"></button><a id="deep" href="/x">Deep link</a><nav id="menu"><a href="/m">Offers</a></nav>
<p class="two">a</p><p class="two">b</p>
<div id="consent"><button id="yes">Accept all</button><button id="no">Reject all</button></div>
<img loading="lazy" id="lazy" src="/lazy.svg" alt="Mug" style="position:absolute;top:5000px;left:0" width="60" height="60">
<script>document.getElementById('no').onclick = () => document.getElementById('consent').remove()</script></html>`;

async function serve(fn) {
  const seen = [];
  const agents = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    agents.push(req.headers['user-agent']);
    if (req.url === '/basket') return res.writeHead(302, { Location: '/login' }).end();
    if (req.url === '/gone') return res.writeHead(404).end('no');
    if (req.url === '/lazy.svg') return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#0f0"/></svg>');
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, seen, agents);
  } finally {
    server.close();
  }
}
const guard = () => createGuard({ allow: ['127.0.0.1'] });

/** The picture's size, and its colour at points given in CSS pixels. */
const colours = (shot, points) => withPage((page) => page.evaluate(async (src, width, pts) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const scale = img.width / width;
  return { w: img.width, h: img.height, at: pts.map(([x, y]) => [...g.getImageData(x * scale, y * scale, 1, 1).data].slice(0, 3)) };
}, `data:image/webp;base64,${shot.image}`, shot.width, points));
const near = (a, b, what) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 40), `${what}: ${a} is not ${b}`);

test('a picture shows each element where its box says, named, with the cookie banner gone', { skip }, async () => {
  await serve(async (base, seen, agents) => {
    for (const [device, width] of Object.entries({ mobile: 390, tablet: 820, desktop: 1366 })) {
      const shot = await takeShot(`${base}/`, device, ['#buy', '#bar', '#deep', '#menu>a', 'p.two', '#nope', '#b*d', '#lazy', '#no', '#buy'], { guard: guard() });
      const by = Object.fromEntries(shot.elements.map((e) => [e.s, e]));
      assert.equal(shot.elements.length, 9, 'repeats are asked once');
      assert.deepEqual(by['#buy'], { s: '#buy', name: 'Add to basket', box: [20, 1500, 100, 40] });
      assert.equal(shot.width, width);
      assert.equal(by['#bar'].fixed, true);
      assert.ok(agents.some((a) => /Android/.test(a) === (device !== 'desktop') && /Mobile/.test(a) === (device === 'mobile')), device);
      agents.length = 0;
      assert.equal(by['#deep'].why, 'below');
      assert.equal(by['#deep'].name, 'Deep link');
      assert.equal(by['#menu>a'].why, 'hidden');
      assert.equal(by['#menu>a'].name, 'Offers');
      assert.equal(by['p.two'].why, 'missing', 'two elements fit');
      assert.equal(by['#nope'].why, 'missing');
      assert.equal(by['#b*d'].why, 'missing', 'not a selector');
      assert.equal(by['#no'].name, 'Reject all', 'named before the banner went');
      assert.equal(by['#no'].why, 'missing');
      assert.equal(by['#lazy'].name, 'Mug');
      assert.ok(seen.includes('/lazy.svg'));
      assert.equal(shot.height, 8000);
      assert.ok(shot.pageHeight >= 9000);

      const mid = ({ box: [x, y, w, h] }) => [x + w / 2, y + h / 2];
      const pic = await colours(shot, [mid(by['#buy']), [by['#bar'].box[0] + 5, mid(by['#bar'])[1]], mid(by['#lazy'])]);
      assert.equal(pic.h / pic.w, shot.height / shot.width);
      near(pic.at[0], [255, 0, 0], `${device} button`);
      near(pic.at[1], [0, 0, 255], `${device} fixed bar`);
      near(pic.at[2], [0, 255, 0], `${device} lazy picture`);
    }
  });
});

test('a page that sends strangers elsewhere, or is missing, is not pictured', { skip }, async () => {
  await serve(async (base) => {
    await assert.rejects(takeShot(`${base}/basket`, 'mobile', [], { guard: guard() }), /sent us to \/login/);
    await assert.rejects(takeShot(`${base}/gone`, 'mobile', [], { guard: guard() }), /answered 404/);
    await assert.rejects(takeShot(`${base}/`, 'mobile', []), /private/i);
  });
});

test('sameAddress forgives www and a trailing slash only', () => {
  assert.ok(sameAddress('https://shop.example/p/', 'https://www.shop.example/p?x=1'));
  assert.ok(!sameAddress('https://shop.example/basket', 'https://shop.example/'));
  assert.ok(!sameAddress('https://shop.example/', 'https://other.example/'));
});

test('tidyName keeps names short', () => {
  assert.equal(tidyName(' a\n b '), 'a b');
  assert.equal(tidyName('x'.repeat(300)).length, 100);
  assert.equal(tidyName(undefined), '');
});

test('handleHeatShot always gives a row, and tries a stalled page twice', async () => {
  const job = { site_id: 3, shot_id: 'abc', template: 'product', device: 'mobile', path: '/p/mug', url: 'https://shop.example/p/mug', chosen: 2, selectors: ['#buy'] };
  let tries = 0;
  const ok = await handleHeatShot(job, async (url, device, selectors) => {
    if (!tries++) throw new Error('Navigation timeout');
    assert.deepEqual([url, device, selectors], [job.url, 'mobile', ['#buy']]);
    return { image: 'AAAA', width: 390, height: 900, pageHeight: 900, elements: [{ s: '#buy', name: 'Buy', box: [1, 2, 3, 4] }] };
  }, { retryDelay: 0 });
  assert.equal(tries, 2);
  assert.equal(ok.error, '');
  assert.equal(ok.chosen, 2);
  assert.deepEqual(JSON.parse(ok.elements)[0].box, [1, 2, 3, 4]);

  tries = 0;
  const bad = await handleHeatShot(job, async () => { tries++; throw new Error('The page answered 404'); }, { retryDelay: 0 });
  assert.equal(tries, 1, 'no second try for an answer that will not change');
  assert.deepEqual([bad.error, bad.image, bad.elements, bad.path], ['The page answered 404', '', '[]', '/p/mug']);
});
