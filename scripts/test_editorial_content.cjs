'use strict';

const assert = require('node:assert/strict');
const {
  looksRelevant,
  persianTitle,
  persianFiloTitle,
  cleanFiloSourceDescription,
  appendFiloCallToAction,
  FILO_CTA
} = require('./editorial_content.cjs');

assert.equal(looksRelevant('Cat Jumpscare', 'A cat suddenly jumps in front of the camera'), true);
assert.equal(looksRelevant('Unexpected football trick shot', ''), true);
assert.equal(looksRelevant('Satisfying pottery process', ''), true);
assert.equal(persianTitle('Cat Jumpscare', ''), 'پرش یا واکنش ناگهانی گربه',
  'the shared Telegram/Bale/Rubika title policy must remain unchanged');
assert.equal(persianFiloTitle('Commons challenge', ''),
  '', 'generic source labels must not become publication captions');
assert.match(persianFiloTitle('Redcurrant jam recipe 19', ''), /^Redcurrant jam recipe 19\s+[🍳🍲😋]$/u);
assert.equal(looksRelevant('دوربین مخفی ایرانی', 'یک موقعیت طنز'), true);
assert.equal(looksRelevant('Iranian political protest', 'A street demonstration'), true,
  'editorial title rules must not become a topic allowlist');
assert.match(persianFiloTitle('Iranian political protest', 'A street demonstration'), /^Iranian political protest\s+[🎬✨]$/u,
  'unknown topics keep their own factual source title with a relevant fallback emoji');

assert.match(persianFiloTitle('Cat Jumpscare', ''), /^Cat Jumpscare\s+[🐱🐾😺]$/u);
assert.match(persianFiloTitle('Cat Playing with a Ball', ''), /^Cat Playing with a Ball\s+[🐱🐾😺]$/u);
assert.match(persianFiloTitle('Squirrel eating a nut', ''), /^Squirrel eating a nut\s+[🐾🦜🐿️]$/u);
assert.match(persianFiloTitle('Unexpected football trick shot', ''), /^شوت مهارتی در فوتبال\s+[⚽🏆🥅]$/u);
assert.match(persianFiloTitle('Basketball trick shot', ''), /^شوت مهارتی بسکتبال\s+(?:🏀|🏆|⛹️)$/u);
assert.match(persianFiloTitle('Trick shot', ''), /^شوت مهارتی ورزشی\s+[🏅💪🏆]$/u);
assert.match(persianFiloTitle('Bird Drinking Water from Bottle Cap', ''), /^Bird Drinking Water from Bottle Cap\s+[🐦🦜🕊️]$/u);
assert.match(persianFiloTitle('Wood restoration before and after', 'A damaged chair is transformed'), /^Wood restoration before and after\s+[🪵🛠️✨]$/u);
assert.equal(persianFiloTitle('Cooking food art', ''), '',
  'generic cooking metadata must not generate a generic caption');

for (const title of [
  persianFiloTitle('Cat Jumpscare', ''),
  persianFiloTitle('Unexpected football trick shot', ''),
  persianFiloTitle('Bird Drinking Water from Bottle Cap', '')
]) {
  assert.ok(title.length <= 80, 'Filo titles should remain within the platform field limit');
  assert.match(title, /\p{Extended_Pictographic}\s*$/u,
    'each Filo title should end in one expressive emoji');
}

assert.equal(persianFiloTitle("Piano performance for Mother's Day ❤️", ''), "Piano performance for Mother's Day ❤️",
  'a source-provided title and terminal emoji should be preserved exactly');
assert.match(persianFiloTitle('SpongeBob SquarePants animation', ''), /^SpongeBob SquarePants animation\s+[🧽😂]$/u);
assert.equal(persianFiloTitle('ورزش نکنی سنگین تری 😂', ''), 'ورزش نکنی سنگین تری 😂',
  'a natural Persian source title and its emoji should remain unchanged');
assert.match(persianFiloTitle('پیانو نوازی برای روز مادر', ''), /^پیانو نوازی برای روز مادر\s+(?:💐|❤️|🌷)$/u,
  'a natural Persian source title must be retained and receive a relevant emoji when it has none');

assert.equal(
  cleanFiloSourceDescription('A short piano performance. Please like and follow me! https://example.com'),
  'A short piano performance.',
  'source descriptions keep factual text but remove promotional requests and external links'
);
const ctaDescription = appendFiloCallToAction('توضیح اصلی ویدئو.\nبرای دیدن ویدئوهای بیشتر گوشی‌باز را دنبال کنید.');
assert.equal(ctaDescription.split(FILO_CTA).length - 1, 1,
  'every Filo description must contain exactly one standardized like/follow call to action');
assert.match(ctaDescription, /^توضیح اصلی ویدئو\./u);
assert.match(ctaDescription, /لایکش کن/u);
assert.equal(appendFiloCallToAction('متن\n' + FILO_CTA).split(FILO_CTA).length - 1, 1,
  'an existing CTA must be normalized rather than duplicated');

console.log('EDITORIAL_CONTENT_TESTS_PASSED');
