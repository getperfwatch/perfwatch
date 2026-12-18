// What a page says and how it's laid out, read without touching anything:
//  - a small summary of the page for checks the app makes across pages
//    (navigation order, link names, where help is, search, breadcrumbs);
//  - text checks: instructions that rely on colour or position (English
//    only), headings and labels, long text with no headings, abbreviations,
//    reading level (English only), pictures of text, paragraph layout, links
//    that don't say where they go (English only) and weak text alternatives.
//
// The text checks are hints unless noted: when they find nothing, the
// criterion still needs a person. A page that isn't in English records no
// outcome for the English-only ones, never a pass.

import { francAll } from 'franc';
import { dedupe, installHelpers, place } from './a11y-checks.js';

/** Limits, so a page with thousands of links stays a small row. */
export const MAX_NAV = 100;
export const MAX_NAMES = 150;
export const MAX_HELP = 20;
const MAX_FOUND = 15;

/* c8 ignore start */
/** In the page: the summary the cross-page checks need. */
function pageSignals({ maxNav, maxNames, maxHelp }) {
  const pw = window.__pw;
  const vis = (el) => !!el && el.getClientRects().length > 0 && (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const key = (href) => {
    try {
      const u = new URL(href, location.href);
      if (u.protocol === 'tel:' || u.protocol === 'mailto:') return `${u.protocol}${decodeURIComponent(u.pathname).replace(/[\s().-]/g, '').toLowerCase()}`;
      if (!/^https?:$/.test(u.protocol)) return null;
      const path = u.pathname.replace(/\/+$/, '') || '/';
      return u.origin === location.origin ? path + u.search : u.origin + path;
    } catch { return null; }
  };
  const nameOf = (el) => {
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.innerText ?? '').join(' ');
    return clean(el.getAttribute('aria-label') || by || el.innerText || el.getAttribute('title') || el.querySelector('img[alt]')?.alt || el.querySelector('svg title')?.textContent || '');
  };
  const iconOf = (el) => {
    const use = el.querySelector('use');
    const ref = use?.getAttribute('href') || use?.getAttribute('xlink:href');
    if (ref) return `icon:${ref.split('#').pop()}`;
    const i = el.querySelector('i[class], span[class*=icon], span[class*=fa-]');
    const cls = i ? [...i.classList].filter((c) => /icon|^fa-|material/.test(c) && !/^fa-(solid|regular|light|brands)$|^fa[srlb]?$/.test(c)).sort().join('.') : '';
    return cls ? `icon:${cls}` : null;
  };
  const REPEATED = 'header, [role=banner], nav, [role=navigation], footer, [role=contentinfo], aside, [role=complementary]';
  const inMain = (el) => !!el.closest('main, [role=main]');
  const breadcrumbSel = 'nav[aria-label*=breadcrumb i], [aria-label*=breadcrumb i], .breadcrumb, .breadcrumbs, [itemtype*=BreadcrumbList]';
  const region = (el) => {
    if (el.closest('header, [role=banner]')) return 'header';
    if (el.closest('footer, [role=contentinfo]')) return 'footer';
    if (el.closest('nav, [role=navigation]')) return 'nav';
    if (el.closest('aside, [role=complementary]')) return 'aside';
    if (inMain(el)) return 'main';
    return 'other';
  };

  // Navigation: links in header and nav landmarks outside the main content, in order, each destination once.
  const navBoxes = [...document.querySelectorAll('header, [role=banner], nav, [role=navigation]')]
    .filter((b) => !inMain(b) && !b.matches(breadcrumbSel) && !b.closest(breadcrumbSel) && vis(b));
  const outer = navBoxes.filter((b) => !navBoxes.some((o) => o !== b && o.contains(b)));
  const nav = [];
  const navSeen = new Set();
  for (const box of outer) {
    for (const a of box.querySelectorAll('a[href]')) {
      if (nav.length >= maxNav || a.closest(breadcrumbSel) || !vis(a)) continue;
      const k = key(a.href);
      if (!k || navSeen.has(k)) continue;
      navSeen.add(k);
      nav.push([k, nameOf(a)]);
    }
  }

  // Names of things repeated on every page: links in header, nav, footer and sidebars by destination; icon buttons by icon.
  const names = [];
  const nameSeen = new Set();
  for (const el of document.querySelectorAll('a[href], button, [role=button]')) {
    if (names.length >= maxNames || !vis(el)) continue;
    let k = null;
    if (el.matches('a[href]') && el.closest(REPEATED) && !inMain(el)) k = key(el.href);
    else if (!clean(el.innerText)) k = iconOf(el);
    const n = nameOf(el);
    if (!k || !n || nameSeen.has(`${k}|${n}`)) continue;
    nameSeen.add(`${k}|${n}`);
    names.push({ k, n, s: pw.cssPath(el), h: el.outerHTML.slice(0, 300) });
  }

  // Help: contact and help links, phone and email links, chat widgets, in reading order.
  const help = [];
  const helpSeen = new Set();
  const HELP = /\b(help|contact|support|faqs?|customer (service|care)|live chat|chat with us)\b/i;
  const CHAT = /intercom|zendesk|zopim|drift|livechat|tawk|crisp|hubspot|freshchat|gorgias|tidio|olark|gladly|kustomer/i;
  for (const el of document.querySelectorAll('a[href], iframe, [id], [class]')) {
    if (help.length >= maxHelp) break;
    let k = null;
    if (el.matches('a[href]')) {
      const kk = key(el.href);
      if (kk && (/^(tel|mailto):/.test(kk) || HELP.test(nameOf(el)) || HELP.test(kk))) k = kk;
    } else if ((el.matches('iframe') && CHAT.test(el.src || el.title || '')) || (!el.matches('a, iframe') && CHAT.test(`${el.id} ${el.getAttribute('class')}`) && el.matches('button, [role=button], div[id], iframe') && el.getBoundingClientRect().width < 500)) {
      k = 'chat';
    }
    if (!k || helpSeen.has(k) || !vis(el)) continue;
    helpSeen.add(k);
    help.push({ k, n: k === 'chat' ? 'Chat' : nameOf(el), r: region(el), s: pw.cssPath(el), h: el.outerHTML.slice(0, 300) });
  }

  const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].some((s) => /BreadcrumbList/.test(s.textContent));
  const firstNav = outer[0];
  const h1 = [...document.querySelectorAll('h1, [role=heading][aria-level="1"]')].find(vis);
  return {
    lang: (document.documentElement.lang || '').toLowerCase(),
    title: clean(document.title),
    h1: h1 ? clean(h1.innerText || h1.querySelector('img[alt]')?.alt || h1.getAttribute('aria-label')) : '',
    nav,
    navSel: firstNav ? pw.cssPath(firstNav) : '',
    navHtml: firstNav ? firstNav.outerHTML.slice(0, 300) : '',
    names,
    help,
    search: !!document.querySelector('[role=search], search, input[type=search], form[action*=search i], input[name=q], input[name=search]'),
    sitemap: [...document.querySelectorAll('a[href]')].some((a) => /site ?map/i.test(`${a.getAttribute('href')} ${a.innerText}`)),
    breadcrumb: ld || !!document.querySelector(breadcrumbSel),
    current: !!document.querySelector(`:is(${REPEATED}) [aria-current]:not([aria-current=false])`),
  };
}

/** In the page: the text checks. `english` turns on the ones that need English. */
function textState({ english, max }) {
  const pw = window.__pw;
  const vis = (el) => !!el && el.getClientRects().length > 0 && (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const words = (s) => clean(s).split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w));
  const root = document.querySelector('main, [role=main]') ?? document.body;
  const BLOCK = 'p, li, dd, dt, td, th, figcaption, blockquote, label, legend';
  const leaf = (el) => !el.querySelector('p, li, dd, blockquote, div, ul, ol, table');
  const out = { sensory: [], headings: [], sections: [], abbr: [], reading: null, images: [], fail: [], review: [],
    links: { fail: [], review: [], only: [], onlyReview: [] }, tables: [], alt: { fail: [], review: [] } };
  const quote = (s) => `“${clean(s).slice(0, 80)}”`;

  // 1.3.3: instructions that point at colour, shape, position or sound. A short list, to keep the noise down.
  if (english) {
    const SENSORY = [
      /\b(red|green|blue|yellow|orange|purple|pink|grey|gray|round|square|circular|triangular)\s+(button|icon|link|box|arrow|circle|square|tab|bar)s?\b/i,
      /\b(click|tap|press|select|use|choose|find)\b[^.]{0,40}\b(on|in|at) the (left|right|top|bottom)( of the (page|screen))?\b/i,
      /\b(button|link|icon|menu|box|form|panel)s? (on|to) the (left|right)\b/i,
      /\b(the )?(button|link|icon|menu|box|form) (above|below)\b/i,
      /\bwhen you hear\b|\b(after|at) the (beep|tone)\b/i,
    ];
    const seen = new Set();
    for (const el of root.querySelectorAll(`${BLOCK}, h1, h2, h3, h4, h5, h6`)) {
      if (out.sensory.length >= max || !leaf(el) || !vis(el)) continue;
      const t = clean(el.innerText);
      if (t.length < 8 || seen.has(t)) continue;
      const m = SENSORY.map((re) => re.exec(t)).find(Boolean);
      if (!m) continue;
      seen.add(t);
      out.sensory.push(pw.describe(el, `${quote(m[0])} points at how something looks, where it is or how it sounds. Check people who can’t see or hear that can still follow it: name the thing too, such as “the Checkout button”.`));
    }
  }

  // 2.4.6: headings that say nothing, or the same thing twice in a row.
  const GENERIC = /^(heading|title|subtitle|header|label|field|section|text|untitled|new section|lorem ipsum.*|placeholder)\s*\d*$/i;
  const heads = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading]')].filter(vis);
  let prev = null;
  for (const h of heads) {
    if (out.headings.length >= max) break;
    const t = clean(h.innerText || h.querySelector('img[alt]')?.alt || h.getAttribute('aria-label'));
    const level = h.getAttribute('aria-level') || h.tagName.replace(/\D/g, '') || '2';
    if (!t) out.headings.push(pw.describe(h, 'This heading is empty. Give it text that says what the section is about, or remove it.'));
    else if (GENERIC.test(t)) out.headings.push(pw.describe(h, `The heading ${quote(t)} doesn’t say what the section is about.`));
    else if (prev && prev.t.toLowerCase() === t.toLowerCase() && prev.level === level) out.headings.push(pw.describe(h, `This heading repeats the one before it (${quote(t)}). Check each heading tells its section apart.`));
    prev = { t, level };
  }
  // 2.4.6: labels that say nothing, and two fields in one form with the same label.
  const labelOf = (f) => clean(f.labels?.[0]?.innerText || f.getAttribute('aria-label') || (f.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? '').join(' ') || f.placeholder || '');
  for (const form of document.querySelectorAll('form, [role=form], [role=search]')) {
    const byLabel = new Map();
    for (const f of form.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=radio]):not([type=checkbox]), select, textarea')) {
      if (!vis(f)) continue;
      const t = labelOf(f);
      if (!t) continue; // axe's label rule covers missing labels
      if (GENERIC.test(t)) out.headings.push(pw.describe(f, `The label ${quote(t)} doesn’t say what to enter.`));
      const k = t.toLowerCase().replace(/[*:]+$/, '').trim();
      if (byLabel.has(k)) out.headings.push(pw.describe(f, `Another field in this form has the same label (${quote(t)}). Check each label says what that field is for.`));
      else byLabel.set(k, f);
    }
  }

  // 2.4.10: more than 400 words in a row with no heading.
  let run = 0;
  for (const el of root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading], p, li, dd, blockquote')) {
    if (out.sections.length >= max) break;
    if (el.matches('h1, h2, h3, h4, h5, h6, [role=heading]')) { run = 0; continue; }
    if (!leaf(el) || !vis(el)) continue;
    run += words(el.innerText).length;
    if (run > 400) {
      out.sections.push(pw.describe(el, 'More than 400 words come before this point with no heading in between. Check whether headings would help people find their way through the text.'));
      run = 0;
    }
  }

  // 3.1.4: short all-capital words with no <abbr title> and no expansion in brackets next to them.
  const expanded = new Set([...document.querySelectorAll('abbr[title]')].map((a) => clean(a.textContent)));
  const COMMON = /^([IVXLCDM]+|X{0,3}S|OK|ID|I|A)$/;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const done = new Set();
  for (let n = walker.nextNode(); n && out.abbr.length < max; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest('script, style, noscript, code, pre, kbd, samp, abbr[title], svg, [aria-hidden=true]')) continue;
    const t = n.textContent;
    const caps = t.match(/\b[A-Z]{2,6}\b/g);
    if (!caps) continue;
    const all = words(t);
    if (caps.length >= 3 && caps.length >= all.length / 2) continue; // shouting, not abbreviations
    const block = clean(el.closest(BLOCK)?.innerText ?? el.innerText);
    for (const a of caps) {
      if (done.has(a) || COMMON.test(a) || expanded.has(a)) continue;
      if (new RegExp(`\\(${a}\\)|\\b${a}\\s*\\(`).test(block)) { done.add(a); continue; }
      if (!vis(el)) continue;
      done.add(a);
      out.abbr.push(pw.describe(el, `“${a}” looks like an abbreviation with no expansion on the page. Spell it out the first time, such as “Value Added Tax (VAT)”, or mark it up with <abbr title="…">.`));
      if (out.abbr.length >= max) break;
    }
  }

  // 3.1.5: the Flesch–Kincaid grade of the main text (English).
  if (english) {
    const syllables = (w) => {
      w = w.toLowerCase().replace(/[^a-z]/g, '');
      if (!w) return 0;
      if (w.length <= 3) return 1;
      w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
      return Math.max(1, (w.match(/[aeiouy]{1,2}/g) ?? []).length);
    };
    let ws = 0;
    let ss = 0;
    let sy = 0;
    for (const el of root.querySelectorAll('p, li, dd, blockquote')) {
      if (!leaf(el) || !vis(el)) continue;
      const t = clean(el.innerText);
      const w = words(t).filter((x) => /[a-z]/i.test(x));
      if (w.length < 6) continue;
      ws += w.length;
      ss += Math.max(1, (t.match(/[.!?]+(\s|$)/g) ?? []).length);
      sy += w.reduce((n, x) => n + syllables(x), 0);
    }
    if (ws >= 150) {
      const grade = 0.39 * (ws / ss) + 11.8 * (sy / ws) - 15.59;
      out.reading = { grade: Math.round(grade * 10) / 10, words: ws };
      if (grade > 9) out.reading.node = pw.describe(root, `The main text reads at about US school grade ${Math.round(grade)} (Flesch–Kincaid, over ${ws} words), above lower secondary level. Check whether a summary, a simpler version, or pictures and examples would help.`);
    }
  }

  // 1.4.5, 1.4.9: big images and banners whose text alternative reads like copy.
  const COPY = /[%£$€]|\b(sale|off|free|save|offer|discount|only|now|today|new in|shop now)\b/i;
  for (const img of document.querySelectorAll('img[alt], input[type=image][alt]')) {
    if (out.images.length >= max) break;
    const alt = clean(img.alt);
    if (words(alt).length <= 4 || !COPY.test(alt) || img.getBoundingClientRect().width < 300 || !vis(img)) continue;
    out.images.push(pw.describe(img, `This image’s text alternative reads like copy (${quote(alt)}), so the picture probably has text in it. Use real text over the image where you can.`));
  }
  for (const el of document.querySelectorAll('[aria-label], [role=img]')) {
    if (out.images.length >= max) break;
    const label = clean(el.getAttribute('aria-label'));
    if (words(label).length <= 4 || !COPY.test(label) || clean(el.innerText) || getComputedStyle(el).backgroundImage === 'none' || !vis(el)) continue;
    out.images.push(pw.describe(el, `This banner is a background picture with a label that reads like copy (${quote(label)}). Use real text over the picture where you can.`));
  }

  // 1.3.1: tables. A grid of rows and columns with no header cell; a table holding headings, lists or forms
  // (layout) that hasn't said so with role="presentation"; a table inside another.
  for (const t of document.querySelectorAll('table')) {
    if (out.tables.length >= max) break;
    if (!vis(t) || t.closest('[aria-hidden=true]') || /^(presentation|none)$/.test(t.getAttribute('role') ?? '')) continue;
    const rows = [...t.rows].filter((r) => r.closest('table') === t);
    const cols = Math.max(0, ...rows.map((r) => r.cells.length));
    const own = (sel) => [...t.querySelectorAll(sel)].filter((e) => e.closest('table') === t);
    const headed = own('th, [role=columnheader], [role=rowheader]').length > 0;
    if (t.parentElement?.closest('table')) {
      out.tables.push(pw.describe(t, 'This table is inside another table. Screen readers struggle to tell which cells belong to which; use one table, or lay the page out with CSS.'));
    } else if (!headed && own('h1, h2, h3, h4, h5, h6, ul, ol, form, nav').length) {
      out.tables.push(pw.describe(t, 'This table holds headings, lists or a form, so it looks like it’s used to lay out the page. Screen readers announce it as a table of data. Lay the page out with CSS, or add role="presentation" to the table.'));
    } else if (!headed && rows.length >= 2 && cols >= 2) {
      out.tables.push(pw.describe(t, `This table has ${rows.length} rows and ${cols} columns but no header cells (th), so screen readers can’t say which heading each value is under. Mark the header row or column with <th>.`));
    }
  }

  // 2.4.4, any language: a link that's only punctuation (a full stop), and a picture and a text link side by side
  // going to the same place (two stops, and the picture's alt said twice).
  const ids = (el, attr) => (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
  const bare = (t) => clean(t).toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const hrefOf = (a) => { try { return new URL(a.getAttribute('href') ?? '', location.href).href.replace(/#.*$/, ''); } catch { return ''; } };
  for (const a of document.querySelectorAll('a[href]')) {
    if (out.links.fail.length + out.links.review.length >= max) break;
    if (!vis(a) || a.closest('[aria-hidden=true]')) continue;
    const raw = clean(a.innerText);
    if (raw && !bare(raw) && !a.querySelector('img[alt]:not([alt=""]), svg') && !clean(a.getAttribute('aria-label') || ids(a, 'aria-labelledby') || a.title)) {
      out.links.fail.push(pw.describe(a, `This link’s text is only ${quote(raw)}, which says nothing about where it goes and is hard to see and click. Put the link on words that name the destination.`));
      continue;
    }
    let next = a.nextSibling;
    while (next && next.nodeType === Node.TEXT_NODE && !next.textContent.trim()) next = next.nextSibling;
    if (next?.nodeType === Node.ELEMENT_NODE && next.matches('a[href]') && vis(next) && hrefOf(next) && hrefOf(next) === hrefOf(a) && (a.querySelector('img') || next.querySelector('img'))) {
      out.links.review.push(pw.describe(a, `This link and the one after it go to the same place (a picture and its text). Keyboard and screen reader users meet it twice. Put both in one link, or hide the picture’s link from them (tabindex="-1" and aria-hidden="true").`));
    }
  }
  // Links whose text says nothing about where they go (English).
  if (english) {
    const GENERIC_LINK = /^(read more|more|click here|click|here|this|link|this link|learn more|find out more|more info|more information|info|details|more details|view|view more|view details|see more|see all|view all|shop now|shop|go|continue|continue reading|start now|discover more|explore|get started|download|open)$/;
    const bySame = new Map();
    for (const a of document.querySelectorAll('a[href], [role=link]')) {
      // Menu and disclosure toggles marked up as links show more, they don't go anywhere.
      if (!vis(a) || a.closest('[aria-hidden=true]') || a.matches('[aria-expanded], [aria-haspopup]:not([aria-haspopup=false]), [aria-controls], [role=button]')) continue;
      const shown = bare(a.innerText || a.querySelector('img[alt]')?.alt || '');
      const label = bare(a.getAttribute('aria-label') || ids(a, 'aria-labelledby'));
      const name = label || shown || bare(a.getAttribute('title'));
      if (name) {
        let href = '';
        try { href = new URL(a.getAttribute('href') ?? '', location.href).href.replace(/#.*$/, ''); } catch {}
        if (href && !/^(javascript|mailto|tel):/i.test(href)) {
          if (!bySame.has(name)) bySame.set(name, new Map());
          if (!bySame.get(name).has(href)) bySame.get(name).set(href, a);
        }
      }
      if (!GENERIC_LINK.test(name) || out.links.fail.length + out.links.review.length >= max) continue;
      const said = `The link ${quote(a.innerText || name)}`;
      if (ids(a, 'aria-describedby').trim() || clean(a.title).split(' ').length > 2) {
        out.links.review.push(pw.describe(a, `${said} says nothing about where it goes, but has a description. Check the description names the destination.`));
        out.links.only.push(pw.describe(a, `${said} doesn’t say where it goes on its own. Name the destination in the link, such as “Read more about delivery”.`));
        continue;
      }
      // Context WCAG accepts: the sentence, list item or table cell it's in, or the heading of its card or section.
      const block = a.closest('p, li, td, th, dd');
      const rest = block ? words(clean(block.innerText).replace(clean(a.innerText), ' ')).length : 0;
      let heading = null;
      for (let e = a.parentElement, up = 0; e && e !== document.body && up < 4 && !heading; e = e.parentElement, up++) {
        heading = [...e.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading]')]
          .filter((h) => vis(h) && !a.contains(h) && h.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) ?? null;
      }
      if (rest >= 3 || heading) {
        const where = rest >= 3 ? `the ${block.matches('li') ? 'list item' : block.matches('td, th') ? 'table cell' : 'sentence'} around it` : `the heading ${quote(heading.innerText)}`;
        out.links.review.push(pw.describe(a, `${said} relies on ${where} to say where it goes. Check that’s enough for someone moving from link to link, or name the destination in the link.`));
      } else {
        out.links.fail.push(pw.describe(a, `${said} doesn’t say where it goes, and nothing around it does either. Name the destination, such as “Read more about delivery”, or add visually hidden text or an aria-label that does.`));
      }
      out.links.only.push(pw.describe(a, `${said} doesn’t say where it goes on its own. Name the destination in the link, such as “Read more about delivery”.`));
    }
    // 2.4.9: the same text going to different places (not generic: those are listed already).
    for (const [name, dests] of bySame) {
      // Numbers (footnotes, pages, ratings) and single letters aren't link text people read for meaning.
      if (dests.size < 2 || GENERIC_LINK.test(name) || !/\p{L}{2}/u.test(name) || out.links.onlyReview.length >= max) continue;
      const [first] = dests.values();
      out.links.onlyReview.push(pw.describe(first, `${dests.size} links on this page say ${quote(name)} but go to different places. Check each one’s text tells them apart.`));
    }
  }

  // 1.1.1: text alternatives that are a file name or a placeholder (failures), or that look weak (to check).
  const FILE = /\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?|heic)(\?.*)?$|^(img|image|dsc|dscn|dcim|pxl|photo|screenshot|screen shot|unnamed|untitled)[\s_-]*\d+$|^[a-f0-9]{16,}$|^[a-f0-9]{8}-[a-f0-9]{4}-|^[\w-]+_\d{2,}x\d{2,}$/i;
  const PLACEHOLDER = /^\[[^\]]*\]$|^\{\{.*\}\}$|^(lorem ipsum.*|unpopulated|tbc|tbd|todo|x{3,})$|^(image|img|photo|picture|pic|graphic|banner|untitled|alt|alt text|alternative text|image description|placeholder|undefined|null|none|blank|spacer|icon|thumbnail|thumb)\s*\d*$/i;
  const altsSeen = new Map();
  for (const img of document.querySelectorAll('img[alt], input[type=image][alt], area[alt]')) {
    if (out.alt.fail.length + out.alt.review.length >= max) break;
    const alt = clean(img.getAttribute('alt'));
    if (!alt || img.closest('[aria-hidden=true]') || /^(presentation|none)$/.test(img.getAttribute('role') ?? '') || (img.tagName !== 'AREA' && !vis(img))) continue;
    if (FILE.test(alt) || PLACEHOLDER.test(alt)) {
      out.alt.fail.push(pw.describe(img, `The text alternative ${quote(alt)} is ${FILE.test(alt) ? 'a file name' : 'a placeholder'}, so people who can’t see the image don’t learn what it shows. Describe what it shows or does, or use alt="" if it’s only decoration.`));
      continue;
    }
    const why = [];
    if (/^(an? )?(image|picture|photo|photograph|graphic|icon) (of|showing)\b/i.test(alt)) why.push('starts by saying it’s an image, which screen readers already announce');
    const link = img.closest('a[href], button');
    if (link) {
      const other = bare(clean(link.innerText));
      if (other && other === bare(alt)) why.push('repeats the link text next to it, so it’s read out twice; use alt="" here');
    }
    const fig = img.closest('figure')?.querySelector('figcaption');
    if (fig && bare(fig.innerText) === bare(alt)) why.push('repeats the caption under it, so it’s read out twice');
    const src = img.currentSrc || img.getAttribute('src') || '';
    // Product grids name each card's picture after the product, which can repeat; only images outside links count.
    if (!link && src) {
      const k = alt.toLowerCase();
      const first = altsSeen.get(k);
      if (first && first !== src) why.push('is the same as another image’s on this page, which shows something else');
      else if (!first) altsSeen.set(k, src);
    }
    if (why.length) out.alt.review.push(pw.describe(img, `The text alternative ${quote(alt)} ${why.join(', and ')}. Check it says what the image shows or does.`));
  }

  // 1.4.8: justified paragraphs and tight line spacing (failures), long lines (to check).
  for (const p of root.querySelectorAll('p')) {
    if (out.fail.length + out.review.length >= max * 2) break;
    const t = clean(p.innerText);
    if (words(t).length < 20 || !vis(p)) continue;
    const s = getComputedStyle(p);
    const size = parseFloat(s.fontSize) || 16;
    const lh = s.lineHeight === 'normal' ? size * 1.2 : parseFloat(s.lineHeight);
    const why = [];
    if (s.textAlign === 'justify') why.push('is justified, which leaves uneven gaps between words');
    if (lh / size < 1.49) why.push(`has line spacing of ${Math.round((lh / size) * 100) / 100} (at least 1.5 is needed)`);
    if (why.length) { out.fail.push(pw.describe(p, `This paragraph ${why.join(' and ')}.`)); continue; }
    const range = document.createRange();
    range.selectNodeContents(p);
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    if (lines >= 3 && t.length / lines > 80) out.review.push(pw.describe(p, `Lines here are about ${Math.round(t.length / lines)} characters long. Check people can make them 80 or fewer (CSS max-width around 70ch) without scrolling sideways.`));
  }
  return out;
}

/**
 * In the page: the text of each block of words (paragraphs, list items,
 * headings, cells) with the language it's marked as (its own lang or an
 * ancestor's), and whether it's main content rather than header, menus,
 * footer, sidebars, dialogs or cookie banners. Long blocks carry a node.
 */
function languageText({ maxBlocks, minNode }) {
  const pw = window.__pw;
  const vis = (el) => el.getClientRects().length > 0 && (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const CHROME = 'header, nav, footer, aside, [role=banner], [role=navigation], [role=contentinfo], [role=complementary], [role=dialog], dialog, [id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i]';
  const blocks = [];
  for (const el of document.body.querySelectorAll('p, li, dd, dt, td, th, blockquote, figcaption, caption, h1, h2, h3, h4, h5, h6, summary')) {
    if (blocks.length >= maxBlocks) break;
    if (el.querySelector('p, li, dd, blockquote, ul, ol, table, div') || el.closest('[aria-hidden=true], code, pre, kbd, samp, [translate=no], .notranslate, address') || !vis(el)) continue;
    const text = clean(el.innerText).slice(0, 1000);
    if (text.length < 20) continue;
    const marked = (el.closest('[lang]')?.getAttribute('lang') ?? '').toLowerCase();
    blocks.push({ text, lang: marked, main: !el.closest(CHROME), node: text.length >= minNode ? pw.describe(el) : null });
  }
  return { lang: (document.documentElement.getAttribute('lang') ?? '').toLowerCase(), blocks };
}

/**
 * In the page: content that CSS shows in a different order from the code
 * (1.3.2). Flex and grid items with text, moved by `order`, a reversed
 * direction or grid placement, whose order on screen differs from the code's;
 * and blocks placed absolutely more than a screen above the text read before them.
 */
function readingOrderState({ max }) {
  const pw = window.__pw;
  const vis = (el) => el.getClientRects().length > 0 && (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  const words = (el) => String(el.innerText ?? '').trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const root = document.querySelector('main, [role=main]') ?? document.body;
  const CHROME = 'header, nav, footer, [role=banner], [role=navigation], [role=contentinfo], [role=menu], [role=menubar], [role=tablist], [role=dialog], [aria-hidden=true]';
  const out = [];
  const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
  // a is seen before b: above it, or on the same line and to its left (right, for right-to-left pages).
  const before = (a, b) => {
    const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (overlap < Math.min(a.height, b.height) * 0.5) return a.top < b.top;
    return rtl ? a.right > b.right : a.left < b.left;
  };
  const all = root.querySelectorAll('*');
  for (let i = 0; i < all.length && i < 5000 && out.length < max; i++) {
    const box = all[i];
    const s = getComputedStyle(box);
    if (!/flex|grid/.test(s.display) || box.closest(CHROME)) continue;
    const kids = [...box.children].filter((k) => vis(k) && words(k) >= 2 && !/absolute|fixed/.test(getComputedStyle(k).position));
    if (kids.length < 2) continue;
    const reversed = /reverse/.test(s.flexDirection) || /reverse/.test(s.flexWrap);
    const ordered = kids.some((k) => getComputedStyle(k).order !== '0');
    const placed = /grid/.test(s.display) && (/dense/.test(s.gridAutoFlow) || kids.some((k) => { const c = getComputedStyle(k); return c.gridRowStart !== 'auto' || c.gridColumnStart !== 'auto' || c.gridArea.split('/').some((x) => !/auto|span/.test(x.trim())); }));
    if (!reversed && !ordered && !placed) continue;
    const rects = kids.map((k) => k.getBoundingClientRect());
    let moved = null;
    for (let a = 0; a < kids.length && !moved; a++) for (let b = a + 1; b < kids.length && !moved; b++) if (before(rects[b], rects[a])) moved = kids[b];
    // Short labels moved ahead (a date above a heading, a video's length, a "View more" beside a heading), and a grid placing
    // the cards of a list, rarely change the meaning.
    if (!moved || words(moved) < 4 || placed && !reversed && !ordered && box.matches('ul, ol')) continue;
    const how = reversed ? `flex-direction: ${s.flexDirection}` : ordered ? 'the CSS order property' : 'grid placement';
    const said = String(moved.innerText).replace(/\s+/g, ' ').trim().slice(0, 60);
    out.push(pw.describe(moved, `“${said}” is shown before content that comes ahead of it in the code (${how}). Screen readers and the keyboard follow the code. Check the content still makes sense read in the code’s order, or change the order in the HTML.`));
  }
  // Absolutely placed blocks of text far above where they come in the reading order.
  let lastTop = null;
  const flagged = [];
  for (let i = 0; i < all.length && i < 5000 && out.length < max; i++) {
    const el = all[i];
    if (!el.matches('p, h1, h2, h3, h4, h5, h6, li, blockquote, figure, section, article, div') || el.closest(CHROME) || !vis(el)) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
    if (!own && !el.matches('p, h1, h2, h3, h4, h5, h6, li, blockquote')) continue;
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue;
    const top = r.top + scrollY;
    let abs = null;
    for (let e = el; e && e !== root; e = e.parentElement) if (getComputedStyle(e).position === 'absolute') { abs = e; break; }
    if (!abs) { lastTop = top; continue; }
    if (lastTop === null || top >= lastTop - innerHeight || words(el) < 3 || flagged.some((f) => f.contains(el))) continue;
    flagged.push(abs);
    out.push(pw.describe(abs, 'This text is positioned more than a screen above the content read just before it, so screen readers and the keyboard reach it much later than it appears. Check the order still makes sense, or move it in the HTML.'));
  }
  return out;
}
/* c8 ignore stop */

// ---- Language (3.1.1, 3.1.2) ----

/** A page's lang (en-GB, zh-Hant) as franc's language code; null when franc doesn't know it. */
export const LANGS = {
  en: 'eng', fr: 'fra', de: 'deu', es: 'spa', it: 'ita', pt: 'por', nl: 'nld', sv: 'swe', da: 'dan', nb: 'nob', no: 'nob', nn: 'nno',
  fi: 'fin', pl: 'pol', cs: 'ces', sk: 'slk', hu: 'hun', ro: 'ron', el: 'ell', tr: 'tur', ru: 'rus', uk: 'ukr', bg: 'bul', hr: 'hrv',
  sr: 'srp', bs: 'bos', sl: 'slv', lt: 'lit', lv: 'lvs', et: 'ekk', ca: 'cat', gl: 'glg', af: 'afr', ar: 'arb', he: 'heb', fa: 'pes',
  hi: 'hin', ja: 'jpn', ko: 'kor', zh: 'cmn', th: 'tha', vi: 'vie', id: 'ind', ms: 'zlm',
};
const ONLY = [...new Set(Object.values(LANGS))];
/** Languages written so alike that a few paragraphs can't tell them apart reliably. */
const ALIKE = { nob: 'no', nno: 'no', dan: 'no', hrv: 'sh', srp: 'sh', bos: 'sh', ind: 'ms', zlm: 'ms', ces: 'cs', slk: 'cs', glg: 'pt', por: 'pt', spa: 'pt', cmn: 'cjk', jpn: 'cjk' };
const group = (code) => ALIKE[code] ?? code;
export const langCode = (lang) => LANGS[String(lang ?? '').trim().toLowerCase().split(/[-_]/)[0]] ?? null;
const NAMES = { eng: 'English', fra: 'French', deu: 'German', spa: 'Spanish or Portuguese', ita: 'Italian', por: 'Portuguese or Spanish', glg: 'Portuguese', nld: 'Dutch', swe: 'Swedish', dan: 'Danish or Norwegian', nob: 'Norwegian or Danish', nno: 'Norwegian', fin: 'Finnish', pol: 'Polish', ces: 'Czech or Slovak', slk: 'Slovak or Czech', hun: 'Hungarian', ron: 'Romanian', ell: 'Greek', tur: 'Turkish', rus: 'Russian', ukr: 'Ukrainian', bul: 'Bulgarian', hrv: 'Croatian, Serbian or Bosnian', srp: 'Serbian, Croatian or Bosnian', bos: 'Bosnian, Croatian or Serbian', slv: 'Slovenian', lit: 'Lithuanian', lvs: 'Latvian', ekk: 'Estonian', cat: 'Catalan', afr: 'Afrikaans', arb: 'Arabic', heb: 'Hebrew', pes: 'Persian', hin: 'Hindi', jpn: 'Japanese or Chinese', kor: 'Korean', cmn: 'Chinese or Japanese', tha: 'Thai', vie: 'Vietnamese', ind: 'Indonesian or Malay', zlm: 'Malay or Indonesian' };
export const langName = (code) => NAMES[code] ?? code;

/**
 * How long a piece of text franc judges at once. Its scores are relative to the
 * text's length and bunch together on longer text, so every piece is cut to this.
 */
export const CHUNK = 300;
/**
 * A marked language scoring at most this (franc's top language scores 1) is
 * clearly not the language of the text. Measured on 300-character pieces: a
 * wrong language scores 0.67 to 0.89 (Spanish against Portuguese up to 0.97,
 * so they count as alike); product names and short shop copy, which read as
 * almost anything, score 0.96 or more.
 */
export const UNLIKE = 0.9;

/**
 * What language a piece of text is in, compared with the language it's marked as (franc code):
 * 'same', the franc code of a clearly different language, or null when it can't tell.
 */
export function judgeLanguage(text, marked, unlike = UNLIKE) {
  const all = francAll(String(text).slice(0, CHUNK), { only: ONLY, minLength: 40 });
  const [top] = all[0] ?? [];
  if (!top || top === 'und') return null;
  if (group(top) === group(marked)) return 'same';
  const score = Math.max(0, ...all.filter(([c]) => group(c) === group(marked)).map(([, s]) => s));
  return score <= unlike ? top : null;
}

/** Text cut into pieces of about CHUNK characters, at spaces. */
export function chunks(text, size = CHUNK, max = 12) {
  const out = [];
  let rest = String(text).replace(/\s+/g, ' ').trim();
  while (rest.length >= size * 0.6 && out.length < max) {
    let cut = rest.length <= size * 1.4 ? rest.length : rest.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = Math.min(rest.length, size);
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  return out;
}

/** At least this many pieces of main text (about 200 words) before judging the page's language. */
export const MIN_CHUNKS = 4;
/**
 * A short page (one to three pieces, from about 40 words) is judged only when every piece is
 * plainly one other language: the marked one scoring at most this, well under UNLIKE.
 */
export const SHORT_UNLIKE = 0.8;

/**
 * The page's language (3.1.1) from its main text marked with the page's own
 * language: fails when three quarters of the pieces are clearly one other
 * language, passes when half or more read as the marked one, else no outcome.
 * Passages (3.1.2): long blocks clearly in another language from the one
 * they're marked as, to check.
 */
export function languageVerdict({ lang, blocks }) {
  const marked = langCode(lang);
  if (!marked) return { page: null, parts: [], why: lang ? `franc doesn’t know “${lang}”` : 'no lang on the page' };
  const mainText = blocks.filter((b) => b.main && (!b.lang || langCode(b.lang) === marked)).map((b) => b.text).join(' ');
  const pieces = chunks(mainText);
  const votes = pieces.map((p) => judgeLanguage(p, marked));
  const count = (v) => votes.filter((x) => x === v).length;
  let page = null;
  if (pieces.length >= MIN_CHUNKS) {
    const others = votes.filter((v) => v && v !== 'same');
    const top = others.sort((a, b) => count(b) - count(a))[0];
    const topGroup = top ? votes.filter((v) => v && v !== 'same' && group(v) === group(top)).length : 0;
    if (top && topGroup >= pieces.length * 0.75) page = { outcome: 'fail', found: top };
    else if (count('same') >= pieces.length * 0.5) page = { outcome: 'pass' };
  } else if (pieces.length) {
    const strict = pieces.map((p) => judgeLanguage(p, marked, SHORT_UNLIKE));
    const top = strict[0];
    if (top && top !== 'same' && strict.every((v) => v && v !== 'same' && group(v) === group(top))) page = { outcome: 'fail', found: top };
  }
  const parts = [];
  for (const b of blocks) {
    if (!b.node || parts.length >= 15) continue;
    const m = langCode(b.lang || lang);
    if (!m) continue;
    const found = judgeLanguage(b.text, m);
    if (!found || found === 'same') continue;
    // A second piece of a long block has to agree.
    if (b.text.length > CHUNK * 1.6 && judgeLanguage(b.text.slice(CHUNK), m) !== found) continue;
    parts.push({ ...b.node, why: `This text looks like ${langName(found)}, but it’s marked as ${b.lang ? `“${b.lang}”` : `the page’s language (“${lang}”)`}. If it is in another language, add a lang attribute to it (such as lang="${Object.keys(LANGS).find((k) => LANGS[k] === found) ?? '…'}") so screen readers pronounce it right.` });
  }
  return { page, parts, pieces: pieces.length, same: count('same') };
}

/**
 * Form fields on the page, for "not on the pages scanned": every field people fill in or choose from (3.3.2), and
 * those outside search and filters (3.3.1, 3.3.3, 3.3.4, 3.3.6, 3.3.7), which is where errors and submissions are.
 */
function fieldCount() {
  // Hidden ones count too (a sign-in form in a closed drawer is still on the page): "none" has to mean none.
  const SEARCH = /search|query|^q$|filter|sort|facet|refine/i;
  const all = [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [contenteditable=""], [contenteditable=true], [role=textbox], [role=combobox]')];
  const search = (f) => f.type === 'search' || !!f.closest('[role=search], form[action*=search i], form[class*=search i], form[class*=filter i], [class*=filter i], [class*=facet i]')
    || SEARCH.test(`${f.name ?? ''} ${f.id ?? ''} ${f.getAttribute('aria-label') ?? ''} ${f.placeholder ?? ''}`);
  return { fields: all.length, formFields: all.filter((f) => !search(f)).length };
}

/** The cross-page summary into `results.signals.page`. */
export async function pageSummary(page, results) {
  await page.evaluate(installHelpers);
  const s = await page.evaluate(pageSignals, { maxNav: MAX_NAV, maxNames: MAX_NAMES, maxHelp: MAX_HELP });
  results.signals = { ...results.signals, page: s, present: { ...results.signals?.present, ...await page.evaluate(fieldCount) } };
}

/** English, by the page's lang (en, en-GB, en-US…). No lang: not English, so the English-only checks don't run. */
export const isEnglish = (lang) => /^en(-|$)/i.test(String(lang ?? '').trim());

/** The text checks. The English-only ones record no outcome on other pages, logged in signals. */
export async function textChecks(page, results) {
  await page.evaluate(installHelpers);
  const lang = results.signals?.page?.lang ?? await page.evaluate(() => (document.documentElement.lang || '').toLowerCase());
  const english = isEnglish(lang);
  const t = await page.evaluate(textState, { english, max: MAX_FOUND });
  if (english) {
    place(results, 'pw-sensory', { review: dedupe(t.sensory) });
    // Finding no vague links doesn't show every link is clear: never a pass.
    place(results, 'pw-link-purpose', { fail: dedupe(t.links.fail), review: dedupe(t.links.review), pass: false });
    place(results, 'pw-link-purpose-only', { fail: dedupe(t.links.only), review: dedupe(t.links.onlyReview), pass: false });
    place(results, 'pw-reading', { review: t.reading?.node ? [t.reading.node] : [] });
    results.signals = { ...results.signals, reading: t.reading ? { grade: t.reading.grade, words: t.reading.words } : null };
  } else {
    const no = 'page isn’t in English';
    // Only what any language can be checked for (a link that's only punctuation, side-by-side links); never a pass.
    place(results, 'pw-link-purpose', { fail: dedupe(t.links.fail), review: dedupe(t.links.review), pass: false });
    results.signals = { ...results.signals, notChecked: { 'pw-sensory': no, 'pw-reading': no, 'pw-link-purpose-only': no } };
  }
  place(results, 'pw-headings', { review: dedupe(t.headings) });
  place(results, 'pw-section-headings', { review: dedupe(t.sections) });
  place(results, 'pw-abbreviations', { review: dedupe(t.abbr) });
  place(results, 'pw-images-of-text', { review: dedupe(t.images) });
  place(results, 'pw-alt-quality', { fail: dedupe(t.alt.fail), review: dedupe(t.alt.review), pass: false });
  // Passing 1.4.8 needs more than this (colours people can choose, resizing without scrolling sideways): never a pass.
  place(results, 'pw-visual-presentation', { fail: dedupe(t.fail), review: dedupe(t.review), pass: false });
  // Language of the page and of its parts. With no lang, axe's html-has-lang fails the page and there's nothing to compare.
  const lv = languageVerdict(await page.evaluate(languageText, { maxBlocks: 400, minNode: 150 }));
  if (lv.why) results.signals = { ...results.signals, notChecked: { ...results.signals?.notChecked, 'pw-language': lv.why, 'pw-language-parts': lv.why } };
  else {
    const html = { target: ['html'], html: `<html lang="${lang}">`, structure: 'html', why: `The page is marked as “${lang}”, but its main text reads as ${langName(lv.page?.found)}. Set the lang attribute on <html> to the language the page is written in, so screen readers pronounce it right.` };
    place(results, 'pw-language', { fail: lv.page?.outcome === 'fail' ? [html] : [], pass: lv.page?.outcome === 'pass' });
    place(results, 'pw-language-parts', { review: dedupe(lv.parts) });
    results.signals = { ...results.signals, language: { pieces: lv.pieces, same: lv.same, found: lv.page?.found ?? null } };
  }
  place(results, 'pw-table-structure', { review: dedupe(t.tables) });
  place(results, 'pw-reading-order', { review: dedupe(await page.evaluate(readingOrderState, { max: MAX_FOUND })) });
}
