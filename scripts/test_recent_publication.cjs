'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_LOOKBACK_HOURS,
  parsePublicationTimestamp,
  publicationAgeHours,
  isPublishedWithinLookback
} = require('./recent_publication.cjs');

const now = Date.parse('2026-12-05T12:00:00.000Z');
const within = Date.parse('2026-12-01T12:00:00.000Z');
const outside = Date.parse('2026-11-28T11:59:59.000Z');

assert.equal(DEFAULT_LOOKBACK_HOURS, 168);
assert.equal(parsePublicationTimestamp('2026-12-01T12:00:00.000Z'), within);
assert.equal(parsePublicationTimestamp(String(Math.floor(within / 1000))), within);
assert.equal(parsePublicationTimestamp(String(within)), within);
assert.equal(parsePublicationTimestamp('not-a-date'), null);
assert.equal(parsePublicationTimestamp('2026'), null,
  'year-only metadata is ambiguous and must not satisfy the publication-date gate');
assert.equal(parsePublicationTimestamp('December 4, 2026'), null,
  'free-form dates must be treated as unverified');
assert.equal(parsePublicationTimestamp('2026-12-04'), Date.parse('2026-12-04T00:00:00.000Z'),
  'unambiguous ISO calendar dates may be used conservatively');
assert.equal(parsePublicationTimestamp('2026-02-31'), null,
  'invalid calendar dates must be rejected');
assert.equal(publicationAgeHours(within, now), 96);
assert.equal(isPublishedWithinLookback(within, now), true);
assert.equal(isPublishedWithinLookback(outside, now), false);
assert.equal(isPublishedWithinLookback(null, now), false,
  'unknown publication dates must not be presented as seven-day content');
assert.equal(isPublishedWithinLookback(now + 1000, now), false,
  'future publication timestamps must be rejected');
assert.equal(isPublishedWithinLookback(now - 169 * 60 * 60 * 1000, now), false);
assert.equal(isPublishedWithinLookback(now - 167 * 60 * 60 * 1000, now), true);

console.log('RECENT_PUBLICATION_TESTS_PASSED');
