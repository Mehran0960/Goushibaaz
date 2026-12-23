'use strict';

const assert = require('node:assert/strict');
const {
  normalizeVideo,
  selectComparableSnapshot,
  buildAccountPerformanceProfile,
  isPublishedStatus,
} = require('./filo_account_metrics_sync.cjs');

const normalized = normalizeVideo({
  video_code: 'abc123',
  title: 'عنوان',
  status_id: 1,
  visit_count: 100,
  play_count: 80,
  favorite_count: 7,
  share_count: 5,
  comment_count: 3,
  duration: 45,
});
assert.equal(normalized.videoCode, 'abc123');
assert.equal(normalized.visitCount, 100);
assert.equal(normalized.shareCount, 5);
assert.equal(normalized.commentCount, 3);
assert.equal(normalizeVideo({ title: 'missing code' }), null);

const aliased = normalizeVideo({
  videoCode: 'alias123',
  viewCount: 20,
  playCount: 10,
  likesCount: 4,
  sharesCount: 2,
  commentsCount: 1,
});
assert.equal(aliased.visitCount, 20);
assert.equal(aliased.favoriteCount, 4);
assert.equal(aliased.shareCount, 2);
assert.equal(aliased.commentCount, 1);

assert.equal(isPublishedStatus({ statusId: 2, statusTitle: 'منتشر شده' }), true);
assert.equal(isPublishedStatus({ statusId: 2, statusTitle: 'در انتظار بررسی' }), false);
assert.equal(isPublishedStatus({ statusId: 2, statusTitle: 'تأیید نشده' }), false);
assert.equal(isPublishedStatus({ statusId: 1 }), true);
assert.equal(isPublishedStatus({ statusId: 2 }), false);

const previousAt = '2026-12-13T12:00:00.000Z';
const currentAt = '2026-12-14T12:00:00.000Z';
const previousVideos = [
  { videoCode: 'm1', title: 'آهنگ اول', statusId: 1, visitCount: 100, playCount: 70, favoriteCount: 5, shareCount: 4, commentCount: 2 },
  { videoCode: 'm2', title: 'آهنگ دوم', statusId: 1, visitCount: 200, playCount: 150, favoriteCount: 8, shareCount: 5, commentCount: 1 },
  { videoCode: 'm3', title: 'آهنگ سوم', statusId: 1, visitCount: 300, playCount: 220, favoriteCount: 12, shareCount: 4, commentCount: 4 },
  { videoCode: 'bad1', title: 'آهنگ کاهشی', statusId: 1, visitCount: 200, playCount: 100, favoriteCount: 10, shareCount: 10, commentCount: 5 },
  { videoCode: 'pet1', title: 'گربه بامزه', statusId: 1, visitCount: 100, playCount: 70, favoriteCount: 2, shareCount: 10, commentCount: 5 },
];
const currentVideos = [
  { videoCode: 'm1', title: 'آهنگ اول', statusId: 1, visitCount: 220, playCount: 160, favoriteCount: 11, shareCount: 10, commentCount: 4 },
  { videoCode: 'm2', title: 'آهنگ دوم', statusId: 1, visitCount: 350, playCount: 270, favoriteCount: 14, shareCount: 15, commentCount: 6 },
  { videoCode: 'm3', title: 'آهنگ سوم', statusId: 1, visitCount: 470, playCount: 350, favoriteCount: 20, shareCount: 12, commentCount: 10 },
  { videoCode: 'bad1', title: 'آهنگ کاهشی', statusId: 1, visitCount: 190, playCount: 95, favoriteCount: 9, shareCount: 8, commentCount: 3 },
  // Negative optional engagement counters are ignored individually; valid reach
  // and play growth still contributes to the profile.
  { videoCode: 'pet1', title: 'گربه بامزه', statusId: 1, visitCount: 200, playCount: 120, favoriteCount: 4, shareCount: 5, commentCount: 2 },
  { videoCode: 'stale1', title: 'آهنگ قدیمی', statusId: 1, visitCount: 30, playCount: 20, favoriteCount: 2, shareCount: 1, commentCount: 1 },
];
const snapshots = [
  { capturedAt: currentAt, videos: currentVideos, reports: { commentReport: { l: ['a'] } } },
  { capturedAt: previousAt, videos: previousVideos, reports: {} },
  {
    capturedAt: '2026-12-10T12:00:00.000Z',
    videos: [{ videoCode: 'stale1', visitCount: 1, playCount: 1, favoriteCount: 0 }],
    reports: {},
  },
];

const profile = buildAccountPerformanceProfile(snapshots, new Date(currentAt));
assert.equal(profile.schemaVersion, 2);
assert.equal(profile.summary.snapshotsUsed, 3);
assert.equal(profile.summary.measuredVideos, 4);
assert.equal(profile.summary.measuredShareVideos, 3);
assert.equal(profile.summary.measuredCommentVideos, 3);
assert.equal(profile.summary.rankingEligibleTopics, 1);
assert.equal(profile.summary.commentReportAvailable, true);
const musicTopic = Object.values(profile.topics).find(topic => topic.eligibleForRanking);
assert.ok(musicTopic);
assert.equal(musicTopic.sampleCount, 3);
assert.equal(musicTopic.shareSampleCount, 3);
assert.equal(musicTopic.commentSampleCount, 3);
assert.equal(musicTopic.favoriteSampleCount, 3);
assert.ok(musicTopic.score > 0 && musicTopic.score <= 10);
const expectedShareMedian = 50;
const expectedCommentMedian = 1000 / 30;
const rawMusicRates = [
  6 / 120 * 1000,
  10 / 150 * 1000,
  8 / 170 * 1000,
].sort((a, b) => a - b);
const rawCommentRates = [
  2 / 120 * 1000,
  5 / 150 * 1000,
  6 / 170 * 1000,
].sort((a, b) => a - b);
assert.ok(Math.abs(rawMusicRates[1] - expectedShareMedian) < 0.001);
assert.ok(Math.abs(rawCommentRates[1] - expectedCommentMedian) < 0.001);

// One video whose optional counters decreased still contributes valid reach/play
// evidence, but its share/comment samples are not counted.
assert.equal(profile.topics.pets_animals.sampleCount, 1);
assert.equal(profile.topics.pets_animals.shareSampleCount, 0);
assert.equal(profile.topics.pets_animals.commentSampleCount, 0);

// Public profile output must remain aggregate-only: no codes or raw titles.
const serialized = JSON.stringify(profile);
for (const token of ['m1', 'm2', 'm3', 'pet1', 'آهنگ اول', 'گربه بامزه']) {
  assert.equal(serialized.includes(token), false);
}
assert.equal(profile.safeguards.negativeOptionalEngagementDeltasIgnoredIndividually, true);
assert.equal(profile.safeguards.unavailableOptionalCountersDoNotBlockProfile, true);

const chosen = selectComparableSnapshot(currentVideos[0], snapshots.slice(1), currentAt);
assert.ok(chosen);
assert.equal(chosen.elapsedHours, 24);

console.log('FILO_ACCOUNT_METRICS_SYNC_TESTS_PASSED');
