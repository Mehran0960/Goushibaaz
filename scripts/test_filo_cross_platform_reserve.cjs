'use strict';

const assert = require('node:assert/strict');
const {
  canonicalUrl,
  normalizedTitle,
  buildReserve
} = require('./build_filo_cross_platform_reserve.cjs');

const now = Date.parse('2026-12-06T16:00:00.000Z');
const current = new Date(now).toISOString();
const old = new Date(now - 60 * 60 * 60 * 1000).toISOString();

assert.equal(
  canonicalUrl('https://www.youtube.com/watch?v=abc123&utm_source=test#fragment'),
  'https://youtube.com/watch?v=abc123'
);
assert.equal(normalizedTitle('ویدئوی فارسی كمدی'), normalizedTitle('ویدئوی فارسی کمدی'));

const reserve = buildReserve({
  trendIntelligence: {
    updated_at: current,
    items: [
      {
        platform: 'youtube',
        source_platform: 'youtube',
        source: 'youtube_data_api',
        url: 'https://www.youtube.com/watch?v=plays001',
        title: 'چالش فارسی با سرعت پخش رو به رشد در یوتیوب',
        discovered_at: current,
        metrics_observed_at: current,
        plays: 9000,
        views: 45000,
        plays_velocity_kind: 'observed',
        plays_velocity_per_hour: 420,
        views_velocity_kind: 'observed',
        views_velocity_per_hour: 700,
        momentum_priority_score: 9,
        rights_status: 'not_assessed'
      },
      {
        platform: 'telegram',
        source_platform: 'telegram',
        source: 'telegram_native_video',
        url: 'https://t.me/example_channel/100',
        title: 'طنز فارسی با رشد سریع بازدید در کانال تلگرام',
        discovered_at: current,
        metrics_observed_at: current,
        views: 15000,
        views_velocity_kind: 'observed',
        views_velocity_per_hour: 320,
        momentum_priority_score: 8,
        rights_status: 'not_assessed'
      },
      {
        platform: 'instagram',
        source_platform: 'instagram',
        source: 'web_indexed_reel',
        url: 'https://instagram.com/reel/trend001',
        title: 'واکنش غیرمنتظره در یک ویدئوی ترند فارسی',
        discovered_at: current,
        views: 60000,
        views_velocity_kind: 'insufficient_trusted_samples',
        momentum_priority_score: 8,
        candidate_action: 'manual_review',
        rights_status: 'not_assessed'
      },
      {
        platform: 'tiktok',
        source_platform: 'tiktok',
        source: 'web_indexed_tiktok',
        url: 'https://www.tiktok.com/@demo/video/old001',
        title: 'ویدئوی قدیمی تیک تاک',
        discovered_at: old,
        views: 900000,
        momentum_priority_score: 9,
        rights_status: 'not_assessed'
      }
    ]
  },
  platformTrends: {
    updated_at: current,
    telegram: {
      duplicateTelegram: {
        platform: 'telegram',
        source: 'telegram_native_video',
        url: 'https://t.me/example_channel/100?utm_source=feed',
        title: 'طنز فارسی با رشد سریع بازدید در کانال تلگرام',
        last_seen_at: current,
        last_views: 15000,
        velocity_kind: 'observed',
        velocity_per_hour: 320,
        history: [{ at: old, views: 1000 }, { at: current, views: 15000 }]
      }
    }
  },
  globalFiloSearch: {
    updatedAt: current,
    items: {
      FiloTrend01: {
        video_code: 'FiloTrend01',
        title: 'ویدئوی فارسی محبوب در موضوع ترند امروز',
        visit_count: 12000,
        can_republish: 1,
        lastMetricsFetchedAt: current,
        lastTrendMatchedAt: current,
        globalTrendSearchMatches: [{ trendTraffic: 1200 }]
      }
    }
  },
  nativeLedger: {
    updatedAt: current,
    candidateReserve: [{
      sourceCode: 'Native01',
      sourceTitle: 'چالش طنز تازه در فید بومی فیلو',
      sourceUrl: 'https://ifilo.net/v/Native01',
      viewCount: 4000,
      playCount: 1700,
      measuredMetric: 'plays',
      velocityPerMinute: 4,
      reserveStatus: 'measured_velocity_qualified',
      lastObservedAt: current
    }]
  }
}, now);

assert.ok(reserve.coverage.candidateCount >= 4);
assert.ok(reserve.items.length <= 250);
assert.equal(reserve.items[0].rankingTier, 1, 'observed play velocity must outrank observed view velocity');
assert.equal(reserve.items[0].metricType, 'plays');
assert.equal(reserve.items.find(item => item.canonicalUrl === 'https://t.me/example_channel/100').rankingTier, 2);
assert.equal(reserve.items.find(item => item.canonicalUrl === 'https://instagram.com/reel/trend001').rankingTier, 3,
  'trend plus high views is the third tier when trusted velocity is unavailable');
assert.equal(reserve.items.some(item => item.canonicalUrl.includes('old001')), false,
  'stale social candidates must not remain in the active reserve');

const external = reserve.items.find(item => item.platform === 'instagram');
assert.equal(external.publicationAuthorized, false);
assert.equal(external.publicationStatus, 'discovery_only_rights_pending');
assert.equal(external.requiresIndependentRightsCheck, true,
  'external platform popularity must not grant Filo reuse rights');

const native = reserve.items.find(item => item.canonicalUrl === 'https://ifilo.net/v/Native01');
assert.equal(native.publicationStatus, 'native_permission_hint_only_requires_live_detail_check');
assert.equal(native.requiresLiveDetailAndPermissionRecheck, true,
  'native feed hints must still be rechecked through Filo detail and publication gates');

const telegram = reserve.items.find(item => item.canonicalUrl === 'https://t.me/example_channel/100');
assert.equal(telegram.discoveredFrom.length, 2,
  'the same URL discovered through separate ledgers must merge into one candidate');

assert.equal(reserve.rankingOrder[0], 'observed_play_velocity');
assert.equal(reserve.rankingOrder[1], 'observed_view_velocity');
assert.equal(reserve.rankingOrder[2], 'fresh_trend_plus_high_views');

console.log('FILO_CROSS_PLATFORM_RESERVE_TESTS_PASSED');
