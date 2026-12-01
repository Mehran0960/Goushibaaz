'use strict';

const assert = require('node:assert/strict');
const {
  FILO_CALL_TO_ACTION,
  cleanFiloSourceTitle,
  cleanFiloSourceDescription,
  relevantFiloEmoji,
  buildFiloTitle,
  appendFiloCallToAction
} = require('./filo_metadata_policy.cjs');

assert.equal(cleanFiloSourceTitle('File: Cat Jumpscare.mp4 😂 #funny'), 'Cat Jumpscare');
assert.equal(cleanFiloSourceTitle('ورزش نکنی سنگین تری 😂'), 'ورزش نکنی سنگین تری');
assert.equal(cleanFiloSourceTitle('ویدئوی کوتاه'), 'ویدئوی کوتاه');
assert.equal(cleanFiloSourceTitle('A dog rescue — please like and subscribe'), 'A dog rescue',
  'English promotional suffixes must not become part of a source headline');
assert.match(buildFiloTitle('A dog rescue — please like and subscribe', '', 'A dog rescue', 'dog-01'),
  /^A dog rescue (?:🐶|🐾|🦴)$/u);
assert.equal(buildFiloTitle('Commons challenge', '', '', 'commons'), '',
  'generic archive labels must not become published titles');
assert.match(buildFiloTitle('Piano performance for Mothers Day ❤️', '', 'نوازندگی پیانو', 'P01'),
  /^Piano performance for Mothers Day (?:🎹|🎼|🎵)$/u,
  'a usable reference title remains primary and receives a relevant piano/music emoji');
assert.match(buildFiloTitle('ورزش نکنی سنگین تری 😂', 'football sports', '', 'video-1'),
  /^ورزش نکنی سنگین تری (?:⚽|🥅|🏆)$/u,
  'source wording is kept while the source emoji is replaced by a relevant one');
assert.match(buildFiloTitle('SpongeBob SquarePants animation', '', '', 'spongebob'),
  /^SpongeBob SquarePants animation (?:🍍|🧽|🎬)$/u);
assert.match(buildFiloTitle('و نظر خود را بنویسید', '', 'یک صحنه از مسابقه فوتبال', 'football'),
  /^یک صحنه از مسابقه فوتبال (?:⚽|🥅|🏆)$/u,
  'a promotional source title falls back to a safe subject-bearing caption');
assert.match(buildFiloTitle('Cat Jumpscare', '', '', 'source-1'), /^Cat Jumpscare (?:🐱|🐾|😹)$/u);

const description = cleanFiloSourceDescription([
  'این ویدئو درباره فوتبال است.',
  'لطفاً لایک کنید و کانال را دنبال کنید.',
  'این ویدئو درباره فوتبال است.',
  'یک حرکت دیدنی در مسابقه.'
].join('\n'));
assert.equal(description, 'این ویدئو درباره فوتبال است.\nیک حرکت دیدنی در مسابقه.');
assert.equal(cleanFiloSourceDescription('This cat runs through the garden.\nPlease like and follow our channel.'),
  'This cat runs through the garden.',
  'English creator promotion must be removed while factual source text is retained');
assert.equal(cleanFiloSourceDescription('I like this cat because it is playful.'),
  'I like this cat because it is playful.',
  'factual uses of the word like must not be deleted as a call to action');
const publishedDescription = appendFiloCallToAction(
  description + '\n\nمنبع: https://example.com/video\nمجوز: CC BY 4.0',
  'فوتبال'
);
assert.equal(publishedDescription.split(FILO_CALL_TO_ACTION).length - 1, 1);
assert.ok(publishedDescription.includes('منبع: https://example.com/video'));
assert.ok(publishedDescription.includes('مجوز: CC BY 4.0'));
assert.ok(publishedDescription.endsWith(FILO_CALL_TO_ACTION));
assert.equal(appendFiloCallToAction('توضیح ویدئو\nبرای ویدئوهای بیشتر گوشی‌باز را دنبال کنید.', 'عنوان مرجع')
  .split(FILO_CALL_TO_ACTION).length - 1, 1);
assert.equal(relevantFiloEmoji('Piano performance', '', 'same-seed'),
  relevantFiloEmoji('Piano performance', '', 'same-seed'),
  'emoji selection must remain deterministic for idempotent retries');

console.log('FILO_METADATA_POLICY_TESTS_PASSED');
