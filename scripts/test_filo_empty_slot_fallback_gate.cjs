'use strict';

const assert = require('node:assert/strict');
const { evaluateEmptySlotFallback } = require('./filo_empty_slot_fallback_gate.cjs');

const nativeAt = Date.parse('2026-12-14T10:00:00.000Z');
const now = nativeAt + 5 * 60 * 1000;
const nativeReport = {
  createdAt: new Date(nativeAt).toISOString(),
  status: 'no_candidate_passed_measured_velocity_gate'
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
  nativeReport: {
    ...nativeReport,
    status: 'no_candidate_published_this_cycle',
    result: { filoRejections: [{ sourceCode: 'Rejected01' }] }
  },
  externalState, externalStepOutcome: 'failure', externalDue: true, now
}).eligible, true,
  'if all normal native candidates fail to publish, the one-time pass may try other unattempted Filo candidates');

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
  nativeState: {
    accountRepublishQuotaCooldown: {
      retryAfterAt: new Date(now + 60 * 60 * 1000).toISOString()
    }
  },
  externalState,
  externalStepOutcome: 'failure',
  externalDue: true,
  now
}).eligible, false,
  'an active Filo account repost quota cooldown must block the exceptional rescan');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  nativeState: {
    accountRepublishQuotaCooldown: {
      retryAfterAt: new Date(now + 60 * 60 * 1000).toISOString()
    }
  },
  externalState,
  externalStepOutcome: 'failure',
  externalDue: true,
  now
}).eligible, false,
  'an active Filo account republish quota cooldown must block the exceptional rescan');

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

const readOnlyDiscovery = evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    externalDiscovery: {
      checkedAt: new Date(nativeAt + 2 * 60 * 1000).toISOString(),
      publicationAttempted: false
    }
  },
  externalDue: false,
  externalDiscoveryDue: true,
  externalDiscoveryStepOutcome: 'success',
  externalDiscoveryEligibleCandidateCount: '0',
  externalDueReason: 'external_scan_interval_not_elapsed',
  now
});
assert.equal(readOnlyDiscovery.eligible, true,
  'a fresh read-only licensed-source discovery with zero eligible candidates can confirm an empty slot');

const recentPersistedExternalEmpty = evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    lastOutcome: {
      checkedAt: new Date(nativeAt - 10 * 60 * 1000).toISOString(),
      status: 'no_eligible_candidate_including_original_backup'
    }
  },
  externalDue: false,
  externalDiscoveryDue: false,
  externalDueReason: 'external_scan_interval_not_elapsed',
  now
});
assert.equal(recentPersistedExternalEmpty.eligible, true,
  'a recent persisted empty external scan can support the exceptional pass while the 15-minute scan interval has not elapsed');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    lastOutcome: {
      checkedAt: new Date(nativeAt - 20 * 60 * 1000).toISOString(),
      status: 'no_eligible_candidate_including_original_backup'
    }
  },
  externalDue: false,
  externalDiscoveryDue: false,
  externalDueReason: 'external_scan_interval_not_elapsed',
  now
}).eligible, false,
  'persisted external empty results older than 15 minutes must not be reused');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    externalDiscovery: {
      checkedAt: new Date(nativeAt + 2 * 60 * 1000).toISOString(),
      publicationAttempted: false
    }
  },
  externalDue: false,
  externalDiscoveryDue: true,
  externalDiscoveryStepOutcome: 'success',
  externalDiscoveryEligibleCandidateCount: '0',
  externalDueReason: 'daily_limit_reached',
  now
}).eligible, false,
  'read-only discovery must not trigger the exception while daily cap or cadence is blocked');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    externalDiscovery: {
      checkedAt: new Date(nativeAt + 2 * 60 * 1000).toISOString(),
      publicationAttempted: false
    }
  },
  externalDue: false,
  externalDueReason: 'external_scan_interval_not_elapsed',
  externalDiscoveryDue: true,
  externalDiscoveryStepOutcome: 'success',
  externalDiscoveryEligibleCandidateCount: '1',
  now
}).eligible, false, 'a read-only discovery with any eligible video must block native fallback');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    externalDiscovery: {
      checkedAt: new Date(nativeAt + 2 * 60 * 1000).toISOString(),
      publicationAttempted: false
    }
  },
  externalDue: false,
  externalDueReason: 'filo_publication_pacing_deferred',
  externalDiscoveryDue: true,
  externalDiscoveryStepOutcome: 'success',
  externalDiscoveryEligibleCandidateCount: '0',
  now
}).eligible, false, 'a read-only zero-candidate result must not bypass the shared 40-minute publication cooldown');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState,
  externalStepOutcome: 'failure',
  externalDue: true,
  nativeState: {
    accountRepublishQuotaCooldown: {
      retryAfterAt: new Date(now + 24 * 60 * 60 * 1000).toISOString()
    }
  },
  now
}).eligible, false, 'account-wide republish quota cooldown must disable exceptional fallback');

assert.equal(evaluateEmptySlotFallback({
  nativeReport,
  externalState: {
    externalDiscovery: {
      checkedAt: new Date(nativeAt + 2 * 60 * 1000).toISOString(),
      publicationAttempted: false
    }
  },
  externalDue: false,
  externalDueReason: 'external_scan_interval_not_elapsed',
  externalDiscoveryDue: true,
  externalDiscoveryStepOutcome: 'success',
  externalDiscoveryEligibleCandidateCount: '0',
  nativeReport: { ...nativeReport, discovery: { globalGateBlock: 'filo_session_or_quota_gate' } },
  now
}).eligible, false, 'a native global publish gate must block fallback even with an empty external scan');

assert.equal(evaluateEmptySlotFallback({
  nativeReport: { ...nativeReport, createdAt: new Date(nativeAt - 45 * 60 * 1000).toISOString() },
  externalState,
  externalStepOutcome: 'failure',
  externalDue: true,
  now
}).eligible, false, 'stale native empty-slot evidence must block fallback');

console.log('FILO_EMPTY_SLOT_FALLBACK_GATE_TESTS_OK');
