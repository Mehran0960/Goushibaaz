'use strict';

const assert = require('node:assert/strict');
const {
  normalizeText, tokens, relevance, selectTargetWindow, toStartTime, chooseCardTimes,
  freePosition, buildVideoCard, hasFollowCard, hasVideoCard
} = require('./filo_card_auto_apply.cjs');

assert.equal(normalizeText('كلیپ يک ویدئو'), 'کلیپ یک ویدئو');
assert.ok(tokens('آهنگ جدید پروانه از پالت').has('پروانه'));
assert.equal(relevance({title:'آهنگ سنتور گروه موسیقی'}, {title:'موسیقی دف و نوازندگی'}).acceptable, true);
assert.equal(relevance({title:'معمای عددی'}, {title:'اسپری خوشبوکننده خودرو'}).acceptable, false);
assert.deepEqual(toStartTime(3723), [1,2,3]);
assert.equal(chooseCardTimes(12), null);
assert.deepEqual(chooseCardTimes(20), {follow:5,video:10});
assert.deepEqual(chooseCardTimes(30), {follow:7,video:19});
assert.equal(chooseCardTimes(8), null);
assert.equal(freePosition([{position:1}],1),0);
assert.equal(freePosition([{position:0},{position:1},{position:2},{position:3},{position:4}],0),-1);
const video = {id:1,video_code:'ABCDE',title:'آهنگ مرتبط',duration:30,image_path:'/image.jpg'};
const card = buildVideoCard(20,video,0);
assert.equal(card.type,'v');
assert.deepEqual(card.startTime,[0,0,20]);
assert.equal(hasFollowCard([{type:'f'}]),true);
assert.equal(hasVideoCard([card]),true);


const records = Array.from({length: 250}, (_, index) => ({ code: String(index), at: 250 - index }));
const windowA = selectTargetWindow(records, 1);
const windowB = selectTargetWindow(records, 2);
assert.equal(windowA.length, 120);
assert.equal(windowA[0].code, "0");
assert.equal(windowB[0].code, "0");
assert.notDeepStrictEqual(windowA.slice(24).map(x => x.code), windowB.slice(24).map(x => x.code));
const olderSeen = new Set([...windowA.slice(24), ...windowB.slice(24)].map(x => x.code));
assert.ok(olderSeen.has("24"));
assert.ok(olderSeen.has("119"));
assert.ok(olderSeen.has("120") || olderSeen.has("121"));

console.log('FILO_CARD_AUTO_APPLY_TESTS_PASSED');
