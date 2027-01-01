'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_MINIMUM_INTERVAL_MS,
  DEFAULT_STALE_QUEUED_RUN_MS,
  evaluateWatchdogDecision
} = require('./dispatch_filo_native_due.cjs');

const now = Date.parse('2026-12-07T06:00:00.000Z');

const activeDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 12, status: 'in_progress', created_at: '2026-12-07T05:30:00.000Z' },
    { id: 11, status: 'completed', created_at: '2026-12-07T05:00:00.000Z' }
  ]
});
assert.equal(activeDecision.shouldDispatch, false);
assert.equal(activeDecision.reason, 'native_run_already_active');
assert.deepEqual(activeDecision.activeRunIds, [12]);

const recentDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 21, status: 'completed', created_at: '2026-12-07T05:57:00.000Z' }
  ]
});
assert.equal(recentDecision.shouldDispatch, false);
assert.equal(recentDecision.reason, 'native_cycle_started_recently');
assert.equal(recentDecision.elapsedMs, 3 * 60 * 1000);

const dueDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 31, status: 'completed', created_at: '2026-12-07T05:55:00.000Z' }
  ]
});
assert.equal(dueDecision.shouldDispatch, true);
assert.equal(dueDecision.reason, 'native_cycle_is_overdue');
assert.equal(dueDecision.elapsedMs, 5 * 60 * 1000);

const failedSessionCompletion = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    {
      id: 61,
      status: 'completed',
      conclusion: 'failure',
      created_at: '2026-12-07T05:55:00.000Z'
    }
  ]
});
assert.equal(failedSessionCompletion.shouldDispatch, true,
  'a failed publisher session should be restarted once no active run remains');

const noRunDecision = evaluateWatchdogDecision({ nowMs: now, workflowRuns: [] });
assert.equal(noRunDecision.shouldDispatch, true);
assert.equal(noRunDecision.reason, 'no_native_run_found');

const exactBoundaryDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 41, status: 'completed', created_at: new Date(now - DEFAULT_MINIMUM_INTERVAL_MS).toISOString() }
  ]
});
assert.equal(exactBoundaryDecision.shouldDispatch, true,
  'the watchdog should dispatch at the minimum cycle interval boundary');

const futureTimestampDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 51, status: 'completed', created_at: '2026-12-07T06:02:00.000Z' }
  ]
});
assert.equal(futureTimestampDecision.shouldDispatch, false,
  'a future-dated latest run must not cause another dispatch');


const recentQueuedDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 71, status: 'queued', created_at: new Date(now - 5 * 60 * 1000).toISOString() }
  ]
});
assert.equal(recentQueuedDecision.shouldDispatch, false,
  'a recently queued publisher must block another dispatch');
assert.equal(recentQueuedDecision.reason, 'native_run_already_active');
assert.deepEqual(recentQueuedDecision.activeRunIds, [71]);

const staleQueuedDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 72, status: 'queued', created_at: new Date(now - DEFAULT_STALE_QUEUED_RUN_MS - 1).toISOString() }
  ]
});
assert.equal(staleQueuedDecision.shouldDispatch, true,
  'an abandoned queued entry must not permanently block publisher recovery');
assert.deepEqual(staleQueuedDecision.ignoredStaleQueuedRunIds, [72]);

const ambiguousQueuedDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 73, status: 'queued', created_at: 'not-a-timestamp' }
  ]
});
assert.equal(ambiguousQueuedDecision.shouldDispatch, false,
  'queued entries with missing or invalid timestamps must fail closed');
assert.deepEqual(ambiguousQueuedDecision.activeRunIds, [73]);

const futureQueuedDecision = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    { id: 74, status: 'queued', created_at: '2026-12-07T06:02:00.000Z' }
  ]
});
assert.equal(futureQueuedDecision.shouldDispatch, false,
  'future-dated queued entries must fail closed');
assert.deepEqual(futureQueuedDecision.activeRunIds, [74]);


const pullRequestValidationDoesNotBlockPublisher = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    {
      id: 81,
      status: 'in_progress',
      event: 'pull_request',
      created_at: new Date(now - 60 * 1000).toISOString()
    }
  ]
});
assert.equal(pullRequestValidationDoesNotBlockPublisher.shouldDispatch, true,
  'a PR validation run with a skipped publisher job must not block native recovery');
assert.equal(pullRequestValidationDoesNotBlockPublisher.reason, 'no_native_run_found');

const pullRequestTimestampDoesNotResetPublisherCadence = evaluateWatchdogDecision({
  nowMs: now,
  workflowRuns: [
    {
      id: 82,
      status: 'completed',
      event: 'workflow_dispatch',
      head_branch: 'main',
      created_at: new Date(now - 5 * 60 * 1000).toISOString()
    },
    {
      id: 83,
      status: 'in_progress',
      event: 'pull_request',
      head_branch: 'fix/ci-only-change',
      created_at: new Date(now - 30 * 1000).toISOString()
    }
  ]
});
assert.equal(pullRequestTimestampDoesNotResetPublisherCadence.shouldDispatch, true,
  'a recent PR validation must not reset the four-minute publisher watchdog interval');
assert.equal(pullRequestTimestampDoesNotResetPublisherCadence.latestRunId, 82);

console.log('FILO_NATIVE_WATCHDOG_TESTS_PASSED');
