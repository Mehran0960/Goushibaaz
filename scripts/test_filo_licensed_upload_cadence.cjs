'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_MIN_LICENSED_UPLOAD_GAP_MS,
  DEFAULT_MIN_CROSS_LANE_PUBLICATION_GAP_MS,
  evaluateLicensedUploadCadence
} = require('./filo_publication_cadence.cjs');
const {
  LICENSED_UPLOAD_INTERVAL_MS,
  evaluateLicensedUploadDispatch
} = require('./filo_licensed_upload_due.cjs');

const now = Date.parse('2026-12-16T12:00:00.000Z');
assert.equal(DEFAULT_MIN_LICENSED_UPLOAD_GAP_MS, 15 * 60 * 1000);
assert.equal(DEFAULT_MIN_CROSS_LANE_PUBLICATION_GAP_MS, 5 * 60 * 1000);
assert.equal(LICENSED_UPLOAD_INTERVAL_MS, 15 * 60 * 1000);

const nativeCapDoesNotLimitLicensedUploads = evaluateLicensedUploadCadence({
  nativePosts: Array.from({ length: 36 }, (_, index) => ({
    status: 'public_verified',
    submittedAt: new Date(now - (index + 1) * 40 * 60 * 1000).toISOString()
  })),
  externalPosts: [],
  now
});
assert.equal(nativeCapDoesNotLimitLicensedUploads.allowed, true,
  '36 native reposts do not consume the licensed-upload daily allowance');
assert.equal(nativeCapDoesNotLimitLicensedUploads.maxDaily, null,
  'the licensed-upload lane has no locally imposed daily count cap');

const licensedGapBlocked = evaluateLicensedUploadCadence({
  nativePosts: [],
  externalPosts: [{
    status: 'submitted_pending_approval',
    submittedAt: new Date(now - 14 * 60 * 1000).toISOString()
  }],
  now
});
assert.equal(licensedGapBlocked.allowed, false);
assert.equal(licensedGapBlocked.status, 'licensed_upload_cooldown');
assert.equal(licensedGapBlocked.nextAllowedAt, new Date(now + 60 * 1000).toISOString());

const licensedExactBoundary = evaluateLicensedUploadCadence({
  nativePosts: [],
  externalPosts: [{
    status: 'public_verified',
    submittedAt: new Date(now - DEFAULT_MIN_LICENSED_UPLOAD_GAP_MS).toISOString()
  }],
  now
});
assert.equal(licensedExactBoundary.allowed, true,
  'a licensed upload slot opens at the exact 15-minute boundary');

const crossLaneSafety = evaluateLicensedUploadCadence({
  nativePosts: [{
    status: 'public_verified',
    submittedAt: new Date(now - 4 * 60 * 1000).toISOString()
  }],
  externalPosts: [],
  now
});
assert.equal(crossLaneSafety.allowed, false);
assert.equal(crossLaneSafety.status, 'cross_lane_safety_gap');
assert.equal(crossLaneSafety.nextAllowedAt, new Date(now + 60 * 1000).toISOString());

const nativeAndLicensedCapsAreIndependent = evaluateLicensedUploadCadence({
  nativePosts: Array.from({ length: 35 }, (_, index) => ({
    status: 'public_verified',
    submittedAt: new Date(now - (index + 1) * 45 * 60 * 1000).toISOString()
  })),
  externalPosts: Array.from({ length: 50 }, (_, index) => ({
    status: 'public_verified',
    submittedAt: new Date(now - (index + 1) * 16 * 60 * 1000).toISOString()
  })),
  now
});
assert.equal(nativeAndLicensedCapsAreIndependent.allowed, true,
  'historical upload volume has no local 36-per-24-hour ceiling; only 15-minute pacing applies');

const noLastStart = evaluateLicensedUploadDispatch({ scheduleState: {}, now });
assert.equal(noLastStart.due, true);

const beforeInterval = evaluateLicensedUploadDispatch({
  scheduleState: { lastStartedAt: new Date(now - 14 * 60 * 1000).toISOString() },
  now
});
assert.equal(beforeInterval.due, false);
assert.equal(beforeInterval.reason, 'licensed_upload_interval_not_elapsed');

const atInterval = evaluateLicensedUploadDispatch({
  scheduleState: { lastStartedAt: new Date(now - LICENSED_UPLOAD_INTERVAL_MS).toISOString() },
  now
});
assert.equal(atInterval.due, true);

const futureSchedule = evaluateLicensedUploadDispatch({
  scheduleState: { lastStartedAt: new Date(now + 60 * 1000).toISOString() },
  now
});
assert.equal(futureSchedule.due, false);
assert.equal(futureSchedule.reason, 'licensed_upload_schedule_timestamp_in_future');

console.log('FILO_LICENSED_UPLOAD_CADENCE_TESTS_OK');
