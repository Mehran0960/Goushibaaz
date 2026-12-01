'use strict';

const assert = require('node:assert/strict');
const { looksRelevant, persianTitle, persianFiloTitle, buildFiloSourceTitle, appendFiloCallToAction, FILO_STANDARD_CTA } = require('./editorial_content.cjs');

assert.equal(looksRelevant('Cat Jumpscare', 'A cat suddenly jumps in front of the camera'), true);
assert.equal(looksRelevant('Unexpected football trick shot', ''), true);
assert.equal(looksRelevant('Satisfying pottery process', ''), true);
assert.equal(persianTitle('Cat Jumpscare', ''), 'پرش یا واکنش ناگهانی گربه',
  'the shared Telegram/Bale/Rubika title policy must remain unchanged');
assert.equal(persianFiloTitle('Commons challenge', ''), '', 'generic source labels must not become publication captions');
assert.equal(persianFiloTitle('Redcurrant jam recipe 19', ''), 'مربای انگورفرنگی قرمز');
assert.equal(looksRelevant('دوربین مخفی ایرانی', 'یک موقعیت طنز'), true);
assert.equal(looksRelevant('Iranian political protest', 'A street demonstration'), true,
  'editorial title rules must not become a topic allowlist');
assert.equal(persianFiloTitle('Iranian political protest', 'A street demonstration'), 'Iranian political protest',
  'unknown topics may use a concise factual source title');

assert.equal(persianFiloTitle('Cat Jumpscare', ''), 'واکنش ناگهانی گربه');
assert.equal(persianFiloTitle('Cat Playing with a Ball', ''), 'بازی گربه با توپ');
assert.equal(persianFiloTitle('Squirrel eating a nut', ''), 'سنجاب آجیل می‌خورد');
assert.equal(persianFiloTitle('Unexpected football trick shot', ''), 'شوت مهارتی در فوتبال');
assert.equal(persianFiloTitle('Basketball trick shot', ''), 'شوت مهارتی بسکتبال');
assert.equal(persianFiloTitle('Trick shot', ''), 'شوت مهارتی ورزشی');
assert.equal(persianFiloTitle('Bird Drinking Water from Bottle Cap', ''), 'پرنده از در بطری آب می‌خورد');
assert.equal(persianFiloTitle('Wood restoration before and after', 'A damaged chair is transformed'), 'بازسازی صندلی آسیب‌دیده');
assert.equal(persianFiloTitle('Cooking food art', ''), '', 'generic cooking metadata must not generate a generic caption');

for (const title of [
  persianFiloTitle('Cat Jumpscare', ''),
  persianFiloTitle('Unexpected football trick shot', ''),
  persianFiloTitle('Bird Drinking Water from Bottle Cap', '')
]) {
  assert.ok(title.length <= 52, 'titles should stay compact');
  assert.equal(/\p{Extended_Pictographic}/u.test(title), false, 'Filo titles should not contain emoji');
}


assert.equal(persianFiloTitle("Piano performance for Mother's Day ❤️", ''), 'پیانو نوازی برای روز مادر ❤️',
  'piano and occasion metadata should produce a specific, concise Persian title and keep source emoji');
assert.equal(persianFiloTitle('SpongeBob SquarePants animation', ''), 'انیمیشن باب اسفنجی',
  'a named animation should be titled by its subject, not a generic entertainment hook');
assert.equal(persianFiloTitle('ورزش نکنی سنگین تری 😂', ''), 'ورزش نکنی سنگین تری 😂',
  'a natural conversational sports title should be retained, including its source emoji');


const pianoSource = buildFiloSourceTitle(
  'پیانو نوازی برای روز مادر',
  'piano-source-123',
  'اجرای موسیقی با پیانو',
  'نوازندگی پیانو'
);
assert.ok(pianoSource.startsWith('پیانو نوازی برای روز مادر '),
  'the cleaned source title must remain primary');
assert.match(pianoSource, /\p{Extended_Pictographic}\s*$/u,
  'a relevant emoji must be appended to the source title');
assert.equal(pianoSource, buildFiloSourceTitle(
  'پیانو نوازی برای روز مادر',
  'piano-source-123',
  'اجرای موسیقی با پیانو',
  'نوازندگی پیانو'
), 'the emoji must remain deterministic for the same source');
assert.equal(
  buildFiloSourceTitle('ورزش نکنی سنگین تری 😂', 'native-emoji-1', 'ورزش', ''),
  'ورزش نکنی سنگین تری 😂',
  'a terminal emoji already supplied by the source must be preserved without adding another'
);
const fallbackWithEmoji = buildFiloSourceTitle('ویدئوی جدید', 'weak-source', '', 'شوت مهارتی در فوتبال');
assert.ok(fallbackWithEmoji.startsWith('شوت مهارتی در فوتبال '),
  'generic source titles must use the existing factual fallback');
const caption = appendFiloCallToAction([
  'شرح اصلی ویدئو درباره اجرای پیانو و فضای مراسم است.',
  'برای دیدن ویدئوهای بیشتر گوشی‌باز را در فیلو دنبال کنید.',
  'پدیدآورنده: سازنده اصلی',
  'مجوز: CC BY 4.0',
  'https://creativecommons.org/licenses/by/4.0/'
].join('\n'));
assert.ok(caption.includes('شرح اصلی ویدئو درباره اجرای پیانو'));
assert.ok(caption.includes('پدیدآورنده: سازنده اصلی'));
assert.ok(caption.includes('مجوز: CC BY 4.0'));
assert.ok(caption.includes('https://creativecommons.org/licenses/by/4.0/'));
assert.equal(caption.split(FILO_STANDARD_CTA).length - 1, 1,
  'exactly one standard like/follow CTA must remain');
assert.equal(appendFiloCallToAction(caption), caption,
  'reprocessing a caption must not duplicate the CTA');

console.log('EDITORIAL_CONTENT_TESTS_PASSED');
