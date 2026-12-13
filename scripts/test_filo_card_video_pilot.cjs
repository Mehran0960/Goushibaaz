'use strict';
const assert = require('node:assert/strict');
const { assertPilotTarget, isRelatedOutdoorPair, buildVideoCard, assertVideoCardPersisted } = require('./filo_card_video_pilot.cjs');

const candidate = {
  id: 987, video_code: 'NDmGUlv', user_id: 123, title: 'آشپزی در طبیعت چالش و سرگرمی کلیپ',
  duration: 85, status_id: 1, image_thumb_url: '/thumb.jpg',
  slide_player_path: '/s/NDmGUlv', wall_path: '/v/NDmGUlv',
};
assertPilotTarget('Mehran0960/Goushibaaz', 'Bgt6LRt', 'NDmGUlv', 90, 0);
assert.throws(() => assertPilotTarget('Mehran0960/ai_news_bot', 'Bgt6LRt', 'NDmGUlv', 90, 0));
assert.throws(() => assertPilotTarget('Mehran0960/Goushibaaz', 'wrong', 'NDmGUlv', 90, 0));
assert.throws(() => assertPilotTarget('Mehran0960/Goushibaaz', 'Bgt6LRt', 'wrong', 90, 0));
assert.equal(isRelatedOutdoorPair('دوچرخه سواری هیجان انگیز در جنگل', candidate.title), true);
assert.equal(isRelatedOutdoorPair('دوچرخه سواری هیجان انگیز در جنگل', 'کتاب نازنین داستایوسکی'), false);
assert.deepStrictEqual(buildVideoCard(90, candidate, 0), {
  type: 'v', startTime: [0, 1, 30], data: candidate, position: 0,
});
assert.throws(() => buildVideoCard(2, candidate, 0));
assert.throws(() => buildVideoCard(90, candidate, 4));
assert.throws(() => buildVideoCard(90, { video_code: 'missing' }, 0));
const persisted = {
  type: 'v', startTime: [0, 1, 30], position: 0,
  data: {
    video_code: 'NDmGUlv', title: candidate.title, duration: 85,
    slide_player_path: candidate.slide_player_path, wall_path: candidate.wall_path,
    image_thumb_url: candidate.image_thumb_url,
  },
};
assert.equal(assertVideoCardPersisted([persisted], buildVideoCard(90, candidate, 0), candidate), persisted);
const sanitized = { ...candidate };
delete sanitized.active;
delete sanitized.can_edit;
assert.doesNotThrow(() => assertVideoCardPersisted([persisted], buildVideoCard(90, candidate, 0), sanitized));
assert.throws(() => assertVideoCardPersisted([{ ...persisted, data: { ...persisted.data, title: 'wrong' } }], buildVideoCard(90, candidate, 0), candidate));
console.log('filo_card_video_pilot_tests_passed');
