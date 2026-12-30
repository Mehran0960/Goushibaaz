'use strict';

// The 40-minute publishing interval starts only after a publication is confirmed public.
// Every actual submission still counts toward the independent rolling 24-hour operation cap.
const DEFAULT_MIN_PUBLICATION_GAP_MS = 40 * 60 * 1000;
const DEFAULT_MAX_DAILY_PUBLICATIONS = 36;
const OPERATION_STATUSES = new Set([
  'public_verified',
  'published',
  'submit_started',
  'submitted_pending_approval',
  'submitted_unconfirmed',
  'submit_result_unconfirmed',
  'upload_staged_unpublished',
  'rejected_by_filo',
  'retryable_filo_failure'
]);
const SUCCESSFUL_PUBLICATION_STATUSES = new Set(['public_verified', 'published']);

function operationTimestamp(post) {
  if (!post || typeof post !== 'object') return null;
  const value = post.submissionStartedAt || post.submittedAt || post.attemptedAt ||
    post.publishedAt || post.checkedAt || post.at;
  const timestamp = Date.parse(value || '');
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isPublicationOperation(post) {
  return Boolean(post && OPERATION_STATUSES.has(String(post.status || '')));
}

function isSuccessfulPublication(post) {
  return Boolean(post && SUCCESSFUL_PUBLICATION_STATUSES.has(String(post.status || '')));
}

function successfulPublicationTimestamp(post) {
  if (!isSuccessfulPublication(post)) return null;
  const fields = [
    post.publicVerifiedAt,
    post.verifiedAt,
    post.publishedAt,
    post.submittedAt,
    post.submissionStartedAt,
    post.attemptedAt,
    post.checkedAt,
    post.at
  ];
  for (const value of fields) {
    const timestamp = Date.parse(value || '');
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return null;
}

function collectTimes(posts, timestampFor, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return (Array.isArray(posts) ? posts : [])
    .map(timestampFor)
    .filter(timestamp => Number.isFinite(timestamp) && timestamp <= nowMs)
    .sort((a, b) => a - b);
}

function getCombinedPublicationOperationTimes({
  nativePosts = [],
  externalPosts = [],
  now = Date.now()
} = {}) {
  const posts = [...(Array.isArray(nativePosts) ? nativePosts : []),
    ...(Array.isArray(externalPosts) ? externalPosts : [])].filter(isPublicationOperation);
  return collectTimes(posts, operationTimestamp, now);
}

function getCombinedSuccessfulPublicationTimes({
  nativePosts = [],
  externalPosts = [],
  now = Date.now()
} = {}) {
  const posts = [...(Array.isArray(nativePosts) ? nativePosts : []),
    ...(Array.isArray(externalPosts) ? externalPosts : [])].filter(isSuccessfulPublication);
  return collectTimes(posts, successfulPublicationTimestamp, now);
}

function evaluatePublicationCadence({
  nativePosts = [],
  externalPosts = [],
  now = Date.now(),
  minGapMs = DEFAULT_MIN_PUBLICATION_GAP_MS,
  maxDaily = DEFAULT_MAX_DAILY_PUBLICATIONS
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const safeGap = Math.max(0, Number(minGapMs) || 0);
  const operationTimes = getCombinedPublicationOperationTimes({
    nativePosts, externalPosts, now: nowMs
  });
  const successfulTimes = getCombinedSuccessfulPublicationTimes({
    nativePosts, externalPosts, now: nowMs
  });
  const windowStart = nowMs - 24 * 60 * 60 * 1000;
  const rolling24h = operationTimes.filter(timestamp => timestamp > windowStart);
  const todayCount = rolling24h.length;
  const lastOperationMs = operationTimes.at(-1) ?? null;
  const lastSuccessfulPublicationMs = successfulTimes.at(-1) ?? null;
  const gapNextEligibleMs = lastSuccessfulPublicationMs === null
    ? null
    : lastSuccessfulPublicationMs + safeGap;
  const cooldown = gapNextEligibleMs !== null && gapNextEligibleMs > nowMs;
  const validDailyCap = Number.isFinite(Number(maxDaily)) && Number(maxDaily) > 0
    ? Number(maxDaily)
    : null;
  const dailyLimit = validDailyCap !== null && todayCount >= validDailyCap;
  const dailyReleaseIndex = dailyLimit ? todayCount - validDailyCap : -1;
  const dailyLimitReleaseMs = dailyLimit
    ? rolling24h[dailyReleaseIndex] + 24 * 60 * 60 * 1000
    : null;
  const blocked = cooldown || dailyLimit;
  const nextAllowedMs = Math.max(
    cooldown ? gapNextEligibleMs : nowMs,
    dailyLimit ? dailyLimitReleaseMs : nowMs
  );

  return {
    allowed: !blocked,
    status: dailyLimit ? 'daily_limit_reached' : cooldown ? 'publication_cooldown' : 'allowed',
    todayCount,
    maxDaily: validDailyCap,
    minGapMs: safeGap,
    lastOperationAt: lastOperationMs === null ? null : new Date(lastOperationMs).toISOString(),
    lastSuccessfulPublicationAt: lastSuccessfulPublicationMs === null
      ? null : new Date(lastSuccessfulPublicationMs).toISOString(),
    nextAllowedAt: blocked ? new Date(nextAllowedMs).toISOString() : null,
    remainingMs: blocked ? Math.max(0, nextAllowedMs - nowMs) : 0
  };
}

module.exports = {
  DEFAULT_MIN_PUBLICATION_GAP_MS,
  DEFAULT_MAX_DAILY_PUBLICATIONS,
  OPERATION_STATUSES,
  SUCCESSFUL_PUBLICATION_STATUSES,
  operationTimestamp,
  isPublicationOperation,
  isSuccessfulPublication,
  successfulPublicationTimestamp,
  getCombinedPublicationOperationTimes,
  getCombinedSuccessfulPublicationTimes,
  evaluatePublicationCadence
};
