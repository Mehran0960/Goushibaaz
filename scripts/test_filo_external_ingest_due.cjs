'use strict';

const assert = require('node:assert/strict');
const {
  evaluateExternalIngestDue,
  EXTERNAL_SCAN_INTERVAL_MS,
  GLOBAL_DISCOVERY_INTERVAL_MS
} = require('./filo_external_ingest_due.cjs');

const now = Date.parse('2026-11-17T10:00:00.000Z');
const nativeReport = { status: 'no_candidate_passed_measured_velocity_gate' };

const missing = evaluateExternalIngestDue({ nativeReport: null, now });
assert.equal(missing.due, false);
assert.equal(missing.discoveryDue, false);
const unrecognized = evaluateExternalIngestDue({
  nativeReport: { status: 'unrecognized_or_missing_status' },
  now
});
assert.equal(unrecognized.due, false);
assert.equal(unrecognized.discoveryDue, false);

for (const status of [
  'public_verified',
  'filo_publication_pacing_deferred',
  'filo_global_publish_gate_blocked',
  'no_candidate_passed_measured_velocity_gate',
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_published_this_cycle'
]) {
  const result = evaluateExternalIngestDue({ nativeReport: { status }, now });
  assert.equal(result.discoveryDue, true,
    `global catalog discovery remains eligible for native status ${status}`);
  assert.equal(result.due, true,
    `the licensed source scan can be evaluated independently of native status ${status}`);
}

const tooSoon = evaluateExternalIngestDue({
  nativeReport,
  scheduleState: { lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString() },
  globalDiscoveryScheduleState: { lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString() },
  now
});
assert.equal(tooSoon.due, false);
assert.equal(tooSoon.reason, 'external_scan_interval_not_elapsed',
  'the licensed source scan interval should be 15 minutes');
assert.equal(tooSoon.discoveryDue, false);
assert.equal(tooSoon.discoveryReason, 'global_discovery_interval_not_elapsed',
  'global catalog discovery should have its own 15-minute cadence');
assert.equal(tooSoon.originalFallbackDue, false,
  'generic original puzzles must not auto-publish when the trend-led video sources are empty');

const tooSoonWithExplicitOriginalFallback = evaluateExternalIngestDue({
  nativeReport,
  scheduleState: { lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString() },
  globalDiscoveryScheduleState: { lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString() },
  enableOriginalFallback: true,
  now
});
assert.equal(tooSoonWithExplicitOriginalFallback.originalFallbackDue, true,
  'the original-content backup remains available only through explicit opt-in');

const crossPathNoLocalGap = evaluateExternalIngestDue({
  nativeReport,
  nativeState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 5 * 60 * 1000).toISOString() }]
  },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(crossPathNoLocalGap.due, false);
assert.equal(crossPathNoLocalGap.reason, 'publication_cooldown',
  'the shared 40-minute spacing applies to every Filo publication path');
assert.equal(crossPathNoLocalGap.discoveryDue, true,
  'read-only global discovery must continue during the 40-minute publication cooldown');

const deferredNativeCycle = evaluateExternalIngestDue({
  nativeReport: { status: 'filo_publication_pacing_deferred' },
  nativeState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 5 * 60 * 1000).toISOString() }]
  },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(deferredNativeCycle.due, false);
assert.equal(deferredNativeCycle.reason, 'publication_cooldown');
assert.equal(deferredNativeCycle.discoveryDue, true,
  'a native cycle deferred by publication pacing must still permit catalog discovery');

const due = evaluateExternalIngestDue({
  nativeReport,
  externalState: {
    lastOutcome: { checkedAt: new Date(now - 3 * EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
    posts: []
  },
  scheduleState: { lastAttemptAt: new Date(now - 3 * EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - 3 * GLOBAL_DISCOVERY_INTERVAL_MS).toISOString()
  },
  now
});
assert.equal(due.due, true);
assert.equal(due.reason, 'independent_licensed_external_scan_is_due');
assert.equal(due.discoveryDue, true);

const atSharedCap = evaluateExternalIngestDue({
  nativeReport,
  nativeState: {
    posts: Array.from({ length: 35 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 60 * 1000).toISOString()
    }))
  },
  externalState: {
    posts: [{
      status: 'rejected_by_filo',
      attemptedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString()
    }]
  },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(atSharedCap.due, false);
assert.equal(atSharedCap.reason, 'daily_limit_reached',
  'the shared rolling cap must still block actual publication attempts');
assert.equal(atSharedCap.discoveryDue, true,
  'the shared publication cap must not block read-only global discovery');

const activeAccountCooldown = evaluateExternalIngestDue({
  nativeReport: { status: 'filo_global_publish_gate_blocked' },
  nativeState: {
    posts: [],
    accountRepublishQuotaCooldown: {
      retryAfterAt: new Date(now + 6 * 60 * 60 * 1000).toISOString()
    }
  },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(activeAccountCooldown.due, false);
assert.equal(activeAccountCooldown.reason, 'filo_account_republish_quota_cooldown');
assert.equal(activeAccountCooldown.discoveryDue, true,
  'quota cooldown should pause submissions but preserve read-only discovery');

const originalFallbackNotDueAfterNativePost = evaluateExternalIngestDue({
  nativeReport: { status: 'public_verified' },
  nativeState: { posts: [] },
  externalState: { posts: [] },
  scheduleState: { lastAttemptAt: new Date(now - 5 * 60 * 1000).toISOString() },
  now
});
assert.equal(originalFallbackNotDueAfterNativePost.originalFallbackDue, false,
  'do not dispatch a second publisher when native Filo already reported a verified post');

const originalFallbackBlockedBySharedGap = evaluateExternalIngestDue({
  nativeReport: { status: 'no_candidate_published_this_cycle' },
  nativeState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 5 * 60 * 1000).toISOString() }]
  },
  externalState: { posts: [] },
  scheduleState: { lastAttemptAt: new Date(now - 5 * 60 * 1000).toISOString() },
  now
});
assert.equal(originalFallbackBlockedBySharedGap.originalFallbackDue, false,
  'the original lane must obey the same 40-minute shared publication gap');

const originalFallbackBlockedByRollingCap = evaluateExternalIngestDue({
  nativeReport: { status: 'no_candidate_published_this_cycle' },
  nativeState: {
    posts: Array.from({ length: 36 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 60 * 1000).toISOString()
    }))
  },
  externalState: { posts: [] },
  scheduleState: { lastAttemptAt: new Date(now - 5 * 60 * 1000).toISOString() },
  now
});
assert.equal(originalFallbackBlockedByRollingCap.originalFallbackDue, false,
  'the original lane must obey the same rolling 36/24h cap');

const futureDiscoveryTimestamp = evaluateExternalIngestDue({
  nativeReport,
  globalDiscoveryScheduleState: { lastAttemptAt: new Date(now + 60 * 1000).toISOString() },
  now
});
assert.equal(futureDiscoveryTimestamp.discoveryDue, false);
assert.equal(futureDiscoveryTimestamp.discoveryReason, 'global_discovery_timestamp_in_future');

console.log('FILO_EXTERNAL_INGEST_DUE_TESTS_OK');
