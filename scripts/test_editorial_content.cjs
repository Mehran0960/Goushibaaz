'use strict';

const assert = require('node:assert/strict');
const { looksRelevant, persianTitle, persianFiloTitle, cleanFiloSourceDescription, appendFiloCallToAction, FILO_CTA } = require('./editorial_content.cjs');

assert.equal(looksRelevant('Cat Jumpscare', 'A cat suddenly jumps in front of the camera'), true);
assert.equal(looksRelevant('Unexpected football trick shot', ''), true);
assert.equal(looksRelevant('Satisfying pottery process', ''), true);
assert.equal(persianTitle('Cat Jumpscare', ''), 'پرش یا واکنش ناگهانی گربه',
  'the shared Telegram/Bale/Rubika title policy must remain unchanged');
assert.equal(persianFiloTitle('Commons challenge', ''), '', 'generic source labels must not become publication captions');
assert.match(persianFiloTitle('Redcurrant jam recipe 19', ''), /^مربای انگورفرنگی قرمز\s+[🍳🍲😋]$/u);
assert.equal(looksRelevant('دوربین مخفی ایرانی', 'یک موقعیت طنز'), true);
assert.equal(looksRelevant('Iranian political protest', 'A street demonstration'), true,
  'editorial title rules must not become a topic allowlist');
assert.match(persianFiloTitle('Iranian political protest', 'A street demonstration'), /^Iranian political protest\s+[🎬✨]$/u,
  'unknown topics may use a concise factual source title with a stable relevant fallback emoji');

assert.match(persianFiloTitle('Cat Jumpscare', ''), /^واکنش ناگهانی گربه\s+[🐱🐾😺]$/u);
assert.match(persianFiloTitle('Cat Playing with a Ball', ''), /^بازی گربه با توپ\s+🐱$/u);
assert.match(persianFiloTitle('Squirrel eating a nut', ''), /^سنجاب آجیل می‌خورد\s+[🐾🦜🐿️]$/u);
assert.match(persianFiloTitle('Unexpected football trick shot', ''), /^شوت مهارتی در فوتبال\s+[⚽🏆🥅]$/u);
assert.match(persianFiloTitle('Basketball trick shot', ''), /^شوت مهارتی بسکتبال\s+[🏀🏆⛹️]$/u);
assert.match(persianFiloTitle('Trick shot', ''), /^شوت مهارتی ورزشی\s+[🏅💪🏆]$/u);
assert.match(persianFiloTitle('Bird Drinking Water from Bottle Cap', ''), /^پرنده از در بطری آب می‌خورد\s+[🐦🦜🕊️]$/u);
assert.match(persianFiloTitle('Wood restoration before and after', 'A damaged chair is transformed'), /^بازسازی صندلی آسیب‌دیده\s+[🪵🛠️✨]$/u);
assert.equal(persianFiloTitle('Cooking food art', ''), '', 'generic cooking metadata must not generate a generic caption');

for (const title of [
  persianFiloTitle('Cat Jumpscare', ''),
  persianFiloTitle('Unexpected football trick shot', ''),
  persianFiloTitle('Bird Drinking Water from Bottle Cap', '')
]) {
  assert.ok(title.length <= 80, 'Filo titles should remain within the platform field limit');
  assert.match(title, /\p{Extended_Pictographic}\s*$/u, 'each Filo title should end in one expressive emoji');
}


assert.equal(persianFiloTitle("Piano performance for Mother's Day ❤️", ''), 'پیانو نوازی برای روز مادر ❤️',
  'piano and occasion metadata should produce a specific, concise Persian title and keep source emoji');
assert.match(persianFiloTitle('SpongeBob SquarePants animation', ''), /^انیمیشن باب اسفنجی\s+[🧽😂]$/u);
  'a named animation should be titled by its subject, not a generic entertainment hook');
assert.equal(persianFiloTitle('ورزش نکنی سنگین تری 😂', ''), 'ورزش نکنی سنگین تری 😂',
  'a natural conversational sports title should be retained, including its source emoji');


assert.match(
  persianFiloTitle('پیانو نوازی برای روز مادر', ''),
  /^پیانو نوازی برای روز مادر\s+[💐❤️🌷]$/u);
  'a natural Persian source title must be retained and receive a relevant emoji when it has none'
);
assert.equal(
  persianFiloTitle('ورزش نکنی سنگین تری 😂', ''),
  'ورزش نکنی سنگین تری 😂',
  'a source-provided terminal emoji must be preserved without adding a second emoji'
);
assert.equal(
  cleanFiloSourceDescription('A short piano performance. Please like and follow me! https://example.com'),
  'A short piano performance.',
  'source descriptions keep factual text but remove promotional requests and external links'
);
const ctaDescription = appendFiloCallToAction('توضیح اصلی ویدئو.\nبرای دیدن ویدئوهای بیشتر گوشی‌باز را دنبال کنید.');
assert.equal(ctaDescription.split(FILO_CTA).length - 1, 1,
  'every Filo description must contain exactly one standardized like/follow call to action');
assert.match(ctaDescription, /^توضیح اصلی ویدئو\./u);
assert.match(ctaDescription, /^توضیح اصلی ویدئو\./u);
assert.equal(appendFiloCallToAction('متن\n' + FILO_CTA).split(FILO_CTA).length - 1, 1,
  'an existing CTA must be normalized rather than duplicated');

console.log('EDITORIAL_CONTENT_TESTS_PASSED');
