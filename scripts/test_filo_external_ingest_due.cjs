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
assert.equal(EXTERNAL_MIN_PUBLICATION_GAP_MS, 40 * 60 * 1000);
assert.equal(GLOBAL_DISCOVERY_INTERVAL_MS, 5 * 60 * 1000);

// Licensed upload eligibility must not depend on the native repost report/state.
const withoutNative = evaluateExternalIngestDue({ now });
assert.equal(withoutNative.due, true);
assert.equal(withoutNative.reason, 'independent_licensed_external_scan_is_due');
assert.equal(withoutNative.discoveryDue, true);

// The licensed lane shares the native account's 40-minute minimum and 36-operation cap.
const nativeRecent = evaluateExternalIngestDue({
  nativeState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 30 * 60 * 1000).toISOString() }]
  },
  externalState: { posts: [] },
  now
});
assert.equal(nativeRecent.due, false);
assert.equal(nativeRecent.reason, 'publication_cooldown');
assert.equal(nativeRecent.nextAllowedAt, new Date(now + 10 * 60 * 1000).toISOString());

const nativeAtCap = evaluateExternalIngestDue({
  nativeState: {
    posts: Array.from({ length: 36 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 30 * 60 * 1000).toISOString()
    }))
  },
  externalState: { posts: [] },
  now
});
assert.equal(nativeAtCap.due, false);
assert.equal(nativeAtCap.reason, 'daily_limit_reached');

// A recent operation in either ledger blocks both publication lanes.
const externalRecent = evaluateExternalIngestDue({
  externalState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 2 * 60 * 1000).toISOString() }]
  },
  now
});
assert.equal(externalRecent.due, false);
assert.equal(externalRecent.reason, 'publication_cooldown');
assert.equal(externalRecent.nextAllowedAt, new Date(now + 38 * 60 * 1000).toISOString());

const externalAtBoundary = evaluateExternalIngestDue({
  externalState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 40 * 60 * 1000).toISOString() }]
  },
  now
});
assert.equal(externalAtBoundary.due, true);

// Reaching 36 operations through the licensed ledger also blocks the next upload.
const externalAtCap = evaluateExternalIngestDue({
  externalState: {
    posts: Array.from({ length: 36 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 30 * 60 * 1000).toISOString()
    }))
  },
  now
});
assert.equal(externalAtCap.due, false);
assert.equal(externalAtCap.reason, 'daily_limit_reached');

// A mixture of native and licensed posts shares the same rolling-window cap.
const mixedAtCap = evaluateExternalIngestDue({
  nativeState: {
    posts: Array.from({ length: 20 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(now - (index + 1) * 60 * 60 * 1000).toISOString()
    }))
  },
  externalState: {
    posts: Array.from({ length: 16 }, (_, index) => ({
      status: 'submitted_pending_approval',
      submittedAt: new Date(now - (index + 21) * 30 * 60 * 1000).toISOString()
    }))
  },
  now
});
assert.equal(mixedAtCap.due, false);
assert.equal(mixedAtCap.reason, 'daily_limit_reached');

// An explicit Filo upload throttle pauses licensed uploads, while read-only trend discovery remains available.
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

// Native report status alone is not a publication operation; absent native ledger
// activity, the licensed lane remains eligible.
const staleNativeReport = evaluateExternalIngestDue({
  nativeReport: { status: 'unknown_or_failed' },
  nativeState: { posts: [] },
  externalState: { posts: [] },
  now
});
assert.equal(staleNativeReport.due, true);

// Read-only source discovery refreshes every five minutes and continues during upload cooldown.
const discoveryTooSoon = evaluateExternalIngestDue({
  nativeState: { posts: [] },
  externalState: {
    posts: [{ status: 'public_verified', submittedAt: new Date(now - 2 * 60 * 1000).toISOString() }]
  },
  globalDiscoveryScheduleState: {
    lastAttemptAt: new Date(now - 2 * 60 * 1000).toISOString()
  },
  now
});
assert.equal(discoveryTooSoon.discoveryDue, false);
assert.equal(discoveryTooSoon.discoveryReason, 'global_discovery_interval_not_elapsed');

console.log('FILO_INDEPENDENT_EXTERNAL_INGEST_TESTS_OK');
