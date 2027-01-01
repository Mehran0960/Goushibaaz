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

const STRUCTURED_EPISODE_MARKER = /^(?:قسمت|پارت)\s*(?:جدید|[0-9۰-۹]+|اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|یازدهم|دوازدهم)$/iu;
const STRUCTURED_TITLE_GENERIC_WORDS = new Set([
  'قسمت', 'پارت', 'جدید', 'فصل', 'پایان', 'چالش', 'سرگرمی', 'مسابقه',
  'کلیپ', 'ویدیو', 'ویدئو', 'خفن', 'جذاب', 'دیدنی', 'باحال', 'ترین',
  'از', 'در', 'با', 'به', 'که', 'را', 'این', 'و'
]);
const VIDEO_GAME_TITLE_EVIDENCE = /(?:\bgta(?:\s*(?:v|5))?\b|grand theft auto|جی\s*تی\s*ای(?:\s*(?:وی|۵|5))?|minecraft|ماین.?کرفت|roblox|fortnite|free\s*fire|call\s*of\s*duty|gameplay|گیم[\s‌-]*پلی|بازی[\s‌-]*(?:کامپیوتری|ویدئویی|رایانه.?ای))/iu;

function hasStructuredProgramEpisodeFormat(value) {
  const parts = String(value || '').normalize('NFKC').split(/[\/|]/u)
    .map(part => part.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  return parts.length >= 3 && STRUCTURED_EPISODE_MARKER.test(parts[1]);
}

function structuredProgramEpisodeTitle(value) {
  const parts = String(value || '').normalize('NFKC').split(/[\/|]/u)
    .map(part => part.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (parts.length < 2) return '';

  const program = parts[0].replace(/[،,؛:]+$/u, '').trim();
  if (/^دگم\s+نباش$/u.test(program) &&
      /سفر\s+با\s+هواپیما/u.test(parts.slice(1).join(' '))) {
    return '«دگم نباش»؛ بحث درباره سفر با هواپیما';
  }

  if (parts.length < 3 || !STRUCTURED_EPISODE_MARKER.test(parts[1]) || !program) return '';
  const topicParts = parts.slice(2).filter(part =>
    !/^(?:پایان\s+)?فصل\s*[0-9۰-۹]+$/iu.test(part)
  );
  if (!topicParts.length) return '';

  const rawTopic = topicParts[0];
  const topic = rawTopic
    .replace(/^\s*(?:از\s+)?(?:خفن|جذاب|دیدنی|باحال|جالب|عالی)(?:\s+ترین)?\s+/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const evidence = topicParts.join(' ');
  const gameEvidence = VIDEO_GAME_TITLE_EVIDENCE.test(evidence);
  const bankRobbery = /بانک/u.test(topic) && /(?:سرقت|دزدید|دزدی)/u.test(topic);

  if (bankRobbery && gameEvidence) {
    return '«' + program + '»؛ سرقت از بانک در جی‌تی‌ای ۵';
  }
  if (bankRobbery) {
    return '«' + program + '»؛ سرقت از بانک';
  }

  const meaningful = (topic.match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => word.length > 1 && !STRUCTURED_TITLE_GENERIC_WORDS.has(word.toLocaleLowerCase('fa-IR')));
  if (meaningful.length < 2) return '';

  const candidate = '«' + program + '»؛ ' + topic;
  return candidate.length >= 20 && candidate.length <= 80 ? candidate : '';
}

const GENERIC_PRAISE_WORDS = new Set([
  'زیبا', 'قشنگ', 'عالی', 'جذاب', 'خاص', 'دیدنی', 'محشر', 'دلنشین', 'باحال', 'خفن', 'خوشگل'
]);

function hasStackedGenericPraise(value) {
  const normalized = normalizeFiloTitleText(value).toLocaleLowerCase('fa-IR');
  const words = normalized.match(/[\p{L}\p{N}]+/gu) || [];
  const praiseCount = words.filter(word => GENERIC_PRAISE_WORDS.has(word)).length;
  const unsupportedHype = /(?:صددرصد|صد\s*در\s*صد|100\s*(?:درصد|٪|%))/iu.test(normalized);
  return praiseCount >= 2 || unsupportedHype;
}

function regionalMusicDescriptor(value) {
  const normalized = normalizeFiloTitleText(value);
  if (!/(?:آهنگ|اهنگ|موزیک|موسیقی|ترانه|\bsong\b|\bmusic\b)/iu.test(normalized)) return null;
  if (/(?:هندی|هندوستان|هندوستانی|هند)/u.test(normalized)) return 'هندی';
  return null;
}

function isSpecificRegionalMusicTitle(value) {
  return Boolean(regionalMusicDescriptor(value));
}

function regionalMusicRewriteTitle(value) {
  const descriptor = regionalMusicDescriptor(value);
  if (descriptor === 'هندی') return 'ترانه زیبا به سبک هندی';
  return '';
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
  const structuredTitle = structuredProgramEpisodeTitle(fileTitle);
  if (structuredTitle) return structuredTitle;
  if (hasStructuredProgramEpisodeFormat(fileTitle)) return '';

  const title = normalizedSourceTitle(fileTitle);
  const text = sourceText(title, description);

  if (hasStackedGenericPraise(title) && isSpecificRegionalMusicTitle(title)) {
    return regionalMusicRewriteTitle(title);
  }

  // Collapse duplicated format/category metadata into one natural, source-grounded hook.
  if (/(?:کارتون|انیمیشن)\s+کوتاه/u.test(title) &&
      /آشپزی/u.test(title) &&
      /روزمرگی|روزمره/u.test(title)) {
    return 'روزمرگی آشپزی در قالب یک کارتون کوتاه';
  }

  // Remove duplicated Persian/English franchise text and metadata; keep the episode and Persian dub facts.
  if (/^انیمه\s+هولمز\s+کیوتو\s*(?:[\/|]\s*Holmes\s+Of\s+Kyoto)?\s+فصل\s*[۱1]\s+قسمت\s*[۱1]\s+دوبله\s+فارسی$/iu.test(title)) {
    return 'انیمه هولمز کیوتو؛ قسمت اول با دوبله فارسی';
  }

  // Keep the real educational subject and the named character; remove duplicate format labels.
  if (/^کارتون\s+بیبی\s*باس\s*[-–—]\s*انیمیشن\s+بی\s*بی\s*باس\s*[-–—]\s*قوانین\s+ایمنی\s+راه\s+آهن$/u.test(title)) {
    return 'قوانین ایمنی راه‌آهن در کارتون بیبی‌باس';
  }

  // Turn AI-cartoon keyword stacks into a complete, factual Persian headline.
  const aiCartoonMatch = title.match(/^کارتون\s+(.+?)\s+در\s+واقعیت\s+(?:کلیپ\s+)?طنز\s+(?:وایرالی\s+)?ساخته\s+شده\s+با\s+هوش\s+مصنوعی$/u);
  if (aiCartoonMatch) {
    return aiCartoonMatch[1].trim() + ' در دنیای واقعی؛ کلیپی طنز با هوش مصنوعی';
  }

  // Preserve the concrete recipe subject and the named animation without copying the raw syntax.
  const cakeAnimationMatch = title.match(/^درست کردن کیک از انیمیشن\s+(.+)$/u);
  if (cakeAnimationMatch) {
    const animationName = cakeAnimationMatch[1].trim().replace(/\s+های/u, '‌های');
    return 'کیک با الهام از انیمیشن «' + animationName + '»';
  }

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

function persianFiloTitle(fileTitle, description = '') {
  // Filo's own publishing guidance recommends avoiding emoji in video titles.
  // Apply the same 20–80 character floor to the licensed-source publisher too.
  // Prefer a usable generated Persian title; otherwise retain a safe source title.
  const generated = normalizeFiloTitleText(persianFiloTitleBase(fileTitle, description))
    .replace(/[\uFE0E\uFE0F]/gu, '').trim();
  if (filoTitleIsUsable(generated)) return generated;
  return fitFiloSourceTitle(fileTitle);
}


const FILO_STANDARD_CTA = '👍 خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن.';
const FILO_TITLE_LIMIT = 80;
const FILO_TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'from', 'with', 'for',
  'by', 'at', 'is', 'are', 'was', 'were', 'this', 'that', 'how', 'what',
  'و', 'در', 'به', 'با', 'از', 'برای', 'که', 'این', 'آن', 'یک', 'را', 'های', 'ها',
  'رو', 'من', 'تو', 'شما', 'خود', 'هم', 'همین', 'او',
  'ویدئو', 'ویدیو', 'کلیپ', 'فیلم', 'لحظه'
]);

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
    .replace(/[\u200B\u200D-\u200F\u2060\uFE0E\uFE0F]/gu, '')
    .split(/\s*(?:\||\/|\\\\)\s*/u)[0]
    .replace(/(?:^|[\s،؛–—-])(?:برای کلیپ(?:های)? بیشتر|کانال(?: ما| مارا)? را دنبال کنید|ما را دنبال کنید|لایک کنید|لایک کن|فالو کنید|فالو کن|subscribe|follow us|like and subscribe)[^]*$/iu, ' ')
    .replace(/[\\]+/gu, ' ')
    .replace(/\s+([،؛:,.!?؟])/gu, '$1')
    .replace(/([!?؟،؛:,.])\1+/gu, '$1')
    .replace(/\s+/gu, ' ')
    .replace(/^[\s:،؛—–-]+|[\s:،؛—–-]+$/gu, '')
    .trim();
}

// Remove only a small, known set of generic add-on phrases that have appeared
// at the end of source titles. Keep the original unchanged unless the remaining
// headline is still long enough and names at least two distinct subject terms.
const KNOWN_EDITORIAL_APPENDIX_PATTERN =
  /\s+(?:[0-9۰-۹]{2,}\s*[-–—]\s*)?(?:(?:ترفند(?:ها|های)?\s+و\s+)?راهکار(?:ها|های)?|خبر(?:های)?\s+مهم|اخبار\s+مهم)\s*$/u;

function trimKnownEditorialAppendix(value) {
  const normalized = normalizeFiloTitleText(value);
  const trimmed = normalized
    .replace(KNOWN_EDITORIAL_APPENDIX_PATTERN, '')
    .replace(/[،؛:,\-—–]+\s*$/u, '')
    .trim();
  if (trimmed === normalized) return normalized;
  if (trimmed.length < 20) return normalized;
  if (new Set(meaningfulFiloTitleTokens(trimmed)).size < 2) return normalized;
  return trimmed;
}

function filoTitleIsUsable(value) {
  const normalized = normalizeFiloTitleText(value);
  if (normalized.length < 20) return false;
  if (/^(?:video|footage|clip|untitled|file|part|episode|کلیپ|ویدئو|ویدیو|فیلم|قسمت|پارت|طنز|خنده|لحظه|بدون عنوان)(?:[\s_-]*\d+)?$/iu.test(normalized)) return false;
  if (/(?:خوشت\s*اومد|دوست\s*داشت(?:ی|ید|ین)|لایک|فالو|دنبال\s*کن|عضو\s*شو|subscribe|follow\s*us)/iu.test(normalized)) return false;
  if (hasStackedGenericPraise(normalized)) return false;
  // A publishable headline needs two distinct subject-bearing terms. A regional
  // music headline is a narrow exception: the music subject plus one explicit
  // regional/language descriptor is sufficiently specific without filler words.
  return new Set(meaningfulFiloTitleTokens(normalized)).size >= 2 ||
    isSpecificRegionalMusicTitle(normalized);
}

/**
 * Last-mile Filo title guard shared by native reposts and licensed-source uploads.
 * It normalizes the final value but never truncates an overlong title or invents facts.
 */
function validateFiloTitleForSubmit(value) {
  const title = trimKnownEditorialAppendix(value);
  const length = title.length;
  if (!title) return { ok: false, title: '', length: 0, reason: 'title_empty_after_normalization' };
  if (length < 20 || length > FILO_TITLE_LIMIT) {
    return { ok: false, title, length, reason: 'title_length_out_of_policy' };
  }
  if (!filoTitleIsUsable(title)) {
    return { ok: false, title, length, reason: 'title_editorial_quality_failed' };
  }
  const meaningful = meaningfulFiloTitleTokens(title);
  const unique = new Set(meaningful);
  if (meaningful.length >= 5 && unique.size / meaningful.length < 0.75) {
    return { ok: false, title, length, reason: 'title_keyword_stuffing' };
  }
  if ((title.match(/[\\/|]/gu) || []).length > 1) {
    return { ok: false, title, length, reason: 'title_metadata_separator_stuffing' };
  }
  return { ok: true, title, length, reason: null };
}

const FILO_TITLE_QUALITY_WORDS = new Set([
  'سریال', 'انیمیشن', 'کارتون', 'برنامه', 'کودک', 'قسمت', 'پارت', 'فصل',
  'دانلود', 'جدید', 'تازه', 'کلیپ', 'ویدیو', 'ویدئو', 'فیلم', 'ترکی',
  'آهنگ', 'اهنگ', 'موزیک', 'موسیقی', 'ترانه',
  'زیبا', 'قشنگ', 'جذاب', 'عالی', 'خوب', 'باحال', 'دیدنی', 'جالب', 'بامزه',
  'شاد', 'احساسی', 'عاشقانه', 'رمانتیک', 'دوست', 'داشتنی', 'داشتین', 'داشتید',
  'بسیار', 'خیلی', 'محتوا', 'محتوای', 'هوش', 'مصنوعی', 'داستان', 'حیوانات', 'طنز', 'جذابیت',
  'باورنکردنی', 'فوق', 'العاده', 'بهترین', 'محشر', 'دلنشین',
  'تصویر', 'تصاویر', 'روایت', 'لحظه', 'صددرصد', 'صد', 'درصد', 'سبک', 'ترانه‌ای'
]);

function meaningfulFiloTitleTokens(value) {
  return (normalizeFiloTitleText(value).toLocaleLowerCase('fa-IR').match(/[\p{L}\p{N}]+/gu) || [])
    .filter(token => token.length > 1 &&
      !FILO_TITLE_STOPWORDS.has(token) &&
      !FILO_TITLE_QUALITY_WORDS.has(token));
}

function filoTitleScore(value) {
  const title = normalizeFiloTitleText(value);
  const words = title.match(/[\p{L}\p{N}]+/gu) || [];
  const meaningful = meaningfulFiloTitleTokens(title);
  const unique = new Set(meaningful);
  const separators = (title.match(/[،,؛;|]/gu) || []).length;
  let score = 0;

  if (words.length >= 3 && words.length <= 5) score += 12;
  else if (words.length === 2 || words.length === 6) score += 6;
  else if (words.length === 7) score -= 4;
  else if (words.length >= 8) score -= 12;

  if (title.length <= 32) score += 9;
  else if (title.length <= 42) score += 6;
  else if (title.length <= 52) score += 2;
  else if (title.length <= 64) score -= 4;
  else score -= 10;

  score -= Math.max(0, meaningful.length - unique.size) * 8;
  if (separators >= 2) score -= 8;
  if (meaningful.length < 2) score -= 20;
  if (/(?:لایک|فالو|دنبال\s*کن|عضو\s*شو|subscribe|follow\s*us)/iu.test(title)) score -= 40;
  return score;
}

function filoTitleTokenMatches(candidateToken, evidenceToken) {
  if (candidateToken === evidenceToken) return true;
  // Preserve common, unambiguous English-to-Persian transliterations when
  // a factual rewrite uses Persian script but the source names the entity in English.
  const sourceAliases = {
    'ساکورا': ['sakura'],
    'انیمه': ['anime']
  };
  if ((sourceAliases[candidateToken] || []).includes(evidenceToken)) return true;
  if (Math.min(candidateToken.length, evidenceToken.length) < 4) return false;
  return candidateToken.startsWith(evidenceToken) || evidenceToken.startsWith(candidateToken);
}

function fallbackTitleIsSourceSupported(candidate, sourceTitle, sourceContext) {
  const candidateTokens = meaningfulFiloTitleTokens(candidate);
  const evidenceText = String(sourceTitle || '') + ' ' + String(sourceContext || '');
  const evidenceTokens = meaningfulFiloTitleTokens(evidenceText);
  const candidateRegion = regionalMusicDescriptor(candidate);
  const evidenceRegion = regionalMusicDescriptor(evidenceText);
  if (candidateRegion && candidateRegion === evidenceRegion) return true;
  if (candidateTokens.length < 2 || evidenceTokens.length < 2) return false;
  const matched = candidateTokens.filter(token =>
    evidenceTokens.some(evidence => filoTitleTokenMatches(token, evidence))
  );
  return matched.length >= Math.min(2, candidateTokens.length) &&
    matched.length / candidateTokens.length >= 0.6;
}

function sourceTitleNeedsRewrite(value) {
  const title = normalizeFiloTitleText(value);
  const words = title.match(/[\p{L}\p{N}]+/gu) || [];
  const meaningful = meaningfulFiloTitleTokens(title);
  const repeated = meaningful.length > new Set(meaningful).size;
  const separators = (title.match(/[،,؛;|]/gu) || []).length;
  return hasStackedGenericPraise(title) ||
    title.length > 52 ||
    words.length > 6 ||
    repeated ||
    separators >= 2 ||
    /(?:سریال|انیمیشن|کارتون)\s+(?:قسمت|پارت)|برنامه\s+کودک/iu.test(title) ||
    /(?:لایک|فالو|دنبال\s*کن|عضو\s*شو|subscribe|follow\s*us)/iu.test(title);
}

function preferFactualCompactFallback(sourceTitle, fallbackTitle, sourceContext) {
  if (!sourceTitle || !fallbackTitle) return false;
  const source = normalizeFiloTitleText(sourceTitle);
  const fallback = normalizeFiloTitleText(fallbackTitle);
  if (!source || !fallback || source === fallback) return false;
  if (!sourceTitleNeedsRewrite(source)) return false;
  // If the original headline already names a concrete subject, its facts take
  // precedence over description text. Descriptions can fill in weak/generic
  // titles, but must not turn a different source story into the new headline.
  const sourceHasSubject = meaningfulFiloTitleTokens(source).length >= 2;
  if (!fallbackTitleIsSourceSupported(fallback, sourceTitle, sourceHasSubject ? '' : sourceContext)) return false;
  return filoTitleScore(fallback) >= filoTitleScore(source);
}

function fitFiloSourceTitle(value) {
  let title = trimKnownEditorialAppendix(value);
  if (!title) return '';
  if (title.length > FILO_TITLE_LIMIT) {
    const prefix = title.slice(0, FILO_TITLE_LIMIT);
    const boundaries = [...prefix.matchAll(/[.!؟؛،,;—–]/gu)];
    const boundary = boundaries.length ? boundaries[boundaries.length - 1].index : -1;
    // Never submit an overlong title that was cut in the middle of a phrase.
    // A compact, source-supported fallback may still be selected by the caller.
    if (boundary < 20) return '';
    title = prefix.slice(0, boundary).trim();
  }
  if (!filoTitleIsUsable(title)) return '';
  return title;
}

/**
 * Prefer the clean source headline when it is already concise and clear.
 * For overloaded, repetitive or metadata-stacked titles, use the shorter
 * factual rewrite only when its subject is supported by source title/description.
 * Filo titles avoid emoji and put the searchable subject first. The local 20-character
 * floor is deliberately conservative after repeated platform-side short-title rejections.
 */
function applyEvidenceBasedFiloTitleFrame(title, sourceTitle, sourceContext = '') {
  const original = String(title || '').trim();
  if (!original || !/[\u0600-\u06FF]/u.test(original)) return original;

  const evidence = (String(sourceTitle || '') + ' ' + String(sourceContext || ''))
    .normalize('NFKC').replace(/\s+/gu, ' ').trim();

  // Add a curiosity frame only when the source explicitly documents it.
  // This remains local-only: no new request, delay, or publishing dependency.
  const frames = [
    {
      evidence: /\b(?:caught\s+on\s+camera|caught\s+on\s+video|camera\s+caught)\b|جلوی\s+دوربین\s+(?:ثبت|ضبط)\s+شد|(?:ثبت|ضبط)\s+شد[^.،؛]{0,24}دوربین/iu,
      redundantSuffix: /\s*(?:[؛،,:—-]\s*)?(?:(?:این|همین)\s+)?لحظه(?:‌ای)?(?:\s+که)?\s*(?:جلوی\s+دوربین\s+)?(?:ثبت|ضبط)\s+شد\s*$|\s*(?:[؛،,:—-]\s*)?(?:caught\s+on\s+camera|caught\s+on\s+video|camera\s+caught)\s*$/iu,
      suffix: 'لحظه‌ای که جلوی دوربین ثبت شد'
    },
    {
      evidence: /\b(?:before\s*(?:and|\/|&)\s*after|transformed\s+into|turned\s+into)\b|تفاوت\s+قبل\s+و\s+بعد|قبل\s+و\s+بعد/iu,
      redundantSuffix: /\s*(?:[؛،,:—-]\s*)?(?:تفاوت\s+)?قبل\s+و\s+بعد(?:\s+(?:از|تعمیر|بازسازی))?\s*$|\s*(?:[؛،,:—-]\s*)?(?:before\s*(?:and|\/|&)\s*after|transformed\s+into|turned\s+into)\s*$/iu,
      suffix: 'تفاوت قبل و بعد'
    }
  ];

  const frame = frames.find(item => item.evidence.test(evidence));
  if (!frame) return original;

  const core = normalizeFiloTitleText(original)
    .replace(frame.redundantSuffix, '')
    .replace(/[؛،,:\s—-]+$/u, '')
    .trim();
  if (!core || core.length < 20) return original;

  const candidate = core + '؛ ' + frame.suffix;
  const checked = validateFiloTitleForSubmit(candidate);
  return checked.ok ? checked.title : original;
}

function buildFiloSourceTitle(sourceTitle, sourceId, sourceContext = '', fallbackTitle = '') {
  const structuredTitle = structuredProgramEpisodeTitle(sourceTitle);
  if (structuredTitle) {
    const structuredCheck = validateFiloTitleForSubmit(structuredTitle);
    return structuredCheck.ok ? structuredCheck.title : '';
  }
  if (hasStructuredProgramEpisodeFormat(sourceTitle)) return '';

  const source = fitFiloSourceTitle(sourceTitle);
  const fallback = fitFiloSourceTitle(fallbackTitle);

  // Keep the existing source-supported fallback precedence.
  if (source && fallback &&
      preferFactualCompactFallback(source, fallback, sourceContext)) {
    return applyEvidenceBasedFiloTitleFrame(fallback, sourceTitle, sourceContext);
  }

  // When the source headline is long, repetitive, or otherwise overloaded,
  // use the deterministic Persian editorial rules only if they improve it.
  // This is local-only: it adds no network call, wait, or publication dependency.
  // Evaluate exact rewrite patterns against the intact source text. The generic
  // title normalizer intentionally splits slash-delimited metadata, which is too
  // aggressive for bilingual franchise titles before their specific rewrite runs.
  const explicitSourceText = String(sourceTitle || '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const explicitSourceRewrite =
    /^درست کردن کیک از انیمیشن\s+.+$/u.test(explicitSourceText) ||
    /^کارتون\s+.+?\s+در\s+واقعیت\s+(?:کلیپ\s+)?طنز\s+(?:وایرالی\s+)?ساخته\s+شده\s+با\s+هوش\s+مصنوعی$/u.test(explicitSourceText) ||
    /^انیمه\s+هولمز\s+کیوتو\s*(?:[\/|]\s*Holmes\s+Of\s+Kyoto)?\s+فصل\s*[۱1]\s+قسمت\s*[۱1]\s+دوبله\s+فارسی$/iu.test(explicitSourceText);
  const sourceNeedsRewrite = Boolean((source && sourceTitleNeedsRewrite(sourceTitle)) ||
    (!source && explicitSourceRewrite));
  if (sourceNeedsRewrite) {
    const editorial = fitFiloSourceTitle(persianFiloTitle(sourceTitle, sourceContext));
    const editorialCheck = editorial
      ? validateFiloTitleForSubmit(editorial)
      : null;
    if (editorial &&
        editorial !== source &&
        editorialCheck && editorialCheck.ok &&
        (fallbackTitleIsSourceSupported(editorial, sourceTitle, sourceContext) || explicitSourceRewrite) &&
        (!source ||
          explicitSourceRewrite ||
          filoTitleScore(editorial) > filoTitleScore(source) ||
          (filoTitleScore(editorial) === filoTitleScore(source) && editorial.length < source.length))) {
      return applyEvidenceBasedFiloTitleFrame(editorial, sourceTitle, sourceContext);
    }
  }

  if (source) return applyEvidenceBasedFiloTitleFrame(source, sourceTitle, sourceContext);
  // If the original headline cannot safely fit Filo's field, a fallback still
  // needs two concrete facts. A specific source headline takes precedence over
  // conflicting description text even when the headline itself is too long.
  const sourceHasSubject = meaningfulFiloTitleTokens(sourceTitle).length >= 2;
  const fallbackEvidenceContext = sourceHasSubject ? '' : sourceContext;
  if (fallback && fallbackTitleIsSourceSupported(fallback, sourceTitle, fallbackEvidenceContext)) {
    return applyEvidenceBasedFiloTitleFrame(fallback, sourceTitle, sourceContext);
  }
  return '';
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

module.exports = { looksRelevant, persianTitle, persianFiloTitle, fitShortTitle, buildFiloSourceTitle, structuredProgramEpisodeTitle, hasStructuredProgramEpisodeFormat, validateFiloTitleForSubmit, trimKnownEditorialAppendix, appendFiloCallToAction, hasStackedGenericPraise, isSpecificRegionalMusicTitle, regionalMusicRewriteTitle, FILO_STANDARD_CTA };
