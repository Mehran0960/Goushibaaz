'use strict';

const FILO_CALL_TO_ACTION = 'اگه این ویدئو رو دوست داشتی، لایکش کن و گوشی‌باز رو در فیلو دنبال کن ❤️';
const EMOJI_PATTERN = /\p{Extended_Pictographic}(?:[\uFE0E\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}]*)/gu;
const GENERIC_TITLE_TOKENS = new Set([
  'file', 'video', 'videos', 'clip', 'clips', 'footage', 'short', 'shorts',
  'commons', 'archive', 'challenge', 'viral', 'trending', 'latest', 'watch',
  'please', 'follow', 'subscribe', 'like', 'official', 'hd', '4k', 'full',
  'ویدئو', 'ویدئوی', 'ویدیو', 'ویدیوی', 'کلیپ', 'کلیپی', 'فیلم', 'تصویر', 'تصاویر', 'لحظه', 'چالش', 'کوتاه', 'قسمت', 'پارت', 'شماره',
  'جالب', 'دیدنی', 'بامزه', 'عالی', 'جذاب', 'جدید', 'کامل', 'رسمی',
  'برای', 'درباره', 'این', 'یک', 'از', 'در', 'با', 'به', 'و', 'را'
]);
const PROMOTIONAL_SENTENCE = /(?:\b(?:please\s+)?(?:like\s+(?:(?:this\s+)?(?:video|post)\b|and\s+(?:subscribe|follow)\b|and\s+share\b|and\s+comment\b)|leave\s+a\s+like\b|give\s+(?:this\s+)?(?:video|post)\s+a\s+like\b|follow\s+(?:me|us|my|our|for\s+more|the\s+channel)|subscribe(?:\s+to)?|share\s+(?:this\s+)?(?:video|post)|comment\s+(?:below|here)|leave\s+a\s+comment|turn\s+on\s+(?:the\s+)?notifications|share\s+(?:this\s+)?(?:video|post)|watch\s+more|for\s+more\s+videos)\b|لایک\s*(?:کنید|کنین|کن|بزنید|بزن|یادتون)|لایك\s*(?:کنید|کنین|کن|بزنید)|فالو\s*(?:کنید|کنین|کن|یادتون)|دنبال(?:\s*کنید|\s*کنین|\s*کن|\s*کردن)|عضو\s*(?:شوید|بشید|شو)|سابسکرایب|اشتراک\s*(?:بگذارید|کنید)|زنگوله\s*(?:را\s*)?(?:فعال|بزنید)|حمایت\s*(?:کنید|کنین|کن)|برای\s+(?:دیدن|تماشای)\s+(?:ویدئو|ویدیو|کلیپ).{0,50}(?:دنبال|فالو|عضو)|نظرت(?:ان|ون)\s*(?:را\s*)?(?:بنویسید|بگید)|نظر\s+خود\s+را\s+بنویسید|کامنت\s*(?:بگذارید|بدید|کنید)|پیج\s+را\s+فالو)/iu;

function normalizeSpaces(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u2060\uFE0E]/g, '')
    .replace(/ك/g, 'ک')
    .replace(/[يى]/g, 'ی')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPromotionalTail(value) {
  return String(value || '')
    .replace(/(?:[،؛|—–-]\s*)?(?:لطفاً|لطفا)?\s*(?:لایک|لایك|فالو|دنبال(?:\s*کردن|\s*کنید|\s*کنین)?|سابسکرایب|عضو\s*شوید|ما\s*را\s*دنبال\s*کنید|برای\s+ویدئوهای\s+بیشتر|(?:و\s*)?نظر\s+خود\s+را\s+بنویسید|نظرت(?:ان|ون)\s*(?:را\s*)?بنویسید|کامنت\s*(?:بگذارید|بدید|کنید)|(?:please\s+)?(?:like\s+(?:this\s+)?(?:video|post)|like\s+and\s+(?:subscribe|follow)|follow\s+(?:me|us|my|our|for\s+more)|subscribe(?:\s+(?:for\s+more|to\s+(?:my|our)\s+channel))?|share\s+(?:this\s+)?(?:video|post)|watch\s+more|comment\s+(?:below|here))).{0,220}$/iu, '')
    .trim();
}

function cleanFiloSourceTitle(value) {
  let title = normalizeSpaces(value)
    .replace(/^File:\s*/i, '')
    .replace(/^فایل:\s*/u, '')
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[^\s#]+/gu, ' ')
    .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(EMOJI_PATTERN, ' ')
    .replace(/\.(?:webm|mp4|mov|m4v|mkv|avi)(?=\s|$)/giu, ' ')
    .replace(/^[\s:—–|/-]+|[\s:—–|/-]+$/gu, '');
  title = stripPromotionalTail(title)
    .replace(/([!?؟،؛:,.…])\1+/gu, '$1')
    .replace(/\s+([،؛:,.!?؟])/gu, '$1')
    .replace(/[،؛:,.!?؟]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  return title;
}

function titleHasSubject(value) {
  const title = normalizeSpaces(value);
  if (title.length < 12) return false;
  const tokens = title.toLocaleLowerCase('fa-IR').match(/[a-z0-9\u0600-\u06ff]+/gu) || [];
  const substantive = tokens.filter(token =>
    token.length > 1 && !GENERIC_TITLE_TOKENS.has(token)
  );
  return substantive.length >= 2;
}

function stableIndex(seed, length) {
  let hash = 2166136261;
  for (const char of String(seed || 'filo')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % Math.max(1, length);
}

function relevantFiloEmoji(title, description = '', seed = '') {
  const text = (String(title || '') + ' ' + String(description || '')).toLocaleLowerCase('fa-IR');
  let pool = ['🎬', '🎥', '✨'];

  if (/spongebob|اسفنجی|pineapple|آناناس/u.test(text)) pool = ['🍍', '🧽', '🎬'];
  else if (/basketball|بسکتبال|دانک/u.test(text)) pool = ['🏀', '🏆', '🔥'];
  else if (/football|soccer|فوتبال|گل\s*زنی|دریبل/u.test(text)) pool = ['⚽', '🥅', '🏆'];
  else if (/sport|sports|ورزش|اسکیت|پارکور|ورزشکار|trick shot|شوت/u.test(text)) pool = ['🏆', '💪', '🎯'];
  else if (/piano|پیانو/u.test(text)) pool = ['🎹', '🎼', '🎵'];
  else if (/mother.?s?\s*day|روز\s*مادر/u.test(text)) pool = ['❤️', '🌷', '🎁'];
  else if (/music|song|singer|dance|آهنگ|موسیقی|نوازند|رقص|خوانند/u.test(text)) pool = ['🎵', '🎶', '🎤'];
  else if (/cat|cats|kitten|گربه/u.test(text)) pool = ['🐱', '🐾', '😹'];
  else if (/dog|dogs|puppy|سگ/u.test(text)) pool = ['🐶', '🐾', '🦴'];
  else if (/bird|parrot|پرنده|طوطی/u.test(text)) pool = ['🐦', '🪽', '🐾'];
  else if (/squirrel|سنجاب/u.test(text)) pool = ['🐿️', '🐾', '🌰'];
  else if (/animal|wildlife|حیوان|جانور/u.test(text)) pool = ['🐾', '🦊', '🌿'];
  else if (/recipe|cooking|food|kitchen|آشپزی|غذا|خوراک|خورشت|تهیه|پخت|دستور پخت/u.test(text)) pool = ['🍳', '🍲', '😋'];
  else if (/puzzle|quiz|riddle|معما|چیستان|سؤال|سوال|آزمون/u.test(text)) pool = ['🧩', '🧠', '❓'];
  else if (/science|experiment|آزمایش|علمی/u.test(text)) pool = ['🔬', '🧪', '💡'];
  else if (/technology|tech|robot|gadget|فناوری|تکنولوژی|ربات|هوش مصنوعی/u.test(text)) pool = ['🤖', '⚙️', '💡'];
  else if (/travel|tourism|سفر|گردشگر|ایرانگردی/u.test(text)) pool = ['✈️', '🗺️', '📍'];
  else if (/nature|landscape|forest|ocean|nature|طبیعت|جنگل|دریا|آبشار/u.test(text)) pool = ['🌿', '🌍', '🌊'];
  else if (/craft|woodwork|restoration|ساخت|نجاری|کاردستی|بازسازی/u.test(text)) pool = ['🛠️', '🎨', '✨'];
  else if (/prank|comedy|funny|humou?r|طنز|خنده|شوخی|سوتی|بامزه/u.test(text)) pool = ['😂', '🤣', '😅'];
  else if (/animation|cartoon|anime|انیمیشن|کارتون/u.test(text)) pool = ['🎬', '🍿', '🎨'];

  return pool[stableIndex(seed || title, pool.length)];
}

function truncateTitle(value, maxLength) {
  let title = normalizeSpaces(value);
  if (title.length <= maxLength) return title;
  const clipped = title.slice(0, maxLength);
  const boundary = clipped.lastIndexOf(' ');
  return (boundary >= 12 ? clipped.slice(0, boundary) : clipped).trim();
}

function buildFiloTitle(sourceTitle, sourceDescription = '', fallbackTitle = '', seed = '', maxLength = 80) {
  const source = cleanFiloSourceTitle(sourceTitle);
  const fallback = cleanFiloSourceTitle(fallbackTitle);
  const chosen = titleHasSubject(source) ? source : (titleHasSubject(fallback) ? fallback : '');
  if (!chosen) return '';

  const emoji = relevantFiloEmoji(source || chosen, sourceDescription, seed || sourceTitle || chosen);
  const availableTitleLength = Math.max(12, maxLength - emoji.length - 1);
  const compact = truncateTitle(chosen, availableTitleLength);
  if (!titleHasSubject(compact)) return '';
  return compact + ' ' + emoji;
}

function isPromotionalSentence(value) {
  const sentence = normalizeSpaces(value);
  return Boolean(sentence && PROMOTIONAL_SENTENCE.test(sentence));
}

function cleanFiloSourceDescription(value) {
  const raw = String(value || '').normalize('NFKC')
    .replace(/[\u200B-\u200F\u2060\uFE0E]/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r/g, '\n');
  const chunks = raw.split(/\n+/u)
    .flatMap(line => line.split(/(?<=[.!؟])\s+/u))
    .map(part => normalizeSpaces(part)
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/#[^\s#]+/gu, ' ')
      .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
      .replace(/\s+([،؛:,.!?؟])/gu, '$1')
      .trim())
    .filter(part => part && !isPromotionalSentence(part));

  const seen = new Set();
  return chunks.filter(part => {
    const key = normalizeSpaces(part).toLocaleLowerCase('fa-IR')
      .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join('\n').trim();
}

function appendFiloCallToAction(value, fallbackTitle = '') {
  const raw = String(value || '').normalize('NFKC').replace(/\r/g, '\n');
  const chunks = raw.split(/\n+/u).flatMap(line => line.split(/(?<=[.!؟])\s+/u))
    .map(normalizeSpaces)
    .filter(part => part && !isPromotionalSentence(part));
  const seen = new Set();
  const body = chunks.filter(part => {
    const key = normalizeSpaces(part).toLocaleLowerCase('fa-IR');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join('\n').trim();
  const fallback = cleanFiloSourceTitle(fallbackTitle);
  const description = body || (fallback
    ? 'عنوان ویدئوی مرجع: ' + fallback + '.'
    : 'توضیحات تکمیلی در اطلاعات منبع ثبت نشده است.');
  return description + '\n\n' + FILO_CALL_TO_ACTION;
}

module.exports = {
  FILO_CALL_TO_ACTION,
  cleanFiloSourceTitle,
  cleanFiloSourceDescription,
  relevantFiloEmoji,
  buildFiloTitle,
  isPromotionalSentence,
  appendFiloCallToAction
};
