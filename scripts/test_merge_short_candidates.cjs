'use strict';
const assert = require('node:assert/strict');
const { MAX_SHORTLIST_CANDIDATES, candidateFrom, score, compare } = require('./merge_short_candidates.cjs');
const base = {title:'نمونه', source_url:'https://example.com/v', language_priority:'persian'};
const plays = candidateFrom({...base, observed_plays_per_hour:4, observed_views_per_hour:9000, observed_likes_per_hour:100},'test',new Map());
const views = candidateFrom({...base, source_url:'https://example.com/views', observed_views_per_hour:300, observed_likes_per_hour:900},'test',new Map());
const engagement = candidateFrom({
  ...base,
  source_url:'https://example.com/engagement',
  likes:40, shares:30, comments:20,
  observed_likes_per_hour:5, observed_shares_per_hour:10, observed_comments_per_hour:7,
  observed_likes_acceleration_per_hour2:1,
  observed_shares_acceleration_per_hour2:2,
  observed_comments_acceleration_per_hour2:3
},'test',new Map());
const cumulativeEngagement = candidateFrom({
  ...base, source_url:'https://example.com/cumulative-engagement',
  likes:40, shares:30, comments:20
},'test',new Map());
const cumulativePlays = candidateFrom({
  ...base, source_url:'https://example.com/cumulative-plays',
  plays:1000, views:90000
},'test',new Map());
const localOnly = candidateFrom({
  ...base, source_url:'https://example.com/local-proxy',
  local_content_score:4, vertical_score:3, views_per_hour_proxy:1000
},'test',new Map());

assert.equal(MAX_SHORTLIST_CANDIDATES, 1000, 'the merged shortlist should retain up to 1000 candidates');
assert.ok(compare(plays, views) < 0, 'measured plays must outrank measured views');
assert.ok(compare(views, engagement) < 0, 'measured views must outrank combined social-engagement velocity');
assert.equal(engagement.comments, 20, 'comment totals must be preserved');
assert.equal(engagement.observed_comments_per_hour, 7, 'measured comment velocity must be preserved');
assert.equal(engagement.social_engagement_count, 90, 'cumulative engagement must sum shares, comments and likes');
assert.deepEqual(score(engagement).slice(0,3), [3,22,6],
  'shares, comments and likes velocities must be combined, with acceleration used only as a tie-breaker');
assert.ok(compare(engagement, cumulativeEngagement) < 0,
  'measured combined engagement velocity must outrank cumulative engagement');
assert.equal(score(cumulativeEngagement)[0], 2,
  'cumulative shares, comments and likes form one fallback tier');
assert.equal(score(cumulativeEngagement)[1], 90);
assert.ok(compare(cumulativeEngagement, cumulativePlays) < 0,
  'cumulative social engagement must outrank cumulative plays and views');
assert.ok(compare(engagement, localOnly) < 0,
  'measured social growth must outrank local/format and lifetime-view proxies');
assert.equal(plays.republish_eligible, false, 'unknown rights must remain non-publishable');
console.log('MERGE_SHORT_CANDIDATE_TESTS_PASSED');
