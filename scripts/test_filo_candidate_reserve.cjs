'use strict';

const assert = require('node:assert/strict');
const {
  parseRelativeAgeHours,
  canonicalizeUrl,
  hasPersianTitle,
  observedHistoryRate,
  buildCandidateReserve
} = require('./build_filo_candidate_reserve.cjs');

const now = Date.parse('2026-12-06T16:30:00.000Z');
assert.equal(parseRelativeAgeHours('۳ سال پیش'), 3 * 365 * 24);
assert.equal(parseRelativeAgeHours('۲ ساعت پیش'), 2);
assert.equal(parseRelativeAgeHours('نیم ساعت پیش'), 0.5);
assert.equal(canonicalizeUrl('https://youtu.be/abcd1234?si=abc'), 'https://www.youtube.com/watch?v=abcd1234');
assert.equal(canonicalizeUrl('https://www.youtube.com/shorts/abcd1234?feature=share'), 'https://www.youtube.com/watch?v=abcd1234');
assert.equal(hasPersianTitle('یک ویدئوی فارسی جذاب'), true);
assert.equal(hasPersianTitle('He is so good.🔥 #shorts'), false);
assert.equal(observedHistoryRate([
  { at: '2026-12-06T15:00:00.000Z', views: 100 },
  { at: '2026-12-06T16:00:00.000Z', views: 700 }
], now), 600);

const trendIntelligence = {
  updated_at: '2026-12-06T16:25:00.000Z',
  items: [
    {
      platform: 'youtube',
      source: 'youtube_global_chart',
      title: 'چالش طنز تازه و خنده‌دار در مسابقه',
      url: 'https://www.youtube.com/watch?v=persian001&utm_source=test',
      published_at: '2026-12-05T16:30:00.000Z',
      discovered_at: '2026-12-06T16:20:00.000Z',
      views: 12000,
      plays: 120,
      plays_velocity_per_hour: 95,
      plays_velocity_kind: 'observed',
      plays_acceleration_per_hour2: 20,
      views_velocity_per_hour: 950,
      views_velocity_kind: 'observed',
      views_acceleration_per_hour2: 20,
      momentum_priority_score: 8.5,
      rights_status: 'not_assessed'
    },
    {
      platform: 'telegram',
      source: 'telegram_native_video',
      title: 'ویدئوی پربازدید فارسی درباره یک موضوع داغ',
      url: 'https://t.me/example/100',
      published_at: '2026-12-04T14:30:00.000Z',
      discovered_at: '2026-12-06T16:20:00.000Z',
      views: 250000,
      views_velocity_per_hour: 0,
      views_velocity_kind: 'insufficient_trusted_samples',
      momentum_priority_score: 7,
      stale_signal: false,
      rights_status: 'not_assessed'
    },
    {
      platform: 'youtube',
      source: 'youtube_global_chart',
      title: 'He is so good.🔥 #shorts',
      url: 'https://www.youtube.com/watch?v=foreign001',
      published_at: '2026-12-05T16:30:00.000Z',
      discovered_at: '2026-12-06T16:20:00.000Z',
      views: 5000000,
      views_velocity_per_hour: 100000,
      views_velocity_kind: 'observed',
      momentum_priority_score: 10
    },
    {
      platform: 'youtube',
      title: 'محتوای قدیمی فارسی',
      url: 'https://www.youtube.com/watch?v=old001',
      published_at: '2026-11-25T16:30:00.000Z',
      discovered_at: '2026-12-06T16:20:00.000Z',
      views: 1000000,
      views_velocity_per_hour: 50000,
      views_velocity_kind: 'observed',
      momentum_priority_score: 9
    }
  ]
};
const platformTrends = {
  schemaVersion: 3,
  updated_at: '2026-12-06T16:24:00.000Z',
  telegram: {
    telegram001: {
      platform: 'telegram',
      title: 'مهارت جالب و نمایشی با استقبال کاربران',
      url: 'https://t.me/example/101',
      published_at: '2026-12-06T04:30:00.000Z',
      last_seen_at: '2026-12-06T16:22:00.000Z',
      last_views: 18000,
      velocity_per_hour: 500,
      velocity_kind: 'observed',
      acceleration_per_hour2: 12,
      rights_status: 'not_assessed'
    }
  }
};
const filoSearch = {
  updatedAt: '2026-12-06T16:15:00.000Z',
  items: {
    'OldFilo01': {
      video_code: 'OldFilo01',
      title: 'ویدئوی قدیمی فیلو با آمار بالا',
      url: 'https://ifilo.net/v/OldFilo01',
      create_date: '۳ سال پیش',
      lastMetricsFetchedAt: '2026-12-06T16:10:00.000Z',
      visit_count: 900000,
      globalTrendSearchMatches: [{ trendTraffic: 2000 }]
    }
  }
};

const reserve = buildCandidateReserve({
  trendIntelligence,
  platformTrends,
  filoSearch,
  now
});
assert.equal(reserve.schemaVersion, 1);
assert.equal(reserve.candidates.some(item => item.platform === 'youtube' && item.title === 'چالش طنز تازه و خنده‌دار در مسابقه'), true);
assert.equal(reserve.candidates.some(item => item.title === 'He is so good.🔥 #shorts'), false,
  'non-Persian global chart entries must not enter the Persian candidate reserve');
const oldMeasuredCandidate = reserve.candidates.find(item => item.title === 'محتوای قدیمی فارسی');
assert.ok(oldMeasuredCandidate,
  'a dated back-catalog video with fresh observed velocity may remain in the discovery reserve up to 30 days');
assert.equal(oldMeasuredCandidate.candidateTier, 'view_velocity');
assert.equal(oldMeasuredCandidate.publicationReady, false,
  'back-catalog discovery must not bypass the seven-day automatic-publication age gate');
assert.ok(oldMeasuredCandidate.publicationBlockers.includes('publication_age_not_verified_within_seven_days'));
assert.equal(reserve.candidates.some(item => item.title === 'ویدئوی قدیمی فیلو با آمار بالا'), false,
  'relative publication ages such as three years ago must be parsed and excluded');
assert.equal(reserve.candidates.some(item => item.candidateTier === 'trend_plus_popularity'), true,
  'high current views plus a strong trend signal must be retained when trusted velocity samples are unavailable');
assert.equal(reserve.summary.publicationReady, 0,
  'social discovery or a trend score alone must never authorize publication');
assert.equal(reserve.summary.rightsPending, reserve.candidates.length);
assert.equal(reserve.candidates.every(item => item.publicationReady === false), true);
assert.equal(reserve.candidates.every(item => item.publicationBlockers.includes('item_level_republication_rights_not_verified')), true);
assert.equal(reserve.candidates[0].candidateTier, 'play_velocity',
  'observed play velocity is the first ranking tier; acceleration is only a tie-breaker');
assert.equal(reserve.candidates.some(item => item.platform === 'telegram' && item.candidateTier === 'view_velocity'), true);
assert.equal(reserve.policy.rightsRule, 'discovery_is_not_republication_permission');

const unknownAgeVelocityReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:25:00.000Z',
    items: [{
      platform: 'telegram', title: 'ویدئوی فارسی با سرعت رشد معتبر',
      url: 'https://t.me/example/unknown-age',
      discovered_at: '2026-12-06T16:20:00.000Z',
      views: 1750, views_velocity_per_hour: 1624.1,
      views_velocity_kind: 'observed', rights_status: 'not_assessed'
    }]
  }, now
});
assert.equal(unknownAgeVelocityReserve.candidates.length, 1,
  'fresh observed velocity with missing publication date must remain in the reserve watchlist');
assert.equal(unknownAgeVelocityReserve.candidates[0].candidateTier, 'measured_velocity_age_unverified');
assert.equal(unknownAgeVelocityReserve.candidates[0].publicationReady, false);
assert.ok(unknownAgeVelocityReserve.candidates[0].publicationBlockers.includes('publication_age_not_verified_within_seven_days'));

const duplicatedUrlReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:25:00.000Z',
    items: [
      {
        platform: 'youtube',
        title: 'ویدئوی مشترک فارسی با بازدید زیاد',
        url: 'https://www.youtube.com/watch?v=shared001',
        published_at: '2026-12-06T10:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 1000,
        views_velocity_per_hour: 10,
        views_velocity_kind: 'observed'
      }
    ]
  },
  platformTrends: {
    updated_at: '2026-12-06T16:24:00.000Z',
    youtube_cc: {
      sameVideo: {
        platform: 'youtube_cc',
        title: 'ویدئوی مشترک فارسی با بازدید زیاد',
        url: 'https://youtu.be/shared001?feature=share',
        published_at: '2026-12-06T10:00:00.000Z',
        last_seen_at: '2026-12-06T16:22:00.000Z',
        last_views: 1200,
        velocity_per_hour: 12,
        velocity_kind: 'observed'
      }
    }
  },
  now
});
assert.equal(duplicatedUrlReserve.candidates.length, 1,
  'canonical URLs must collapse duplicate sightings across different discovery adapters');
assert.deepEqual(duplicatedUrlReserve.candidates[0].sources, ['youtube', 'youtube_cc']);

const shortsAndNativeReserve = buildCandidateReserve({
  shortsPriority: {
    generated_at: '2026-12-06T16:25:00.000Z',
    candidates: [
      {
        source_platform: 'youtube_shorts',
        source: 'youtube_shorts_scout',
        source_url: 'https://www.youtube.com/shorts/shorts001',
        title: 'چالش فارسی با سرعت مشاهده‌شده در شورتز',
        published_at: '2026-12-06T11:30:00.000Z',
        views: 33000,
        observed_views_per_hour: 140,
        views_per_hour_proxy: 500,
        rights_decision: 'pending_rights_review'
      },
      {
        source_platform: 'social',
        source: 'web_indexed_reel',
        source_url: 'https://www.instagram.com/reel/insta001',
        title: 'واکنش غیرمنتظره در یک ویدئوی ترند فارسی',
        published_at: '2026-12-06T13:30:00.000Z',
        views: 62000,
        trend_score: 60,
        views_per_hour_proxy: 800,
        rights_decision: 'pending_rights_review'
      }
    ]
  },
  nativeLedger: {
    updatedAt: '2026-12-06T16:25:00.000Z',
    candidateReserve: [{
      sourceCode: 'Native01',
      sourceTitle: 'چالش طنز تازه در فید بومی فیلو',
      sourceUrl: 'https://ifilo.net/v/Native01',
      ageHours: 1,
      viewCount: 4000,
      playCount: 1700,
      measuredMetric: 'plays',
      velocityPerMinute: 4,
      lastObservedAt: '2026-12-06T16:25:00.000Z'
    }]
  },
  now
});
const youtubeShort = shortsAndNativeReserve.candidates.find(item => item.url === 'https://www.youtube.com/watch?v=shorts001');
assert.ok(youtubeShort);
assert.equal(youtubeShort.platform, 'youtube');
assert.equal(youtubeShort.candidateTier, 'view_velocity');
assert.equal(youtubeShort.viewsPerHour, 140,
  'the observed Shorts view-rate field is trusted as measured velocity');
assert.equal(youtubeShort.viewsPerHourProxy, 500,
  'the estimated views-per-hour proxy remains a separate non-measured field');
assert.equal(youtubeShort.publicationReady, false,
  'Shorts candidates remain rights-gated even when they have observed view velocity');

const instagramReel = shortsAndNativeReserve.candidates.find(item => item.url === 'https://www.instagram.com/reel/insta001');
assert.ok(instagramReel);
assert.equal(instagramReel.platform, 'instagram',
  'social source platform must be inferred from its URL when the record only says social');
assert.equal(instagramReel.candidateTier, 'trend_plus_popularity',
  'a fresh trend-marked high-view Reel can enter the popularity fallback tier');
assert.equal(instagramReel.viewsPerHour, null,
  'a views-per-hour proxy must never be treated as observed velocity');
assert.equal(instagramReel.viewsPerHourProxy, 800);
assert.equal(instagramReel.publicationReady, false);

const nativeCandidate = shortsAndNativeReserve.candidates.find(item => item.url === 'https://ifilo.net/v/Native01');
assert.ok(nativeCandidate);
assert.equal(nativeCandidate.platform, 'filo');
assert.equal(nativeCandidate.candidateTier, 'play_velocity');
assert.equal(nativeCandidate.publicationReady, false,
  'native permission hints are discovery evidence only; the Filo detail endpoint still owns publication authorization');

const staleObservationReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-03T16:00:00.000Z',
    items: [{
      platform: 'telegram',
      title: 'ویدئوی فارسی با داده قدیمی',
      url: 'https://t.me/example/old',
      published_at: '2026-12-05T12:00:00.000Z',
      discovered_at: '2026-12-03T15:00:00.000Z',
      views: 100000,
      views_velocity_per_hour: 1000,
      views_velocity_kind: 'observed'
    }]
  },
  now
});
assert.equal(staleObservationReserve.candidates.length, 0,
  'old cached observations must not be re-used as current trend evidence');

console.log('FILO_CANDIDATE_RESERVE_TESTS_PASSED');
