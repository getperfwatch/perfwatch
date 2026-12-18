// The public calibration page: what the scanner found on the same public pages
// each week, so anyone can see how it behaves on real sites before trusting it.
// The weekly GitHub Actions run (.github/workflows/a11y-calibrate.yml) keeps one
// file per run, runs/YYYY-MM-DD.jsonl (calibrate.js --json), on the
// a11y-calibration branch, and this writes that branch's README.md.
//   node calibrate-report.js runs/   → Markdown on stdout; exit 1 when a rule moved
//                                      with no change of ours (see calibrate-compare.js)
// TESTS_PASSED (known-answer tests that passed this run) and GITHUB_REPOSITORY
// (for commit links) come from the workflow; both are optional.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareRuns, parseRuns, report } from './calibrate-compare.js';
import { scoreBenchmark } from './benchmark.js';

/** Weeks shown in the history table. */
export const HISTORY = 12;

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
/** AAA is listed apart: most laws and policies ask for A and AA. A rule with no level counts with A and AA. */
const aaa = (r, id) => r.levels?.[id] === 'AAA';
const fails = (r, top = false) => sum(Object.entries(r.counts ?? {}).filter(([id]) => aaa(r, id) === top), ([, c]) => c.fail);
const reviews = (r) => sum(Object.values(r.counts ?? {}), (c) => c.review);
const failing = (r) => Object.entries(r.counts ?? {}).filter(([, c]) => c.fail > 0);
const failingAA = (r) => failing(r).filter(([id]) => !aaa(r, id));
const host = (url) => { try { const u = new URL(url); return u.host.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname); } catch { return url; } };
const seconds = (ms) => `${(ms / 1000).toFixed(0)} s`;

/** "gov.uk, bbc.co.uk (desktop)": each site once, with the size only when it failed at one size. */
function where(scans) {
  const sizes = new Map();
  for (const { url, device } of scans) sizes.set(host(url), [...(sizes.get(host(url)) ?? []), device]);
  return [...sizes].map(([h, d]) => (new Set(d).size > 1 ? h : `${h} (${d[0]})`)).join(', ');
}

function commit(rev, repo) {
  if (!rev) return 'unknown';
  const short = rev.slice(0, 7);
  return repo ? `[\`${short}\`](https://github.com/${repo}/commit/${rev})` : `\`${short}\``;
}

/**
 * The page, from every run so far: [{ date: '2026-12-08', rows }], oldest first.
 * Returns { markdown, flagged }.
 */
export function calibrationPage(runs, { testsPassed = '', repo = '', bench = [] } = {}) {
  const latest = runs.at(-1);
  if (!latest) return { markdown: '# Accessibility scanner calibration\n\nNo runs yet.\n', flagged: false };
  const rows = latest.rows;
  const loaded = rows.filter((r) => !r.error);
  const sites = new Set(rows.map((r) => r.url)).size;
  const revs = [...new Set(rows.map((r) => r.revision).filter(Boolean))];
  const axes = [...new Set(rows.map((r) => r.axe).filter(Boolean))];
  const out = [];

  out.push('# Accessibility scanner calibration', '',
    `Every week GitHub Actions scans the same ${sites} public pages, at desktop and mobile sizes, with PerfWatch's accessibility scanner (${repo ? `the code in [\`lab-worker/\`](https://github.com/${repo}/tree/main/lab-worker)` : 'the code in `lab-worker/`'}, as it is on \`main\`) and publishes what it found here. It's how we check the scanner on real sites, not just on test pages, and you can check it too.`, '',
    'The pages are from sites that take care over accessibility (they have few real problems, so anything flagged there is the first place to look for a mistake of ours) and busy shops (pop-ups, carousels, menus and drawers, where checks most often go wrong).', '',
    'Failures are counted at WCAG levels A and AA, which most laws and accessibility policies ask for, and AAA apart: W3C doesn\'t recommend requiring AAA for whole sites, and few sites meet all of it.', '',
    "**This isn't a judgement of these sites.** It's one automated scan of one page each, and automated checks find only some accessibility problems. Something counted as failing here may be a real problem, or a mistake of ours: each new rule is tried on these pages before it ships, and a failure we found to be wrong is fixed before release.", '');

  out.push(`## Latest run: ${latest.date}`, '',
    `- Scanner code: ${revs.map((r) => commit(r, repo)).join(', ') || 'unknown'}; axe-core ${axes.join(', ') || 'unknown'}`,
    `- Pages that loaded: ${loaded.length} of ${rows.length} page scans`);
  if (testsPassed) out.push(`- Known-answer tests: all ${testsPassed} passed. These scan test pages with problems put there on purpose, next to correct markup that looks like them, and check each problem is found and the correct markup isn't flagged.`);
  out.push('');

  out.push('| Page | Size | Rules failing (A, AA) | Elements failing (A, AA) | Elements failing AAA | To check by hand | Scan time | Checks that didn’t finish |', '|---|---|---:|---:|---:|---:|---:|---|');
  for (const r of rows) {
    if (r.error) { out.push(`| ${cell(host(r.url))} | ${r.device} | – | – | – | – | ${seconds(r.ms)} | Didn’t load: ${cell(r.error.slice(0, 120))} |`); continue; }
    out.push(`| ${cell(host(r.url))} | ${r.device} | ${failingAA(r).length} | ${fails(r)} | ${fails(r, true)} | ${reviews(r)} | ${seconds(r.ms)} | ${cell((r.unfinished ?? []).join(', ')) || 'none'} |`);
  }
  out.push('', '"To check by hand" counts elements a check couldn\'t decide on its own; the app lists them for a person to look at and never counts them as failures.', '');

  const rules = new Map();
  for (const r of loaded) {
    for (const [id, c] of failing(r)) {
      const x = rules.get(id) ?? { id, title: '', level: '', pages: [], elements: 0 };
      x.title ||= r.titles?.[id] ?? '';
      x.level ||= r.levels?.[id] ?? '';
      x.pages.push(r);
      x.elements += c.fail;
      rules.set(id, x);
    }
  }
  out.push('## Rules that failed', '');
  if (!rules.size) out.push('No rule failed on any page.', '');
  else {
    out.push('Rules starting `pw-` are PerfWatch\'s own; the rest are axe-core\'s.', '', '| Rule | Level | What it checks | Page scans | Elements | Where |', '|---|---|---|---:|---:|---|');
    const top = (x) => (x.level === 'AAA' ? 1 : 0);
    for (const x of [...rules.values()].sort((a, b) => top(a) - top(b) || b.pages.length - a.pages.length || b.elements - a.elements || a.id.localeCompare(b.id))) {
      out.push(`| \`${x.id}\` | ${x.level || '–'} | ${cell(x.title)} | ${x.pages.length} | ${x.elements} | ${cell(where(x.pages))} |`);
    }
    out.push('');
  }

  let flagged = false;
  const previous = runs.at(-2);
  if (previous) {
    const result = compareRuns(previous.rows, rows);
    flagged = result.same && result.moved.length > 0;
    out.push(report(result, { pages: rows.length, heading: `## Since the last run (${previous.date})` }), '');
  }

  if (bench.length) out.push(...benchmarkSection(bench, repo));

  out.push('## History', '', '| Run | Scanner code | axe-core | Pages loaded | Elements failing (A, AA) | Elements failing AAA | To check by hand | Average scan time |', '|---|---|---|---:|---:|---:|---:|---:|');
  for (const run of runs.slice(-HISTORY).reverse()) {
    const ok = run.rows.filter((r) => !r.error);
    const rv = [...new Set(run.rows.map((r) => r.revision).filter(Boolean))];
    const ax = [...new Set(run.rows.map((r) => r.axe).filter(Boolean))];
    out.push(`| [${run.date}](runs/${run.date}.jsonl) | ${rv.map((r) => commit(r, repo)).join(', ') || '–'} | ${ax.join(', ') || '–'} | ${ok.length} of ${run.rows.length} | ${sum(ok, (r) => fails(r))} | ${sum(ok, (r) => fails(r, true))} | ${sum(ok, reviews)} | ${ok.length ? seconds(sum(ok, (r) => r.ms) / ok.length) : '–'} |`);
  }
  out.push('', '## The data', '',
    'Each run is one file in [`runs/`](runs), one JSON line per page and size: the rule ids with how many elements failed and how many need checking by hand, the scanner code and axe-core version, how long the scan took and any checks that didn\'t finish.', '',
    'To scan the same pages yourself, from a clone of PerfWatch: `make a11y-calibrate` (`node calibrate.js` in the lab-worker image).', '');
  return { markdown: out.join('\n'), flagged };
}

const TOOLS = { sortsite: 'SortSite', tenon: 'Tenon', axe: 'axe', fae: 'FAE', wave: 'WAVE' };

/** GOV.UK's audit: the score this run, the last run's, the 2018 tools', and what was missed. bench: [{ date, rows }], oldest first. */
function benchmarkSection(bench, repo) {
  const now = bench.at(-1);
  const s = scoreBenchmark(now.rows);
  const before = bench.length > 1 ? scoreBenchmark(bench.at(-2).rows) : null;
  const share = (n) => `${n} (${Math.round((100 * n) / s.total)}%)`;
  const out = ['## GOV.UK\'s accessibility tool audit', '',
    `GDS's [accessibility tool audit](https://alphagov.github.io/accessibility-tool-audit/) has ${s.total} test pages, each with one accessibility barrier put there on purpose, and published how 13 tools did on them in 2018. Each week we scan every test page at desktop size. A test counts as found when a rule about that barrier fails, and flagged when a rule about it asks a person to check; a rule failing on the page for another reason doesn't count. Which rules count for each test is in ${repo ? `[\`lab-worker/benchmark.json\`](https://github.com/${repo}/blob/main/lab-worker/benchmark.json)` : '`lab-worker/benchmark.json`'}.`, '',
    '| Tool | Found | Found or flagged |', '|---|---:|---:|',
    `| **PerfWatch, ${now.date}** | **${share(s.found.length)}** | **${share(s.found.length + s.flagged.length)}** |`];
  if (before) out.push(`| PerfWatch, ${bench.at(-2).date} | ${share(before.found.length)} | ${share(before.found.length + before.flagged.length)} |`);
  for (const [id, name] of Object.entries(TOOLS)) {
    const t = s.tools2018?.[id];
    if (t) out.push(`| ${name} (2018) | ${Math.round((100 * t.found) / s.total)}% | ${Math.round((100 * t.flagged) / s.total)}% |`);
  }
  const first = s.found.filter((t) => !t.found2018?.length);
  out.push('', 'The 2018 figures come from GDS\'s `tests.json`, scored the same way.');
  if (first.length) out.push('', `Found here and by no tool in 2018: ${first.map((t) => cell(t.name)).join('; ')}.`);
  if (s.failed.length) out.push('', `Pages that didn't load: ${s.failed.length}.`);
  const missed = new Map();
  for (const t of s.missed) missed.set(t.category, [...(missed.get(t.category) ?? []), t.name]);
  out.push('', `<details><summary>Not found or flagged: ${s.missed.length}</summary>`, '');
  for (const [cat, names] of missed) out.push(`- **${cell(cat)}:** ${names.map(cell).join('; ')}`);
  out.push('', '</details>', '');
  return out;
}

/** Every runs/YYYY-MM-DD.bench.jsonl in a folder (benchmark.js --json), oldest first. */
export function readBench(dir) {
  return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.bench\.jsonl$/.test(f)).sort()
    .map((f) => ({ date: f.slice(0, 10), rows: parseRuns(readFileSync(join(dir, f), 'utf8')) }))
    .filter((r) => r.rows.length);
}

/** Every runs/YYYY-MM-DD.jsonl in a folder, oldest first. */
export function readRuns(dir) {
  return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort()
    .map((f) => ({ date: f.slice(0, 10), rows: parseRuns(readFileSync(join(dir, f), 'utf8')) }))
    .filter((r) => r.rows.length);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { markdown, flagged } = calibrationPage(readRuns(process.argv[2] ?? 'runs'), {
    testsPassed: process.env.TESTS_PASSED ?? '', repo: process.env.GITHUB_REPOSITORY ?? '', bench: readBench(process.argv[2] ?? 'runs'),
  });
  console.log(markdown);
  process.exit(flagged ? 1 : 0);
}
