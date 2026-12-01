'use strict';

const assert = require('node:assert/strict');
const { looksRelevant, persianTitle, persianFiloTitle } = require('./editorial_content.cjs');

assert.equal(looksRelevant('Cat Jumpscare', 'A cat suddenly jumps in front of the camera'), true);
assert.equal(looksRelevant('Unexpected football trick shot', ''), true);
assert.equal(looksRelevant('Satisfying pottery process', ''), true);
assert.equal(persianTitle('Cat Jumpscare', ''), 'پرش یا واکنش ناگهانی گربه',
  'the shared Telegram/Bale/Rubika title policy must remain unchanged');
assert.equal(persianFiloTitle('Commons challenge', ''), '', 'generic source labels must not become publication captions');
assert.match(persianFiloTitle('Redcurrant jam recipe 19', ''), /^Redcurrant jam recipe 19 .+$/u,
  'a usable reference title remains primary rather than being translated or paraphrased');
assert.equal(looksRelevant('دوربین مخفی ایرانی', 'یک موقعیت طنز'), true);
assert.equal(looksRelevant('Iranian political protest', 'A street demonstration'), true,
  'editorial title rules must not become a topic allowlist');
assert.match(persianFiloTitle('Iranian political protest', 'A street demonstration'), /^Iranian political protest .+$/u,
  'unknown topics retain the factual source title and receive a neutral relevant emoji');

assert.match(persianFiloTitle('Cat Jumpscare', ''), /^Cat Jumpscare .+$/u,
  'native source wording takes precedence when it is sufficiently descriptive');
assert.match(persianFiloTitle('Cat Playing with a Ball', ''), /^Cat Playing with a Ball .+$/u,
  'a usable reference title remains primary instead of being paraphrased');
assert.match(persianFiloTitle('Squirrel eating a nut', ''), /^Squirrel eating a nut .+$/u);
assert.match(persianFiloTitle('Unexpected football trick shot', ''), /^Unexpected football trick shot .+$/u);
assert.match(persianFiloTitle('Basketball trick shot', ''), /^Basketball trick shot .+$/u);
assert.match(persianFiloTitle('Trick shot', ''), /^شوت مهارتی ورزشی .+$/u,
  'an incomplete reference title may use the established factual fallback');
assert.match(persianFiloTitle('Bird Drinking Water from Bottle Cap', ''), /^Bird Drinking Water from Bottle Cap .+$/u);
assert.match(persianFiloTitle('Wood restoration before and after', 'A damaged chair is transformed'), /^Wood restoration before and after .+$/u);
assert.match(persianFiloTitle('Cooking food art', ''), /^Cooking food art .+$/u,
  'a descriptive source title remains usable even when its topic is broad');

for (const title of [
  persianFiloTitle('Cat Jumpscare', ''),
  persianFiloTitle('Unexpected football trick shot', ''),
  persianFiloTitle('Bird Drinking Water from Bottle Cap', '')
]) {
  assert.ok(title.length <= 80, 'Filo titles must remain within the platform title limit');
  assert.equal((title.match(/\p{Extended_Pictographic}/gu) || []).length, 1,
    'every Filo title should end with exactly one context-matched emoji');
}


assert.match(persianFiloTitle("Piano performance for Mother's Day ❤️", ''),
  /^Piano performance for Mother's Day (?:🎹|🎼|🎵)$/u,
  'a creator-written music headline is preserved and receives a relevant piano/music emoji');
assert.match(persianFiloTitle('SpongeBob SquarePants animation', ''), /^SpongeBob SquarePants animation .+$/u,
  'a named animation keeps its reference title');
assert.match(persianFiloTitle('ورزش نکنی سنگین تری 😂', ''), /^ورزش نکنی سنگین تری .+$/u,
  'a natural conversational source title remains intact while its emoji is normalized');

console.log('EDITORIAL_CONTENT_TESTS_PASSED');
