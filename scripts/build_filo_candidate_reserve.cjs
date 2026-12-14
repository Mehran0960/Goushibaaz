'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_PATHS = {
  trendIntelligence: path.join('state', 'trend-intelligence.json'),
  platformTrends: path.join('state', 'platform-trends.json'),
  filoSearch: path.join('state', 'filo-global-search-candidates.json'),
  shortsPriority: path.join('state', 'shorts-priority.json'),
  nativeLedger: path.join('state', 'filo-native-republished.json'),
  output: path.join('state', 'filo-candidate-reserve.json')
};

const MAX_OBSERVATION_AGE_HOURS = 48;
const MAX_PUBLICATION_AGE_HOURS = 7 * 24;
const MAX_TREND_FALLBACK_AGE_HOURS = 30 * 24;
const MIN_TREND_FALLBACK_VIEWS = 500;
const MIN_TREND_FALLBACK_SCORE = 35;
const MIN_POPULAR_SHORTS_WATCHLIST_VIEWS = 5000;
const MIN_HISTORY_SAMPLES = 3;
const MIN_HISTORY_SPAN_MS = 10 * 60 * 1000;
const MAX_ACCELERATION_BURST_GAP_MS = 2 * 60 * 1000;
const MIN_ACCELERATION_INTERVAL_MS = 4 * 60 * 1000;
const MAX_RESERVE_CANDIDATES = 1000;
const PERSIAN_LETTER = /[\u0600-\u06FF]/u;

function firstDefined(object, keys) {
  for (const key of keys) {
    const value = object && object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).replace(/[۰-۹٠-٩]/g, character => {
    const persian = '۰۱۲۳۴۵۶۷۸۹';
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    const index = persian.indexOf(character);
    return String(index >= 0 ? index : arabic.indexOf(character));
  }).replace(/,/g, '');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRelativeAgeHours(value) {
  const text = String(value || '').trim().toLocaleLowerCase('fa-IR');
  if (!text) return null;
  if (/(?:نیم|نصف)\s*ساعت\s*(?:پیش|قبل)/u.test(text)) return 0.5;
  const normalized = text.replace(/[۰-۹٠-٩]/g, character => {
    const persian = '۰۱۲۳۴۵۶۷۸۹';
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    const index = persian.indexOf(character);
    return String(index >= 0 ? index : arabic.indexOf(character));
  });
  const match = normalized.match(/(\d+(?:\.\d+)?)\s*(ثانیه|دقیقه|ساعت|روز|هفته|ماه|سال|seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s*(?:پیش|قبل|ago)/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLocaleLowerCase('fa-IR');
  if (!Number.isFinite(amount) || amount < 0) return null;
  const factor = /^(?:ثانیه|seconds?)$/i.test(unit) ? 1 / 3600
    : /^(?:دقیقه|minutes?)$/i.test(unit) ? 1 / 60
      : /^(?:ساعت|hours?)$/i.test(unit) ? 1
        : /^(?:روز|days?)$/i.test(unit) ? 24
          : /^(?:هفته|weeks?)$/i.test(unit) ? 24 * 7
            : /^(?:ماه|months?)$/i.test(unit) ? 24 * 30
              : 24 * 365;
  return amount * factor;
}

function parseTimestamp(value, nowMs = Date.now()) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' || /^\d{9,13}$/.test(String(value).trim())) {
    const numeric = numberOrNull(value);
    if (numeric === null) return null;
    const milliseconds = numeric < 1e11 ? numeric * 1000 : numeric;
    return Number.isFinite(milliseconds) ? milliseconds : null;
  }
  const parsed = Date.parse(String(value));
  if (Number.isFinite(parsed)) return parsed;
  const ageHours = parseRelativeAgeHours(value);
  return ageHours === null ? null : nowMs - ageHours * 3600000;
}

function publishedTimestamp(item, nowMs, observedAtMs = null) {
  const raw = firstDefined(item, [
    'published_at', 'publishedAt', 'publish_date', 'publishDate',
    'published', 'create_date', 'created_at', 'createdAt'
  ]);
  const parsed = parseTimestamp(raw, nowMs);
  if (parsed !== null) return parsed;
  const ageHours = numberOrNull(firstDefined(item, ['age_hours', 'ageHours', 'content_age_hours']));
  if (ageHours !== null && ageHours >= 0 && ageHours <= MAX_TREND_FALLBACK_AGE_HOURS &&
      Number.isFinite(observedAtMs)) {
    return observedAtMs - ageHours * 3600000;
  }
  return null;
}

function observedTimestamp(item, snapshotAt, nowMs) {
  const raw = firstDefined(item, [
    'metrics_observed_at', 'metricsObservedAt', 'lastMetricsFetchedAt',
    'sourceObservationAt', 'last_seen_at', 'lastSeenAt',
    'discovered_at', 'discoveredAt', 'observed_at', 'observedAt', 'updated_at'
  ]);
  return parseTimestamp(raw, nowMs) ?? parseTimestamp(snapshotAt, nowMs);
}

function canonicalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(?:utm_.+|fbclid|gclid|si|feature|ref_src)$/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id ? 'https://www.youtube.com/watch?v=' + id : '';
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const id = parsed.searchParams.get('v') ||
        parsed.pathname.match(/\/(?:shorts|embed)\/([^/?]+)/)?.[1];
      return id ? 'https://www.youtube.com/watch?v=' + id : parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
    parsed.search = parsed.searchParams.toString();
    return parsed.origin + parsed.pathname.replace(/\/+$/, '') +
      (parsed.search ? '?' + parsed.search : '');
  } catch {
    return '';
  }
}

function hasPersianTitle(title) {
  const value = String(title || '');
  const letters = value.match(/[\u0600-\u06FF]/gu) || [];
  const latinLetters = value.match(/[a-z]/giu) || [];
  return letters.length >= 5 && letters.length >= latinLetters.length * 0.35;
}

function canonicalizeCandidateTitle(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase('fa-IR')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/https?:\/\/\S+|www\.\S+|@[\p{L}\p{N}_.-]+|#[\p{L}\p{N}_]+/giu, ' ')
    .replace(/[\u064B-\u065F\u0670\u200c\u200e\u200f\u0640]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isSpecificDuplicateTitleKey(value) {
  const key = canonicalizeCandidateTitle(value);
  return key.length >= 28 && new Set(key.split(' ').filter(token => token.length > 1)).size >= 4
    ? key
    : '';
}

function inferPlatform(item, fallbackPlatform) {
  const candidates = [
    String(firstDefined(item, ['platform', 'source_platform', 'sourcePlatform', 'network']) || '').toLowerCase(),
    String(firstDefined(item, ['source', 'source_channel', 'sourceChannel']) || '').toLowerCase(),
    String(firstDefined(item, ['url', 'source_url', 'sourceUrl', 'video_url', 'youtube_url']) || '').toLowerCase(),
    String(fallbackPlatform || '').toLowerCase()
  ].filter(Boolean);
  for (const value of candidates) {
    if (value === 'youtube_cc' || value === 'youtube_shorts' || value === 'youtube_global_chart' ||
        value.includes('youtube') || value.includes('youtu.be')) return 'youtube';
    if (value.includes('telegram') || value.includes('t.me/')) return 'telegram';
    if (value.includes('aparat')) return 'aparat';
    if (value.includes('instagram')) return 'instagram';
    if (value.includes('tiktok')) return 'tiktok';
    if (value.includes('facebook')) return 'facebook';
    if (value.includes('reddit')) return 'reddit';
    if (value.includes('twitter') || value === 'x' || value.includes('x.com')) return 'x';
    if (value.includes('vimeo')) return 'vimeo';
    if (value.includes('dailymotion')) return 'dailymotion';
    if (value.includes('twitch')) return 'twitch';
    if (value.includes('snapchat')) return 'snapchat';
    if (value.includes('likee')) return 'likee';
    if (value.includes('kwai')) return 'kwai';
    if (value.includes('bilibili')) return 'bilibili';
    if (value.includes('rutube.ru')) return 'rutube';
    if (value.includes('vk.com') || value.includes('vk.ru') || value.includes('vkvideo.ru')) return 'vk';
    if (value.includes('threads.com') || value.includes('threads.net')) return 'threads';
    if (value.includes('filo') || value.includes('ifilo.net')) return 'filo';
  }
  return candidates.find(value => value !== 'social') || candidates[0] || 'unknown';
}

function observedHistoryRate(history, nowMs) {
  const byTimestamp = new Map();
  for (const sample of Array.isArray(history) ? history : []) {
    const at = parseTimestamp(firstDefined(sample, ['at', 'timestamp', 'observed_at', 'observedAt']), nowMs);
    const views = numberOrNull(firstDefined(sample, [
      'value', 'count', 'views', 'view_count', 'share_count', 'shares',
      'comment_count', 'comments', 'reply_count', 'replyCount',
      'favorite_count', 'favorites', 'like_count', 'likes'
    ]));
    if (at === null || views === null || at > nowMs ||
        nowMs - at > MAX_OBSERVATION_AGE_HOURS * 3600000) continue;
    byTimestamp.set(at, { at, views });
  }
  const samples = [...byTimestamp.values()].sort((a, b) => a.at - b.at);
  if (samples.length < MIN_HISTORY_SAMPLES) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const elapsedMs = last.at - first.at;
  if (elapsedMs < MIN_HISTORY_SPAN_MS || last.views < first.views) return null;
  return (last.views - first.views) / (elapsedMs / 3600000);
}

function observedHistoryAcceleration(history, nowMs) {
  const byTimestamp = new Map();
  for (const sample of Array.isArray(history) ? history : []) {
    const at = parseTimestamp(firstDefined(sample, ['at', 'timestamp', 'observed_at', 'observedAt']), nowMs);
    const value = numberOrNull(firstDefined(sample, [
      'value', 'count', 'plays', 'play_count', 'views', 'view_count',
      'share_count', 'shares', 'favorite_count', 'favorites', 'like_count', 'likes'
    ]));
    if (at === null || value === null || at > nowMs ||
        nowMs - at > MAX_OBSERVATION_AGE_HOURS * 3600000) continue;
    byTimestamp.set(at, { at, value });
  }

  const samples = [...byTimestamp.values()].sort((a, b) => a.at - b.at);
  // Collapse rapid polling bursts into one observation, keeping the latest
  // counter in each burst. Then require meaningful gaps between the resulting
  // measurement windows before deriving acceleration.
  const bursts = [];
  for (const sample of samples) {
    const previous = bursts[bursts.length - 1];
    if (!previous || sample.at - previous.at > MAX_ACCELERATION_BURST_GAP_MS) {
      bursts.push(sample);
    } else {
      bursts[bursts.length - 1] = sample;
    }
  }
  const spaced = [];
  for (const sample of bursts) {
    if (!spaced.length || sample.at - spaced[spaced.length - 1].at >= MIN_ACCELERATION_INTERVAL_MS) {
      spaced.push(sample);
    }
  }
  const lastThree = spaced.slice(-3);
  if (lastThree.length < 3) return null;

  const [first, previous, latest] = lastThree;
  const previousHours = (previous.at - first.at) / 3600000;
  const latestHours = (latest.at - previous.at) / 3600000;
  if (!(previousHours > 0) || !(latestHours > 0)) return null;

  const previousVelocity = (previous.value - first.value) / previousHours;
  const latestVelocity = (latest.value - previous.value) / latestHours;
  const averageIntervalHours = (previousHours + latestHours) / 2;
  if (!(averageIntervalHours > 0)) return null;
  return (latestVelocity - previousVelocity) / averageIntervalHours;
}

function accelerationTrend(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'unmeasured';
  if (value > 0) return 'accelerating';
  if (value < 0) return 'decelerating';
  return 'flat';
}

function scaleTrendScore(item) {
  const raw = numberOrNull(firstDefined(item, [
    'trend_score', 'trendScore', 'externalTopicTrendScore',
    'topic_demand_score', 'topicDemandScore', 'trend_signal_score'
  ]));
  const momentum = numberOrNull(item && item.momentum_priority_score);
  let score = raw === null ? 0 : raw;
  if (momentum !== null) score = Math.max(score, momentum <= 10 ? momentum * 10 : momentum);
  const trafficValues = (Array.isArray(item && item.globalTrendSearchMatches)
    ? item.globalTrendSearchMatches : [])
    .map(match => numberOrNull(firstDefined(match, ['trendTraffic', 'traffic', 'searchVolume'])))
    .filter(value => value !== null && value > 0);
  if (trafficValues.length) {
    const normalizedTraffic = Math.min(100, Math.log1p(Math.max(...trafficValues)) / Math.log1p(10000) * 100);
    score = Math.max(score, normalizedTraffic);
  }
  return Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
}

function hasTrustedMetric(value, kind) {
  return value !== null && /^(?:observed|measured|observed_history|verified)$/i.test(String(kind || ''));
}

function verifiedMetric(value, kind) {
  return hasTrustedMetric(value, kind) && value > 0;
}

function rightsState(item) {
  const raw = String(firstDefined(item, [
    'rights_status', 'rightsStatus', 'permission_status', 'rights_decision', 'rightsDecision', 'license_status'
  ]) || '').trim();
  const normalized = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if ([
    'rights_cleared', 'verified_authorized', 'creator_permission_verified',
    'permission_verified', 'republication_authorized'
  ].includes(normalized)) return 'rights_cleared_claimed';
  if (normalized) return raw;
  if (item && (item.republication_authorized === true || item.creator_permission_verified === true)) {
    return 'permission_claimed_not_independently_verified';
  }
  return 'not_assessed';
}

function normalizeCandidate(item, fallbackPlatform, snapshotAt, nowMs) {
  if (!item || typeof item !== 'object') return null;
  const platformHint = inferPlatform(item, fallbackPlatform);
  const rawUrl = firstDefined(item, ['url', 'source_url', 'video_url', 'sourceUrl', 'permalink', 'youtube_url']);
  const fallbackCode = String(firstDefined(item, ['video_code', 'videoCode', 'code']) || '').trim();
  const url = canonicalizeUrl(rawUrl || (platformHint === 'filo' && /^[A-Za-z0-9_-]{5,40}$/.test(fallbackCode)
    ? 'https://ifilo.net/v/' + fallbackCode : ''));
  const title = String(firstDefined(item, ['title', 'video_title', 'name', 't']) || '').replace(/\s+/g, ' ').trim();
  if (!url || title.length < 8 || !hasPersianTitle(title)) return null;

  const platform = platformHint;
  const observedAtMs = observedTimestamp(item, snapshotAt, nowMs);
  if (observedAtMs === null || observedAtMs > nowMs + 5 * 60000 ||
      nowMs - observedAtMs > MAX_OBSERVATION_AGE_HOURS * 3600000) return null;

  const publishedAtMs = publishedTimestamp(item, nowMs, observedAtMs);
  const ageHours = publishedAtMs === null ? null : (observedAtMs - publishedAtMs) / 3600000;
  if (ageHours !== null && (ageHours < -0.1 || ageHours > MAX_TREND_FALLBACK_AGE_HOURS)) return null;

  const views = numberOrNull(firstDefined(item, [
    'views', 'last_views', 'lastViews', 'visit_count', 'view_count', 'viewCount', 'views_count'
  ]));
  const plays = numberOrNull(firstDefined(item, [
    'plays', 'play_count', 'playCount', 'last_plays', 'lastPlays'
  ]));
  const shares = numberOrNull(firstDefined(item, [
    'shares', 'share_count', 'shareCount', 'shares_count', 'forward_count', 'forwards'
  ]));
  const comments = numberOrNull(firstDefined(item, [
    'comments', 'comment_count', 'commentCount', 'comments_count', 'reply_count', 'replyCount'
  ]));
  const likes = numberOrNull(firstDefined(item, [
    'likes', 'like_count', 'likeCount', 'favorite_count', 'favoriteCount', 'favorites'
  ]));
  const observedPlayVelocity = numberOrNull(firstDefined(item, [
    'observed_plays_per_hour', 'observedPlaysPerHour'
  ]));
  const explicitPlayVelocity = observedPlayVelocity !== null
    ? observedPlayVelocity
    : numberOrNull(firstDefined(item, [
      'plays_velocity_per_hour', 'play_velocity_per_hour', 'playsPerHour', 'playVelocityPerHour'
    ]));
  const rawShortsObservedViewVelocity = numberOrNull(firstDefined(item, [
    'observed_views_per_hour', 'observedViewsPerHour'
  ]));
  // Some Shorts exports use numeric zero as a placeholder when no repeated
  // counter sample exists; only a positive value is a usable velocity signal.
  const shortsObservedViewVelocity = rawShortsObservedViewVelocity !== null &&
    rawShortsObservedViewVelocity > 0 ? rawShortsObservedViewVelocity : null;
  const viewsPerHourProxy = numberOrNull(firstDefined(item, [
    'views_per_hour_proxy', 'viewsPerHourProxy'
  ]));
  const explicitViewVelocity = shortsObservedViewVelocity !== null
    ? shortsObservedViewVelocity
    : numberOrNull(firstDefined(item, [
      'views_velocity_per_hour', 'velocity_per_hour', 'view_velocity_per_hour',
      'viewsPerHour', 'velocityPerHour'
    ]));
  const observedShareVelocity = numberOrNull(firstDefined(item, [
    'observed_shares_per_hour', 'observedSharesPerHour'
  ]));
  const explicitShareVelocity = observedShareVelocity !== null
    ? observedShareVelocity
    : numberOrNull(firstDefined(item, [
      'shares_velocity_per_hour', 'share_velocity_per_hour', 'sharesPerHour', 'shareVelocityPerHour'
    ]));
  const observedCommentVelocity = numberOrNull(firstDefined(item, [
    'observed_comments_per_hour', 'observedCommentsPerHour'
  ]));
  const explicitCommentVelocity = observedCommentVelocity !== null
    ? observedCommentVelocity
    : numberOrNull(firstDefined(item, [
      'comments_velocity_per_hour', 'comment_velocity_per_hour', 'commentsPerHour', 'commentVelocityPerHour'
    ]));
  const observedLikeVelocity = numberOrNull(firstDefined(item, [
    'observed_likes_per_hour', 'observedLikesPerHour',
    'observed_favorites_per_hour', 'observedFavoritesPerHour'
  ]));
  const explicitLikeVelocity = observedLikeVelocity !== null
    ? observedLikeVelocity
    : numberOrNull(firstDefined(item, [
      'likes_velocity_per_hour', 'like_velocity_per_hour', 'favorites_velocity_per_hour',
      'favorite_velocity_per_hour', 'likesPerHour', 'favoriteVelocityPerHour'
    ]));
  const genericVelocityKind = firstDefined(item, ['velocity_kind', 'velocityKind', 'metric_kind']);
  const playVelocityKind = observedPlayVelocity !== null ? 'observed'
    : firstDefined(item, ['plays_velocity_kind', 'play_velocity_kind', 'playsVelocityKind']) || genericVelocityKind;
  const viewVelocityKind = firstDefined(item, ['views_velocity_kind', 'view_velocity_kind', 'viewsVelocityKind']) || genericVelocityKind;
  const shareVelocityKind = observedShareVelocity !== null ? 'observed'
    : firstDefined(item, ['shares_velocity_kind', 'share_velocity_kind', 'sharesVelocityKind']) || genericVelocityKind;
  const commentVelocityKind = observedCommentVelocity !== null ? 'observed'
    : firstDefined(item, ['comments_velocity_kind', 'comment_velocity_kind', 'commentsVelocityKind']) || genericVelocityKind;
  const likeVelocityKind = observedLikeVelocity !== null ? 'observed'
    : firstDefined(item, ['likes_velocity_kind', 'like_velocity_kind', 'favorites_velocity_kind', 'favorite_velocity_kind']) || genericVelocityKind;

  const playHistoryRate = observedHistoryRate(firstDefined(item, [
    'playMetricHistory', 'play_metric_history', 'plays_history', 'play_history'
  ]), nowMs);
  const viewHistoryRate = observedHistoryRate(firstDefined(item, [
    'viewMetricHistory', 'view_metric_history', 'history', 'views_history', 'view_history'
  ]), nowMs);
  const shareHistoryRate = observedHistoryRate(firstDefined(item, [
    'shareMetricHistory', 'share_metric_history', 'shares_history', 'share_history', 'shareHistory'
  ]), nowMs);
  const commentHistoryRate = observedHistoryRate(firstDefined(item, [
    'commentMetricHistory', 'comment_metric_history', 'comments_history', 'comment_history', 'reply_history'
  ]), nowMs);
  const likeHistoryRate = observedHistoryRate(firstDefined(item, [
    'favoriteMetricHistory', 'favorite_metric_history', 'likeMetricHistory',
    'like_metric_history', 'likesMetricHistory', 'likes_metric_history',
    'likes_history', 'favorites_history', 'favorite_history', 'likeHistory'
  ]), nowMs);
  const playHistoryAcceleration = observedHistoryAcceleration(firstDefined(item, [
    'playMetricHistory', 'play_metric_history', 'plays_history', 'play_history'
  ]), nowMs);
  const viewHistoryAcceleration = observedHistoryAcceleration(firstDefined(item, [
    'viewMetricHistory', 'view_metric_history', 'history', 'views_history', 'view_history'
  ]), nowMs);
  const shareHistoryAcceleration = observedHistoryAcceleration(firstDefined(item, [
    'shareMetricHistory', 'share_metric_history', 'shares_history', 'share_history', 'shareHistory'
  ]), nowMs);
  const commentHistoryAcceleration = observedHistoryAcceleration(firstDefined(item, [
    'commentMetricHistory', 'comment_metric_history', 'comments_history', 'comment_history', 'reply_history'
  ]), nowMs);
  const likeHistoryAcceleration = observedHistoryAcceleration(firstDefined(item, [
    'favoriteMetricHistory', 'favorite_metric_history', 'likeMetricHistory',
    'like_metric_history', 'likesMetricHistory', 'likes_metric_history',
    'likes_history', 'favorites_history', 'favorite_history', 'likeHistory'
  ]), nowMs);
  const playVelocity = explicitPlayVelocity !== null ? explicitPlayVelocity : playHistoryRate;
  const viewVelocity = explicitViewVelocity !== null ? explicitViewVelocity : viewHistoryRate;
  const shareVelocity = explicitShareVelocity !== null ? explicitShareVelocity : shareHistoryRate;
  const commentVelocity = explicitCommentVelocity !== null ? explicitCommentVelocity : commentHistoryRate;
  const likeVelocity = explicitLikeVelocity !== null ? explicitLikeVelocity : likeHistoryRate;
  const effectivePlayVelocityKind = observedPlayVelocity !== null ? 'observed'
    : explicitPlayVelocity !== null ? playVelocityKind
      : playHistoryRate !== null ? 'observed_history' : playVelocityKind;
  const effectiveViewVelocityKind = shortsObservedViewVelocity !== null
    ? 'observed'
    : explicitViewVelocity !== null
      ? viewVelocityKind
      : viewHistoryRate !== null ? 'observed_history' : viewVelocityKind;
  const effectiveShareVelocityKind = observedShareVelocity !== null
    ? 'observed'
    : explicitShareVelocity !== null
      ? shareVelocityKind
      : shareHistoryRate !== null ? 'observed_history' : shareVelocityKind;
  const effectiveCommentVelocityKind = observedCommentVelocity !== null
    ? 'observed'
    : explicitCommentVelocity !== null
      ? commentVelocityKind
      : commentHistoryRate !== null ? 'observed_history' : commentVelocityKind;
  const effectiveLikeVelocityKind = observedLikeVelocity !== null
    ? 'observed'
    : explicitLikeVelocity !== null
      ? likeVelocityKind
      : likeHistoryRate !== null ? 'observed_history' : likeVelocityKind;
  const explicitPlayAcceleration = numberOrNull(firstDefined(item, [
    'plays_acceleration_per_hour2', 'play_acceleration_per_hour2', 'playAccelerationPerHour2',
    'observed_plays_acceleration_per_hour2'
  ]));
  const explicitViewAcceleration = numberOrNull(firstDefined(item, [
    'views_acceleration_per_hour2', 'acceleration_per_hour2', 'view_acceleration_per_hour2',
    'accelerationPerHour2'
  ]));
  const explicitShareAcceleration = numberOrNull(firstDefined(item, [
    'shares_acceleration_per_hour2', 'share_acceleration_per_hour2',
    'observed_shares_acceleration_per_hour2'
  ]));
  const explicitCommentAcceleration = numberOrNull(firstDefined(item, [
    'comments_acceleration_per_hour2', 'comment_acceleration_per_hour2',
    'observed_comments_acceleration_per_hour2'
  ]));
  const explicitLikeAcceleration = numberOrNull(firstDefined(item, [
    'likes_acceleration_per_hour2', 'like_acceleration_per_hour2',
    'favorites_acceleration_per_hour2', 'observed_likes_acceleration_per_hour2'
  ]));
  const playAcceleration = playHistoryAcceleration !== null ? playHistoryAcceleration : explicitPlayAcceleration;
  const viewAcceleration = viewHistoryAcceleration !== null ? viewHistoryAcceleration : explicitViewAcceleration;
  const shareAcceleration = shareHistoryAcceleration !== null ? shareHistoryAcceleration : explicitShareAcceleration;
  const commentAcceleration = commentHistoryAcceleration !== null ? commentHistoryAcceleration : explicitCommentAcceleration;
  const likeAcceleration = likeHistoryAcceleration !== null ? likeHistoryAcceleration : explicitLikeAcceleration;
  const playAccelerationKind = playHistoryAcceleration !== null ? 'observed_history'
    : explicitPlayAcceleration !== null ? 'observed' : null;
  const viewAccelerationKind = viewHistoryAcceleration !== null ? 'observed_history'
    : explicitViewAcceleration !== null ? 'observed' : null;
  const shareAccelerationKind = shareHistoryAcceleration !== null ? 'observed_history'
    : explicitShareAcceleration !== null ? 'observed' : null;
  const commentAccelerationKind = commentHistoryAcceleration !== null ? 'observed_history'
    : explicitCommentAcceleration !== null ? 'observed' : null;
  const likeAccelerationKind = likeHistoryAcceleration !== null ? 'observed_history'
    : explicitLikeAcceleration !== null ? 'observed' : null;
  const trendScore = scaleTrendScore(item);
  const staleSignal = item.stale_signal === true || item.staleSignal === true;
  const isShortsDiscoveryLead = /(?:youtube[_ -]?shorts|mediafarsi[_ -]?shorts)/i.test([
    fallbackPlatform,
    firstDefined(item, ['source_platform', 'sourcePlatform']),
    firstDefined(item, ['discovery_origin', 'discoveryOrigin']),
    firstDefined(item, ['source', 'source_type', 'sourceType'])
  ].filter(Boolean).join(' '));
  const playMetricAvailable = hasTrustedMetric(playVelocity, effectivePlayVelocityKind);
  const viewMetricAvailable = hasTrustedMetric(viewVelocity, effectiveViewVelocityKind);
  const shareMetricAvailable = hasTrustedMetric(shareVelocity, effectiveShareVelocityKind);
  const commentMetricAvailable = hasTrustedMetric(commentVelocity, effectiveCommentVelocityKind);
  const likeMetricAvailable = hasTrustedMetric(likeVelocity, effectiveLikeVelocityKind);
  const playGrowthVerified = verifiedMetric(playVelocity, effectivePlayVelocityKind);
  const viewGrowthVerified = verifiedMetric(viewVelocity, effectiveViewVelocityKind);
  const shareGrowthVerified = verifiedMetric(shareVelocity, effectiveShareVelocityKind);
  const commentGrowthVerified = verifiedMetric(commentVelocity, effectiveCommentVelocityKind);
  const likeGrowthVerified = verifiedMetric(likeVelocity, effectiveLikeVelocityKind);
  const engagementVelocity = (shareGrowthVerified ? shareVelocity : 0) +
    (commentGrowthVerified ? commentVelocity : 0) +
    (likeGrowthVerified ? likeVelocity : 0);
  const engagementAccelerationValues = [
    shareGrowthVerified ? shareAcceleration : null,
    commentGrowthVerified ? commentAcceleration : null,
    likeGrowthVerified ? likeAcceleration : null
  ].filter(value => value !== null && Number.isFinite(value));
  const engagementAcceleration = engagementAccelerationValues.length
    ? engagementAccelerationValues.reduce((sum, value) => sum + value, 0) : null;
  const engagementGrowthVerified = engagementVelocity > 0;
  const momentumMetric = playGrowthVerified ? 'plays'
    : viewGrowthVerified ? 'views'
      : engagementGrowthVerified ? 'engagement'
        : playMetricAvailable ? 'plays'
          : viewMetricAvailable ? 'views'
            : shareMetricAvailable || commentMetricAvailable || likeMetricAvailable ? 'engagement' : null;
  const momentumAccelerationPerHour2 = momentumMetric === 'plays' ? playAcceleration
    : momentumMetric === 'views' ? viewAcceleration
      : momentumMetric === 'engagement' ? engagementAcceleration : null;
  const momentumTrend = accelerationTrend(momentumAccelerationPerHour2);
  const hasPositiveMeasuredVelocity = playGrowthVerified || viewGrowthVerified || engagementGrowthVerified;
  const hasFreshAge = ageHours !== null && ageHours >= 0 && ageHours <= MAX_PUBLICATION_AGE_HOURS;
  const hasRankingAge = ageHours !== null && ageHours >= 0 && ageHours <= MAX_TREND_FALLBACK_AGE_HOURS;
  const socialEngagementCount = (shares || 0) + (comments || 0) + (likes || 0);
  const socialEngagementRatePercent = views !== null && views > 0
    ? Number((socialEngagementCount / views * 100).toFixed(3))
    : null;
  const hasHighSocialEngagement = socialEngagementRatePercent !== null &&
    socialEngagementRatePercent >= 1;
  // Owner priority: measured plays, measured views, measured engagement; then cumulative engagement before lifetime plays/views.
  let rankTier = 9;
  let candidateTier = 'watchlist';
  if (!hasRankingAge && hasPositiveMeasuredVelocity) {
    candidateTier = 'measured_velocity_age_unverified';
  }

  // Growth is ranked only from trusted measurements. When play/view velocity is
  // absent, shares, comments and likes form one combined engagement fallback.
  if (hasRankingAge && playGrowthVerified) {
    rankTier = 1;
    candidateTier = 'play_velocity';
  } else if (hasRankingAge && viewGrowthVerified) {
    rankTier = 2;
    candidateTier = 'view_velocity';
  } else if (hasRankingAge && engagementGrowthVerified) {
    rankTier = 3;
    candidateTier = 'engagement_velocity';
  } else if (hasFreshAge && socialEngagementCount > 0) {
    rankTier = 4;
    candidateTier = 'cumulative_social_engagement';
  } else if (hasFreshAge && plays !== null && plays > 0) {
    rankTier = 5;
    candidateTier = 'cumulative_play_fallback';
  } else if (hasFreshAge && views !== null && views > 0) {
    rankTier = 6;
    candidateTier = 'cumulative_view_fallback';
  } else if (hasRankingAge && views !== null && views >= MIN_TREND_FALLBACK_VIEWS &&
      trendScore >= MIN_TREND_FALLBACK_SCORE && !staleSignal) {
    rankTier = 7;
    candidateTier = 'trend_plus_popularity';
  } else if (isShortsDiscoveryLead && hasFreshAge && views !== null &&
      views >= MIN_POPULAR_SHORTS_WATCHLIST_VIEWS && !staleSignal) {
    rankTier = 8;
    candidateTier = 'popular_shorts_watchlist';
  }

  const signalEligible = rankTier <= 8 || (!hasRankingAge && hasPositiveMeasuredVelocity);
  if (!signalEligible) return null;

  const rawRightsStatus = rightsState(item);
  const directMediaUrl = canonicalizeUrl(firstDefined(item, [
    'direct_media_url', 'directMediaUrl', 'media_url', 'file_url'
  ]));
  const permissionProof = String(firstDefined(item, [
    'permission_proof_url', 'permissionProofUrl', 'license_url', 'licenseUrl'
  ]) || '').trim();
  const publicationReady = Boolean(
    hasFreshAge &&
    rawRightsStatus === 'rights_cleared_claimed' &&
    directMediaUrl &&
    permissionProof &&
    item.automatic_republication_allowed === true &&
    item.supported_filo_import === true
  );
  const id = crypto.createHash('sha256').update(platform + '\n' + url).digest('hex').slice(0, 24);
  return {
    id,
    platform,
    sourceGroup: String(fallbackPlatform || platform),
    sources: [String(fallbackPlatform || platform)],
    url,
    title,
    publishedAt: publishedAtMs === null ? null : new Date(publishedAtMs).toISOString(),
    observedAt: new Date(observedAtMs).toISOString(),
    contentAgeHoursAtObservation: ageHours === null ? null : Math.round(ageHours * 10) / 10,
    freshness: ageHours === null ? 'age_unverified'
      : ageHours <= 24 ? 'within_24h'
        : ageHours <= 72 ? 'within_72h'
          : ageHours <= MAX_PUBLICATION_AGE_HOURS ? 'within_7d' : 'within_30d_backfill',
    views,
    plays,
    shares,
    comments,
    likes,
    playsPerHour: playVelocity,
    viewsPerHour: viewVelocity,
    sharesPerHour: shareVelocity,
    commentsPerHour: commentVelocity,
    likesPerHour: likeVelocity,
    engagementPerHour: engagementVelocity || null,
    socialEngagementCount,
    viewsPerHourProxy,
    socialEngagementRatePercent,
    playsAccelerationPerHour2: playAcceleration,
    viewsAccelerationPerHour2: viewAcceleration,
    sharesAccelerationPerHour2: shareAcceleration,
    commentsAccelerationPerHour2: commentAcceleration,
    likesAccelerationPerHour2: likeAcceleration,
    playAccelerationKind,
    viewAccelerationKind,
    shareAccelerationKind,
    commentAccelerationKind,
    likeAccelerationKind,
    momentumMetric,
    momentumAccelerationPerHour2,
    momentumTrend,
    playMetricKind: effectivePlayVelocityKind || null,
    viewMetricKind: effectiveViewVelocityKind || null,
    shareMetricKind: effectiveShareVelocityKind || null,
    commentMetricKind: effectiveCommentVelocityKind || null,
    likeMetricKind: effectiveLikeVelocityKind || null,
    trendScore,
    staleSignal,
    contentLane: String(firstDefined(item, ['content_lane', 'contentLane', 'lane', 'topic']) || ''),
    candidateTier,
    rankTier,
    rightsStatus: rawRightsStatus,
    directMediaAvailable: Boolean(directMediaUrl),
    publicationReady,
    publicationBlockers: [
      ...(!hasFreshAge ? ['publication_age_not_verified_within_seven_days'] : []),
      ...(rawRightsStatus !== 'rights_cleared_claimed' ? ['item_level_republication_rights_not_verified'] : []),
      ...(!directMediaUrl ? ['approved_direct_media_file_missing'] : []),
      ...(!permissionProof ? ['permission_or_license_evidence_missing'] : []),
      ...(item.automatic_republication_allowed !== true ? ['automatic_republication_not_explicitly_enabled'] : []),
      ...(item.supported_filo_import !== true ? ['source_adapter_not_verified_for_filo'] : [])
    ],
    evidenceSource: String(firstDefined(item, ['source', 'source_type', 'sourceType']) || platform)
  };
}

function candidateSort(a, b) {
  if (a.rankTier !== b.rankTier) return a.rankTier - b.rankTier;
  if (a.rankTier === 4) {
    const countA = a.socialEngagementCount ?? 0;
    const countB = b.socialEngagementCount ?? 0;
    if (countA !== countB) return countB - countA;
  } else if (a.rankTier === 5 || a.rankTier === 6) {
    const key = a.rankTier === 5 ? 'plays' : 'views';
    const countA = a[key] ?? -1;
    const countB = b[key] ?? -1;
    if (countA !== countB) return countB - countA;
    const ageA = a.contentAgeHoursAtObservation ?? Number.POSITIVE_INFINITY;
    const ageB = b.contentAgeHoursAtObservation ?? Number.POSITIVE_INFINITY;
    if (ageA !== ageB) return ageA - ageB;
  } else if (a.rankTier >= 1 && a.rankTier <= 3) {
    const key = ({ 1: 'playsPerHour', 2: 'viewsPerHour', 3: 'engagementPerHour' })[a.rankTier];
    const rateA = a[key] ?? -1, rateB = b[key] ?? -1;
    if (rateA !== rateB) return rateB - rateA;
  }
  const accelerationA = a.momentumAccelerationPerHour2 ?? Number.NEGATIVE_INFINITY;
  const accelerationB = b.momentumAccelerationPerHour2 ?? Number.NEGATIVE_INFINITY;
  if (accelerationB !== accelerationA) return accelerationB - accelerationA;
  if (b.trendScore !== a.trendScore) return b.trendScore - a.trendScore;
  if ((b.views ?? -1) !== (a.views ?? -1)) return (b.views ?? -1) - (a.views ?? -1);
  return String(a.title).localeCompare(String(b.title), 'fa');
}

function mergeCandidateRecords(prior, candidate) {
  const preferred = candidateSort(candidate, prior) < 0 ? candidate : prior;
  return {
    ...preferred,
    sources: [...new Set([...(prior.sources || [prior.sourceGroup || prior.platform]),
      ...(candidate.sources || [candidate.sourceGroup || candidate.platform])])],
    trendScore: Math.max(prior.trendScore || 0, candidate.trendScore || 0),
    views: Math.max(prior.views || 0, candidate.views || 0) || null,
    plays: Math.max(prior.plays || 0, candidate.plays || 0) || null,
    shares: Math.max(prior.shares || 0, candidate.shares || 0) || null,
    comments: Math.max(prior.comments || 0, candidate.comments || 0) || null,
    likes: Math.max(prior.likes || 0, candidate.likes || 0) || null,
    playsPerHour: Math.max(prior.playsPerHour || 0, candidate.playsPerHour || 0) || null,
    viewsPerHour: Math.max(prior.viewsPerHour || 0, candidate.viewsPerHour || 0) || null,
    sharesPerHour: Math.max(prior.sharesPerHour || 0, candidate.sharesPerHour || 0) || null,
    commentsPerHour: Math.max(prior.commentsPerHour || 0, candidate.commentsPerHour || 0) || null,
    likesPerHour: Math.max(prior.likesPerHour || 0, candidate.likesPerHour || 0) || null,
    engagementPerHour: Math.max(prior.engagementPerHour || 0, candidate.engagementPerHour || 0) || null,
    socialEngagementCount: Math.max(prior.shares || 0, candidate.shares || 0) +
      Math.max(prior.comments || 0, candidate.comments || 0) +
      Math.max(prior.likes || 0, candidate.likes || 0),
    socialEngagementRatePercent: Math.max(
      prior.socialEngagementRatePercent || 0, candidate.socialEngagementRatePercent || 0
    ) || null,
    rankTier: Math.min(prior.rankTier, candidate.rankTier),
    candidateTier: prior.rankTier <= candidate.rankTier ? prior.candidateTier : candidate.candidateTier,
    observedAt: prior.observedAt > candidate.observedAt ? prior.observedAt : candidate.observedAt
  };
}

function snapshotHour(value, nowMs) {
  const parsed = parseTimestamp(value, nowMs);
  return parsed === null ? null : new Date(Math.floor(parsed / 3600000) * 3600000).toISOString();
}

function buildCandidateReserve({
  trendIntelligence = {},
  platformTrends = {},
  filoSearch = {},
  shortsPriority = {},
  nativeLedger = {},
  now = Date.now(),
  maxCandidates = MAX_RESERVE_CANDIDATES
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const sourceSnapshots = {
    trendIntelligence: snapshotHour(trendIntelligence.updated_at || trendIntelligence.updatedAt, nowMs),
    platformTrends: snapshotHour(platformTrends.updated_at || platformTrends.updatedAt, nowMs),
    filoSearch: snapshotHour(filoSearch.updatedAt || filoSearch.updated_at, nowMs),
    shortsPriority: snapshotHour(shortsPriority.generated_at || shortsPriority.generatedAt, nowMs),
    nativeLedger: snapshotHour(nativeLedger.updatedAt || nativeLedger.updated_at, nowMs)
  };
  const rawRecords = [];
  const trendItems = Array.isArray(trendIntelligence.items) ? trendIntelligence.items : [];
  for (const item of trendItems) {
    rawRecords.push({ item, platform: item && item.platform || 'unknown', snapshotAt: sourceSnapshots.trendIntelligence });
  }
  for (const [platform, records] of Object.entries(platformTrends)) {
    if (!records || typeof records !== 'object' || Array.isArray(records) ||
        ['updated_at', 'updatedAt', 'schemaVersion'].includes(platform)) continue;
    for (const item of Object.values(records)) {
      rawRecords.push({ item, platform, snapshotAt: sourceSnapshots.platformTrends });
    }
  }
  const filoItems = filoSearch.items && typeof filoSearch.items === 'object'
    ? Object.values(filoSearch.items) : [];
  for (const item of filoItems) {
    rawRecords.push({ item, platform: 'filo', snapshotAt: sourceSnapshots.filoSearch });
  }

  const shortsItems = Array.isArray(shortsPriority.candidates) ? shortsPriority.candidates : [];
  for (const item of shortsItems) {
    rawRecords.push({ item, platform: item && item.source_platform || 'social', snapshotAt: sourceSnapshots.shortsPriority });
  }

  const nativeReserve = Array.isArray(nativeLedger.candidateReserve) ? nativeLedger.candidateReserve : [];
  for (const item of nativeReserve) {
    if (!item || typeof item !== 'object') continue;
    const ageHours = numberOrNull(item.ageHours);
    const observedAt = item.lastObservedAt || nativeLedger.updatedAt || nativeLedger.updated_at;
    const observedAtMs = parseTimestamp(observedAt, nowMs);
    const publishedAt = ageHours !== null && ageHours >= 0 && observedAtMs !== null
      ? new Date(observedAtMs - ageHours * 3600000).toISOString() : null;
    const velocityPerHour = numberOrNull(item.velocityPerMinute) === null
      ? null : numberOrNull(item.velocityPerMinute) * 60;
    rawRecords.push({
      platform: 'filo',
      snapshotAt: sourceSnapshots.nativeLedger,
      item: {
        platform: 'filo',
        source: 'native_filo_candidate_reserve',
        url: item.sourceUrl || (item.sourceCode ? 'https://ifilo.net/v/' + item.sourceCode : ''),
        title: item.sourceTitle,
        published_at: publishedAt,
        metrics_observed_at: observedAt,
        plays: item.playCount,
        views: item.viewCount,
        plays_velocity_per_hour: item.measuredMetric === 'plays' ? velocityPerHour : null,
        views_velocity_per_hour: item.measuredMetric === 'views' ? velocityPerHour : null,
        plays_velocity_kind: item.measuredMetric === 'plays' ? 'observed' : '',
        views_velocity_kind: item.measuredMetric === 'views' ? 'observed' : '',
        rights_status: 'native_permission_hint_only'
      }
    });
  }

  const byUrl = new Map();
  let persianSeen = 0;
  for (const source of rawRecords) {
    const candidate = normalizeCandidate(source.item, source.platform, source.snapshotAt, nowMs);
    if (!candidate) continue;
    persianSeen += 1;
    const prior = byUrl.get(candidate.url);
    if (!prior) {
      byUrl.set(candidate.url, candidate);
      continue;
    }
    byUrl.set(candidate.url, mergeCandidateRecords(prior, candidate));
  }

  const byTitle = new Map();
  let duplicateTitlesCollapsed = 0;
  for (const candidate of byUrl.values()) {
    const titleKey = isSpecificDuplicateTitleKey(candidate.title);
    if (!titleKey) {
      byTitle.set(candidate.id, candidate);
      continue;
    }
    const prior = byTitle.get(titleKey);
    if (!prior) byTitle.set(titleKey, candidate);
    else {
      duplicateTitlesCollapsed += 1;
      byTitle.set(titleKey, mergeCandidateRecords(prior, candidate));
    }
  }
  const candidates = [...byTitle.values()].sort(candidateSort).slice(0, Math.max(1, Math.min(MAX_RESERVE_CANDIDATES, Number(maxCandidates) || MAX_RESERVE_CANDIDATES)));
  const byPlatform = {};
  const byTier = {};
  let rightsPending = 0;
  let publicationReady = 0;
  for (const candidate of candidates) {
    byPlatform[candidate.platform] = (byPlatform[candidate.platform] || 0) + 1;
    byTier[candidate.candidateTier] = (byTier[candidate.candidateTier] || 0) + 1;
    if (!candidate.publicationReady) rightsPending += 1;
    else publicationReady += 1;
  }
  const snapshotTimes = Object.values(sourceSnapshots).map(value => parseTimestamp(value, nowMs)).filter(Number.isFinite);
  const newestSnapshot = snapshotTimes.length ? new Date(Math.max(...snapshotTimes)).toISOString() : null;
  return {
    schemaVersion: 1,
    updatedAt: newestSnapshot,
    policy: {
      primaryLanguage: 'Persian',
      maximumObservationAgeHours: MAX_OBSERVATION_AGE_HOURS,
      maximumPublicationAgeHours: MAX_PUBLICATION_AGE_HOURS,
      maximumTrendBackfillAgeHours: MAX_TREND_FALLBACK_AGE_HOURS,
      trendFallback: 'high_views_plus_current_trend_only_when_velocity_is_unavailable',
      rightsRule: 'discovery_is_not_republication_permission',
      autoPublicationRequiresItemLevelRightsAndApprovedFileAdapter: true
    },
    sourceSnapshots,
    summary: {
      scannedRecords: rawRecords.length,
      normalizedPersianCandidates: persianSeen,
      uniqueReserveCandidates: candidates.length,
      duplicateTitlesCollapsed,
      rightsPending,
      publicationReady,
      byPlatform,
      byTier
    },
    candidates
  };
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

function main() {
  const inputs = {
    trendIntelligence: readJson(DEFAULT_PATHS.trendIntelligence),
    platformTrends: readJson(DEFAULT_PATHS.platformTrends),
    filoSearch: readJson(DEFAULT_PATHS.filoSearch),
    shortsPriority: readJson(DEFAULT_PATHS.shortsPriority),
    nativeLedger: readJson(DEFAULT_PATHS.nativeLedger)
  };
  const reserve = buildCandidateReserve(inputs);
  fs.mkdirSync(path.dirname(DEFAULT_PATHS.output), { recursive: true });
  const serialized = JSON.stringify(reserve, null, 2) + '\n';
  let prior = '';
  try {
    prior = fs.readFileSync(DEFAULT_PATHS.output, 'utf8');
  } catch {}
  if (prior !== serialized) {
    fs.writeFileSync(DEFAULT_PATHS.output, serialized, 'utf8');
    process.stdout.write('FILO_CANDIDATE_RESERVE_UPDATED ' + JSON.stringify(reserve.summary) + '\n');
  } else {
    process.stdout.write('FILO_CANDIDATE_RESERVE_UNCHANGED ' + JSON.stringify(reserve.summary) + '\n');
  }
}

if (require.main === module) main();

module.exports = {
  parseRelativeAgeHours,
  canonicalizeUrl,
  hasPersianTitle,
  canonicalizeCandidateTitle,
  isSpecificDuplicateTitleKey,
  observedHistoryRate,
  buildCandidateReserve,
  inferPlatform,
  normalizeCandidate,
  candidateSort
};