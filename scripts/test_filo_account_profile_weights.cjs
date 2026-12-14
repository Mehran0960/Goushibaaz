'use strict';

const assert = require('node:assert/strict');
const { accountTopicWeightsFromProfile } = require('./filo_native_republish.cjs');

const now = Date.parse('2026-12-14T18:00:00.000Z');
const fresh = {
  generatedAt: '2026-12-14T17:00:00.000Z',
  topics: {
    performance_magic: { score: 8.4, sampleCount: 5, eligibleForRanking: true },
    food_cooking: { score: 6.1, sampleCount: 2, eligibleForRanking: false },
    pets_animals: { score: 4.2, sampleCount: 4, eligibleForRanking: false },
    stale_bad: { score: 10, sampleCount: 20, eligibleForRanking: false },
  },
};
assert.deepEqual(accountTopicWeightsFromProfile(fresh, now), {
  performance_magic: 8.4,
});

const stale = {
  generatedAt: '2026-12-12T00:00:00.000Z',
  topics: { performance_magic: { score: 9, sampleCount: 10, eligibleForRanking: true } },
};
assert.deepEqual(accountTopicWeightsFromProfile(stale, now), {});
assert.deepEqual(accountTopicWeightsFromProfile({
  generatedAt: '2026-12-14T19:00:00.000Z',
  topics: { performance_magic: { score: 9, sampleCount: 10, eligibleForRanking: true } },
}, now), {});
assert.deepEqual(accountTopicWeightsFromProfile(null, now), {});

console.log('FILO_ACCOUNT_PROFILE_WEIGHT_TESTS_PASSED');
