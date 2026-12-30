'use strict';

const assert = require('node:assert/strict');
const {
  RETRY_DELAYS_SECONDS,
  DISCOVERY_RETRY_DELAY_SECONDS,
  evaluatePublicationRetry
} = require('./filo_publication_retry_policy.cjs');

assert.deepEqual(RETRY_DELAYS_SECONDS, [120, 300, 600]);

const preSubmitFailure = evaluatePublicationRetry({ status: 'failed', error: 'browser_timeout' });
assert.equal(preSubmitFailure.action, 'retry');
assert.equal(preSubmitFailure.code, 0);
assert.equal(preSubmitFailure.retryForeverWithCappedBackoff, true);

for (const status of [
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_passed_measured_velocity_gate',
  'no_candidate_published_this_cycle',
  'filo_rejected_candidates_no_success',
  'rejected_by_filo',
  'submitted_pending_approval',
  'submitted_unconfirmed',
  'cycle_throttled',
  'filo_publication_pacing_deferred',
  'filo_global_publish_gate_blocked',
  'last_resort_fallback_throttled'
]) {
  const decision = evaluatePublicationRetry({ status });
  assert.equal(decision.action, 'continue_discovery', status + ' must keep searching until confirmed public');
  assert.equal(decision.code, 20, status + ' must signal the active continuous loop');
  assert.equal(decision.retryDelaySeconds, DISCOVERY_RETRY_DELAY_SECONDS);
  assert.equal(decision.unboundedWithinActiveSession, true);
  if (status === 'filo_publication_pacing_deferred' || status === 'filo_global_publish_gate_blocked') {
    assert.match(decision.reason, /read_only_discovery/);
  }
}

assert.equal(DISCOVERY_RETRY_DELAY_SECONDS, 120);

assert.equal(
  evaluatePublicationRetry({
    status: 'failed',
    publicationSubmissionStartedAt: '2026-12-30T16:00:00.000Z',
    error: 'response_timeout_after_submit'
  }).code,
  10,
  'an ambiguous post-submit timeout must not be blindly repeated'
);
assert.equal(
  evaluatePublicationRetry({ status: 'retryable_filo_failure' }).code,
  10,
  'platform authentication, quota or rate-limit responses must not be bypassed'
);
assert.equal(evaluatePublicationRetry({ status: 'filo_publication_pacing_deferred' }).code, 20);
assert.equal(evaluatePublicationRetry({ status: 'filo_global_publish_gate_blocked' }).code, 20);

for (const status of ['public_verified', 'published']) {
  const decision = evaluatePublicationRetry({ status });
  assert.equal(decision.code, 12, status + ' alone starts the next 40-minute timer');
  assert.match(decision.reason, /successful_publication_confirmed/);
}

assert.equal(evaluatePublicationRetry(null).reason, 'missing_or_invalid_report');
assert.equal(
  evaluatePublicationRetry({ status: 'unexpected_new_status' }).reason,
  'unrecognized_status_fail_closed'
);

console.log('FILO_PUBLICATION_RETRY_POLICY_TESTS_PASSED');
