// One-off lab tasks: staging checks, experiments and user flows. They run in
// the same Chrome and Lighthouse setup as scheduled tests, but through a
// Puppeteer page, so the worker can answer HTTP auth on staging, rewrite the
// page's HTML for an experiment, or click through a journey.
import puppeteer from 'puppeteer-core';
import { lookup } from 'node:dns/promises';
import lighthouse, { startFlow } from 'lighthouse';
import * as chromeLauncher from 'chrome-launcher';
import { blockedMessage, createGuard } from './ipguard.js';

export const STEP_TIMEOUT = 15000;

/** Insert into <head> and find/replace in a page's HTML, for an experiment. */
export function rewriteHtml(html, spec) {
  let out = html;
  for (const r of spec?.replace ?? []) {
    if (r?.find) out = out.split(r.find).join(r.replace ?? '');
  }
  if (spec?.head) {
    const m = out.match(/<head(\s[^>]*)?>/i);
    out = m ? out.slice(0, m.index + m[0].length) + spec.head + out.slice(m.index + m[0].length) : spec.head + out;
  }
  return out;
}

/** The same page, ignoring the fragment and a trailing slash. */
export function samePage(a, b) {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') && x.search === y.search;
  } catch {
    return false;
  }
}

/** Response headers for a rewritten body: the body is decoded, so its encoding and length no longer apply. */
export function rewrittenHeaders(headers) {
  return (headers ?? []).filter((h) => !['content-encoding', 'content-length'].includes(h.name.toLowerCase()));
}

/**
 * Fail a paused request that goes to a private address, else let it through.
 * Redirects come back as a new paused request, so each hop is checked too.
 */
async function screen(cdp, guard, e) {
  const verdict = await guard.decide(e.request.url, e.resourceType);
  if (verdict.blocked) {
    await cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
  } else {
    await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
  }
  return verdict.blocked;
}

/**
 * Also guard the other targets Chrome starts (cross-origin iframes, workers,
 * popups). They are held at start until the guard is on, so no request slips
 * out first. Best effort: the page itself is always guarded in intercept().
 */
async function guardOtherTargets(browser, guard) {
  try {
    const root = await browser.target().createCDPSession();
    root.on('Target.attachedToTarget', async (ev) => {
      // Puppeteer registers the child session just after this event.
      await new Promise((r) => setTimeout(r, 0));
      const child = root.connection()?.session(ev.sessionId);
      if (!child) return;
      try {
        child.on('Fetch.requestPaused', (e) => screen(child, guard, e).catch(() => child.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'Failed' }).catch(() => {})));
        await child.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
        await child.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }).catch(() => {});
      } catch {}
      await child.send('Runtime.runIfWaitingForDebugger').catch(() => {});
    });
    await root.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  } catch {}
}

/**
 * Answer HTTP auth only for the staging hosts it was given (never for a third
 * party that happens to ask), rewrite the tested page's HTML if asked, and
 * (with a guard) fail every request to a private address.
 */
export async function intercept(page, { auth, html, url, guard }) {
  if (!auth && !html && !guard) return;
  const cdp = await page.createCDPSession();
  const patterns = [];
  if (auth || guard) patterns.push({ urlPattern: '*', requestStage: 'Request' });
  if (html) patterns.push({ resourceType: 'Document', requestStage: 'Response' });
  await cdp.send('Fetch.enable', { patterns, handleAuthRequests: !!auth });

  cdp.on('Fetch.authRequired', (e) => {
    let host = '';
    try { host = new URL(e.request.url).hostname; } catch {}
    const ok = auth && e.authChallenge?.source === 'Server' && (auth.hosts ?? []).includes(host);
    cdp.send('Fetch.continueWithAuth', {
      requestId: e.requestId,
      authChallengeResponse: ok ? { response: 'ProvideCredentials', username: auth.username, password: auth.password } : { response: 'CancelAuth' },
    }).catch(() => {});
  });

  cdp.on('Fetch.requestPaused', async (e) => {
    try {
      const atResponse = e.responseStatusCode != null || e.responseErrorReason != null;
      if (guard && !atResponse) {
        await screen(cdp, guard, e);
        return;
      }
      if (html && atResponse && e.resourceType === 'Document' && samePage(e.request.url, url) && e.responseStatusCode >= 200 && e.responseStatusCode < 300) {
        const { body, base64Encoded } = await cdp.send('Fetch.getResponseBody', { requestId: e.requestId });
        const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
        await cdp.send('Fetch.fulfillRequest', {
          requestId: e.requestId,
          responseCode: e.responseStatusCode,
          responseHeaders: rewrittenHeaders(e.responseHeaders),
          body: Buffer.from(rewriteHtml(text, html)).toString('base64'),
        });
        return;
      }
      await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
    } catch {
      cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
    }
  });
}

/**
 * Headless Chrome tells pages it has no pointer and no hover ((hover: none), (pointer: none)), and
 * Emulation.setEmulatedMedia can't change that. Sites put hover menus, tooltips and hover underlines behind
 * (hover: hover), so a desktop scan would see a device with no mouse. These make it a mouse; a viewport with
 * hasTouch still reports (pointer: coarse) and no hover.
 */
export const MOUSE_FLAGS = ['--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2'];

export async function withPage(fn, { guard, flags = [] } = {}) {
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || undefined,
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', ...flags],
  });
  let browser;
  try {
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${chrome.port}`, defaultViewport: null });
    if (guard) await guardOtherTargets(browser, guard);
    const page = (await browser.pages())[0] ?? (await browser.newPage());
    return await fn(page);
  } finally {
    await browser?.disconnect().catch(() => {});
    await chrome.kill();
  }
}

/**
 * Print a page from the app (the client report) to an A4 PDF. Only ever given
 * a relative, signed path; the base is the app's address inside Docker.
 */
export async function renderPdf(path, base = process.env.APP_INTERNAL_URL || 'http://app:8080') {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) throw new Error('bad report path');
  // Chrome forces https for the bare hostname "app" (.app is on its HSTS
  // preload list), so go by the container's IP address instead.
  const u = new URL(base);
  if (!/^[\d.]+$/.test(u.hostname)) u.hostname = (await lookup(u.hostname, { family: 4 })).address;
  const origin = u.origin;
  return withPage(async (page) => {
    await page.setViewport({ width: 1240, height: 1754 });
    const res = await page.goto(origin + path, { waitUntil: 'networkidle0', timeout: 60000 });
    if (!res || !res.ok()) throw new Error(`report page answered ${res ? res.status() : 'nothing'}`);
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMediaType('print');
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: 60000 }));
  });
}

/** One Lighthouse run of a URL through a Puppeteer page. */
export async function runOnPage(url, config, flags, { auth, html, guard = createGuard() } = {}) {
  return withPage(async (page) => {
    await intercept(page, { auth, html, url, guard });
    let result;
    try {
      result = await lighthouse(url, flags, config, page);
    } catch (e) {
      throw new Error(blockedMessage(guard) || e.message);
    }
    // A page that was refused is a failed run, whatever Lighthouse made of it.
    if (guard.blocked.some((b) => b.type === 'Document')) throw new Error(blockedMessage(guard));
    result.lhr.__console = result.artifacts?.ConsoleMessages ?? [];
    return result.lhr;
  }, { guard });
}

/**
 * Group a journey's steps the way Lighthouse measures them: a visit, or a
 * click that loads a new page, is a page load; clicks, typing and waits in
 * between are one interaction span, named after its first step.
 */
export function planFlow(steps) {
  const plan = [];
  let span = null;
  for (const s of steps ?? []) {
    if (s.action === 'visit' || (s.action === 'click' && s.navigates)) {
      span = null;
      plan.push({ kind: 'navigation', name: s.name || (s.action === 'visit' ? `Open ${s.url}` : `Click ${s.selector}`), steps: [s] });
    } else {
      if (!span) {
        span = { kind: 'timespan', name: s.name || describe(s), steps: [] };
        plan.push(span);
      }
      span.steps.push(s);
    }
  }
  return plan;
}

function describe(s) {
  return { click: `Click ${s.selector}`, type: `Type into ${s.selector}`, wait: `Wait for ${s.selector}` }[s.action] ?? s.action;
}

async function act(page, s) {
  if (s.action === 'click') {
    await page.waitForSelector(s.selector, { visible: true, timeout: STEP_TIMEOUT });
    await page.click(s.selector);
  } else if (s.action === 'type') {
    await page.waitForSelector(s.selector, { visible: true, timeout: STEP_TIMEOUT });
    await page.type(s.selector, String(s.text ?? ''));
  } else if (s.action === 'wait') {
    await page.waitForSelector(s.selector, { visible: true, timeout: STEP_TIMEOUT });
  }
}

/**
 * Run a user flow. Returns each measured step's report, plus the error that
 * stopped it early, if any (with the steps measured before it).
 */
export async function runFlow(steps, config, { auth } = {}) {
  const guard = createGuard();
  return withPage(async (page) => {
    await intercept(page, { auth, url: '', guard });
    const flow = await startFlow(page, { config });
    let error = '';
    let failedStep = '';
    for (const p of planFlow(steps)) {
      try {
        if (p.kind === 'navigation') {
          const s = p.steps[0];
          if (s.action === 'visit') {
            await flow.navigate(s.url, { name: p.name });
          } else {
            await page.waitForSelector(s.selector, { visible: true, timeout: STEP_TIMEOUT });
            await flow.navigate(async () => { await page.click(s.selector); }, { name: p.name });
          }
        } else {
          await flow.startTimespan({ name: p.name });
          try {
            for (const s of p.steps) await act(page, s);
            // Let the page finish reacting before the span closes.
            await new Promise((r) => setTimeout(r, 1500));
          } finally {
            await flow.endTimespan();
          }
        }
        // A refused page can still leave Lighthouse a report; the step failed all the same.
        if (guard.blocked.some((b) => b.type === 'Document')) throw new Error('refused');
      } catch (e) {
        error = blockedMessage(guard) || e.message;
        failedStep = p.name;
        break;
      }
    }
    const result = await flow.createFlowResult();
    return { steps: result.steps.map((s) => ({ name: s.name, lhr: s.lhr })), error: error ? `${failedStep}: ${error}` : '' };
  }, { guard });
}
