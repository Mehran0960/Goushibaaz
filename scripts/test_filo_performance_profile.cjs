'use strict';

const assert = require('node:assert/strict');
const { classifyTopic, videoEvidence, buildProfile } = require('./filo_performance_profile.cjs');

assert.equal(classifyTopic('طنز خنده دار ایرانی'), 'comedy');
assert.equal(classifyTopic('آشپزی در طبیعت'), 'cooking');
assert.equal(classifyTopic('آهنگ و موسیقی سنتی'), 'music');
assert.equal(classifyTopic('ویدیوی ناشناخته'), 'other');

const video = { title: 'طنز', videoCode: 'abcd123', snapshots: [
  { checkedAt: '2026-12-01T00:00:00Z', primaryCount: 100, counterSource: 'displayed_visit', likes: 10, comments: 2, shares: 1 },
  { checkedAt: '2026-12-01T02:00:00Z', primaryCount: 160, counterSource: 'displayed_visit', likes: 16, comments: 4, shares: 3 }
]};
assert.equal(videoEvidence(video).viewsPerHour, 30);
assert.equal(videoEvidence({ snapshots: [
  { checkedAt: '2026-12-01T00:00:00Z', primaryCount: 100, counterSource: 'jsonld_watch_action' },
  { checkedAt: '2026-12-01T01:00:00Z', primaryCount: 120, counterSource: 'displayed_visit' }
]}), null);
assert.equal(videoEvidence({ snapshots: [
  { checkedAt: '2026-12-01T00:00:00Z', primaryCount: 100, counterSource: 'jsonld_watch_action' },
  { checkedAt: '2026-12-01T02:00:00Z', primaryCount: 160, counterSource: 'jsonld_watch_action' }
]}), null);
assert.equal(videoEvidence({ snapshots: [
  { checkedAt: '2026-12-01T00:00:00Z', primaryCount: 120, counterSource: 'displayed_visit' },
  { checkedAt: '2026-12-01T01:00:00Z', primaryCount: 100, counterSource: 'displayed_visit' }
]}), null);

const profile = buildProfile({ trackedVideos: [video] }, new Date('2026-12-02T00:00:00Z'));
assert.equal(profile.summary.measuredVideos, 1);
assert.equal(profile.topics.comedy.sampleCount, 1);
assert.equal(profile.topics.comedy.eligibleForRanking, false);
console.log('FILO_PERFORMANCE_PROFILE_TESTS_OK');
