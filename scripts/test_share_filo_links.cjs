'use strict';

const assert = require('node:assert/strict');
const { eligiblePosts, selectNextPost, buildMessage, MIN_INTERVAL_MS, buildStepSummary } = require('./share_filo_links.cjs');

const ledger = { posts: [
  { status: 'public_verified', publicUrl: 'https://ifilo.net/v/Abc1234', repostTitle: 'ویدئوی اول', submittedAt: '2026-12-05T10:00:00Z' },
  { status: 'rejected_by_filo', publicUrl: 'https://ifilo.net/v/Def5678', repostTitle: 'ردشده', submittedAt: '2026-12-05T11:00:00Z' },
  { status: 'public_verified', publicUrl: 'https://evil.example/v/Ghi9012', repostTitle: 'دامنه نامعتبر', submittedAt: '2026-12-05T12:00:00Z' },
  { status: 'public_verified', publicUrl: 'https://ifilo.net/v/Jkl3456', repostTitle: 'ویدئوی دوم', submittedAt: '2026-12-05T13:00:00Z' }
] };
const posts = eligiblePosts(ledger);
assert.equal(posts.length, 2);
assert.equal(posts[0].videoCode, 'Jkl3456');
assert.equal(selectNextPost(posts, { sentVideoCodes: { Jkl3456: true } }).videoCode, 'Abc1234');
assert.match(buildMessage(posts[0]), /https:\/\/ifilo\.net\/v\/Jkl3456/);
assert.equal(MIN_INTERVAL_MS, 21600000);

const summary = buildStepSummary([
  { platform: 'telegram', status: 'sent', videoCode: 'Jkl3456' },
  { platform: 'bale', status: 'skipped_missing_credentials' }
], 12, '2026-12-08T00:00:00.000Z');
assert.match(summary, /Eligible public Filo links: 12/);
assert.match(summary, /telegram:.*video Jkl3456/);
assert.match(summary, /bale:.*skipped_missing_credentials/);
assert.match(summary, /does not publish to Filo or play videos/);

console.log('FILO_LINK_SHARE_TESTS_OK');
