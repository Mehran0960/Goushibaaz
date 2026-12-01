// Evidence-grounded, short-form titles. Source popularity never replaces rights checks.
const GENERIC_TITLE_WORDS = new Set([
  'file','video','clip','footage','commons','archive','short','the','a','an','and','or',
  'of','to','in','on','from','with','for','by','at','is','are','was','were','this','that',
  'moment','story','about','making','process','caught','camera','درباره','برای','این','یک',
  'ویدیو','ویدئو','کلیپ','فیلم','لحظه','از','در','با','به','که','را','های','و',
  'challenge','shorts','viral','trending','latest','daily','episode','part','compilation',
  'highlights','official','random','unexpected','before','after','and','with','from','for',
  'trick','shot','cooking','food','art','content','video','clip','performance'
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

const FILO_CTA = 'اگه از این ویدئو خوشت اومد، لایکش کن و گوشی‌باز رو در فیلو دنبال کن ❤️';

function stableEmojiIndex(value, length) {
  let hash = 2166136261;
  for (const char of String(value || 'filo')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % Math.max(1, length);
}

function relevantTitleEmoji(sourceTitle, sourceDescription, seed = '') {
  const text = [sourceTitle, sourceDescription].filter(Boolean).join(' ').toLocaleLowerCase('fa-IR');
  let choices = ['🎬', '✨'];
  if (/spongebob|باب[\s‌-]*اسفنجی/u.test(text)) choices = ['🧽', '😂'];
  else if (/mother.?s\s+day|روز\s+مادر|مادر/u.test(text)) choices = ['💐', '❤️', '🌷'];
  else if (/piano|پیانو/u.test(text)) choices = ['🎹', '🎵', '🎶'];
  else if (/music|song|singer|instrument|موسیقی|آهنگ|ترانه|خوانند|نوازند/u.test(text)) choices = ['🎵', '🎶', '🎤'];
  else if (/basketball|بسکتبال|دانک/u.test(text)) choices = ['🏀', '🏆', '⛹️'];
  else if (/football|soccer|فوتبال|گل/u.test(text)) choices = ['⚽', '🏆', '🥅'];
  else if (/sport|ورزش|تمرین|مسابقه/u.test(text)) choices = ['🏅', '💪', '🏆'];
  else if (/cat|kitten|گربه/u.test(text)) choices = ['🐱', '🐾', '😺'];
  else if (/dog|puppy|سگ/u.test(text)) choices = ['🐶', '🐾', '🦴'];
  else if (/squirrel|animal|bird|parrot|سنجاب|پرنده|حیوان|طوطی/u.test(text)) {
    choices = /bird|پرنده|طوطی/u.test(text) ? ['🐦', '🦜', '🕊️'] : ['🐾', '🦜', '🐿️'];
  } else if (/cake|dessert|baking|کیک|شیرینی/u.test(text)) choices = ['🍰', '🧁', '😋'];
  else if (/cook|recipe|food|kitchen|آشپزی|پخت|غذا|خوراک|خورشت|بامیه|مرغ/u.test(text)) choices = ['🍳', '🍲', '😋'];
  else if (/game|gaming|بازی|گیمر/u.test(text)) choices = ['🎮', '🕹️', '🏆'];
  else if (/car|vehicle|automotive|خودرو|ماشین|موتور/u.test(text)) choices = ['🚗', '🏎️', '🛞'];
  else if (/travel|tour|سفر|گردشگر|جهانگرد/u.test(text)) choices = ['✈️', '🌍', '🧭'];
  else if (/nature|landscape|ocean|forest|طبیعت|دریا|جنگل|کوه/u.test(text)) choices = ['🌿', '🌊', '🌄'];
  else if (/science|experiment|research|آزمایش|علمی|پژوهش/u.test(text)) choices = ['🔬', '🧪', '💡'];
  else if (/technology|tech|computer|phone|فناوری|تکنولوژی|کامپیوتر|موبایل/u.test(text)) choices = ['💡', '📱', '🤖'];
  else if (/restoration|woodworking|pottery|craft|بازسازی|مرمت|نجاری|سفال|چوب/u.test(text)) choices = ['🪵', '🛠️', '✨'];
  else if (/comedy|funny|humou?r|prank|خنده|طنز|بامزه|شوخی|سوتی/u.test(text)) choices = ['😂', '🤣', '😅'];
  else if (/puzzle|brain teaser|معما|چیستان|چالش فکری/u.test(text)) choices = ['🧩', '🧠', '💡'];
  return choices[stableEmojiIndex(seed || sourceTitle || sourceDescription, choices.length)];
}
function trailingEmoji(value) {
  return trailingSourceEmoji(value);
}

function appendRelevantFiloTitleEmoji(title, sourceTitle = '', sourceDescription = '', seed = '', maxLength = 80) {
  let value = String(title || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  const emoji = trailingEmoji(sourceTitle) || trailingEmoji(value) ||
    relevantTitleEmoji([sourceTitle, sourceDescription, value].filter(Boolean).join(' '), sourceDescription, seed);
  if (!emoji) return value;
  if (!trailingEmoji(value)) value += ' ' + emoji;
  if (value.length > maxLength) {
    const suffix = ' ' + emoji;
    const available = maxLength - suffix.length;
    const prefix = value.slice(0, available);
    const boundary = prefix.lastIndexOf(' ');
    if (boundary < Math.min(12, available * 0.55)) return '';
    value = prefix.slice(0, boundary).trim() + suffix;
  }
  return value;
}

function cleanFiloSourceDescription(value, maxLength = 650) {
  const decoded = String(value || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, ' ')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ');
  const isPromotion = sentence =>
    /(?:لایک|لایك|لایکش|پسند(?:ید|کن)|فالو|دنبال.{0,20}(?:کنید|کنین|کن)|سابسکرایب|اشتراک|عضو\s*(?:شوید|بشید)|گوشی.?باز.{0,30}فیلو.{0,20}دنبال|برای\s+(?:دیدن|تماشای)\s+ویدئوهای\s+بیشتر|please\s+(?:like|follow|subscribe)|like\s+(?:and\s+)?follow|like\s+this\s+video|follow\s+me|subscribe\s+to|check\s+out\s+my\s+channel|for\s+more\s+videos)/iu.test(sentence);
  const seen = new Set();
  const parts = decoded.split(/(?<=[.!؟])\s+|\n+/u)
    .map(part => part.replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/#[^\s#]+/gu, ' ')
      .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim())
    .filter(part => part && !isPromotion(part));
  const result = parts.filter(part => {
    const key = part.toLocaleLowerCase('fa-IR').replace(/[\s‌\u200e\u200f،؛:,.!?؟]/gu, '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(' ').replace(/\s+([،؛:,.!?؟])/gu, '$1').trim();
  if (result.length <= maxLength) return result;
  const prefix = result.slice(0, maxLength + 1);
  const boundary = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('؟ '), prefix.lastIndexOf('! '), prefix.lastIndexOf(' '));
  return boundary >= Math.min(100, maxLength * 0.45) ? prefix.slice(0, boundary).trim() : '';
}

function appendFiloCallToAction(description) {
  const body = String(description || '').split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line && !/(?:لایک|لایك|لایکش|پسند|فالو|دنبال.{0,24}(?:کنید|کنین|کن)|سابسکرایب|اشتراک|عضو\s*(?:شوید|بشید)|برای\s+(?:دیدن|تماشای)\s+ویدئوهای\s+بیشتر|please\s+(?:like|follow|subscribe)|like\s+(?:and\s+)?follow|like\s+this\s+video|follow\s+me|subscribe\s+to|check\s+out\s+my\s+channel|for\s+more\s+videos)/iu.test(line))
    .join('\n')
    .trim();
  return [body, FILO_CTA].filter(Boolean).join('\n\n');
}

function safeFiloSourceTitle(fileTitle) {
  const source = normalizedSourceTitle(fileTitle)
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[^\s#]+/gu, ' ')
    .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (source.length < 12 || source.length > 80) return '';
  if (/(?:لایک|لایك|فالو|دنبال.{0,20}کن|سابسکرایب|عضو\s*(?:شوید|بشید)|please\s+(?:like|follow|subscribe)|like\s+(?:and\s+)?follow|follow\s+me)/iu.test(source)) return '';
  const fitted = fitShortTitle(source, 80);
  if (!fitted) return '';
  const words = fitted.replace(/\p{Extended_Pictographic}/gu, ' ')
    .match(/[\p{L}\p{N}]{2,}/gu) || [];
  const meaningful = [...new Set(words.filter(word => !GENERIC_TITLE_WORDS.has(word.toLocaleLowerCase('fa-IR'))))];
  return meaningful.length >= 2 ? fitted : '';
}
function persianFiloTitle(fileTitle, description = '', sourceSeed = '') {
  const sourceTitle = normalizedSourceTitle(fileTitle);
  const cleanSourceTitle = safeFiloSourceTitle(fileTitle);
  const title = cleanSourceTitle || persianFiloTitleBase(fileTitle, description);
  return appendRelevantFiloTitleEmoji(title, fileTitle, description, sourceSeed || fileTitle, 80);
}

module.exports = {
  looksRelevant,
  persianTitle,
  persianFiloTitle,
  fitShortTitle,
  appendRelevantFiloTitleEmoji,
  cleanFiloSourceDescription,
  appendFiloCallToAction,
  FILO_CTA
};
