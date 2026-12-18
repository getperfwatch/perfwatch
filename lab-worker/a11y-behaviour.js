// How a page behaves, checked in a real browser: status messages and
// whether they'd be announced (4.1.3), content on hover (1.4.13), what
// happens on focus (in the keyboard walk) and on changing a control (3.2.2),
// orientation (1.3.4), large targets (2.5.5), reduced motion (2.3.3),
// signing in (3.3.8, 3.3.9) and whether there's video or audio at all (1.2.x).
//
// Anything that changes a control runs inside guarded(): every request it
// starts is blocked, so nothing is sent to the site. Controls in checkout,
// basket, payment and account forms are never touched, and nothing is typed.
import { dedupe, guarded, installHelpers, listeners, place, settle } from './a11y-checks.js';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/* c8 ignore start */
// ---- In the page. Each function is sent to the browser on its own, so helpers live inside. ----

/** Visible elements that look like messages, and basket counts, that aren't in a live region. */
function statusState() {
  const pw = window.__pw;
  const LIVE = '[aria-live]:not([aria-live="off"]), [role=status], [role=alert], [role=log], [role=progressbar], [role=marquee], [role=timer], output';
  const live = (el) => !!el.closest(LIVE) || !!el.querySelector(LIVE);
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true);
  };
  const away = (el) => el.closest('nav, [role=navigation], [role=dialog], [aria-modal="true"], [role=menu], [role=tooltip], [hidden], [aria-hidden="true"], [id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i]');
  const name = (el) => `${el.id} ${typeof el.className === 'string' ? el.className : ''}`;
  const word = /(^|[-_\s])(alerts?|toasts?|flash(es)?|notices?|messages?|snackbar|notifications?|errors?|success)($|[-_\s])/i;
  const banner = /(^|[-_\s])banner($|[-_\s])/i;
  const texty = /\b(added to|removed from|\d+ (results?|items?|products?)|in stock|out of stock|saved|updated|has been)\b/i;
  const count = /^\s*\d[\d,]*\s+(results?|items?|products?)\b|^\s*(in stock|out of stock|only \d+ left)\b/i;
  const fail = [];
  const review = [];
  const flagged = [];
  for (const el of document.body.querySelectorAll('div, p, span, section, aside, li, strong, small')) {
    if (review.length >= 10) break;
    const n = name(el);
    const isWord = word.test(n);
    const text = (el.innerText ?? '').trim();
    if (text.length < 2 || text.length > 200) continue;
    const kind = isWord || (banner.test(n) && texty.test(text)) ? 'message'
      : (el.children.length === 0 && text.length < 60 && count.test(text)) ? 'count' : null;
    if (!kind) continue;
    if (flagged.some((f) => f.contains(el))) continue;
    if (!shown(el) || live(el) || away(el) || el.querySelector('input, select, textarea, h1, h2, h3, nav, form, img, video')) continue;
    flagged.push(el);
    review.push(pw.describe(el, kind === 'count'
      ? `"${text.slice(0, 60)}" looks like a count or stock message that changes as people filter or pick options, and it isn’t in a live region, so screen readers won’t announce the change.`
      : `"${text.slice(0, 80)}" looks like a status message, and it isn’t in a live region (role="status", role="alert" or aria-live), so screen readers won’t announce it.`));
  }
  // The basket count: a short number in or next to a link or button about the cart, basket or bag.
  const cartish = /(^|[^a-z])(cart|basket|bag|minicart|mini-cart|trolley)([^a-z]|$)/i;
  const polite = document.querySelector('[aria-live="polite"], [aria-live="assertive"], [role=status], [role=log], [role=alert], output');
  for (const t of document.querySelectorAll('a[href], button, [role=button]')) {
    if (!cartish.test(`${t.getAttribute('href') ?? ''} ${name(t)} ${t.getAttribute('aria-label') ?? ''}`)) continue;
    const near = [...t.querySelectorAll('*'), ...(t.parentElement ? t.parentElement.children : [])];
    const c = near.find((e) => e !== t && e.children.length === 0 && /^\(?\d{1,3}\)?$/.test((e.textContent ?? '').trim()));
    if (!c || live(c) || polite) continue;
    review.push(pw.describe(c, 'This looks like the basket count. It isn’t in a live region and the page has none, so when something is added to the basket, screen reader users aren’t told.'));
    break;
  }
  return { fail, review };
}

/**
 * Records text that appears while the scan interacts with the page (menus,
 * the cookie banner, changing filters). Text that appears without focus
 * moving to it needs a live region to be announced; a live region added at
 * the same moment as its text is often missed too.
 */
function recorder(action) {
  const pw = window.__pw;
  if (action === 'stop') {
    pw.rec?.observer.disconnect();
    const found = pw.rec?.found ?? [];
    pw.rec = null;
    return found;
  }
  if (pw.rec) return [];
  const LIVE = '[aria-live]:not([aria-live="off"]), [role=status], [role=alert], [role=log], [role=progressbar], [role=marquee], [role=timer], output';
  const away = 'nav, [role=navigation], [role=dialog], [aria-modal="true"], [role=menu], [role=listbox], [role=tooltip], [hidden], [aria-hidden="true"], script, style, template, svg, #__pw_spacing';
  const MESSAGE = /\b(added to|removed from|\d+ (results?|items?|products?)|results?|in stock|out of stock|saved|updated|has been|error|success|failed|invalid|required|loading|no matches)\b/i;
  const rec = { found: [], keys: new Set() };
  const check = (el, together) => {
    if (!el.isConnected || rec.found.length >= 15 || el.closest(away)) return;
    const text = (el.innerText ?? '').trim();
    if (text.length < 2 || text.length > 160) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (el.querySelectorAll('a[href], input, select, textarea').length > 1) return; // a menu or content, not a message
    const a = document.activeElement;
    if (a && a !== document.body && (el.contains(a) || a.contains(el))) return; // focus went to it
    // A control just changed and this is the region it sits in (or says it controls) re-rendering: the result
    // in place, where people already are, not a message. Text that reads like a message is still noted.
    const cause = pw.cause;
    if (cause && performance.now() - cause.at < 2500 && !MESSAGE.test(text)) {
      const box = cause.box?.isConnected ? cause.box : (cause.boxPath ? document.querySelector(cause.boxPath) : null);
      if ((box && box.contains(el)) || cause.controls.some((c) => c.isConnected && c.contains(el)) || (cause.el.isConnected && el.contains(cause.el))) return;
    }
    const region = el.closest(LIVE);
    let why = null;
    if (!region) why = `"${text.slice(0, 80)}" appeared while the scan used the page, without focus moving to it, and it isn’t in a live region, so screen readers won’t announce it.`;
    else if (together) why = `"${text.slice(0, 80)}" appeared in a live region that was added to the page at the same moment, which screen readers often miss. Put the empty live region in the page first, then add the text.`;
    if (!why) return;
    const k = pw.cssPath(el);
    if (rec.keys.has(k)) return;
    rec.keys.add(k);
    rec.found.push({ ...pw.describe(el, why), state: 'while the scan used the page' });
  };
  rec.observer = new MutationObserver((list) => {
    for (const m of list) {
      const added = m.type === 'characterData' ? [m.target.parentElement] : [...m.addedNodes].map((n) => (n.nodeType === 3 ? n.parentElement : n));
      for (const el of added) {
        if (!(el instanceof Element)) continue;
        // The live region came with the text when the added element is or holds it.
        const together = m.type === 'childList' && (el.matches(LIVE) || !!el.querySelector(LIVE)) && [...m.addedNodes].includes(el);
        const target = together ? (el.matches(LIVE) ? el : el.querySelector(LIVE)) : el;
        setTimeout(() => check(target, together), 150);
      }
    }
  });
  rec.observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  pw.rec = rec;
  return [];
}

/** Elements that may show something on hover or focus: tooltips, described-by popups, :hover rules, hover listeners. */
function hoverTriggers(listenerPaths) {
  const pw = window.__pw;
  const out = new Set();
  // Look-alikes (every link in a menu, every card in a grid) almost always behave the same: two of each is enough, and hovering is slow.
  // Not one: two tooltips built alike can still be wired differently (a11y-shop.html's #jsTip and #timedTip).
  const kinds = new Map();
  const add = (el) => {
    if (!(el instanceof Element) || out.size >= 12 || out.has(el)) return;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || el.closest('[aria-hidden="true"], [inert]')) return;
    const kind = `${pw.structure(el)}|${[...el.classList].sort().join('.')}`;
    if ((kinds.get(kind) ?? 0) >= 2) return;
    if (el.matches('[title]') && !el.matches('[aria-describedby], [data-tooltip], [data-tip], [data-toggle=tooltip], [data-bs-toggle=tooltip], [data-tippy-content]')) {
      // A native title tooltip is the browser's, not the site's.
      if (!listenerPaths.includes(pw.cssPath(el))) return;
    }
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    out.add(el);
  };
  for (const el of document.querySelectorAll('[data-tooltip], [data-tip], [data-toggle=tooltip], [data-bs-toggle=tooltip], [data-tippy-content], [aria-describedby]')) {
    if (el.matches('[aria-describedby]') && !el.matches('[data-tooltip], [data-tip], [data-toggle=tooltip], [data-bs-toggle=tooltip], [data-tippy-content]')) {
      const d = document.getElementById(el.getAttribute('aria-describedby').split(/\s+/)[0]);
      if (!d || d.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue; // already visible: help text, not a popup
    }
    add(el);
  }
  // CSS: "a:hover .b { display: block }" and the like show .b when hovering a.
  const rules = [];
  const walk = (list) => {
    for (const r of list) {
      if (rules.length > 3000) return;
      if (r.cssRules && !r.selectorText) walk(r.cssRules);
      else if (r.selectorText) rules.push(r);
    }
  };
  for (const sh of document.styleSheets) {
    try { walk(sh.cssRules); } catch {} // another origin's stylesheet
  }
  for (const r of rules) {
    if (!/:hover|:focus-within/.test(r.selectorText)) continue;
    const st = r.style;
    if (!(st.display && st.display !== 'none') && !(st.visibility === 'visible') && !(st.opacity && parseFloat(st.opacity) > 0)) continue;
    for (const sel of r.selectorText.split(',')) {
      const m = /^(.*?(?::hover|:focus-within)[^\s>+~]*)\s*[\s>+~]\s*\S/.exec(sel.trim());
      if (!m) continue; // the hovered element itself changing, not something else appearing
      try {
        for (const el of document.querySelectorAll(m[1].replace(/:hover|:focus-within/g, '') || '*')) add(el);
      } catch {}
    }
  }
  for (const p of listenerPaths) {
    try { add(document.querySelector(p)); } catch {}
  }
  return [...out].slice(0, 12).map((el) => pw.cssPath(el));
}

/** Remember which elements are visible now, so what appears next can be found. */
function markVisible() {
  const pw = window.__pw;
  pw.vis = new WeakSet();
  for (const el of document.body.querySelectorAll('*')) if (el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) pw.vis.add(el);
  return null;
}

/** The biggest element that became visible since markVisible, near the trigger, or null. */
function appeared(triggerPath) {
  const pw = window.__pw;
  const t = document.querySelector(triggerPath);
  if (!t) return null;
  const tr = t.getBoundingClientRect();
  let best = null;
  let area = 0;
  for (const el of document.body.querySelectorAll('*')) {
    if (pw.vis.has(el) || el === t || el.contains(t) || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    if (el.parentElement && !pw.vis.has(el.parentElement) && el.parentElement !== t && !el.parentElement.contains(t)) continue; // only the outermost
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || !(el.innerText ?? '').trim() && !el.querySelector('img, svg')) continue;
    const gap = Math.max(0, r.left - tr.right, tr.left - r.right, r.top - tr.bottom, tr.top - r.bottom);
    if (gap > 200) continue; // something else on the page changed (a carousel), not this popup
    if (r.width * r.height > area) { area = r.width * r.height; best = el; }
  }
  if (!best) return null;
  best.dataset.pwPopup = '1';
  return '[data-pw-popup="1"]';
}

function boxOf(path) {
  const el = document.querySelector(path);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom, shown: r.width > 0 && r.height > 0 && (el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true) };
}

/** Scroll the element into view: null if it's gone, else whether the page moved. */
function intoView(path) {
  const el = document.querySelector(path);
  if (!el) return null;
  const [x, y] = [scrollX, scrollY];
  el.scrollIntoView({ block: 'center', inline: 'center' });
  return scrollX !== x || scrollY !== y;
}

function focusPath(path, on) {
  const el = document.querySelector(path);
  if (!el) return false;
  if (on) el.focus?.();
  else el.blur?.();
  return document.activeElement === el;
}

function unmarkPopup() {
  for (const e of document.querySelectorAll('[data-pw-popup]')) delete e.dataset.pwPopup;
  return null;
}

function describeAt(path, why) {
  const el = document.querySelector(path);
  return el ? window.__pw.describe(el, why) : null;
}

/**
 * Selects, checkboxes and radio groups that are safe to change: not in a
 * basket, checkout, payment, account or sign-up form, not quantity or
 * consent controls, and not on a checkout page at all.
 */
function inputControls() {
  const pw = window.__pw;
  if (/checkout|payment|basket|\/cart\b|\/order/i.test(location.pathname)) return [];
  const denyForm = /cart|checkout|basket|order|payment|account|logout|log-out|signout|login|signin|register|subscribe|newsletter|password/i;
  const denyField = /qty|quantity|payment|card|password|consent|terms|gdpr|newsletter|subscribe|remember/i;
  const out = [];
  const groups = new Set();
  for (const el of document.querySelectorAll('select, input[type=checkbox], input[type=radio]')) {
    if (out.length >= 10) break;
    if (el.disabled || el.closest('[aria-hidden="true"], [inert], [hidden], [role=dialog], [id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i]')) continue;
    const f = el.form;
    if (f && denyForm.test(`${f.getAttribute('action') ?? ''} ${f.id} ${f.className}`)) continue;
    if (denyField.test(`${el.name} ${el.id} ${typeof el.className === 'string' ? el.className : ''}`)) continue;
    // Visible itself or through its label (styled checkboxes hide the input).
    const lab = el.labels?.[0];
    const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.checkVisibility?.({ visibilityProperty: true });
    if (!vis(el) && !vis(lab)) continue;
    if (el.type === 'radio') {
      const key = `${f ? pw.cssPath(f) : ''}|${el.name}`;
      if (!el.name || groups.has(key)) continue;
      groups.add(key);
    }
    if (el.tagName === 'SELECT' && el.options.length < 2) continue;
    // Look-alike boxes (a list of filters) behave the same: one of each is tried. Selects each do their own thing.
    const like = el.tagName === 'SELECT' ? pw.cssPath(el) : `${el.type}|${f ? pw.cssPath(f) : ''}|${pw.structure(el)}`;
    out.push({ path: pw.cssPath(el), kind: el.tagName === 'SELECT' ? 'select' : el.type, like });
  }
  return out;
}

/** Note form submits (and stop them) and keep the main content's text, to see what a change does. */
export function inputWatch(on) {
  const pw = window.__pw;
  if (!on) {
    if (pw.trap) {
      HTMLFormElement.prototype.submit = pw.trap.submit;
      HTMLFormElement.prototype.requestSubmit = pw.trap.requestSubmit;
      document.removeEventListener('submit', pw.trap.onSubmit, true);
      pw.trap = null;
    }
    return null;
  }
  const trap = { submits: 0, submit: HTMLFormElement.prototype.submit, requestSubmit: HTMLFormElement.prototype.requestSubmit };
  trap.onSubmit = (e) => { trap.submits++; e.preventDefault(); };
  HTMLFormElement.prototype.submit = function submit() { trap.submits++; };
  HTMLFormElement.prototype.requestSubmit = function requestSubmit() { trap.submits++; };
  document.addEventListener('submit', trap.onSubmit, true);
  pw.trap = trap;
  return null;
}

function snapshotContent() {
  const m = document.querySelector('main, [role=main]') ?? document.body;
  window.__pw.lines = (m.innerText ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3000);
  return window.__pw.trap?.submits ?? 0;
}

/** How much of the main content's text changed since snapshotContent, 0 to 1, and how many submits were tried. */
function contentChange() {
  const before = window.__pw.lines ?? [];
  const m = document.querySelector('main, [role=main]') ?? document.body;
  const after = (m.innerText ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3000);
  const left = new Map();
  for (const l of before) left.set(l, (left.get(l) ?? 0) + 1);
  let same = 0;
  for (const l of after) {
    const n = left.get(l) ?? 0;
    if (n > 0) { same++; left.set(l, n - 1); }
  }
  const total = Math.max(before.length, after.length);
  return { changed: total ? 1 - same / total : 0, submits: window.__pw.trap?.submits ?? 0 };
}

/** Change a control to its next value (or put it back), firing the events a person's change would. */
function changeControl(path, kind, back) {
  const el = document.querySelector(path);
  if (!el) return null;
  // What changes next is this control's doing: the recorder leaves alone a re-render of the region the control is in.
  const box = el.closest('form, fieldset, section, article, aside, dialog, [role=region], [role=tabpanel], [role=dialog], [role=group]');
  const controls = (el.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)).filter(Boolean);
  window.__pw.cause = { el, box, boxPath: box ? window.__pw.cssPath(box) : null, controls, at: performance.now() };
  if (kind === 'select') {
    if (back) {
      el.selectedIndex = back.index;
    } else {
      const from = el.selectedIndex;
      let i = from;
      do { i = (i + 1) % el.options.length; } while (i !== from && el.options[i].disabled);
      if (i === from) return null;
      el.selectedIndex = i;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { index: from };
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return {};
  }
  if (kind === 'checkbox') {
    el.click();
    return {};
  }
  // A radio group: pick another one, then go back to the one that was checked.
  const group = [...document.querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)].filter((r) => r.form === el.form && !r.disabled);
  if (back) {
    const was = back.index >= 0 ? group[back.index] : null;
    if (was) was.click();
    else for (const r of group) r.checked = false;
    return {};
  }
  const from = group.findIndex((r) => r.checked);
  const next = group.find((r, i) => i !== from);
  if (!next) return null;
  next.click();
  return { index: from };
}

/** On a phone screen: content rotated by a transform, the page hidden, or a "rotate your device" message. */
function orientationState(which) {
  const pw = window.__pw;
  const out = [];
  const main = document.querySelector('main, [role=main]');
  for (const el of [document.body, main].filter(Boolean)) {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0 || r.height < 2) {
      out.push(pw.describe(el, `In ${which}, the page content is hidden.`));
      return out;
    }
  }
  for (const el of [document.documentElement, document.body, main, ...document.body.children].filter(Boolean)) {
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') continue;
    const m = new DOMMatrix(t);
    const angle = Math.abs((Math.atan2(m.b, m.a) * 180) / Math.PI);
    const r = el.getBoundingClientRect();
    if (Math.abs(angle - 90) < 5 && r.width * r.height > innerWidth * innerHeight * 0.4) {
      out.push(pw.describe(el, `In ${which}, the page is turned 90° with a CSS transform, which locks it to one orientation.`));
      return out;
    }
  }
  const lock = /rotate (your )?(device|phone|screen|tablet)|turn your (device|phone|screen)|(portrait|landscape) (mode|orientation) (only|is required)|only (works|available) in (portrait|landscape)|best viewed in (portrait|landscape)|switch to (portrait|landscape)/i;
  for (const el of document.body.querySelectorAll('div, p, span, h1, h2, h3, section, strong')) {
    const text = (el.innerText ?? '').trim();
    if (text.length > 200 || !lock.test(text) || el.querySelector('div, p, section')) continue;
    if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) || el.getBoundingClientRect().height === 0) continue;
    out.push(pw.describe(el, `In ${which}, the page asks people to turn their device: "${text.slice(0, 80)}".`));
    break;
  }
  return out;
}

/** Controls under 44 by 44 CSS pixels, less the exceptions: links in a sentence, controls the browser draws, hidden ones. */
function smallTargets() {
  const pw = window.__pw;
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=switch]';
  const out = [];
  let total = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (el.disabled || el.closest('[aria-hidden="true"], [inert]')) continue;
    if (el.parentElement?.closest(sel)) continue; // inside a bigger control: that one is the target
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue; // hidden, or a skip link until focused
    if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    if (r.width >= 44 && r.height >= 44) continue;
    const s = getComputedStyle(el);
    if (el.matches('input[type=checkbox], input[type=radio], input[type=range], input[type=color], input[type=file]') && s.appearance !== 'none') continue;
    if (el.tagName === 'A' && s.display === 'inline') {
      const block = el.closest('p, li, td, dd, blockquote, figcaption, label') ?? el.parentElement;
      if (block && (block.textContent ?? '').trim().length > (el.textContent ?? '').trim().length + 10) continue; // in a sentence
    }
    total++;
    if (out.length < 25) out.push(pw.describe(el, `This target is ${Math.round(r.width)}×${Math.round(r.height)} CSS pixels; 2.5.5 (AAA) asks for at least 44×44 unless an equivalent control nearby is big enough.`));
  }
  return { fail: out, total };
}

/** Start measuring motion: running animations now (not from scrolling), and where moving candidates are. */
function motionStart() {
  const pw = window.__pw;
  const shown = (el) => el instanceof Element && el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
  const long = (a) => {
    const t = a.effect?.getComputedTiming?.();
    return t && (t.iterations === Infinity || t.activeDuration > 500);
  };
  const m = { seen: new WeakSet(), load: [], scroll: new Set(), linked: new Set(), moves: new Map(), last: new Map() };
  for (const a of document.getAnimations()) {
    m.seen.add(a);
    if (a.playState === 'running' && long(a) && shown(a.effect?.target)) m.load.push(a.effect.target);
  }
  for (const v of document.querySelectorAll('video')) if (!v.paused && shown(v)) m.load.push(v);
  // JS parallax moves elements by setting their transform as the page scrolls.
  const cands = [...document.querySelectorAll('[style*="transform"], [style*="translate"], [class*=parallax i], [data-parallax], [class*=rellax i], [class*=jarallax i]')].slice(0, 200);
  for (const el of cands) m.last.set(el, getComputedStyle(el).transform + getComputedStyle(el).backgroundPosition);
  pw.motion = m;
  return m.load.length;
}

/** After each scroll step: animations that started, scroll-linked ones, and elements that moved again. */
function motionStep() {
  const m = window.__pw.motion;
  for (const a of document.getAnimations()) {
    const tl = a.timeline?.constructor?.name;
    if (tl === 'ScrollTimeline' || tl === 'ViewTimeline') { if (a.effect?.target) m.linked.add(a.effect.target); continue; }
    if (m.seen.has(a)) continue;
    m.seen.add(a);
    const t = a.effect?.getComputedTiming?.();
    if (a.effect?.target instanceof Element && t && t.activeDuration >= 200) m.scroll.add(a.effect.target);
  }
  for (const [el, was] of m.last) {
    const now = getComputedStyle(el).transform + getComputedStyle(el).backgroundPosition;
    if (now !== was) m.moves.set(el, (m.moves.get(el) ?? 0) + 1);
    m.last.set(el, now);
  }
  return null;
}

function motionEnd() {
  const pw = window.__pw;
  const m = pw.motion;
  // Moved on nearly every scroll step: tied to the scroll position, not a one-off (a header hiding).
  for (const [el, n] of m.moves) if (n >= 3) m.linked.add(el);
  const d = (els, why) => [...els].filter((e) => e instanceof Element).slice(0, 10).map((e) => pw.describe(e, why));
  window.scrollTo(0, 0);
  return {
    load: m.load.length, scroll: m.scroll.size, linked: m.linked.size,
    loadNodes: d(m.load, 'This keeps moving after the page loads.'),
    scrollNodes: d(m.scroll, 'This animates when the page is scrolled.'),
    linkedNodes: d(m.linked, 'This moves as the page scrolls (parallax or a scroll-linked animation).'),
  };
}

/** Sign-in fields: paste blocked, password managers stopped, puzzles to solve. */
function authState() {
  const pw = window.__pw;
  const shown = (el) => el && el.getBoundingClientRect().width > 0 && el.checkVisibility?.({ visibilityProperty: true });
  const pwds = [...document.querySelectorAll('input[type=password]')].filter(shown);
  if (!pwds.length) return { tested: false, fail: [], review: [] };
  const fail = [];
  const review = [];
  for (const pwd of pwds.slice(0, 3)) {
    const scope = pwd.form ?? pwd.closest('[role=form], section, div') ?? document.body;
    const user = [...scope.querySelectorAll('input[autocomplete~=username], input[type=email], input[type=text], input:not([type])')].find(shown);
    for (const f of [user, pwd].filter(Boolean)) {
      const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
      f.dispatchEvent(ev);
      if (ev.defaultPrevented) fail.push(pw.describe(f, 'Pasting into this field is blocked, so people can’t paste a password or use some password managers, and have to remember and retype it.'));
    }
    const ac = (pwd.getAttribute('autocomplete') ?? '').trim().toLowerCase();
    const words = `${scope.getAttribute?.('action') ?? ''} ${scope.id ?? ''} ${typeof scope.className === 'string' ? scope.className : ''} ${[...scope.querySelectorAll('button, input[type=submit]')].map((b) => b.textContent || b.value).join(' ')}`;
    const signIn = scope.querySelectorAll('input[type=password]').length === 1 && /log ?in|sign ?in|signin|login/i.test(words);
    if (signIn && ac === 'new-password') fail.push(pw.describe(pwd, 'This sign-in password field says autocomplete="new-password", so browsers and password managers offer to make up a new password instead of filling in the saved one. Use autocomplete="current-password".'));
    else if (ac === 'off') review.push(pw.describe(pwd, 'This password field has autocomplete="off", which stops some password managers filling it in. Check people can sign in with a password manager; use autocomplete="current-password" on sign-in forms.'));
  }
  const cap = document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], iframe[src*="friendlycaptcha"], .g-recaptcha, .h-captcha, .cf-turnstile, .frc-captcha, [data-sitekey]');
  if (cap) review.push(pw.describe(cap, 'There’s a CAPTCHA on this sign-in page. Check there’s a way to sign in that doesn’t need solving a puzzle, retyping characters or picking out objects in pictures (3.3.8, and 3.3.9 for objects).'));
  // One node per field, with every reason.
  const merged = [];
  for (const n of fail) {
    const same = merged.find((m) => m.target[0] === n.target[0]);
    if (same) same.why += ` ${n.why}`;
    else merged.push(n);
  }
  return { tested: true, fail: merged.slice(0, 25), review };
}

/** Video and audio players on the page, each with what to check. */
function mediaState() {
  const pw = window.__pw;
  const out = [];
  // Paused by the scan to hold the page still: it was playing.
  const plays = (m) => !m.paused || m.autoplay || m.dataset?.pwPlaying === '1';
  for (const v of document.querySelectorAll('video')) {
    const kinds = [...v.querySelectorAll('track')].map((t) => (t.getAttribute('kind') || 'subtitles').toLowerCase());
    const caps = kinds.includes('captions') || kinds.includes('subtitles');
    const parts = ['A video.'];
    parts.push(caps ? 'It has a captions track: check the captions are accurate (1.2.2).' : 'It has no captions track: if it has sound, check it has captions (1.2.2).');
    parts.push(kinds.includes('descriptions') ? 'It has an audio description track (1.2.5).' : 'Check what’s shown is also described, in the soundtrack, audio description or a text version (1.2.3, 1.2.5).');
    if (plays(v) && !v.muted) parts.push('It plays with sound by itself: check there’s a way to stop or pause it, or turn it down (1.4.2).');
    else if (plays(v)) parts.push('It plays by itself, muted.');
    out.push(pw.describe(v, parts.join(' ')));
  }
  for (const a of document.querySelectorAll('audio')) {
    out.push(pw.describe(a, `Audio: check there’s a transcript (1.2.1)${plays(a) ? ', and a way to stop it, since it plays by itself (1.4.2)' : ''}.`));
  }
  const players = [['YouTube', /youtube(-nocookie)?\.com\/(embed|watch)|youtu\.be\//], ['Vimeo', /player\.vimeo\.com|vimeo\.com\/video/], ['Wistia', /wistia\.(com|net)/],
    ['Vidyard', /vidyard\.com/], ['Brightcove', /players\.brightcove\.net/], ['Loom', /loom\.com\/(embed|share)/], ['SoundCloud', /soundcloud\.com/], ['Spotify', /open\.spotify\.com\/embed/]];
  for (const f of document.querySelectorAll('iframe')) {
    const src = `${f.getAttribute('src') ?? ''} ${f.getAttribute('data-src') ?? ''} ${f.getAttribute('data-lazy-src') ?? ''}`;
    const p = players.find(([, re]) => re.test(src));
    if (!p) continue;
    const audio = p[0] === 'SoundCloud' || p[0] === 'Spotify';
    out.push(pw.describe(f, audio
      ? `An embedded ${p[0]} player: check there’s a transcript (1.2.1).`
      : `An embedded ${p[0]} video: check it has captions (1.2.2) and that what’s shown is described (1.2.3, 1.2.5).`));
  }
  return out.slice(0, 25);
}
/* c8 ignore stop */

// ---- From Node, driving the page ----

/** Status messages at load (4.1.3). Kept until the end, when what appeared during interaction is added. */
export async function statusAtLoad(page, ctx) {
  await page.evaluate(installHelpers);
  ctx.status = await page.evaluate(statusState);
}

/** Start noting text that appears from here on. */
export async function startRecorder(page) {
  await page.evaluate(installHelpers);
  await page.evaluate(recorder, 'start');
}

/** Everything found for 4.1.3: at load and while the scan used the page. */
export async function statusCollect(page, results, ctx) {
  let found = [];
  try {
    await pause(200);
    found = await page.evaluate(recorder, 'stop');
  } finally {
    place(results, 'pw-status-messages', { review: dedupe([...(ctx.status?.review ?? []), ...found]) });
  }
}

/**
 * Content on hover or focus (1.4.13), desktop only: hover (or focus) each
 * likely trigger and, for what appears: Escape must close it (a failure if
 * not); moving the pointer onto it, or waiting 2 seconds, shouldn't (a hint).
 */
export async function hoverContent(page, results, { maxPopups = 4, waits = 2 } = {}) {
  await page.evaluate(installHelpers);
  let paths = [];
  try {
    paths = (await listeners(page, 'a, button, [tabindex], [aria-haspopup], li, span, img, svg', { max: 300 }))
      .filter((l) => l.types.some((t) => ['mouseenter', 'mouseover', 'pointerenter', 'pointerover'].includes(t))).map((l) => l.path);
  } catch {}
  const triggers = await page.evaluate(hoverTriggers, paths);
  const fail = [];
  const review = [];
  let popups = 0;
  let waited = 0;
  // Hovering and focusing can start requests too: blocked, like every other interaction.
  await guarded(page, async () => {
  for (const t of triggers) {
    if (popups >= maxPopups) break;
    try {
      await page.mouse.move(1, 1);
      const moved = await page.evaluate(intoView, t);
      if (moved === null) continue;
      if (moved) await pause(150); // let sticky headers and lazy content settle after a scroll
      await page.evaluate(markVisible);
      const at = await page.evaluate(boxOf, t);
      if (!at?.shown) continue;
      await page.mouse.move(at.x, at.y, { steps: 3 });
      await settle(page, 400);
      let how = 'hover';
      let pop = await page.evaluate(appeared, t);
      if (!pop) {
        await page.mouse.move(1, 1);
        if (!(await page.evaluate(focusPath, t, true))) continue;
        await pause(300);
        how = 'focus';
        pop = await page.evaluate(appeared, t);
      }
      if (!pop) { await page.evaluate(focusPath, t, false); continue; }
      popups++;
      await page.keyboard.press('Escape');
      await pause(250);
      if ((await page.evaluate(boxOf, pop))?.shown) {
        const n = await page.evaluate(describeAt, t, `What this shows on ${how} doesn’t close with Escape, so people using a magnifier or keyboard can’t get it out of the way without moving.`);
        if (n) fail.push(n);
        if (how === 'focus') continue;
      } else if (how === 'hover') {
        // Open it again for the next checks.
        await page.mouse.move(1, 1);
        await pause(200);
        await page.mouse.move(at.x, at.y, { steps: 3 });
        await pause(400);
      }
      if (how !== 'hover') continue;
      const box = await page.evaluate(boxOf, pop);
      if (!box?.shown) continue;
      // Straight into the nearest edge of what appeared, then to its middle: the way a person would move onto it.
      const clamp = (v, lo, hi) => Math.min(Math.max(v, lo + 3), hi - 3);
      await page.mouse.move(clamp(at.x, box.left, box.right), clamp(at.y, box.top, box.bottom), { steps: 4 });
      await page.mouse.move(box.x, box.y, { steps: 3 });
      await pause(300);
      if (!(await page.evaluate(boxOf, pop))?.shown) {
        const n = await page.evaluate(describeAt, t, 'What this shows on hover disappears when the pointer moves onto it, so people who magnify the screen can’t read it. Check it stays while the pointer is over it.');
        if (n) review.push(n);
        continue;
      }
      if (waited < waits) {
        waited++;
        await pause(1700);
        if (!(await page.evaluate(boxOf, pop))?.shown) {
          const n = await page.evaluate(describeAt, t, 'What this shows on hover disappeared by itself within 2 seconds. Check it stays until people move away or dismiss it.');
          if (n) review.push(n);
        }
      }
    } finally {
      await page.evaluate(unmarkPopup).catch(() => {});
      await page.evaluate(focusPath, t, false).catch(() => {});
    }
  }
  });
  await page.mouse.move(1, 1);
  await page.evaluate(() => window.scrollTo(0, 0));
  place(results, 'pw-hover-content', { fail: dedupe(fail), review: dedupe(review), pass: popups > 0 });
}

/**
 * Changing a control (3.2.2), with every request blocked: each select,
 * checkbox and radio group outside the deny-list, changed to its next value
 * and back. Loading a page or submitting a form by itself fails; replacing
 * most of the content, or asking the site for new content, is a hint.
 */
export async function onInput(page, results, ctx = {}) {
  await page.evaluate(installHelpers);
  const controls = await page.evaluate(inputControls);
  if (!controls.length) {
    place(results, 'pw-on-input', { tested: false });
    return;
  }
  const host = (() => { try { return new URL(page.url()).hostname.split('.').slice(-2).join('.'); } catch { return ''; } })();
  const fail = [];
  const review = [];
  let tried = 0;
  const done = new Set();
  const { watch } = await guarded(page, async (w) => {
    await page.evaluate(inputWatch, true);
    try {
      for (const c of controls) {
        if (done.has(c.like)) continue;
        const submits = await page.evaluate(snapshotContent);
        const from = w.tried.length;
        const back = await page.evaluate(changeControl, c.path, c.kind, null);
        if (!back) continue;
        tried++;
        done.add(c.like);
        await pause(700);
        const ch = await page.evaluate(contentChange);
        const reqs = w.tried.slice(from);
        const nav = reqs.find((r) => r.type === 'Document');
        const own = reqs.some((r) => (r.type === 'XHR' || r.type === 'Fetch') && (() => { try { return new URL(r.url).hostname.endsWith(host); } catch { return false; } })());
        const what = c.kind === 'select' ? 'Picking another option here' : c.kind === 'checkbox' ? 'Ticking this' : 'Choosing another option here';
        let why = null;
        if (nav) why = `${what} loads another page by itself (${nav.method} ${nav.url.slice(0, 100)}; stopped by the scan). Let people choose, then press a button, or say beforehand that it will happen.`;
        else if (ch.submits > submits) why = `${what} submits its form by itself (stopped by the scan). Let people choose, then press a button, or say beforehand that it will happen.`;
        if (why) {
          const n = await page.evaluate(describeAt, c.path, why);
          if (n) fail.push(n);
        } else if (ch.changed > 0.3) {
          const n = await page.evaluate(describeAt, c.path, `${what} replaced about ${Math.round(ch.changed * 100)}% of the main content. Check people are told before it happens or can expect it, and that the change is announced (4.1.3).`);
          if (n) review.push(n);
        } else if (own) {
          const n = await page.evaluate(describeAt, c.path, `${what} asks the site for new content straight away (the scan blocked it). Check that what changes is expected and announced (4.1.3), and doesn’t move people elsewhere.`);
          if (n) review.push(n);
        }
        await page.evaluate(changeControl, c.path, c.kind, back);
        await pause(200);
      }
    } finally {
      await page.evaluate(inputWatch, false).catch(() => {});
    }
  });
  results.signals = { ...results.signals, inputBlocked: watch.tried.length };
  // The page may have changed (filters re-rendered): anything after this that needs it as loaded reloads it.
  if (ctx) ctx.dirty = true;
  place(results, 'pw-on-input', { fail: dedupe(fail), review: dedupe(review), tested: tried > 0 });
}

/** Orientation (1.3.4), phone only: the screen turned sideways and back. */
export async function orientation(page, results, portrait) {
  await page.evaluate(installHelpers);
  const fail = [...(await page.evaluate(orientationState, 'portrait'))];
  await page.setViewport({ ...portrait, width: portrait.height, height: portrait.width, isLandscape: true });
  await pause(700);
  await page.evaluate(installHelpers);
  fail.push(...(await page.evaluate(orientationState, 'landscape')));
  await page.setViewport({ ...portrait, isLandscape: false });
  await pause(400);
  place(results, 'pw-orientation', { fail: dedupe(fail) });
}

/** Large targets (2.5.5, AAA): every control under 44 by 44, less the exceptions. */
export async function targetSizeEnhanced(page, results) {
  await page.evaluate(installHelpers);
  const r = await page.evaluate(smallTargets);
  place(results, 'pw-target-size-enhanced', { fail: r.fail });
}

async function measureMotion(page) {
  await page.evaluate(installHelpers);
  await page.evaluate(motionStart);
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.scrollBy(0, Math.round(innerHeight * 0.6)));
    await pause(250);
    await page.evaluate(motionStep);
  }
  return page.evaluate(motionEnd);
}

/**
 * Reduced motion (2.3.3, AAA), desktop: scroll the page as loaded, then
 * reload with prefers-reduced-motion: reduce and scroll again. Motion tied
 * to scrolling that keeps going fails; animations that ignore the setting
 * are a hint. Reloads the page, so it runs last. Scans use motionInTabs
 * instead, which leaves the page alone.
 */
export async function reducedMotion(page, results, ctx = {}) {
  const normal = await measureMotion(page);
  if (!moved(normal)) return judgeMotion(results, { normal });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  try {
    await page.goto(ctx.url ?? page.url(), { waitUntil: 'networkidle2', timeout: 30000 });
    await pause(1000);
    judgeMotion(results, { normal, reduced: await measureMotion(page) });
  } finally {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]).catch(() => {});
  }
}

const moved = (m) => !!(m.load || m.scroll || m.linked);

/**
 * Reduced motion's two measurements, each on a fresh load in a tab of its own
 * (openTab gives one set up like the scanned page), so they run while the
 * other checks use the scanned page instead of reloading it twice at the end.
 * One extra tab at a time; the second only when something moved.
 */
export async function motionInTabs(openTab, url) {
  const measure = async (reduce) => {
    const tab = await openTab();
    try {
      if (reduce) await tab.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await tab.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      if (reduce) await pause(1000);
      return await measureMotion(tab);
    } finally {
      await tab.close().catch(() => {});
    }
  };
  const normal = await measure(false);
  return moved(normal) ? { normal, reduced: await measure(true) } : { normal };
}

/** The outcome from motion as loaded and, when something moved, with reduced motion asked for. */
export function judgeMotion(results, { normal, reduced }) {
  results.signals = { ...results.signals, motion: normal.load + normal.scroll + normal.linked };
  if (!moved(normal) || !reduced) {
    place(results, 'pw-reduced-motion', {});
    return;
  }
  const fix = ' With prefers-reduced-motion: reduce set, it still did.';
  const tag = (nodes) => nodes.map((n) => ({ ...n, why: n.why + fix }));
  if (reduced.linked) place(results, 'pw-reduced-motion', { fail: tag(reduced.linkedNodes) });
  else if (reduced.scroll && reduced.scroll >= normal.scroll) place(results, 'pw-reduced-motion', { review: tag(reduced.scrollNodes) });
  else if (reduced.load && reduced.load >= normal.load && !normal.scroll && !normal.linked) {
    place(results, 'pw-reduced-motion', { review: tag(reduced.loadNodes).map((n) => ({ ...n, why: `${n.why} The page doesn’t seem to respond to the reduced motion setting: check nothing that moves is started by scrolling, hovering or clicking.` })) });
  } else place(results, 'pw-reduced-motion', {});
}

/** Signing in (3.3.8, 3.3.9): only on pages with a password field. */
export async function auth(page, results) {
  await page.evaluate(installHelpers);
  const r = await page.evaluate(authState);
  place(results, 'pw-auth', r);
}

/** Video and audio (1.2.x, 1.4.2, 1.4.7): not applicable when there's none, each player to check when there is. */
export async function media(page, results) {
  await page.evaluate(installHelpers);
  place(results, 'pw-media', { review: await page.evaluate(mediaState) });
}
