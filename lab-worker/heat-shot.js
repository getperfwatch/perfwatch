// Pictures for the heatmaps: one page, whole, at one screen size, with where
// each clicked element is on it and what it's called. Visitors' browsers send
// only selectors; the names come from this copy of the page, loaded like any
// first-time visitor with nobody signed in.
import * as constants from 'lighthouse/core/config/constants.js';
import { answerCookieBanner } from './a11y-checks.js';
import { VIEWPORTS, quietGuard, settle, steady } from './a11y.js';
import { blockedMessage, createGuard } from './ipguard.js';
import { MOUSE_FLAGS, intercept, withPage } from './tasks.js';

/** Tallest picture, in CSS pixels. At a phone's 2x it stays under the 16,383 a WebP can hold. */
export const MAX_HEIGHT = 8000;
export const MAX_SELECTORS = 200;
const LOAD_TIMEOUT = 45000;
const QUALITY = 50;
const NAME_LENGTH = 100;

/** The lab tests phones and computers only, so a tablet (an iPad Air held upright) is described here. */
const SCREENS = { ...VIEWPORTS, tablet: { width: 820, height: 1180, deviceScaleFactor: 1, isMobile: true, hasTouch: true } };
/** Visitors' tablets all count as one kind, so any common one will do: Android's, as it's the same browser as ours. */
const USER_AGENTS = { ...constants.userAgents, tablet: constants.userAgents.mobile.replace(' Mobile ', ' ') };

/* c8 ignore start */
/** Go down the page a screen at a time so lazy pictures load, then back to the top. */
async function scrollThrough(max) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let y = 0; y < Math.min(max, document.documentElement.scrollHeight); y += innerHeight) {
    scrollTo({ top: y, behavior: 'instant' });
    await wait(150);
  }
  const loading = () => [...document.images].some((i) => !i.complete && i.getBoundingClientRect().top + scrollY < max);
  for (let t = 0; t < 5000 && loading(); t += 100) await wait(100);
  scrollTo({ top: 0, behavior: 'instant' });
}

/**
 * Where each selector's element is, and whether it's fixed to the window, so
 * every visitor sees it however little they scroll. A selector that fits several elements can't say which was clicked, so it counts as missing.
 */
function locate(selectors, max) {
  window.__pwHeat = [];
  return selectors.map((s) => {
    let found = [];
    try { found = document.querySelectorAll(s); } catch {}
    const el = found.length === 1 ? found[0] : null;
    window.__pwHeat.push(el);
    if (!el) return { s, why: 'missing' };
    const r = el.getBoundingClientRect();
    const box = [r.left + scrollX, r.top + scrollY, r.width, r.height].map((v) => Math.round(v));
    const text = (el.getAttribute('aria-label') || el.alt || el.innerText || el.textContent || el.placeholder || el.title || '').slice(0, 1000);
    const shown = box[2] > 0 && box[3] > 0 && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    if (!shown || box[0] >= innerWidth || box[0] + box[2] <= 0 || box[1] + box[3] <= 0) return { s, text, why: 'hidden' };
    if (box[1] >= max) return { s, text, why: 'below' };
    let fixed = false;
    for (let e = el; e && !fixed; e = e.parentElement) fixed = getComputedStyle(e).position === 'fixed';
    return fixed ? { s, text, box, fixed } : { s, text, box };
  });
}
/* c8 ignore stop */

export const tidyName = (v) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > NAME_LENGTH ? `${s.slice(0, NAME_LENGTH - 1).trimEnd()}…` : s;
};

/** locate(), with each element's accessible name; its own words when it has none. */
async function find(page, cdp, selectors, max) {
  const found = await page.evaluate(locate, selectors, max);
  for (const [i, f] of found.entries()) {
    let name = '';
    if ('text' in f) {
      try {
        const { result } = await cdp.send('Runtime.evaluate', { expression: `window.__pwHeat[${i}]` });
        const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
        name = nodes[0]?.name?.value;
      } catch {}
    }
    f.name = tidyName(name) || tidyName(f.text);
    delete f.text;
  }
  return found;
}

/** Whether the page we ended on is the one asked for; a basket or account page sends strangers elsewhere. */
export function sameAddress(asked, got) {
  try {
    const [a, b] = [new URL(asked), new URL(got)];
    const host = (u) => u.hostname.replace(/^www\./, '');
    const path = (u) => u.pathname.replace(/\/$/, '');
    return host(a) === host(b) && path(a) === path(b);
  } catch {
    return false;
  }
}

/** One picture. `elements` are in CSS pixels from the top left of the page: {s, name, box: [x, y, w, h], fixed?} or {s, name, why}. */
export async function takeShot(url, device, selectors = [], { auth = null, guard: outer = createGuard(), userAgentMarker = 'PerfWatch-Lab', max = MAX_HEIGHT } = {}) {
  const guard = quietGuard(outer, url);
  const screen = SCREENS[device] ? device : 'desktop';
  return withPage(async (page) => {
    await intercept(page, { auth, url, guard });
    const viewport = SCREENS[screen];
    await page.setViewport(viewport);
    await page.setUserAgent(`${USER_AGENTS[screen]} ${userAgentMarker}`);
    let res;
    try {
      res = await page.goto(url, { waitUntil: 'networkidle2', timeout: LOAD_TIMEOUT });
    } catch (e) {
      throw new Error(blockedMessage(guard) || e.message);
    }
    if (guard.blocked.some((b) => b.type === 'Document')) throw new Error(blockedMessage(guard));
    if (!res) throw new Error('The page did not answer');
    if (res.status() >= 400) throw new Error(`The page answered ${res.status()}`);
    await settle(page);

    const cdp = await page.createCDPSession();
    const list = [...new Set(selectors)].slice(0, MAX_SELECTORS);
    // Before the cookie banner goes, so its buttons get their names.
    const before = await find(page, cdp, list, max);
    if (await page.evaluate(answerCookieBanner)) await settle(page);
    await page.evaluate(scrollThrough, max);
    await settle(page);
    await steady(page);
    if (!sameAddress(url, page.url())) throw new Error(`The page sent us to ${new URL(page.url()).pathname}. It may need a basket or a sign-in`);

    const elements = await find(page, cdp, list, max);
    elements.forEach((e, i) => { e.name ||= before[i].name; });
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const height = Math.max(viewport.height, Math.min(max, pageHeight));
    const image = await page.screenshot({ type: 'webp', quality: QUALITY, encoding: 'base64', captureBeyondViewport: true, clip: { x: 0, y: 0, width: viewport.width, height } });
    return { image, width: viewport.width, height, pageHeight, elements };
  }, { guard, flags: MOUSE_FLAGS });
}

/** A queued picture → its heat_shots row. Never throws: a page that can't be pictured is a row with the reason. Tried twice, as pages sometimes stall. */
export async function handleHeatShot(job, take = takeShot, { log = () => {}, retryDelay = 3000 } = {}) {
  let shot = null;
  let error = '';
  for (let i = 0; i < 2 && !shot; i++) {
    if (i) {
      log('heatmap picture, trying again', job.url, error);
      await new Promise((r) => setTimeout(r, retryDelay));
    }
    try {
      shot = await take(job.url, job.device, Array.isArray(job.selectors) ? job.selectors : [], { auth: job.auth ?? null });
    } catch (e) {
      error = e.message || 'No picture';
      if (/answered 4|sent us to|private/i.test(error)) break;
    }
  }
  return {
    site_id: job.site_id,
    shot_id: job.shot_id,
    taken_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    template: job.template ?? '',
    device: job.device,
    path: job.path,
    chosen: Number(job.chosen) || 0,
    width: shot?.width ?? 0,
    height: shot?.height ?? 0,
    page_height: shot?.pageHeight ?? 0,
    image: shot?.image ?? '',
    elements: JSON.stringify(shot?.elements ?? []),
    error: shot ? '' : error.slice(0, 300),
  };
}
