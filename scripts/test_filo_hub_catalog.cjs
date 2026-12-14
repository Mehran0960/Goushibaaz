'use strict';

async function main() {
const assert = require('node:assert/strict');
const {
  MAX_VIDEOS,
  classifyVideoCategory,
  buildCatalog,
  extractVideoCode,
  safeThumbnailUrl,
  cleanDescription,
  extractPublicMetadata,
  enrichCatalog
} = require('./build_filo_hub_catalog.cjs');

assert.equal(extractVideoCode({ newVideoCode: 'AbC_123' }), 'AbC_123');
assert.equal(extractVideoCode({ newVideoCode: 'bad code', publicUrl: 'https://ifilo.net/v/AbC_123' }), 'AbC_123');
assert.equal(extractVideoCode({ newVideoCode: '', publicUrl: 'https://ifilo.net.evil.example/v/AbC_123' }), null);
assert.equal(extractVideoCode({ newVideoCode: '', publicUrl: 'http://ifilo.net/v/AbC_123' }), null);
assert.equal(safeThumbnailUrl('https://star.ifilo.net/filo/video/a/b/thumb.webp'), 'https://star.ifilo.net/filo/video/a/b/thumb.webp');
assert.equal(safeThumbnailUrl('https://evil.example/filo/video/thumb.webp'), null);
assert.equal(safeThumbnailUrl('http://star.ifilo.net/filo/video/thumb.webp'), null);

assert.equal(
  cleanDescription('این ویدئو دربارهٔ «طنز سارا عقابی / گداهای قدیم» است. این ویدیو رو دوست داشتین؟', 'طنز سارا عقابی گداهای قدیم'),
  'طنز سارا عقابی گداهای قدیم'
);
assert.equal(
  cleanDescription('کارتون و انیمیشن بسیار بسیار بسیار جذاب و دیدنی و پر مخاطب از باب اسفنجی', 'باب اسفنجی جدید'),
  'باب اسفنجی جدید'
);
assert.equal(
  cleanDescription('باب و پاتریک 👍 خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن.', 'عنوان اصلی'),
  'باب و پاتریک'
);

const metadata = extractPublicMetadata(
  '<html><head><meta property="og:image" content="https://star.ifilo.net/filo/video/a/b/thumb.webp">' +
  '<meta content="عنوان ویدئو: توضیح واقعی و کوتاه 👍 خوشت اومد؟ لایک کن" property="og:description"></head></html>',
  'عنوان ویدئو'
);
assert.equal(metadata.thumbnailUrl, 'https://star.ifilo.net/filo/video/a/b/thumb.webp');
assert.equal(metadata.description, 'توضیح واقعی و کوتاه');

const catalog = buildCatalog({
  posts: [
    { status: 'public_verified', newVideoCode: 'New_123', repostTitle: 'New title', submittedAt: '2026-12-05T12:00:00Z', sourceCode: 'private-a', score: 999 },
    { status: 'public_verified', newVideoCode: 'Old_123', repostTitle: 'Old title', submittedAt: '2026-12-04T12:00:00Z' },
    { status: 'public_verified', newVideoCode: 'Food_123', repostTitle: 'طرز تهیه کیک شکلاتی', repostDescription: 'آموزش مرحله به مرحله پخت کیک شکلاتی خانگی با مواد ساده.', feedTagLabel: 'آشپزی', submittedAt: '2026-12-05T14:30:00Z' },
    { status: 'submitted_unconfirmed', newVideoCode: 'Pending123', repostTitle: 'Pending title', submittedAt: '2026-12-05T13:00:00Z' },
    { status: 'rejected_by_filo', newVideoCode: 'Reject123', repostTitle: 'Rejected title', submittedAt: '2026-12-05T14:00:00Z' },
    { status: 'public_verified', newVideoCode: 'New_123', repostTitle: 'Updated title', submittedAt: '2026-12-05T15:00:00Z' },
    { status: 'public_verified', newVideoCode: 'Invalid code', repostTitle: 'Invalid title', submittedAt: '2026-12-05T16:00:00Z' },
    { status: 'public_verified', newVideoCode: 'NoDate123', repostTitle: 'No date', submittedAt: 'not-a-date' }
  ]
});

assert.equal(catalog.schemaVersion, 3);
assert.equal(catalog.channelName, 'گوشی‌باز');
assert.equal(catalog.profileUrl, 'https://ifilo.net/funtime24');
assert.equal(catalog.videos.length, 3);
assert.equal(catalog.videos[0].videoCode, 'New_123');
assert.equal(catalog.videos[0].title, 'Updated title');
assert.equal(catalog.videos[0].embedUrl, 'https://ifilo.net/embed/New_123');
assert.equal(catalog.videos[0].thumbnailUrl, null);
assert.equal(catalog.videos[1].videoCode, 'Food_123');
assert.equal(catalog.videos[1].description, 'آموزش مرحله به مرحله پخت کیک شکلاتی خانگی با مواد ساده.');
assert.equal(catalog.videos[1].categorySlug, 'food');
assert.equal(catalog.videos[1].categoryLabel, 'آشپزی و غذا');
assert.equal(catalog.videos[2].videoCode, 'Old_123');
assert.deepEqual(classifyVideoCategory('گربه بازیگوش با توپ', '', '').categorySlug, 'animals');
assert.equal(Object.hasOwn(catalog.videos[0], 'sourceCode'), false);
assert.equal(Object.hasOwn(catalog.videos[0], 'score'), false);

const priorCatalog = {
  schemaVersion: 1,
  videos: [{
    videoCode: 'Old_123',
    title: 'Old title',
    description: 'این ویدئو دربارهٔ «Old title» است. این ویدیو رو دوست داشتین؟',
    thumbnailUrl: 'https://star.ifilo.net/filo/video/old/thumb.webp'
  }]
};
let fetched = 0;
const enriched = await enrichCatalog(catalog, priorCatalog, async url => {
  fetched += 1;
  if (url === 'https://ifilo.net/v/Food_123' || url === 'https://ifilo.net/v/Old_123') {
    return new Response('public metadata temporarily unavailable', { status: 503 });
  }
  assert.equal(url, 'https://ifilo.net/v/New_123');
  return new Response(
    '<meta property="og:image" content="https://star.ifilo.net/filo/video/new/thumb.webp">' +
    '<meta property="og:description" content="Updated title: توضیح تازه">',
    { status: 200, headers: { 'content-type': 'text/html' } }
  );
});
assert.equal(fetched, 3);
assert.equal(enriched.schemaVersion, 3);
assert.equal(enriched.videos[0].thumbnailUrl, 'https://star.ifilo.net/filo/video/new/thumb.webp');
assert.equal(enriched.videos[0].description, 'توضیح تازه');
assert.equal(enriched.videos[1].thumbnailUrl, 'https://star.ifilo.net/filo/video/old/thumb.webp');
assert.equal(enriched.videos[1].description, 'Old title');

const many = Array.from({ length: 60 }, (_, i) => ({
  status: 'public_verified',
  newVideoCode: 'Vid' + String(i).padStart(5, '0'),
  repostTitle: 'Video ' + i,
  submittedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString()
}));
assert.equal(buildCatalog({ posts: many }).videos.length, MAX_VIDEOS);

console.log('FILO_HUB_CATALOG_TESTS_OK');
}

main().catch(error => {
  console.error('FILO_HUB_CATALOG_TESTS_FAILED ' + String(error && error.stack || error));
  process.exitCode = 1;
});