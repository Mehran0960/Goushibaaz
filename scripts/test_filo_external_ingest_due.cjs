'use strict';

const assert = require('node:assert/strict');
const {
  evaluateExternalIngestDue,
  EXTERNAL_SCAN_INTERVAL_MS,
  GLOBAL_DISCOVERY_INTERVAL_MS,
  EXTERNAL_PUBLICATION_MIN_GAP_MS
} = require('./filo_external_ingest_due.cjs');

const now = Date.parse('2026-12-16T10:00:00.000Z');

assert.equal(EXTERNAL_SCAN_INTERVAL_MS, 15 * 60 * 1000);
assert.equal(GLOBAL_DISCOVERY_INTERVAL_MS, 15 * 60 * 1000);
assert.equal(EXTERNAL_PUBLICATION_MIN_GAP_MS, 15 * 60 * 1000);

const firstRun = evaluateExternalIngestDue({ now });
assert.equal(firstRun.due, true);
assert.equal(firstRun.discoveryDue, true);
assert.equal(firstRun.reason, 'external_scan_is_due');
assert.equal(firstRun.discoveryReason, 'global_discovery_is_due');

// Both clocks are independent and open again at the 15-minute boundary.
const tooSoon = evaluateExternalIngestDue({
  scheduleState: { lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString() },
  globalDiscoveryScheduleState: { lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString() },
  now
});
assert.equal(tooSoon.due, false);
assert.equal(tooSoon.reason, 'external_scan_interval_not_elapsed');
assert.equal(tooSoon.nextDueAt, new Date(now + 5 * 60 * 1000).toISOString());
assert.equal(tooSoon.discoveryDue, false);
assert.equal(tooSoon.discoveryReason, 'global_discovery_interval_not_elapsed');

const exactBoundary = evaluateExternalIngestDue({
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS).toISOString()
  },
  now
});
assert.equal(exactBoundary.due, true);
assert.equal(exactBoundary.discoveryDue, true);

// Only the external ledger controls the licensed lane's 15-minute cooldown.
const externalCooldown = evaluateExternalIngestDue({
  externalState: {
    posts: [{
      status: 'submitted_pending_approval',
      submittedAt: new Date(now - 5 * 60 * 1000).toISOString()
    }]
  },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS * 2).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(externalCooldown.due, false);
assert.equal(externalCooldown.reason, 'publication_cooldown');
assert.equal(externalCooldown.cadence.minGapMs, EXTERNAL_PUBLICATION_MIN_GAP_MS);
assert.equal(externalCooldown.discoveryDue, true,
  'read-only discovery keeps running during the licensed publisher cooldown');

// A full native repost quota and native account cooldown must not affect
// licensed uploads. Extra native-shaped properties are deliberately ignored.
const nativeQuotaDoesNotBlockExternal = evaluateExternalIngestDue({
  nativeReport: null,
  nativeState: {
    posts: Array.from({ length: 36 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 60 * 1000).toISOString()
    })),
    accountRepublishQuotaCooldown: {
      retryAfterAt: new Date(now + 8 * 60 * 60 * 1000).toISOString()
    }
  },
  externalState: { posts: [] },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS * 2).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(nativeQuotaDoesNotBlockExternal.due, true);
assert.equal(nativeQuotaDoesNotBlockExternal.reason, 'external_scan_is_due');

// There is deliberately no 36-per-day limit on the external licensed lane.
// Thirty-six prior successful posts remain eligible once its own 15-minute
// minimum spacing and scheduled scan interval have elapsed.
const manyLicensedPosts = Array.from({ length: 36 }, (_, index) => ({
  status: 'published',
  submittedAt: new Date(now - (36 - index) * 30 * 60 * 1000).toISOString()
}));
const externalOver36PerDay = evaluateExternalIngestDue({
  externalState: { posts: manyLicensedPosts },
  scheduleState: { lastAttemptAt: new Date(now - EXTERNAL_SCAN_INTERVAL_MS * 2).toISOString() },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - GLOBAL_DISCOVERY_INTERVAL_MS * 2).toISOString()
  },
  now
});
assert.equal(externalOver36PerDay.due, true);
assert.equal(externalOver36PerDay.cadence.todayCount, 36);
assert.equal(externalOver36PerDay.cadence.maxDaily, null);

// Future timestamps fail closed for the relevant independent scheduler only.
const futureExternalTimestamp = evaluateExternalIngestDue({
  scheduleState: { lastAttemptAt: new Date(now + 60 * 1000).toISOString() },
  globalDiscoveryScheduleState: { lastAttemptAt: new Date(now - 60 * 60 * 1000).toISOString() },
  now
});
assert.equal(futureExternalTimestamp.due, false);
assert.equal(futureExternalTimestamp.reason, 'external_scan_timestamp_in_future');
assert.equal(futureExternalTimestamp.discoveryDue, true);

const futureDiscoveryTimestamp = evaluateExternalIngestDue({
  scheduleState: { lastAttemptAt: new Date(now - 60 * 60 * 1000).toISOString() },
  globalDiscoveryScheduleState: { lastAttemptAt: new Date(now + 60 * 1000).toISOString() },
  now
});
assert.equal(futureDiscoveryTimestamp.due, true);
assert.equal(futureDiscoveryTimestamp.discoveryDue, false);
assert.equal(futureDiscoveryTimestamp.discoveryReason, 'global_discovery_timestamp_in_future');

console.log('FILO_EXTERNAL_INGEST_DUE_TESTS_OK');
