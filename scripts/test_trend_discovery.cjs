'use strict';

const assert = require('node:assert/strict');
const {
  buildTrendSearches,
  rotateSearchBatch,
  scoreTrendTitleOverlap
} = require('./trend_discovery.cjs');

const now = Date.parse('2026-10-30T16:00:00.000Z');
const snapshot = {
  telegram: {
    comedy: {
      title: 'ویدیوی فارسی؛ ترفند فوتبالی و حرکت غیرمنتظره در تهران',
      url: 'https://t.me/example/100',
      lane: 'comedy',
      velocity_kind: 'observed',
      velocity_per_hour: 12000,
      last_seen_at: new Date(now).toISOString()
    },
    politics: {
      title: 'تجمع انتخاباتی و واکنش غیرمنتظره مردم',
      url: 'https://t.me/example/101',
      lane: 'news_or_current_affairs',
      velocity_kind: 'observed',
      velocity_per_hour: 900000,
      last_seen_at: new Date(now).toISOString()
    },
    stale: {
      title: 'Funny dog trick',
      url: 'https://t.me/example/102',
      lane: 'animals',
      velocity_kind: 'observed',
      velocity_per_hour: 50000,
      last_seen_at: new Date(now - 40 * 3600000).toISOString()
    },
    estimated: {
      title: 'Surprising pet moment',
      url: 'https://t.me/example/103',
      lane: 'animals',
      velocity_kind: 'estimated_from_lifetime_views',
      velocity_per_hour: 999999,
      last_seen_at: new Date(now).toISOString()
    },
    comedy2: {
      title: 'غافلگیری طنز در آشپزی؛ واکنش خنده‌دار',
      url: 'https://t.me/example/104',
      lane: 'food_cooking',
      velocity_kind: 'observed',
      velocity_per_hour: 8000,
      last_seen_at: new Date(now).toISOString()
    }
  }
};

const firstSlot = buildTrendSearches(snapshot, { nowMs: now });
assert.equal(firstSlot.length, 1);
assert.match(firstSlot[0].query, /^filetype:video /);
assert.ok(firstSlot[0].trendTitle);
assert.equal(firstSlot[0].trendLane, 'news_or_current_affairs',
  'highest observed velocity, not an entertainment lane bonus, should lead trend discovery');
assert.equal(firstSlot[0].trendUrl.startsWith('https://t.me/'), true);
const expandedTrends = buildTrendSearches(snapshot, { nowMs: now, limit: 12 });
assert.ok(expandedTrends.some(item => item.trendLane === 'news_or_current_affairs'),
  'current-affairs lanes must be included when velocity is observed');
assert.equal(buildTrendSearches({telegram:{harmful:{
  title:'Graphic violence and gore', lane:'news_or_current_affairs', velocity_kind:'observed',
  velocity_per_hour:999999, last_seen_at:new Date(now).toISOString()
}}},{nowMs:now,limit:4}).length,0,
  'graphic content remains excluded independently of its topic');

assert.equal(buildTrendSearches({youtube_cc:{foreign:{
  title:'QUANDO VOCÊ CRESCEU COM PAIS SUPERPROTETORES',
  lane:'comedy', velocity_kind:'observed', velocity_per_hour:999999,
  last_seen_at:new Date(now).toISOString()
}}},{nowMs:now,limit:4}).length,0,
  'foreign-language high velocity must not enter Persian trend discovery');

const fourLeads = buildTrendSearches({
  aparat: {
    aparat1: {
      title: 'Clever Persian kitchen trick for faster cooking',
      url: 'https://aparat.com/v/example01',
      lane: 'practical_tips_or_life_hacks',
      velocity_kind: 'observed',
      velocity_per_hour: 6500,
      acceleration_per_hour2: 1200,
      last_seen_at: new Date(now).toISOString()
    }
  },
  social: {
    social1: {
      title: 'بازسازی دیدنی؛ نتیجهٔ قبل و بعد',
      url: 'https://www.instagram.com/reel/ABC123/',
      lane: 'transformation_or_satisfying',
      velocity_kind: 'observed',
      velocity_per_hour: 7000,
      acceleration_per_hour2: 9000,
      last_seen_at: new Date(now).toISOString()
    }
  },
  ...snapshot
}, { nowMs: now, limit: 4 });
assert.equal(fourLeads.length, 4);
assert.ok(fourLeads.every(item => /[\\u0600-\\u06FF]/u.test(item.trendTitle) || /\\b(?:persian|farsi)\\b/i.test(item.trendTitle)),
  'external trend leads must be Persian-language rather than foreign-language high-velocity clips');
assert.ok(fourLeads.some(item => item.trendAcceleration > 0));
assert.ok(fourLeads.some(item => item.trendUrl.includes('aparat.com')));

const nextSlot = buildTrendSearches(snapshot, { nowMs: now + 5 * 60000 });
assert.notEqual(nextSlot[0].trendUrl, firstSlot[0].trendUrl,
  'the observed trend lead should rotate on the next five-minute slot');

const batch = rotateSearchBatch(['a','b','c','d','e','f','g'], 3, now);
assert.deepEqual(batch.length, 3);
assert.notDeepEqual(batch, rotateSearchBatch(['a','b','c','d','e','f','g'], 3, now + 5 * 60000),
  'archive query batches should rotate between five-minute slots');

assert.ok(scoreTrendTitleOverlap(
  'Football legend performs an incredible trick shot',
  'Unexpected football legend trick shot in Tehran'
) >= 4, 'clear title overlap should add a meaningful trend relevance signal');
assert.equal(scoreTrendTitleOverlap(
  'A squirrel eats a nut',
  'Unexpected football legend trick shot in Tehran'
), 0, 'unrelated media should not receive a trend title-match bonus');

console.log('TREND_DISCOVERY_TESTS_PASSED');
