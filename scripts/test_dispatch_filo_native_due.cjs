'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_MINIMUM_INTERVAL_MS,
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

console.log('FILO_NATIVE_WATCHDOG_TESTS_PASSED');
