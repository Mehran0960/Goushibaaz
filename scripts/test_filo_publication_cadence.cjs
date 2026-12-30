'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_MIN_PUBLICATION_GAP_MS,
  getCombinedPublicationOperationTimes,
  getCombinedSuccessfulPublicationTimes,
  evaluatePublicationCadence
} = require('./filo_publication_cadence.cjs');

const now = Date.parse('2026-11-17T10:00:00.000Z');
const nativePosts = [
  { status: 'public_verified', submittedAt: '2026-11-17T09:30:00.000Z' },
  { status: 'rejected_by_filo', attemptedAt: '2026-11-17T09:45:00.000Z' },
  { status: 'retryable_filo_failure', submissionStartedAt: '2026-11-17T09:47:00.000Z' },
  { status: 'ignored', submittedAt: '2026-11-17T09:59:00.000Z' }
];
const externalPosts = [
  { status: 'submitted_pending_approval', submittedAt: '2026-11-17T09:50:00.000Z' },
  { status: 'published', publishedAt: '2026-11-17T11:00:00.000Z' }
];

assert.deepEqual(
  getCombinedPublicationOperationTimes({ nativePosts, externalPosts, now }),
  [
    Date.parse('2026-11-17T09:30:00.000Z'),
    Date.parse('2026-11-17T09:45:00.000Z'),
    Date.parse('2026-11-17T09:47:00.000Z'),
    Date.parse('2026-11-17T09:50:00.000Z')
  ],
  'all native and external submission operations count toward the rolling daily allowance'
);
assert.deepEqual(
  getCombinedSuccessfulPublicationTimes({ nativePosts, externalPosts, now }),
  [Date.parse('2026-11-17T09:30:00.000Z')],
  'only confirmed-public posts start the 40-minute publishing interval'
);

const immediatelyBlocked = evaluatePublicationCadence({ nativePosts, externalPosts, now });
assert.equal(immediatelyBlocked.allowed, false);
assert.equal(immediatelyBlocked.status, 'publication_cooldown');
assert.equal(immediatelyBlocked.minGapMs, DEFAULT_MIN_PUBLICATION_GAP_MS);
assert.equal(immediatelyBlocked.nextAllowedAt, '2026-11-17T10:10:00.000Z');
assert.equal(immediatelyBlocked.lastSuccessfulPublicationAt, '2026-11-17T09:30:00.000Z');

const rejectedOnly = evaluatePublicationCadence({
  nativePosts: [{ status: 'rejected_by_filo', submittedAt: '2026-11-17T09:55:00.000Z' }],
  externalPosts: [],
  now
});
assert.equal(rejectedOnly.allowed, true,
  'a rejected attempt does not start or reset the 40-minute success timer');
assert.equal(rejectedOnly.todayCount, 1,
  'a rejected submission still counts toward the rolling daily operation cap');
assert.equal(rejectedOnly.lastSuccessfulPublicationAt, null);

const pendingOnly = evaluatePublicationCadence({
  nativePosts: [{ status: 'submitted_pending_approval', submittedAt: '2026-11-17T09:55:00.000Z' }],
  externalPosts: [],
  now
});
assert.equal(pendingOnly.allowed, true,
  'a pending/unverified submission does not start the 40-minute success timer');

const rateLimitedOnly = evaluatePublicationCadence({
  nativePosts: [{ status: 'retryable_filo_failure', submissionStartedAt: '2026-11-17T09:55:00.000Z' }],
  externalPosts: [],
  now
});
assert.equal(rateLimitedOnly.allowed, true,
  'a retryable platform error is not a successful publication and does not start the 40-minute timer');
assert.equal(rateLimitedOnly.todayCount, 1,
  'a request that reaches Filo with a retryable HTTP response still counts toward the daily operation cap');

const exactBoundary = evaluatePublicationCadence({
  nativePosts: [{ status: 'public_verified', publicVerifiedAt: new Date(now - DEFAULT_MIN_PUBLICATION_GAP_MS).toISOString() }],
  externalPosts: [],
  now
});
assert.equal(exactBoundary.allowed, true);

const verificationTimestampWins = evaluatePublicationCadence({
  nativePosts: [{
    status: 'public_verified',
    submissionStartedAt: '2026-11-17T09:20:00.000Z',
    submittedAt: '2026-11-17T09:35:00.000Z',
    verifiedAt: '2026-11-17T09:50:00.000Z'
  }],
  externalPosts: [],
  now
});
assert.equal(verificationTimestampWins.allowed, false);
assert.equal(verificationTimestampWins.lastSuccessfulPublicationAt, '2026-11-17T09:50:00.000Z');

const dailyCap = evaluatePublicationCadence({
  nativePosts: Array.from({ length: 3 }, (_, index) => ({
    status: index === 0 ? 'rejected_by_filo' : 'public_verified',
    submittedAt: new Date(now - (index + 1) * 30 * 60 * 1000).toISOString()
  })),
  externalPosts: [],
  now,
  minGapMs: 0,
  maxDaily: 3
});
assert.equal(dailyCap.allowed, false);
assert.equal(dailyCap.status, 'daily_limit_reached');

const sharedRollingCap = evaluatePublicationCadence({
  nativePosts: Array.from({ length: 35 }, (_, index) => ({
    status: 'public_verified',
    submittedAt: new Date(now - (index + 1) * 60 * 1000).toISOString()
  })),
  externalPosts: [{
    status: 'rejected_by_filo',
    attemptedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString()
  }],
  now,
  maxDaily: 36
});
assert.equal(sharedRollingCap.allowed, false);
assert.equal(sharedRollingCap.status, 'daily_limit_reached');
assert.equal(sharedRollingCap.todayCount, 36);
assert.equal(
  sharedRollingCap.nextAllowedAt,
  new Date(now - 2 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000).toISOString()
);
console.log('FILO_SHARED_PUBLICATION_CADENCE_TESTS_OK');
