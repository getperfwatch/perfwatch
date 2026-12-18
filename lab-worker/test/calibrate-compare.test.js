import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRuns, level, parseRuns, report } from '../calibrate-compare.js';

const row = (url, counts, extra = {}) => ({ url, device: 'desktop', revision: 'abc', axe: '4.11.0', error: '', counts, ...extra });

test('a rule that moves by more than half, by 3 or more, is flagged when nothing of ours changed', () => {
  const last = [row('https://a.example/', { 'color-contrast': { fail: 10, review: 2 }, 'image-alt': { fail: 1, review: 0 } })];
  const now = [row('https://a.example/', { 'color-contrast': { fail: 3, review: 2 }, 'image-alt': { fail: 3, review: 0 }, 'pw-new': { fail: 0, review: 6 } })];
  const r = compareRuns(last, now);
  assert.equal(r.same, true);
  assert.deepEqual(r.moved.map((m) => `${m.rule}:${m.kind}:${m.before}->${m.after}`), ['color-contrast:fail:10->3', 'pw-new:review:0->6'], 'image-alt 1 to 3 moved by 2: noise');
  assert.match(report(r), /pw-new/);
});

test('a change of worker code or axe flags nothing; pages that stop loading are listed', () => {
  const last = [row('https://a.example/', { x: { fail: 10, review: 0 } }), row('https://b.example/', {})];
  const now = [row('https://a.example/', { x: { fail: 0, review: 0 } }, { revision: 'def' }), row('https://b.example/', {}, { revision: 'def', error: 'The page answered 403' })];
  const r = compareRuns(last, now);
  assert.equal(r.same, false);
  assert.equal(r.moved.length, 1);
  assert.deepEqual(r.broke, [{ page: 'desktop https://b.example/', error: 'The page answered 403' }]);
  assert.match(report(r), /changed since last week/);
});

test('JSON lines are read past log noise', () => {
  assert.equal(parseRuns('a11y something\n{"url":"x","device":"desktop"}\n{bad\n').length, 1);
});

test('a rule’s level is the highest WCAG level in its tags', () => {
  assert.equal(level(['wcag2aa', 'wcag143']), 'AA');
  assert.equal(level(['wcag22aaa', 'wcag2aa']), 'AAA');
  assert.equal(level(['wcag2a']), 'A');
  assert.equal(level(['best-practice']), '');
});
