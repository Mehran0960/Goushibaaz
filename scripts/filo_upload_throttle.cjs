'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 15 * 60 * 1000;

function parseRetryAfter(value, nowMs = Date.now()) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return nowMs + Math.min(seconds * 1000, 7 * DAY_MS);
  }
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) && timestamp > nowMs
    ? Math.min(timestamp, nowMs + 7 * DAY_MS)
    : null;
}

function detectExternalUploadCooldown({
  httpStatus,
  errorText = '',
  retryAfter = null,
  now = Date.now()
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const normalized = String(errorText || '')
    .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fa-IR');
  const mentionsDailyWindow = /(?:daily|per\s+day|روزانه|در\s*روز)/iu.test(normalized);
  const mentionsUpload = /(?:upload|آپلود|بارگذاری)/iu.test(normalized);
  const mentionsRestriction = /(?:limit|quota|maximum|max\b|سقف|حداکثر|محدودیت|نمی\s*توان|مجاز\s*نیست|بیشتر\s*از|تکمیل|پر\b)/iu.test(normalized);

  // The known native-repost limit must not spill into licensed uploads.
  // Only an explicit daily *upload* restriction activates the 24-hour guard.
  if (mentionsDailyWindow && mentionsUpload && mentionsRestriction) {
    return {
      retryAfterAt: new Date(nowMs + DAY_MS).toISOString(),
      reason: 'explicit_daily_external_upload_quota'
    };
  }

  if (Number(httpStatus) === 429) {
    const retryAt = parseRetryAfter(retryAfter, nowMs) ||
      (nowMs + DEFAULT_RATE_LIMIT_BACKOFF_MS);
    return {
      retryAfterAt: new Date(retryAt).toISOString(),
      reason: retryAfter ? 'http_429_retry_after' : 'http_429_default_backoff'
    };
  }

  return null;
}

function activeExternalUploadCooldown(state, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const cooldown = state && state.externalUploadCooldown;
  const retryAt = Date.parse(cooldown && cooldown.retryAfterAt || '');
  if (!Number.isFinite(retryAt) || retryAt <= nowMs) return null;
  return {
    retryAfterAt: new Date(retryAt).toISOString(),
    reason: String(cooldown.reason || 'external_upload_throttled')
  };
}

module.exports = {
  DAY_MS,
  DEFAULT_RATE_LIMIT_BACKOFF_MS,
  parseRetryAfter,
  detectExternalUploadCooldown,
  activeExternalUploadCooldown
};
