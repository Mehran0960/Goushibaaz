'use strict';

const assert = require('node:assert/strict');
const {
  normalizeText, tokens, relevance, toStartTime, chooseCardTimes,
  freePosition, buildVideoCard, hasFollowCard, hasVideoCard
} = require('./filo_card_auto_apply.cjs');

assert.equal(normalizeText('كلیپ يک ویدئو'), 'کلیپ یک ویدئو');
assert.ok(tokens('آهنگ جدید پروانه از پالت').has('پروانه'));
assert.equal(relevance({title:'آهنگ سنتور گروه موسیقی'}, {title:'موسیقی دف و نوازندگی'}).acceptable, true);
assert.equal(relevance({title:'معمای عددی'}, {title:'اسپری خوشبوکننده خودرو'}).acceptable, false);
assert.deepEqual(toStartTime(3723), [1,2,3]);
assert.deepEqual(chooseCardTimes(12), {follow:5,video:9});
assert.equal(chooseCardTimes(8), null);
assert.equal(freePosition([{position:1}],1),0);
assert.equal(freePosition([{position:0},{position:1},{position:2},{position:3},{position:4}],0),-1);
const video = {id:1,video_code:'ABCDE',title:'آهنگ مرتبط',duration:30,image_path:'/image.jpg'};
const card = buildVideoCard(20,video,0);
assert.equal(card.type,'v');
assert.deepEqual(card.startTime,[0,0,20]);
assert.equal(hasFollowCard([{type:'f'}]),true);
assert.equal(hasVideoCard([card]),true);
console.log('FILO_CARD_AUTO_APPLY_TESTS_PASSED');
