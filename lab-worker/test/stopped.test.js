// Queued tests of a task PerfWatch has already finished (CI gave up, or it timed
// out) skip themselves, so they can't test whatever staging serves later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STOPPED, handleLab, taskStopped } from '../worker.js';

/** Redis with only `exists`: anything else the worker calls would throw. */
const redis = (keys) => ({ async exists(k) { return keys.includes(k) ? 1 : 0; } });

test('the key matches the one PerfWatch sets', () => {
  assert.equal(STOPPED, 'perf:lab:stopped:');
});

test('a job is stopped only when its own task is', async () => {
  const r = redis([`${STOPPED}task-1`]);
  assert.equal(await taskStopped(r, { task_id: 'task-1' }), true);
  assert.equal(await taskStopped(r, { task_id: 'task-2' }), false);
  assert.equal(await taskStopped(r, { url: 'https://www.shop.example/' }), false);
});

test("a stopped task's job is skipped before any test or calibration", async () => {
  const job = { task_id: 'task-1', task_kind: 'check', url: 'https://staging.shop.example/', device: 'mobile' };
  assert.equal(await handleLab(redis([`${STOPPED}task-1`]), job), 'skipped');
});
