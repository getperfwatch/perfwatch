// GOV.UK's accessibility tool audit as a benchmark: how many of its deliberate
// barriers the scanner finds. GDS's audit (alphagov.github.io/accessibility-tool-audit,
// MIT licensed) has 142 test pages, each with one barrier, and published 13 tools'
// results on them in 2018. benchmark.json lists each test, the page to scan (a few
// page-level tests only link to an example page, which is where GDS ran the tools),
// and the rules that count as finding it: a test is found when one of them fails,
// flagged when one asks a person to check, and missed otherwise. A rule that fails
// on the page for another reason (a contrast failure on a test about labels) doesn't
// count. The weekly calibration run publishes the score; the misses are the to-do list.
//   node benchmark.js --json   one JSON line per page, desktop size, three at a time
//   node benchmark.js          the score, as text
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const BENCHMARK = JSON.parse(readFileSync(new URL('./benchmark.json', import.meta.url), 'utf8'));

/** Rows (calibrate.js --json format) → { found, flagged, missed, failed } lists of tests, and the 2018 figures to compare. */
export function scoreBenchmark(rows, bench = BENCHMARK) {
  const byUrl = new Map(rows.map((r) => [r.url, r]));
  const out = { total: bench.tests.length, found: [], flagged: [], missed: [], failed: [], tools2018: bench.tools2018 };
  for (const t of bench.tests) {
    const r = byUrl.get(t.url);
    if (!r || r.error) { out.failed.push(t); continue; }
    const hits = t.rules.map((id) => r.counts?.[id]).filter(Boolean);
    if (hits.some((c) => c.fail > 0)) out.found.push(t);
    else if (hits.some((c) => c.review > 0)) out.flagged.push(t);
    else out.missed.push(t);
  }
  return out;
}

/** The pages to scan: each once, though a few example pages serve more than one test. */
export const benchmarkUrls = (bench = BENCHMARK) => [...new Set(bench.tests.map((t) => t.url))];

const pct = (n, of) => `${Math.round((100 * n) / Math.max(1, of))}%`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // Loaded here, so the scoring above runs without a browser (calibrate-report.js, the tests).
  const { calibrateOne } = await import('./calibrate.js');
  const urls = benchmarkUrls();
  const rows = [];
  let i = 0;
  const lane = async () => {
    while (i < urls.length) {
      const row = await calibrateOne(urls[i++], 'desktop', Date.now());
      rows.push(row);
      if (process.argv.includes('--json')) console.log(JSON.stringify(row));
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  if (!process.argv.includes('--json')) {
    const s = scoreBenchmark(rows);
    console.log(`Found ${s.found.length} of ${s.total} (${pct(s.found.length, s.total)}); found or flagged ${s.found.length + s.flagged.length} (${pct(s.found.length + s.flagged.length, s.total)}); ${s.failed.length} pages didn't load.`);
    for (const t of s.missed) console.log(`  missed: ${t.category}: ${t.name}`);
  }
  process.exit(0);
}
