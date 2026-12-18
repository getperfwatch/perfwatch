// Input checks, batch 2: form errors after an empty submit (3.3.1, 3.3.3),
// gestures with no single-pointer way (2.5.1, 2.5.7), acting on pointer down
// (2.5.2), device motion (2.5.4), single-key shortcuts (2.1.4) and the
// contrast of form fields, icons and focus indicators (1.4.11). Focus order
// (2.4.3) is part of the keyboard walk in a11y-checks.js.
//
// Submitting forms and pressing keys run inside guarded(): every request is
// blocked, so nothing is sent. Only forms outside the deny-list are
// submitted, only empty, and the page is reloaded afterwards.
import { dedupe, guarded, installHelpers, listeners, place } from './a11y-checks.js';
import { inputWatch } from './a11y-behaviour.js';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/* c8 ignore start */
// ---- In the page ----

/** Forms worth submitting empty: with required fields, all empty, a submit button, and nothing to do with money or accounts. */
function errorForms() {
  const pw = window.__pw;
  if (/checkout|payment|basket|\/cart\b|\/order|account/i.test(location.pathname)) return [];
  const deny = /cart|checkout|basket|order|payment|\bpay\b|account|logout|log-out|signout|login|signin|register|password|delete|remove|cancel|unsubscribe|transfer/i;
  const shown = (e) => e && e.getBoundingClientRect().width > 0 && e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true });
  const out = [];
  for (const f of document.forms) {
    if (out.length >= 3) break;
    if (deny.test(`${f.getAttribute('action') ?? ''} ${f.id} ${f.className} ${f.getAttribute('name') ?? ''}`)) continue;
    if (f.closest('[aria-hidden="true"], [inert], [hidden], [role=dialog], [id*=cookie i], [class*=cookie i]')) continue;
    const required = [...f.querySelectorAll('[required], [aria-required="true"]')].filter(shown);
    if (!required.length) continue;
    // Empty only: never submit anything a person (or the page) has filled in.
    const typed = [...f.querySelectorAll('input, textarea')].some((e) => !['hidden', 'checkbox', 'radio', 'submit', 'button', 'image', 'reset', 'range', 'color'].includes(e.type) && e.value);
    if (typed) continue;
    const btn = f.querySelector('button[type=submit], button:not([type]), input[type=submit], input[type=image]');
    if (!shown(btn) || btn.disabled) continue;
    out.push({ form: pw.cssPath(f), button: pw.cssPath(btn), native: !f.noValidate && !btn.formNoValidate && !f.checkValidity() });
  }
  return out;
}

/** Each element's own text, to see what appears after a submit. */
function markText() {
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
  const pw = window.__pw;
  pw.textBefore = new WeakMap();
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    pw.textBefore.set(el, r.width > 0 && r.height > 0 ? own(el) : '');
  }
  return null;
}

/** Error messages that appeared since markText, and whether each is tied to its field. */
function newErrors(formPath) {
  const pw = window.__pw;
  const form = document.querySelector(formPath);
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
  const LIVE = '[aria-live]:not([aria-live="off"]), [role=status], [role=alert], [role=log]';
  const looks = (el, text) => /error|invalid|warning|validation|required/i.test(`${el.id} ${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('role') ?? ''}`)
    || /required|invalid|error|please|enter|must|missing|valid|incorrect|problem/i.test(text);
  const described = new Set();
  for (const f of document.querySelectorAll('[aria-describedby], [aria-errormessage]')) {
    for (const id of `${f.getAttribute('aria-describedby') ?? ''} ${f.getAttribute('aria-errormessage') ?? ''}`.split(/\s+/)) if (id) described.add(id);
  }
  const found = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (found.length >= 10) break;
    const text = own(el);
    if (!text || text.length > 200 || pw.textBefore?.get(el) === text) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    if (!looks(el, text)) continue;
    let linked = false;
    for (let e = el, i = 0; e && i < 3; e = e.parentElement, i++) if (e.id && described.has(e.id)) linked = true;
    const live = !!el.closest(LIVE);
    // The field it's about: the nearest field in the same few levels.
    let field = null;
    for (let e = el.parentElement, i = 0; e && i < 3 && !field; e = e.parentElement, i++) {
      field = e.querySelector('[required], [aria-required="true"]') ?? e.querySelector('input:not([type=hidden]), select, textarea');
      if (e === form) break;
    }
    const invalid = field?.getAttribute('aria-invalid') === 'true';
    const generic = text.split(/\s+/).length <= 2 || !/enter|use|like|e\.g\.|example|must|should|at least|between|format|choose|select|include|add|type|fill|provide|check|need/i.test(text);
    found.push({ node: pw.describe(el), text: text.slice(0, 120), tied: linked || live || invalid, generic });
  }
  return found;
}

/** How each field of a form looks before a submit, and the icons around it, to tell a colour-only error mark (1.4.1). */
function markFieldLooks(formPath) {
  const pw = window.__pw;
  const form = document.querySelector(formPath);
  pw.fieldLooks = new Map();
  if (!form) return 0;
  const look = (f) => {
    const s = getComputedStyle(f);
    const box = f.parentElement?.parentElement ?? f.parentElement;
    return {
      colour: [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor, s.outlineColor, s.backgroundColor, s.color, s.boxShadow.replace(/-?[\d.]+px/g, '')].join('|'),
      shape: [s.borderTopWidth, s.borderBottomWidth, s.borderLeftWidth, s.borderStyle, s.outlineStyle, s.outlineWidth, s.backgroundImage, s.boxShadow.replace(/rgba?\([^)]*\)|#[0-9a-f]+/gi, '')].join('|'),
      icons: box ? box.querySelectorAll('svg, img, [class*=icon i], [class*=error i]').length : 0,
    };
  };
  for (const f of form.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]), select, textarea')) {
    if (f.getBoundingClientRect().width > 0) pw.fieldLooks.set(f, look(f));
  }
  pw.fieldLook = look;
  return pw.fieldLooks.size;
}

/** Fields that changed colour after the submit and nothing else: no new text near them, no icon, no thicker border. */
function colourOnlyFields(formPath) {
  const pw = window.__pw;
  const form = document.querySelector(formPath);
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
  const out = [];
  for (const [f, before] of pw.fieldLooks ?? []) {
    if (out.length >= 10 || !f.isConnected) continue;
    const now = pw.fieldLook(f);
    if (now.colour === before.colour || now.shape !== before.shape || now.icons > before.icons) continue;
    // New text near the field: in its label, or within three levels up (not past the form).
    let text = false;
    for (const l of f.labels ?? []) if (own(l) !== (pw.textBefore?.get(l) ?? own(l)) || [...l.querySelectorAll('*')].some((e) => own(e) && pw.textBefore?.get(e) !== own(e))) text = true;
    // Not the form itself: a message anywhere in it isn't about this field.
    for (let e = f.parentElement, i = 0; e && e !== form && i < 3 && !text; e = e.parentElement, i++) {
      for (const c of e.querySelectorAll('*')) {
        const t = own(c);
        if (t && pw.textBefore?.get(c) !== t && c.getBoundingClientRect().width > 0) { text = true; break; }
      }
    }
    if (text) continue;
    out.push(pw.describe(f, 'After submitting the form empty, this field changed colour and nothing else: no message, icon or thicker border appeared near it. People who can’t tell the colours apart won’t see it’s wrong. Add text saying what’s wrong, and an icon if you like.'));
  }
  pw.fieldLooks = null;
  return out;
}

/**
 * Fields already shown as wrong when the page loads (a form sent back with errors): marked invalid by
 * aria-invalid or an error class on the field or its wrapper, and told apart from an unmarked field of the
 * same kind in the same form only by colour, with no message of their own.
 */
function staticColourFields() {
  const pw = window.__pw;
  // A class saying this one is wrong (has-error, is-invalid, field--error), not one naming a kind of form or message.
  const ERR = /^(error|invalid|has-errors?|is-invalid|is-error|.*[-_](error|invalid))$/i;
  const marked = (e) => !!e && [...e.classList].some((c) => ERR.test(c));
  const out = [];
  for (const form of document.querySelectorAll('form')) {
    const fields = [...form.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=checkbox]):not([type=radio]), select, textarea')].filter((f) => f.getBoundingClientRect().width > 0);
    const up = (f, n) => { let e = f; for (let i = 0; i < n && e; i++) e = e.parentElement; return e && e !== form && form.contains(e) ? e : null; };
    const wrong = (f) => f.getAttribute('aria-invalid') === 'true' || marked(f) || marked(up(f, 1)) || marked(up(f, 2));
    for (const f of fields) {
      if (out.length >= 10 || !wrong(f)) continue;
      const peer = fields.find((g) => !wrong(g) && g.tagName === f.tagName && g.type === f.type);
      if (!peer) continue;
      // As markFieldLooks compares a field before and after a submit.
      const s1 = getComputedStyle(f); const s2 = getComputedStyle(peer);
      const colour = (s) => [s.borderTopColor, s.borderBottomColor, s.outlineColor, s.backgroundColor, s.color, s.boxShadow.replace(/-?[\d.]+px/g, '')].join('|');
      // A cue besides colour: a thicker border, an outline, a background picture (an icon) or a shadow. A plain
      // border in place of the browser's inset one, or a thinner one, isn't one.
      const width = (s) => Math.max(...[s.borderTopWidth, s.borderBottomWidth, s.borderLeftWidth, s.borderRightWidth].map(parseFloat));
      const shape = (s) => [s.outlineStyle, s.outlineWidth, s.backgroundImage, s.boxShadow.replace(/rgba?\([^)]*\)|#[0-9a-f]+/gi, '')].join('|');
      if (colour(s1) === colour(s2) || shape(s1) !== shape(s2) || width(s1) > width(s2) + 0.5) continue;
      // Its own message: described by text, or an error message or icon in its label or wrapper.
      const described = (f.getAttribute('aria-describedby') ?? '').split(/\s+/).some((id) => document.getElementById(id)?.textContent.trim());
      const box = f.closest('label') ?? f.parentElement;
      const near = box && [...box.querySelectorAll('svg, img, [class*=icon i], [class*=error i], [class*=message i]')].some((e) => e !== f);
      if (described || near) continue;
      out.push(pw.describe(f, 'This field is shown as wrong only by its colour: it’s marked as an error but looks like the other fields apart from that. People who can’t tell the colours apart won’t see which field is wrong. Add a message next to it saying what’s wrong, tied to it with aria-describedby.'));
    }
  }
  return out;
}

/**
 * Fields asking for the person's own details (1.3.5), from the field's type,
 * name and id (strong) or its label, placeholder and aria-label (weak), with
 * the autocomplete value each should have. Skips search, filters, and fields
 * about someone else (a friend, a gift's recipient). { fail, review, seen, unknown }.
 */
function autocompleteState() {
  const pw = window.__pw;
  const vis = (el) => el.getBoundingClientRect().width > 0 && (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  // [purpose, pattern, autocomplete values that are right, what it asks for]. Order matters: the first match wins.
  const PURPOSES = [
    ['cc-name', /card[_ -]?holder|name[_ -]?on[_ -]?(the[_ -]?)?card|cc[_-]?name|card[_ -]?name/, ['cc-name'], 'the name on a card'],
    ['cc-number', /card[_ -]?(number|no\b)|cc[_-]?(num|number)|\bpan\b/, ['cc-number'], 'a card number'],
    ['cc-csc', /\b(cvv2?|cvc2?|csc|security[_ -]?code)\b/, ['cc-csc'], 'a card security code'],
    ['cc-exp', /expir|exp[_ -]?(date|month|year)|cc[_-]?exp/, ['cc-exp', 'cc-exp-month', 'cc-exp-year'], 'a card’s expiry date'],
    ['email', /e-?mail/, ['email', 'username'], 'an email address'],
    ['tel', /(^|[^a-z])(tel|phone|telephone|mobile|cell)([^a-z]|$)|phone|telephone/, ['tel', 'tel-national', 'tel-local'], 'a phone number'],
    ['given-name', /first[_ -]?name|given[_ -]?name|forename|\bfname\b|firstname/, ['given-name'], 'a first name'],
    ['family-name', /last[_ -]?name|surname|family[_ -]?name|\blname\b|lastname/, ['family-name'], 'a surname'],
    ['postal-code', /post[_ -]?code|postal|zip/, ['postal-code'], 'a postcode'],
    ['address-line2', /address[_ -]?(line)?[_ -]?2|street[_ -]?2|address2/, ['address-line2', 'address-line3'], 'the second line of an address'],
    ['address-line1', /address[_ -]?(line)?[_ -]?1|street|address1|^(billing|shipping|delivery)?[_ -]?address$|^addr$/, ['address-line1', 'street-address'], 'the first line of an address'],
    ['address-level2', /(^|[^a-z])(city|town)([^a-z]|$)/, ['address-level2'], 'a town or city'],
    ['country', /country/, ['country', 'country-name'], 'a country'],
    ['organization', /company|organi[sz]ation|business[_ -]?name/, ['organization'], 'a company name'],
    ['bday', /birth|(^|[^a-z])(dob|bday)([^a-z]|$)/, ['bday', 'bday-day', 'bday-month', 'bday-year'], 'a date of birth'],
    ['username', /user[_ -]?name|login[_ -]?(name|id)?$/, ['username', 'email'], 'a user name'],
    ['name', /^(your[_ -]?)?(full[_ -]?)?name$|full[_ -]?name|your[_ -]?name/, ['name'], 'a full name'],
  ];
  const GROUP = (t) => /^cc-/.test(t) ? 'card' : /^tel/.test(t) ? 'tel' : /^bday/.test(t) ? 'bday' : /password$/.test(t) ? 'password'
    : /^(name|given-name|family-name|additional-name|nickname|honorific-(prefix|suffix))$/.test(t) ? 'name'
    : /^(street-address|address-line\d|address-level\d|postal-code|country|country-name)$/.test(t) ? 'address'
    : /^(email|username)$/.test(t) ? 'email' : /^organization/.test(t) ? 'org' : t;
  const out = { fail: [], review: [], seen: 0, unknown: 0 };
  const fields = document.querySelectorAll('input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=password], input[type=url], input[type=date], select');
  for (const f of fields) {
    if (out.fail.length + out.review.length >= 25) break;
    if (f.disabled || f.readOnly || !vis(f) || f.closest('[aria-hidden=true], [inert]')) continue;
    const label = clean([...(f.labels ?? [])].map((l) => l.innerText).join(' ') || f.getAttribute('aria-label') || f.placeholder || '');
    const nameId = `${f.name ?? ''} ${f.id ?? ''}`.toLowerCase();
    const all = `${nameId} ${label}`.toLowerCase();
    // Search boxes and filters ask about things, not the person; fields about someone else are exempt.
    if (f.type === 'search' || f.closest('[role=search], search, form[action*=search i], [class*=filter i], [id*=filter i], [class*=facet i]') || /(^|[^a-z])(q|query|search|keyword)s?([^a-z]|$)/.test(nameId)) continue;
    if (/friend|recipient|gift|referr|someone|their[_ -]|colleague/.test(all)) continue;
    if (f.matches('select') && !/country|birth|expir/.test(all)) continue;
    // Site region and language pickers (Shopify's /localization form) set up the shop, not the person's address.
    if (f.closest('form[action*=locali i], form[action*=currency i], form[action*=locale i]') || /selector|switcher|locale|currency|language/.test(nameId)) continue;
    let purpose = null;
    let strong = false;
    if (f.type === 'email') { purpose = PURPOSES.find((p) => p[0] === 'email'); strong = true; }
    else if (f.type === 'tel') { purpose = PURPOSES.find((p) => p[0] === 'tel'); strong = true; }
    else if (f.type === 'password') { purpose = ['password', null, ['current-password', 'new-password', 'one-time-code'], 'a password']; strong = true; }
    else {
      purpose = PURPOSES.find((p) => p[1].test(nameId.trim()) || nameId.split(' ').some((w) => w && p[1].test(w)));
      strong = !!purpose;
      if (!purpose) purpose = PURPOSES.find((p) => p[1].test(label.toLowerCase()));
    }
    if (!purpose) { if (f.matches('input:not([type]), input[type=text]')) out.unknown++; continue; }
    // A country on its own (no other address field in its form) is a region picker, not an address.
    if (purpose[0] === 'country' && ![...(f.form?.elements ?? [])].some((o) => o !== f && /post|zip|street|address|city|town/i.test(`${o.name} ${o.id} ${o.autocomplete}`))) continue;
    out.seen++;
    const raw = clean(f.getAttribute('autocomplete')).toLowerCase();
    const tokens = raw.split(' ').filter((t) => t && t !== 'webauthn');
    const token = tokens.at(-1) ?? '';
    const [, , ok, asks] = purpose;
    const want = ok[0];
    if (ok.includes(token)) continue;
    const said = `This field asks for ${asks}`;
    let why;
    if (!token || token === 'on') why = `${said} but has no autocomplete value, so browsers and password managers can’t tell what it’s for. Add autocomplete="${want}".`;
    else if (token === 'off') why = `${said} but has autocomplete="off", which stops browsers filling it in for people who find typing hard. Use autocomplete="${want}".`;
    else why = `${said} but has autocomplete="${token}", which is for something else. Use autocomplete="${want}".`;
    // A related value (a name part, another address line) may be a judgement call; a weak match always is.
    const related = token && token !== 'off' && token !== 'on' && GROUP(token) === GROUP(want);
    if (strong && !related) out.fail.push(pw.describe(f, why));
    else out.review.push(pw.describe(f, `${why}${strong ? '' : ' (Told from its label, so check it really asks for this.)'}`));
  }
  return out;
}

/**
 * Links in a paragraph or list item told apart from the text around them only
 * by colour: no underline, border, weight, style or background of their own.
 * Each is marked data-pw-cl with a number, one per look, for the hover and
 * focus test. Links that axe fails for low contrast with the text are left to axe.
 */
function colourLinks(mark) {
  const pw = window.__pw;
  if (!mark) { for (const e of document.querySelectorAll('[data-pw-cl]')) delete e.dataset.pwCl; return null; }
  const vis = (el) => el.getBoundingClientRect().width > 0 && (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  const words = (s) => String(s ?? '').trim().split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
  const cue = (s, p) => /underline|line-through|overline/.test(s.textDecorationLine) || parseFloat(s.borderBottomWidth) > 0 && s.borderBottomStyle !== 'none'
    || Math.abs((parseInt(s.fontWeight, 10) || 400) - (parseInt(p.fontWeight, 10) || 400)) >= 200 || s.fontStyle !== p.fontStyle
    || pw.rgba(s.backgroundColor)[3] > 0 && s.backgroundColor !== p.backgroundColor || s.fontFamily !== p.fontFamily;
  const looks = new Map();
  for (const a of document.querySelectorAll('p a[href], li a[href], td a[href], dd a[href], blockquote a[href], figcaption a[href]')) {
    if (looks.size >= 8) break;
    const block = a.closest('p, li, td, dd, blockquote, figcaption');
    if (!vis(a) || a.closest('nav, [role=navigation], header, footer, [role=menu], [role=tablist]')) continue;
    if (words(block.innerText) - words(a.innerText) < 5 || !words(a.innerText)) continue;
    const s = getComputedStyle(a);
    const p = getComputedStyle(block);
    // A child inside the link can carry the underline too.
    const kids = [...a.querySelectorAll('*')].map((k) => getComputedStyle(k));
    if (cue(s, p) || kids.some((k) => cue(k, p))) continue;
    if (s.color === p.color) continue; // not told apart at all: axe's link-in-text-block
    const ratio = pw.contrast(pw.rgba(s.color), pw.rgba(p.color));
    if (ratio !== null && ratio < 3) continue; // axe fails these
    const key = `${s.color}|${a.className}`;
    if (!looks.has(key)) looks.set(key, []);
    if (looks.get(key).length < 5) looks.get(key).push(a);
  }
  const out = [];
  let i = 0;
  for (const links of looks.values()) {
    links[0].dataset.pwCl = String(i);
    out.push({ i, nodes: links.map((a) => pw.describe(a, 'This link in the text is told apart from the words around it only by its colour: no underline, and none appears on hover or focus. People who can’t see the difference in colour won’t find it. Underline links in text.')), look: [getComputedStyle(links[0]).textDecorationLine, getComputedStyle(links[0]).borderBottomWidth, getComputedStyle(links[0]).outlineStyle, getComputedStyle(links[0]).backgroundColor, getComputedStyle(links[0]).boxShadow].join('|') });
    i++;
  }
  return out;
}

/** Whether link `i` now shows a cue beyond colour (hover or focus): an underline, a border, an outline, a background. */
function linkCue(i, look) {
  const a = document.querySelector(`[data-pw-cl="${i}"]`);
  if (!a) return false;
  const s = getComputedStyle(a);
  return [s.textDecorationLine, s.borderBottomWidth, s.outlineStyle, s.backgroundColor, s.boxShadow].join('|') !== look;
}

/** Carousels and galleries, sliders that aren't native, and drag and drop, each with whether there's a button way. */
function gestureCandidates(listenerPaths) {
  const pw = window.__pw;
  const shown = (e) => e && e.getBoundingClientRect().width > 0 && e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true });
  const BIG = /^(MAIN|BODY|HTML|HEADER|FOOTER|NAV|ASIDE|ARTICLE|FORM)$/;
  // Buttons inside the element, or next to it in a small wrapper.
  const near = (el, sel, levels) => {
    if ([...el.querySelectorAll(sel)].some(shown)) return true;
    for (let p = el.parentElement, i = 0; p && i < levels && !BIG.test(p.tagName) && p.children.length <= 6; p = p.parentElement, i++) {
      if ([...p.querySelectorAll(sel)].some((b) => shown(b) && !el.contains(b))) return true;
    }
    return false;
  };
  const out = [];
  const used = new Set();
  const carousels = new Set(document.querySelectorAll('.swiper, .swiper-container, .slick-slider, .splide, .glide, .flickity-enabled, .owl-carousel, .keen-slider, [aria-roledescription=carousel]'));
  for (const p of listenerPaths) {
    const el = document.querySelector(p);
    if (el) carousels.add(el);
  }
  const buttons = 'button, [role=button], a[href], [role=tab], [class*=prev i], [class*=next i], [class*=arrow i], [class*=dot i], [class*=bullet i], [class*=pagination i], [class*=thumb i]';
  for (const el of carousels) {
    if (out.length >= 8 || !shown(el) || [...used].some((u) => u.contains(el))) continue;
    used.add(el);
    if (!near(el, buttons, 2)) out.push(pw.describe(el, 'This carousel or gallery seems to move only by swiping or dragging: no previous and next buttons, dots or thumbnails were found. Add buttons so it works with single clicks and taps (2.5.1, 2.5.7).'));
  }
  const sliders = 'input[type=number], input[type=text], input:not([type]), select, button';
  for (const el of document.querySelectorAll('[role=slider], .noUi-target, .rc-slider, .ui-slider, .irs')) {
    if (out.length >= 12 || !shown(el) || el.matches('input') || [...used].some((u) => u.contains(el))) continue;
    const box = el.closest('.noUi-target, .rc-slider, .ui-slider, .irs') ?? el;
    used.add(box);
    if (!near(box, sliders, 3)) out.push(pw.describe(box, 'This slider is set by dragging, with no number field or buttons next to it. Check it can be set with single clicks or taps too, such as by clicking the track (2.5.7); a price filter usually needs min and max fields.'));
  }
  const drags = new Set();
  for (const el of document.querySelectorAll('[draggable="true"], .ui-sortable > *, .sortable > *, [data-sortable] > *, .gu-container > *')) {
    if (!shown(el) || el.matches('img, a')) continue;
    const list = el.parentElement;
    if (!list || drags.has(list)) continue;
    drags.add(list);
    if (out.length < 15 && !near(list, 'button, [role=button], select', 0)) out.push(pw.describe(list, 'These items are reordered by dragging, with no buttons (move up, move down) to do it another way (2.5.7).'));
  }
  return out;
}

/** Elements that overflow sideways and hide it: possible swipe galleries, marked so their listeners can be asked for. */
function markSwipeAreas(on) {
  for (const el of document.querySelectorAll('[data-pw-swipe]')) el.removeAttribute('data-pw-swipe');
  if (!on) return 0;
  let n = 0;
  for (const el of document.body.querySelectorAll('div, ul, ol, section')) {
    if (n >= 40) break;
    if (el.scrollWidth <= el.clientWidth + 40 || el.clientWidth < 100) continue;
    const ox = getComputedStyle(el).overflowX;
    if (ox !== 'hidden' && ox !== 'clip') continue;
    el.setAttribute('data-pw-swipe', '');
    n++;
  }
  return n;
}

function describePaths(paths, why) {
  return paths.map((p) => document.querySelector(p)).filter(Boolean).map((el) => window.__pw.describe(el, why));
}

/** What a key press might have done: focus, scroll, dialogs and expanded panels. */
function keyState() {
  const pw = window.__pw;
  const a = pw.deepActive();
  const open = [...document.querySelectorAll('[role=dialog], dialog[open], [aria-modal="true"], [aria-expanded="true"]')]
    .filter((e) => e.getBoundingClientRect().width > 0 && e.checkVisibility?.({ visibilityProperty: true })).length;
  return { active: a && a !== document.body && a !== document.documentElement ? pw.cssPath(a) : '', x: scrollX, y: scrollY, open };
}

function keyReset(y) {
  document.activeElement?.blur?.();
  window.scrollTo({ top: y, left: 0, behavior: 'instant' });
  return null;
}

/** Form fields and icon-only controls whose edges or icons are under 3:1 against what's around them. */
function nonTextContrast() {
  const pw = window.__pw;
  /** The best edge contrast of a box hugging this field (up to two levels up, within 12px of it on every side), or 0. */
  const wrapperEdge = (el) => {
    const r = el.getBoundingClientRect();
    let best = 0;
    for (let w = el.parentElement, d = 0; w && d < 2 && w !== document.body; w = w.parentElement, d++) {
      const b = w.getBoundingClientRect();
      if (r.left - b.left > 12 || b.right - r.right > 12 || r.top - b.top > 12 || b.bottom - r.bottom > 12) break;
      const outside = pw.bgOf(w.parentElement);
      if (!outside) break;
      const s = getComputedStyle(w);
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        if (parseFloat(s[`border${side}Width`]) < 1 || ['none', 'hidden'].includes(s[`border${side}Style`])) continue;
        best = Math.max(best, pw.contrast(pw.rgba(s[`border${side}Color`]), outside) ?? 0);
      }
      for (const c of pw.shadowColours(s.boxShadow)) best = Math.max(best, pw.contrast(c, outside) ?? 0);
      const own = pw.rgba(s.backgroundColor);
      if (own[3] > 0 && s.backgroundImage === 'none') best = Math.max(best, pw.contrast(own, outside) ?? 0);
    }
    return best;
  };
  const shown = (e) => e.getBoundingClientRect().width > 4 && e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && !e.closest('[aria-hidden="true"], [inert]');
  const fields = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [role=textbox], [role=combobox]:not(input), [role=checkbox], [role=radio], [role=switch], input[type=checkbox], input[type=radio]';
  const fail = [];
  let tested = 0;
  for (const el of document.querySelectorAll(fields)) {
    if (tested >= 60) break;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || !shown(el)) continue;
    const s = getComputedStyle(el);
    if (el.matches('input[type=checkbox], input[type=radio]') && s.appearance !== 'none') continue; // drawn by the browser
    const outside = pw.bgOf(el.parentElement);
    if (!outside) continue; // over an image: can't tell
    tested++;
    const own = pw.rgba(s.backgroundColor);
    // A fill or edge the same colour as what's around it isn't one: the field's outline is its wrapper's, or it has none (a person checks).
    const seen = (ratio) => (ratio ?? 0) >= 1.1 ? ratio : 0;
    const fill = own[3] > 0 && s.backgroundImage === 'none' ? seen(pw.contrast(own, outside)) : 0;
    let edge = 0;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(s[`border${side}Width`]) < 1 || ['none', 'hidden'].includes(s[`border${side}Style`])) continue;
      edge = Math.max(edge, seen(pw.contrast(pw.rgba(s[`border${side}Color`]), outside)));
    }
    for (const c of pw.shadowColours(s.boxShadow)) edge = Math.max(edge, seen(pw.contrast(c, outside)));
    if (!edge && !fill) continue; // no visible edge of its own: the wrapper's, or none (a person checks)
    if (Math.max(edge, fill) >= 3) continue;
    if (wrapperEdge(el) >= 3) continue; // a faint edge inside a wrapper that draws the outline
    fail.push(pw.describe(el, `The edge of this field has a contrast of ${Math.round(Math.max(edge, fill) * 100) / 100}:1 with the background around it; people need 3:1 to see where to type or click.`));
  }
  // Icon-only buttons and links: an SVG or icon font and no text.
  const review = [];
  for (const el of document.querySelectorAll('button, a[href], [role=button]')) {
    if (review.length >= 15) break;
    if ((el.innerText ?? '').trim() || !shown(el)) continue;
    const bg = pw.bgOf(el);
    if (!bg) continue;
    let colour = null;
    const shape = el.querySelector('svg path, svg circle, svg rect, svg polygon, svg line, svg polyline, svg use');
    if (shape) {
      const s = getComputedStyle(shape);
      colour = s.fill && s.fill !== 'none' && !s.fill.startsWith('url') ? s.fill : s.stroke !== 'none' ? s.stroke : null;
    } else {
      for (const e of [el, ...el.querySelectorAll('i, span')]) {
        const b = getComputedStyle(e, '::before');
        if (b.content && b.content !== 'none' && b.content !== 'normal' && b.content !== '""') { colour = b.color; break; }
      }
    }
    if (!colour) continue;
    tested++;
    const ratio = pw.contrast(pw.rgba(colour), bg);
    if (ratio !== null && ratio < 3) review.push(pw.describe(el, `This icon has a contrast of ${Math.round(ratio * 100) / 100}:1 with its background; icons people need to understand need 3:1.`));
  }
  return { fail, review, tested };
}
/* c8 ignore stop */

// ---- From Node ----

/**
 * Form errors (3.3.1, 3.3.3), desktop, when the site allows interaction:
 * each safe form with required fields is submitted empty by its own button,
 * with every request blocked and submits stopped. Error text that appears
 * must be tied to its field (aria-invalid, aria-describedby or
 * aria-errormessage, or a live region); browser validation counts as fine.
 * Short or general errors are a hint for 3.3.3. Error summaries outside a
 * live region are noted by the status message recorder (4.1.3).
 */
export async function formErrors(page, results, ctx = {}) {
  await page.evaluate(installHelpers);
  const forms = await page.evaluate(errorForms);
  if (!forms.length) {
    place(results, 'pw-form-errors', { tested: false });
    place(results, 'pw-error-suggestion', {});
    return;
  }
  const fail = [];
  const review = [];
  const colour = [];
  let judged = 0;
  const { watch } = await guarded(page, async () => {
    await page.evaluate(inputWatch, true);
    try {
      for (const f of forms) {
        await page.evaluate(markText);
        await page.evaluate(markFieldLooks, f.form);
        try {
          // Centred first: a button already in view may sit under a sticky header, where page.click would land on the header.
          await page.$eval(f.button, (b) => b.scrollIntoView({ block: 'center', inline: 'center' }));
          await page.click(f.button);
        } catch {
          continue;
        }
        await pause(1000);
        const errs = await page.evaluate(newErrors, f.form);
        if (errs.length || f.native) judged++;
        // Browser validation shows its own message; elsewhere, a field that only turned red says nothing to some people.
        if (!f.native) colour.push(...await page.evaluate(colourOnlyFields, f.form));
        for (const e of errs) {
          if (!e.tied) fail.push({ ...e.node, why: `"${e.text}" appeared after submitting the form empty, but nothing ties it to its field: no aria-invalid on the field, no aria-describedby or aria-errormessage pointing at it, and it isn’t in a live region.` });
          if (e.generic) review.push({ ...e.node, why: `"${e.text}" says something is wrong but not how to put it right. Check the message says what to enter (3.3.3).` });
        }
      }
    } finally {
      await page.evaluate(inputWatch, false).catch(() => {});
    }
  });
  results.signals = { ...results.signals, formsBlocked: watch.tried.length };
  ctx.reload = true;
  place(results, 'pw-form-errors', { fail: dedupe(fail), pass: judged > 0 });
  place(results, 'pw-error-suggestion', { review: dedupe(review) });
  place(results, 'pw-colour-only', { review: dedupe(colour) });
}

/** Gestures (2.5.1, 2.5.7): carousels, sliders and drag and drop with no single-pointer way. */
export async function gestures(page, results) {
  await page.evaluate(installHelpers);
  let swipe = [];
  if (await page.evaluate(markSwipeAreas, true)) {
    const ls = await listeners(page, '[data-pw-swipe]', { max: 40 });
    swipe = ls.filter((l) => l.types.some((t) => /^(touchstart|pointerdown|mousedown)$/.test(t)) && l.types.some((t) => /^(touchmove|pointermove|mousemove)$/.test(t))).map((l) => l.path);
    await page.evaluate(markSwipeAreas, false);
  }
  const found = await page.evaluate(gestureCandidates, swipe);
  place(results, 'pw-gestures', { review: found });
  // What there is to drag or swipe, for "not on the pages scanned" (2.5.1, 2.5.7). A move listener on the
  // document or window could be anything (often analytics), so it means "can't tell": -1.
  const top = [...(await listeners(page))[0]?.types ?? [], ...(await listeners(page, 'document'))[0]?.types ?? []];
  const delegated = top.some((t) => /^(pointermove|mousemove|touchmove|drag|dragstart)$/.test(t));
  const drag = delegated ? -1 : swipe.length + found.length + await page.evaluate(dragCount);
  results.signals = { ...results.signals, present: { ...results.signals?.present, drag } };
}

/** Things that can be dragged or swiped: draggable elements, sliders, range inputs, carousels. */
function dragCount() {
  // Hidden ones count too: "none" has to mean none.
  return document.querySelectorAll('[draggable=true], [role=slider], input[type=range], .swiper, .slick-slider, .splide, .glide, .flickity-enabled, .owl-carousel, .keen-slider, [aria-roledescription=carousel], .noUi-target, .ui-slider, .ui-draggable, .ui-sortable, [data-draggable], [data-sortable]').length;
}

/**
 * Pointer down (2.5.2) and device motion (2.5.4), from the page's event
 * listeners: links and buttons that listen for a press but not a click,
 * and motion or orientation listeners on the window.
 */
export async function pointerAndMotion(page, results) {
  const els = await listeners(page, 'a[href], button, [role=button], [role=link], [role=tab], [role=menuitem]', { max: 300 });
  const down = els.filter((l) => l.types.some((t) => /^(mousedown|pointerdown|touchstart)$/.test(t)) && !l.types.includes('click')).map((l) => l.path);
  place(results, 'pw-pointer-down', { review: await page.evaluate(describePaths, down.slice(0, 15), 'This control listens for the pointer being pressed (mousedown, pointerdown or touchstart) and not for a click. Check it acts on release, or can be cancelled by sliding off, or that the press can be undone.') });
  const win = (await listeners(page))[0]?.types ?? [];
  const motion = win.filter((t) => /^(devicemotion|deviceorientation|deviceorientationabsolute)$/.test(t));
  // For "not on the pages scanned": motion listeners (2.5.4), and key listeners on the window, document or body,
  // where a single-key shortcut would have to be (2.1.4; one only when something has focus is allowed).
  const pageWide = [...win, ...(await listeners(page, 'document'))[0]?.types ?? [], ...(await listeners(page, 'body'))[0]?.types ?? []];
  results.signals = { ...results.signals, present: { ...results.signals?.present, motion: motion.length, keys: pageWide.filter((t) => /^key(down|up|press)$/.test(t)).length } };
  place(results, 'pw-motion', { review: motion.length ? [{ target: ['html'], html: '<html>', structure: 'window|motion', why: `The page listens for ${motion.join(' and ')}: something happens when the device is shaken or tilted. Check there's a button that does the same, and a way to turn the motion off.` }] : [] });
}

const SHORTCUT_KEYS = [...'abcdefghijklmnopqrstuvwxyz0123456789', '/', '?', '.', ','];

/**
 * Single-key shortcuts (2.1.4), desktop: with focus on the page itself,
 * press each letter, number and a few punctuation keys, and note any that
 * moved focus, scrolled, or opened a dialog or panel. Also keydown
 * listeners on the document or window that compare the key to one character.
 */
export async function keyShortcuts(page, results) {
  await page.evaluate(installHelpers);
  const did = [];
  await guarded(page, async () => {
    await page.evaluate(keyReset, 0);
    await pause(100);
    const start = await page.evaluate(keyState);
    let base = start;
    for (const k of SHORTCUT_KEYS) {
      await page.keyboard.press(k);
      await pause(15);
      const now = await page.evaluate(keyState);
      const what = now.active ? `moved focus to ${now.active}` : now.open > base.open ? 'opened a dialog or panel' : now.y !== base.y || now.x !== base.x ? 'scrolled the page' : null;
      if (!what) continue;
      did.push({ key: k, what, path: now.active });
      await page.keyboard.press('Escape');
      await page.evaluate(keyReset, 0);
      await pause(40);
      base = await page.evaluate(keyState);
      if (did.length >= 6 || base.open > start.open) break; // can't put it back: stop
    }
  });
  const nodes = [];
  for (const d of did) {
    const why = `Pressing "${d.key}" on its own ${d.what}. Check this shortcut can be turned off or changed, or only works when its control has focus.`;
    const [n] = d.path ? await page.evaluate(describePaths, [d.path], why) : [];
    nodes.push(n ?? { target: ['html'], html: '<html>', structure: `key|${d.key}`, why });
  }
  // Listeners that check for one character, which a key press may not show (they act on a page that's been used).
  const cdp = await page.createCDPSession();
  const keys = new Set();
  try {
    for (const expression of ['document', 'window']) {
      const { result } = await cdp.send('Runtime.evaluate', { expression });
      const { listeners: ls } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId, depth: 0 });
      for (const l of ls) {
        if (!/^key(down|press|up)$/.test(l.type)) continue;
        const src = l.handler?.description ?? '';
        for (const m of src.matchAll(/\.key\s*={2,3}\s*(['"`])([^'"`\\])\1|(['"`])([^'"`\\])\3\s*={2,3}\s*\w+\.key\b/g)) keys.add(m[2] ?? m[4]);
      }
    }
  } catch {
    // no listeners to read
  } finally {
    await cdp.detach().catch(() => {});
  }
  const pressed = new Set(did.map((d) => d.key));
  const quiet = [...keys].filter((k) => !pressed.has(k.toLowerCase()) && !pressed.has(k));
  if (quiet.length) nodes.push({ target: ['html'], html: '<html>', structure: 'keydown|document', why: `A key listener on the page checks for ${quiet.map((k) => `"${k}"`).join(', ')} on its own. Check any shortcut can be turned off or changed, or only works when its control has focus.` });
  place(results, 'pw-key-shortcuts', { review: nodes });
}

/**
 * Non-text contrast (1.4.11): form field edges against the page (a failure
 * under 3:1, as fields are reliable to measure), icon-only buttons and the
 * focus indicators the keyboard walk saw (hints: antialiasing and shapes
 * make those less certain).
 */
export async function nonText(page, results, ctx = {}) {
  await page.evaluate(installHelpers);
  const r = await page.evaluate(nonTextContrast);
  const review = dedupe([...r.review, ...(ctx.weakFocus ?? [])]);
  place(results, 'pw-non-text-contrast', { fail: r.fail, review, tested: r.tested > 0 || review.length > 0 });
}

// ---- Controls: label in name (2.5.3), clickable but not focusable (2.1.1), widget keys (2.1.1, 4.1.2) ----

/* c8 ignore start */
/**
 * Links and buttons whose visible text isn't part of their accessible name
 * (aria-label or aria-labelledby), so speech users saying what they see
 * don't reach them. Visible text leaves out screen-reader-only text and
 * icon-font characters. { fail, review, seen }.
 */
function labelInName() {
  const pw = window.__pw;
  const norm = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const hiddenBox = (p) => {
    const r = p.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return true;
    const s = getComputedStyle(p);
    return /rect\(0(px)?,? ?0(px)?/.test(s.clip) || /inset\(50%/.test(s.clipPath) || s.display === 'none';
  };
  const visibleText = (el) => {
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.nodeValue.trim()) continue;
      let hidden = false;
      for (let p = t.parentElement; p && p !== el.parentElement; p = p.parentElement) {
        if (!p.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) || hiddenBox(p)) { hidden = true; break; }
      }
      if (!hidden) out.push(t.nodeValue);
    }
    return out.join(' ');
  };
  const controls = 'a[href], button, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=option], input[type=submit], input[type=button]';
  const sel = controls.split(', ').flatMap((c) => [`${c}[aria-label]`, `${c}[aria-labelledby]`]).join(', ');
  const out = { fail: [], review: [], seen: 0 };
  for (const el of document.querySelectorAll(sel)) {
    if (out.fail.length + out.review.length >= 25) break;
    if (!el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) || hiddenBox(el)) continue;
    const ids = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
    const rawName = ids.length ? ids.map((i) => document.getElementById(i)?.textContent ?? '').join(' ') : el.getAttribute('aria-label');
    const name = norm(rawName);
    const raw = el.matches('input') ? el.value : visibleText(el);
    const shown = norm(raw);
    if (!name || (shown.match(/\p{L}/gu) ?? []).length < 2) continue;
    out.seen++;
    // Contained, or the name shown more than once (a scrolling ticker).
    if (` ${name} `.includes(` ${shown} `) || !shown.split(name).join(" ").trim()) continue;
    const words = shown.split(' ');
    const nameWords = new Set(name.split(' '));
    const some = words.some((w) => nameWords.has(w));
    const label = raw.replace(/\s+/g, ' ').trim().slice(0, 60);
    const said = (rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    // A whole card of text as the visible label: the name can't sensibly hold it all, so a person checks.
    if (!some && words.length <= 8) {
      out.fail.push(pw.describe(el, `This control shows “${label}” but its accessible name is “${said}”, which doesn’t contain those words. Someone using speech control who says what they see won’t reach it. Start the name with the visible text.`));
    } else {
      out.review.push(pw.describe(el, `This control shows “${label}” but its accessible name is “${said}”, which doesn’t contain the visible text as it’s shown. Check someone saying the visible words would reach it; the name should contain them, ideally first.`));
    }
  }
  return out;
}

/**
 * Elements that look or act clickable but can't get keyboard focus: a
 * pointer cursor, an onclick, a control role, or a click handler a framework
 * keeps on the element (React, Vue), on something that isn't focusable, isn't
 * inside something focusable and doesn't hold a focusable element (a card
 * whose link is the keyboard way in). Marked with data-pw-click for listeners().
 */
function markClickables(on) {
  // (Defined in each function: these run in the page, away from the module.)
  const FOCUSABLE_INSIDE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable=true], iframe, audio[controls], video[controls]';
  const CONTROL_ROLES = /^(button|link|tab|menuitem|menuitemcheckbox|menuitemradio|checkbox|switch|radio|option|treeitem|slider|spinbutton)$/;
  for (const el of document.querySelectorAll('[data-pw-click]')) el.removeAttribute('data-pw-click');
  if (!on) return 0;
  const big = innerWidth * innerHeight * 0.5;
  const focusable = (e) => e.tabIndex >= 0 && !e.disabled;
  const frameworkClick = (e) => {
    for (const k of Object.keys(e)) {
      if (k.startsWith('__reactProps$')) { const p = e[k]; if (p && (p.onClick || p.onMouseDown || p.onPointerDown || p.onMouseUp)) return true; }
    }
    const v = e._vei;
    if (v && (v.onClick || v.onMousedown || v.onPointerdown)) return true;
    // jQuery's .click() and .on('click'): its own handler is what the browser sees, on every element it binds.
    const jq = window.jQuery ?? window.$;
    let ev = null;
    try { ev = jq?._data?.(e, 'events'); } catch {}
    return !!(ev && (ev.click || ev.mousedown || ev.pointerdown));
  };
  let n = 0;
  for (const el of document.body.querySelectorAll('*')) {
    if (n >= 150) break;
    // Disabled controls are exempt: they're meant to be out of reach until they apply.
    if (/^(BODY|HTML|MAIN|LABEL|OPTION|SVG|PATH|SCRIPT|STYLE|IFRAME)$/i.test(el.tagName) || focusable(el) || el.disabled || el.closest('[aria-disabled=true], fieldset[disabled]')) continue;
    const role = el.getAttribute('role') ?? '';
    const pointer = getComputedStyle(el).cursor === 'pointer';
    const parentPointer = el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer';
    const hinted = (pointer && !parentPointer) || el.hasAttribute('onclick') || CONTROL_ROLES.test(role) || frameworkClick(el);
    if (!hinted) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.width * r.height > big || !el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) continue;
    // Items of a tab list, menu, list box and the like: the keyboard reaches them through the group (roving tabindex, active descendant).
    if (el.closest('label, [aria-hidden=true], [inert], [role=tablist], [role=menu], [role=menubar], [role=listbox], [role=tree], [role=treegrid], [role=grid], [role=radiogroup], [role=toolbar]')) continue;
    let inside = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (focusable(p)) { inside = true; break; }
    if (inside || el.querySelector(FOCUSABLE_INSIDE)) continue;
    el.setAttribute('data-pw-click', role || (pointer ? 'pointer' : ''));
    el.__pwFramework = frameworkClick(el) || el.hasAttribute('onclick');
    n++;
  }
  return n;
}

/** The marked elements, judged with their listeners: { fail, review }. */
function judgeClickables(withListeners) {
  const pw = window.__pw;
  // (Defined in each function: these run in the page, away from the module.)
  const FOCUSABLE_INSIDE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable=true], iframe, audio[controls], video[controls]';
  const CONTROL_ROLES = /^(button|link|tab|menuitem|menuitemcheckbox|menuitemradio|checkbox|switch|radio|option|treeitem|slider|spinbutton)$/;
  const out = { fail: [], review: [] };
  const handled = new Map(withListeners.map((l) => [l.path, l.types]));
  for (const el of document.querySelectorAll('[data-pw-click]')) {
    if (out.fail.length >= 20) break;
    const role = el.getAttribute('role') ?? '';
    const types = handled.get(pw.cssPath(el)) ?? [];
    // A drag area (carousels, sliders) is the gestures check's.
    if (types.some((t) => /move$/.test(t))) continue;
    const listens = types.some((t) => /^(click|mousedown|mouseup|pointerdown|pointerup|touchend)$/.test(t)) || el.__pwFramework;
    const what = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 50) || el.getAttribute('aria-label') || el.querySelector('img')?.alt || el.tagName.toLowerCase();
    // A link or button close by that the keyboard can use instead (an image next to its product's title link).
    // Within a small wrapper only (a card), not a whole section or list.
    const near = (() => {
      let p = el.parentElement;
      for (let i = 0; i < 2 && p && p.children.length <= 6 && !/^(MAIN|BODY|SECTION|ARTICLE|HEADER|FOOTER|NAV|ASIDE|FORM|UL|OL)$/.test(p.tagName); i++, p = p.parentElement) {
        if (p.querySelector(FOCUSABLE_INSIDE)) return true;
      }
      return false;
    })();
    if (listens || CONTROL_ROLES.test(role)) {
      const why = CONTROL_ROLES.test(role) && !listens
        ? `This element (“${what}”) has role="${role}" but can’t get keyboard focus, so keyboard users can’t use it. Use a real <button> or <a href>, or add tabindex="0" and Enter and Space handling.`
        : `This element (“${what}”) does something when clicked, but it can’t get keyboard focus, so keyboard users can’t use it. Use a real <button> or <a href>, or add tabindex="0", a role and Enter and Space handling.`;
      (near && !CONTROL_ROLES.test(role) ? out.review : out.fail).push(pw.describe(el, near && !CONTROL_ROLES.test(role)
        ? `This element (“${what}”) does something when clicked but can’t get keyboard focus. There’s a link or button next to it: check that does the same, or make this one focusable.` : why));
    } else if (out.review.length < 10 && el.getAttribute('data-pw-click') === 'pointer' && !near) {
      out.review.push(pw.describe(el, `This element (“${what}”) shows a pointer cursor as if it can be clicked, but can’t get keyboard focus. If clicking it does something, keyboard users can’t do it; use a <button> or <a href>.`));
    }
  }
  return out;
}

/**
 * Disclosure buttons, accordions, menu buttons and tabs worth pressing keys on:
 * at most `max`, the ones that aren't native buttons first (a <button> gets
 * Enter and Space from the browser), never in a form, never ones that buy,
 * remove or sign out, and never links to another page.
 */
function keyWidgets(max) {
  const pw = window.__pw;
  const deny = /\b(add|buy|checkout|check out|pay|remove|delete|empty|clear|subscribe|sign ?out|log ?out)\b/i;
  const seenLists = new Set();
  const out = [];
  for (const el of document.querySelectorAll('[aria-expanded]:not(input):not(select):not(textarea):not([role=combobox]), [role=tab][aria-selected=false]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || el.disabled || el.closest('form, [aria-hidden=true], [inert]') || !el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) continue;
    if (deny.test(`${el.getAttribute('aria-label') ?? ''} ${el.textContent}`)) continue;
    const href = el.getAttribute('href');
    if (el.matches('a[href]') && !/^(#|javascript:)/i.test(href)) continue;
    const tab = el.getAttribute('role') === 'tab';
    if (tab) {
      const list = el.closest('[role=tablist]') ?? el.parentElement;
      if (seenLists.has(list)) continue;
      seenLists.add(list);
    }
    const was = tab ? (el.closest('[role=tablist]') ?? el.parentElement).querySelector('[role=tab][aria-selected=true]') : null;
    out.push({ path: pw.cssPath(el), tab, native: el.matches('button, summary'), back: was ? pw.cssPath(was) : null });
  }
  out.sort((a, b) => a.native - b.native);
  return out.slice(0, max);
}

/** Mark role="button" elements that aren't native buttons, and everything above them, for listeners(). */
function markRoleButtons(on) {
  for (const el of document.querySelectorAll('[data-pw-rb], [data-pw-rb-up]')) { el.removeAttribute('data-pw-rb'); el.removeAttribute('data-pw-rb-up'); }
  if (!on) return 0;
  let n = 0;
  for (const el of document.querySelectorAll('[role=button]:not(button):not(input):not(summary)')) {
    if (n >= 20) break;
    if (el.tabIndex < 0 || el.closest('[aria-hidden=true], [inert]') || el.getBoundingClientRect().width < 4 || !el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) continue;
    el.setAttribute('data-pw-rb', '');
    for (let p = el.parentElement; p; p = p.parentElement) p.setAttribute('data-pw-rb-up', '');
    n++;
  }
  return n;
}

/** The marked role="button" elements with no key listener on them or above them. */
function judgeRoleButtons(withKeys, withClicks) {
  const pw = window.__pw;
  const keyed = new Set(withKeys);
  const clicked = new Set(withClicks);
  const out = [];
  for (const el of document.querySelectorAll('[data-pw-rb]')) {
    // A link goes somewhere when clicked; anything else has to be seen doing something on a click.
    if (!el.matches('a[href]') && !clicked.has(pw.cssPath(el)) && !el.hasAttribute('onclick')) continue;
    let heard = false;
    for (let e = el; e && !heard; e = e.parentElement) heard = keyed.has(pw.cssPath(e));
    if (heard) continue;
    const what = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 50) || el.getAttribute('aria-label') || el.tagName.toLowerCase();
    out.push({ path: pw.cssPath(el), node: pw.describe(el, el.matches('a[href]')
      ? `This link (“${what}”) says it’s a button (role="button"), so people will press Space, but Space doesn’t press it, only Enter. Use a <button>, or remove role="button" if it goes to another page.`
      : `This element (“${what}”) says it’s a button (role="button"), but Space doesn’t press it. Use a <button>, or handle Enter and Space.`) });
  }
  return out;
}

/** Focus a role="button" element and watch what Space does (start), then whether anything happened (stop). */
function spaceWatch(path, start) {
  const pw = window.__pw;
  if (start) {
    const el = document.querySelector(path);
    if (!el) return false;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) return false;
    const w = { heard: false };
    const mark = () => { w.heard = true; };
    const key = (e) => { if (e.key === ' ' && e.defaultPrevented) w.heard = true; };
    w.off = () => { el.removeEventListener('click', mark, true); window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('keypress', key); w.mo.disconnect(); };
    el.addEventListener('click', mark, true);
    for (const t of ['keydown', 'keyup', 'keypress']) window.addEventListener(t, key);
    w.mo = new MutationObserver((m) => { if (m.some((r) => !(r.type === 'attributes' && /^data-pw/.test(r.attributeName ?? '')))) w.heard = true; });
    w.mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    pw.spaceWatch = w;
    return true;
  }
  const w = pw.spaceWatch;
  if (!w) return true;
  w.off();
  pw.spaceWatch = null;
  return w.heard;
}

/** What pressing or clicking a widget could change: its own state, what it controls, what's shown, the open tab. */
function widgetState(path) {
  const el = document.querySelector(path);
  if (!el) return null;
  const shown = (e) => !!e && e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().height > 0;
  const ids = (el.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean);
  const panels = ids.map((i) => document.getElementById(i)).filter(Boolean);
  if (!panels.length && el.nextElementSibling) panels.push(el.nextElementSibling);
  const list = el.closest('[role=tablist]');
  let visible = 0;
  for (const e of document.body.querySelectorAll('*')) if (e.checkVisibility?.({ visibilityProperty: true })) visible++;
  return {
    expanded: el.getAttribute('aria-expanded'),
    selected: list ? [...list.querySelectorAll('[role=tab]')].map((t) => t.getAttribute('aria-selected')).join(',') : el.getAttribute('aria-selected'),
    panels: panels.map(shown).join(','),
    visible,
    focused: document.activeElement === el,
  };
}

/** Focus a widget (or, for a tab that isn't in the Tab order, the selected tab of its list); whether it took focus. */
function focusWidget(path) {
  const el = document.querySelector(path);
  if (!el) return 'gone';
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  // Only what Tab reaches counts: tabindex="-1" takes focus from a script but not from the keyboard.
  if (el.tabIndex >= 0) {
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return 'focused';
  }
  if (el.getAttribute('role') === 'tab') {
    const sel = el.closest('[role=tablist]')?.querySelector('[role=tab][aria-selected=true]');
    sel?.focus({ preventScroll: true });
    if (sel && document.activeElement === sel) return 'list';
  }
  return 'no';
}

function centreOf(path) {
  const el = document.querySelector(path);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
/* c8 ignore stop */

/** Label in name (2.5.3): links and buttons whose accessible name leaves out their visible text. */
export async function labelInNameCheck(page, results) {
  await page.evaluate(installHelpers);
  const r = await page.evaluate(labelInName);
  place(results, 'pw-label-in-name', { fail: dedupe(r.fail), review: dedupe(r.review), tested: r.seen > 0 || r.fail.length > 0 });
}

/**
 * Identify input purpose (1.3.5): fields asking for the person's own details
 * need the right autocomplete value. Passes only when every plain text field
 * on the page was recognised; one it couldn't place leaves it to a person.
 */
export async function autocompletePurpose(page, results) {
  await page.evaluate(installHelpers);
  const r = await page.evaluate(autocompleteState);
  place(results, 'pw-autocomplete-purpose', { fail: dedupe(r.fail), review: dedupe(r.review), tested: r.seen > 0, pass: r.unknown === 0 });
}

/**
 * Use of colour (1.4.1), links: links in text told apart only by colour are
 * hovered and focused, one per look; when neither shows an underline, border,
 * outline or background, they need a check. Form fields marked wrong only by
 * colour are found by formErrors.
 */
export async function colourOnly(page, results) {
  await page.evaluate(installHelpers);
  const looks = await page.evaluate(colourLinks, true);
  const review = await page.evaluate(staticColourFields).catch(() => []);
  try {
    for (const l of looks) {
      const sel = `[data-pw-cl="${l.i}"]`;
      // WCAG's technique for colour-only links (G183) needs a cue both when the pointer is over the link and when it has focus.
      let hover = false;
      try {
        await page.hover(sel);
        await pause(150);
        hover = await page.evaluate(linkCue, l.i, l.look);
      } catch {}
      await page.mouse.move(0, 0);
      // Focus from the keyboard's side: focus() after a key press counts as keyboard focus for :focus-visible.
      await page.keyboard.press('Shift');
      await page.evaluate((s) => document.querySelector(s)?.focus(), sel);
      await pause(150);
      const focus = await page.evaluate(linkCue, l.i, l.look);
      await page.evaluate(() => document.activeElement?.blur?.());
      if (!hover || !focus) {
        const missing = !hover && !focus ? 'on hover or focus' : !hover ? 'on hover' : 'on focus';
        review.push(...l.nodes.map((n) => ({ ...n, why: `This link in the text is told apart from the words around it only by its colour: no underline, and nothing more appears ${missing}. People who can’t see the difference in colour won’t find it. Underline links in text.` })));
      }
    }
  } finally {
    await page.mouse.move(0, 0).catch(() => {});
    await page.evaluate(colourLinks, false).catch(() => {});
  }
  place(results, 'pw-colour-only', { review: dedupe(review) });
}

/** Clickable but not focusable (2.1.1): things with click handlers, a pointer cursor or a control role that the keyboard can't reach. */
export async function clickables(page, results) {
  await page.evaluate(installHelpers);
  const n = await page.evaluate(markClickables, true);
  let r = { fail: [], review: [] };
  if (n) {
    const ls = await listeners(page, '[data-pw-click]', { max: 150 });
    r = await page.evaluate(judgeClickables, ls);
    await page.evaluate(markClickables, false);
  }
  place(results, 'pw-clickable-not-focusable', { fail: dedupe(r.fail), review: dedupe(r.review), pass: false });
}

export const WIDGET_WAIT = 300;
const sameState = (a, b) => a && b && a.expanded === b.expanded && a.selected === b.selected && a.panels === b.panels && Math.abs(a.visible - b.visible) < 3;

/**
 * Widget keys (2.1.1) and state (4.1.2), desktop: for up to five disclosures,
 * accordions, menu buttons and tabs, focus each and press Enter, then Space
 * (tabs: the arrow keys from the selected tab), and only if neither did
 * anything, click it. Fails when a click works and the keys don't, or when
 * something opened but aria-expanded or aria-selected didn't change. Runs
 * inside guarded(); each widget is put back as it was.
 */
export async function widgetKeys(page, results, { max = 5, wait = WIDGET_WAIT } = {}) {
  await page.evaluate(installHelpers);
  const widgets = await page.evaluate(keyWidgets, max);
  const keys = [];
  const state = [];
  let judged = 0;
  if (widgets.length) {
    const y = await page.evaluate(() => scrollY);
    await guarded(page, async (w) => {
      for (const wd of widgets) {
        const tried = w.tried.length;
        const s0 = await page.evaluate(widgetState, wd.path);
        if (!s0) continue;
        const press = async (key) => {
          const f = await page.evaluate(focusWidget, wd.path);
          if (f === 'no' || f === 'gone') return { f, s: null };
          if (f === 'list') {
            await page.keyboard.press('ArrowRight');
            await pause(wait);
            const s = await page.evaluate(widgetState, wd.path);
            if (sameState(s0, s)) { await page.keyboard.press('ArrowLeft'); await pause(wait); return { f, s: await page.evaluate(widgetState, wd.path) }; }
            return { f, s };
          }
          await page.keyboard.press(key);
          await pause(wait);
          return { f, s: await page.evaluate(widgetState, wd.path) };
        };
        let how = null;
        let after = null;
        let focus = 'no';
        for (const key of ['Enter', ' ']) {
          const { f, s } = await press(key);
          focus = f;
          if (!s) break;
          if (!sameState(s0, s)) { how = f === 'list' ? 'arrow' : key === ' ' ? 'Space' : 'Enter'; after = s; break; }
          if (f === 'list') break;
        }
        // Something tried to load another page: a link after all; leave it.
        if (w.tried.slice(tried).some((t) => t.type === 'Document')) continue;
        if (!how) {
          const c = await page.evaluate(centreOf, wd.path);
          if (!c) continue;
          await page.mouse.click(c.x, c.y);
          await pause(wait);
          const s = await page.evaluate(widgetState, wd.path);
          if (!s || sameState(s0, s)) continue;
          how = 'click';
          after = s;
        }
        judged++;
        const node = await page.evaluate((p) => { const el = document.querySelector(p); return el && window.__pw.describe(el, ''); }, wd.path);
        if (node && how === 'click') {
          keys.push({ ...node, why: focus === 'no' || focus === 'gone'
            ? `This ${wd.tab ? 'tab' : 'control'} opens with a click but can’t get keyboard focus, so keyboard users can’t open it.`
            : wd.tab ? 'This tab opens with a click, but not with Enter, Space or the arrow keys.' : 'This control opens with a click, but not with Enter or Space. Use a <button>, or handle both keys.' });
        }
        // What was shown changed, but what a screen reader would hear didn't.
        if (node && !wd.tab && s0.expanded === after.expanded && (s0.panels !== after.panels || Math.abs(s0.visible - after.visible) >= 3)) {
          state.push({ ...node, why: `Activating this control (${how}) showed or hid content, but its aria-expanded stayed “${s0.expanded}”, so screen reader users aren’t told it opened. Update aria-expanded when it changes.` });
        }
        if (node && wd.tab && s0.selected === after.selected && s0.panels !== after.panels) {
          state.push({ ...node, why: `Choosing this tab (${how}) changed the panel shown, but no tab’s aria-selected changed, so screen reader users aren’t told which tab is open.` });
        }
        // Put it back: the tab that was open, or the same action again; then Escape.
        if (wd.tab && wd.back) {
          const c = await page.evaluate(centreOf, wd.back);
          if (c) await page.mouse.click(c.x, c.y);
        } else if (how === 'click') {
          const c = await page.evaluate(centreOf, wd.path);
          if (c) await page.mouse.click(c.x, c.y);
        } else if (how === 'arrow') {
          await page.keyboard.press('ArrowLeft');
        } else {
          await page.evaluate(focusWidget, wd.path);
          await page.keyboard.press(how === 'Space' ? ' ' : 'Enter');
        }
        await pause(wait);
        await page.keyboard.press('Escape');
      }
    });
    await page.evaluate((top) => { document.activeElement?.blur?.(); window.scrollTo({ top, left: 0, behavior: 'instant' }); }, y);
  }
  // Links and other elements with role="button": a button presses with Space, a link only with Enter. With no key
  // listener on it or anywhere above it, Space can't press it; with one on the document or window (delegated), Space
  // is pressed and counts if anything happened: a click, a page load tried, the page changed, or the key's default stopped.
  const n = await page.evaluate(markRoleButtons, true);
  if (n) {
    const ls = await listeners(page, '[data-pw-rb], [data-pw-rb-up]', { max: 300 });
    const keyish = (types) => types.some((t) => /^key(down|up|press)$/.test(t));
    const top = [...(await listeners(page))[0]?.types ?? [], ...(await listeners(page, 'document'))[0]?.types ?? []];
    const clicky = (types) => types.some((t) => /^(click|mousedown|mouseup|pointerdown|pointerup)$/.test(t));
    const deaf = await page.evaluate(judgeRoleButtons, ls.filter((l) => keyish(l.types)).map((l) => l.path), ls.filter((l) => clicky(l.types)).map((l) => l.path));
    if (!keyish(top)) keys.push(...deaf.map((d) => d.node));
    else {
      const y = await page.evaluate(() => scrollY);
      await guarded(page, async (w) => {
        for (const d of deaf.slice(0, 5)) {
          const tried = w.tried.length;
          const ok = await page.evaluate(spaceWatch, d.path, true);
          if (!ok) continue;
          await page.keyboard.press(' ');
          await pause(wait);
          const heard = await page.evaluate(spaceWatch, d.path, false);
          if (!heard && w.tried.length === tried) keys.push(d.node);
        }
      });
      await page.evaluate((t) => { document.activeElement?.blur?.(); window.scrollTo({ top: t, left: 0, behavior: 'instant' }); }, y);
    }
    judged += deaf.length;
    await page.evaluate(markRoleButtons, false);
  }
  place(results, 'pw-widget-keys', { fail: dedupe(keys), tested: judged > 0 });
  place(results, 'pw-widget-state', { fail: dedupe(state), tested: judged > 0 });
}

// ---- Dialogs: focus moves in, stays in while modal, and comes back (2.4.3), and there's a keyboard way out (2.1.2) ----

/* c8 ignore start */
/**
 * Buttons that open a dialog: aria-haspopup="dialog", aria-controls pointing at
 * a dialog, then header buttons for search, basket, menu, filters and the like.
 * Focusable ones only (the clickable check covers the rest), at most `max`,
 * never ones that buy, remove or sign out.
 */
function dialogTriggers(max) {
  const pw = window.__pw;
  const deny = /\b(add|buy|checkout|check out|pay|remove|delete|empty|clear|subscribe|sign ?out|log ?out)\b/i;
  const isDialog = (e) => !!e && (e.matches('[role=dialog], [role=alertdialog], dialog, [aria-modal=true]') || !!e.querySelector('[role=dialog], [role=alertdialog], dialog, [aria-modal=true]'));
  const named = /\b(search|basket|bag|cart|trolley|menu|filters?|sort|size guide|store|location|language|country|region|account)\b/i;
  const picks = [[], [], []];
  for (const el of document.querySelectorAll('button, [role=button], a[href^="#"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || el.disabled || el.tabIndex < 0 || el.getAttribute('aria-expanded') === 'true' || el.closest('[aria-hidden=true], [inert], [role=dialog], dialog')) continue;
    if (!el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) continue;
    const name = `${el.getAttribute('aria-label') ?? ''} ${el.textContent}`.replace(/\s+/g, ' ').trim();
    if (deny.test(name)) continue;
    const popup = el.getAttribute('aria-haspopup');
    const controls = (el.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i));
    if (popup === 'dialog') picks[0].push(el);
    else if (controls.some(isDialog)) picks[1].push(el);
    else if (el.closest('header, [role=banner]') && named.test(name) && (popup === 'true' || el.hasAttribute('aria-expanded') || el.hasAttribute('aria-controls') || el.matches('button, [role=button]'))) picks[2].push(el);
  }
  return [...new Set(picks.flat())].slice(0, max).map((el) => pw.cssPath(el));
}

/** Mark the dialogs showing now, so a new one can be told apart; or find the new one (the outermost) and its path. */
function dialogMark(find) {
  const pw = window.__pw;
  const shown = [...document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open], [aria-modal=true]')]
    .filter((e) => e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().width > 0);
  if (!find) {
    for (const e of document.querySelectorAll('[data-pw-dlg]')) e.removeAttribute('data-pw-dlg');
    for (const e of shown) e.setAttribute('data-pw-dlg', '');
    return null;
  }
  const fresh = shown.filter((e) => !e.hasAttribute('data-pw-dlg') && !shown.some((o) => o !== e && !o.hasAttribute('data-pw-dlg') && o.contains(e)));
  return fresh.length ? pw.cssPath(fresh[0]) : null;
}

/** Where focus is, relative to a dialog and the button that opened it. */
function dialogFocus(dialogPath, triggerPath) {
  const pw = window.__pw;
  const d = document.querySelector(dialogPath);
  const t = document.querySelector(triggerPath);
  const a = pw.deepActive();
  const open = !!d && d.isConnected && d.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) && d.getBoundingClientRect().width > 0;
  const onBody = !a || a === document.body || a === document.documentElement;
  // Modal: says so, opened with showModal(), or everything else made inert or hidden from screen readers.
  let modal = false;
  if (d) {
    modal = d.getAttribute('aria-modal') === 'true' || d.matches(':modal');
    if (!modal) {
      const others = [...document.body.children].filter((c) => !c.contains(d) && c.checkVisibility?.() && !/^(SCRIPT|STYLE|TEMPLATE)$/.test(c.tagName));
      modal = others.length > 0 && others.every((c) => c.inert || c.getAttribute('aria-hidden') === 'true');
    }
  }
  return {
    open, modal, onBody,
    inside: !!d && !!a && d.contains(a),
    onTrigger: !!t && !!a && (t === a || t.contains(a)),
    at: onBody ? 'the page itself' : `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ''} “${(a.getAttribute('aria-label') || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)}”`,
    focusables: d ? d.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"])').length : 0,
  };
}

/** A close button in the dialog, focused; whether there was one. */
function focusClose(dialogPath) {
  const d = document.querySelector(dialogPath);
  if (!d) return false;
  const all = [...d.querySelectorAll('button, [role=button], a[href], [tabindex]:not([tabindex="-1"])')];
  const close = all.find((b) => /\b(close|dismiss|cancel|done)\b|^[×✕✖x]$/i.test(`${b.getAttribute('aria-label') ?? ''} ${b.getAttribute('title') ?? ''} ${b.textContent}`.trim()))
    ?? all.find((b) => /close|dismiss/i.test(`${b.className} ${b.id}`));
  if (!close) return false;
  close.focus();
  return document.activeElement === close;
}

/** The close button's centre (any, focusable or not), or the dialog's backdrop corner, to put the page back with the mouse. */
function closePoint(dialogPath) {
  const d = document.querySelector(dialogPath);
  if (!d) return null;
  const c = [...d.querySelectorAll('*')].find((b) => /\b(close|dismiss)\b|^[×✕✖x]$/i.test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent}`.trim()) || /close/i.test(`${typeof b.className === 'string' ? b.className : ''}`));
  if (!c) return null;
  const r = c.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
/* c8 ignore stop */

export const DIALOG_WAIT = 600;

/**
 * Dialog focus (2.4.3) and a way out (2.1.2), desktop: for up to three buttons
 * that open a dialog, focus each and press Enter. Fails when focus doesn't
 * move into the dialog, when Tab takes focus out of a modal one, when Escape
 * or its close button (pressed with Enter) doesn't close a modal one, or when
 * focus isn't back on the button after closing. Runs inside guarded(); a
 * dialog that couldn't be closed has the page reloaded afterwards.
 */
export async function dialogs(page, results, ctx = {}, { max = 3, wait = DIALOG_WAIT } = {}) {
  await page.evaluate(installHelpers);
  const triggers = await page.evaluate(dialogTriggers, max);
  const focus = [];
  const trap = [];
  let judged = 0;
  const seen = new Set();
  if (triggers.length) {
    const y = await page.evaluate(() => scrollY);
    await guarded(page, async (w) => {
      for (const t of triggers) {
        const tried = w.tried.length;
        await page.evaluate(dialogMark, false);
        const focused = await page.evaluate((p) => { const el = document.querySelector(p); if (!el) return false; el.scrollIntoView({ block: 'center', behavior: 'instant' }); el.focus(); return document.activeElement === el; }, t);
        if (!focused) continue;
        await page.keyboard.press('Enter');
        // Until a dialog shows (up to `wait`), then a moment for focus to move once it's animated in.
        let d = null;
        for (const end = Date.now() + wait; !d && Date.now() < end;) {
          await pause(50);
          d = await page.evaluate(dialogMark, true);
        }
        if (d) await pause(200);
        if (w.tried.slice(tried).some((x) => x.type === 'Document')) continue;
        if (!d || seen.has(d)) {
          if (d) { await page.keyboard.press('Escape'); await pause(300); }
          continue;
        }
        seen.add(d);
        judged++;
        const node = await page.evaluate((p) => window.__pw.describe(document.querySelector(p), ''), t);
        let s = await page.evaluate(dialogFocus, d, t);
        if (!s.inside) { await pause(300); s = await page.evaluate(dialogFocus, d, t); }
        if (!s.inside) focus.push({ ...node, why: `This button opens a dialog, but focus stayed on ${s.onTrigger ? 'the button' : s.at} instead of moving into it, so keyboard and screen reader users may not know it opened. Move focus to the dialog or its first control.` });
        // Tab through it: a modal dialog keeps focus inside.
        let leaked = null;
        if (s.modal && s.inside) {
          for (let i = 0; i < Math.min(s.focusables + 3, 25); i++) {
            await page.keyboard.press('Tab');
            const f = await page.evaluate(dialogFocus, d, t);
            if (!f.open) break;
            if (!f.inside && !f.onBody) { leaked = f.at; break; }
          }
          if (leaked) focus.push({ ...node, why: `In the modal dialog this button opens, Tab moved focus out to ${leaked} behind it. Keep focus inside while it's open (or use <dialog> with showModal()).` });
        }
        // Close it with the keyboard: Escape, then its close button.
        const closed = async () => {
          let f = await page.evaluate(dialogFocus, d, t);
          for (const end = Date.now() + wait; f.open && Date.now() < end;) {
            await pause(50);
            f = await page.evaluate(dialogFocus, d, t);
          }
          // Focus is often handed back when the closing animation ends.
          if (!f.open && !f.onTrigger) { await pause(250); f = await page.evaluate(dialogFocus, d, t); }
          return f;
        };
        await page.keyboard.press('Escape');
        let after = await closed();
        let how = 'Escape';
        if (after.open && (await page.evaluate(focusClose, d))) {
          await page.keyboard.press('Enter');
          after = await closed();
          how = 'its close button';
        }
        if (after.open) {
          if (s.modal && !leaked) trap.push({ ...node, why: 'The modal dialog this button opens didn’t close with Escape, and has no close button that works from the keyboard, so keyboard users are stuck in it.' });
          const c = await page.evaluate(closePoint, d);
          if (c) { await page.mouse.click(c.x, c.y); await pause(wait); }
          if ((await page.evaluate(dialogFocus, d, t)).open) { ctx.reload = true; break; }
        } else if (!after.onTrigger) {
          focus.push({ ...node, why: `After the dialog this button opens was closed with ${how}, focus went to ${after.at} instead of back to the button. Return focus to the button that opened it.` });
        }
      }
    });
    await page.evaluate((top) => { document.activeElement?.blur?.(); window.scrollTo({ top, left: 0, behavior: 'instant' }); }, y);
    await page.evaluate(dialogMark, false);
  }
  results.signals = { ...results.signals, dialogs: { tried: triggers.length, opened: judged } };
  place(results, 'pw-dialog-focus', { fail: dedupe(focus), tested: judged > 0 });
  place(results, 'pw-dialog-trap', { fail: dedupe(trap), tested: judged > 0 });
}
