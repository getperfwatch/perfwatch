// Compare this week's calibration (calibrate.js --json) with last week's, for
// the weekly GitHub Actions run. A rule whose count on a page moved a lot while
// neither the worker code nor axe changed means a site changed in a way that
// makes the rule noisy (or quiet): worth a look before users see it.
// calibrate-report.js puts the result on the public calibration page.

/** Moved by more than this share of the larger count… */
export const RATIO = 0.5;
/** …and by at least this many elements (1 to 2 is noise). */
export const MIN_CHANGE = 3;

export function parseRuns(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{'))
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** A rule's WCAG level from its tags (wcag2aa, wcag22aaa…): 'A', 'AA', 'AAA', or '' when it has none. */
export function level(tags = []) {
  const found = tags.map((t) => /^wcag2\d?(a{1,3})$/.exec(t)?.[1].length ?? 0);
  return ['', 'A', 'AA', 'AAA'][Math.max(0, ...found)];
}

const key = (r) => `${r.device} ${r.url}`;

/**
 * Rule counts that moved, page by page. `same` says whether the worker code and
 * axe were the same both weeks; only then is a move flagged (a change of ours
 * is checked when it's made, by running calibrate.js before and after).
 */
export function compareRuns(last, now, { ratio = RATIO, min = MIN_CHANGE } = {}) {
  const before = new Map(last.map((r) => [key(r), r]));
  const moved = [];
  const broke = [];
  const mended = [];
  for (const r of now) {
    const b = before.get(key(r));
    if (!b) continue;
    if (r.error && !b.error) { broke.push({ page: key(r), error: r.error }); continue; }
    if (b.error && !r.error) { mended.push({ page: key(r), error: b.error }); continue; }
    if (r.error || b.error) continue;
    for (const id of new Set([...Object.keys(b.counts ?? {}), ...Object.keys(r.counts ?? {})])) {
      for (const kind of ['fail', 'review']) {
        const x = b.counts?.[id]?.[kind] ?? 0;
        const y = r.counts?.[id]?.[kind] ?? 0;
        const d = Math.abs(y - x);
        if (d >= min && d > ratio * Math.max(x, y)) moved.push({ page: key(r), rule: id, kind, before: x, after: y });
      }
    }
  }
  const one = (rows, f) => [...new Set(rows.map(f).filter(Boolean))];
  const revisions = [one(last, (r) => r.revision), one(now, (r) => r.revision)];
  const axes = [one(last, (r) => r.axe), one(now, (r) => r.axe)];
  const same = revisions[0].join() === revisions[1].join() && axes[0].join() === axes[1].join();
  return { moved, broke, mended, same, revisions, axes };
}

export function report({ moved, broke, mended, same, revisions, axes }, { pages = 0, heading = '## Accessibility calibration' } = {}) {
  const out = [heading, ''];
  if (!same) {
    out.push(`The worker code or axe changed since last week (worker ${revisions[0].join(', ') || '?'} → ${revisions[1].join(', ') || '?'}, axe ${axes[0].join(', ') || '?'} → ${axes[1].join(', ') || '?'}), so nothing is flagged: changes of ours are checked when they're made. ${moved.length ? 'Counts that moved:' : 'No count moved by more than half.'}`, '');
  } else if (moved.length) {
    out.push(`Neither the worker code nor axe changed, but these rules moved by more than ${Math.round(RATIO * 100)}% on a page: a site changed in a way that makes the rule noisier or quieter. Look at the page and the rule before users do.`, '');
  } else {
    out.push(`${pages} page scans compared with last week: no rule moved by more than ${Math.round(RATIO * 100)}%.`, '');
  }
  if (moved.length) {
    out.push('| Page | Rule | Kind | Last week | This week |', '|---|---|---|---:|---:|');
    for (const m of moved) out.push(`| ${m.page} | \`${m.rule}\` | ${m.kind === 'fail' ? 'failing' : 'to check'} | ${m.before} | ${m.after} |`);
    out.push('');
  }
  if (broke.length) out.push('Pages that loaded last week and didn’t this week:', '', ...broke.map((b) => `- ${b.page}: ${b.error}`), '');
  if (mended.length) out.push('Pages that load again:', '', ...mended.map((b) => `- ${b.page} (last week: ${b.error})`), '');
  out.push('Wikipedia shows its fundraising banner on some loads and not others, so its counts vary on their own.');
  return out.join('\n');
}
