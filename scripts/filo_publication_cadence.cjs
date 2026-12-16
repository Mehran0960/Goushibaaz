'use strict';

// 36 equally spaced slots across a rolling 24-hour window: one operation every 40 minutes.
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
  'rejected_by_filo'
]);

function operationTimestamp(post) {
  if (!post || typeof post !== 'object') return null;
  const value = post.submittedAt || post.attemptedAt || post.publishedAt || post.checkedAt || post.at;
  const timestamp = Date.parse(value || '');
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isPublicationOperation(post) {
  return Boolean(post && OPERATION_STATUSES.has(String(post.status || '')));
}

function getCombinedPublicationOperationTimes({
  nativePosts = [],
  externalPosts = [],
  now = Date.now()
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return [...(Array.isArray(nativePosts) ? nativePosts : []),
    ...(Array.isArray(externalPosts) ? externalPosts : [])]
    .filter(isPublicationOperation)
    .map(operationTimestamp)
    .filter(timestamp => Number.isFinite(timestamp) && timestamp <= nowMs)
    .sort((a, b) => a - b);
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
  const times = getCombinedPublicationOperationTimes({ nativePosts, externalPosts, now: nowMs });
  const windowStart = nowMs - 24 * 60 * 60 * 1000;
  const rolling24h = times.filter(timestamp => timestamp > windowStart);
  const todayCount = rolling24h.length;
  const lastOperationMs = times.at(-1) ?? null;
  const gapNextEligibleMs = lastOperationMs === null ? null : lastOperationMs + safeGap;
  const cooldown = gapNextEligibleMs !== null && gapNextEligibleMs > nowMs;
  const validDailyCap = Number.isFinite(Number(maxDaily)) && Number(maxDaily) > 0
    ? Number(maxDaily)
    : null;
  const dailyLimit = validDailyCap !== null && todayCount >= validDailyCap;
  // When already over the cap, wait until enough old operations expire from the rolling window.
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
    nextAllowedAt: blocked ? new Date(nextAllowedMs).toISOString() : null,
    remainingMs: blocked ? Math.max(0, nextAllowedMs - nowMs) : 0
  };
}


const DEFAULT_MIN_LICENSED_UPLOAD_GAP_MS = 15 * 60 * 1000;
const DEFAULT_MIN_CROSS_LANE_PUBLICATION_GAP_MS = 5 * 60 * 1000;

/**
 * Fresh, item-level rights-cleared uploads use an independent 15-minute cadence.
 * Native Filo reposts do not consume this lane's spacing or daily count. The
 * short cross-lane gap only prevents two publication methods from firing back-to-back.
 */
function evaluateLicensedUploadCadence({
  nativePosts = [],
  externalPosts = [],
  now = Date.now(),
  minGapMs = DEFAULT_MIN_LICENSED_UPLOAD_GAP_MS,
  crossLaneGapMs = DEFAULT_MIN_CROSS_LANE_PUBLICATION_GAP_MS
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const safeGap = Math.max(0, Number(minGapMs) || 0);
  const safeCrossLaneGap = Math.max(0, Number(crossLaneGapMs) || 0);
  const licensedTimes = getCombinedPublicationOperationTimes({
    nativePosts: [],
    externalPosts,
    now: nowMs
  });
  const nativeTimes = getCombinedPublicationOperationTimes({
    nativePosts,
    externalPosts: [],
    now: nowMs
  });
  const lastLicensedAt = licensedTimes.at(-1) ?? null;
  const lastNativeAt = nativeTimes.at(-1) ?? null;
  const uploadNextAt = lastLicensedAt === null ? null : lastLicensedAt + safeGap;
  const crossLaneNextAt = lastNativeAt === null ? null : lastNativeAt + safeCrossLaneGap;
  const blockedByUploadGap = uploadNextAt !== null && uploadNextAt > nowMs;
  const blockedByCrossLaneGap = crossLaneNextAt !== null && crossLaneNextAt > nowMs;
  const blocked = blockedByUploadGap || blockedByCrossLaneGap;
  const nextAllowedAt = blocked
    ? Math.max(
      blockedByUploadGap ? uploadNextAt : nowMs,
      blockedByCrossLaneGap ? crossLaneNextAt : nowMs
    )
    : null;
  const windowStart = nowMs - 24 * 60 * 60 * 1000;
  const uploadOperations24h = licensedTimes.filter(timestamp => timestamp > windowStart).length;
  const reasons = [];
  if (blockedByUploadGap) reasons.push('licensed_upload_15_minute_gap');
  if (blockedByCrossLaneGap) reasons.push('cross_lane_safety_gap');

  return {
    allowed: !blocked,
    status: !blocked ? 'allowed'
      : blockedByUploadGap ? 'licensed_upload_cooldown' : 'cross_lane_safety_gap',
    uploadOperations24h,
    maxDaily: null,
    minGapMs: safeGap,
    crossLaneGapMs: safeCrossLaneGap,
    lastUploadAt: lastLicensedAt === null ? null : new Date(lastLicensedAt).toISOString(),
    lastNativePublicationAt: lastNativeAt === null ? null : new Date(lastNativeAt).toISOString(),
    nextAllowedAt: nextAllowedAt === null ? null : new Date(nextAllowedAt).toISOString(),
    remainingMs: nextAllowedAt === null ? 0 : Math.max(0, nextAllowedAt - nowMs),
    reasons
  };
}

module.exports = {
  DEFAULT_MIN_PUBLICATION_GAP_MS,
  DEFAULT_MAX_DAILY_PUBLICATIONS,
  DEFAULT_MIN_LICENSED_UPLOAD_GAP_MS,
  DEFAULT_MIN_CROSS_LANE_PUBLICATION_GAP_MS,
  OPERATION_STATUSES,
  operationTimestamp,
  isPublicationOperation,
  getCombinedPublicationOperationTimes,
  evaluatePublicationCadence,
  evaluateLicensedUploadCadence
};
