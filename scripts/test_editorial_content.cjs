'use strict';

const assert = require('node:assert/strict');
const { looksRelevant, persianTitle, persianFiloTitle, buildFiloSourceTitle, validateFiloTitleForSubmit, appendFiloCallToAction, FILO_STANDARD_CTA } = require('./editorial_content.cjs');
const { scoreCandidate } = require('./quality_rank.cjs');

assert.equal(looksRelevant('Cat Jumpscare', 'A cat suddenly jumps in front of the camera'), true);
assert.equal(looksRelevant('Unexpected football trick shot', ''), true);
assert.equal(looksRelevant('Satisfying pottery process', ''), true);

// The shared source-quality gate must reject viral-looking but low-fit content.
assert.equal(scoreCandidate({
  title:'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
  views:250000, views_velocity_per_hour:5000, views_velocity_kind:'observed'
}).eligible, false, 'crime/tragedy reporting must not enter the entertainment publication reserve');
assert.equal(scoreCandidate({
  title:'سریال پاکستانی بانو قسمت ۱۴ زیرنویس فارسی ۲۰۲۶',
  views:500000, views_velocity_per_hour:4000, views_velocity_kind:'observed'
}).eligible, false, 'numbered full-series episodes must be rejected even when highly viewed');
assert.equal(scoreCandidate({
  title:'کلیپ استوری تولد متولدین ۲۳ آبان',
  views:20000, views_velocity_per_hour:1000, views_velocity_kind:'observed'
}).eligible, false, 'generic greeting templates must not be rescued by popularity');
const currentAffairsQuality = scoreCandidate({
  title:'خبر فوری تحولات سیاسی مجلس امروز تهران',
  description:'گزارش خبری فارسی از نشست مجلس و بررسی طرح اقتصادی در تهران.',
  durationSeconds:18, sourceAspectRatio:0.5625, age_hours:1,
  views:200000, views_velocity_per_hour:3000, views_velocity_kind:'observed'
});
const entertainmentQuality = scoreCandidate({
  title:'واکنش غیرمنتظره گربه ایرانی به صدای زنگ در خانه',
  description:'گربه خانگی با شنیدن صدای زنگ در خانه واکنش بامزه‌ای نشان می‌دهد.',
  durationSeconds:18, sourceAspectRatio:0.5625, age_hours:1,
  views:200000, views_velocity_per_hour:3000, views_velocity_kind:'observed'
});
assert.equal(currentAffairsQuality.eligible, true,
  'specific current-affairs reporting may remain discoverable');
assert.ok(currentAffairsQuality.score < entertainmentQuality.score,
  'current-affairs content should lose priority to comparable Persian entertainment');
assert.equal(scoreCandidate({
  title:'واکنش غیرمنتظره گربه به صدای زنگ در خانه',
  description:'گربه با شنیدن صدای زنگ واکنش غیرمنتظره‌ای نشان می‌دهد.',
  durationSeconds:20, age_hours:1, views:100000,
  views_velocity_per_hour:1200, views_velocity_kind:'observed',
  source_aspect_ratio:0.5625
}).eligible, true, 'a specific, high-hook Persian entertainment clip should pass the source-quality gate');
assert.equal(persianTitle('Cat Jumpscare', ''), 'پرش یا واکنش ناگهانی گربه',
  'the shared Telegram/Bale/Rubika title policy must remain unchanged');
assert.equal(persianFiloTitle('Commons challenge', ''), '', 'generic source labels must not become publication captions');
assert.equal(persianFiloTitle('Redcurrant jam recipe 19', ''), 'مربای انگورفرنگی قرمز');
assert.equal(looksRelevant('دوربین مخفی ایرانی', 'یک موقعیت طنز'), true);
assert.equal(looksRelevant('Iranian political protest', 'A street demonstration'), true,
  'editorial title rules must not become a topic allowlist');
assert.equal(persianFiloTitle('Iranian political protest', 'A street demonstration'), 'Iranian political protest',
  'unknown topics may use a concise factual source title');

assert.equal(persianFiloTitle('Cat Jumpscare', ''), '', 'a short generated title without a safe 20-character source fallback must be withheld');
assert.equal(persianFiloTitle('Cat Playing with a Ball', ''), 'Cat Playing with a Ball', 'retain a factual source title when the Persian rewrite is too short');
assert.equal(persianFiloTitle('Squirrel eating a nut', ''), 'Squirrel eating a nut', 'retain a usable source title when the generated Persian version is too short');
assert.equal(persianFiloTitle('Unexpected football trick shot', ''), 'شوت مهارتی در فوتبال');
assert.equal(persianFiloTitle('Basketball trick shot', ''), 'Basketball trick shot');
assert.equal(persianFiloTitle('Trick shot', ''), '', 'short generic source and generated titles must not be submitted');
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


assert.equal(persianFiloTitle("Piano performance for Mother's Day ❤️", ''), 'پیانو نوازی برای روز مادر',
  'piano and occasion metadata should produce a specific, concise Persian title and keep source emoji');
assert.equal(persianFiloTitle('SpongeBob SquarePants animation', ''), 'SpongeBob SquarePants animation',
  'when the Persian subject label is below the minimum, retain the longer factual source title');
assert.equal(persianFiloTitle('ورزش نکنی سنگین تری 😂', ''), '',
  'a source title below the minimum must not be submitted just because it is conversational');

const validatedTitle = validateFiloTitleForSubmit('پیانو نوازی برای روز مادر 🎹');
assert.equal(validatedTitle.ok, true, 'the shared final guard should accept a factual, sufficiently long title');
assert.equal(validatedTitle.title, 'پیانو نوازی برای روز مادر', 'emoji must be removed before the final Filo title is submitted');
assert.ok(validatedTitle.length >= 20 && validatedTitle.length <= 80);
assert.equal(validateFiloTitleForSubmit('این ویدیو رو دوست داشتین').ok, false,
  'engagement bait must fail the final shared publisher guard');
assert.equal(validateFiloTitleForSubmit('محتوای هوش مصنوعی داستان حیوانات طنز').ok, false,
  'broad AI/story/category wording without a concrete subject must fail the final shared publisher guard');
assert.equal(validateFiloTitleForSubmit('گزارش جامع بررسی وضعیت بارش و تغییرات دمایی تهران در مناطق مختلف شهر برای امروز و فردا و شرایط جوی').reason,
  'title_length_out_of_policy',
  'the shared last-mile guard must reject a title over the Filo 80-character field limit');


const pianoSource = buildFiloSourceTitle(
  'پیانو نوازی برای روز مادر',
  'piano-source-123',
  'اجرای موسیقی با پیانو',
  'نوازندگی پیانو'
);
assert.equal(pianoSource, 'پیانو نوازی برای روز مادر',
  'the clean source title remains primary when already concise, and Filo title emoji are omitted');
assert.equal(pianoSource, buildFiloSourceTitle(
  'پیانو نوازی برای روز مادر',
  'piano-source-123',
  'اجرای موسیقی با پیانو',
  'نوازندگی پیانو'
), 'the emoji must remain deterministic for the same source');
assert.equal(
  buildFiloSourceTitle('ورزش نکنی سنگین تری 😂', 'native-emoji-1', 'ورزش', ''),
  '',
  'a source title below the 20-character platform-safe floor must not be submitted without factual expansion'
);
const fallbackWithEmoji = buildFiloSourceTitle('ویدئوی جدید', 'weak-source', '', 'شوت مهارتی در فوتبال');
assert.equal(fallbackWithEmoji, 'شوت مهارتی در فوتبال',
  'generic source titles must use a factual fallback without emoji');
assert.equal(buildFiloSourceTitle(
  'این ویدیو رو دوست داشتین', 'engagement-bait-01', '', 'واکنش ناگهانی گربه به صدای زنگ'
), 'واکنش ناگهانی گربه به صدای زنگ',
'a generic engagement prompt must be discarded in favor of a source-grounded subject title');
assert.equal(buildFiloSourceTitle(
  'آهنگ های جدید و زیبا و قشنگ و دوست داشتنی', 'generic-song-01', '', ''
), '', 'generic song/category/praise wording must fail closed without an identifiable song or artist');
assert.equal(buildFiloSourceTitle(
  'آهنگ یه روزی تنگ غروب آسمون از کیوان', 'specific-song-01', '', ''
), 'آهنگ یه روزی تنگ غروب آسمون از کیوان',
'a named song and artist remain publishable after generic music words are excluded');

assert.equal(
  buildFiloSourceTitle(
    'ناستیا استیسی ناستیا، ناستیا و بابایی، برنامه کودک ناستیا، چالش',
    'nastya-title-1',
    'چالش ناستیا و استیسی همراه با بابایی',
    'ناستیا و استیسی چالش با بابایی'
  ),
  'ناستیا و استیسی چالش با بابایی',
  'a repetitive keyword-stuffed source title must yield to a shorter, source-supported hook'
);
assert.equal(
  buildFiloSourceTitle(
    'دارک ماشین: انیمیشن قسمت هشتم',
    'dark-machine-8',
    'انیمیشن دارک ماشین، قسمت هشتم',
    'دارک ماشین قسمت هشتم'
  ),
  'دارک ماشین قسمت هشتم',
  'a title should retain the named series and episode while dropping redundant metadata labels'
);

const informativeCrimeHeadline = 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم';
const conflictingCrimeDescription = 'پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده';
assert.equal(buildFiloSourceTitle(
  informativeCrimeHeadline,
  'crime-source-title-conflict',
  conflictingCrimeDescription,
  conflictingCrimeDescription
), informativeCrimeHeadline,
'a contradictory description must not replace an informative source headline with a different crime story');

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


const repeatedSpongeBobSource = 'انیمیشن باب اسفنجی شلوار مکعبی, باب اسفنجی دوبله فارسی؛ باب اسفنجی طولانی , باب اسفنجی';
assert.equal(
  buildFiloSourceTitle(
    repeatedSpongeBobSource,
    'spongebob-repeat-01',
    'کارتون باب اسفنجی دوبله فارسی',
    'انیمیشن باب اسفنجی شلوار مکعبی'
  ),
  'انیمیشن باب اسفنجی شلوار مکعبی',
  'an overlong duplicated source title must prefer a short, source-supported complete clause'
);
assert.equal(
  buildFiloSourceTitle(
    'این عنوان طولانی است که بدون هیچ نقطه یا ویرگول طبیعی ادامه پیدا می‌کند و بعد از حد مجاز هم به شکل ناقص تمام می‌شود و کلمه دیگری هم دارد',
    'unbroken-long-title',
    '',
    ''
  ),
  '',
  'an overlong source title without a safe clause boundary must not be cut mid-phrase'
);

console.log('EDITORIAL_CONTENT_TESTS_PASSED');
