'use strict';

const assert = require('node:assert/strict');
const {
  evaluateExternalIngestDue,
  EXTERNAL_SCAN_INTERVAL_MS,
  EXTERNAL_MIN_PUBLICATION_GAP_MS,
  GLOBAL_DISCOVERY_INTERVAL_MS
} = require('./filo_external_ingest_due.cjs');

const now = Date.parse('2026-11-17T10:00:00.000Z');
assert.equal(EXTERNAL_SCAN_INTERVAL_MS, 5 * 60 * 1000);
assert.equal(EXTERNAL_MIN_PUBLICATION_GAP_MS, 5 * 60 * 1000);
assert.equal(GLOBAL_DISCOVERY_INTERVAL_MS, 15 * 60 * 1000);

// Licensed upload eligibility must not depend on the native repost report/state.
const withoutNative = evaluateExternalIngestDue({ now });
assert.equal(withoutNative.due, true);
assert.equal(withoutNative.reason, 'independent_licensed_external_scan_is_due');
assert.equal(withoutNative.discoveryDue, true);

// Native repost cooldown, 40-minute gap and its 36/24h cap do not consume
// the independent licensed-upload lane.
const nativeQuotaActive = evaluateExternalIngestDue({
  nativeReport: { status: 'filo_global_publish_gate_blocked' },
  externalState: { posts: [] },
  now
});
assert.equal(nativeQuotaActive.due, true);
const nativeAtCap = evaluateExternalIngestDue({
  nativeReport: { status: 'public_verified' },
  externalState: { posts: [] },
  now
});
assert.equal(nativeAtCap.due, true);

// The licensed lane has its own five-minute spacing and no internal daily cap.
const externalRecent = evaluateExternalIngestDue({
  externalState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 2 * 60 * 1000).toISOString() }]
  },
  now
});
assert.equal(externalRecent.due, false);
assert.equal(externalRecent.reason, 'publication_cooldown');
assert.equal(externalRecent.nextAllowedAt, new Date(now + 3 * 60 * 1000).toISOString());

const externalAtBoundary = evaluateExternalIngestDue({
  externalState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 5 * 60 * 1000).toISOString() }]
  },
  now
});
assert.equal(externalAtBoundary.due, true);

// The independent upload lane has no artificial 36-per-day ceiling.
const externalOver36 = evaluateExternalIngestDue({
  externalState: {
    posts: Array.from({ length: 40 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 6 * 60 * 1000).toISOString()
    }))
  },
  now
});
assert.equal(externalOver36.due, true);

// An explicit Filo upload throttle pauses only the licensed-upload path,
// while read-only trend discovery remains available and native reposts stay separate.
const activeUploadCooldown = evaluateExternalIngestDue({
  externalState: {
    posts: [],
    externalUploadCooldown: {
      retryAfterAt: new Date(now + 6 * 60 * 60 * 1000).toISOString(),
      reason: 'explicit_daily_external_upload_quota'
    }
  },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - 20 * 60 * 1000).toISOString()
  },
  now
});
assert.equal(activeUploadCooldown.due, false);
assert.equal(activeUploadCooldown.reason, 'filo_external_upload_cooldown');
assert.equal(activeUploadCooldown.discoveryDue, true);

const expiredUploadCooldown = evaluateExternalIngestDue({
  externalState: {
    posts: [],
    externalUploadCooldown: {
      retryAfterAt: new Date(now - 1000).toISOString(),
      reason: 'expired'
    }
  },
  now
});
assert.equal(expiredUploadCooldown.due, true);

// A failed/old native cycle must not suppress the external lane.
const staleNativeReport = evaluateExternalIngestDue({
  nativeReport: { status: 'unknown_or_failed' },
  externalState: { posts: [] },
  now
});
assert.equal(staleNativeReport.due, true);

// Discovery keeps its own 15-minute cadence and continues during upload cooldown.
const discoveryTooSoon = evaluateExternalIngestDue({
  externalState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 2 * 60 * 1000).toISOString() }]
  },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - 10 * 60 * 1000).toISOString()
  },
  now
});
assert.equal(discoveryTooSoon.discoveryDue, false);
assert.equal(discoveryTooSoon.discoveryReason, 'global_discovery_interval_not_elapsed');

console.log('FILO_INDEPENDENT_EXTERNAL_INGEST_TESTS_OK');
