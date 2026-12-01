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
  const text = sourceText(fileTitle, description);
  // Titles must describe an observable subject/action from source metadata.
  // Empty means "not enough evidence to caption safely"; callers must reject it.
  if (/\b(cat|cats|kitten|kittens|feline)\b|گربه/.test(text)) {
    if (/jumpscare|jump scare|sudden|suddenly|startled|surprise|unexpected|ناگهان|غافلگیر|واکنش/.test(text)) {
      return 'پرش یا واکنش ناگهانی گربه';
    }
    if (/play|playing|ball|toy|بازی|توپ|اسباب.?بازی/.test(text)) return 'بازی یک گربه با توپ یا اسباب‌بازی';
    if (/drink|drinking|water|بطری|آب می.?نوش/.test(text)) return 'رفتار یک گربه هنگام آب خوردن';
    return '';
  }
  if (/\b(dog|dogs|puppy|puppies)\b|سگ/.test(text)) {
    if (/reaction|unexpected|surprise|startled|fail|caught on camera|واکنش|غافلگیر|غیرمنتظره|سوتی/.test(text)) {
      return 'واکنش غیرمنتظره یک سگ';
    }
    if (/jump|run|play|playing|fetch|بازی|دویدن|پرش/.test(text)) return 'یک سگ در حال بازی و تحرک';
    return '';
  }
  if (/\b(bird|birds|parrot|parrots|pigeon)\b|پرنده|طوطی/.test(text)) {
    if (/drink|drinking|bottle cap|water|آب.?خوردن|در.?بطری/.test(text)) return 'پرنده‌ای در حال آب خوردن از درِ بطری';
    if (/talk|speak|sing|dance|trick|پرواز|صحبت|آواز|رقص/.test(text)) return 'مهارت یا رفتار جالب یک پرنده';
    return '';
  }
  if (/\b(mouse|mice|hamster|hamsters|gerbil|gerbils)\b|موش|همستر/.test(text)) {
    if (/run|escape|jump|play|unexpected|فرار|پرش|بازی|غافلگیر/.test(text)) return 'حرکت غیرمنتظره یک حیوان کوچک';
    return '';
  }
  if (/\b(squirrel|squirrels)\b/.test(text)) {
    if (/eat|eating|nut|food|خور|غذا/.test(text)) return 'سنجابی در حال خوردن خوراکی';
    if (/jump|run|play|unexpected|پرش|دویدن|بازی|غافلگیر/.test(text)) return 'حرکت غیرمنتظره یک سنجاب';
    return '';
  }
  if (/\b(football|soccer|basketball|trick shot|parkour|freestyle|sports? skill|goal|dunk|skateboard)\b|فوتبال|بسکتبال|ورزش|دریبل|حرکت نمایشی|اسکیت/.test(text)) {
    if (/dunk|basketball|بسکتبال/u.test(text)) {
      return /dunk/u.test(text) ? 'دانک تماشایی بسکتبال' : 'حرکت مهارتی بسکتبال';
    }
    if (/trick shot|shot|free kick|long.?range|شوت|گل/u.test(text)) {
      if (/football|soccer|فوتبال|free kick|penalty/u.test(text)) return 'شوت مهارتی در فوتبال';
      if (/basketball|بسکتبال|hoop/u.test(text)) return 'شوت مهارتی بسکتبال';
      return 'شوت مهارتی ورزشی';
    }
    if (/dribble|دریبل/u.test(text)) {
      if (/football|soccer|فوتبال/u.test(text)) return 'دریبل مهارتی فوتبال';
      if (/basketball|بسکتبال/u.test(text)) return 'دریبل مهارتی بسکتبال';
      return 'دریبل مهارتی ورزشی';
    }
    if (/freestyle|impossible|skill|parkour|مهارت|حرکت نمایشی/u.test(text)) {
      return /football|soccer|فوتبال/u.test(text) ? 'حرکت مهارتی در فوتبال' : 'اجرای یک مهارت ورزشی';
    }
    return '';
  }
  if (/\b(science experiment|experiment|optical illusion|brain teaser|puzzle|invention|technology demo)\b|آزمایش علمی|اختراع|فناوری|خطای دید|معما/.test(text)) {
    if (/unexpected|surprise|reveal|result|illusion|puzzle|غیرمنتظره|غافلگیر|نتیجه|خطای دید|معما/.test(text)) return 'نتیجه یا خطای دیدِ یک آزمایش';
    return '';
  }
  if (/\b(oddly satisfying|satisfying|restoration|woodworking|pottery|craft|miniature|before and after|transformation)\b|رضایت.?بخش|کاردستی|نجاری|سفال|مرمت|بازسازی|قبل و بعد/.test(text)) {
    if (/before and after|transformation|restoration|reveal|نتیجه|قبل و بعد|تغییر|بازسازی|مرمت/.test(text)) return 'تغییر چشمگیر در فرایند ساخت یا بازسازی';
    return '';
  }
  if (/\b(redcurrant|currant|jam recipe)\b|مربا/.test(text) && /recipe|jam|مربا|آشپزی/.test(text)) return 'طرز تهیه مربا';
  if (/\b(cooking|recipe|food art|food hack|kitchen|baking|street food)\b|آشپزی|غذا|خوراکی|شیرینی|آشپزخانه/.test(text)) {
    if (/unusual|unexpected|giant|creative|surprise|reveal|غیرمعمول|غافلگیر|غافلگیرکننده|ترکیب عجیب/.test(text)) return 'یک ترکیب یا روش غیرمعمول در آشپزی';
    return '';
  }
  if (/\b(magic|dancing|dance|music performance|musician|singing|instrument|juggling)\b|شعبده|جادو|رقص|نوازندگی|موسیقی|خوانندگی|آکروبات/.test(text)) {
    if (/trick|performance|juggling|skill|شعبده|مهارت|اجرا|نمایشی/.test(text)) return 'اجرای یک مهارت نمایشی';
    return '';
  }
  if (/\b(travel|tourism|street life|local culture|traditional|architecture)\b|سفر|گردشگری|فرهنگ|سنتی|معماری|ایرانگردی/.test(text)) {
    if (/hidden|unusual|unexpected|rare|غیرمعمول|غیرمنتظره|کم.?نظیر/.test(text)) return 'نمایی متفاوت از یک مکان یا فرهنگ';
    return '';
  }
  if (/hidden camera|prank|comedy|humou?r|funny|reaction|meme|sketch|fail|surprise|unexpected|caught on camera|چالش|طنز|خنده|بامزه|سوتی|دوربین مخفی|واکنش/.test(text)) {
    if (/hidden camera|prank|دوربین مخفی|پرنک/.test(text)) return 'اتفاقی غیرمنتظره در دوربین مخفی';
    if (/reaction|واکنش/.test(text)) return 'واکنش واقعی و غیرمنتظره';
    if (/fail|سوتی/.test(text)) return 'یک سوتی ثبت‌شده در لحظه';
    if (/surprise|unexpected|غافلگیر|غیرمنتظره/.test(text)) return 'اتفاقی غیرمنتظره در چند ثانیه';
    return '';
  }
  // Factual fallback for subjects outside legacy caption templates.
  // Preserve source wording; do not invent scene details.
  const sourceTitle = String(fileTitle || '')
    .replace(/^File:\s*/i, '')
    .replace(/\.(?:webm|mp4|mov|m4v|mkv)$/i, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[#@][\w-]+/g, '')
    .replace(/\s+/g, ' ').trim();
  const titleTokens = sourceTitle.toLocaleLowerCase('fa').match(/[a-z0-9\u0600-\u06ff]+/g) || [];
  const specificTokens = [...new Set(titleTokens.filter(token => token.length >= 3 && !GENERIC_TITLE_WORDS.has(token)))];
  if (sourceTitle.length >= 12 && sourceTitle.length <= 80 && specificTokens.length >= 2) return sourceTitle;
  return '';
}

function persianFiloTitleBase(fileTitle, description = '') {
  const title = normalizedSourceTitle(fileTitle);
  const text = sourceText(title, description);

  // Prefer an actual subject or named franchise to a generic entertainment hook.
  if (/\bspongebob(?:\s+squarepants)?\b|باب[\s‌-]*اسفنجی/u.test(text)) {
    return 'انیمیشن باب اسفنجی';
  }
  if (/\bpiano\b|پیانو/u.test(text)) {
    if (/mother.?s\s+day|روز\s+مادر/u.test(text)) return 'پیانو نوازی برای روز مادر';
    return 'نوازندگی پیانو';
  }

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
    if (/bottle cap|drink|drinking|water|آب.?خوردن|در.?بطری/u.test(text)) return 'پرنده از در بطری آب می‌خورد';
    if (/talk|speak|sing|dance|trick|صحبت|آواز|رقص|ترفند/u.test(text)) return 'مهارت نمایشی یک پرنده';
    if (/flight|flying|پرواز/u.test(text)) return 'پرواز یک پرنده';
    return '';
  }

  if (/\b(mouse|mice|hamster|hamsters|gerbil|gerbils)\b|موش|همستر/u.test(text)) {
    if (/run|escape|jump|play|unexpected|فرار|پرش|بازی|غافلگیر/u.test(text)) return 'حرکت ناگهانی یک حیوان کوچک';
    return '';
  }

  if (/\b(squirrel|squirrels)\b|سنجاب/u.test(text)) {
    if (/eat|eating|nut|food|خور|غذا/u.test(text)) return 'سنجاب آجیل می‌خورد';
    if (/jump|run|play|unexpected|پرش|دویدن|بازی|غافلگیر/u.test(text)) return 'حرکت ناگهانی سنجاب';
    return '';
  }

  if (/\b(football|soccer|basketball|trick shot|parkour|freestyle|sports? skill|goal|dunk|skateboard)\b|فوتبال|بسکتبال|ورزش|دریبل|حرکت نمایشی|اسکیت/u.test(text)) {
    if (/dunk|دانک/u.test(text)) return 'دانک تماشایی بسکتبال';
    if (/trick shot|shot|free kick|long.?range|شوت|گل/u.test(text)) {
      if (/football|soccer|فوتبال|free kick|penalty/u.test(text)) return 'شوت مهارتی در فوتبال';
      if (/basketball|بسکتبال|hoop/u.test(text)) return 'شوت مهارتی بسکتبال';
      return 'شوت مهارتی ورزشی';
    }
    if (/dribble|دریبل/u.test(text)) {
      if (/football|soccer|فوتبال/u.test(text)) return 'دریبل مهارتی فوتبال';
      if (/basketball|بسکتبال/u.test(text)) return 'دریبل مهارتی بسکتبال';
      return 'دریبل مهارتی ورزشی';
    }
    if (/basketball|بسکتبال/u.test(text)) return 'حرکت مهارتی بسکتبال';
    if (/freestyle|impossible|skill|parkour|مهارت|حرکت نمایشی/u.test(text)) {
      return /football|soccer|فوتبال/u.test(text) ? 'حرکت مهارتی در فوتبال' : 'اجرای یک مهارت ورزشی';
    }
    // Preserve a specific, already-conversational source headline.
    return fitShortTitle(title);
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
    if (/chair|صندلی/u.test(text) && /restoration|before and after|transformation|بازسازی|مرمت/u.test(text)) return 'بازسازی صندلی آسیب‌دیده';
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

function trailingSourceEmoji(value) {
  const match = String(value || '').trim().match(/(\p{Extended_Pictographic}(?:[\uFE0E\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}]*)*)$/u);
  return match ? match[1] : '';
}

function persianFiloTitle(fileTitle, description = '') {
  const title = persianFiloTitleBase(fileTitle, description);
  const emoji = trailingSourceEmoji(fileTitle);
  if (!title || !emoji || /\p{Extended_Pictographic}\s*$/u.test(title)) return title;
  return title.trim() + ' ' + emoji;
}


const FILO_STANDARD_CTA = '👍 خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن.';
const FILO_TITLE_LIMIT = 80;
const FILO_TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'from', 'with', 'for',
  'by', 'at', 'is', 'are', 'was', 'were', 'this', 'that', 'how', 'what',
  'و', 'در', 'به', 'با', 'از', 'برای', 'که', 'این', 'آن', 'یک', 'را', 'های', 'ها',
  'ویدئو', 'ویدیو', 'کلیپ', 'فیلم', 'لحظه'
]);

function trailingFiloEmoji(value) {
  const match = String(value || '').trim().match(/(\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?)*)\s*$/u);
  return match ? match[1] : '';
}

function normalizeFiloTitleText(value) {
  return String(value || '').normalize('NFKC')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&(?:nbsp|amp|quot);/giu, ' ')
    .replace(/^File:\s*/iu, '')
    .replace(/\.(?:webm|mp4|mov|m4v|mkv)$/iu, '')
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[\p{L}\p{N}_-]+/gu, ' ')
    .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(/\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?)*/gu, ' ')
    .replace(/[\u200B-\u200F\u2060\uFE0E\uFE0F]/gu, '')
    .split(/\s*(?:\||\/|\\\\)\s*/u)[0]
    .replace(/(?:^|[\s،؛–—-])(?:برای کلیپ(?:های)? بیشتر|کانال(?: ما| مارا)? را دنبال کنید|ما را دنبال کنید|لایک کنید|لایک کن|فالو کنید|فالو کن|subscribe|follow us|like and subscribe)[^]*$/iu, ' ')
    .replace(/[\\]+/gu, ' ')
    .replace(/\s+([،؛:,.!?؟])/gu, '$1')
    .replace(/([!?؟،؛:,.])\1+/gu, '$1')
    .replace(/\s+/gu, ' ')
    .replace(/^[\s:،؛—–-]+|[\s:،؛—–-]+$/gu, '')
    .trim();
}

function filoTitleIsUsable(value) {
  const normalized = normalizeFiloTitleText(value);
  if (normalized.length < 12) return false;
  if (/^(?:video|footage|clip|untitled|file|part|episode|کلیپ|ویدئو|ویدیو|فیلم|قسمت|پارت|طنز|خنده|لحظه|بدون عنوان)(?:[\s_-]*\d+)?$/iu.test(normalized)) return false;
  const tokens = normalized.toLocaleLowerCase('fa-IR').match(/[\p{L}\p{N}]+/gu) || [];
  const substantive = tokens.filter(token => token.length > 1 && !FILO_TITLE_STOPWORDS.has(token));
  return substantive.length >= 2;
}

function filoEmojiPool(title, context) {
  const text = (String(title || '') + ' ' + String(context || '')).toLocaleLowerCase('fa-IR');
  if (/پیانو|موسیقی|نوازند|آهنگ|ترانه|خوانند|guitar|piano|music|song|sing|dance|رقص/u.test(text)) {
    return ['🎵', '🎹', '🎤', '🎧'];
  }
  if (/فوتبال|بسکتبال|ورزش|گل|شوت|دریبل|اسکیت|پارکور|football|soccer|basketball|sport|goal|dunk/u.test(text)) {
    return ['⚽', '🏀', '🏆', '🔥'];
  }
  if (/آشپز|غذا|خوراک|پخت|کیک|شیرینی|مربا|recipe|cooking|food|baking|kitchen/u.test(text)) {
    return ['🍳', '🍰', '🥘', '🍽️'];
  }
  if (/گربه|سگ|پرنده|طوطی|سنجاب|حیوان|cat|dog|bird|pet|animal|squirrel/u.test(text)) {
    if (/گربه|cat/u.test(text)) return ['🐱', '🐾', '😺'];
    if (/سگ|dog/u.test(text)) return ['🐶', '🐾', '🦴'];
    return ['🐾', '🐦', '🦜'];
  }
  if (/باب اسفنجی|کارتون|انیمیشن|فیلم|سریال|طنز|خنده|بامزه|spongebob|cartoon|animation|movie|comedy|funny/u.test(text)) {
    return ['🎬', '😂', '🍿', '🎭'];
  }
  if (/آزمایش|علم|اختراع|فناوری|ربات|هوش مصنوعی|معما|خطای دید|science|experiment|technology|robot|puzzle|invention/u.test(text)) {
    return ['🔬', '💡', '🤖', '🧠'];
  }
  if (/طبیعت|جنگل|دریا|آبشار|کوه|گل|گیاه|nature|forest|ocean|waterfall|mountain|plant/u.test(text)) {
    return ['🌿', '🌊', '🌳', '🌸'];
  }
  if (/سفر|گردش|مسافرت|معماری|فرهنگ|travel|tourism|architecture|culture/u.test(text)) {
    return ['✈️', '🗺️', '🏞️', '🌍'];
  }
  if (/خودرو|ماشین|موتور|اتومبیل|car|vehicle|motorcycle|racing/u.test(text)) {
    return ['🚗', '🏎️', '🛞', '🚙'];
  }
  if (/ساخت|نجاری|کاردستی|سفال|بازسازی|تعمیر|craft|woodwork|pottery|restoration|diy/u.test(text)) {
    return ['🛠️', '🎨', '✨', '🔧'];
  }
  if (/خبر|جهان|رویداد|سیاست|اقتصاد|قانون|جامعه|خبر|news|world|politic|economy|law/u.test(text)) {
    return ['📰', '🌍', '📌', '💬'];
  }
  return ['✨', '👀', '🎯', '💫', '👍', '📌'];
}

function stableFiloEmojiIndex(seed, size) {
  const value = String(seed || '');
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % Math.max(1, size);
}

function fitFiloSourceTitle(value, emoji) {
  let title = normalizeFiloTitleText(value);
  if (!title) return '';
  const suffix = String(emoji || '');
  const contentLimit = FILO_TITLE_LIMIT - (suffix ? suffix.length + 1 : 0);
  if (title.length > contentLimit) {
    const prefix = title.slice(0, contentLimit + 1);
    const boundary = prefix.lastIndexOf(' ');
    if (boundary < 12) return '';
    title = prefix.slice(0, boundary).trim();
  }
  if (!filoTitleIsUsable(title)) return '';
  return suffix ? title + ' ' + suffix : title;
}

/**
 * Keep a clean source headline as the default. Use a project-generated factual
 * fallback only when the source headline is missing, generic or malformed.
 * One topic-relevant emoji is stable per source ID, avoiding random title drift.
 */
function buildFiloSourceTitle(sourceTitle, sourceId, sourceContext = '', fallbackTitle = '') {
  const pool = filoEmojiPool(sourceTitle || fallbackTitle, sourceContext);
  const seed = String(sourceId || (String(sourceTitle || fallbackTitle || '') + '|' + String(sourceContext || '')));
  const selectedEmoji = pool[stableFiloEmojiIndex(seed, pool.length)];
  const build = value => {
    const raw = String(value || '').trim();
    const sourceEmoji = trailingFiloEmoji(raw);
    const cleaned = normalizeFiloTitleText(sourceEmoji ? raw.slice(0, raw.length - sourceEmoji.length) : raw);
    if (!filoTitleIsUsable(cleaned)) return '';
    return fitFiloSourceTitle(cleaned, sourceEmoji || selectedEmoji);
  };
  return build(sourceTitle) || build(fallbackTitle);
}

function isFiloLikeFollowCta(value) {
  return /(?:خوشت\s*اومد|لایک|لایك|like\b|فالو|follow\b|سابسکرایب|subscribe\b|دنبال\s*(?:کن|کنید|کنین|کردن)|عضو\s*(?:شو|بشو|بشید|شید))/iu.test(String(value || ''));
}

function dedupeFiloDescriptionLines(value) {
  const seen = new Set();
  const output = [];
  const lines = String(value || '').replace(/\r/g, '').split('\n');
  for (const rawLine of lines) {
    const segments = rawLine.split(/(?<=[.!؟])\s+/u).filter(Boolean);
    const cleanedSegments = segments.filter(segment => !isFiloLikeFollowCta(segment));
    const line = cleanedSegments.join(' ').replace(/\s+/gu, ' ').trim();
    if (!line) continue;
    const key = line.normalize('NFKC').toLocaleLowerCase('fa-IR').replace(/\s+/gu, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(line);
  }
  return output;
}

function truncateFiloDescription(value, maxLength) {
  const raw = String(value || '').trim();
  if (raw.length <= maxLength) return raw;
  if (maxLength <= 0) return '';
  const prefix = raw.slice(0, maxLength + 1);
  const boundary = prefix.lastIndexOf(' ');
  return (boundary >= Math.min(20, Math.floor(maxLength * 0.55))
    ? prefix.slice(0, boundary)
    : prefix.slice(0, maxLength)).trim();
}

/**
 * Remove old generic like/follow lines, keep source facts and credit/license
 * lines, then place exactly one project CTA at the end of every Filo caption.
 */
function appendFiloCallToAction(description, maxChars = 1100) {
  const safeMax = Math.max(FILO_STANDARD_CTA.length + 2, Math.trunc(Number(maxChars) || 1100));
  const lines = dedupeFiloDescriptionLines(description);
  const isCreditLine = line => /^(?:منبع|پدیدآورنده|تصویربردار|پروفایل تصویربردار|صفحه ویدئو|مجوز|مجوز نسخه تدوین‌شده|تغییرات انجام‌شده|Pexels:|https?:\/\/)/iu.test(line);
  const creditLines = lines.filter(isCreditLine);
  const bodyLines = lines.filter(line => !isCreditLine(line));
  const credits = creditLines.join('\n');
  const separatorLength = credits ? 2 : 0;
  const bodyLimit = Math.max(0, safeMax - FILO_STANDARD_CTA.length - 2 - separatorLength - credits.length);
  const body = truncateFiloDescription(bodyLines.join('\n'), bodyLimit);
  const output = [body, credits, FILO_STANDARD_CTA].filter(Boolean).join('\n\n');
  if (output.length <= safeMax) return output;
  const fallbackBody = truncateFiloDescription(lines.join('\n'), safeMax - FILO_STANDARD_CTA.length - 2);
  return [fallbackBody, FILO_STANDARD_CTA].filter(Boolean).join('\n\n');
}

module.exports = { looksRelevant, persianTitle, persianFiloTitle, fitShortTitle, buildFiloSourceTitle, appendFiloCallToAction, FILO_STANDARD_CTA };
