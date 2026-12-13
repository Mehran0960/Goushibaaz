'use strict';
const assert = require('node:assert/strict');
const { buildFormModel, buildFollowCard, assertPilotTarget, normalizeMetadata } = require('./filo_card_apply_pilot.cjs');

const source = {
  id: 123, video_code: 'Bgt6LRt', title: 'Pilot', description: 'keep me',
  playlist_id: 2, category_id: 4, status_id: 1, has_comment: 1,
  allow_download: 1, only_in_filo: 0, made_for_kids: 0, over18: 0,
  can_republish: 1, made_by_me: 1, video_url: 'https://example.invalid/video.mp4',
  cards: [{ type: 'v', startTime: [0, 0, 10], data: { video_code: 'abc' }, position: 0 }],
  subtitle_file_name: 'sub.srt',
};
const model = buildFormModel(source, false);
assert.equal(model.id, 123);
assert.equal(model.title, 'Pilot');
assert.equal(model.has_comment, true);
assert.equal(model.made_for_kids, false);
assert.equal(model.over18, false);
assert.equal(model.cards.length, 1);
assert.equal(model.jost_save_cards, false);
assert.deepStrictEqual(normalizeMetadata(model), normalizeMetadata({ ...model, playlist_id: String(model.playlist_id), has_comment: 1 }));
assert.deepStrictEqual(buildFollowCard(30), { type: 'f', startTime: [0, 0, 30], data: '', position: 1 });
assert.throws(() => buildFollowCard(2));
assert.throws(() => assertPilotTarget('Mehran0960/ai_news_bot', 'Bgt6LRt', 30));
assert.throws(() => assertPilotTarget('Mehran0960/Goushibaaz', 'otherCode', 30));
assert.throws(() => assertPilotTarget('Mehran0960/Goushibaaz', 'Bgt6LRt', 31));
assertPilotTarget('Mehran0960/Goushibaaz', 'Bgt6LRt', 30);
console.log('filo_card_apply_pilot_tests_passed');
