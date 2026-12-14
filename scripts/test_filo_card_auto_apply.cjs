'use strict';
const assert = require('node:assert/strict');
const {
  collectDueTargets,
  selectRelatedVideo,
  buildAutoCards,
  assertPersistedAutoCards
} = require('./filo_card_auto_apply.cjs');

const now = Date.parse('2026-12-14T03:00:00Z');
const native = {
  posts: [
    { status: 'public_verified', newVideoCode: 'ABC12345', submittedAt: '2026-12-14T01:00:00Z', repostTitle: 'گربه بازیگوش در خانه' },
    { status: 'submitted_pending_approval', newVideoCode: 'PEND1234', submittedAt: '2026-12-14T01:30:00Z' },
    { status: 'public_verified', newVideoCode: 'OLD12345', submittedAt: '2026-12-13T23:59:00Z' }
  ]
};
const targets = collectDueTargets(native, { posts: [] }, { processed: {}, deferred: {} }, now);
assert.equal(targets.length, 1);
assert.equal(targets[0].videoCode, 'ABC12345');

const target = {
  video_code: 'ABC12345', title: 'گربه بازیگوش در خانه', category_id: 'cats',
  user_id: 7, duration: 60
};
const related = selectRelatedVideo(target, [
  { video_code: 'MOUSE123', id: 2, title: 'رفتار جالب گربه بازیگوش', category_id: 'cats', user_id: 7, duration: 30, status_id: 1, image_path: '/m.jpg' },
  { video_code: 'OTHER123', id: 3, title: 'راهنمای خرید گوشی موبایل', category_id: 'phones', user_id: 7, duration: 30, status_id: 1 }
]);
assert.equal(related.video_code, 'MOUSE123');

const cards = buildAutoCards({ cards: [] }, target, related);
assert.deepEqual(cards.map(x => x.type), ['v', 'f']);
assert.equal(cards[0].position, 0);
assert.equal(cards[1].position, 1);
assert.ok(cards[0].startTime[2] < cards[1].startTime[2]);
assert.doesNotThrow(() => assertPersistedAutoCards(cards, cards));

const weak = selectRelatedVideo(target, [
  { video_code: 'OTHER123', id: 3, title: 'راهنمای خرید گوشی موبایل', category_id: 'phones', user_id: 7, duration: 30, status_id: 1 }
]);
assert.equal(weak, null);

const oneSlot = buildAutoCards({ cards: [{ type: 'v', startTime: [0,0,5], data: { video_code: 'EXIST123' }, position: 0 },
  { type: 'v', startTime: [0,0,8], data: { video_code: 'EXIST456' }, position: 0 },
  { type: 'v', startTime: [0,0,10], data: { video_code: 'EXIST789' }, position: 0 },
  { type: 'f', startTime: [0,0,15], data: '', position: 1 }] }, target, related);
assert.deepEqual(oneSlot, []);

const tooShort = buildAutoCards({ cards: [] }, { ...target, duration: 10 }, related);
assert.deepEqual(tooShort, []);
console.log('filo_card_auto_apply_tests_passed');
