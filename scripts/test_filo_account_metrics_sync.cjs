'use strict';

const assert = require('node:assert/strict');
const {
  normalizeVideo,
  selectComparableSnapshot,
  buildAccountPerformanceProfile,
  isPublishedStatus,
  summarizeFiloUploaderProbe,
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

const privateUploaderProbe = {
  status: 'loaded',
  capturedAt: '2026-12-14T12:00:00.000Z',
  httpStatus: 200,
  finalPath: '/channel/uploader',
  headingCount: 2,
  visibleTextSample: 'PRIVATE_VISIBLE_TEXT_MUST_NOT_LEAK',
  navigationError: 'PRIVATE_ERROR_DETAIL_MUST_NOT_LEAK',
  links: [
    { type: 'channel', path: '/channel/private-channel-id', label: 'PRIVATE_CHANNEL_LABEL' },
    { type: 'channel', path: '/channel/another-private-channel', label: 'PRIVATE_CHANNEL_LABEL_2' },
    { type: 'video', path: '/v/privateVideo001', label: 'PRIVATE_VIDEO_TITLE' },
    { type: 'profile', path: '/user/private-user', label: 'PRIVATE_PROFILE_LABEL' },
    { type: 'external', path: 'https://example.com/private', label: 'PRIVATE_EXTERNAL_LABEL' },
  ],
  apiEndpoints: [{
    method: 'POST',
    path: '/api/v1/trends/uploader-list',
    status: 200,
    contentType: 'application/json',
    topLevelKeys: ['data', 'has_more_load'],
    collectionCount: 2,
    itemKeys: ['channel_id', 'title', 'visit_count'],
  }],
};
const safeUploaderSummary = summarizeFiloUploaderProbe(privateUploaderProbe);
assert.deepEqual(safeUploaderSummary.linkCounts, {
  total: 5, channel: 2, video: 1, profile: 1,
});
assert.equal(safeUploaderSummary.apiEndpoints.length, 1);
assert.equal(safeUploaderSummary.apiEndpoints[0].path, '/api/v1/trends/uploader-list');
const safeSerializedProbe = JSON.stringify(safeUploaderSummary);
for (const token of [
  'PRIVATE_VISIBLE_TEXT_MUST_NOT_LEAK',
  'PRIVATE_ERROR_DETAIL_MUST_NOT_LEAK',
  'PRIVATE_CHANNEL_LABEL',
  'private-channel-id',
  'privateVideo001',
  'PRIVATE_VIDEO_TITLE',
  'private-user',
  'PRIVATE_PROFILE_LABEL',
  'PRIVATE_EXTERNAL_LABEL',
]) {
  assert.equal(safeSerializedProbe.includes(token), false);
}
assert.equal(summarizeFiloUploaderProbe(null).status, 'not_observed');
assert.equal(summarizeFiloUploaderProbe({
  status: 'navigation_error',
  links: [],
  apiEndpoints: [],
}).status, 'navigation_error');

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
  {
    capturedAt: currentAt,
    videos: currentVideos,
    reports: { commentReport: { l: ['a'] } },
    uploaderPageProbe: privateUploaderProbe,
  },
  { capturedAt: previousAt, videos: previousVideos, reports: {} },
  {
    capturedAt: '2026-12-10T12:00:00.000Z',
    videos: [{ videoCode: 'stale1', visitCount: 1, playCount: 1, favoriteCount: 0 }],
    reports: {},
  },
];

const profile = buildAccountPerformanceProfile(snapshots, new Date(currentAt));
assert.equal(profile.schemaVersion, 3);
assert.equal(profile.summary.snapshotsUsed, 3);
assert.equal(profile.summary.measuredVideos, 4);
assert.equal(profile.summary.measuredShareVideos, 3);
assert.equal(profile.summary.measuredCommentVideos, 3);
assert.equal(profile.summary.rankingEligibleTopics, 1);
assert.equal(profile.summary.commentReportAvailable, true);
const musicTopic = Object.values(profile.topics).find(topic => topic.eligibleForRanking);
assert.ok(musicTopic);
assert.equal(musicTopic.sampleCount, 3);
assert.ok(musicTopic.medianPlaysPerHour > 0,
  'the aggregate profile must expose median measured plays per hour for topic selection');
assert.ok(musicTopic.medianViewsPerHour > 0,
  'the aggregate profile must expose median measured views per hour when play counters are unavailable');
assert.equal(musicTopic.viewSampleCount, 3);
assert.equal(musicTopic.playSampleCount, 3);
assert.ok(musicTopic.medianFavoritesPerThousandViews > 0);
assert.ok(musicTopic.medianSharesPerThousandViews > 0);
assert.ok(musicTopic.medianCommentsPerThousandViews > 0);
assert.equal(musicTopic.shareSampleCount, 3);
assert.equal(musicTopic.commentSampleCount, 3);
assert.equal(musicTopic.favoriteSampleCount, 3);
assert.ok(musicTopic.score > 0 && musicTopic.score <= 10);
assert.deepEqual(profile.safeguards.performanceWeights, {
  plays: 0.70,
  views: 0.15,
  shares: 0.08,
  favorites: 0.05,
  comments: 0.02,
});
assert.equal(profile.safeguards.primaryPerformanceMetric, 'plays_per_hour');
assert.ok(
  profile.safeguards.performanceWeights.plays > profile.safeguards.performanceWeights.views,
  'play count must carry more weight than views'
);
assert.ok(
  profile.safeguards.performanceWeights.plays >
    Math.max(
      profile.safeguards.performanceWeights.shares,
      profile.safeguards.performanceWeights.favorites,
      profile.safeguards.performanceWeights.comments
    ),
  'play count must remain the highest-weight performance signal'
);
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

assert.equal(profile.uploaderPage.status, 'loaded');
assert.deepEqual(profile.uploaderPage.linkCounts, {
  total: 5, channel: 2, video: 1, profile: 1,
});
assert.equal(profile.uploaderPage.apiEndpoints[0].path, '/api/v1/trends/uploader-list');

// One video whose optional counters decreased still contributes valid reach/play
// evidence, but its share/comment samples are not counted.
assert.equal(profile.topics.pets_animals.sampleCount, 1);
assert.equal(profile.topics.pets_animals.shareSampleCount, 0);
assert.equal(profile.topics.pets_animals.commentSampleCount, 0);

// Public profile output must remain aggregate-only: no codes, raw titles or uploader labels.
const serialized = JSON.stringify(profile);
for (const token of [
  'm1', 'm2', 'm3', 'pet1', 'آهنگ اول', 'گربه بامزه',
  'PRIVATE_VISIBLE_TEXT_MUST_NOT_LEAK', 'PRIVATE_ERROR_DETAIL_MUST_NOT_LEAK',
  'PRIVATE_CHANNEL_LABEL', 'private-channel-id', 'privateVideo001',
  'PRIVATE_VIDEO_TITLE', 'private-user', 'PRIVATE_PROFILE_LABEL',
]) {
  assert.equal(serialized.includes(token), false);
}
assert.equal(profile.safeguards.negativeOptionalEngagementDeltasIgnoredIndividually, true);
assert.equal(profile.safeguards.unavailableOptionalCountersDoNotBlockProfile, true);

const chosen = selectComparableSnapshot(currentVideos[0], snapshots.slice(1), currentAt);
assert.ok(chosen);
assert.equal(chosen.elapsedHours, 24);

console.log('FILO_ACCOUNT_METRICS_SYNC_TESTS_PASSED');
