'use strict';

const assert = require('node:assert/strict');

async function main() {
const {
  planNextBatch,
  waitUntilResumeAt,
  getActivePublisherRuns
} = require('./dispatch_filo_playlist_batch.cjs');

const processedState = { lastRun: { result: 'processed_videos', queuedAfter: 80 } };
assert.deepEqual(planNextBatch(processedState, { pause: false }, 0), {
  dispatch: true, reason: 'batch_remaining', resumeAt: null
});
assert.deepEqual(planNextBatch(processedState, {
  pause: true, nextAllowedAt: '2026-12-23T20:40:00.000Z'
}, 0), {
  dispatch: true, reason: 'publication_due_approaching', resumeAt: '2026-12-23T20:40:00.000Z'
});
assert.deepEqual(planNextBatch({
  lastRun: {
    result: 'paused_publication_due',
    queuedAfter: 20,
    resumeAt: '2026-12-23T20:40:00.000Z'
  }
}), {
  dispatch: true,
  reason: 'publication_due_passed',
  resumeAt: '2026-12-23T20:40:00.000Z'
});
assert.equal(planNextBatch({
  lastRun: { result: 'skipped_publisher_active', queuedAfter: 50 }
}).dispatch, false);
assert.equal(planNextBatch({
  lastRun: { result: 'processed_videos', queuedAfter: 0 }
}).dispatch, false);

let clock = Date.parse('2026-12-23T20:39:30.000Z');
const waitResult = await waitUntilResumeAt('2026-12-23T20:40:00.000Z', {
  now: () => clock,
  sleepImpl: async ms => { clock += ms; }
});
assert.equal(waitResult.waited, true);
assert.ok(clock >= Date.parse('2026-12-23T20:40:01.500Z'));

const calls = [];
const mockedFetch = async (url, options = {}) => {
  calls.push({ url, options });
  return {
    ok: true,
    status: 200,
    json: async () => ({ workflow_runs: url.includes('status=queued')
      ? [{ id: 1, status: 'queued', created_at: '2026-12-23T17:00:00.000Z' }]
      : [{ id: 2, status: 'in_progress', created_at: '2026-12-23T20:39:00.000Z' }] })
  };
};
const active = await getActivePublisherRuns({
  fetchImpl: mockedFetch,
  repository: 'owner/repo',
  token: 'test',
  nowMs: Date.parse('2026-12-23T20:40:00.000Z')
});
assert.deepEqual(active, [
  { id: 2, status: 'in_progress', createdAt: '2026-12-23T20:39:00.000Z' }
]);
assert.equal(calls.length, 2);

console.log('FILO_PLAYLIST_BATCH_CHAIN_TESTS_PASSED');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
