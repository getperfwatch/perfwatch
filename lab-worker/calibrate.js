// Scan public sites with every check and print what each one flags, to find
// false positives before a change ships: run it before and after a change and
// compare (make a11y-calibrate > before.txt). Nothing is saved.
//   node calibrate.js [url...]          (no URLs: the default list below)
//   node calibrate.js --json [url...]   one JSON line per page and viewport, for calibrate-compare.js
//     (the weekly GitHub Actions run; CALIBRATE_REVISION names the worker code it ran)
import { scanPage } from './a11y.js';
import { createGuard } from './ipguard.js';
import { pathToFileURL } from 'node:url';
import { level } from './calibrate-compare.js';

// Sites with careful accessibility work (few real problems, so what's flagged is
// worth a look) and busy shops (pop-ups, carousels, drawers).
const SITES = [
  'https://www.gov.uk/', 'https://www.bbc.co.uk/', 'https://en.wikipedia.org/wiki/Web_accessibility', 'https://developer.mozilla.org/en-US/',
  'https://design-system.service.gov.uk/', 'https://www.screwfix.com/', 'https://www.allbirds.co.uk/', 'https://www.johnlewis.com/',
  'https://www.ikea.com/gb/en/', 'https://www.nhs.uk/', 'https://github.com/',
];
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const json = process.argv.includes('--json');
  const urls = process.argv.slice(2).filter((a) => a !== '--json');
  for (const url of urls.length ? urls : SITES) {
    for (const device of ['desktop', 'mobile']) {
      const started = Date.now();
      if (json) {
        console.log(JSON.stringify(await calibrateOne(url, device, started)));
        continue;
      }
      try {
        const { results } = await scanPage(url, device, { guard: createGuard() });
        const rules = results.violations.map((r) => ({ id: r.id, impact: r.impact, nodes: r.nodes.map((n) => ({ target: [].concat(...n.target).join(' >>> '), state: n.state ?? '', message: n.failureSummary ?? '' })) }));
        console.log(`\n${device} ${url}: ${rules.length} failing rules, ${Date.now() - started} ms`);
        for (const r of rules) {
          console.log(`  ${r.id} (${r.nodes.length})`);
          for (const n of r.nodes.slice(0, 3)) console.log(`      ${n.target}${n.state ? ` [${n.state}]` : ''}${n.message ? ` – ${n.message.split('\n').at(-1).trim().slice(0, 160)}` : ''}`);
        }
      } catch (e) {
        console.log(`\n${device} ${url}: scan failed: ${e.message}`);
      }
    }
  }
}

/** One page at one viewport as counts: per rule, how many elements failed and how many need review. */
export async function calibrateOne(url, device, started) {
  const row = { url, device, revision: process.env.CALIBRATE_REVISION ?? '', axe: '', ms: 0, error: '', counts: {}, titles: {}, levels: {}, unfinished: [] };
  try {
    const { results } = await scanPage(url, device, { guard: createGuard() });
    row.axe = results.testEngine?.version ?? '';
    for (const [kind, list] of [['fail', results.violations], ['review', results.incomplete]]) {
      for (const r of list ?? []) {
        (row.counts[r.id] ??= { fail: 0, review: 0 })[kind] += r.nodes?.length ?? 0;
        if (r.help) row.titles[r.id] = r.help;
        row.levels[r.id] = level(r.tags);
      }
    }
    row.unfinished = Object.keys(results.signals?.unfinished ?? {});
  } catch (e) {
    row.error = String(e.message ?? e).slice(0, 300);
  }
  row.ms = Date.now() - started;
  return row;
}
