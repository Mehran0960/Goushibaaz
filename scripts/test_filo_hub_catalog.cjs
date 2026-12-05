'use strict';

const assert = require('node:assert/strict');
const { MAX_VIDEOS, buildCatalog, extractVideoCode } = require('./build_filo_hub_catalog.cjs');

assert.equal(extractVideoCode({ newVideoCode: 'AbC_123' }), 'AbC_123');
assert.equal(extractVideoCode({ newVideoCode: 'bad code', publicUrl: 'https://ifilo.net/v/AbC_123' }), 'AbC_123');
assert.equal(extractVideoCode({ newVideoCode: '', publicUrl: 'https://ifilo.net.evil.example/v/AbC_123' }), null);
assert.equal(extractVideoCode({ newVideoCode: '', publicUrl: 'http://ifilo.net/v/AbC_123' }), null);

const catalog = buildCatalog({
  posts: [
    { status: 'public_verified', newVideoCode: 'New_123', repostTitle: 'New title', submittedAt: '2026-12-05T12:00:00Z', sourceCode: 'private-a', score: 999 },
    { status: 'public_verified', newVideoCode: 'Old_123', repostTitle: 'Old title', submittedAt: '2026-12-04T12:00:00Z' },
    { status: 'submitted_unconfirmed', newVideoCode: 'Pending123', repostTitle: 'Pending title', submittedAt: '2026-12-05T13:00:00Z' },
    { status: 'rejected_by_filo', newVideoCode: 'Reject123', repostTitle: 'Rejected title', submittedAt: '2026-12-05T14:00:00Z' },
    { status: 'public_verified', newVideoCode: 'New_123', repostTitle: 'Updated title', submittedAt: '2026-12-05T15:00:00Z' },
    { status: 'public_verified', newVideoCode: 'Invalid code', repostTitle: 'Invalid title', submittedAt: '2026-12-05T16:00:00Z' },
    { status: 'public_verified', newVideoCode: 'NoDate123', repostTitle: 'No date', submittedAt: 'not-a-date' }
  ]
});

assert.equal(catalog.schemaVersion, 1);
assert.equal(catalog.channelName, 'گوشی‌باز');
assert.equal(catalog.profileUrl, 'https://ifilo.net/funtime24');
assert.equal(catalog.videos.length, 2);
assert.equal(catalog.videos[0].videoCode, 'New_123');
assert.equal(catalog.videos[0].title, 'Updated title');
assert.equal(catalog.videos[0].embedUrl, 'https://ifilo.net/embed/New_123');
assert.equal(catalog.videos[1].videoCode, 'Old_123');
assert.equal(Object.hasOwn(catalog.videos[0], 'sourceCode'), false);
assert.equal(Object.hasOwn(catalog.videos[0], 'score'), false);

const many = Array.from({ length: 60 }, (_, i) => ({
  status: 'public_verified',
  newVideoCode: 'Vid' + String(i).padStart(5, '0'),
  repostTitle: 'Video ' + i,
  submittedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString()
}));
assert.equal(buildCatalog({ posts: many }).videos.length, MAX_VIDEOS);

console.log('FILO_HUB_CATALOG_TESTS_OK');
