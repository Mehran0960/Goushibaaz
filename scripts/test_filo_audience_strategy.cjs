'use strict';

const assert = require('node:assert/strict');
const {
  buildCoreTopicProfile,
  getRecentStrategyHistory,
  orderCandidatesForAudienceStrategy
} = require('./filo_audience_strategy.cjs');

const now = Date.parse('2026-12-24T00:00:00.000Z');
const freshProfile = {
  generatedAt: '2026-12-23T23:00:00.000Z',
  topics: {
    comedy: { sampleCount: 20, score: 9, medianPlaysPerHour: 90, eligibleForRanking: true },
    tech: { sampleCount: 12, score: 8, medianPlaysPerHour: 80, eligibleForRanking: true },
    sport: { sampleCount: 10, score: 7, medianPlaysPerHour: 70, eligibleForRanking: true },
    music: { sampleCount: 40, score: 6, medianPlaysPerHour: 20, eligibleForRanking: true },
    cooking: { sampleCount: 8, score: 3, medianPlaysPerHour: 10, eligibleForRanking: true },
    travel: { sampleCount: 2, score: 10, medianPlaysPerHour: 100, eligibleForRanking: false },
    pets: { sampleCount: 14, score: 0, medianPlaysPerHour: 0, eligibleForRanking: true },
    weak: { sampleCount: 1, score: 10, medianPlaysPerHour: 200, eligibleForRanking: false }
  }
};

const coreProfile = buildCoreTopicProfile(freshProfile, now);
assert.equal(coreProfile.enabled, true);
assert.equal(coreProfile.metric, 'median_plays_per_hour');
assert.deepEqual(coreProfile.coreTopics, ['comedy', 'tech']);
assert.equal(coreProfile.coreTopicCount, 2,
  'topics without positive measured Play growth must remain in the exploration lane');

const ranked = [
  { item: { video_code: 'CORE001' }, externalTopicKey: 'comedy', rankingScore: 90 },
  { item: { video_code: 'EXP001' }, externalTopicKey: 'news_current_affairs', rankingScore: 100 },
  { item: { video_code: 'CORE002' }, externalTopicKey: 'tech', rankingScore: 80 },
  { item: { video_code: 'EXP002' }, externalTopicKey: 'music', rankingScore: 95 }
];

const historyFiveCore = Array.from({ length: 5 }, (_, index) => ({
  status: 'public_verified',
  audienceStrategyVersion: 1,
  topicSelectionLane: 'core',
  submittedAt: new Date(now - (5 - index) * 60000).toISOString()
}));
const beforeExploreSlot = orderCandidatesForAudienceStrategy(
  ranked, { posts: historyFiveCore }, freshProfile, now
);
assert.equal(beforeExploreSlot.summary.preferredLane, 'core');
assert.equal(beforeExploreSlot.summary.explorationSlotDue, false);
assert.deepEqual(beforeExploreSlot.candidates.map(item => item.item.video_code),
  ['CORE001', 'CORE002', 'EXP001', 'EXP002']);
assert.equal(beforeExploreSlot.candidates[0].topicSelectionLane, 'core');

const historySixCore = Array.from({ length: 6 }, (_, index) => ({
  status: 'public_verified',
  audienceStrategyVersion: 1,
  topicSelectionLane: 'core',
  submittedAt: new Date(now - (6 - index) * 60000).toISOString()
}));
const exploreSlot = orderCandidatesForAudienceStrategy(
  ranked, { posts: historySixCore }, freshProfile, now
);
assert.equal(exploreSlot.summary.preferredLane, 'exploration');
assert.equal(exploreSlot.summary.explorationSlotDue, true);
assert.deepEqual(exploreSlot.candidates.map(item => item.item.video_code),
  ['EXP001', 'EXP002', 'CORE001', 'CORE002']);

const historySevenOneExplore = [
  ...historySixCore,
  {
    status: 'public_verified',
    audienceStrategyVersion: 1,
    topicSelectionLane: 'exploration',
    submittedAt: new Date(now - 30000).toISOString()
  }
];
const backToCore = orderCandidatesForAudienceStrategy(
  ranked, { posts: historySevenOneExplore }, freshProfile, now
);
assert.equal(backToCore.summary.preferredLane, 'core');
assert.equal(backToCore.summary.explorationSlotDue, false);

const explorationUnavailable = orderCandidatesForAudienceStrategy(
  ranked.filter(item => item.externalTopicKey === 'comedy' || item.externalTopicKey === 'tech'),
  { posts: historySixCore }, freshProfile, now
);
assert.equal(explorationUnavailable.summary.preferredLane, 'exploration');
assert.equal(explorationUnavailable.summary.effectiveLane, 'core');
assert.equal(explorationUnavailable.summary.fallbackUsed, true);
assert.deepEqual(explorationUnavailable.candidates.map(item => item.item.video_code),
  ['CORE001', 'CORE002']);

const fullWindow = Array.from({ length: 20 }, (_, index) => ({
  status: 'public_verified',
  audienceStrategyVersion: 1,
  topicSelectionLane: index < 17 ? 'core' : 'exploration',
  submittedAt: new Date(now - (20 - index) * 60000).toISOString()
}));
const rollingWindow = orderCandidatesForAudienceStrategy(
  ranked, { posts: fullWindow }, freshProfile, now
);
assert.equal(rollingWindow.summary.trackedPublications, 20);
assert.equal(rollingWindow.summary.previousExplorationPublications, 3);
assert.equal(rollingWindow.summary.preferredLane, 'core');

const staleProfile = {
  generatedAt: '2026-12-20T00:00:00.000Z',
  topics: freshProfile.topics
};
const disabled = orderCandidatesForAudienceStrategy(ranked, { posts: [] }, staleProfile, now);
assert.equal(disabled.summary.enabled, false);
assert.equal(disabled.summary.reason, 'account_profile_stale_or_invalid');
assert.deepEqual(disabled.candidates, ranked,
  'a stale profile must never modify the original publication order');

const viewOnlyProfile = {
  generatedAt: '2026-12-23T23:00:00.000Z',
  topics: {
    comedy: { sampleCount: 12, score: 2, medianPlaysPerHour: 0, medianViewsPerHour: 90, eligibleForRanking: true },
    tech: { sampleCount: 9, score: 1, medianPlaysPerHour: 0, medianViewsPerHour: 60, eligibleForRanking: true },
    music: { sampleCount: 30, score: 3, medianPlaysPerHour: 0, medianViewsPerHour: 10, eligibleForRanking: true },
    weak: { sampleCount: 1, score: 10, medianPlaysPerHour: 0, medianViewsPerHour: 200, eligibleForRanking: false }
  }
};
const viewCore = buildCoreTopicProfile(viewOnlyProfile, now);
assert.equal(viewCore.enabled, true);
assert.equal(viewCore.metric, 'median_views_per_hour');
assert.deepEqual(viewCore.coreTopics, ['comedy'],
  'measured view growth becomes the secondary audience signal when play rates are absent');

const noPositivePlayProfile = {
  generatedAt: '2026-12-23T23:00:00.000Z',
  topics: {
    comedy: { sampleCount: 10, score: 0, medianPlaysPerHour: 0, eligibleForRanking: true },
    music: { sampleCount: 10, score: 0, medianPlaysPerHour: 0, eligibleForRanking: true }
  }
};
assert.equal(buildCoreTopicProfile(noPositivePlayProfile, now).enabled, false);

const legacyProfile = {
  generatedAt: '2026-12-23T23:00:00.000Z',
  topics: {
    comedy: { sampleCount: 10, score: 9, eligibleForRanking: true },
    music: { sampleCount: 10, score: 5, eligibleForRanking: true },
    pets: { sampleCount: 10, score: 0, eligibleForRanking: true },
    sport: { sampleCount: 10, score: 0, eligibleForRanking: true }
  }
};
const legacyCore = buildCoreTopicProfile(legacyProfile, now);
assert.equal(legacyCore.enabled, true);
assert.equal(legacyCore.metric, 'legacy_composite_score');
assert.deepEqual(legacyCore.coreTopics, ['comedy', 'music']);

const ignoredOldPosts = getRecentStrategyHistory([
  { status: 'public_verified', submittedAt: new Date(now - 60000).toISOString() },
  { status: 'submitted_pending_approval', audienceStrategyVersion: 1, topicSelectionLane: 'exploration', submittedAt: new Date(now - 50000).toISOString() },
  { status: 'submitted_unconfirmed', audienceStrategyVersion: 1, topicSelectionLane: 'exploration', submittedAt: new Date(now - 40000).toISOString() },
  { status: 'rejected_by_filo', audienceStrategyVersion: 1, topicSelectionLane: 'exploration', submittedAt: new Date(now - 30000).toISOString() }
]);
assert.equal(ignoredOldPosts.length, 0,
  'only public-verified posts may consume the 85/15 audience-strategy history');

console.log('FILO_AUDIENCE_STRATEGY_TESTS_PASSED');
