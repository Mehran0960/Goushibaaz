'use strict';

const assert = require('node:assert/strict');
const { measuredGrowthTier, sortCandidates } = require('./platform_scout_ranking.cjs');

const input = [
  { id: 'weak-local', observed_views_per_hour: 12, views_per_hour_proxy: 500, local_content_score: 4, vertical_score: 3, age_hours: 2 },
  { id: 'fast-growth', observed_views_per_hour: 140, views_per_hour_proxy: 180, local_content_score: 0, vertical_score: 0, age_hours: 24 },
  { id: 'popular-proxy', observed_views_per_hour: null, views_per_hour_proxy: 10166, local_content_score: 4, vertical_score: 2, age_hours: 48 },
  { id: 'no-signal', observed_views_per_hour: null, views_per_hour_proxy: null, local_content_score: 4, vertical_score: 3, age_hours: 1 },
  { id: 'flat', observed_views_per_hour: 0, views_per_hour_proxy: 9000, local_content_score: 4, vertical_score: 3, age_hours: 1 },
  { id: 'declining', observed_views_per_hour: -4, views_per_hour_proxy: 12000, local_content_score: 4, vertical_score: 3, age_hours: 1 }
];

assert.equal(measuredGrowthTier(input[1]), 0);
assert.equal(measuredGrowthTier(input[2]), 1);
assert.equal(measuredGrowthTier(input[3]), 2);
assert.equal(measuredGrowthTier(input[4]), 3);
assert.equal(measuredGrowthTier(input[5]), 3);

const ranked = sortCandidates(input);
assert.deepEqual(ranked.map(item => item.id), [
  'fast-growth',
  'weak-local',
  'popular-proxy',
  'no-signal',
  'flat',
  'declining'
], 'measured positive growth outranks popularity proxies and editorial tie-breakers; flat/declining signals stay below them');

const tiedGrowth = sortCandidates([
  { id: 'lower-local', observed_views_per_hour: 100, local_content_score: 0, vertical_score: 1, age_hours: 2 },
  { id: 'higher-local', observed_views_per_hour: 100, local_content_score: 4, vertical_score: 2, age_hours: 2 }
]);
assert.equal(tiedGrowth[0].id, 'higher-local',
  'Persian/local relevance and vertical fit are tie-breakers after measured growth');

console.log('PLATFORM_SCOUT_RANKING_TESTS_PASSED');
