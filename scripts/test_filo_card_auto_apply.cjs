'use strict';

const assert = require('node:assert/strict');
const {
  titleTokens, relatedVideoScore, selectRelatedVideo,
  cardTimes, buildCardsToAdd
} = require('./filo_card_auto_apply.cjs');

assert.ok(titleTokens('آشپزی در طبیعت و چالش') .has('آشپزی'));
assert.equal(titleTokens('کتاب و تاریخ').has('و'), false);

const target = {
  video_code: 'abc123', user_id: 7, category_id: 4,
  title: 'دوچرخه سواری هیجان انگیز در جنگل'
};
const relevant = {
  video_code: 'def456', user_id: 7, category_id: 4,
  status_id: 1, title: 'دوچرخه سواری در طبیعت و جنگل'
};
const unrelated = {
  video_code: 'xyz789', user_id: 7, category_id: 9,
  status_id: 1, title: 'آموزش زبان انگلیسی'
};
assert.ok(relatedVideoScore(target, relevant) !== null);
assert.equal(relatedVideoScore(target, unrelated), null);
assert.equal(relatedVideoScore(target, { ...relevant, user_id: 8 }), null);
assert.equal(selectRelatedVideo(target, [unrelated, relevant]).video_code, 'def456');

assert.deepStrictEqual(cardTimes(120), { follow: 30, related: 91 });
assert.throws(() => cardTimes(12));

const snapshot = { cards: [] };
const additions = buildCardsToAdd(snapshot, relevant, 120);
assert.equal(additions.length, 2);
assert.equal(additions[0].type, 'f');
assert.equal(additions[1].type, 'v');
assert.equal(additions[1].data.video_code, 'def456');

const withFollow = { cards: [{ type: 'f', startTime: [0,0,20], data: '', position: 1 }] };
const videoOnly = buildCardsToAdd(withFollow, relevant, 120);
assert.equal(videoOnly.length, 1);
assert.equal(videoOnly[0].type, 'v');

const withBoth = { cards: additions };
assert.equal(buildCardsToAdd(withBoth, relevant, 120).length, 0);
assert.throws(() => buildCardsToAdd({ cards: [{}, {}, {}, {}, {}] }, relevant, 120));
console.log('filo_card_auto_apply_tests_passed');
