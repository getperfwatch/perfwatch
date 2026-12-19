// PerfWatch lab worker.
// Takes test jobs from a Redis list, runs Lighthouse N times in headless
// Chrome, keeps the median run and writes it to ClickHouse.
import lighthouse, { desktopConfig } from 'lighthouse';
import * as constants from 'lighthouse/core/config/constants.js';
import { createClient } from 'redis';
import { randomUUID } from 'node:crypto';
import { debugData, slimReport, weightByType } from './extract.js';
import { renderPdf, runFlow, runOnPage } from './tasks.js';
import { handleA11y, tierOf } from './a11y.js';
import { handleHeatShot } from './heat-shot.js';

const env = (k, d) => process.env[k] ?? d;
/**
 * Accessibility scans at once (1 to 8). Each is its own Chrome, about 300 to 500 MB
 * and most of a CPU while a page loads; scans spend much of their time waiting on the
 * site, so a few at once go nearly that many times faster. 2 suits the smallest server
 * PerfWatch asks for (2 CPUs, 4 GB); a bigger one can take about one per CPU.
 */
export const A11Y_CONCURRENCY = concurrencyOf(env('A11Y_CONCURRENCY', '2'));

export function concurrencyOf(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(8, n) : 1;
}

/** A scan that runs with no other: recording flashes needs every frame, which other Chromes on the host could cost it. */
export function runsAlone(job) {
  return job?.flashes === true && tierOf(job) !== 'light';
}

/**
 * The job loop. Lab tests and PDFs run one at a time with nothing else
 * running: Lighthouse's timings would move with other Chromes on the host.
 * Accessibility scans run up to `concurrency` at once. While any run, no lab
 * test or PDF starts; once one is waiting, no more scans start, so it waits
 * only for the scans in hand. `handle(queue, job)` does one job.
 */
export async function runLoop({ redis, queues, handle, concurrency = 1, stopping, beat = async () => {}, idleMs = 500, blockSec = 5, log = () => {} }) {
  const { pdf, lab, a11y } = queues;
  const running = new Set();
  const start = (job) => {
    const p = Promise.resolve().then(() => handle(a11y, job)).catch((e) => log('a11y job failed', e.message)).finally(() => running.delete(p));
    running.add(p);
  };
  const settle = () => Promise.all([...running]);
  const parse = (element) => {
    try { return JSON.parse(element); } catch { log('bad job', element); return null; }
  };
  const startScan = async (job) => {
    if (!runsAlone(job)) return start(job);
    await settle();
    start(job);
    await settle();
  };
  while (!stopping()) {
    await beat();
    if (!running.size) {
      const item = await redis.blPop([pdf, lab, a11y], blockSec);
      if (!item) continue;
      const job = parse(item.element);
      if (!job) continue;
      if (item.key === a11y) await startScan(job);
      else await handle(item.key, job);
      continue;
    }
    // Scans in hand: a lab test or PDF waiting goes next, once they finish.
    if ((await redis.lLen(pdf)) + (await redis.lLen(lab)) > 0) {
      await settle();
      continue;
    }
    if (running.size < concurrency) {
      const element = await redis.lPop(a11y);
      if (element) {
        const job = parse(element);
        if (job) await startScan(job);
        continue;
      }
    }
    let timer;
    await Promise.race([...running, new Promise((r) => { timer = setTimeout(r, idleMs); })]);
    clearTimeout(timer);
  }
  await settle();
}
const QUEUE = env('LAB_QUEUE', 'perf:lab_jobs');
// Client report PDFs: someone is waiting on these, so they go before lab tests.
const PDF_QUEUE = env('PDF_QUEUE', 'perf:pdf_jobs');
const PDF_TTL = 600;
// Accessibility scans: often hundreds of pages, so they wait behind lab tests and PDFs.
const A11Y_QUEUE = env('A11Y_QUEUE', 'perf:a11y_jobs');
const CH_URL = env('CLICKHOUSE_URL', 'http://clickhouse:8123');
const CH_DB = env('CLICKHOUSE_DB', 'perf');
const CH_USER = env('CLICKHOUSE_USER', 'perf');
const CH_PASS = env('CLICKHOUSE_PASSWORD', '');
// simulate | devtools. The default for jobs that don't say; the app sends the method chosen in Settings with each job.
export const THROTTLING_METHODS = ['simulate', 'devtools'];
const THROTTLING = THROTTLING_METHODS.includes(env('LAB_THROTTLING', 'simulate')) ? env('LAB_THROTTLING', 'simulate') : 'simulate';

/** The throttling method for a job: the one it asks for, or the worker's default. */
export function throttlingOf(job) {
  return THROTTLING_METHODS.includes(job?.throttling) ? job.throttling : THROTTLING;
}
const MAX_RUNS = Number(env('LAB_MAX_RUNS', '5'));

const log = (...a) => console.log(new Date().toISOString(), ...a);

// Filmstrip: with simulated throttling the page loads unthrottled, so it often finishes well inside
// Lighthouse's default 3 s span and 8 frames miss it. 20 frames over at least
// 1 s puts a frame every ~50 ms on a fast page; repeated frames are stored once.
export const FILMSTRIP = { numberOfThumbnails: 20, minimumTimelineDuration: 1000 };

// Lighthouse's user agent looks like an ordinary Chrome, so the site's own rum.js
// would count lab runs as real visitors. The marker lets the beacon endpoint drop them.
export const LAB_UA_MARKER = 'PerfWatch-Lab';

// CPU calibration. Lighthouse's default 4x CPU slowdown assumes a fast desktop
// (BenchmarkIndex 1500-2000) and turns it into a mid-tier phone, about 450. A
// small server is often near phone speed already, and slowing it 4x more makes
// TBT read like a budget phone. So mobile tests slow the CPU by host / 450,
// never below 1x. LAB_CPU_MULTIPLIER fixes it instead.
export const TARGET_BENCHMARK = Number(env('LAB_TARGET_BENCHMARK', '450'));
const FIXED_MULTIPLIER = Number(env('LAB_CPU_MULTIPLIER', '')) || null;
const BENCHMARKS = 'perf:lab:benchmarks';
export const CALIBRATION = 'perf:lab:calibration';

/** The mobile CPU slowdown for a host this fast; Lighthouse's own 4x until the host has been measured. */
export function cpuMultiplier(hostIndex, fixed = FIXED_MULTIPLIER) {
  if (fixed) return fixed;
  if (!hostIndex) return 4;
  return Math.min(10, Math.max(1, Math.round((hostIndex / TARGET_BENCHMARK) * 10) / 10));
}

export function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function labConfig(device, multiplier = 4, extra = {}, method = 'simulate') {
  const base = device === 'desktop' ? desktopConfig : { extends: 'lighthouse:default' };
  const ua = `${constants.userAgents[device === 'desktop' ? 'desktop' : 'mobile']} ${LAB_UA_MARKER}`;
  // Desktop already runs unslowed (1x); a slower host can't be sped up.
  const throttling = device === 'desktop' ? {} : { throttling: { ...constants.throttling.mobileSlow4G, cpuSlowdownMultiplier: multiplier } };
  return {
    ...base,
    settings: { ...(base.settings ?? {}), emulatedUserAgent: ua, ...throttling, throttlingMethod: method, ...extra },
    audits: [...(base.audits ?? []), { path: 'screenshot-thumbnails', options: FILMSTRIP }],
  };
}

const FLAGS = { output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices'] };

export async function runOnce(url, device, multiplier = 4, variant = null, auth = null, method = THROTTLING) {
  // Blocked URLs are a Lighthouse setting. Every run goes through a Puppeteer page, so the SSRF
  // guard (private addresses refused) covers scheduled tests too, and HTTP auth and HTML changes work.
  const extra = variant?.block?.length ? { blockedUrlPatterns: variant.block } : {};
  // Best practices brings the console, deprecation and browser-issue audits.
  return runOnPage(url, labConfig(device, multiplier, extra, method), { ...FLAGS, throttlingMethod: method }, { auth, html: variant?.html });
}

/** Pick the run with the median performance score (ties broken by LCP). */
export function medianRun(lhrs) {
  const ok = lhrs.filter((l) => l && !l.runtimeError && l.categories?.performance?.score != null);
  if (!ok.length) return lhrs[lhrs.length - 1];
  const sorted = [...ok].sort((a, b) =>
    a.categories.performance.score - b.categories.performance.score
    || (a.audits['largest-contentful-paint']?.numericValue ?? 0) - (b.audits['largest-contentful-paint']?.numericValue ?? 0));
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** Performance audits and insights that failed, with the time they could save. */
export function opportunities(lhr) {
  const refs = lhr.categories?.performance?.auditRefs ?? [];
  const out = [];
  for (const ref of refs) {
    const a = lhr.audits[ref.id];
    if (!a || a.score == null || a.score >= 0.9 || a.scoreDisplayMode === 'informative' || a.scoreDisplayMode === 'manual') continue;
    if (['metrics', 'diagnostics'].includes(ref.group) || ref.weight > 0) continue; // skip the metric audits themselves
    const ms = a.details?.overallSavingsMs
      ?? Math.max(0, ...Object.entries(a.metricSavings ?? {}).filter(([k]) => k !== 'CLS').map(([, v]) => v ?? 0));
    out.push({ id: a.id, title: a.title, ms: Math.round(ms || 0) });
  }
  return out.sort((x, y) => y.ms - x.ms).slice(0, 8);
}

/** Accessibility checks that failed, with how many elements each affects. */
export function a11yIssues(lhr) {
  const refs = lhr.categories?.accessibility?.auditRefs ?? [];
  const out = [];
  for (const ref of refs) {
    const a = lhr.audits[ref.id];
    if (!a || a.score !== 0 || !ref.weight) continue; // binary checks: 0 = failed; skip unweighted (manual/informative)
    out.push({ id: a.id, title: a.title, count: a.details?.items?.length ?? 0, weight: ref.weight });
  }
  return out.sort((x, y) => y.weight - x.weight || y.count - x.count).slice(0, 12).map(({ weight, ...rest }) => rest);
}

export function toRow(job, lhr, runs, error = '', runId = '') {
  const a = lhr?.audits ?? {};
  const num = (id) => (typeof a[id]?.numericValue === 'number' ? a[id].numericValue : null);
  const items = a['network-requests']?.details?.items ?? [];
  const lcpEl = a['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.selector
    ?? a['lcp-breakdown-insight']?.details?.items?.find?.((i) => i.type === 'node')?.selector
    ?? '';
  const u = new URL(job.url);
  return {
    site_id: job.site_id,
    run_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    url: job.url,
    path: u.pathname || '/',
    device: job.device,
    runs,
    score: lhr?.categories?.performance?.score != null ? Math.round(lhr.categories.performance.score * 100) : null,
    a11y_score: lhr?.categories?.accessibility?.score != null ? Math.round(lhr.categories.accessibility.score * 100) : null,
    fcp: num('first-contentful-paint'),
    lcp: num('largest-contentful-paint'),
    cls: num('cumulative-layout-shift'),
    tbt: num('total-blocking-time'),
    ttfb: num('server-response-time'),
    inp: num('interaction-to-next-paint'),
    speed_index: num('speed-index'),
    page_bytes: num('total-byte-weight') != null ? Math.round(num('total-byte-weight')) : null,
    requests: items.length || null,
    weight_by_type: lhr && !lhr.runtimeError ? JSON.stringify(weightByType(lhr)) : '',
    lcp_element: String(lcpEl).slice(0, 300),
    opportunities: JSON.stringify(lhr ? opportunities(lhr) : []),
    a11y_issues: JSON.stringify(lhr ? a11yIssues(lhr) : []),
    error: String(error || lhr?.runtimeError?.message || '').slice(0, 1000),
    // 'competitor' marks a competitor's homepage, which every query for the site's own results leaves out.
    source: job.source === 'competitor' ? 'competitor' : 'local',
    throttling: throttlingOf(job),
    run_id: runId,
  };
}

/** The timeline behind a run, for the lab debug page; null when the run failed. */
export function toDebugRow(job, lhr, runId, runAt) {
  if (!lhr || lhr.runtimeError) return null;
  const consoleMessages = lhr.__console;
  delete lhr.__console;
  return {
    site_id: job.site_id,
    run_id: runId,
    run_at: runAt,
    data: JSON.stringify(debugData(lhr, { ConsoleMessages: consoleMessages })),
    report: JSON.stringify(slimReport(lhr)),
  };
}

async function insert(row, table = 'lab_runs') {
  await insertMany([row], table);
}

async function insertMany(rows, table) {
  if (!rows.length) return;
  // Skipping unknown fields lets a newer worker write to a table whose new column isn't added yet.
  const qs = new URLSearchParams({ query: `INSERT INTO ${table} FORMAT JSONEachRow`, database: CH_DB, input_format_skip_unknown_fields: '1' });
  const res = await fetch(`${CH_URL}/?${qs}`, {
    method: 'POST',
    headers: { 'X-ClickHouse-User': CH_USER, 'X-ClickHouse-Key': CH_PASS, 'Content-Type': 'application/x-ndjson' },
    body: rows.map((r) => JSON.stringify(r)).join('\n'),
  });
  if (!res.ok) throw new Error(`ClickHouse insert failed: ${res.status} ${await res.text()}`);
}

export async function handle(job, multiplier = 4) {
  const runs = Math.max(1, Math.min(MAX_RUNS, Number(job.runs) || 3));
  const lhrs = [];
  let lastError = '';
  for (let i = 0; i < runs; i++) {
    try {
      lhrs.push(await runOnce(job.url, job.device, multiplier, null, null, throttlingOf(job)));
    } catch (e) {
      lastError = e.message;
      log('run failed', job.url, e.message);
    }
  }
  const lhr = lhrs.length ? medianRun(lhrs) : null;
  const runId = lhr && !lhr.runtimeError ? randomUUID() : '';
  const row = toRow(job, lhr, lhrs.length, lhr ? '' : lastError || 'All runs failed', runId);
  const debug = runId ? toDebugRow(job, lhr, runId, row.run_at) : null;
  const benchmarks = lhrs.map((l) => l?.environment?.benchmarkIndex).filter((b) => b > 0);
  return { row, debug, benchmarks };
}

/** Extra columns for a task's rows. */
function taskFields(job, variant, step = 0, stepName = '', stepKind = 'navigation') {
  return { task_id: job.task_id, task_kind: job.task_kind, variant, step, step_name: stepName.slice(0, 200), step_kind: stepKind };
}

/**
 * A staging check, experiment or user flow. Variants of an experiment take
 * turns run by run, so a noisy minute hits both alike; each keeps its median.
 */
export async function handleTask(job, multiplier = 4) {
  const rows = [];
  const debugs = [];
  const benchmarks = [];
  const keep = (row, lhr) => {
    const runId = lhr && !lhr.runtimeError && !row.error ? randomUUID() : '';
    row.run_id = runId;
    const debug = runId ? safeDebug(job, lhr, runId, row.run_at) : null;
    if (!debug) row.run_id = '';
    rows.push(row);
    if (debug) debugs.push(debug);
  };

  if (job.task_kind === 'flow') {
    try {
      const { steps, error } = await runFlow(job.steps ?? [], labConfig(job.device, multiplier, {}, throttlingOf(job)), { auth: job.auth });
      // One id and time for the whole run, so its steps group together.
      const flowRun = randomUUID();
      const at = new Date().toISOString().slice(0, 19).replace('T', ' ');
      steps.forEach((s, i) => {
        const row = { ...toRow(job, s.lhr, 1, '', ''), ...taskFields(job, flowRun, i, s.name, s.lhr?.gatherMode ?? 'navigation'), run_at: at };
        if (s.lhr?.finalDisplayedUrl) row.url = s.lhr.finalDisplayedUrl;
        try { row.path = new URL(row.url).pathname || '/'; } catch {}
        keep(row, s.lhr);
        if (s.lhr?.environment?.benchmarkIndex) benchmarks.push(s.lhr.environment.benchmarkIndex);
      });
      if (error) rows.push({ ...toRow(job, null, 0, error, ''), ...taskFields(job, flowRun, steps.length, 'Stopped', 'error'), run_at: at });
    } catch (e) {
      rows.push({ ...toRow(job, null, 0, e.message, ''), ...taskFields(job, randomUUID(), 0, 'Flow', 'error') });
    }
    return { rows, debugs, benchmarks };
  }

  const variants = job.variants?.length ? job.variants : [{ name: job.task_kind === 'check' ? 'staging' : 'test' }];
  const runs = Math.max(1, Math.min(MAX_RUNS, Number(job.runs) || 3));
  const lhrs = variants.map(() => []);
  const errors = variants.map(() => '');
  for (let i = 0; i < runs; i++) {
    for (const [v, variant] of variants.entries()) {
      try {
        lhrs[v].push(await runOnce(job.url, job.device, multiplier, variant, job.auth, throttlingOf(job)));
      } catch (e) {
        errors[v] = e.message;
        log('task run failed', job.task_id, variant.name, e.message);
      }
    }
  }
  variants.forEach((variant, v) => {
    const lhr = lhrs[v].length ? medianRun(lhrs[v]) : null;
    const row = { ...toRow(job, lhr, lhrs[v].length, lhr ? '' : errors[v] || 'All runs failed', ''), ...taskFields(job, variant.name) };
    keep(row, lhr);
    benchmarks.push(...lhrs[v].map((l) => l?.environment?.benchmarkIndex).filter((b) => b > 0));
  });
  return { rows, debugs, benchmarks };
}

function safeDebug(job, lhr, runId, runAt) {
  try {
    return toDebugRow(job, lhr, runId, runAt);
  } catch (e) {
    log('no timeline for task step', e.message);
    return null;
  }
}

/** The host speed from recent runs (it varies run to run on shared CPUs), and the slowdown that follows. */
async function calibration(redis) {
  const recent = (await redis.lRange(BENCHMARKS, 0, 29).catch(() => [])).map(Number);
  const index = median(recent);
  return { index, multiplier: cpuMultiplier(index), fixed: !!FIXED_MULTIPLIER };
}

async function recordBenchmarks(redis, values, multiplier) {
  if (!values.length) return;
  await redis.lPush(BENCHMARKS, values.map((v) => String(Math.round(v))));
  await redis.lTrim(BENCHMARKS, 0, 29);
  const c = await calibration(redis);
  // Shown on the status page, so people can see why mobile TBT reads as it does.
  await redis.set(CALIBRATION, JSON.stringify({ ...c, target: TARGET_BENCHMARK, lastMultiplier: multiplier, at: Math.floor(Date.now() / 1000) }));
}

async function handlePdf(redis, job) {
  const t0 = Date.now();
  const key = `perf:pdf:${job.id}`;
  try {
    const pdf = await renderPdf(job.path);
    await redis.set(`${key}:data`, pdf.toString('base64'), { EX: PDF_TTL });
    log('report pdf', job.id, `${Math.round(pdf.length / 1024)} KB in ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (e) {
    log('report pdf failed', job.id, e.message);
    await redis.set(`${key}:error`, String(e.message).slice(0, 300), { EX: PDF_TTL }).catch(() => {});
  }
}

/** A page picture for the heatmaps. It shares the accessibility queue, so it waits for lab tests and PDFs like any scan. */
async function handlePicture(job) {
  const t0 = Date.now();
  const row = await handleHeatShot(job, undefined, { log });
  try {
    await insertMany([row], 'heat_shots');
    log('heatmap picture', job.device, job.url, row.error || `${Math.round((row.image.length * 0.75) / 1024)} KB in ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (e) {
    log('heatmap picture not saved', job.url, e.message);
  }
}

async function handleA11yJob(job) {
  if (job.kind === 'heat_shot') return handlePicture(job);
  const t0 = Date.now();
  const { scan, instances, shots, readouts } = await handleA11y(job, undefined, { log });
  try {
    // Elements first, so a scan row never claims results that aren't there.
    await insertMany(instances, 'a11y_instances');
    if (shots.length) await insertMany(shots, 'a11y_shots').catch((e) => log('a11y pictures not saved', job.url, e.message));
    if (readouts.length) await insertMany(readouts, 'a11y_readouts').catch((e) => log('a11y screen reader view not saved', job.url, e.message));
    await insert(scan, 'a11y_scans');
    log('a11y', job.device, job.url, scan.error || `${scan.violations} failing, ${scan.incomplete} to review in ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (e) {
    log('a11y not saved', job.url, e.message);
  }
}

async function main() {
  const redis = createClient({ url: env('REDIS_URL', 'redis://redis:6379') });
  redis.on('error', (e) => log('redis error', e.message));
  await redis.connect();
  log(`lab worker ready; waiting on ${QUEUE} and ${A11Y_QUEUE} (default throttling: ${THROTTLING}, ${A11Y_CONCURRENCY} accessibility scans at once)`);

  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; log('stopping after the jobs in hand'); });

  // The status page reads this to tell a worker that's waiting from one that's gone.
  const beat = () => redis.set('perf:heartbeat:lab-worker', String(Math.floor(Date.now() / 1000))).catch(() => {});
  await runLoop({
    redis, queues: { pdf: PDF_QUEUE, lab: QUEUE, a11y: A11Y_QUEUE }, concurrency: A11Y_CONCURRENCY, stopping: () => stopping, beat, log,
    handle: (queue, job) => (queue === PDF_QUEUE ? handlePdf(redis, job) : queue === A11Y_QUEUE ? handleA11yJob(job) : handleLab(redis, job)),
  });
  await redis.quit();
}

/** Set by PerfWatch on a task that finished without all its tests (CI gave up, or it timed out). */
export const STOPPED = 'perf:lab:stopped:';

/** Whether a queued job's task has already finished without it: staging may now serve other code. */
export async function taskStopped(redis, job) {
  return Boolean(job.task_id) && (await redis.exists(`${STOPPED}${job.task_id}`)) > 0;
}

/** One lab test (a page or a task), on its own. */
export async function handleLab(redis, job) {
  if (await taskStopped(redis, job)) {
    log('skipped, task stopped', job.task_id, job.url ?? '');
    return 'skipped';
  }
  const t0 = Date.now();
  log('testing', job.task_kind ?? 'page', job.device, job.url ?? job.task_id);
  const { multiplier } = job.device === 'desktop' ? { multiplier: 1 } : await calibration(redis);
  if (job.task_id) {
    const { rows, debugs, benchmarks } = await handleTask(job, multiplier);
    await recordBenchmarks(redis, benchmarks, multiplier).catch((e) => log('calibration not saved', e.message));
    for (const d of debugs) {
      try { await insert(d, 'lab_debug'); } catch (e) { log('timeline not saved', e.message); for (const r of rows) if (r.run_id === d.run_id) r.run_id = ''; }
    }
    for (const r of rows) {
      try { await insert(r, 'lab_task_runs'); } catch (e) { log(e.message); }
    }
    log('task done', job.task_kind, job.task_id, job.url ?? '', `${rows.length} results in ${Math.round((Date.now() - t0) / 1000)}s`);
    return;
  }
  const { row, debug, benchmarks } = await handle(job, multiplier);
  await recordBenchmarks(redis, benchmarks, multiplier).catch((e) => log('calibration not saved', e.message));
  try {
    // The timeline first, so a run never links to one that isn't there.
    if (debug) {
      try { await insert(debug, 'lab_debug'); } catch (e) { log('timeline not saved', e.message); row.run_id = ''; }
    }
    await insert(row);
    log('done', job.url, `cpu=${multiplier}x score=${row.score} lcp=${Math.round(row.lcp ?? 0)}ms in ${Math.round((Date.now() - t0) / 1000)}s`, row.error);
  } catch (e) {
    log(e.message);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
