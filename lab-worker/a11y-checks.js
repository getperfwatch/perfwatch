// Checks axe can't do, run in the same page after axe: a keyboard walk with
// Tab (focus visible, focus hidden behind sticky bars, keyboard traps), reflow
// at 320 CSS pixels, and text spacing. Plus page states (a menu opened, the
// cookie banner answered) and cropped screenshots of failing elements.
//
// Each check returns results shaped like axe's (rules with nodes), so the
// rows, fingerprints, grading and coverage treat them like any other rule.
// They are heuristics: each says so in its help text, and when unsure the
// result is "needs a check" (incomplete), never a failure.

export const HELP_URL = 'https://www.w3.org/WAI/WCAG22/Understanding/';

/**
 * Our rules. `kind` is how much a rule can say:
 *  - judge: can fail, and passes when it finds nothing (reliable on its own);
 *  - hint: only ever "needs a check", pointing at elements. Finding nothing records
 *    no outcome (listed as "looked"), never a pass, so its criterion still needs a person;
 *  - presence: decides whether criteria apply at all: not applicable when the thing
 *    isn't on the page, needs a check when it is.
 */
export const CUSTOM_RULES = {
  'pw-focus-visible': { kind: 'judge', tags: ['wcag2aa', 'wcag247'], impact: 'serious', help: 'Keyboard focus must be visible (PerfWatch check: nothing changed when the element got focus)', url: 'focus-visible' },
  'pw-focus-obscured': { kind: 'judge', tags: ['wcag22aa', 'wcag2411'], impact: 'moderate', help: 'Focused elements must not be hidden behind sticky headers, footers or banners (PerfWatch check)', url: 'focus-not-obscured-minimum' },
  'pw-keyboard-trap': { kind: 'judge', tags: ['wcag2a', 'wcag212'], impact: 'critical', help: 'Keyboard focus must be able to move away from every element (PerfWatch check: Tab stayed put)', url: 'no-keyboard-trap' },
  'pw-reflow': { kind: 'judge', tags: ['wcag21aa', 'wcag1410'], impact: 'serious', help: 'Content must fit 320 CSS pixels wide without scrolling sideways (PerfWatch check)', url: 'reflow' },
  'pw-text-spacing': { kind: 'judge', tags: ['wcag21aa', 'wcag1412'], impact: 'moderate', help: 'Text must not be cut off when people increase line, letter and word spacing (PerfWatch check)', url: 'text-spacing' },
  'pw-status-messages': { kind: 'hint', tags: ['wcag21aa', 'wcag413'], impact: 'moderate', help: 'Status messages must be announced without moving focus (PerfWatch check: messages, basket counts and text that appeared outside a live region)', url: 'status-messages' },
  'pw-hover-content': { kind: 'judge', tags: ['wcag21aa', 'wcag1413'], impact: 'serious', help: 'Content shown on hover or focus must close with Escape, stay while the pointer is over it, and not vanish by itself (PerfWatch check)', url: 'content-on-hover-or-focus' },
  'pw-on-focus': { kind: 'judge', tags: ['wcag2a', 'wcag321'], impact: 'serious', help: 'Moving keyboard focus to an element must not load a page, open a window or move focus somewhere else (PerfWatch check)', url: 'on-focus' },
  'pw-on-input': { kind: 'judge', tags: ['wcag2a', 'wcag322'], impact: 'serious', help: 'Changing a select, checkbox or radio button must not load a page or submit a form by itself (PerfWatch check: requests blocked, nothing sent)', url: 'on-input' },
  'pw-orientation': { kind: 'judge', tags: ['wcag21aa', 'wcag134'], impact: 'serious', help: 'Content must work in both portrait and landscape (PerfWatch check: the phone screen turned sideways and back)', url: 'orientation' },
  'pw-target-size-enhanced': { kind: 'judge', tags: ['wcag21aaa', 'wcag255'], impact: 'minor', help: 'Controls should be at least 44 by 44 CSS pixels (PerfWatch check; links in a sentence and controls the browser draws are exempt)', url: 'target-size-enhanced' },
  'pw-focus-obscured-enhanced': { kind: 'judge', tags: ['wcag22aaa', 'wcag2412'], impact: 'minor', help: 'Focused elements should not be even partly hidden behind sticky headers, footers or banners (PerfWatch check)', url: 'focus-not-obscured-enhanced' },
  'pw-reduced-motion': { kind: 'judge', tags: ['wcag21aaa', 'wcag233'], impact: 'moderate', help: 'Motion started by scrolling must stop when people ask for reduced motion (PerfWatch check: the page scrolled with and without the setting)', url: 'animation-from-interactions' },
  'pw-auth': { kind: 'judge', tags: ['wcag22aa', 'wcag338', 'wcag22aaa', 'wcag339'], impact: 'serious', help: 'Signing in must not depend on remembering or retyping: allow pasting and password managers, and offer a way past puzzles (PerfWatch check)', url: 'accessible-authentication-minimum' },
  'pw-form-errors': { kind: 'judge', tags: ['wcag2a', 'wcag331'], impact: 'serious', help: 'Form errors must be tied to their field (PerfWatch check: the form was submitted empty with nothing sent; an error needs aria-invalid on the field, aria-describedby or aria-errormessage, or a live region)', url: 'error-identification' },
  'pw-error-suggestion': { kind: 'hint', tags: ['wcag2aa', 'wcag333'], impact: 'moderate', help: 'Error messages should say how to put the problem right (PerfWatch check: short or general errors after submitting a form empty)', url: 'error-suggestion' },
  'pw-gestures': { kind: 'hint', tags: ['wcag21a', 'wcag251', 'wcag22aa', 'wcag257'], impact: 'moderate', help: 'Carousels, sliders and drag and drop need a way to use them with single clicks or taps, such as buttons (PerfWatch check)', url: 'pointer-gestures' },
  'pw-pointer-down': { kind: 'hint', tags: ['wcag21a', 'wcag252'], impact: 'moderate', help: 'Controls should act when the pointer is released, not when it\u2019s pressed, so people can slide off to cancel (PerfWatch check: press listeners with no click listener)', url: 'pointer-cancellation' },
  'pw-motion': { kind: 'hint', tags: ['wcag21a', 'wcag254'], impact: 'moderate', help: 'Anything done by shaking or tilting the device needs a button too, and a way to turn the motion off (PerfWatch check: motion listeners on the page)', url: 'motion-actuation' },
  'pw-key-shortcuts': { kind: 'hint', tags: ['wcag21a', 'wcag214'], impact: 'moderate', help: 'Single-key shortcuts must be possible to turn off or change, or only work when their control has focus (PerfWatch check: letters, numbers and punctuation pressed on the page)', url: 'character-key-shortcuts' },
  'pw-focus-order': { kind: 'hint', tags: ['wcag2a', 'wcag243'], impact: 'moderate', help: 'Keyboard focus should move in an order that makes sense (PerfWatch check: jumps back up the page, positive tabindex, focus on hidden elements)', url: 'focus-order' },
  'pw-contrast-pixels': { kind: 'judge', tags: ['wcag2aa', 'wcag143'], impact: 'serious', help: 'Text needs a contrast of at least 4.5:1 with what\u2019s behind it, 3:1 when large (PerfWatch check: text over images or gradients, measured from the page\u2019s pixels)', url: 'contrast-minimum' },
  'pw-contrast-pixels-enhanced': { kind: 'judge', tags: ['wcag2aaa', 'wcag146'], impact: 'serious', help: 'Text needs a contrast of at least 7:1 with what\u2019s behind it, 4.5:1 when large (PerfWatch check: text over images or gradients, measured from the page\u2019s pixels)', url: 'contrast-enhanced' },
  'pw-focus-appearance': { kind: 'judge', tags: ['wcag22aaa', 'wcag2413'], impact: 'moderate', help: 'The focus indicator should be at least 2 CSS pixels thick around the element and have a contrast of at least 3:1 with how it looked before (PerfWatch check: outlines and borders measured on each element Tab reaches; the browser\u2019s own focus ring is exempt)', url: 'focus-appearance' },
  'pw-non-text-contrast': { kind: 'judge', tags: ['wcag21aa', 'wcag1411'], impact: 'serious', help: 'Form field edges, icons and focus indicators need a contrast of at least 3:1 with what\u2019s next to them (PerfWatch check)', url: 'non-text-contrast' },
  'pw-sensory': { kind: 'hint', tags: ['wcag2a', 'wcag133'], impact: 'moderate', help: 'Instructions must not rely only on shape, colour, size, position or sound (PerfWatch check: phrases like \u201cthe green button\u201d or \u201con the right\u201d; English pages only)', url: 'sensory-characteristics' },
  'pw-headings': { kind: 'hint', tags: ['wcag2aa', 'wcag246'], impact: 'moderate', help: 'Headings and labels should say what their section or field is about (PerfWatch check: empty, generic or repeated headings, and fields in one form with the same label)', url: 'headings-and-labels' },
  'pw-section-headings': { kind: 'hint', tags: ['wcag2aaa', 'wcag2410'], impact: 'minor', help: 'Long stretches of text should be broken up with headings (PerfWatch check: more than 400 words with no heading)', url: 'section-headings' },
  'pw-abbreviations': { kind: 'hint', tags: ['wcag2aaa', 'wcag314'], impact: 'minor', help: 'Abbreviations should be spelled out the first time or marked with <abbr title> (PerfWatch check: capitalised short words with no expansion)', url: 'abbreviations' },
  'pw-reading': { kind: 'hint', tags: ['wcag2aaa', 'wcag315'], impact: 'minor', help: 'Text that needs more than lower secondary reading ability should have a simpler version or a summary (PerfWatch check: Flesch\u2013Kincaid grade of the main text; English pages only)', url: 'reading-level' },
  'pw-link-purpose': { kind: 'judge', tags: ['wcag2a', 'wcag244'], impact: 'serious', help: 'A link\u2019s purpose must be clear from its text, or its text with the sentence, list item, table cell or heading around it (PerfWatch check: links like \u201cread more\u201d or \u201cclick here\u201d; English pages only)', url: 'link-purpose-in-context' },
  'pw-link-purpose-only': { kind: 'judge', tags: ['wcag2aaa', 'wcag249'], impact: 'moderate', help: 'A link\u2019s text should say where it goes on its own (PerfWatch check: links like \u201cread more\u201d, and the same text going to different places; English pages only)', url: 'link-purpose-link-only' },
  'pw-alt-quality': { kind: 'judge', tags: ['wcag2a', 'wcag111'], impact: 'serious', help: 'Text alternatives must describe the image, not name its file or say only \u201cimage\u201d (PerfWatch check)', url: 'non-text-content' },
  'pw-label-in-name': { kind: 'judge', tags: ['wcag21a', 'wcag253'], impact: 'serious', help: 'A control\u2019s accessible name must contain the text it shows, so speech users can say what they see (PerfWatch check: aria-label or aria-labelledby that leaves out the visible words)', url: 'label-in-name' },
  'pw-clickable-not-focusable': { kind: 'judge', tags: ['wcag2a', 'wcag211'], impact: 'serious', help: 'Anything that can be clicked must also work from the keyboard (PerfWatch check: click handlers, control roles and pointer cursors on elements that can\u2019t get focus)', url: 'keyboard' },
  'pw-widget-keys': { kind: 'judge', tags: ['wcag2a', 'wcag211'], impact: 'serious', help: 'Disclosures, accordions, menu buttons and tabs must open with Enter or Space, not only a click (PerfWatch check: keys pressed, then a click, with requests blocked)', url: 'keyboard' },
  'pw-widget-state': { kind: 'judge', tags: ['wcag2a', 'wcag412'], impact: 'serious', help: 'When a disclosure or tab opens, its aria-expanded or aria-selected must change too (PerfWatch check: content changed but the state a screen reader announces didn\u2019t)', url: 'name-role-value' },
  'pw-dialog-focus': { kind: 'judge', tags: ['wcag2a', 'wcag243'], impact: 'serious', help: 'When a dialog opens, focus must move into it, stay inside while it\u2019s modal, and go back to the button that opened it when it closes (PerfWatch check: opened with Enter, closed with Escape)', url: 'focus-order' },
  'pw-dialog-trap': { kind: 'judge', tags: ['wcag2a', 'wcag212'], impact: 'critical', help: 'A modal dialog must close from the keyboard, with Escape or a close button (PerfWatch check)', url: 'no-keyboard-trap' },
  'pw-resize-text': { kind: 'judge', tags: ['wcag2aa', 'wcag144'], impact: 'serious', help: 'Text must still show in full when the page is zoomed to 200% (PerfWatch check: the desktop page zoomed to 200%, looking for text that’s newly cut off)', url: 'resize-text' },
  'pw-resize-overlap': { kind: 'hint', tags: ['wcag2aa', 'wcag144'], impact: 'moderate', help: 'Text should not overlap other text when the page is zoomed to 200% (PerfWatch check: text that overlaps only when zoomed)', url: 'resize-text' },
  'pw-language': { kind: 'judge', tags: ['wcag2a', 'wcag311'], impact: 'serious', help: 'The page’s lang attribute must match the language its text is written in, so screen readers pronounce it right (PerfWatch check: the main text’s language detected from its words)', url: 'language-of-page' },
  'pw-language-parts': { kind: 'hint', tags: ['wcag2aa', 'wcag312'], impact: 'moderate', help: 'Passages in another language should have their own lang attribute (PerfWatch check: paragraphs whose words look like a different language from the page)', url: 'language-of-parts' },
  'pw-autocomplete-purpose': { kind: 'judge', tags: ['wcag21aa', 'wcag135'], impact: 'serious', help: 'Fields that ask for the person’s own details need the right autocomplete value, so browsers can fill them in (PerfWatch check: what a field asks for, from its type, name and label)', url: 'identify-input-purpose' },
  'pw-colour-only': { kind: 'hint', tags: ['wcag2a', 'wcag141'], impact: 'moderate', help: 'Colour must not be the only way something is shown (PerfWatch check: links in text told apart only by colour, and form fields marked wrong only by turning red)', url: 'use-of-color' },
  'pw-table-structure': { kind: 'hint', tags: ['wcag2a', 'wcag131'], impact: 'moderate', help: 'Data tables need header cells, and tables shouldn’t be used for layout (PerfWatch check: tables with rows and columns but no th, tables holding headings, lists or forms, and tables inside tables)', url: 'info-and-relationships' },
  'pw-reading-order': { kind: 'hint', tags: ['wcag2a', 'wcag132'], impact: 'moderate', help: 'Content should be read in an order that makes sense (PerfWatch check: content CSS shows in a different order from the code, which screen readers follow)', url: 'meaningful-sequence' },
  'pw-images-of-text': { kind: 'hint', tags: ['wcag2aa', 'wcag145', 'wcag2aaa', 'wcag149'], impact: 'moderate', help: 'Use real text rather than pictures of text (PerfWatch check: large images and banners whose text alternative reads like copy)', url: 'images-of-text' },
  'pw-visual-presentation': { kind: 'judge', tags: ['wcag2aaa', 'wcag148'], impact: 'minor', help: 'Paragraphs should not be justified, should have line spacing of at least 1.5, and lines of no more than 80 characters (PerfWatch check)', url: 'visual-presentation' },
  'pw-flashes': { kind: 'judge', tags: ['wcag2a', 'wcag231', 'wcag2aaa', 'wcag232'], impact: 'critical', help: 'Nothing should flash more than three times a second (PerfWatch check: five seconds of the page recorded and compared frame by frame)', url: 'three-flashes-or-below-threshold' },
  'pw-media': { kind: 'presence', tags: ['wcag2a', 'wcag121', 'wcag122', 'wcag123', 'wcag2aa', 'wcag124', 'wcag125', 'wcag2aaa', 'wcag126', 'wcag127', 'wcag128', 'wcag129', 'wcag142', 'wcag147'], impact: 'moderate', help: 'Video and audio need captions, transcripts or audio description, and sound that plays by itself needs a way to stop it (PerfWatch check: lists each player for a person to check)', url: 'captions-prerecorded' },
};

export const MAX_TABS = 60;
export const MAX_SHOTS = 10;
const MAX_NODES = 25;

/** An axe-shaped rule from our check. kind: violations | incomplete | passes | inapplicable. */
export function rule(id, nodes = [], summary = '') {
  const r = CUSTOM_RULES[id];
  return {
    id, impact: r.impact, tags: r.tags, help: r.help, helpUrl: HELP_URL + r.url,
    nodes: nodes.slice(0, MAX_NODES).map((n) => ({ impact: r.impact, failureSummary: n.why ?? summary, ...n })),
  };
}

/**
 * Sort our findings into axe's lists: failures, needs a check, passed, or not
 * applicable, by the rule's kind. With nothing found: a judge rule passes (or
 * is not applicable when there was nothing to test); a hint rule records no
 * outcome, only that it looked; a presence rule is not applicable. `pass:
 * false` stops a judge rule passing when it found nothing to test against.
 */
export function place(results, id, { fail = [], review = [], tested = true, pass = true }) {
  const { kind = 'judge', tags } = CUSTOM_RULES[id];
  if (fail.length) results.violations.push(rule(id, fail));
  if (review.length) results.incomplete.push(rule(id, review));
  if (fail.length || review.length) return;
  if (kind === 'hint' || (kind === 'judge' && tested && !pass)) (results.looked ??= []).push({ id, tags, impact: null });
  else if (kind === 'presence' || !tested) results.inapplicable.push({ id, tags, impact: null });
  else results.passes.push({ id, tags, impact: null });
}

/**
 * Nodes found in a page state (menu open, cookie banner answered) that the
 * page as loaded didn't have, marked with the state, merged into results.
 */
export function mergeState(results, stateResults, state) {
  const seen = new Set();
  for (const list of [results.violations, results.incomplete]) {
    for (const r of list) for (const n of r.nodes) seen.add(`${r.id}|${JSON.stringify(n.target)}`);
  }
  let added = 0;
  for (const key of ['violations', 'incomplete']) {
    for (const r of stateResults[key] ?? []) {
      const fresh = r.nodes.filter((n) => !seen.has(`${r.id}|${JSON.stringify(n.target)}`)).map((n) => ({ ...n, state }));
      if (!fresh.length) continue;
      added += fresh.length;
      const existing = results[key].find((x) => x.id === r.id);
      if (existing) existing.nodes.push(...fresh);
      else results[key].push({ ...r, nodes: fresh });
    }
  }
  // A rule that only failed in the state is a failure, not a pass.
  const failing = new Set(results.violations.map((r) => r.id));
  results.passes = results.passes.filter((r) => !failing.has(r.id));
  return added;
}

/* c8 ignore start */
// ---- In the page. Each function is sent to the browser on its own, so helpers live inside. ----

/** Installs window.__pw: describing elements, a CSS path, and the focus state. */
export function installHelpers() {
  if (window.__pw) return;
  const cssPath = (el) => {
    if (!(el instanceof Element)) return '';
    if (el.id && !/\d/.test(el.id) && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    // Five steps up is usually enough and keeps paths (and so fingerprints) stable; when two
    // identical widgets would share the path, keep going up until it names only this element.
    const root = el.getRootNode();
    const parts = [];
    let unique = false;
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement && parts.length < 16; e = e.parentElement) {
      let p = e.tagName.toLowerCase();
      if (e.id && !/\d/.test(e.id)) { parts.unshift(`#${CSS.escape(e.id)}`); break; }
      const cls = [...e.classList].filter((c) => !/\d{3,}|__|^css-|^sc-/.test(c)).slice(0, 2);
      if (cls.length) p += cls.map((c) => `.${CSS.escape(c)}`).join('');
      const sib = e.parentElement ? [...e.parentElement.children].filter((s) => s.tagName === e.tagName) : [];
      if (sib.length > 1) p += `:nth-of-type(${sib.indexOf(e) + 1})`;
      parts.unshift(p);
      if (parts.length >= 5) {
        try { unique = root.querySelectorAll(parts.join(' > ')).length === 1; } catch { unique = true; }
        if (unique) break;
      }
    }
    return parts.join(' > ');
  };
  const structure = (el) => {
    if (!el) return '';
    const up = [];
    for (let p = el.parentElement; p && up.length < 3; p = p.parentElement) up.push(p.tagName.toLowerCase());
    const attrs = [...el.attributes].map((a) => a.name).filter((n) => n !== 'style').sort();
    return [el.tagName.toLowerCase(), el.getAttribute('role') ?? '', up.join('<'), attrs.join(',')].join('|');
  };
  const describe = (el, why) => ({ target: [cssPath(el)], html: el.outerHTML.slice(0, 400), structure: structure(el), why });
  const look = (el, pseudo) => {
    const s = getComputedStyle(el, pseudo);
    return [s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? '' : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
      s.boxShadow, `${s.borderTopColor} ${s.borderBottomColor} ${s.borderTopWidth} ${s.borderBottomWidth}`, s.backgroundColor, s.color,
      s.textDecorationLine, s.opacity, s.transform, pseudo ? s.content : ''].join('|');
  };
  const lookAll = (el) => [el, el.parentElement, el.firstElementChild].filter(Boolean)
    .map((e) => look(e) + look(e, '::before') + look(e, '::after')).join('#');
  const deepActive = () => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };
  // Colours: any CSS colour to [r, g, b, a] through a 1-pixel canvas, and the WCAG contrast ratio (axe uses the same formula).
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const cx = canvas.getContext('2d', { willReadFrequently: true });
  const seenColours = new Map();
  const rgba = (c) => {
    if (!c || c === 'transparent' || c === 'none') return [0, 0, 0, 0];
    if (seenColours.has(c)) return seenColours.get(c);
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = '#000';
    cx.fillStyle = c;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const v = [d[0], d[1], d[2], d[3] / 255];
    seenColours.set(c, v);
    return v;
  };
  const blend = (top, under) => {
    const a = top[3];
    return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
  };
  // The colour behind an element: its own and its ancestors' backgrounds. null over a background image (can't tell).
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none') return null;
      const c = rgba(s.backgroundColor);
      if (c[3] > 0) {
        layers.push(c);
        if (c[3] >= 1) break;
      }
    }
    let out = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out);
    return out;
  };
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (fg, bg) => {
    if (!fg || !bg) return null;
    const a = fg[3] < 1 ? blend(fg, bg) : fg;
    const [x, y] = [lum(a), lum(bg)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  // The colours of a box-shadow's visible layers (Tailwind lists transparent and zero-size layers first).
  const shadowColours = (shadow) => {
    if (!shadow || shadow === 'none') return [];
    const layers = shadow.split(/,(?![^(]*\))/);
    const out = [];
    for (const l of layers) {
      const c = /(rgba?\([^)]+\)|#[0-9a-f]{3,8}|color\([^)]+\)|oklch\([^)]+\)|oklab\([^)]+\))/i.exec(l);
      if (!c) continue;
      const sizes = l.replace(c[1], '').match(/-?[\d.]+px/g) ?? [];
      if (!sizes.some((v) => parseFloat(v) !== 0)) continue; // all zero: nothing shows
      const v = rgba(c[1]);
      if (v[3] > 0) out.push(v);
    }
    return out;
  };
  window.__pw = { cssPath, structure, describe, lookAll, deepActive, before: new WeakMap(), rgba, blend, bgOf, contrast, shadowColours, beforeStyle: new WeakMap() };
}

/** The styles of every focusable element before anything is focused. */
function snapshotFocusables() {
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"], iframe';
  document.activeElement?.blur?.();
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    window.__pw.before.set(el, window.__pw.lookAll(el));
    const st = getComputedStyle(el);
    window.__pw.beforeStyle.set(el, { bg: window.__pw.bgOf(el), border: st.borderTopColor, borderWidth: st.borderTopWidth });
    n++;
  }
  window.scrollTo(0, 0);
  return n;
}

/** After a Tab press: what has focus, whether it looks any different, and whether it's covered. */
function focusState() {
  const pw = window.__pw;
  const el = pw.deepActive();
  if (!el || el === document.body || el === document.documentElement) return { end: true };
  // Focus styles often fade in (transition-all): jump to where they end, or the ring is measured half drawn.
  for (const e of [el, el.parentElement, el.firstElementChild]) for (const t of e?.getAnimations?.() ?? []) if (t instanceof CSSTransition) t.finish();
  const r = el.getBoundingClientRect();
  const visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const before = pw.before.get(el);
  const changed = before === undefined ? true : before !== pw.lookAll(el);
  // Covered: every sample point inside the element hits something else that's fixed or sticky.
  // Partly covered (2.4.12): any sample point does.
  let covered = false;
  let partly = false;
  let by = null;
  // Only the part a scrolling box or carousel lets show: a slide half scrolled out has nothing to hide past its box's edge.
  const c = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  // Not the body or html: their overflow belongs to the window (body { overflow-x: hidden } clips nothing on the page).
  for (let n = el.parentElement ?? el.getRootNode().host; n && n !== document.documentElement && n !== document.body; n = n.parentElement ?? n.getRootNode().host) {
    const s = getComputedStyle(n);
    if (s.position === 'fixed') break;
    const b = n.getBoundingClientRect();
    if (s.overflowX !== 'visible') { c.left = Math.max(c.left, b.left); c.right = Math.min(c.right, b.right); }
    if (s.overflowY !== 'visible') { c.top = Math.max(c.top, b.top); c.bottom = Math.min(c.bottom, b.bottom); }
  }
  if (visible && c.right - c.left > 1 && c.bottom - c.top > 1) {
    const w = c.right - c.left;
    const h = c.bottom - c.top;
    const pts = [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85], [0.5, 0.1], [0.5, 0.9], [0.1, 0.5], [0.9, 0.5]].map(([x, y]) => [c.left + w * x, c.top + h * y]);
    // Inside a web component, the page sees only its host: ask the element's own shadow root, and follow hosts going up.
    const root = el.getRootNode();
    const inside = (outer, inner) => { for (let n = inner; n; n = n.parentNode ?? n.host) if (n === outer) return true; return false; };
    const hits = pts.map(([x, y]) => {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
      const hit = (root.elementFromPoint ? root : document).elementFromPoint(x, y);
      if (!hit || inside(el, hit) || inside(hit, el)) return false;
      for (let p = hit; p; p = p.parentElement ?? p.getRootNode().host) {
        // A sticky or fixed box the element is inside (a sticky header's own links) doesn't hide it.
        if (inside(p, el)) return false;
        const pos = getComputedStyle(p).position;
        if (pos === 'fixed' || pos === 'sticky') return p;
      }
      return false;
    });
    covered = hits.slice(0, 5).every(Boolean);
    partly = hits.some(Boolean);
    // What covers it, so 25 links behind one cookie pop-up read as one cause.
    const p = hits.find(Boolean);
    if (p) by = `${p.tagName.toLowerCase()}${p.id ? `#${p.id}` : [...p.classList].slice(0, 2).map((c) => `.${c}`).join('')}`;
  }
  return { end: false, opened: window.__pwOpened?.length ?? 0, key: pw.cssPath(el) + '|' + el.outerHTML.length, iframe: el.tagName === 'IFRAME', node: pw.describe(el), changed, visible, covered, partly, by };
}

/** Records focus moving in the page, so a Tab press that ends up somewhere else (or nowhere) shows. */
function focusLog(on) {
  const pw = window.__pw;
  if (!on) { pw.focusOff?.(); return null; }
  pw.focusEvents = [];
  // The elements themselves are kept: two identical widgets can share a CSS path, which would make one look like the other.
  const rec = (type) => (e) => pw.focusEvents.push({ type, el: e.target instanceof Element ? e.target : null, path: e.target instanceof Element ? pw.cssPath(e.target) : '', to: e.relatedTarget instanceof Element ? pw.cssPath(e.relatedTarget) : '' });
  const fin = rec('in');
  const fout = rec('out');
  document.addEventListener('focusin', fin, true);
  document.addEventListener('focusout', fout, true);
  pw.focusOff = () => { document.removeEventListener('focusin', fin, true); document.removeEventListener('focusout', fout, true); };
  return null;
}

/** The focus events since the last call: whether focus moved by itself, or an element blurred itself. The elements are kept for describeFocus. */
function takeFocusEvents() {
  const pw = window.__pw;
  const ev = pw.focusEvents ?? [];
  pw.focusEvents = [];
  const ins = ev.filter((e) => e.type === 'in');
  // Focus moved by itself: a second element got focus after the one Tab moved to, and isn't inside it (a widget passing focus to its active child is fine).
  let moved = null;
  if (ins.length >= 2) {
    const first = ins[0].el;
    const last = ins.at(-1).el;
    if (first && last && first !== last && !first.contains(last)) moved = { from: ins[0].path, to: ins.at(-1).path };
    pw.focusMoved = moved ? first : null;
  }
  // Blurred itself: focus went in, then out to nothing, with no Tab in between.
  const lastIn = ins.at(-1);
  const blurred = lastIn && ev.at(-1)?.type === 'out' && ev.at(-1).el === lastIn.el && !ev.at(-1).to ? lastIn.path : null;
  pw.focusBlurred = blurred ? lastIn.el : null;
  return { moved, blurred };
}

/** The element takeFocusEvents found ('moved' or 'blurred'), described with why. */
function describeFocus(kind, why) {
  const el = kind === 'moved' ? window.__pw.focusMoved : window.__pw.focusBlurred;
  return el?.isConnected ? window.__pw.describe(el, why) : null;
}

/**
 * More about the focused element, for focus order (2.4.3) and the focus
 * indicator's contrast (1.4.11): where it is on the page, whether it's
 * fixed, whether it's hidden, and how its focus indicator compares.
 */
function focusExtra() {
  const pw = window.__pw;
  const el = pw.deepActive();
  if (!el || el === document.body || el === document.documentElement) return null;
  const r = el.getBoundingClientRect();
  let fixed = false;
  for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
    const pos = getComputedStyle(p).position;
    if (pos === 'fixed' || pos === 'sticky') { fixed = true; break; }
  }
  // Hidden: skip links (to #something) are allowed to be off screen; so are styled checkboxes and radios whose label shows.
  let hidden = null;
  const skip = el.matches('a[href^="#"]');
  const labelled = el.matches('input[type=checkbox], input[type=radio], input[type=file]') && el.labels?.[0]?.getBoundingClientRect().width > 0;
  if (el.closest('[aria-hidden="true"]')) hidden = 'it is inside aria-hidden, so screen readers are told it isn\u2019t there';
  else if (!skip && !labelled) {
    if (r.width <= 1 || r.height <= 1) hidden = 'it has no size, so there\u2019s nothing to see';
    else if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) hidden = 'it is transparent or hidden, so there\u2019s nothing to see';
    else if (r.right + scrollX <= 0 || r.bottom + scrollY <= 0) hidden = 'it is off the edge of the page';
  }
  // The focus indicator: an outline (the browser's own counts as fine), a shadow, or a change of background or border.
  const s = getComputedStyle(el);
  const around = pw.bgOf(el.parentElement ?? el);
  const was = pw.beforeStyle.get(el);
  let indicator = null;
  const shadows = pw.shadowColours(s.boxShadow);
  let browser = false;
  if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1) {
    browser = s.outlineStyle === 'auto';
    indicator = browser ? null : { how: 'outline', ratio: pw.contrast(pw.rgba(s.outlineColor), around), width: parseFloat(s.outlineWidth) };
  } else if (shadows.length) {
    indicator = { how: 'shadow', ratio: Math.max(...shadows.map((c) => pw.contrast(c, around) ?? 0)) };
  } else if (was) {
    const bg = pw.bgOf(el);
    if (was.bg && bg && was.bg.join() !== bg.join()) indicator = { how: 'background', ratio: pw.contrast(bg, was.bg) };
    else if (was.border !== s.borderTopColor && parseFloat(s.borderTopWidth) >= 1) indicator = { how: 'border', ratio: pw.contrast(pw.rgba(s.borderTopColor), pw.rgba(was.border)), width: Math.min(...[s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(parseFloat)) };
  }
  return { y: r.top + scrollY, h: r.height, vh: innerHeight, fixed, hidden, browser,
    indicator: indicator && indicator.ratio !== null ? { how: indicator.how, ratio: Math.round(indicator.ratio * 100) / 100, width: indicator.width ?? null } : null };
}

/** Elements with a positive tabindex: they come first in the Tab order, whatever their place on the page. */
function positiveTabindex() {
  return [...document.querySelectorAll('[tabindex]')].filter((el) => parseInt(el.getAttribute('tabindex'), 10) > 0).slice(0, 10)
    .map((el) => window.__pw.describe(el, `tabindex="${el.getAttribute('tabindex')}" puts this first in the Tab order, ahead of everything before it on the page. Use tabindex="0" and move it in the page instead.`));
}

/** Text that is cut off now but wasn't when `mark` was true: an overflow:hidden box too small for its text. */
function clippedText(mark) {
  const out = [];
  const boxes = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.nodeValue.trim().length > 2 ? 1 : 3) });
  for (let t = walker.nextNode(), i = 0; t && i < 4000; t = walker.nextNode(), i++) {
    let e = t.parentElement;
    for (let d = 0; e && d < 5 && e !== document.body; d++, e = e.parentElement) {
      const s = getComputedStyle(e);
      if ((s.overflowX === 'hidden' || s.overflowX === 'clip' || s.overflowY === 'hidden' || s.overflowY === 'clip') && s.display !== 'none') {
        boxes.add(e);
        break;
      }
    }
  }
  for (const b of boxes) {
    const r = b.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.height > innerHeight * 3) continue;
    const s = getComputedStyle(b);
    // Text hidden on purpose: a logo drawn as a picture with its text pushed out of sight, or text for screen readers only.
    if (r.width <= 2 || r.height <= 2 || Math.abs(parseFloat(s.textIndent)) >= r.width || parseFloat(s.fontSize) === 0
      || window.__pw.rgba(s.color)[3] === 0) continue;
    const cut = ((s.overflowY === 'hidden' || s.overflowY === 'clip') && b.scrollHeight > b.clientHeight + 2)
      || ((s.overflowX === 'hidden' || s.overflowX === 'clip') && b.scrollWidth > b.clientWidth + 2 && s.whiteSpace !== 'normal');
    if (mark) { if (cut) b.dataset.pwClipped = '1'; continue; }
    if (cut && !b.dataset.pwClipped) out.push(window.__pw.describe(b, 'With more line, letter and word spacing, this box cuts off its text.'));
  }
  if (!mark) for (const e of document.querySelectorAll('[data-pw-clipped]')) delete e.dataset.pwClipped;
  return out;
}

function spacingOn(on) {
  let st = document.getElementById('__pw_spacing');
  if (!on) { st?.remove(); return; }
  st = document.createElement('style');
  st.id = '__pw_spacing';
  st.textContent = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';
  document.head.appendChild(st);
}

/**
 * Resize text (1.4.4). With `mark`, notes the page as it is: boxes that already
 * cut their text off, and text that already overlaps other text. Without, after
 * zooming: boxes that now cut their text off (a failure, or a check when they
 * end it with an ellipsis or a line clamp, which shows text is missing) and text
 * that now overlaps other text (a check). Fixed and sticky bars, and text hidden
 * on purpose, are left out.
 */
function resizeState(mark) {
  const pw = window.__pw;
  window.scrollTo(0, 0);
  const shown = (el) => el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true;
  const pinned = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const p = getComputedStyle(e).position;
      if (p === 'fixed' || p === 'sticky') return true;
    }
    return false;
  };
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.nodeValue.trim().length > 2 ? 1 : 3) });
  for (let t = walker.nextNode(); t && texts.length < 1500; t = walker.nextNode()) {
    const el = t.parentElement;
    if (!el || el.closest('script, style, noscript, svg, [aria-hidden=true], option')) continue;
    texts.push(t);
  }
  // Boxes that hide what overflows them, holding text.
  const boxes = new Set();
  for (const t of texts) {
    let e = t.parentElement;
    for (let d = 0; e && d < 5 && e !== document.body; d++, e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/hidden|clip/.test(`${s.overflowX} ${s.overflowY}`)) { boxes.add(e); break; }
    }
  }
  const cut = new Map();
  for (const b of boxes) {
    const r = b.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2 || r.height > innerHeight * 3 || !shown(b)) continue;
    const s = getComputedStyle(b);
    if (Math.abs(parseFloat(s.textIndent)) >= r.width || parseFloat(s.fontSize) === 0 || pw.rgba(s.color)[3] === 0) continue;
    // Text for screen readers only.
    if (/rect\(0(px)?,? ?0(px)?/.test(s.clip) || /inset\(50%/.test(s.clipPath)) continue;
    const y = /hidden|clip/.test(s.overflowY) && b.scrollHeight > b.clientHeight + 2;
    const x = /hidden|clip/.test(s.overflowX) && b.scrollWidth > b.clientWidth + 2 && s.whiteSpace !== 'normal';
    if (!x && !y) continue;
    // Slides and tabs scrolled out of a carousel's box aren't text that got cut off.
    if (b.matches('[class*=carousel i], [class*=slider i], [class*=swiper i], [class*=slick i], [class*=marquee i], [class*=ticker i], [role=tablist], [aria-roledescription=carousel]')) continue;
    cut.set(b, s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none') ? 'ellipsis' : 'cut');
  }
  // Text for screen readers only (an sr-only span, a skip link until it's focused), here or up to 3 levels up.
  const hiddenText = (el) => {
    for (let e = el, d = 0; e && d < 4 && e !== document.body; d++, e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/rect\(0(px)?,? ?0(px)?/.test(s.clip) || /inset\(50%/.test(s.clipPath)) return true;
      const r = e.getBoundingClientRect();
      if (r.width <= 1 && r.height <= 1 && /hidden|clip/.test(s.overflow)) return true;
    }
    return false;
  };
  // Each line of each text (not its element's box, nor one box round a link that wraps), for overlaps.
  const rects = [];
  for (const t of texts) {
    const el = t.parentElement;
    // Text in a box that cuts it off is reported as cut off; its hidden lines overlap nothing anyone sees.
    if (pinned(el) || !shown(el) || hiddenText(el) || [...cut.keys()].some((b) => b.contains(el))) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) {
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.left > innerWidth) continue;
      rects.push({ el, r });
    }
    if (rects.length >= 900) break;
  }
  pw.textId ??= new WeakMap();
  let next = pw.textNext ?? 0;
  const id = (el) => { if (!pw.textId.has(el)) pw.textId.set(el, next++); return pw.textId.get(el); };
  const overlaps = new Map();
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w <= 0 || h <= 0) continue;
      const small = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if (w * h < small * 0.3) continue;
      overlaps.set(`${id(a.el)}|${id(b.el)}`, [a.el, b.el]);
    }
  }
  pw.textNext = next;
  if (mark) {
    pw.resizeBefore = { cut: new Set(cut.keys()), overlaps: new Set(overlaps.keys()), shown: new WeakSet(rects.map((x) => x.el)) };
    return null;
  }
  const before = pw.resizeBefore ?? { cut: new Set(), overlaps: new Set(), shown: new WeakSet() };
  const out = { fail: [], review: [], overlap: [] };
  for (const [b, how] of cut) {
    if (before.cut.has(b) || out.fail.length + out.review.length >= 25) continue;
    if (how === 'ellipsis') out.review.push(pw.describe(b, 'Zoomed to 200%, this box shortens its text with “…”, so some of it no longer shows. Check the full text can still be read, or let the box grow.'));
    else out.fail.push(pw.describe(b, 'Zoomed to 200%, this box cuts off text that showed in full before. Let it grow with its text: avoid fixed heights and overflow: hidden on boxes that hold text.'));
  }
  for (const [k, [a, b]] of overlaps) {
    if (before.overlaps.has(k) || !before.shown.has(a) || !before.shown.has(b) || out.overlap.length >= 15) continue;
    const said = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    out.overlap.push(pw.describe(a, `Zoomed to 200%, this text overlaps “${said}”, which it didn’t before. Check both can still be read.`));
  }
  pw.resizeBefore = null;
  return out;
}

/** At 320 px: does the page scroll sideways, and which elements stick out (not counting ones inside a scrolling box). */
function reflowState() {
  const vw = document.documentElement.clientWidth;
  const scrolls = document.documentElement.scrollWidth > vw + 2;
  const out = [];
  const review = [];
  const all = document.body.querySelectorAll('*');
  for (let i = 0; i < all.length && out.length + review.length < 40; i++) {
    const el = all[i];
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right <= vw + 2 || r.left >= vw) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.position === 'fixed' || el.closest('[aria-hidden="true"]')) continue;
    // Only the outermost element that sticks out; its children follow it.
    let parentOut = false;
    let inScroller = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.overflowX === 'auto' || ps.overflowX === 'scroll') { inScroller = true; break; }
      if (p.getBoundingClientRect().right > vw + 2) { parentOut = true; break; }
      // Cut off by something that fits (overflow hidden or clip, or the edge of an SVG): it can't make the page scroll.
      if (ps.overflowX === 'hidden' || ps.overflowX === 'clip' || p instanceof SVGSVGElement && !(p.parentElement instanceof SVGElement)) { inScroller = true; break; }
    }
    if (parentOut || inScroller) continue;
    // Tables, maps, diagrams, code and media may need two-dimensional scrolling: a person decides.
    const exempt = el.matches('table, pre, code, canvas, svg, video, iframe, img, map, [role=grid], [role=img]');
    (exempt || !scrolls ? review : out).push(window.__pw.describe(el, `This sticks out ${Math.round(r.right - vw)}px past a 320px-wide screen${scrolls ? ', so the page scrolls sideways' : ''}.`));
  }
  return { scrolls, fail: out, review };
}

/** Menu toggles in the header or navigation that are closed: safe to open (no forms, no links). */
function menuToggles() {
  const pw = window.__pw;
  const found = [];
  for (const b of document.querySelectorAll('header button[aria-expanded="false"], nav button[aria-expanded="false"], [role=banner] button[aria-expanded="false"], [role=navigation] button[aria-expanded="false"], button[aria-controls][aria-expanded="false"][aria-haspopup]')) {
    const r = b.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || b.closest('form') || b.disabled) continue;
    found.push(pw.cssPath(b));
    if (found.length >= 2) break;
  }
  return found;
}

/**
 * Buttons that open a basket, search or other pop-up panel (the steps of a
 * shopping journey that don't send anything), as { path, kind }: at most one
 * of each kind, not menu toggles (those are opened already), never links that
 * go to another page, and never anything that adds, buys or removes.
 */
function panelToggles(skip) {
  const pw = window.__pw;
  const out = [];
  const kinds = new Set();
  const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  const sel = 'header button, header [role=button], header a[href^="#"], header a[href^="javascript:" i], [role=banner] button, [role=banner] a[href^="#"], button[aria-haspopup=dialog], button[aria-haspopup=true]';
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || el.disabled || el.closest('form') || el.getAttribute('aria-expanded') === 'true') continue;
    const path = pw.cssPath(el);
    if (skip.includes(path)) continue;
    const n = name(el);
    if (/\b(add|buy|checkout|check out|pay|remove|delete|empty|clear|update|proceed|subscribe|sign ?out|log ?out)\b/i.test(n)) continue;
    const id = `${el.id} ${el.className} ${el.getAttribute('aria-controls') ?? ''}`;
    const kind = /\b(basket|cart|bag|trolley)\b/i.test(n) || /mini-?cart|basket|cart\b/i.test(id) ? 'basket open'
      : /\bsearch\b/i.test(n) || /search/i.test(id) ? 'search open'
        : el.matches('[aria-haspopup=dialog], [aria-haspopup=true]') ? 'pop-up open' : null;
    if (!kind || kinds.has(kind)) continue;
    kinds.add(kind);
    out.push({ path, kind });
    if (out.length >= 3) break;
  }
  return out;
}

/** What's shown on the page now (visible dialogs and elements a toggle controls), to tell whether a click opened anything. */
function shownPanels() {
  const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
  const ids = [...document.querySelectorAll('[aria-controls]')].flatMap((b) => b.getAttribute('aria-controls').split(/\s+/)).filter(Boolean);
  const els = [...document.querySelectorAll('dialog[open], [role=dialog], [aria-modal=true]'), ...ids.map((i) => document.getElementById(i)).filter(Boolean)];
  return [...new Set(els)].filter(seen).length + document.querySelectorAll('[aria-expanded=true]').length;
}

/** Click a toggle by path; whether it opened. */
function clickToggle(path) {
  const b = document.querySelector(path);
  if (!b) return false;
  b.click();
  return true;
}

/** The cookie banner's most private answer (reject or necessary only), clicked if found. */
export function answerCookieBanner() {
  const known = ['#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '.cky-btn-reject', '#truste-consent-required',
    'button[data-cookiefirst-action="reject"]', '.cc-deny', '#didomi-notice-disagree-button', '.qc-cmp2-summary-buttons button[mode="secondary"]'];
  for (const s of known) {
    const b = document.querySelector(s);
    if (b && b.getBoundingClientRect().width > 0) { b.click(); return s; }
  }
  for (const b of document.querySelectorAll('[id*=cookie i] button, [class*=cookie i] button, [id*=consent i] button, [class*=consent i] button, [id*=gdpr i] button')) {
    if (/^(reject( all)?|decline( all)?|(only |use )?(strictly )?necessary( cookies)?( only)?|essential( cookies)? only|deny)$/i.test(b.textContent.trim()) && b.getBoundingClientRect().width > 0) {
      b.click();
      return 'text';
    }
  }
  return null;
}

/** Where an element is, scrolled into view and outlined for a screenshot. */
function framed(target, on) {
  let root = document;
  let el = null;
  for (const part of target ?? []) {
    if (Array.isArray(part)) return null;
    el = root.querySelector(part);
    if (!el) return null;
    if (el.tagName === 'IFRAME') return null; // inside a frame: no reliable picture
    root = el.shadowRoot ?? el;
  }
  if (!el) return null;
  if (!on) { el.style.removeProperty('outline'); el.style.removeProperty('outline-offset'); return null; }
  el.scrollIntoView({ block: 'center', inline: 'center' });
  el.style.setProperty('outline', '3px solid #e11d48', 'important');
  el.style.setProperty('outline-offset', '2px', 'important');
  const r = el.getBoundingClientRect();
  return r.width && r.height ? { x: r.left, y: r.top, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight } : null;
}
/* c8 ignore stop */

/** Jump every running CSS transition to its end, so what's measured is what people see once it has finished moving. Loops are left alone. */
export function finishTransitions() {
  for (const t of document.getAnimations?.() ?? []) if (t instanceof CSSTransition) t.finish();
  return null;
}

// ---- From Node, driving the page ----

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait, then finish any transitions still running: menus that slide, rings that fade, banners that ease away. */
export async function settle(page, ms) {
  await pause(ms);
  await page.evaluate(finishTransitions).catch(() => {});
}

/**
 * Tab through the page: focus visible (2.4.7), not hidden (2.4.11) or partly
 * hidden (2.4.12), no trap (2.1.2), and nothing happening on focus alone
 * (3.2.1). Runs inside guarded(), so a focus that would load a page is
 * stopped and noted instead.
 */
export async function keyboardWalk(page, results, ctx = {}) {
  await page.evaluate(installHelpers);
  const count = await page.evaluate(snapshotFocusables);
  const ids = ['pw-focus-visible', 'pw-focus-appearance', 'pw-focus-obscured', 'pw-focus-obscured-enhanced', 'pw-keyboard-trap', 'pw-on-focus', 'pw-focus-order'];
  ctx.weakFocus = [];
  if (!count) {
    for (const id of ids) place(results, id, { tested: false });
    return;
  }
  const order = [];
  let prev = null;
  const invisible = [];
  const covered = [];
  const partly = [];
  const trapped = [];
  const onFocus = [];
  const appearance = { fail: [], review: [], judged: 0, ok: 0 };
  const seen = new Set();
  const { watch } = await guarded(page, async (w) => {
    await page.evaluate(focusLog, true);
    let last = null;
    let same = 0;
    let tried = 0;
    let opened = 0;
    let windows = 0;
    for (let i = 0; i < Math.min(MAX_TABS, count + 2); i++) {
      await page.keyboard.press('Tab');
      const s = await page.evaluate(focusState);
      const f = await page.evaluate(takeFocusEvents);
      // Something tried to load a page or open a window as focus arrived.
      const nav = w.tried.slice(tried).find((t) => t.type === 'Document');
      tried = w.tried.length;
      const win = w.opened.length > opened || (s.opened ?? 0) > windows;
      opened = w.opened.length;
      windows = s.opened ?? windows;
      if (!s.end && (nav || win)) onFocus.push({ ...s.node, why: nav ? `Focusing this element tried to load ${nav.url.slice(0, 120)} (stopped by the scan).` : 'Focusing this element opened a new window or tab.' });
      if (f.moved && !s.end) {
        const n = await page.evaluate(describeFocus, 'moved', 'When this element got focus, focus moved somewhere else by itself.');
        if (n) onFocus.push(n);
      }
      if (s.end) {
        if (f.blurred) {
          const n = await page.evaluate(describeFocus, 'blurred', 'This element took focus away from itself as soon as it got it, so keyboard users can\u2019t reach it.');
          if (n) onFocus.push(n);
        }
        break;
      }
      if (s.key === last && !s.iframe) {
        if (++same >= 2) { trapped.push(s.node); break; }
        continue;
      }
      same = 0;
      last = s.key;
      if (seen.has(s.key)) break; // back to the start: walked the whole page
      seen.add(s.key);
      const x = await page.evaluate(focusExtra);
      if (x?.hidden) order.push({ ...s.node, why: `Keyboard focus lands here, but ${x.hidden}.` });
      if (x && !x.fixed && !x.hidden) {
        // Back up the page by more than a screen: the order may not follow the reading order.
        if (prev && prev.y - x.y > x.vh) order.push({ ...prev.node, why: `After this element, Tab jumps back up the page by about ${Math.round((prev.y - x.y) / x.vh)} screens. Check the focus order follows the reading order.` });
        prev = { y: x.y, node: s.node };
      }
      if (x?.indicator && x.indicator.ratio < 3 && s.visible && s.changed) {
        ctx.weakFocus.push({ ...s.node, why: `The focus indicator (${x.indicator.how}) has a contrast of ${x.indicator.ratio}:1 with what\u2019s around it; 1.4.11 asks for 3:1.` });
      }
      if (!s.visible) continue; // skip links and the like are off screen until focused; covered elsewhere
      if (!s.changed) invisible.push({ ...s.node, why: 'Nothing about this element (or its parent) looked different with keyboard focus on it.' });
      // Focus appearance (2.4.13): a ring at least 2 px thick with 3:1 against how it looked; the browser's own is exempt.
      else if (x && !x.hidden) {
        const ind = x.indicator;
        appearance.judged++;
        if (x.browser) appearance.ok++;
        else if (ind && ind.width !== null) {
          if (ind.width >= 2 && ind.ratio >= 3) appearance.ok++;
          else appearance.fail.push({ ...s.node, why: `The focus indicator is ${ind.width < 2 ? `a ${ind.width} px ${ind.how}` : `${/^[aeiou]/.test(ind.how) ? 'an' : 'a'} ${ind.how}`}${ind.ratio < 3 ? ` with a contrast of ${ind.ratio}:1` : ''}. 2.4.13 asks for at least 2 CSS pixels all round, with 3:1 against how it looked before.` });
        } else appearance.review.push({ ...s.node, why: ind ? `The focus indicator is a change of ${ind.how} (contrast ${ind.ratio}:1). Check it’s at least as big as a 2 px line round the element, with 3:1 against how it looked before.` : 'Something changed with focus, but not an outline, border, shadow or background. Check the change is at least as big as a 2 px line round the element, with 3:1 against how it looked before.' });
      }
      if (s.covered) covered.push({ ...s.node, why: `With focus on it, this element was completely behind a fixed or sticky element${s.by ? ` (${s.by})` : ''}.` });
      else if (s.partly) partly.push({ ...s.node, why: `With focus on it, part of this element was behind a fixed or sticky element${s.by ? ` (${s.by})` : ''}.` });
    }
    await page.evaluate(focusLog, false);
  });
  const tested = seen.size > 0;
  place(results, 'pw-focus-visible', { fail: invisible, tested });
  // Elements with no visible focus fail 2.4.7, and so 2.4.13 too.
  place(results, 'pw-focus-appearance', { fail: dedupe([...appearance.fail, ...invisible]).slice(0, 20), review: dedupe(appearance.review).slice(0, 10), tested: tested && appearance.judged + invisible.length > 0 });
  place(results, 'pw-focus-obscured', { fail: covered, tested });
  // Fully hidden is partly hidden too.
  place(results, 'pw-focus-obscured-enhanced', { fail: [...covered, ...partly], tested });
  place(results, 'pw-keyboard-trap', { fail: trapped, tested });
  place(results, 'pw-on-focus', { fail: dedupe(onFocus), tested: tested || onFocus.length > 0 });
  place(results, 'pw-focus-order', { review: dedupe([...await page.evaluate(positiveTabindex), ...order]), tested });
  results.signals = { ...results.signals, focusBlocked: watch.tried.length };
  await page.evaluate(() => document.activeElement?.blur?.());
}

/** One node per element. */
export function dedupe(nodes) {
  const seen = new Set();
  return nodes.filter((n) => {
    const k = JSON.stringify(n.target);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Stop anything opening a new window: window.open, and links or forms with a target. */
function windowTrap(on) {
  const t = window.__pwTrap;
  if (!on) {
    if (t) {
      window.open = t.open;
      document.removeEventListener('click', t.click, true);
      document.removeEventListener('submit', t.submit, true);
      window.__pwTrap = null;
    }
    return null;
  }
  if (t) return null;
  const opened = (window.__pwOpened = []);
  const away = (target) => target && !['_self', '_parent', '_top', ''].includes(target.toLowerCase());
  const trap = { open: window.open };
  window.open = function open(url) { opened.push(String(url ?? '')); return null; };
  trap.click = (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href], area[href]') : null;
    if (a && away(a.getAttribute('target'))) { opened.push(a.href); e.preventDefault(); }
  };
  trap.submit = (e) => {
    if (away(e.target?.getAttribute?.('target'))) { opened.push(e.target.action); e.preventDefault(); }
  };
  document.addEventListener('click', trap.click, true);
  document.addEventListener('submit', trap.submit, true);
  window.__pwTrap = trap;
  return null;
}

/** Static files a page may fetch while we act on it: stylesheets, scripts, fonts, images, media. */
const STATIC = new Set(['Stylesheet', 'Script', 'Font', 'Image', 'Media', 'Manifest', 'TextTrack']);

/**
 * Run `fn` with every request it starts blocked, except GETs for static
 * files, so nothing we do to a page (changing a select, pressing Tab) can
 * send anything to the site or load another page. Navigations are aborted
 * (the page stays put); new windows are closed. `fn` gets a live `watch`
 * ({ tried, opened }) to see what was stopped as it goes.
 */
export async function guarded(page, fn) {
  const cdp = await page.createCDPSession();
  const watch = { tried: [], opened: [] };
  cdp.on('Fetch.requestPaused', (e) => {
    const { method, url } = e.request;
    if (method === 'GET' && STATIC.has(e.resourceType)) {
      cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
      return;
    }
    watch.tried.push({ method, type: e.resourceType, url });
    cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: e.resourceType === 'Document' ? 'Aborted' : 'BlockedByClient' }).catch(() => {});
  });
  const self = page.target();
  const onTarget = async (t) => {
    if (t.opener() !== self) return;
    watch.opened.push(t.url());
    try { await (await t.page())?.close(); } catch {}
  };
  const browser = page.browser();
  browser.on('targetcreated', onTarget);
  const before = page.url();
  let result;
  try {
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    // A new tab or window is its own page, out of reach of this one's blocking: stop links and
    // forms that open one, and window.open, in the page itself (closing it afterwards is too late).
    await page.evaluate(windowTrap, true).catch(() => {});
    result = await fn(watch);
  } finally {
    watch.opened.push(...(await page.evaluate(() => window.__pwOpened ?? []).catch(() => [])));
    await page.evaluate(windowTrap, false).catch(() => {});
    browser.off('targetcreated', onTarget);
    await cdp.send('Fetch.disable').catch(() => {});
    await cdp.detach().catch(() => {});
  }
  return {
    result, watch,
    navigated: watch.tried.some((t) => t.type === 'Document') || page.url() !== before,
    posted: watch.tried.some((t) => t.method !== 'GET'),
  };
}

/**
 * Event listeners on the window (no selector) or on the elements a selector
 * matches (at most `max`, since asking is slow), over the DevTools protocol:
 * [{ path, types }] with each element's CSS path and the event types it
 * listens for. Listeners added to a parent (delegated) aren't the element's.
 */
export async function listeners(page, selector = null, { max = 300 } = {}) {
  await page.evaluate(installHelpers);
  const cdp = await page.createCDPSession();
  try {
    const types = async (objectId) => [...new Set((await cdp.send('DOMDebugger.getEventListeners', { objectId, depth: 0 })).listeners.map((l) => l.type))].sort();
    if (!selector || selector === 'document') {
      const what = selector ?? 'window';
      const { result } = await cdp.send('Runtime.evaluate', { expression: what });
      return [{ path: what, types: await types(result.objectId) }];
    }
    const { result } = await cdp.send('Runtime.evaluate', { expression: `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).slice(0, ${Number(max)})` });
    const { result: props } = await cdp.send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true });
    const out = [];
    for (const p of props) {
      if (!/^\d+$/.test(p.name) || !p.value?.objectId) continue;
      const t = await types(p.value.objectId);
      if (!t.length) continue;
      const { result: path } = await cdp.send('Runtime.callFunctionOn', { objectId: p.value.objectId, functionDeclaration: 'function () { return window.__pw.cssPath(this); }', returnByValue: true });
      out.push({ path: path.value, types: t });
    }
    return out;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Text spacing (1.4.12): set WCAG's spacing and look for text that's newly cut off. */
export async function textSpacing(page, results) {
  await page.evaluate(installHelpers);
  await page.evaluate(clippedText, true);
  await page.evaluate(spacingOn, true);
  await settle(page, 300);
  const cut = await page.evaluate(clippedText, false);
  await page.evaluate(spacingOn, false);
  place(results, 'pw-text-spacing', { fail: cut });
}

/** Browser zoom at 200% on the 1366 × 768 desktop: what 1366 × 768 looks like with each CSS pixel drawn twice as big. */
export const ZOOMED = { width: 683, height: 384, deviceScaleFactor: 2, isMobile: false, hasTouch: false };

/**
 * Resize text (1.4.4), desktop: the page zoomed to 200% the way a browser does
 * it (half the CSS pixels across, each drawn twice the size, so media queries
 * respond as they would), compared with the page as it was. Text newly cut off
 * fails; text shortened with an ellipsis, or newly overlapping other text,
 * needs a check. The viewport is put back afterwards.
 */
export async function resizeText(page, results, { wait = 600 } = {}) {
  const was = page.viewport();
  await page.evaluate(installHelpers);
  await page.evaluate(resizeState, true);
  let r;
  try {
    await page.setViewport(ZOOMED);
    await settle(page, wait);
    r = await page.evaluate(resizeState, false);
  } finally {
    if (was) await page.setViewport(was);
    await settle(page, 300);
  }
  place(results, 'pw-resize-text', { fail: dedupe(r.fail), review: dedupe(r.review) });
  place(results, 'pw-resize-overlap', { review: dedupe(r.overlap) });
}

/** Reflow (1.4.10) at 320 CSS pixels wide. Changes the viewport, so it runs last. */
export async function reflow(page, results) {
  await page.setViewport({ width: 320, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await settle(page, 600);
  await page.evaluate(installHelpers);
  const r = await page.evaluate(reflowState);
  place(results, 'pw-reflow', { fail: r.fail, review: r.review });
}

/**
 * Page states: each closed menu toggle in the header opened, then the basket,
 * search or pop-up panel opened (the parts of a shopping journey that need no
 * request: adding to the basket would), then the cookie banner answered
 * (rejecting, the private choice), with axe run again in each. Stops if a click
 * navigates away.
 */
export async function pageStates(page, results, runAxe) {
  await page.evaluate(installHelpers);
  const url = page.url();
  const states = [];
  const menus = await page.evaluate(menuToggles);
  for (const path of menus) {
    if (!(await page.evaluate(clickToggle, path))) continue;
    await settle(page, 700);
    if (page.url() !== url) return states;
    const n = mergeState(results, await runAxe(), 'menu open');
    states.push({ state: 'menu open', added: n });
    await page.evaluate(clickToggle, path).catch(() => {});
    await pause(300);
  }
  for (const { path, kind } of await page.evaluate(panelToggles, menus)) {
    const shown = await page.evaluate(shownPanels);
    if (!(await page.evaluate(clickToggle, path))) continue;
    await settle(page, 700);
    if (page.url() !== url) return states;
    // Only when something opened: a button that did nothing adds no state.
    if ((await page.evaluate(shownPanels)) > shown) states.push({ state: kind, added: mergeState(results, await runAxe(), kind) });
    // Close it: Escape, then the toggle again if it's still open.
    await page.keyboard.press('Escape').catch(() => {});
    await pause(300);
    if ((await page.evaluate(shownPanels)) > shown) await page.evaluate(clickToggle, path).catch(() => {});
    await pause(300);
  }
  const banner = await page.evaluate(answerCookieBanner);
  if (banner) {
    await settle(page, 900);
    if (page.url() !== url) return states;
    states.push({ state: 'cookie banner answered', added: mergeState(results, await runAxe(), 'cookie banner answered') });
  }
  return states;
}

/** Cropped pictures of the worst failing elements, outlined, as JPEG data URIs. */
export async function screenshots(page, results) {
  const order = { critical: 4, serious: 3, moderate: 2, minor: 1 };
  const picks = [];
  const keys = new Set();
  for (const r of [...results.violations].sort((a, b) => (order[b.impact] ?? 0) - (order[a.impact] ?? 0))) {
    for (const n of r.nodes) {
      const k = `${r.id}|${JSON.stringify(n.target)}`;
      if (keys.has(k) || n.state) continue;
      keys.add(k);
      picks.push({ rule: r.id, node: n });
      if (picks.length >= MAX_SHOTS) break;
    }
    if (picks.length >= MAX_SHOTS) break;
  }
  for (const p of picks) {
    try {
      const box = await page.evaluate(framed, p.node.target, true);
      if (!box) continue;
      const pad = 12;
      const x = Math.max(0, box.x - pad);
      const y = Math.max(0, box.y - pad);
      const clip = { x, y, width: Math.min(box.vw - x, box.width + pad * 2, 900), height: Math.min(box.vh - y, box.height + pad * 2, 500) };
      if (clip.width < 4 || clip.height < 4) continue;
      const data = await page.screenshot({ type: 'jpeg', quality: 60, clip, encoding: 'base64' });
      p.node.shot = `data:image/jpeg;base64,${data}`;
    } catch {
      // A picture is a nice-to-have; the result stands without it.
    } finally {
      await page.evaluate(framed, p.node.target, false).catch(() => {});
    }
  }
}
