'use strict';

const assert = require('node:assert/strict');
const { looksRelevant, persianTitle, persianFiloTitle, buildFiloSourceTitle, structuredProgramEpisodeTitle, hasStructuredProgramEpisodeFormat, validateFiloTitleForSubmit, trimKnownEditorialAppendix, appendFiloCallToAction, hasStackedGenericPraise, FILO_STANDARD_CTA } = require('./editorial_content.cjs');

assert.equal(looksRelevant('Cat Jumpscare', 'A cat suddenly jumps in front of the camera'), true);
assert.equal(looksRelevant('Unexpected football trick shot', ''), true);
assert.equal(looksRelevant('Satisfying pottery process', ''), true);
assert.equal(persianTitle('Cat Jumpscare', ''), 'پرش یا واکنش ناگهانی گربه',
  'the shared Telegram/Bale/Rubika title policy must remain unchanged');
assert.equal(persianFiloTitle('Commons challenge', ''), '', 'generic source labels must not become publication captions');
assert.equal(persianFiloTitle('Redcurrant jam recipe 19', ''), 'مربای انگورفرنگی قرمز');
const stackedHindiMusicTitle = 'آهنگ قشنگ هندی عالی صددرصد';
const cleanedHindiMusicTitle = 'ترانه زیبا به سبک هندی';
assert.equal(hasStackedGenericPraise(stackedHindiMusicTitle), true);
assert.equal(hasStackedGenericPraise('موزیک زیبای هندی'), false,
  'one descriptive adjective is allowed; stacked praise is not');
assert.equal(persianFiloTitle(stackedHindiMusicTitle, ''), cleanedHindiMusicTitle);
assert.equal(validateFiloTitleForSubmit(cleanedHindiMusicTitle).ok, true);
assert.equal(validateFiloTitleForSubmit(stackedHindiMusicTitle).ok, false);
assert.equal(buildFiloSourceTitle(stackedHindiMusicTitle, 'hindi-track-01', '', cleanedHindiMusicTitle), cleanedHindiMusicTitle);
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

const repetitiveCookingCartoonTitle = 'کارتون کوتاه آشپزی کارتون کوتاه با هوش مصنوعی روزمرگی';
const cookingCartoonRewrite = 'روزمرگی آشپزی در قالب یک کارتون کوتاه';
assert.equal(persianFiloTitle(repetitiveCookingCartoonTitle, ''), cookingCartoonRewrite,
  'duplicated animation/category metadata should become a natural Persian headline');
assert.equal(buildFiloSourceTitle(repetitiveCookingCartoonTitle, 'cooking-cartoon-01', '', ''),
  cookingCartoonRewrite,
  'the shared source-title builder should prefer the supported rewrite over keyword stacking');

const oversizedSakuraSource = 'ANIME SAKURA زن جذاب ژاپن انیمه دختر عاشق جدید ساز بازی زیبا موزیک موسیقی عشق بامزه هنر زندگی';
const approvedSakuraFallback = 'ساکورا؛ اجرای ساز در دنیای انیمه';
assert.equal(buildFiloSourceTitle(oversizedSakuraSource, 'sakura-fallback-01',
  'ANIME SAKURA ژاپن انیمه دختر عاشق ساز موسیقی', approvedSakuraFallback),
  approvedSakuraFallback,
  'an approved caller-provided fallback must not be overridden when the raw source is too long to validate');

const kyotoAnimeTitle = 'انیمه هولمز کیوتو/Holmes Of Kyoto فصل ۱ قسمت ۱ دوبله فارسی';
const kyotoAnimeRewrite = 'انیمه هولمز کیوتو؛ قسمت اول با دوبله فارسی';
assert.equal(persianFiloTitle(kyotoAnimeTitle, ''), kyotoAnimeRewrite,
  'duplicated Persian/English anime names and redundant season metadata should become a clean Persian headline');
assert.equal(buildFiloSourceTitle(kyotoAnimeTitle, 'holmes-kyoto-episode-1', '', ''),
  kyotoAnimeRewrite,
  'the shared source-title builder should preserve the Persian dub and episode facts without keyword duplication');

const gtaBankEpisodeSource = 'نیما نوب سگ/قسمت جدید/از خفن ترین بانک سرقت کردیم(جی تی ای وی)/پایان فصل ۳';
const gtaBankEpisodeTitle = '«نیما نوب سگ»؛ سرقت از بانک در جی‌تی‌ای ۵';
assert.equal(hasStructuredProgramEpisodeFormat(gtaBankEpisodeSource), true);
assert.equal(structuredProgramEpisodeTitle(gtaBankEpisodeSource), gtaBankEpisodeTitle);
assert.equal(persianFiloTitle(gtaBankEpisodeSource, ''), gtaBankEpisodeTitle);
assert.equal(buildFiloSourceTitle(gtaBankEpisodeSource, 'NimaNoobDogGTA', '', ''), gtaBankEpisodeTitle);
assert.equal(validateFiloTitleForSubmit(gtaBankEpisodeTitle).ok, true);
assert.equal(
  buildFiloSourceTitle('نیما نوب سگ/قسمت جدید/چالش/بازی/سرگرمی/مسابقه', 'generic-game-episode', '', ''),
  '',
  'program names and generic genre labels alone must not become a publishable episode title'
);
assert.equal(
  structuredProgramEpisodeTitle('دگم نباش/سفر با هواپیما'),
  '«دگم نباش»؛ بحث درباره سفر با هواپیما',
  'named program titles should retain the specific topic after the program name'
);

const babyBusRailSafetyTitle = 'کارتون بیبی باس - انیمیشن بی بی باس - قوانین ایمنی راه آهن';
const babyBusRailSafetyRewrite = 'قوانین ایمنی راه‌آهن در کارتون بیبی‌باس';
assert.equal(persianFiloTitle(babyBusRailSafetyTitle, ''), babyBusRailSafetyRewrite,
  'duplicated BabyBus format labels should yield to the real railway-safety topic');
assert.equal(buildFiloSourceTitle(babyBusRailSafetyTitle, 'babybus-rail-safety-01', '', ''),
  babyBusRailSafetyRewrite,
  'the shared builder should prefer the factual BabyBus rewrite');

const aiPehlavanTitle = 'کارتون پهلوانان در واقعیت کلیپ طنز وایرالی ساخته شده با هوش مصنوعی';
const aiPehlavanRewrite = 'پهلوانان در دنیای واقعی؛ کلیپی طنز با هوش مصنوعی';
assert.equal(persianFiloTitle(aiPehlavanTitle, ''), aiPehlavanRewrite,
  'AI-cartoon metadata stacks should become natural Persian headlines');
assert.equal(buildFiloSourceTitle(aiPehlavanTitle, 'ai-pehlavan-01', '', ''),
  aiPehlavanRewrite,
  'the shared builder should prefer the supported AI-cartoon rewrite');

const cakeFromAnimationTitle = 'درست کردن کیک از انیمیشن حس های درون';
const cakeFromAnimationRewrite = 'کیک با الهام از انیمیشن «حس‌های درون»';
assert.equal(persianFiloTitle(cakeFromAnimationTitle, ''), cakeFromAnimationRewrite,
  'the cake title should preserve the recipe subject and animation name in natural Persian');
assert.equal(buildFiloSourceTitle(cakeFromAnimationTitle, 'cake-animation-builder-01', '', ''),
  cakeFromAnimationRewrite,
  'a shorter source-supported title should win even when the editorial score ties the source score');
assert.equal(buildFiloSourceTitle(cakeFromAnimationTitle, 'cake-animation-01', '', ''),
  cakeFromAnimationRewrite,
  'the shared title builder should replace the raw, awkward source wording');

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
const fallbackWithEmoji = buildFiloSourceTitle(
  'ویدئوی جدید',
  'weak-source',
  'در این ویدئو یک شوت مهارتی در فوتبال ثبت شده است',
  'شوت مهارتی در فوتبال'
);
assert.equal(fallbackWithEmoji, 'شوت مهارتی در فوتبال',
  'a generic source title may use a fallback only when the source description supports its subject');
assert.equal(
  buildFiloSourceTitle('ویدئوی جدید', 'unsupported-fallback', '', 'شوت مهارتی در فوتبال'),
  '',
  'a fallback with invented subject facts must be rejected when neither the source title nor description supports it'
);

assert.equal(
  buildFiloSourceTitle(
    'آموزش کامل تنظیم موتور خودرو و بررسی سیستم سوخت رسانی در شرایط رانندگی شهری و جاده ای با نکات نگهداری پیشگیرانه برای طول عمر خودرو',
    'conflicting-long-source',
    'این ویدئو یک شوت مهارتی در فوتبال را نشان می‌دهد',
    'شوت مهارتی در فوتبال'
  ),
  '',
  'a conflicting description must not replace a specific source subject merely because the source title is too long'
);
assert.equal(buildFiloSourceTitle(
  'این ویدیو رو دوست داشتین',
  'engagement-bait-01',
  'یک گربه پس از شنیدن صدای زنگ واکنش ناگهانی نشان می‌دهد',
  'واکنش ناگهانی گربه به صدای زنگ'
), 'واکنش ناگهانی گربه به صدای زنگ',
'a generic engagement prompt may use a fallback only when the source description supports its subject');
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


const caughtOnCameraSource = 'گربه غذا را از میز برداشت؛ لحظه‌ای که جلوی دوربین ثبت شد';
const caughtOnCameraTitle = 'گربه غذا را از میز برداشت؛ لحظه‌ای که جلوی دوربین ثبت شد';
assert.equal(
  buildFiloSourceTitle(caughtOnCameraSource, 'caught-on-camera-01', '', ''),
  caughtOnCameraTitle,
  'the witness frame is allowed only when the source explicitly states that the moment was caught on camera'
);
assert.equal(validateFiloTitleForSubmit(caughtOnCameraTitle).ok, true);

const beforeAfterTitle = 'بازسازی صندلی آسیب‌دیده؛ تفاوت قبل و بعد';
assert.equal(
  buildFiloSourceTitle(
    'بازسازی صندلی آسیب‌دیده',
    'before-after-chair-01',
    'A damaged chair is shown before and after the restoration.',
    ''
  ),
  beforeAfterTitle,
  'the transformation frame may be added when the source description explicitly documents a before-and-after result'
);
assert.equal(validateFiloTitleForSubmit(beforeAfterTitle).ok, true);
assert.equal(
  buildFiloSourceTitle(
    'بازسازی صندلی آسیب‌دیده',
    'no-before-after-01',
    'A restored chair is shown.',
    ''
  ),
  'بازسازی صندلی آسیب‌دیده',
  'no curiosity frame may be invented when the source does not support it'
);

// Known generic appendices are removed locally, without adding work to the
// publication path. The content-bearing part must remain complete and specific.
const titleCleanupCases = [
  {
    source: 'چالش جالب آشپزی من در برابر مادربزرگ ۵۹۸- ترفندها و راهکارهای',
    expected: 'چالش جالب آشپزی من در برابر مادربزرگ'
  },
  {
    source: '«میا پلیر»؛ چیزهایی که تو سفر با خودم می‌برم خبرهای مهم',
    expected: '«میا پلیر»؛ چیزهایی که تو سفر با خودم می‌برم'
  }
];
for (const item of titleCleanupCases) {
  assert.equal(trimKnownEditorialAppendix(item.source), item.expected,
    'only a known generic trailing appendix should be removed');
  const checked = validateFiloTitleForSubmit(item.source);
  assert.equal(checked.ok, true, 'the cleaned title should remain eligible');
  assert.equal(checked.title, item.expected, 'the final validator should return the cleaned title');
  assert.equal(
    buildFiloSourceTitle(item.source, 'title-cleanup-regression', '', ''),
    item.expected,
    'the shared source-title builder should apply the same safe cleanup'
  );
}
const shortAppendixOnlyTitle = 'خبرهای مهم';
assert.equal(trimKnownEditorialAppendix(shortAppendixOnlyTitle), shortAppendixOnlyTitle,
  'do not strip an appendix when doing so would leave no useful headline');

console.log('EDITORIAL_CONTENT_TESTS_PASSED');
