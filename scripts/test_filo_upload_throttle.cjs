'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULT_RATE_LIMIT_BACKOFF_MS,
  parseRetryAfter,
  detectExternalUploadCooldown,
  activeExternalUploadCooldown
} = require('./filo_upload_throttle.cjs');

const now = Date.parse('2026-12-16T12:00:00.000Z');

assert.equal(parseRetryAfter('300', now), now + 5 * 60 * 1000);
assert.equal(parseRetryAfter(new Date(now + 12 * 60 * 1000).toUTCString(), now), now + 12 * 60 * 1000);
assert.equal(parseRetryAfter('invalid', now), null);

const explicitUploadQuota = detectExternalUploadCooldown({
  httpStatus: 200,
  errorText: 'شما در روز بیشتر از 36 ویدئو نمی‌توانید آپلود کنید',
  now
});
assert.equal(explicitUploadQuota.reason, 'explicit_daily_external_upload_quota');
assert.equal(Date.parse(explicitUploadQuota.retryAfterAt), now + 24 * 60 * 60 * 1000);

// The existing native repost quota must not throttle this separate upload lane.
assert.equal(detectExternalUploadCooldown({
  httpStatus: 200,
  errorText: 'شما در روز بیشتر از 36 نمی‌توانید بازنشر کنید!',
  now
}), null);

const retryHeader = detectExternalUploadCooldown({
  httpStatus: 429,
  errorText: 'rate limited',
  retryAfter: '420',
  now
});
assert.equal(retryHeader.reason, 'http_429_retry_after');
assert.equal(Date.parse(retryHeader.retryAfterAt), now + 7 * 60 * 1000);

const fallback = detectExternalUploadCooldown({ httpStatus: 429, now });
assert.equal(fallback.reason, 'http_429_default_backoff');
assert.equal(Date.parse(fallback.retryAfterAt), now + DEFAULT_RATE_LIMIT_BACKOFF_MS);

assert.equal(detectExternalUploadCooldown({ httpStatus: 403, errorText: 'forbidden', now }), null);

const active = activeExternalUploadCooldown({
  externalUploadCooldown: { retryAfterAt: new Date(now + 3600000).toISOString(), reason: 'test' }
}, now);
assert.equal(active.reason, 'test');
assert.equal(activeExternalUploadCooldown({
  externalUploadCooldown: { retryAfterAt: new Date(now - 1000).toISOString() }
}, now), null);

console.log('FILO_UPLOAD_THROTTLE_TESTS_OK');
