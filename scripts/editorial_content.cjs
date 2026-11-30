// Evidence-grounded, short-form titles. Source popularity never replaces rights checks.
const GENERIC_TITLE_WORDS = new Set([
  'file','video','clip','footage','commons','archive','short','the','a','an','and','or',
  'of','to','in','on','from','with','for','by','at','is','are','was','were','this','that',
  'moment','story','about','making','process','caught','camera','درباره','برای','این','یک',
  'ویدیو','ویدئو','کلیپ','فیلم','لحظه','از','در','با','به','که','را','های','و'
]);
const TITLE_MAX_CHARS = 52;

function sourceText(fileTitle, description) {
  return [fileTitle, description].filter(Boolean).join(' ').toLocaleLowerCase('fa');
}

function looksRelevant(fileTitle, description = '') {
  return Boolean(sourceText(fileTitle, description).trim());
}

function normalizedSourceTitle(fileTitle) {
  return String(fileTitle || '')
    .replace(/^File:\s*/i, '')
    .replace(/\.(?:webm|mp4|mov|m4v|mkv)$/i, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[#@][\w-]+/g, '')
    .replace(/\b(?:video|footage|clip)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:—–-]+|[\s:—–-]+$/g, '')
    .trim();
}

function fitShortTitle(value, maxLength = TITLE_MAX_CHARS) {
  let title = String(value || '').replace(/\s+/g, ' ').trim()
    .replace(/\s+([،؛:,.!?؟])/gu, '$1')
    .replace(/[،؛:,.!?؟]+$/u, '');
  if (title.length > maxLength) {
    const prefix = title.slice(0, maxLength + 1);
    const boundary = prefix.lastIndexOf(' ');
    if (boundary < 16) return '';
    title = prefix.slice(0, boundary).trim();
  }
  const tokens = title.match(/[\p{L}\p{N}]+/gu) || [];
  const substantive = tokens.filter(token =>
    token.length > 1 && !GENERIC_TITLE_WORDS.has(token.toLocaleLowerCase('fa'))
  );
  if (title.length < 12 || substantive.length < 2) return '';
  return title;
}

function persianTitle(fileTitle, description = '') {
  const title = normalizedSourceTitle(fileTitle);
  const text = sourceText(title, description);

  // The hook leads with the concrete subject/action; surprise is used only when
  // the source metadata explicitly supports it.
  if (/\b(cat|cats|kitten|kittens|feline)\b|گربه/u.test(text)) {
    if (/jumpscare|jump scare|sudden|suddenly|startled|surprise|unexpected|ناگهان|غافلگیر|واکنش/u.test(text)) {
      return 'واکنش ناگهانی گربه';
    }
    if (/ball|toy|play|playing|بازی|توپ|اسباب.?بازی/u.test(text)) {
      return /ball|توپ/u.test(text) ? 'بازی گربه با توپ' : 'بازی گربه با اسباب‌بازی';
    }
    if (/drink|drinking|water|بطری|آب.?خوردن/u.test(text)) return 'آب خوردن گربه';
    return '';
  }

  if (/\b(dog|dogs|puppy|puppies)\b|سگ/u.test(text)) {
    if (/reaction|unexpected|surprise|startled|fail|واکنش|غافلگیر|غیرمنتظره|سوتی/u.test(text)) {
      return 'واکنش ناگهانی سگ';
    }
    if (/ball|fetch|play|playing|بازی|توپ/u.test(text)) return 'بازی سگ با توپ';
    if (/jump|پرش/u.test(text)) return 'پرش سگ';
    return '';
  }

  if (/\b(bird|birds|parrot|parrots|pigeon)\b|پرنده|طوطی/u.test(text)) {
    if (/bottle cap|drink|drinking|water|آب.?خوردن|در.?بطری/u.test(text)) return 'آب خوردن پرنده از در بطری';
    if (/talk|speak|sing|dance|trick|صحبت|آواز|رقص|ترفند/u.test(text)) return 'مهارت نمایشی یک پرنده';
    if (/flight|flying|پرواز/u.test(text)) return 'پرواز یک پرنده';
    return '';
  }

  if (/\b(mouse|mice|hamster|hamsters|gerbil|gerbils)\b|موش|همستر/u.test(text)) {
    if (/run|escape|jump|play|unexpected|فرار|پرش|بازی|غافلگیر/u.test(text)) return 'حرکت ناگهانی یک حیوان کوچک';
    return '';
  }

  if (/\b(squirrel|squirrels)\b|سنجاب/u.test(text)) {
    if (/eat|eating|nut|food|خور|غذا/u.test(text)) return 'سنجاب در حال خوردن آجیل';
    if (/jump|run|play|unexpected|پرش|دویدن|بازی|غافلگیر/u.test(text)) return 'حرکت ناگهانی سنجاب';
    return '';
  }

  if (/\b(football|soccer|basketball|trick shot|parkour|freestyle|sports? skill|goal|dunk|skateboard)\b|فوتبال|بسکتبال|ورزش|دریبل|حرکت نمایشی|اسکیت/u.test(text)) {
    if (/dunk|بسکتبال/u.test(text)) return /dunk/u.test(text) ? 'دانک تماشایی بسکتبال' : 'حرکت مهارتی بسکتبال';
    if (/trick shot|shot|free kick|long.?range|شوت|گل/u.test(text)) return 'شوت مهارتی در فوتبال';
    if (/dribble|دریبل/u.test(text)) return 'دریبل مهارتی در فوتبال';
    if (/trick shot|freestyle|impossible|skill|parkour|مهارت|حرکت نمایشی/u.test(text)) {
      return /football|soccer|فوتبال/u.test(text) ? 'حرکت مهارتی در فوتبال' : 'اجرای یک مهارت ورزشی';
    }
    return '';
  }

  if (/\b(optical illusion|brain teaser|puzzle)\b|خطای دید|معما/u.test(text)) {
    if (/optical illusion|illusion|خطای دید/u.test(text)) return 'خطای دید در یک تصویر';
    return 'معمای تصویری';
  }

  if (/\b(science experiment|experiment|invention|technology demo)\b|آزمایش علمی|اختراع|فناوری/u.test(text)) {
    if (/unexpected|surprise|reveal|result|غیرمنتظره|غافلگیر|نتیجه/u.test(text)) return 'نتیجه غیرمنتظره یک آزمایش';
    if (/invention|اختراع/u.test(text)) return 'یک اختراع کاربردی';
    return 'آزمایش علمی کوتاه';
  }

  if (/\b(restoration|woodworking|pottery|craft|miniature|before and after|transformation)\b|کاردستی|نجاری|سفال|مرمت|بازسازی|قبل و بعد/u.test(text)) {
    if (/chair|صندلی/u.test(text) && /restoration|before and after|transformation|بازسازی|مرمت/u.test(text)) return 'بازسازی یک صندلی آسیب‌دیده';
    if (/wood|چوب/u.test(text) && /restoration|before and after|transformation|بازسازی|مرمت/u.test(text)) return 'بازسازی چوب فرسوده';
    if (/before and after|transformation|restoration|reveal|قبل و بعد|تغییر|بازسازی|مرمت/u.test(text)) {
      return 'تغییر چشمگیر در بازسازی';
    }
    if (/pottery|سفال/u.test(text)) return 'ساخت سفال';
    return '';
  }

  if (/\b(redcurrant|currant)\b/u.test(text) && /\b(jam|recipe)\b/u.test(text)) return 'مربای انگورفرنگی قرمز';
  if (/\b(jam recipe)\b|مربا/u.test(text) && /\b(recipe|jam)\b|آشپزی/u.test(text)) return 'تهیه مربای خانگی';

  if (/\b(cooking|recipe|food art|food hack|kitchen|baking|street food)\b|آشپزی|غذا|خوراکی|شیرینی|آشپزخانه/u.test(text)) {
    if (/unusual|unexpected|giant|creative|surprise|reveal|غیرمعمول|غافلگیر|ترکیب عجیب/u.test(text)) {
      return 'ترکیب غیرمعمول در آشپزی';
    }
    return '';
  }

  if (/\b(hidden camera|prank)\b|دوربین مخفی|پرنک/u.test(text)) return 'غافلگیری در دوربین مخفی';
  if (/\b(fail|funny fail)\b|سوتی/u.test(text)) return 'سوتی جلوی دوربین';
  if (/\b(reaction|unexpected reaction)\b|واکنش/u.test(text)) return 'واکنش غیرمنتظره';
  if (/\b(magic|juggling)\b|شعبده|جادو|آکروبات/u.test(text)) return 'اجرای شعبده‌بازی';
  if (/\b(dance|dancing)\b|رقص/u.test(text)) return 'اجرای رقص';

  // Unknown subjects keep a concise, factual source title. No generic praise,
  // invented suspense, or claims that cannot be checked in the source metadata.
  const source = fitShortTitle(title);
  if (!source) return '';
  const tokens = title.toLocaleLowerCase('fa').match(/[a-z0-9\u0600-\u06ff]+/g) || [];
  const specific = [...new Set(tokens.filter(token =>
    token.length >= 3 && !GENERIC_TITLE_WORDS.has(token)
  ))];
  return specific.length >= 2 ? source : '';
}

module.exports = { looksRelevant, persianTitle, fitShortTitle };
