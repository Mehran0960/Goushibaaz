'use strict';

const assert = require('node:assert/strict');
const {
  RETRY_DELAYS_SECONDS,
  MAX_ATTEMPTS,
  DISCOVERY_RETRY_DELAY_SECONDS,
  evaluatePublicationRetry
} = require('./filo_publication_retry_policy.cjs');

assert.deepEqual(RETRY_DELAYS_SECONDS, [120, 300, 600]);
assert.equal(MAX_ATTEMPTS, 4);

assert.deepEqual(
  evaluatePublicationRetry({ status: 'failed', error: 'browser_timeout' }),
  {
    action: 'retry',
    code: 0,
    reason: 'failure_before_any_publish_submission',
    delaysSeconds: RETRY_DELAYS_SECONDS,
    maxAttempts: 4
  }
);

for (const status of [
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_passed_measured_velocity_gate',
  'no_candidate_published_this_cycle'
]) {
  const decision = evaluatePublicationRetry({ status });
  assert.equal(decision.action, 'continue_discovery', status + ' must keep searching');
  assert.equal(decision.code, 20, status + ' must signal the active continuous loop');
  assert.equal(decision.retryDelaySeconds, DISCOVERY_RETRY_DELAY_SECONDS);
  assert.equal(decision.unboundedWithinActiveSession, true);
}

assert.equal(DISCOVERY_RETRY_DELAY_SECONDS, 120,
  'content discovery should resume after the shortest two-minute interval');

assert.equal(
  evaluatePublicationRetry({
    status: 'failed',
    publicationSubmissionStartedAt: '2026-12-30T16:00:00.000Z',
    error: 'response_timeout_after_submit'
  }).reason,
  'submission_started_do_not_retry_before_account_gap'
);

assert.equal(
  evaluatePublicationRetry({
    status: 'no_candidate_published_this_cycle',
    discovery: {
      filoRejections: [{ sourceCode: 'Rejected01', submissionStartedAt: '2026-12-30T16:00:00.000Z' }]
    }
  }).code,
  10
);

assert.equal(
  evaluatePublicationRetry({ status: 'retryable_filo_failure' }).code,
  10
);

assert.equal(
  evaluatePublicationRetry({ status: 'filo_publication_pacing_deferred' }).code,
  11
);
assert.equal(
  evaluatePublicationRetry({ status: 'filo_global_publish_gate_blocked' }).code,
  11
);

assert.equal(
  evaluatePublicationRetry({ status: 'public_verified' }).reason,
  'publication_submitted_or_verified'
);
assert.equal(
  evaluatePublicationRetry(null).reason,
  'missing_or_invalid_report'
);
assert.equal(
  evaluatePublicationRetry({ status: 'unexpected_new_status' }).reason,
  'unrecognized_status_fail_closed'
);

console.log('FILO_PUBLICATION_RETRY_POLICY_TESTS_PASSED');
