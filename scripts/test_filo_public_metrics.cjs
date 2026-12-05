'use strict';

const assert = require('node:assert/strict');
const {
  DEFAULTS,
  parseVideoCode,
  canonicalVideoUrl,
  parseCounter,
  extractSpanCounter,
  parsePublicVideoPage,
  getVerifiedPosts,
  selectDiversePosts,
  calculateGrowth
} = require('./filo_public_metrics.cjs');

const samplePage = [
  '<html><head>',
  '<meta property="og:title" content="ANIME SAKURA - فیلو">',
  '<script type="application/ld+json">',
  JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: 'ANIME SAKURA',
    interactionStatistic: {
      '@type': 'InteractionCounter',
      interactionType: 'https://schema.org/WatchAction',
      userInteractionCount: 4
    }
  }),
  '</script></head><body>',
  '<a class="favorite i-sh"><span class="favorite">2</span></a>',
  '<a id="comment-el"><span class="comment">1</span></a>',
  '<div class="i-sh"><span class="visit">5</span></div>',
  '<a class="btn-social-networks"><span class="share-count">3</span></a>',
  '</body></html>'
].join('');

assert.equal(parseVideoCode('KDIvO7V'), 'KDIvO7V');
assert.equal(parseVideoCode('https://ifilo.net/v/KDIvO7V'), 'KDIvO7V');
assert.equal(parseVideoCode('https://ifilo.net.evil.example/v/KDIvO7V'), null);
assert.equal(parseVideoCode('https://example.com/v/KDIvO7V'), null);
assert.equal(parseVideoCode('http://ifilo.net/v/KDIvO7V'), null);
assert.equal(parseVideoCode('https://ifilo.net/login'), null);
assert.equal(canonicalVideoUrl('KDIvO7V'), 'https://ifilo.net/v/KDIvO7V');

assert.equal(parseCounter('۱٬۲۳۴'), 1234);
assert.equal(parseCounter('1,234'), 1234);
assert.equal(parseCounter('not-a-number'), null);

const parsed = parsePublicVideoPage(samplePage);
assert.equal(parsed.title, 'ANIME SAKURA');
assert.equal(parsed.publicVisits, 5);
assert.equal(parsed.likes, 2);
assert.equal(parsed.comments, 1);
assert.equal(parsed.shares, 3);
assert.equal(parsed.structuredWatchCount, 4);
assert.equal(parsed.counterMismatch, true);
assert.equal(parsed.parseStatus, 'ok');

assert.equal(extractSpanCounter('<span class="unrelated">999</span>', 'visit'), null);
assert.equal(
  parsePublicVideoPage('<html><body><span class="favorite">4</span></body></html>').parseStatus,
  'public_counter_missing'
);

const verified = getVerifiedPosts({
  posts: [
    { status: 'public_verified', newVideoCode: 'aBC1234', publicUrl: 'https://ifilo.net/v/aBC1234', submittedAt: '2026-12-05T10:00:00Z', categoryId: 1 },
    { status: 'submitted_unconfirmed', newVideoCode: 'xYZ1234', publicUrl: 'https://ifilo.net/v/xYZ1234' },
    { status: 'public_verified', newVideoCode: 'bad code', publicUrl: 'https://example.com/v/bad', submittedAt: '2026-12-05T11:00:00Z' },
    { status: 'public_verified', newVideoCode: 'dEF5678', publicUrl: 'https://ifilo.net/v/dEF5678', submittedAt: '2026-12-05T09:00:00Z', categoryId: 2 }
  ]
});
assert.equal(verified.length, 2);
assert.deepEqual(new Set(verified.map(post => post.videoCode)), new Set(['aBC1234', 'dEF5678']));

const balanced = selectDiversePosts([
  { videoCode: 'a1aa', categoryId: '1', submittedAt: '2026-12-05T10:00:00Z' },
  { videoCode: 'a2aa', categoryId: '1', submittedAt: '2026-12-05T09:00:00Z' },
  { videoCode: 'b1bb', categoryId: '2', submittedAt: '2026-12-05T08:00:00Z' },
  { videoCode: 'c1cc', categoryId: '3', submittedAt: '2026-12-05T07:00:00Z' }
], new Set(), 3);
assert.deepEqual(balanced.map(post => post.videoCode), ['a1aa', 'b1bb', 'c1cc']);

const growth = calculateGrowth({
  snapshots: [
    { checkedAt: '2026-12-05T00:00:00Z', publicVisits: 100 },
    { checkedAt: '2026-12-05T12:00:00Z', publicVisits: 160 }
  ]
});
assert.equal(growth.deltaVisits, 60);
assert.equal(growth.elapsedHours, 12);
assert.equal(growth.visitsPerHour, 5);
assert.equal(growth.counterDecreased, false);

const decrease = calculateGrowth({
  snapshots: [
    { checkedAt: '2026-12-05T00:00:00Z', publicVisits: 160 },
    { checkedAt: '2026-12-05T12:00:00Z', publicVisits: 155 }
  ]
});
assert.equal(decrease.counterDecreased, true);
assert.equal(DEFAULTS.maxTrackedVideos, 30);
assert.equal(DEFAULTS.samplePerRun, 15);

console.log('FILO_PUBLIC_VIEW_METRICS_TESTS_OK');
