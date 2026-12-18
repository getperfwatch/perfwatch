// Accessibility scans: open a page in headless Chrome at one viewport, run
// axe-core in it with the WCAG A/AA rules, and turn the results into rows for
// ClickHouse: one per page scanned (with every rule's outcome, for coverage)
// and one per failing or needs-review element.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as constants from 'lighthouse/core/config/constants.js';
import { blockedMessage, createGuard } from './ipguard.js';
import { intercept, withPage, MOUSE_FLAGS } from './tasks.js';
import { keyboardWalk, pageStates, reflow, resizeText, screenshots, textSpacing } from './a11y-checks.js';
import { auth, hoverContent, judgeMotion, media, motionInTabs, onInput, orientation, reducedMotion, startRecorder, statusAtLoad, statusCollect, targetSizeEnhanced } from './a11y-behaviour.js';
import { autocompletePurpose, clickables, colourOnly, dialogs, formErrors, gestures, keyShortcuts, labelInNameCheck, nonText, pointerAndMotion, widgetKeys } from './a11y-input.js';
import { pageSummary, textChecks } from './a11y-text.js';
import { flashes } from './a11y-flashes.js';
import { contrastPixels } from './a11y-contrast.js';
import { screenReader } from './screen-reader.js';

const require = createRequire(import.meta.url);
let axeSource = null;
/** axe-core's browser bundle, read once. Pinned in package.json so results don't move with Lighthouse upgrades. */
function axe() {
  axeSource ??= readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  return axeSource;
}
export const AXE_VERSION = require('axe-core/package.json').version;

/** WCAG 2.0, 2.1 and 2.2 at A, AA and AAA (axe has only a few AAA rules). Best-practice rules are left out: they aren't WCAG. */
export const TAGS = ['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag21aaa', 'wcag22a', 'wcag22aa', 'wcag22aaa'];

/**
 * A few of axe's best-practice rules, run by name and reported for review, never as failures: each points at a
 * WCAG criterion a person then judges (a page with no h1 may still be well structured). The rest of best-practice
 * (landmarks, region) would fire on most pages, so it stays off.
 */
export const BEST_PRACTICE = {
  'page-has-heading-one': 'wcag131', 'empty-heading': 'wcag131', 'heading-order': 'wcag131', 'empty-table-header': 'wcag131',
  'presentation-role-conflict': 'wcag131', 'accesskeys': 'wcag211', 'tabindex': 'wcag243', 'image-redundant-alt': 'wcag111',
};

export const VIEWPORTS = {
  desktop: { width: 1366, height: 768, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

/** Limits, so one broken page can't fill the table. */
export const MAX_NODES_PER_RULE = 200;
export const MAX_INSTANCES = 2000;
const LOAD_TIMEOUT = 45000;
/** After load: wait until the page has stopped changing for QUIET_MS, but never longer than SETTLE_MS (the fixed wait this replaced). */
export const SETTLE_MS = 1500;
export const QUIET_MS = 300;

/**
 * Run in the page: resolves once web fonts have loaded and nothing has been
 * added, removed or re-classed for `quiet` ms, or after `max` ms whatever is
 * still changing (carousels, tickers). Returns how long it waited.
 */
/* c8 ignore start */
export function settleInPage({ quiet, max }) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let timer;
    const done = () => { obs.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(Math.round(performance.now() - t0)); };
    const again = () => { clearTimeout(timer); timer = setTimeout(() => document.fonts.ready.then(done), quiet); };
    const obs = new MutationObserver(again);
    obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden', 'src', 'srcset'] });
    const cap = setTimeout(done, max);
    again();
  });
}
/* c8 ignore stop */

/** Wait for the page to settle (see settleInPage); if that fails, the old fixed wait. Returns the ms waited. */
export async function settle(page, { quiet = QUIET_MS, max = SETTLE_MS } = {}) {
  const t0 = Date.now();
  try {
    return await page.evaluate(settleInPage, { quiet, max });
  } catch {
    await new Promise((r) => setTimeout(r, Math.max(0, max - (Date.now() - t0))));
    return Date.now() - t0;
  }
}

/** "wcag1410" → "1.4.10". Other tags (wcag2aa, cat.color, ACT ids) give nothing. */
export function criterionOf(tag) {
  const m = /^wcag(\d)(\d)(\d{1,2})$/.exec(tag);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

export function criteriaOf(tags) {
  return [...new Set((tags ?? []).map(criterionOf).filter(Boolean))].sort();
}

/**
 * A selector with the parts that change page to page taken out, so the same
 * component gets the same selector everywhere: nth-child positions, ids with
 * numbers in them, and generated class names (CSS modules, styled-components,
 * emotion, Tailwind variants and arbitrary values).
 */
export function normaliseSelector(selector) {
  const FRAME = '\u0000';
  const cleaned = String(selector ?? '')
    .split(' >>> ').join(FRAME)
    .replace(/:nth-(child|of-type|last-child|last-of-type)\([^)]*\)/g, '')
    .replace(/#(?:[^\s\u0000>+~.:#[\\]|\\.)*\d(?:[^\s\u0000>+~.:#[\\]|\\.)*/g, '')
    .replace(/\.((?:[^\s\u0000>+~.:#[\\]|\\.)+)/g, (cls, name) => (generatedClass(name) ? '' : cls))
    .replace(/\[(?:id|data-[\w-]*id|aria-(?:controls|labelledby|describedby|owns))=["'][^"']*\d[^"']*["']\]/g, '')
    .replace(/\s*([>+~])\s*/g, ' $1 ');
  // Taking a part out can leave "a > > b" or a combinator at either end: what's left is a plain descendant.
  const isComb = (t) => /^[>+~]$/.test(t);
  const out = [];
  for (const tok of cleaned.split(/[ \t\n]+/).filter(Boolean)) {
    if (isComb(tok) && (!out.length || isComb(out.at(-1)))) {
      if (out.length) out.pop();
      continue;
    }
    out.push(tok);
  }
  while (out.length && isComb(out.at(-1))) out.pop();
  return out.join(' ').split(FRAME).map((s) => s.trim()).join(' >>> ').trim();
}

/** A class name a build tool made up, as opposed to one a person chose. */
export function generatedClass(name) {
  return name.includes('\\') // Tailwind md\:flex, w-\[10px\]
    || /^(sc|css|jsx|emotion|svelte)-[\w-]{4,}$/.test(name)
    || /^[A-Za-z][\w-]*__[\w-]+___?[A-Za-z0-9_-]{5}$/.test(name) // CSS modules
    || /^[A-Za-z]\w*_[A-Za-z0-9]{5,}$/.test(name)
    || (/-[a-z0-9]{5,10}$/.test(name) && /\d[a-z0-9]*$/.test(name.slice(name.lastIndexOf('-'))));
}

/** Emails, phone numbers and card-like numbers out of an HTML snippet, then cut to length. */
export function scrub(html, max = 600) {
  const s = String(html ?? '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
    .replace(/\+?\d[\d ()-]{8,}\d/g, '[phone]');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The same bug in the same component on the same page type: one id across pages and scans. */
export function fingerprint({ rule, pageType, selector, structure }) {
  return createHash('sha1').update([rule, pageType ?? '', normaliseSelector(selector), structure ?? ''].join('|')).digest('hex').slice(0, 20);
}

/**
 * The same bug in the same component on any page type: a shared header or
 * footer is one issue site-wide, not one per page type. Issues group by this.
 */
export function component({ rule, selector, structure }) {
  return fingerprint({ rule, pageType: '*', selector, structure });
}

/**
 * Each rule's outcome on this page: failed beats needs review beats passed
 * beats not applicable (a rule can pass on some elements and fail on others).
 */
export function ruleOutcomes(results) {
  // "looked": a hint rule that ran and found nothing to flag. Not a pass: grading ignores it.
  const order = { fail: 4, review: 3, pass: 2, na: 1, looked: 0 };
  const out = new Map();
  const add = (list, outcome) => {
    for (const r of list ?? []) {
      const prev = out.get(r.id);
      if (!prev || order[outcome] > order[prev.outcome]) {
        out.set(r.id, { id: r.id, outcome, impact: r.impact ?? prev?.impact ?? null, criteria: criteriaOf(r.tags) });
      }
    }
  };
  add(results.looked, 'looked');
  add(results.inapplicable, 'na');
  add(results.passes, 'pass');
  add(results.incomplete, 'review');
  add(results.violations, 'fail');
  return [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** The selector for a node: axe gives a list for elements inside iframes and shadow roots; joined for display. */
export function selectorOf(node) {
  const t = node?.target ?? [];
  return t.map((p) => (Array.isArray(p) ? p.join(' >>> ') : String(p))).join(' >>> ');
}

/** What the page scan noted for the app (cross-page summary, step times), as JSON; the longest lists go first when it's too big. */
export const MAX_SIGNALS = 60000;
export function signalsJson(signals) {
  if (!signals) return '';
  let json = JSON.stringify(signals);
  if (json.length > MAX_SIGNALS && signals.page) json = JSON.stringify({ ...signals, page: { ...signals.page, names: signals.page.names.slice(0, 40) } });
  if (json.length > MAX_SIGNALS) json = JSON.stringify({ ...signals, page: null });
  return json;
}

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** ClickHouse rows for one page scan. `results` is axe's output with a `structure` added to each node. */
export function toA11yRows(job, results, { error = '', ms = 0, finalUrl = null } = {}) {
  const runAt = now();
  const url = finalUrl || job.url;
  let path = '/';
  try { path = new URL(url).pathname || '/'; } catch {}
  const base = { site_id: job.site_id, task_id: job.task_id, run_at: runAt, url, path, page_type: job.page_type ?? '', device: job.device };
  if (!results) {
    return { scan: { ...base, axe_version: AXE_VERSION, rules: '[]', violations: 0, incomplete: 0, error: String(error).slice(0, 1000), ms, signals: '' }, instances: [], shots: [], readouts: [] };
  }

  const instances = [];
  const shots = [];
  const push = (rule, kind) => {
    for (const node of (rule.nodes ?? []).slice(0, MAX_NODES_PER_RULE)) {
      if (instances.length >= MAX_INSTANCES) return;
      const selector = selectorOf(node);
      const fp = fingerprint({ rule: rule.id, pageType: job.page_type, selector, structure: node.structure });
      const comp = component({ rule: rule.id, selector, structure: node.structure });
      if (node.shot && kind === 'fail') shots.push({ site_id: job.site_id, task_id: job.task_id, run_at: runAt, url, device: job.device, fingerprint: fp, component: comp, image: node.shot });
      instances.push({
        ...base,
        fingerprint: fp,
        component: comp,
        state: String(node.state ?? ''),
        rule: rule.id,
        kind,
        impact: node.impact ?? rule.impact ?? 'minor',
        criteria: criteriaOf(rule.tags),
        selector: selector.slice(0, 1000),
        html: scrub(node.html),
        summary: scrub(node.failureSummary ?? '', 800),
        help: String(rule.help ?? '').slice(0, 300),
        help_url: String(rule.helpUrl ?? '').slice(0, 300),
      });
    }
  };
  for (const r of results.violations ?? []) push(r, 'fail');
  for (const r of results.incomplete ?? []) push(r, 'review');

  return {
    scan: {
      ...base,
      axe_version: results.testEngine?.version ?? AXE_VERSION,
      rules: JSON.stringify(ruleOutcomes(results)),
      violations: instances.filter((i) => i.kind === 'fail').length,
      incomplete: instances.filter((i) => i.kind === 'review').length,
      error: String(error).slice(0, 1000),
      ms,
      signals: signalsJson(results.signals),
    },
    instances,
    shots,
    readouts: results.readout?.length
      ? [{ site_id: job.site_id, task_id: job.task_id, run_at: runAt, url, device: job.device, lines: results.readout }]
      : [],
  };
}

/**
 * Run in the page: axe, then a structural hash for every reported element
 * (its tag, role, three ancestors and attribute names, not values), so the
 * same component matches across pages even when its text differs.
 */
/* c8 ignore start */
async function inPage({ tags, maxNodes, best = {} }) {
  // css-orientation-lock (1.3.4) is experimental in axe, so off unless asked for.
  const results = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, rules: { 'css-orientation-lock': { enabled: true } }, resultTypes: ['violations', 'incomplete'] });
  const looked = [];
  if (Object.keys(best).length) {
    // Best-practice rules: what they find is for a person to judge, under the criterion it bears on.
    const bp = await window.axe.run(document, { runOnly: { type: 'rule', values: Object.keys(best) }, resultTypes: ['violations', 'incomplete'] });
    const withTag = (r) => ({ ...r, tags: [...r.tags, best[r.id]] });
    results.incomplete.push(...bp.violations.map(withTag), ...bp.incomplete.map(withTag));
    // Nothing found is not a pass: they look, they don't judge.
    looked.push(...bp.passes.map(withTag));
  }
  const find = (target) => {
    let root = document;
    let el = null;
    for (const part of target ?? []) {
      if (Array.isArray(part)) return null; // shadow DOM: no structure, the selector alone
      el = root.querySelector(part);
      if (!el) return null;
      root = el.contentDocument ?? el.shadowRoot ?? el;
    }
    return el;
  };
  const structure = (el) => {
    if (!el) return '';
    const up = [];
    for (let p = el.parentElement; p && up.length < 3; p = p.parentElement) up.push(p.tagName.toLowerCase());
    const attrs = [...el.attributes].map((a) => a.name).filter((n) => n !== 'style').sort();
    return [el.tagName.toLowerCase(), el.getAttribute('role') ?? '', up.join('<'), attrs.join(',')].join('|');
  };
  for (const list of [results.violations, results.incomplete]) {
    for (const rule of list) {
      rule.nodes = rule.nodes.slice(0, maxNodes).map((n) => {
        let s = '';
        try { s = structure(find(n.target)); } catch {}
        return { html: n.html, target: n.target, impact: n.impact, failureSummary: n.failureSummary, structure: s };
      });
    }
  }
  // Passed and not-applicable rules: ids and tags only, for coverage.
  const slim = (l) => l.map((r) => ({ id: r.id, tags: r.tags, impact: r.impact }));
  return { testEngine: results.testEngine, violations: results.violations, incomplete: results.incomplete, passes: slim(results.passes), inapplicable: slim(results.inapplicable), looked: slim(looked) };
}
/* c8 ignore stop */

/**
 * Chat widgets and ad networks, blocked during scans: they load late and at
 * random, move the page about and differ run to run, and they aren't the
 * site's own pages. Each scan records which it blocked (signals.quieted).
 */
export const NOISE_HOSTS = [
  // Chat
  'intercom.io', 'intercomcdn.com', 'drift.com', 'driftt.com', 'zdassets.com', 'zopim.com', 'livechatinc.com', 'tawk.to', 'crisp.chat',
  'usemessages.com', 'freshchat.com', 'tidio.co', 'tidiochat.com', 'olark.com', 'gorgias.chat', 'smooch.io', 'liveperson.net', 'lpsnmedia.net',
  // Ads
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'amazon-adsystem.com', 'criteo.com', 'criteo.net',
  'taboola.com', 'outbrain.com', 'rubiconproject.com', 'pubmatic.com', 'adnxs.com', 'casalemedia.com', 'openx.net', 'teads.tv', 'moatads.com',
];
export const isNoise = (host) => NOISE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

/** The guard, also failing requests to NOISE_HOSTS (never the page being scanned) and noting their hosts in `quieted`. */
export function quietGuard(guard, url) {
  let own = '';
  try { own = new URL(url).hostname; } catch {}
  const quieted = new Set();
  return Object.assign(Object.create(guard), {
    quieted,
    async decide(u, type = '') {
      let host = '';
      try { host = new URL(u).hostname.toLowerCase(); } catch {}
      if (host && host !== own && isNoise(host)) { quieted.add(host); return { blocked: true, reason: 'chat or ads', host }; }
      return guard.decide(u, type);
    },
  });
}

/**
 * Hold the page still, so two runs see the same thing: animations jump to
 * their end (endless ones pause), playing videos pause (marked, so the media
 * check still knows they played) and the page is told it's hidden, which stops
 * most auto-advancing carousels. Checks that need motion (reduced motion,
 * flashes) reload the page first, which undoes all of this.
 */
/* c8 ignore start */
function steadyInPage() {
  const out = { finished: 0, paused: 0, videos: 0 };
  const paused = [];
  for (const a of document.getAnimations?.() ?? []) {
    try {
      if (a.effect?.getComputedTiming?.().endTime === Infinity) { a.pause(); paused.push(a); } else { a.finish(); out.finished++; }
    } catch {
      try { a.pause(); paused.push(a); } catch {}
    }
  }
  out.paused = paused.length;
  window.__pwPaused = [...(window.__pwPaused ?? []), ...paused];
  for (const v of document.querySelectorAll('video')) if (!v.paused) { v.dataset.pwPlaying = '1'; v.pause(); out.videos++; }
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  } catch {}
  return out;
}

/** Undo steadyInPage for a check that measures motion: endless animations, videos and timers run again. */
function unsteadyInPage() {
  for (const a of window.__pwPaused ?? []) try { a.play(); } catch {}
  window.__pwPaused = [];
  for (const v of document.querySelectorAll('video[data-pw-playing]')) v.play().catch(() => {});
  delete document.hidden;
  delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange'));
}
/* c8 ignore stop */

export async function unsteady(page) {
  await page.evaluate(unsteadyInPage).catch(() => {});
}

/** Run fn with the page moving again (it measures motion), then hold it still. */
export async function moving(page, fn) {
  await unsteady(page);
  try {
    return await fn();
  } finally {
    await steady(page);
  }
}

export async function steady(page) {
  try {
    const r = await page.evaluate(steadyInPage);
    await new Promise((res) => setTimeout(res, 100));
    return r;
  } catch {
    return null;
  }
}

/** Scan one page at one viewport. Returns axe's (trimmed) results and the address the page ended on. */
export async function scanPage(url, device, { auth = null, guard: outer = createGuard(), userAgentMarker = 'PerfWatch-Lab', extras = true, interact = true, flashes: recordFlashes = false, heavy = true, tier = null, log = () => {} } = {}) {
  const guard = quietGuard(outer, url);
  return withPage(async (page) => {
    const prepare = async (p) => {
      await intercept(p, { auth, url, guard });
      await p.setViewport(VIEWPORTS[device] ?? VIEWPORTS.desktop);
      // Phones report 5 touch points; Puppeteer's hasTouch reports 1, and some sites check for more.
      if (device === 'mobile') await (await p.createCDPSession()).send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await p.setUserAgent(`${constants.userAgents[device === 'mobile' ? 'mobile' : 'desktop']} ${userAgentMarker}`);
      // axe goes in through DevTools, which a page's Content-Security-Policy doesn't block, but its own scripts would be.
      await p.setBypassCSP(true);
      return p;
    };
    await prepare(page);
    // Another tab set up the same way (other tabs are guarded too): reduced motion measures there. In a window of its
    // own, opened in the background: a new tab in this window would put the scanned page behind it, and a page that
    // isn't in front draws no frames, so screenshots wait and focus goes.
    const openTab = async () => prepare(await page.browser().newPage({ type: 'window', background: true }));
    let res;
    try {
      res = await page.goto(url, { waitUntil: 'networkidle2', timeout: LOAD_TIMEOUT });
    } catch (e) {
      throw new Error(blockedMessage(guard) || e.message);
    }
    if (guard.blocked.some((b) => b.type === 'Document')) throw new Error(blockedMessage(guard));
    if (!res) throw new Error('The page did not answer');
    if (res.status() >= 400) throw new Error(`The page answered ${res.status()}`);
    const settled = await settle(page);
    const still = await steady(page);
    await page.evaluate(axe());
    const runAxe = () => page.evaluate(inPage, { tags: TAGS, maxNodes: MAX_NODES_PER_RULE, best: BEST_PRACTICE });
    const results = await runAxe();
    // What the page took the device to be: a desktop with a mouse, or a phone with touch.
    const input = await page.evaluate(() => ({ hover: matchMedia('(hover: hover)').matches, fine: matchMedia('(pointer: fine)').matches, touch: navigator.maxTouchPoints })).catch(() => null);
    results.signals = { ...results.signals, settled, steady: still, input };
    const finalUrl = page.url();
    if (extras) await runExtras(page, device, results, runAxe, log, { interact, flashes: recordFlashes, tier: tierOf({ tier, heavy }), url: finalUrl, openTab });
    if (guard.quieted.size) results.signals.quieted = [...guard.quieted].sort().slice(0, 20);
    return { results, finalUrl };
  }, { guard, flags: MOUSE_FLAGS });
}

/**
 * How much of a page a scan checks. The app picks one per page from its place
 * among the pages of its type (Scans::tierFor):
 * - full: everything, on the first two pages of each type.
 * - standard: not hover, key shortcuts or reduced motion (slow, and the same on every page of a template).
 * - light: also not page states (menus and drawers opened), changing controls, form errors,
 *   pictures of failing elements, orientation or flashes. What's left checks the page's own
 *   content (axe, text, headings, keyboard, contrast, reflow, the screen reader view)
 *   and still records the page summary the checks across pages use. About half a standard page's time.
 */
export const TIERS = ['full', 'standard', 'light'];

/** A job's tier; jobs queued before tiers had only `heavy`. */
export function tierOf({ tier, heavy } = {}) {
  return TIERS.includes(tier) ? tier : heavy === false ? 'standard' : 'full';
}

/** Each check's time limit; one that runs over is logged as skipped and the rest go on. */
export const STEP_MS = 20000;

/**
 * The checks axe can't do, each on its own so one going wrong only loses
 * that check (its rule then has no outcome: "not tested", not a pass).
 * Both: what a screen reader would say (first, while the page is as it
 * loaded), status messages, video and audio, large targets, a summary of the
 * page for the checks the app makes across pages (navigation, names, help),
 * then page states (menu open, cookie banner answered) while noting text
 * that appears.
 * Desktop: sign-in fields, a keyboard walk (focus, on-focus), label in name, autocomplete
 * values, clickable elements the keyboard can't reach, content on
 * hover, the text checks (headings, abbreviations, reading level, layout,
 * language, reading order), text spacing, then (not light pages) the page
 * zoomed to 200% and links told apart only by colour, pictures of failing elements, changing controls (when
 * the site allows it: `interact`), disclosures, tabs and dialogs used with keys (not light pages),
 * then reduced motion (measured in a tab of its own from the start; without one, a reload here).
 * Then (desktop) form errors when interaction is allowed, a reload if forms
 * were submitted, single-key shortcuts, pointer and motion listeners,
 * gestures (both devices) and non-text contrast. Last, flashes, when the
 * site has asked for them and something moved or there's media.
 * Mobile: orientation, then reflow at 320px.
 * How much of that runs is the page's `tier` (see TIERS): the slow checks look
 * at what a template does, so a scan doesn't repeat them on every page of a type.
 */
export async function runExtras(page, device, results, runAxe, log = () => {}, { interact = true, flashes: recordFlashes = false, heavy = true, tier = null, url = page.url(), stepMs = STEP_MS, openTab = null } = {}) {
  const ctx = { url };
  tier = tierOf({ tier, heavy });
  const slow = (step) => (tier === 'full' ? [step] : []);
  // Reduced motion loads the page in another tab from the start, while the checks below use this one.
  const motion = device !== 'mobile' && tier === 'full' && openTab ? motionInTabs(openTab, url) : null;
  motion?.catch(() => {}); // its step reports the error
  // Not on light pages: what a template does when it's used, which earlier pages of the type have shown.
  const used = (...s) => (tier === 'light' ? [] : s);
  results.looked ??= [];
  const first = [
    ['screen reader', async () => { results.readout = await screenReader(page); }],
    ['status messages', () => statusAtLoad(page, ctx)],
    ['media', () => media(page, results)],
    ['target size (enhanced)', () => targetSizeEnhanced(page, results)],
    ['page summary', () => pageSummary(page, results)],
    // Before anything opens menus or outlines elements: text axe couldn't judge, measured from pixels.
    // It tells text over moving backgrounds (left to a person) from still ones, so it sees the page move.
    ['contrast over images', () => moving(page, () => contrastPixels(page, results))],
  ];
  // On light pages only the recorder starts (status messages need it): no menus or drawers opened.
  const states = ['page states', async () => { await startRecorder(page); if (tier !== 'light') await pageStates(page, results, runAxe); }];
  const collect = ['status messages (what appeared)', () => statusCollect(page, results, ctx)];
  // After forms were submitted (empty, nothing sent), start again from the page as it loads.
  const reload = ['reload', async () => { if (ctx.reload) { await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 }); await steady(page); } }];
  const swipes = ['gestures', () => gestures(page, results)];
  const steps = device === 'mobile'
    ? [...first, states, collect, swipes, ...used(['orientation', () => orientation(page, results, VIEWPORTS.mobile)]), ['reflow', () => reflow(page, results)]]
    : [...first, ['sign-in', () => auth(page, results)], ['keyboard', () => keyboardWalk(page, results, ctx)], ['label in name', () => labelInNameCheck(page, results)], ['autocomplete', () => autocompletePurpose(page, results)], ['clickable', () => clickables(page, results)], ...slow(['hover', () => hoverContent(page, results)]),
      ['text', () => textChecks(page, results)], ['text spacing', () => textSpacing(page, results)], ...used(['resize text', () => resizeText(page, results)], ['colour only', () => colourOnly(page, results)]),
      ...used(['screenshots', () => screenshots(page, results)]), states,
      ...(interact ? used(['changing controls', () => onInput(page, results, ctx)], ['form errors', () => formErrors(page, results, ctx)]) : []), collect, ...used(['widget keys', () => widgetKeys(page, results)], ['dialogs', () => dialogs(page, results, ctx)]), ...used(reload),
      ...slow(['key shortcuts', () => keyShortcuts(page, results)]), ['pointer and motion', () => pointerAndMotion(page, results)], swipes,
      ['non-text contrast', () => nonText(page, results, ctx)],
      // It measures the page's motion, so on a fresh load: a held-still page doesn't move, and starting it again doesn't
      // bring back everything (Spiegel). In a scan that's a tab of its own, started with the checks; else a reload here.
      ...slow(['reduced motion', motion
        ? async () => judgeMotion(results, await motion)
        : async () => { await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 }); await reducedMotion(page, results, ctx); }]),
      ...(recordFlashes && tier !== 'light' ? [['flashes', async () => {
        // Only where something moved or there's video or audio: it's the slowest check.
        const media = (results.incomplete ?? []).some((r) => r.id === 'pw-media');
        if (results.signals.motion || media) await flashes(page, results, ctx);
        else results.signals.flashes = 'nothing moved and no media: not recorded';
      }]] : [])];
  results.signals = { ...results.signals, interact, flashes: recordFlashes, heavy: tier === 'full', tier, steps: {} };
  for (const [name, fn] of steps) {
    const t0 = Date.now();
    let timer;
    try {
      await Promise.race([fn(), new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(`over ${stepMs / 1000}s`), { timedOut: true })), stepMs); })]);
    } catch (e) {
      log(`a11y ${name} check skipped`, e.message);
      (results.signals.unfinished ??= {})[name] = timedOut(e) ? 'timed out' : String(e.message ?? e).slice(0, 160);
    } finally {
      clearTimeout(timer);
      results.signals.steps[name] = Date.now() - t0;
    }
  }
}

const timedOut = (e) => e?.timedOut === true;

/** Steps that ran over their time limit: a busy page or a slow network, which a second run may not meet. */
export const timedOutSteps = (results) => Object.entries(results?.signals?.unfinished ?? {}).filter(([, why]) => why === 'timed out').map(([name]) => name);

/** A page is scanned again when it didn't load, or when more than this many of its checks ran out of time. */
export const RETRY_TIMEOUTS = 2;

/** Errors a second try won't change: the page refused, or the guard blocked it. */
const FINAL = /answered 4\d\d|Blocked:|private address|not allowed/i;

export const RETRY_NOTE = 'Result changed between two runs of this page: it failed on one and not on the other, so check it by hand.';

/**
 * Two runs of one page as one result. The run with fewer unfinished checks is
 * the base; rules it has no outcome for (their check didn't finish) come from
 * the other run. A rule that failed on one run and not on the other is never
 * a pass: its failures become "needs review" with RETRY_NOTE.
 */
export function mergeRuns(a, b) {
  const unfinished = (r) => Object.keys(r.signals?.unfinished ?? {}).length;
  const [base, other] = unfinished(a) < unfinished(b) ? [a, b] : [b, a];
  const LISTS = ['violations', 'incomplete', 'passes', 'inapplicable', 'looked'];
  const out = Object.fromEntries(LISTS.map((l) => [l, [...(base[l] ?? [])]]));
  const mine = new Map(ruleOutcomes(base).map((r) => [r.id, r.outcome]));
  const theirs = new Map(ruleOutcomes(other).map((r) => [r.id, r.outcome]));
  const note = (rule) => ({ ...rule, nodes: (rule.nodes ?? []).map((n) => ({ ...n, failureSummary: `${n.failureSummary ? `${n.failureSummary}\n` : ''}${RETRY_NOTE}` })) });
  const changed = [];
  for (const [id, o] of theirs) {
    const m = mine.get(id);
    if (m === undefined) {
      for (const l of LISTS) out[l].push(...(other[l] ?? []).filter((r) => r.id === id));
    } else if ((m === 'fail') !== (o === 'fail')) {
      changed.push(id);
      const failed = (m === 'fail' ? base : other).violations.filter((r) => r.id === id).map(note);
      for (const l of LISTS) out[l] = out[l].filter((r) => r.id !== id);
      out.incomplete.push(...failed);
    }
  }
  const left = Object.fromEntries(Object.entries(base.signals?.unfinished ?? {}).filter(([name]) => name in (other.signals?.unfinished ?? {})));
  return {
    ...base,
    ...out,
    readout: base.readout?.length ? base.readout : other.readout,
    signals: { ...other.signals, ...base.signals, unfinished: Object.keys(left).length ? left : undefined, retried: { changed } },
  };
}

/** A queued scan job → rows. Never throws: a failed page is a row with its error. A page that fails to load, or whose checks time out, is scanned once more. */
export async function handleA11y(job, scan = scanPage, { log = () => {}, retryDelay = 3000 } = {}) {
  const t0 = Date.now();
  const once = async () => {
    try {
      return await scan(job.url, job.device, { auth: job.auth ?? null, interact: job.interact !== false, flashes: job.flashes === true, tier: tierOf(job), log });
    } catch (e) {
      return { error: e.message || 'Scan failed' };
    }
  };
  const first = await once();
  const slow = first.error ? [] : timedOutSteps(first.results);
  const again = first.error ? !FINAL.test(first.error) : slow.length > RETRY_TIMEOUTS;
  if (!again) return first.error ? toA11yRows(job, null, { error: first.error, ms: Date.now() - t0 }) : toA11yRows(job, first.results, { ms: Date.now() - t0, finalUrl: first.finalUrl });
  const why = first.error ?? `${slow.length} checks ran out of time (${slow.join(', ')})`;
  log('a11y scanning again', job.device, job.url, why);
  if (retryDelay) await new Promise((r) => setTimeout(r, retryDelay));
  const second = await once();
  if (second.error && first.error) return toA11yRows(job, null, { error: second.error, ms: Date.now() - t0 });
  const retried = { why: String(why).slice(0, 300) };
  if (first.error || second.error) {
    const ok = first.error ? second : first;
    ok.results.signals = { ...ok.results.signals, retried: { ...retried, ...(second.error ? { again: second.error.slice(0, 300) } : {}) } };
    return toA11yRows(job, ok.results, { ms: Date.now() - t0, finalUrl: ok.finalUrl });
  }
  const results = mergeRuns(first.results, second.results);
  results.signals.retried = { ...retried, ...results.signals.retried };
  return toA11yRows(job, results, { ms: Date.now() - t0, finalUrl: second.finalUrl ?? first.finalUrl });
}
