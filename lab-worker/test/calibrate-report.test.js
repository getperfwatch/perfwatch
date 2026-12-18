import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calibrationPage, readBench, readRuns } from '../calibrate-report.js';
import { BENCHMARK, benchmarkUrls, scoreBenchmark } from '../benchmark.js';

const row = (url, device, counts, extra = {}) => ({ url, device, revision: 'abc1234def', axe: '4.11.0', ms: 12000, error: '', counts, titles: {}, unfinished: [], ...extra });

test('the page lists each scan, the rules that failed and the history, newest first', () => {
  const runs = [
    { date: '2026-12-01', rows: [row('https://www.gov.uk/', 'desktop', { 'pw-x': { fail: 10, review: 0 } })] },
    { date: '2026-12-08', rows: [
      row('https://www.gov.uk/', 'desktop', { 'pw-x': { fail: 2, review: 5 }, 'image-alt': { fail: 0, review: 1 }, 'pw-big': { fail: 7, review: 0 } }, { titles: { 'pw-x': 'Text | spacing' }, levels: { 'pw-x': 'AA', 'pw-big': 'AAA' }, unfinished: ['flashes'] }),
      row('https://shop.example/', 'mobile', {}, { error: 'The page answered 403' }),
    ] },
  ];
  const { markdown, flagged } = calibrationPage(runs, { testsPassed: '82', repo: 'o/r' });
  assert.equal(flagged, true, 'pw-x went from 10 to 2 with the same code');
  assert.match(markdown, /Latest run: 2026-12-08/);
  assert.match(markdown, /\| gov\.uk \| desktop \| 1 \| 2 \| 7 \| 6 \| 12 s \| flashes \|/);
  assert.match(markdown, /shop\.example \| mobile .*Didn’t load: The page answered 403/);
  assert.match(markdown, /\| `pw-x` \| AA \| Text \\\| spacing \| 1 \| 2 \| gov\.uk \(desktop\) \|/);
  assert.doesNotMatch(markdown, /`image-alt` \|/, 'only needing review: not a failing rule');
  assert.ok(markdown.indexOf('`pw-x`') < markdown.indexOf('`pw-big`'), 'AAA rules after A and AA');
  assert.match(markdown, /all 82 passed/);
  assert.match(markdown, /\[`abc1234`\]\(https:\/\/github\.com\/o\/r\/commit\/abc1234def\)/);
  assert.ok(markdown.indexOf('[2026-12-08]') < markdown.indexOf('[2026-12-01]'));
});

test('the first run has nothing to compare with and flags nothing', () => {
  const { markdown, flagged } = calibrationPage([{ date: '2026-12-08', rows: [row('https://a.example/', 'desktop', {})] }]);
  assert.equal(flagged, false);
  assert.doesNotMatch(markdown, /Since the last run/);
  assert.match(markdown, /No rule failed/);
});

test('runs are read oldest first, skipping other files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cal-'));
  try {
    writeFileSync(join(dir, '2026-12-08.jsonl'), JSON.stringify(row('https://a.example/', 'desktop', {})) + '\n');
    writeFileSync(join(dir, '2026-12-01.jsonl'), JSON.stringify(row('https://a.example/', 'desktop', {})) + '\n');
    writeFileSync(join(dir, 'notes.txt'), 'x');
    assert.deepEqual(readRuns(dir).map((r) => r.date), ['2026-12-01', '2026-12-08']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GOV.UK\'s audit: a test counts only when a rule about its barrier fails or asks for a check', () => {
  const t = (name) => BENCHMARK.tests.find((x) => x.name === name);
  const alt = t('Image with no alt attribute');
  const label = t('Form element has no label');
  const h1 = t('Missing H1');
  assert.ok(alt && label && h1 && BENCHMARK.tests.length === 142);
  assert.ok(benchmarkUrls().length < 142, 'page-level tests share example pages');
  const rows = [
    row(alt.url, 'desktop', { 'image-alt': { fail: 1, review: 0 } }),
    // A contrast failure on a test about labels isn't finding it.
    row(label.url, 'desktop', { 'color-contrast': { fail: 3, review: 0 } }),
    row(h1.url, 'desktop', { 'page-has-heading-one': { fail: 0, review: 1 } }),
  ];
  const s = scoreBenchmark(rows);
  assert.ok(s.found.includes(alt));
  assert.ok(s.missed.includes(label));
  assert.ok(s.flagged.includes(h1));
  assert.equal(s.found.length + s.flagged.length + s.missed.length + s.failed.length, 142);
  const { markdown } = calibrationPage([{ date: '2026-12-08', rows: [row('https://a.example/', 'desktop', {})] }],
    { repo: 'o/r', bench: [{ date: '2026-12-01', rows: [] }, { date: '2026-12-08', rows }] });
  assert.match(markdown, /GOV\.UK's accessibility tool audit/);
  assert.match(markdown, /\*\*PerfWatch, 2026-12-08\*\* \| \*\*1 \(1%\)\*\* \| \*\*2 \(1%\)\*\*/);
  assert.match(markdown, /\| axe \(2018\) \| 29% \| 30% \|/);
  assert.match(markdown, /Not found or flagged: 3/, "the label test, and the two others on the h1 test's example page");
  assert.match(markdown, /Pages that didn't load: 137/);
});

test('benchmark runs are read apart from calibration runs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cal-'));
  try {
    writeFileSync(join(dir, '2026-12-08.jsonl'), JSON.stringify(row('https://a.example/', 'desktop', {})) + '\n');
    writeFileSync(join(dir, '2026-12-08.bench.jsonl'), JSON.stringify(row('https://b.example/', 'desktop', {})) + '\n');
    assert.deepEqual(readRuns(dir).map((r) => r.rows[0].url), ['https://a.example/']);
    assert.deepEqual(readBench(dir).map((r) => r.rows[0].url), ['https://b.example/']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
