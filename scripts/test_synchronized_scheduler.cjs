'use strict';

const assert = require('node:assert/strict');
const {
  intervalForPressure,
  MIN_DISPATCH_INTERVAL_MINUTES,
  MAX_DISPATCH_INTERVAL_MINUTES
} = require('./synchronized_scheduler.cjs');

assert.equal(MIN_DISPATCH_INTERVAL_MINUTES, 10);
assert.equal(MAX_DISPATCH_INTERVAL_MINUTES, 15);

const lowPressure = intervalForPressure({
  accountActive: 0,
  recentRuns: 0,
  remaining: 1000,
  outcomes: [],
  budgetedPlatforms: 4
});
assert.equal(lowPressure.selected, 10);
assert.ok(lowPressure.selected >= MIN_DISPATCH_INTERVAL_MINUTES);
assert.ok(lowPressure.selected <= MAX_DISPATCH_INTERVAL_MINUTES);

const highPressure = intervalForPressure({
  accountActive: 25,
  recentRuns: 400,
  remaining: 10,
  outcomes: [],
  budgetedPlatforms: 4
});
assert.equal(highPressure.selected, 15);
assert.ok(highPressure.selected <= MAX_DISPATCH_INTERVAL_MINUTES);
assert.ok(highPressure.projectedStartsAtSelected <= 1200);

console.log('FILO_SYNCHRONIZED_SCHEDULER_CADENCE_TESTS_OK');
