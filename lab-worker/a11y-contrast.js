// Text contrast axe can't decide (1.4.3, 1.4.6): text over a background image,
// a gradient, or another element. axe leaves these as "needs review". This
// measures them from the page itself: a picture of the text as it is, one with
// the text made transparent (what's behind it), and the first again to make
// sure nothing moved. The pixels that changed are the letters; what's under
// them in the second picture is their real background. Clear passes and clear
// failures are decided; the rest stay for a person, with the numbers.
import { decodePng } from './a11y-flashes.js';
import { installHelpers, place } from './a11y-checks.js';

/** axe's rule → ours, and the criterion's ratios for normal and large text. */
export const RULES = {
  'color-contrast': { id: 'pw-contrast-pixels', normal: 4.5, large: 3 },
  'color-contrast-enhanced': { id: 'pw-contrast-pixels-enhanced', normal: 7, large: 4.5 },
};

/** Elements measured per page, at most. The rest stay with axe as "needs review". */
export const MAX_ELEMENTS = 30;
/** A pass needs the faintest tenth of the letters this far above the ratio (unless the background is flat). */
export const PASS_MARGIN = 0.2;
/** Summed RGB difference for a pixel to count as part of a letter, and as having moved. */
const INK = 60;
const MOVED = 30;
/** Share of the text's pixels that may change between the two "as is" pictures before the background counts as moving. */
const MOVING = 0.02;
/** Letter pixels needed to say anything. */
const MIN_INK = 20;

const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/** WCAG relative luminance of [r, g, b] (0 to 255). */
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** WCAG contrast ratio of two luminances. */
export const ratioOf = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const round = (v) => Math.round(v * 100) / 100;
const hex = (c) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** The value a share `p` of the way up a sorted list. */
export function quantile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
}

/**
 * Measure one element from three pictures of the same area (raw RGB(A) pixels
 * of equal size): `as` the page as it is, `bare` with the text transparent,
 * `again` as it is a moment later. `rects` are the text's lines in picture
 * pixels; `colour` the text's colour when its style says it plainly, else null
 * and it's read from the letters (only good enough to pass, never to fail).
 * Returns { status: 'measured', worst, median, colour, estimated } or why not.
 */
export function measure({ as, bare, again, width, bpp }, rects, colour) {
  let px = 0;
  let moved = 0;
  const ink = [];
  for (const r of rects) {
    for (let y = Math.max(0, r.y); y < Math.min(r.y + r.h, as.length / (width * bpp)); y++) {
      for (let x = Math.max(0, r.x); x < Math.min(r.x + r.w, width); x++) {
        const i = (y * width + x) * bpp;
        px++;
        if (Math.abs(as[i] - again[i]) + Math.abs(as[i + 1] - again[i + 1]) + Math.abs(as[i + 2] - again[i + 2]) > MOVED) moved++;
        const d = Math.abs(as[i] - bare[i]) + Math.abs(as[i + 1] - bare[i + 1]) + Math.abs(as[i + 2] - bare[i + 2]);
        if (d > INK) ink.push({ d, fg: [as[i], as[i + 1], as[i + 2]], bg: [bare[i], bare[i + 1], bare[i + 2]] });
      }
    }
  }
  if (!px) return { status: 'unseen' };
  if (moved / px > MOVING) return { status: 'moving' };
  if (ink.length < MIN_INK) return { status: 'no-ink' };
  // With a known colour, letters make pixels nearer that colour. If most changed pixels didn't, what changed
  // isn't the text (it's hidden until hover, or the page redrew something else): leave it with axe.
  if (colour) {
    const near = (c) => Math.abs(c[0] - colour[0]) + Math.abs(c[1] - colour[1]) + Math.abs(c[2] - colour[2]);
    if (ink.filter((p) => near(p.fg) < near(p.bg)).length < ink.length * 0.6) return { status: 'no-ink' };
  }
  let fg = colour;
  const estimated = !colour;
  if (!fg) {
    // The letters' cores: the pixels that changed most are fully covered by the text.
    const core = [...ink].sort((a, b) => b.d - a.d).slice(0, Math.max(5, Math.ceil(ink.length / 10)));
    fg = [0, 1, 2].map((c) => core.reduce((s, p) => s + p.fg[c], 0) / core.length);
  }
  const lf = luminance(fg);
  const ratios = ink.map((p) => ratioOf(lf, luminance(p.bg))).sort((a, b) => a - b);
  return { status: 'measured', worst: round(quantile(ratios, 0.1)), median: round(quantile(ratios, 0.5)), colour: hex(fg), estimated };
}

/** fail, pass or review for one rule, from a measurement and the ratio needed. */
export function verdict(m, need) {
  if (m.status !== 'measured') return 'review';
  // The margin allows for a busy background; over a flat one with a known colour the measurement is exact.
  const flat = !m.estimated && m.median - m.worst <= 0.05;
  if (m.worst >= need + (flat ? 0 : PASS_MARGIN)) return 'pass';
  if (m.median < need && !m.estimated) return 'fail';
  return 'review';
}

const MOVING_WHY = 'The background kept changing while it was being measured (a video, slideshow or animation), so a person needs to check the text at its faintest.';
/** Not measured: text that couldn't be found in the picture (covered, clipped) stays with axe, whose reason says more. */
const KEEP = new Set(['moving', 'measured']);

/** What a person reads for a decided or undecided element. */
export function why(m, need, outcome) {
  const nums = m.status === 'measured' ? `faintest tenth of the letters ${m.worst}:1, half of them under ${m.median}:1, text ${m.colour}${m.estimated ? ' (read from the picture)' : ''}` : '';
  if (outcome === 'fail') return `Measured from the page: more than half of this text has a contrast under ${need}:1 with what’s behind it (${nums}). Darken or lighten the text, or put a solid or shaded panel behind it.`;
  if (m.status === 'moving') return MOVING_WHY;
  return `Measured from the page: parts of this text may be under ${need}:1 with what’s behind it (${nums}). Check it over the busiest part of the background${m.estimated ? '; the text colour had to be read from the picture, so this can’t fail on its own' : ''}.`;
}

/* c8 ignore start */
// ---- In the page ----

/**
 * Find each target (no frames or shadow roots), mark it, and say what's
 * needed to measure it: its place on the page, its text colour when that's
 * plain, and whether it's large text.
 */
function prepare(targets) {
  const out = [];
  if (!document.getElementById('pw-cc-style')) {
    const s = document.createElement('style');
    s.id = 'pw-cc-style';
    // Children inherit the transparent colour unless they set their own; nothing fades.
    s.textContent = '[data-pw-cc-on]{color:transparent!important;-webkit-text-fill-color:transparent!important;caret-color:transparent!important}'
      + '[data-pw-cc-on],[data-pw-cc-on] *{transition:none!important}';
    document.head.append(s);
  }
  const plain = (el, s) => {
    const c = window.__pw.rgba(s.color);
    if (c[3] < 1 || s.webkitTextFillColor !== s.color || parseFloat(s.webkitTextStrokeWidth) > 0 || s.backgroundClip === 'text' || s.webkitBackgroundClip === 'text') return null;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const t = getComputedStyle(e);
      if (parseFloat(t.opacity) < 1 || t.mixBlendMode !== 'normal' || t.filter !== 'none') return null;
    }
    // Text inside in another colour (a button's label in a span): the element's own colour isn't what's drawn.
    for (const d of el.querySelectorAll('*')) {
      if (![...d.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const t = getComputedStyle(d);
      if (t.color !== s.color || t.webkitTextFillColor !== s.webkitTextFillColor || parseFloat(t.opacity) < 1) return null;
    }
    return c.slice(0, 3);
  };
  targets.forEach((target, i) => {
    if (target.some((p) => typeof p !== 'string')) return;
    let el = null;
    try {
      let root = document;
      for (const part of target) {
        el = root.querySelector(part);
        if (!el || el.tagName === 'IFRAME') { el = null; break; }
        root = el.shadowRoot ?? el;
      }
    } catch { el = null; }
    if (!el || el.getRootNode() !== document) return;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || s.visibility === 'hidden') return;
    el.setAttribute('data-pw-cc', String(i));
    const size = parseFloat(s.fontSize);
    const bold = parseInt(s.fontWeight, 10) >= 700;
    out.push({ i, top: r.top + scrollY, height: r.height, colour: plain(el, s), large: size >= 24 || (bold && size >= 18.66) });
  });
  return out;
}

/** The text's lines for each marked element, in viewport pixels (null for any not wholly on screen), and the scroll position. */
function lines(ids) {
  const out = {};
  for (const i of ids) {
    const el = document.querySelector(`[data-pw-cc="${i}"]`);
    if (!el) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
      .map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    const box = el.getBoundingClientRect();
    out[i] = rects.length && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth ? rects : null;
  }
  // The screenshot's clip is in page coordinates, so say where the window is.
  return { rects: out, sx: scrollX, sy: scrollY };
}

function hideText(ids, on) {
  for (const i of ids) document.querySelector(`[data-pw-cc="${i}"]`)?.toggleAttribute('data-pw-cc-on', on);
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
}

/** Two frames drawn: what scrolled into view has been laid out and painted. */
function frames() {
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
}

function cleanUp() {
  for (const el of document.querySelectorAll('[data-pw-cc]')) { el.removeAttribute('data-pw-cc'); el.removeAttribute('data-pw-cc-on'); }
  document.getElementById('pw-cc-style')?.remove();
  return null;
}
/* c8 ignore stop */

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The elements axe couldn't decide, once each, with the rules they were left under. */
export function candidates(results) {
  const byKey = new Map();
  for (const r of results.incomplete ?? []) {
    if (!RULES[r.id]) continue;
    for (const n of r.nodes) {
      if (n.state || !Array.isArray(n.target) || n.target.some((p) => typeof p !== 'string')) continue;
      const key = JSON.stringify(n.target);
      if (!byKey.has(key)) byKey.set(key, { target: n.target, nodes: {} });
      byKey.get(key).nodes[r.id] = n;
    }
  }
  return [...byKey.values()].slice(0, MAX_ELEMENTS);
}

/**
 * Take each measured element out of axe's "needs review" and record it under
 * our rule instead: a failure, a pass (the rule passes when nothing failed or
 * needs review) or still to check, with the numbers. Elements we couldn't
 * measure stay with axe as they were.
 */
export function apply(results, picks, measured) {
  const out = Object.fromEntries(Object.values(RULES).map((r) => [r.id, { fail: [], review: [], tested: false }]));
  const done = new Set();
  for (const p of picks) {
    const key = JSON.stringify(p.target);
    const m = measured.get(key);
    if (!m) continue;
    done.add(key);
    // axe passes AAA contrast for text it couldn't judge at AA, so every element is judged at both levels.
    const node = Object.values(p.nodes)[0];
    for (const rule of Object.values(RULES)) {
      const need = m.large ? rule.large : rule.normal;
      const outcome = verdict(m, need);
      const bucket = out[rule.id];
      bucket.tested = true;
      if (outcome === 'pass') continue;
      const { failureSummary, ...rest } = node;
      bucket[outcome].push({ ...rest, why: why(m, need, outcome) });
    }
  }
  results.incomplete = (results.incomplete ?? []).map((r) => (RULES[r.id] ? { ...r, nodes: r.nodes.filter((n) => n.state || !done.has(JSON.stringify(n.target))) } : r))
    .filter((r) => r.nodes.length);
  for (const [id, b] of Object.entries(out)) place(results, id, b);
}

/**
 * The check: group the elements by where they are on the page, scroll each
 * group into view, and take the three pictures of the area they cover.
 */
export async function contrastPixels(page, results) {
  const picks = candidates(results);
  if (!picks.length) {
    for (const r of Object.values(RULES)) place(results, r.id, { tested: false });
    return;
  }
  const measured = new Map();
  try {
    await page.evaluate(installHelpers);
    const info = await page.evaluate(prepare, picks.map((p) => p.target));
    const vh = await page.evaluate(() => innerHeight);
    const left = [...info].sort((a, b) => a.top - b.top);
    const cdp = await page.createCDPSession();
    try {
      while (left.length) {
        const first = left[0];
        await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, first.top - vh * 0.25));
        // Two frames and a moment for sticky headers and lazy content (a fixed 150 ms before).
        await page.evaluate(frames);
        await pause(50);
        const group = left.filter((e) => e.top >= first.top - 1 && e.top + e.height <= first.top + vh * 0.7);
        const ids = (group.length ? group : [first]).map((e) => e.i);
        const { rects, sx, sy } = await page.evaluate(lines, ids);
        const on = ids.filter((i) => rects[i]);
        for (const i of ids) left.splice(left.findIndex((e) => e.i === i), 1);
        if (!on.length) continue;
        const capture = async (ids2) => {
          const all = ids2.flatMap((i) => rects[i]);
          const clip = { x: Math.floor(Math.min(...all.map((r) => r.x))), y: Math.floor(Math.min(...all.map((r) => r.y))) };
          clip.width = Math.ceil(Math.max(...all.map((r) => r.x + r.w))) - clip.x;
          clip.height = Math.ceil(Math.max(...all.map((r) => r.y + r.h))) - clip.y;
          // The clip is in page coordinates.
          const shot = async () => decodePng(Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { ...clip, x: clip.x + sx, y: clip.y + sy, scale: 1 } })).data, 'base64'));
          const as = await shot();
          await page.evaluate(hideText, ids2, true);
          let bare;
          try { bare = await shot(); } finally { await page.evaluate(hideText, ids2, false); }
          const again = await shot();
          const scale = as.width / clip.width;
          return ids2.map((i) => {
            const e = info.find((x) => x.i === i);
            const px = rects[i].map((r) => ({ x: Math.round((r.x - clip.x) * scale), y: Math.round((r.y - clip.y) * scale), w: Math.round(r.w * scale), h: Math.round(r.h * scale) }));
            return [i, { ...measure({ as: as.data, bare: bare.data, again: again.data, width: as.width, bpp: as.channels }, px, e.colour), large: e.large }];
          });
        };
        let got = await capture(on);
        // Still loading (images coming in, a late layout shift) looks like movement: look once more.
        const moving = got.filter(([, m]) => m.status === 'moving').map(([i]) => i);
        if (moving.length) {
          await pause(400);
          const fresh = (await page.evaluate(lines, moving)).rects;
          for (const i of moving) rects[i] = fresh[i];
          const second = new Map(await capture(moving.filter((i) => rects[i])));
          got = got.map(([i, m]) => [i, second.get(i) ?? m]);
        }
        for (const [i, m] of got) if (KEEP.has(m.status)) measured.set(JSON.stringify(picks[i].target), m);
      }
    } finally {
      await cdp.detach().catch(() => {});
    }
  } finally {
    await page.evaluate(cleanUp).catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  }
  apply(results, picks, measured);
}
