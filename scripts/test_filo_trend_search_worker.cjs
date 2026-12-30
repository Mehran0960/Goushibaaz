'use strict';

const assert = require('node:assert/strict');
const {
  mergeCandidate,
  compactVideo,
  combineQuerySearchResults,
  candidateRetentionScore,
  candidateAgeHours,
  candidateGrowthEvidence,
  compareGrowthFirst,
  pruneCandidates,
  refreshQueryDefinitions,
  selectQueriesForRun,
  applyQueryResult,
  MAX_QUERIES_PER_RUN,
  PAGES_PER_QUERY_PER_RUN,
  MIN_METRIC_SAMPLE_INTERVAL_MS
} = require('./filo_trend_search_worker.cjs');

const metricAliases = compactVideo({
  videoCode: 'Metric01', title: 'رشد بازدید و پخش', visit_count: 100,
  plays: 75, shares: 5, favorites: 3
});
assert.equal(MAX_QUERIES_PER_RUN, 12);
assert.equal(PAGES_PER_QUERY_PER_RUN, 12);
assert.equal(MIN_METRIC_SAMPLE_INTERVAL_MS, 5 * 60 * 1000);
assert.equal(metricAliases.video_code, 'Metric01');
const compactFiloAliases = compactVideo({
  v: 'Compact01', t: 'عنوان نتیجه جست‌وجوی فیلو', c: 6, du: 32,
  vc: 1234, pd: 321, cd: '۲ ساعت پیش', hst: 1, co: 1, cr: 1, ac: 1,
  comment_count: 77
});
assert.equal(compactFiloAliases.video_code, 'Compact01');
assert.equal(compactFiloAliases.title, 'عنوان نتیجه جست‌وجوی فیلو');
assert.equal(compactFiloAliases.category_id, 6);
assert.equal(compactFiloAliases.visit_count, 1234);
assert.equal(compactFiloAliases.play_count, 321);
assert.equal(compactFiloAliases.comment_count, 77);
assert.equal(compactFiloAliases.can_republish, 1,
  'compact Filo search flags must be normalized and retained for the authoritative detail recheck');
assert.equal(metricAliases.plays, 75);
assert.ok(candidateRetentionScore(metricAliases) > candidateRetentionScore({
  ...metricAliases, plays: 0, shares: 0, favorites: 0
}), 'cache retention must use normalized engagement aliases');

const combinedQueryResult = combineQuerySearchResults({
  query: 'ترند روز',
  results: [
    { video_code: 'Head001', title: 'نتیجه تازه صفحه اول' },
    { video_code: 'Shared01', title: 'نسخه اولیه' }
  ],
  pagesFetched: 5,
  startPage: 1,
  nextPage: 6,
  complete: false,
  termination: 'max_pages_reached',
  totalUniqueVideos: 2,
  pages: [{ page: 1 }, { page: 2 }]
}, {
  query: 'ترند روز',
  results: [
    { video_code: 'Shared01', title: 'نسخه عمیق‌تر' },
    { video_code: 'Deep001', title: 'نتیجه صفحه عمیق' }
  ],
  pagesFetched: 15,
  startPage: 6,
  nextPage: 21,
  complete: false,
  termination: 'max_pages_reached',
  totalUniqueVideos: 2,
  pages: [{ page: 6 }, { page: 7 }]
});
assert.equal(combinedQueryResult.pagesFetched, 20);
assert.equal(combinedQueryResult.headRefreshPagesFetched, 5);
assert.equal(combinedQueryResult.deepPagesFetched, 15);
assert.deepEqual(combinedQueryResult.results.map(item => item.video_code), ['Head001','Shared01','Deep001']);
assert.equal(combinedQueryResult.results.find(item => item.video_code === 'Shared01').title, 'نسخه عمیق‌تر',
  'overlapping head/deep results must be de-duplicated, retaining the newest scan result');
assert.equal(combinedQueryResult.nextPage, 21);

const state = {
  schemaVersion: 1,
  queries: {},
  items: {},
  totalPagesFetched: 0,
  totalVideosSeen: 0
};
const trends = [{
  title: 'نتیجه بازی تراکتور امروز',
  keywords: ['نتیجه', 'بازی', 'تراکتور'],
  traffic: 500000,
  publishedAt: '2026-11-02T17:30:00.000Z',
  newsItems: [{ title: 'گزارش بازی تراکتور در لیگ برتر' }]
}];

const definitions = refreshQueryDefinitions(state, trends);
assert.ok(definitions >= 2, 'trend phrase, simplified query, and useful related-news query should be indexed');
const now = Date.now();
state.queries['inactive-old-topic'] = {
  query: 'موضوع قدیمی',
  normalized: 'موضوعقدیمی',
  nextPage: 21,
  complete: false,
  activeInLatestFeed: false,
  createdAt: new Date(now - 60 * 60 * 1000).toISOString(),
  lastTrendSeenAt: new Date(now - 60 * 60 * 1000).toISOString()
};
state.queries['expired-old-topic'] = {
  query: 'موضوع منقضی',
  normalized: 'موضوعمنقضی',
  nextPage: 21,
  complete: false,
  activeInLatestFeed: false,
  createdAt: new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString(),
  lastTrendSeenAt: new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString()
};
const selected = selectQueriesForRun(state, now);
assert.ok(selected.length > 0);
assert.equal(selected.some(item => item.normalized === 'موضوعقدیمی'), true,
  'recently trending incomplete queries must continue in the backlog after leaving the live RSS feed');
assert.equal(selected.some(item => item.normalized === 'موضوعمنقضی'), false,
  'expired historical queries must not consume search capacity');
assert.ok(selected.length <= 12);
const backlogIndex = selected.findIndex(item => item.normalized === 'موضوعقدیمی');
const currentIndex = selected.findIndex(item => item.activeInLatestFeed !== false);
assert.ok(currentIndex >= 0 && currentIndex < backlogIndex,
  'current trend searches must retain priority over backlog searches');

const query = selected[0];
const added = applyQueryResult(state, query, {
  results: [{
    video_code: 'Trend001',
    title: 'لحظه دیدنی بازی تراکتور',
    duration: 25,
    globalTrendSearch: {
      query: query.query,
      trendTitle: query.trendTitle,
      trendKeywords: query.trendKeywords
    }
  }],
  pagesFetched: 3,
  nextPage: 4,
  complete: false,
  termination: 'max_pages_reached',
  totalUniqueVideos: 1
});
assert.equal(added.added, 1);
assert.equal(state.items.Trend001.title, 'لحظه دیدنی بازی تراکتور');
assert.equal(state.items.Trend001.globalTrendSearchMatches.length, 1);
assert.ok(Number.isFinite(Date.parse(state.items.Trend001.lastMetricsFetchedAt)),
  'global-search candidates must retain the timestamp at which Filo returned their metrics');
assert.equal(state.queries[query.normalized].nextPage, 4);
assert.equal(state.totalPagesFetched, 3);

const duplicateAdded = mergeCandidate(state.items, {
  video_code: 'Trend001',
  title: 'لحظه دیدنی بازی تراکتور',
  globalTrendSearch: {
    query: query.query,
    trendTitle: query.trendTitle,
    trendKeywords: query.trendKeywords
  }
});
assert.equal(duplicateAdded, true);
assert.equal(state.items.Trend001.globalTrendSearchMatches.length, 1,
  'the same trend/query association must not be duplicated');

const nextBatch = selectQueriesForRun(state, Date.now() + 5 * 60 * 1000);
assert.ok(nextBatch.some(item => item.normalized === query.normalized));
assert.equal(nextBatch.find(item => item.normalized === query.normalized).nextPage, 4,
  'a later worker run must resume at the first unsearched page');


const completedQuery = state.queries[query.normalized];
completedQuery.complete = true;
completedQuery.completedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
completedQuery.activeInLatestFeed = true;
const refreshBatch = selectQueriesForRun(state, Date.now());
const refreshQuery = refreshBatch.find(item => item.normalized === query.normalized);
assert.ok(refreshQuery);
assert.equal(refreshQuery.refreshOnly, true);
assert.equal(refreshQuery.nextPage, 1);

applyQueryResult(state, refreshQuery, {
  results: [],
  pagesFetched: 5,
  nextPage: 6,
  complete: false,
  termination: 'max_pages_reached',
  totalUniqueVideos: 0
});
assert.equal(completedQuery.complete, true, 'a fresh first-page sweep should complete its refresh cycle');
assert.equal(completedQuery.nextPage, 1, 'a refresh cycle must not overwrite the full-search pagination cursor');
assert.equal(completedQuery.refreshOnly, false);
assert.ok(completedQuery.lastRefreshAt);


const cacheNow = Date.parse('2026-12-06T12:00:00.000Z');
assert.equal(candidateAgeHours({ create_date: '۳ روز پیش' }, cacheNow), 72);
assert.equal(candidateAgeHours({ create_date: '3 years ago' }, cacheNow), 3 * 365 * 24);
assert.equal(candidateAgeHours({ created_at: '2026-12-05T12:00:00.000Z' }, cacheNow), 24);
assert.equal(candidateAgeHours({ title: 'تاریخ نامشخص' }, cacheNow), null);

const measuredState = {};
const metricBaseAt = Date.parse('2026-12-05T10:00:00.000Z');
const metricItem = (views, plays, minutesAfterBase) => ({
  video_code: 'Speed01',
  title: 'ویدئوی آزمایشی با رشد بازدید و پخش',
  visit_count: views,
  play_count: plays,
  created_at: new Date(metricBaseAt - 24 * 3600000).toISOString(),
  lastMetricsFetchedAt: new Date(metricBaseAt + minutesAfterBase * 60000).toISOString(),
  globalTrendSearch: { query: 'ترند آزمایشی', trendTitle: 'ترند آزمایشی' }
});
mergeCandidate(measuredState, metricItem(1000, 100, 0));
assert.equal(candidateGrowthEvidence(measuredState.Speed01, cacheNow).metric, 'cumulative_plays',
  'before two independent snapshots, the cumulative play count is used only after social engagement counters are unavailable');
assert.equal(candidateGrowthEvidence(measuredState.Speed01, cacheNow).tier, 2);
mergeCandidate(measuredState, metricItem(1500, 180, 4));
assert.equal(measuredState.Speed01.viewMetricHistory.length, 1,
  'overlapping query results inside five minutes must not become independent metric samples');
mergeCandidate(measuredState, metricItem(1600, 200, 60));
assert.equal(measuredState.Speed01.viewMetricHistory.length, 2);
assert.equal(measuredState.Speed01.playMetricHistory.length, 2);
assert.equal(candidateGrowthEvidence(measuredState.Speed01, cacheNow).metric, 'plays');
assert.equal(candidateGrowthEvidence(measuredState.Speed01, cacheNow).tier, 6,
  'measured play velocity must outrank measured view velocity and popularity proxies');
assert.equal(candidateGrowthEvidence(measuredState.Speed01, cacheNow).velocityPerHour, 100);

mergeCandidate(measuredState, metricItem(2500, 330, 120));
const measuredGrowth = candidateGrowthEvidence(measuredState.Speed01, cacheNow);
assert.equal(measuredGrowth.metric, 'plays');
assert.equal(measuredGrowth.velocityPerHour, 130);
assert.equal(measuredGrowth.accelerationPerHour2, 30,
  'measured acceleration must be computed from three independent observations');

const viewOnlyState = {};
const viewOnlyItem = (views, minutesAfterBase) => ({
  video_code: 'ViewOnly1',
  title: 'ویدئوی دارای شمارنده بازدید',
  visit_count: views,
  created_at: new Date(metricBaseAt - 24 * 3600000).toISOString(),
  lastMetricsFetchedAt: new Date(metricBaseAt + minutesAfterBase * 60000).toISOString()
});
mergeCandidate(viewOnlyState, viewOnlyItem(500, 0));
mergeCandidate(viewOnlyState, viewOnlyItem(900, 60));
assert.equal(candidateGrowthEvidence(viewOnlyState.ViewOnly1, cacheNow).metric, 'views',
  'view velocity is the fallback when the source provides no play counter');
assert.equal(candidateGrowthEvidence(viewOnlyState.ViewOnly1, cacheNow).velocityPerHour, 400);

const flatState = {};
mergeCandidate(flatState, viewOnlyItem(5000, 0));
mergeCandidate(flatState, viewOnlyItem(5000, 60));
assert.equal(candidateGrowthEvidence(flatState.ViewOnly1, cacheNow).tier, 1,
  'when measured views are flat and no social metrics exist, retain the lower-confidence age-based popularity fallback');

const socialState = {};
const socialItem = (shares, likes, minutesAfterBase) => ({
  video_code: 'Social01',
  title: 'ویدئوی فارسی با تعامل اجتماعی',
  share_count: shares,
  favorite_count: likes,
  created_at: new Date(metricBaseAt - 24 * 3600000).toISOString(),
  lastMetricsFetchedAt: new Date(metricBaseAt + minutesAfterBase * 60000).toISOString()
});
mergeCandidate(socialState, socialItem(10, 20, 0));
mergeCandidate(socialState, socialItem(50, 80, 60));
assert.equal(socialState.Social01.shareMetricHistory.length, 2);
assert.equal(socialState.Social01.favoriteMetricHistory.length, 2);
assert.equal(candidateGrowthEvidence(socialState.Social01, cacheNow).metric, 'social_engagement_velocity');
assert.equal(candidateGrowthEvidence(socialState.Social01, cacheNow).tier, 4,
  'measured shares and likes are combined after play and view velocity are unavailable');
assert.equal(candidateGrowthEvidence(socialState.Social01, cacheNow).velocityPerHour, 100);

const likesOnlyState = {};
const likesOnlyItem = (likes, minutesAfterBase) => ({
  video_code: 'Likes001',
  title: 'ویدئوی فارسی با پسندیدن بالا',
  favorite_count: likes,
  created_at: new Date(metricBaseAt - 24 * 3600000).toISOString(),
  lastMetricsFetchedAt: new Date(metricBaseAt + minutesAfterBase * 60000).toISOString()
});
mergeCandidate(likesOnlyState, likesOnlyItem(20, 0));
mergeCandidate(likesOnlyState, likesOnlyItem(100, 60));
assert.equal(candidateGrowthEvidence(likesOnlyState.Likes001).metric, 'social_engagement_velocity');
assert.equal(candidateGrowthEvidence(likesOnlyState.Likes001).tier, 4,
  'measured like velocity belongs to the combined social engagement fallback');

assert.equal(candidateGrowthEvidence({
  visit_count: 10000, share_count: 100, favorite_count: 200
}).metric, 'social_engagement');
assert.equal(candidateGrowthEvidence({
  visit_count: 10000, share_count: 100, favorite_count: 200
}).tier, 3,
  'cumulative social engagement is the fallback before cumulative plays and views');

assert.equal(candidateGrowthEvidence({
  playMetricHistory: [
    { at: new Date(metricBaseAt).toISOString(), value: 10 },
    { at: new Date(metricBaseAt + 60 * 60000).toISOString(), value: 10 }
  ],
  viewMetricHistory: [
    { at: new Date(metricBaseAt).toISOString(), value: 100 },
    { at: new Date(metricBaseAt + 60 * 60000).toISOString(), value: 900 }
  ],
  visit_count: 9000,
  share_count: 2000,
  favorite_count: 5000
}).metric, 'views',
  'a flat play counter must allow measured view velocity to serve as the next fallback');
assert.equal(candidateGrowthEvidence({
  playMetricHistory: [
    { at: new Date(metricBaseAt).toISOString(), value: 10 },
    { at: new Date(metricBaseAt + 60 * 60000).toISOString(), value: 10 }
  ],
  viewMetricHistory: [
    { at: new Date(metricBaseAt).toISOString(), value: 100 },
    { at: new Date(metricBaseAt + 60 * 60000).toISOString(), value: 900 }
  ],
  visit_count: 9000,
  share_count: 2000,
  favorite_count: 5000
}).tier, 5,
  'measured view velocity must outrank lower-priority cumulative engagement when play velocity is flat');

const commentsState = {};
const commentsOnlyItem = (comments, minutesAfterBase) => ({
  video_code: 'Comment1',
  title: 'ویدئوی فارسی با افزایش نظرها',
  comment_count: comments,
  created_at: new Date(metricBaseAt - 24 * 3600000).toISOString(),
  lastMetricsFetchedAt: new Date(metricBaseAt + minutesAfterBase * 60000).toISOString()
});
mergeCandidate(commentsState, commentsOnlyItem(5, 0));
mergeCandidate(commentsState, commentsOnlyItem(35, 60));
assert.equal(commentsState.Comment1.commentMetricHistory.length, 2);
assert.equal(candidateGrowthEvidence(commentsState.Comment1).metric, 'social_engagement_velocity');
assert.equal(candidateGrowthEvidence(commentsState.Comment1).velocityPerHour, 30,
  'comment growth is measured and combined with share/like velocity after play/view velocity');

const cache = {
  OldViral01: {
    video_code: 'OldViral01', title: 'ویدئوی قدیمی بسیار پربازدید',
    visit_count: 9000000, create_date: '۳ سال پیش',
    lastTrendMatchedAt: new Date(cacheNow).toISOString()
  },
  FreshSmall1: {
    video_code: 'FreshSmall1', title: 'ویدئوی تازه کم بازدید',
    visit_count: 80, created_at: new Date(cacheNow - 12 * 3600000).toISOString(),
    lastTrendMatchedAt: new Date(cacheNow).toISOString()
  },
  UnknownDate1: {
    video_code: 'UnknownDate1', title: 'نامزد با تاریخ نامشخص',
    visit_count: 50, lastTrendMatchedAt: new Date(cacheNow).toISOString()
  }
};
assert.equal(pruneCandidates(cache, cacheNow), 2);
assert.deepEqual(Object.keys(cache).sort(), ['FreshSmall1', 'UnknownDate1'],
  'known stale items beyond 30 days are evicted even if highly popular; unknown dates are retained only as discovery leads');
assert.equal(candidateGrowthEvidence(cache.FreshSmall1, cacheNow).tier, 1);

const rankingCache = {
  PersianButSlow: {
    video_code: 'PersianButSlow', title: 'ویدئوی بسیار محبوب قدیمی‌تر',
    visit_count: 1000000, created_at: new Date(cacheNow - 24 * 3600000).toISOString(),
    viewMetricHistory: [
      { at: new Date(cacheNow - 2 * 3600000).toISOString(), value: 1000 },
      { at: new Date(cacheNow - 1 * 3600000).toISOString(), value: 1100 }
    ]
  },
  FastMeasured: {
    video_code: 'FastMeasured', title: 'ویدئوی کم‌محبوب اما سریع',
    visit_count: 100, created_at: new Date(cacheNow - 24 * 3600000).toISOString(),
    viewMetricHistory: [
      { at: new Date(cacheNow - 2 * 3600000).toISOString(), value: 100 },
      { at: new Date(cacheNow - 1 * 3600000).toISOString(), value: 500 }
    ]
  }
};
assert.equal(
  Object.entries(rankingCache).sort((a, b) => compareGrowthFirst(a[1], b[1], cacheNow))[0][0],
  'FastMeasured',
  'fresh observed velocity must outrank cumulative popularity when retaining the capped cache'
);

console.log('FILO_TREND_SEARCH_WORKER_TESTS_PASSED');
