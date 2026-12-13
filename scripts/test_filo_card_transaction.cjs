'use strict';

const assert = require('node:assert/strict');
const { normalizeEditResponse } = require('./filo_card_transaction.cjs');

const payload = {
  isRepublish: false,
  isLockEdit: false,
  video: {
    id: 123,
    video_code: '4VnDscA',
    title: 'Sample video',
    description: 'Preserve exactly',
    playlist_id: 0,
    category_id: 4,
    has_comment: 1,
    allow_download: 1,
    only_in_filo: 0,
    status_id: 1,
    made_for_kids: 0,
    over18: 0,
    can_republish: 1,
    made_by_me: 0,
    cards: [{ type: 'f', startTime: [0, 0, 1], data: '', position: 1 }],
    video_url: 'https://example.invalid/video.mp4',
    subtitle_file_name: 'subtitle.srt',
    duration: 194,
  },
};

const model = normalizeEditResponse(payload, '4VnDscA');
assert.equal(model.id, 123);
assert.equal(model.title, 'Sample video');
assert.equal(model.jost_save_cards, false);
assert.deepEqual(model.cards, payload.video.cards);
assert.equal(model.made_for_kids, false);
assert.equal(model.over18, false);
assert.equal(model.has_comment, true);
assert.equal(model.allow_download, true);
assert.equal(model.subtitle_file_name, 'subtitle.srt');

assert.throws(() => normalizeEditResponse({ ...payload, isLockEdit: true }, '4VnDscA'), /locked/);
assert.throws(() => normalizeEditResponse(payload, 'wrong123'), /code_mismatch/);
assert.throws(() => normalizeEditResponse({ ...payload, video: { ...payload.video, status_id: 11 } }, '4VnDscA'), /status_1/);
assert.throws(() => normalizeEditResponse({ ...payload, video: { ...payload.video, id: null } }, '4VnDscA'), /id_missing/);
assert.throws(() => normalizeEditResponse({ ...payload, video: { ...payload.video, cards: [1,2,3,4,5,6] } }, '4VnDscA'), /card_count_invalid/);

console.log('FILO_CARD_TRANSACTION_MODEL_TESTS_PASSED');
