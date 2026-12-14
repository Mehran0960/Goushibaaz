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
  duration: 45,
});
assert.equal(normalized.videoCode, 'abc123');
assert.equal(normalized.visitCount, 100);
assert.equal(normalizeVideo({ title: 'missing code' }), null);
assert.equal(isPublishedStatus({ statusId: 2, statusTitle: 'منتشر شده' }), true);
assert.equal(isPublishedStatus({ statusId: 2, statusTitle: 'در انتظار بررسی' }), false);
assert.equal(isPublishedStatus({ statusId: 2, statusTitle: 'تأیید نشده' }), false);
assert.equal(isPublishedStatus({ statusId: 1 }), true);
assert.equal(isPublishedStatus({ statusId: 2 }), false);

const previousAt = '2026-12-13T12:00:00.000Z';
const currentAt = '2026-12-14T12:00:00.000Z';
const previousVideos = [
  { videoCode: 'm1', title: 'آهنگ اول', statusId: 1, visitCount: 100, playCount: 70, favoriteCount: 5 },
  { videoCode: 'm2', title: 'آهنگ دوم', statusId: 1, visitCount: 200, playCount: 150, favoriteCount: 8 },
  { videoCode: 'm3', title: 'آهنگ سوم', statusId: 1, visitCount: 300, playCount: 220, favoriteCount: 12 },
  { videoCode: 'bad1', title: 'آهنگ کاهشی', statusId: 1, visitCount: 200, playCount: 100, favoriteCount: 10 },
];
const currentVideos = [
  { videoCode: 'm1', title: 'آهنگ اول', statusId: 1, visitCount: 220, playCount: 160, favoriteCount: 11 },
  { videoCode: 'm2', title: 'آهنگ دوم', statusId: 1, visitCount: 350, playCount: 270, favoriteCount: 14 },
  { videoCode: 'm3', title: 'آهنگ سوم', statusId: 1, visitCount: 470, playCount: 350, favoriteCount: 20 },
  { videoCode: 'bad1', title: 'آهنگ کاهشی', statusId: 1, visitCount: 190, playCount: 95, favoriteCount: 9 },
  { videoCode: 'stale1', title: 'آهنگ قدیمی', statusId: 1, visitCount: 30, playCount: 20, favoriteCount: 2 },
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
assert.equal(profile.summary.snapshotsUsed, 3);
assert.equal(profile.summary.measuredVideos, 3);
assert.equal(profile.summary.rankingEligibleTopics, 1);
assert.equal(profile.summary.commentReportAvailable, true);
const musicTopic = Object.values(profile.topics).find(topic => topic.eligibleForRanking);
assert.ok(musicTopic);
assert.equal(musicTopic.sampleCount, 3);
assert.ok(musicTopic.score > 0 && musicTopic.score <= 10);
assert.equal(JSON.stringify(profile).includes('m1'), false);
assert.equal(JSON.stringify(profile).includes('آهنگ اول'), false);

const chosen = selectComparableSnapshot(currentVideos[0], snapshots.slice(1), currentAt);
assert.ok(chosen);
assert.equal(chosen.elapsedHours, 24);

console.log('FILO_ACCOUNT_METRICS_SYNC_TESTS_PASSED');
