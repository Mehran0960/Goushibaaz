'use strict';

const STRATEGY_VERSION = 1;
const ROLLING_WINDOW = 20;
const EXPLORATION_SLOTS = 3;
const CORE_TOPIC_SHARE = 0.30;
const MIN_TOPIC_SAMPLES = 3;
const MAX_PROFILE_AGE_MS = 36 * 60 * 60 * 1000;
const COUNTED_PUBLICATION_STATUSES = new Set(['public_verified']);

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function buildCoreTopicProfile(profile, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    return { enabled: false, reason: 'account_profile_missing', coreTopics: [], profileGeneratedAt: null };
  }

  const generatedAtMs = Date.parse(profile.generatedAt || '');
  if (!Number.isFinite(generatedAtMs) || generatedAtMs > nowMs + 5 * 60 * 1000 ||
      nowMs - generatedAtMs > MAX_PROFILE_AGE_MS) {
    return {
      enabled: false,
      reason: 'account_profile_stale_or_invalid',
      coreTopics: [],
      profileGeneratedAt: Number.isFinite(generatedAtMs) ? new Date(generatedAtMs).toISOString() : null
    };
  }

  const eligible = Object.entries(profile.topics || {})
    .filter(([topic, metrics]) => topic && metrics && metrics.eligibleForRanking === true &&
      Number(metrics.sampleCount) >= MIN_TOPIC_SAMPLES)
    .map(([topic, metrics]) => ({
      topic,
      sampleCount: Number(metrics.sampleCount),
      score: Number.isFinite(Number(metrics.score)) ? Number(metrics.score) : 0,
      playsPerHour: finiteNonNegative(metrics.medianPlaysPerHour)
        ? metrics.medianPlaysPerHour : null,
      viewsPerHour: finiteNonNegative(metrics.medianViewsPerHour)
        ? metrics.medianViewsPerHour : null
    }));

  if (!eligible.length) {
    return {
      enabled: false,
      reason: 'no_topics_with_minimum_account_samples',
      coreTopics: [],
      profileGeneratedAt: new Date(generatedAtMs).toISOString()
    };
  }

  // New profiles expose the account's median measured play growth per hour.
  // Older aggregate-only profiles remain usable through their existing score,
  // whose largest weight was already assigned to Plays.
  const hasPlayRates = eligible.some(topic => topic.playsPerHour !== null && topic.playsPerHour > 0);
  const hasViewRates = eligible.some(topic => topic.viewsPerHour !== null && topic.viewsPerHour > 0);
  const metric = hasPlayRates ? 'median_plays_per_hour'
    : hasViewRates ? 'median_views_per_hour' : 'legacy_composite_score';
  const ranked = eligible
    .map(topic => ({
      ...topic,
      primaryValue: hasPlayRates
        ? (topic.playsPerHour === null ? -1 : topic.playsPerHour)
        : hasViewRates
          ? (topic.viewsPerHour === null ? -1 : topic.viewsPerHour)
          : topic.score
    }))
    .filter(topic => topic.primaryValue > 0)
    .sort((a, b) =>
      b.primaryValue - a.primaryValue ||
      b.score - a.score ||
      b.sampleCount - a.sampleCount ||
      a.topic.localeCompare(b.topic)
    );

  if (!ranked.length) {
    return {
      enabled: false,
      reason: 'no_positive_historical_audience_signal',
      coreTopics: [],
      profileGeneratedAt: new Date(generatedAtMs).toISOString(),
      metric
    };
  }

  const maximumCoreTopics = Math.max(1, Math.ceil(eligible.length * CORE_TOPIC_SHARE));
  const coreTopics = ranked.slice(0, maximumCoreTopics).map(topic => topic.topic);
  return {
    enabled: true,
    reason: 'fresh_measured_account_topic_profile',
    coreTopics,
    eligibleTopicCount: eligible.length,
    positiveTopicCount: ranked.length,
    coreTopicCount: coreTopics.length,
    metric,
    profileGeneratedAt: new Date(generatedAtMs).toISOString(),
    profileAgeHours: Math.max(0, (nowMs - generatedAtMs) / 3600000)
  };
}

function getRecentStrategyHistory(posts = []) {
  return (Array.isArray(posts) ? posts : [])
    .filter(post => post &&
      COUNTED_PUBLICATION_STATUSES.has(post.status) &&
      Number(post.audienceStrategyVersion) === STRATEGY_VERSION &&
      ['core', 'exploration'].includes(post.topicSelectionLane) &&
      Number.isFinite(Date.parse(post.submittedAt || post.at || '')))
    .sort((a, b) =>
      Date.parse(b.submittedAt || b.at || '') - Date.parse(a.submittedAt || a.at || '')
    )
    .slice(0, ROLLING_WINDOW)
    .reverse();
}

function orderCandidatesForAudienceStrategy(
  candidates = [],
  state = {},
  profile = null,
  now = Date.now()
) {
  const original = Array.isArray(candidates) ? candidates : [];
  const profileResult = buildCoreTopicProfile(profile, now);
  if (!profileResult.enabled) {
    return {
      candidates: original,
      summary: {
        enabled: false,
        reason: profileResult.reason,
        strategyVersion: STRATEGY_VERSION,
        targetMix: { corePercent: 85, explorationPercent: 15 },
        rollingWindow: ROLLING_WINDOW,
        explorationSlotsPerWindow: EXPLORATION_SLOTS,
        profileGeneratedAt: profileResult.profileGeneratedAt || null,
        profileAgeHours: null,
        topicMetric: profileResult.metric || null,
        coreTopics: []
      }
    };
  }

  const coreSet = new Set(profileResult.coreTopics);
  const decorated = original.map(candidate => {
    const topic = String(candidate && candidate.externalTopicKey ||
      candidate && candidate.item && candidate.item.externalTopicKey || '').trim();
    return {
      ...candidate,
      topicSelectionLane: coreSet.has(topic) ? 'core' : 'exploration',
      topicSelectionTopic: topic || 'unknown',
      audienceStrategyVersion: STRATEGY_VERSION
    };
  });

  const history = getRecentStrategyHistory(state && state.posts);
  const explorationCount = history.filter(post => post.topicSelectionLane === 'exploration').length;
  const targetExplorationCount = Math.floor(
    ((history.length + 1) * EXPLORATION_SLOTS) / ROLLING_WINDOW
  );
  const explorationSlotDue = explorationCount < targetExplorationCount;
  const preferredLane = explorationSlotDue ? 'exploration' : 'core';
  const preferred = decorated.filter(candidate => candidate.topicSelectionLane === preferredLane);
  const alternateLane = preferredLane === 'core' ? 'exploration' : 'core';
  const alternate = decorated.filter(candidate => candidate.topicSelectionLane === alternateLane);
  const fallbackUsed = preferred.length === 0 && alternate.length > 0;
  const effectiveLane = preferred.length > 0 ? preferredLane
    : alternate.length > 0 ? alternateLane : null;
  const ordered = effectiveLane === preferredLane
    ? [...preferred, ...alternate]
    : effectiveLane === alternateLane
      ? [...alternate, ...preferred]
      : decorated;

  return {
    candidates: ordered,
    summary: {
      enabled: true,
      reason: fallbackUsed ? 'preferred_lane_empty_other_lane_used'
        : effectiveLane ? 'preferred_lane_available' : 'no_candidates_available',
      strategyVersion: STRATEGY_VERSION,
      targetMix: { corePercent: 85, explorationPercent: 15 },
      rollingWindow: ROLLING_WINDOW,
      explorationSlotsPerWindow: EXPLORATION_SLOTS,
      trackedPublications: history.length,
      previousExplorationPublications: explorationCount,
      targetExplorationCountForNextPublication: targetExplorationCount,
      explorationSlotDue,
      preferredLane,
      effectiveLane,
      fallbackUsed,
      availableCoreCandidates: preferred.length,
      availableExplorationCandidates: alternate.length,
      coreTopics: profileResult.coreTopics,
      coreTopicCount: profileResult.coreTopicCount,
      eligibleTopicCount: profileResult.eligibleTopicCount,
      topicMetric: profileResult.metric,
      profileGeneratedAt: profileResult.profileGeneratedAt,
      profileAgeHours: Number(profileResult.profileAgeHours.toFixed(2))
    }
  };
}

module.exports = {
  STRATEGY_VERSION,
  ROLLING_WINDOW,
  EXPLORATION_SLOTS,
  CORE_TOPIC_SHARE,
  buildCoreTopicProfile,
  getRecentStrategyHistory,
  orderCandidatesForAudienceStrategy
};
