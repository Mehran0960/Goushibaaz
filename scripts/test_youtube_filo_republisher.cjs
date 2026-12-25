'use strict';

const assert = require('node:assert/strict');
const {
  TARGET_HANDLE,
  TARGET_CHANNEL_ID,
  parseCredentials,
  safeFiloPageUrl,
  selectPost,
  buildYouTubeMetadata,
  isAllowedFiloMediaUrl,
  mediaKind,
  createLedger,
  recordSourceFailure,
  parseSsrVideoData
} = require('./youtube_filo_republisher.cjs');

const credentials = parseCredentials(JSON.stringify({
  client_id: 'client-id',
  client_secret: 'client-secret',
  refresh_token: 'refresh-token'
}));
assert.equal(credentials.clientId, 'client-id');
assert.equal(credentials.clientSecret, 'client-secret');
assert.equal(credentials.refreshToken, 'refresh-token');
assert.throws(() => parseCredentials(''), /missing_secret/);
assert.throws(() => parseCredentials('{broken'), /invalid_secret_json/);
assert.throws(() => parseCredentials(JSON.stringify({ client_id: 'id' })), /secret_requires/);

assert.equal(TARGET_HANDLE, '@gushibaaz');
assert.equal(TARGET_CHANNEL_ID, 'UC98J6frB2O9ihBAW0AdEQog');
const validPost = {
  newVideoCode: 'AbCd123',
  publicUrl: 'https://ifilo.net/v/AbCd123',
  status: 'public_verified',
  sourceTitle: 'عنوان اصلی برای مخاطب یوتیوب',
  repostTitle: 'عنوان آزمایشی برای ویدئوی گوشی‌باز',
  repostDescription: 'در فیلو دنبال کنید؛ این کپشن مخصوص فیلو است.',
  feedTagLabel: 'طنز',
  submittedAt: '2026-12-25T03:00:00.000Z'
};
assert.equal(safeFiloPageUrl(validPost), 'https://ifilo.net/v/AbCd123');
assert.throws(() => safeFiloPageUrl({ ...validPost, publicUrl: 'https://ifilo.net/v/Other123' }), /mismatch/);
assert.throws(() => safeFiloPageUrl({ ...validPost, newVideoCode: '../other' }), /invalid_filo_video_code/);

const sourceState = {
  posts: [
    { ...validPost, newVideoCode: 'OldPost1', publicUrl: 'https://ifilo.net/v/OldPost1', submittedAt: '2026-12-25T02:00:00.000Z' },
    { ...validPost, newVideoCode: 'Pending1', publicUrl: 'https://ifilo.net/v/Pending1', status: 'submitted_pending_approval', submittedAt: '2026-12-25T03:01:00.000Z' },
    { ...validPost, newVideoCode: 'NewPost2', publicUrl: 'https://ifilo.net/v/NewPost2', submittedAt: '2026-12-25T03:20:00.000Z' },
    { ...validPost, newVideoCode: 'NewPost1', publicUrl: 'https://ifilo.net/v/NewPost1', submittedAt: '2026-12-25T03:05:00.000Z' },
    { ...validPost, newVideoCode: 'WrongHost', publicUrl: 'https://example.com/v/WrongHost', submittedAt: '2026-12-25T03:06:00.000Z' }
  ]
};
const baseline = '2026-12-25T02:50:54.000Z';
const selected = selectPost(sourceState, { items: [] }, baseline, Date.parse('2026-12-25T04:00:00.000Z'));
assert.equal(selected.newVideoCode, 'NewPost1');
const afterOne = selectPost(sourceState, { items: [{ filoVideoCode: 'NewPost1' }] }, baseline, Date.parse('2026-12-25T04:00:00.000Z'));
assert.equal(afterOne.newVideoCode, 'NewPost2');
assert.equal(selectPost(sourceState, { items: [] }, baseline, Date.parse('2026-12-25T03:01:00.000Z')), null);

const retryLedger = {
  items: [],
  failures: {
    NewPost1: {
      attempts: 1,
      nextRetryAt: '2026-12-25T04:30:00.000Z'
    }
  }
};
assert.equal(
  selectPost(sourceState, retryLedger, baseline, Date.parse('2026-12-25T04:00:00.000Z')).newVideoCode,
  'NewPost2',
  'a temporarily unavailable source must not block later YouTube candidates'
);
assert.equal(
  selectPost(sourceState, retryLedger, baseline, Date.parse('2026-12-25T04:31:00.000Z')).newVideoCode,
  'NewPost1',
  'the failed source must become eligible again after its backoff'
);
recordSourceFailure(retryLedger, validPost, new Error('temporary CDN error'), Date.parse('2026-12-25T04:00:00.000Z'));
assert.equal(retryLedger.failures.AbCd123.attempts, 1);
assert.equal(retryLedger.failures.AbCd123.nextRetryAt, '2026-12-25T04:10:00.000Z');

const metadata = buildYouTubeMetadata(validPost);
assert.equal(metadata.snippet.title, validPost.sourceTitle);
assert.match(metadata.snippet.description, /کانال گوشی‌باز را دنبال کنید/);
assert.doesNotMatch(metadata.snippet.description, /فیلو/i);
assert.equal(metadata.snippet.categoryId, '24');
assert.equal(metadata.status.privacyStatus, 'public');
assert.equal(metadata.status.selfDeclaredMadeForKids, false);
assert.equal(Array.from(buildYouTubeMetadata({
  ...validPost, sourceTitle: 'و'.repeat(150), repostTitle: 'و'.repeat(150)
}).snippet.title).length, 100);

assert.equal(isAllowedFiloMediaUrl('https://cdn.ifilo.net/media/video.mp4?token=abc'), true);
assert.equal(isAllowedFiloMediaUrl('http://cdn.ifilo.net/media/video.mp4'), false);
assert.equal(isAllowedFiloMediaUrl('https://example.com/video.mp4'), false);
assert.equal(isAllowedFiloMediaUrl('https://ifilo.net.evil.example/video.mp4'), false);
assert.equal(mediaKind('https://cdn.ifilo.net/v/master.m3u8?x=1'), 'hls');
assert.equal(mediaKind('https://cdn.ifilo.net/v/master.mpd'), 'dash');
assert.equal(mediaKind('https://cdn.ifilo.net/v/file.mp4'), 'direct');
assert.equal(mediaKind('https://cdn.ifilo.net/v/segment.ts', 'video/mp2t'), null);


const ssr = parseSsrVideoData('<script>window.__SSR_VIDEO__ = {"videoCode":"WAxjeir","videoUrl":"https://ice.ifilo.net/filo/video/example/D1Ei-720.mp4","nested":{"duration":23,"caption":"brace } inside string"}};</script>');
assert.equal(ssr.videoCode, 'WAxjeir');
assert.equal(ssr.duration, undefined);
assert.equal(ssr.nested.duration, 23);
assert.equal(ssr.nested.caption, 'brace } inside string');
assert.equal(parseSsrVideoData('<html>no SSR state</html>'), null);

const ledger = createLedger();
assert.equal(ledger.targetHandle, '@gushibaaz');
assert.equal(ledger.targetChannelId, 'UC98J6frB2O9ihBAW0AdEQog');
assert.deepEqual(ledger.items, []);
assert.deepEqual(ledger.failures, {});

console.log('YOUTUBE_FILO_REPUBLISHER_TESTS_OK');
