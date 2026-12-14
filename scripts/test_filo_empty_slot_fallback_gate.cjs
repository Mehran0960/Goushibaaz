'use strict';

const assert = require('node:assert/strict');
const { evaluateEmptySlotFallback } = require('./filo_empty_slot_fallback_gate.cjs');

const nativeAt = Date.parse('2026-12-14T10:00:00.000Z');
const now = nativeAt + 5 * 60 * 1000;
const nativeReport = {
  createdAt: new Date(nativeAt).toISOString(),
  status: 'no_candidate_published_this_cycle'
};
const externalState = {
  lastOutcome: {
    checkedAt: new Date(nativeAt + 2 * 60 * 1000).toISOString(),
    status: 'no_eligible_candidate_including_original_backup'
  }
};

const eligible = evaluateEmptySlotFallback({
  nativeReport, externalState, externalStepOutcome: 'failure',
  externalDue: true, now
});
assert.equal(eligible.eligible, true);
assert.equal(eligible.reason, 'native_and_licensed_external_candidate_sources_confirmed_empty');

assert.equal(evaluateEmptySlotFallback({
  nativeReport, externalState, externalStepOutcome: 'skipped',
  externalDue: true, now
}).eligible, false, 'fallback must not run unless the external publisher actually ran');

assert.equal(evaluateEmptySlotFallback({
  nativeReport, externalState, externalStepOutcome: 'failure',
  externalDue: false, now
}).eligible, false, 'fallback must not bypass the shared publication cadence');

assert.equal(evaluateEmptySlotFallback({
  nativeReport: { ...nativeReport, status: 'filo_global_publish_gate_blocked' },
  externalState, externalStepOutcome: 'failure', externalDue: true, now
}).eligible, false, 'global quota/session stops must not trigger the exception');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: { lastOutcome: { ...externalState.lastOutcome, status: 'submitted_pending_approval' } },
  externalStepOutcome: 'success', externalDue: true, now
}).eligible, false, 'an accepted external submission means the slot was not empty');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: { lastOutcome: { ...externalState.lastOutcome, checkedAt: new Date(nativeAt - 60_000).toISOString() } },
  externalStepOutcome: 'failure', externalDue: true, now
}).eligible, false, 'stale or out-of-order empty-source evidence must be rejected');

console.log('FILO_EMPTY_SLOT_FALLBACK_GATE_TESTS_OK');
