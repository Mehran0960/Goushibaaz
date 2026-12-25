'use strict';

const assert = require('node:assert/strict');
const now = Date.parse('2026-12-20T05:10:00.000Z');
const {
  intervalForPressure,
  clampLegacyNextDueAt,
  MIN_DISPATCH_INTERVAL_MINUTES,
  MAX_DISPATCH_INTERVAL_MINUTES
} = require('./synchronized_scheduler.cjs');

assert.equal(MIN_DISPATCH_INTERVAL_MINUTES, 40);
assert.equal(MAX_DISPATCH_INTERVAL_MINUTES, 40);

const lowPressure = intervalForPressure({
  accountActive: 0,
  recentRuns: 0,
  remaining: 1000,
  outcomes: [],
  budgetedPlatforms: 4
});
assert.equal(lowPressure.selected, 40);
assert.ok(lowPressure.selected >= MIN_DISPATCH_INTERVAL_MINUTES);
assert.ok(lowPressure.selected <= MAX_DISPATCH_INTERVAL_MINUTES);

const highPressure = intervalForPressure({
  accountActive: 25,
  recentRuns: 400,
  remaining: 10,
  outcomes: [],
  budgetedPlatforms: 4
});
assert.equal(highPressure.selected, 40);
assert.ok(highPressure.selected <= MAX_DISPATCH_INTERVAL_MINUTES);
assert.ok(highPressure.projectedStartsAtSelected <= 1200);

const legacyLastDispatch = now - 5 * 60 * 1000;
const legacyState = {
  lastDispatchAt: new Date(legacyLastDispatch).toISOString(),
  nextDueAt: new Date(legacyLastDispatch + 30 * 60 * 1000).toISOString()
};
assert.equal(clampLegacyNextDueAt(legacyState, now), true);
assert.equal(
  legacyState.nextDueAt,
  new Date(legacyLastDispatch + MAX_DISPATCH_INTERVAL_MINUTES * 60 * 1000).toISOString()
);
assert.equal(legacyState.lastDecision, 'raised_legacy_next_due_to_minimum_interval');

const alreadyCappedState = {
  lastDispatchAt: new Date(legacyLastDispatch).toISOString(),
  nextDueAt: new Date(legacyLastDispatch + 40 * 60 * 1000).toISOString()
};
assert.equal(clampLegacyNextDueAt(alreadyCappedState, now), false);

const missingDueState = {
  lastDispatchAt: new Date(legacyLastDispatch).toISOString(),
  nextDueAt: null
};
assert.equal(clampLegacyNextDueAt(missingDueState, now), true);
assert.equal(
  missingDueState.nextDueAt,
  new Date(legacyLastDispatch + MIN_DISPATCH_INTERVAL_MINUTES * 60 * 1000).toISOString(),
  'a missing legacy due time must still respect the 40-minute minimum from the prior dispatch'
);

console.log('FILO_SYNCHRONIZED_SCHEDULER_CADENCE_TESTS_OK');
