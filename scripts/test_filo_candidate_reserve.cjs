'use strict';

const assert = require('node:assert/strict');
const {
  parseRelativeAgeHours,
  canonicalizeUrl,
  hasPersianTitle,
  canonicalizeCandidateTitle,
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
  { at: '2026-12-06T15:30:00.000Z', views: 400 },
  { at: '2026-12-06T16:00:00.000Z', views: 700 }
], now), 600);
assert.equal(observedHistoryRate([
  { at: '2026-12-04T11:00:00.000Z', views: 100 },
  { at: '2026-12-04T11:30:00.000Z', views: 400 },
  { at: '2026-12-04T12:00:00.000Z', views: 700 }
], now), null, 'observed velocity must expire when its latest sample is older than 48 hours');
assert.equal(observedHistoryRate([
  { at: '2026-12-06T15:00:00.000Z', views: 100 },
  { at: '2026-12-06T16:00:00.000Z', views: 700 }
], now), null,
  'two counter snapshots are not enough to establish observed velocity');
assert.equal(observedHistoryRate([
  { at: '2026-12-06T16:25:00.000Z', views: 100 },
  { at: '2026-12-06T16:27:00.000Z', views: 200 },
  { at: '2026-12-06T16:29:00.000Z', views: 300 }
], now), null,
  'three near-simultaneous samples must not manufacture a strong hourly growth rate');
assert.equal(canonicalizeCandidateTitle('اعتراف دختر با چاقو + فیلم @کانال'),
  canonicalizeCandidateTitle('اعتراف دختر با چاقو فیلم'),
  'Persian punctuation, social handles and symbols must not hide an exact duplicate title');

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
assert.equal(reserve.sourceSnapshots.trendIntelligence, '2026-12-06T16:25:00.000Z',
  'candidate monitoring snapshots must retain exact observation time instead of rounding freshness down to an hour');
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
assert.equal(reserve.candidates.some(item => item.candidateTier === 'cumulative_view_fallback'), true,
  'high current views remain in the reserve as an absolute-engagement fallback when trusted velocity samples are unavailable');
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
assert.equal(instagramReel.candidateTier, 'cumulative_view_fallback',
  'a fresh high-view Reel remains in the absolute-view fallback tier even without measured velocity');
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

const shortsPopularityReserve = buildCandidateReserve({
  shortsPriority: {
    generated_at: '2026-12-06T16:25:00.000Z',
    candidates: [
      {
        source_platform: 'youtube_shorts',
        discovery_origin: 'mediafarsi_shorts',
        source_url: 'https://www.youtube.com/shorts/popular001',
        title: 'ویدئوی فارسی بسیار پربازدید در فهرست شورتز',
        published_at: '2026-12-05T16:30:00.000Z',
        views: 488000,
        observed_views_per_hour: 0,
        views_per_hour_proxy: 10166.7,
        rights_decision: 'pending_rights_review'
      },
      {
        source_platform: 'youtube_shorts',
        discovery_origin: 'mediafarsi_shorts',
        source_url: 'https://www.youtube.com/shorts/lowviews01',
        title: 'ویدئوی فارسی کم بازدید در فهرست شورتز',
        published_at: '2026-12-06T10:30:00.000Z',
        views: 1200,
        observed_views_per_hour: 0,
        views_per_hour_proxy: 200,
        rights_decision: 'pending_rights_review'
      },
      {
        source_platform: 'youtube_shorts',
        discovery_origin: 'mediafarsi_shorts',
        source_url: 'https://www.youtube.com/shorts/stale001',
        title: 'ویدئوی فارسی قدیمی در فهرست شورتز',
        published_at: '2026-11-28T16:30:00.000Z',
        views: 900000,
        observed_views_per_hour: 0,
        views_per_hour_proxy: 10000,
        rights_decision: 'pending_rights_review'
      }
    ]
  },
  now
});
assert.equal(shortsPopularityReserve.candidates.length, 2,
  'recent Shorts with positive cumulative views remain in the popularity fallback reserve even when measured velocity is unavailable');
assert.equal(shortsPopularityReserve.candidates[0].candidateTier, 'cumulative_view_fallback');
assert.equal(shortsPopularityReserve.candidates[0].rankTier, 6,
  'cumulative views remain behind cumulative social engagement and play counts');
assert.equal(shortsPopularityReserve.candidates[1].candidateTier, 'cumulative_view_fallback');
assert.equal(shortsPopularityReserve.candidates[0].viewsPerHour, null,
  'an estimated view-rate proxy must not be relabelled as measured growth');
assert.equal(shortsPopularityReserve.candidates[0].viewsPerHourProxy, 10166.7);
assert.equal(shortsPopularityReserve.candidates[0].publicationReady, false,
  'the Shorts watchlist is discovery-only until item-level rights and import checks pass');
assert.ok(shortsPopularityReserve.candidates.every(item =>
  item.publicationBlockers.includes('item_level_republication_rights_not_verified')),
  'higher cumulative views only improve reserve rank and never bypass item-level rights');

const duplicateTitleReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:25:00.000Z',
    items: [{
      platform: 'telegram',
      title: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
      url: 'https://t.me/example/crimeA',
      published_at: '2026-12-06T12:00:00.000Z',
      discovered_at: '2026-12-06T16:20:00.000Z',
      views: 120000,
      trend_score: 40,
      rights_status: 'not_assessed'
    }]
  },
  platformTrends: {
    updated_at: '2026-12-06T16:24:00.000Z',
    aparat: {
      duplicateStory: {
        platform: 'aparat',
        title: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران فیلم',
        url: 'https://www.aparat.com/v/crimeB',
        published_at: '2026-12-06T12:10:00.000Z',
        last_seen_at: '2026-12-06T16:22:00.000Z',
        last_views: 125000,
        velocity_per_hour: 600,
        velocity_kind: 'observed',
        rights_status: 'not_assessed'
      }
    }
  },
  now
});
assert.equal(duplicateTitleReserve.candidates.length, 1,
  'identical Persian source headlines from different source IDs and URLs must collapse into one reserve item');
assert.equal(duplicateTitleReserve.summary.duplicateTitlesCollapsed, 1);
assert.deepEqual(duplicateTitleReserve.candidates[0].sources.sort(), ['aparat', 'telegram']);

const engagementFallbackReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:25:00.000Z',
    items: [
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با تاریخچه پخش و بازدید مستقل',
        url: 'https://t.me/example/play-history',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 10000,
        plays: 90,
        playMetricHistory: [
          { at: '2026-12-06T15:00:00.000Z', value: 10 },
          { at: '2026-12-06T15:15:00.000Z', value: 25 },
          { at: '2026-12-06T15:30:00.000Z', value: 70 }
        ],
        viewMetricHistory: [
          { at: '2026-12-06T15:00:00.000Z', value: 1000 },
          { at: '2026-12-06T15:15:00.000Z', value: 2000 },
          { at: '2026-12-06T15:30:00.000Z', value: 5000 }
        ]
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با تاریخچه اشتراک',
        url: 'https://t.me/example/share-history',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 5000,
        shares: 30,
        shareMetricHistory: [
          { at: '2026-12-06T15:00:00.000Z', value: 1 },
          { at: '2026-12-06T15:15:00.000Z', value: 3 },
          { at: '2026-12-06T15:30:00.000Z', value: 10 }
        ]
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با تاریخچه پسندیدن',
        url: 'https://t.me/example/like-history',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 5000,
        likes: 300,
        favoriteMetricHistory: [
          { at: '2026-12-06T15:00:00.000Z', value: 10 },
          { at: '2026-12-06T15:15:00.000Z', value: 50 },
          { at: '2026-12-06T15:30:00.000Z', value: 130 }
        ]
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با تاریخچه نظرها',
        url: 'https://t.me/example/comment-history',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 5000,
        comments: 60,
        commentMetricHistory: [
          { at: '2026-12-06T15:00:00.000Z', value: 0 },
          { at: '2026-12-06T15:15:00.000Z', value: 15 },
          { at: '2026-12-06T15:30:00.000Z', value: 45 }
        ]
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با شتاب اشتراک‌گذاری بالا',
        url: 'https://t.me/example/share-velocity',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 5000,
        shares: 80,
        observed_shares_per_hour: 12
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با شتاب پسندیدن بالا',
        url: 'https://t.me/example/like-velocity',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 5000,
        favorite_count: 180,
        observed_likes_per_hour: 18
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با تعامل اجتماعی بالا',
        url: 'https://t.me/example/social-engagement',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 10000,
        shares: 100,
        likes: 200
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با ترند و بازدید بالا',
        url: 'https://t.me/example/trend-popular',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 12000,
        trend_score: 60
      },
      {
        platform: 'telegram',
        title: 'شمارنده پخش ثابت و آمار بازدید بالاتر',
        url: 'https://t.me/example/flat-play',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:20:00.000Z',
        views: 12000,
        plays_velocity_per_hour: 0,
        plays_velocity_kind: 'observed',
        views_velocity_per_hour: 900,
        views_velocity_kind: 'observed',
        shares: 800,
        likes: 12000,
        trend_score: 90
      }
    ]
  },
  now
});
const byTitle = title => engagementFallbackReserve.candidates.find(item => item.title === title);
assert.equal(byTitle('ویدئوی فارسی با تاریخچه پخش و بازدید مستقل').candidateTier, 'play_velocity');
assert.equal(byTitle('ویدئوی فارسی با تاریخچه پخش و بازدید مستقل').playsPerHour, 120);
assert.equal(byTitle('ویدئوی فارسی با تاریخچه اشتراک').candidateTier, 'engagement_velocity');
assert.equal(byTitle('ویدئوی فارسی با تاریخچه اشتراک').sharesPerHour, 18);
assert.equal(byTitle('ویدئوی فارسی با تاریخچه پسندیدن').candidateTier, 'engagement_velocity');
assert.equal(byTitle('ویدئوی فارسی با تاریخچه پسندیدن').likesPerHour, 240);
assert.equal(byTitle('ویدئوی فارسی با تاریخچه نظرها').candidateTier, 'engagement_velocity');
assert.equal(byTitle('ویدئوی فارسی با تاریخچه نظرها').commentsPerHour, 90);
assert.equal(byTitle('ویدئوی فارسی با شتاب اشتراک‌گذاری بالا').candidateTier, 'engagement_velocity');
assert.equal(byTitle('ویدئوی فارسی با شتاب اشتراک‌گذاری بالا').sharesPerHour, 12);
assert.equal(byTitle('ویدئوی فارسی با شتاب پسندیدن بالا').candidateTier, 'engagement_velocity');
assert.equal(byTitle('ویدئوی فارسی با تعامل اجتماعی بالا').candidateTier, 'cumulative_social_engagement');
assert.equal(byTitle('ویدئوی فارسی با تعامل اجتماعی بالا').socialEngagementCount, 300);
assert.equal(byTitle('ویدئوی فارسی با تعامل اجتماعی بالا').socialEngagementRatePercent, 3);
assert.equal(byTitle('ویدئوی فارسی با ترند و بازدید بالا').candidateTier, 'cumulative_view_fallback');
assert.equal(byTitle('شمارنده پخش ثابت و آمار بازدید بالاتر').candidateTier, 'view_velocity',
  'a flat play counter must not suppress positive measured view velocity');
assert.equal(engagementFallbackReserve.summary.publicationReady, 0,
  'engagement and trend evidence must never authorize republication');

const accelerationAwareReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:30:00.000Z',
    items: [
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با شتاب افزایشی بازدید',
        url: 'https://t.me/example/accelerating-views',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:25:00.000Z',
        views: 500,
        observed_views_per_hour: 1200,
        views_velocity_kind: 'observed',
        views_acceleration_per_hour2: 0,
        views_history: [
          { at: '2026-12-06T15:00:00.000Z', views: 100 },
          { at: '2026-12-06T15:15:00.000Z', views: 200 },
          { at: '2026-12-06T15:30:00.000Z', views: 500 }
        ]
      },
      {
        platform: 'telegram',
        title: 'ویدئوی فارسی با شتاب کاهشی بازدید',
        url: 'https://t.me/example/decelerating-views',
        published_at: '2026-12-06T12:00:00.000Z',
        discovered_at: '2026-12-06T16:25:00.000Z',
        views: 500,
        observed_views_per_hour: 1200,
        views_velocity_kind: 'observed',
        views_acceleration_per_hour2: 0,
        views_history: [
          { at: '2026-12-06T15:00:00.000Z', views: 100 },
          { at: '2026-12-06T15:15:00.000Z', views: 500 },
          { at: '2026-12-06T15:30:00.000Z', views: 700 }
        ]
      }
    ]
  },
  now
});
const accelerating = accelerationAwareReserve.candidates.find(item => item.title.includes('شتاب افزایشی'));
const decelerating = accelerationAwareReserve.candidates.find(item => item.title.includes('شتاب کاهشی'));
assert.equal(accelerating.momentumMetric, 'views');
assert.equal(accelerating.viewAccelerationKind, 'observed_history');
assert.equal(accelerating.momentumTrend, 'accelerating');
assert.equal(accelerating.viewsAccelerationPerHour2, 3200);
assert.equal(decelerating.momentumTrend, 'decelerating');
assert.equal(decelerating.viewsAccelerationPerHour2, -3200);
assert.ok(accelerationAwareReserve.candidates.indexOf(accelerating) <
  accelerationAwareReserve.candidates.indexOf(decelerating),
  'when measured view velocity ties, positive acceleration ranks ahead of deceleration');

const burstAccelerationReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:30:00.000Z',
    items: [{
      platform: 'telegram',
      title: 'ویدئوی فارسی با نمونه‌برداری خوشه‌ای و شتاب مثبت',
      url: 'https://t.me/example/burst-accelerating-views',
      published_at: '2026-12-06T12:00:00.000Z',
      discovered_at: '2026-12-06T16:25:00.000Z',
      views: 1700,
      observed_views_per_hour: 1418,
      views_velocity_kind: 'observed',
      views_acceleration_per_hour2: 0,
      views_history: [
        { at: '2026-12-06T15:00:00.000Z', views: 100 },
        { at: '2026-12-06T15:00:26.000Z', views: 110 },
        { at: '2026-12-06T15:04:20.000Z', views: 150 },
        { at: '2026-12-06T15:04:52.000Z', views: 160 },
        { at: '2026-12-06T16:10:00.000Z', views: 1700 }
      ]
    }]
  },
  now
});
const burstAccelerating = burstAccelerationReserve.candidates[0];
assert.equal(burstAccelerating.viewAccelerationKind, 'observed_history');
assert.equal(burstAccelerating.momentumTrend, 'accelerating');
assert.ok(burstAccelerating.viewsAccelerationPerHour2 > 0,
  'rapid samples must be collapsed to the last counter in each measurement burst');
assert.notEqual(burstAccelerating.viewsAccelerationPerHour2, 0,
  'a source default acceleration of zero must not mask measurable history momentum');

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

const largeCandidateInput = Array.from({ length: 1005 }, (_, i) => ({
  platform: 'telegram',
  title: 'ویدئوی فارسی جذاب شماره ' + i + ' با بازدید بالا',
  url: 'https://t.me/capacity/' + (i + 1),
  published_at: '2026-12-06T15:00:00.000Z',
  discovered_at: '2026-12-06T16:25:00.000Z',
  views: 1000 + i,
}));
const expandedReserve = buildCandidateReserve({
  trendIntelligence: {
    updated_at: '2026-12-06T16:25:00.000Z',
    items: largeCandidateInput,
  },
  now,
  maxCandidates: 1500,
});
assert.equal(expandedReserve.candidates.length, 1000,
  'expanded reserve must retain up to 1000 unique candidates, rather than silently truncating at 500');