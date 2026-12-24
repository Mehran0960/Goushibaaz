'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { buildFormModel, normalizeMetadata } = require('./filo_card_apply_pilot.cjs');
const { evaluatePublicationCadence } = require('./filo_publication_cadence.cjs');

const BASE = 'https://ifilo.net';
const CODE_PATTERN = /^[A-Za-z0-9_-]{5,40}$/;
const STATE_PATH = path.join(__dirname, '..', 'state', 'filo-playlist-assignments.json');
const LEDGER_PATH = path.join(__dirname, '..', 'state', 'filo-native-republished.json');
const EXTERNAL_LEDGER_PATH = path.join(__dirname, '..', 'state', 'filo-published.json');
const ROW_COUNT = 24;
const MAX_ACCOUNT_PAGES = 400;
const FALLBACK_PLAYLIST = 'متفرقه';
const ASSIGNMENTS_PER_RUN = 40;
const PUBLICATION_DUE_LEAD_MS = 60 * 1000;
// Native publisher jobs have a 60-minute timeout. A queued run with no jobs for 2h is stale,
// but every in-progress run (and every queued run with an invalid/future timestamp) remains blocking.
const STALE_QUEUED_PUBLISHER_RUN_MS = 2 * 60 * 60 * 1000;

const PLAYLIST_RULES = [
  { name: 'نوستالژی', terms: ['نوستالژی', 'نوستالژیک', 'قدیمی های خاطره انگیز', 'خاطرات کودکی', 'یادش بخیر', 'دهه شصت', 'دهه هفتاد', 'دهه هشتاد', 'کودکی ما', 'nostalgia', 'retro'] },
  { name: 'سیاسی', terms: ['سیاسی', 'سیاست', 'انتخابات', 'رئیس جمهور', 'رییس جمهور', 'مجلس', 'دولت', 'وزیر', 'نماینده مجلس', 'رهبر', 'تحریم سیاسی', 'politic', 'election', 'president'] },
  { name: 'مذهبی', terms: ['مذهبی', 'قرآن', 'قران', 'نماز', 'دعا', 'روضه', 'مداحی', 'مداح', 'امام حسین', 'امام رضا', 'اهل بیت', 'حرم امام', 'حرم مطهر', 'حرم حضرت', 'مسجد', 'اذان', 'ماه رمضان', 'محرم', 'religious', 'quran'] },
  { name: 'تعقیب و گریز', terms: ['تعقیب و گریز', 'تعقیب', 'گریز', 'فرار از پلیس', 'تعقیب خودرو', 'پلیس دنبال', 'car chase', 'chase scene'] },
  { name: 'کنترل نامحسوس', terms: ['کنترل نامحسوس', 'پلیس راهور', 'دوربین ثبت تخلف', 'جریمه رانندگی', 'تخلف رانندگی', 'توقیف خودرو', 'undercover police'] },
  { name: 'دوربین مخفی', terms: ['دوربین مخفی', 'شوخی مخفی', 'سرکار گذاشتن', 'واکنش مردم به شوخی', 'hidden camera', 'hidden-camera', 'prank'] },
  { name: 'ترسناک', terms: ['ترسناک', 'وحشتناک', 'وحشت', 'جن و روح', 'ماورایی', 'زامبی', 'هالووین ترسناک', 'horror', 'scary', 'ghost'] },
  { name: 'کشتی - کشتی', terms: ['کشتی گیر', 'کشتی\u200cگیر', 'کشتی گیری', 'کشتی\u200cگیری', 'کشتی قهرمانی', 'کشتی آزاد', 'کشتی فرنگی', 'wrestling', 'wwe'] },
  { name: 'ورزشی', terms: ['فوتبال', 'والیبال', 'بسکتبال', 'تنیس', 'ورزش', 'ورزشی', 'مسابقه ورزشی', 'گل زیبای', 'گلزنی', 'فوتبالی', 'پرسپولیس', 'استقلال', 'تیم ملی', 'المپیک', 'mma', 'ufc', 'sport', 'football', 'volleyball', 'basketball'] },
  { name: 'حیوانات', terms: ['حیوان', 'حیوانات', 'گربه', 'سگ', 'سگها', 'سگ ها', 'توله', 'بچه گربه', 'اسب', 'پرنده', 'طوطی', 'خرگوش', 'حیات وحش', 'دامپزشک', 'cat', 'dog', 'animal', 'pet', 'wildlife'] },
  { name: 'وسیله نقلیه', terms: ['خودرو', 'ماشین', 'اتومبیل', 'موتور سیکلت', 'موتورسیکلت', 'موتورسواری', 'رانندگی', 'ماشین سنگین', 'کامیون', 'اتوبوس', 'قطار', 'هواپیما', 'قایق', 'ناو', 'کشتی باری', 'car', 'motorcycle', 'vehicle', 'truck', 'airplane'] },
  { name: 'مناسبتی', terms: ['روز پدر', 'روز مادر', 'روز مرد', 'روز زن', 'تولد', 'تبریک', 'سالگرد', 'نوروز', 'شب یلدا', 'یلدا', 'عید', 'ولنتاین', 'روز معلم', 'روز دانشجو', 'مناسبت', 'جشن ملی', 'تبریک سال نو', 'happy birthday', 'anniversary', 'holiday'] },
  { name: 'سلامت و زیبایی', terms: ['سلامت', 'زیبایی', 'آرایش', 'میکاپ', 'پوست', 'موها', 'ماسک صورت', 'مراقبت پوست', 'تناسب اندام', 'بدنسازی', 'ورزش درمانی', 'پزشکی', 'دندانپزشکی', 'health', 'beauty', 'makeup', 'skincare', 'fitness'] },
  { name: 'اخبار', terms: ['خبر فوری', 'اخبار', 'خبرگزاری', 'گزارش خبری', 'آخرین خبر', 'خبر امروز', 'خبر داغ', 'news', 'breaking news'] },
  { name: 'اقتصادی', terms: ['اقتصاد', 'اقتصادی', 'تورم', 'قیمت دلار', 'قیمت طلا', 'نرخ ارز', 'بازار طلا', 'بازار ارز', 'بازار خودرو', 'گرانی', 'رکود', 'شاخص بورس', 'بورس', 'سکه', 'نفت', 'اقتصاد جهان', 'economic', 'economy', 'inflation', 'exchange rate'] },
  { name: 'مالی - مالی', terms: ['مدیریت مالی', 'سواد مالی', 'پس انداز', 'پس\u200cانداز', 'سرمایه گذاری', 'سرمایه\u200cگذاری', 'درآمد', 'بودجه بندی', 'بودجه\u200cبندی', 'حساب بانکی', 'بانکداری', 'وام', 'قسط', 'بیمه', 'financial literacy', 'personal finance', 'saving money', 'investment'] },
  { name: 'موسیقی', terms: ['آهنگ', 'موزیک', 'موسیقی', 'ترانه', 'خواننده', 'خوانندگی', 'نوازندگی', 'اجرای ساز', 'ساز می نوازد', 'ساز می\u200cنوازد', 'ریمیکس', 'کنسرت', 'موزیک ویدیو', 'کلیپ آهنگ', 'آواز', 'ملودی', 'پیانو', 'گیتار', 'ویولن', 'دف نوازی', 'music', 'song', 'singer', 'cover song', 'instrumental', 'remix', 'concert'] },
  { name: 'عاشقانه', terms: ['عاشقانه', 'عشق', 'دوستت دارم', 'دلتنگی', 'دلتنگتم', 'دلتنگ', 'عاشقتم', 'رمانتیک', 'دلبر', 'عاشق', 'عشق واقعی', 'romantic', 'love story'] },
  { name: 'هنرمندان', terms: ['هنرمند', 'بازیگر', 'خواننده معروف', 'کارگردان', 'کمدین معروف', 'مصاحبه با', 'گفتگو با', 'گفت و گو با', 'زندگینامه', 'بیوگرافی', 'سلبریتی', 'چهره معروف', 'هنرمندان', 'artist', 'actor', 'actress', 'celebrity', 'interview'] },
  { name: 'بازی بازی', terms: ['بازی', 'گیم', 'گیم پلی', 'گیم\u200cپلی', 'گیمر', 'بازی موبایل', 'بازی کامپیوتری', 'چالش بازی', 'مسابقه بازی', 'بازی فکری', 'بازی گروهی', 'gameplay', 'gaming', 'video game'] },
  { name: 'طنز و سرگرمی', terms: ['طنز', 'کمدی', 'خنده', 'بامزه', 'شوخی', 'لطیفه', 'استندآپ', 'دابسمش', 'طنزآمیز', 'funny', 'comedy', 'humor', 'humour', 'entertainment'] },
  { name: 'آموزشی', terms: ['آموزش', 'آموزشی', 'یاد بگیریم', 'یاد بگیرید', 'یادگیری', 'درس', 'مدرسه', 'زبان انگلیسی', 'زبان آموزی', 'نحوه ساخت', 'چگونه بسازیم', 'چطور انجام', 'راهنمای', 'آموزش آشپزی', 'tutorial', 'how to', 'lesson', 'learn', 'instruction'] },
  { name: 'فیلم و سریال', terms: ['فیلم', 'سریال', 'قسمت جدید', 'قسمت اول', 'قسمت دوم', 'سکانس', 'انیمیشن', 'کارتون', 'انیمه', 'کلیپ سینمایی', 'سینمایی', 'مستند', 'فیلم کوتاه', 'سریالی', 'movie', 'series', 'anime', 'cartoon', 'animation', 'documentary'] },
  { name: 'علم و فناوری', terms: ['هوش مصنوعی', 'هوش مصنوعی', 'فناوری', 'تکنولوژی', 'علمی', 'اختراع', 'ربات', 'رباتیک', 'کامپیوتر', 'موبایل', 'گوشی هوشمند', 'اپلیکیشن', 'نرم افزار', 'اینترنت', 'دیجیتال', 'هوش مصنوعی مولد', 'artificial intelligence', 'technology', 'science', 'robot', 'software', 'smartphone'] },
  { name: 'ترفندهای کاربردی', terms: ['ترفند', 'ترفندهای', 'ترفند کاربردی', 'راهکار ساده', 'ترفند خانه', 'ترفند آشپزخانه', 'نکته کاربردی', 'روش کاربردی', 'سریع و آسان', 'خلاقانه ترین روش', 'life hack', 'useful tip', 'quick tip', 'hack'] },
  { name: 'خلاقیت', terms: ['خلاقیت', 'خلاقانه', 'کاردستی', 'دست ساز', 'دست\u200cساز', 'ساختنی', 'ایده هنری', 'نقاشی', 'طراحی', 'مجسمه سازی', 'مجسمه\u200cسازی', 'بافتنی', 'قلاب بافی', 'قلاب\u200cبافی', 'نجاری هنری', 'دکوراسیون دست ساز', 'creative', 'craft', 'diy', 'handmade', 'artwork'] },
  { name: 'کتاب صوتی', terms: ['کتاب صوتی', 'کتاب گویا', 'داستان صوتی', 'قصه صوتی', 'کتابخوانی', 'داستان خوانی', 'داستان\u200cخوانی', 'audiobook', 'audio book', 'story narration'] },
  { name: 'اجتماعی و فرهنگی', terms: ['اجتماعی', 'فرهنگی', 'فرهنگ ایرانی', 'آداب و رسوم', 'سنت ایرانی', 'جامعه', 'خانواده ایرانی', 'مسائل اجتماعی', 'رفتار اجتماعی', 'سبک زندگی', 'مردم ایران', 'جامعه شناسی', 'جامعه\u200cشناسی', 'social', 'culture', 'cultural', 'lifestyle'] },
  { name: 'اطلاع رسانی', terms: ['اطلاع رسانی', 'اطلاع\u200cرسانی', 'اطلاعیه', 'اعلام شد', 'اعلامیه', 'راهنمای عمومی', 'اطلاعیه عمومی', 'اطلاعیه مهم', 'اطلاعیه رسمی', 'public notice', 'announcement'] }
];

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[\u200c\u200f\u202a-\u202e]/g, ' ')
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const VIDEO_GAME_PLAYLIST_PATTERN = /(?:\bgta(?:\s*(?:v|5))?\b|grand theft auto|جی\s*تی\s*ای(?:\s*(?:وی|۵|5))?|minecraft|ماین.?کرفت|roblox|fortnite|free\s*fire|call\s*of\s*duty|gameplay|video games?|گیم[\s‌-]*پلی|بازی[\s‌-]*(?:کامپیوتری|ویدئویی|رایانه.?ای))/iu;

function classifyPlaylist(input) {
  const text = normalizeText(input);
  if (!text) return FALLBACK_PLAYLIST;
  if (VIDEO_GAME_PLAYLIST_PATTERN.test(text)) return 'بازی بازی';
  for (const rule of PLAYLIST_RULES) {
    if (rule.terms.some(term => text.includes(normalizeText(term)))) return rule.name;
  }
  return FALLBACK_PLAYLIST;
}

function parseRelativeCreateDate(value, nowMs = Date.now()) {
  const text = normalizeText(value);
  if (!text) return null;
  const exact = Date.parse(text);
  if (Number.isFinite(exact)) return exact;
  if (text.includes('دیروز')) return nowMs - 24 * 60 * 60 * 1000;
  if (text.includes('امروز') || text.includes('همین الان')) return nowMs;
  const match = text.match(/(\d+(?:\.\d+)?)\s*(ثانیه|دقیقه|ساعت|روز|هفته|ماه|سال)/);
  if (!match) {
    if (text.includes('نیم ساعت')) return nowMs - 30 * 60 * 1000;
    if (text.includes('چند روز')) return nowMs - 3 * 24 * 60 * 60 * 1000;
    return null;
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const factors = {
    'ثانیه': 1000,
    'دقیقه': 60 * 1000,
    'ساعت': 60 * 60 * 1000,
    'روز': 24 * 60 * 60 * 1000,
    'هفته': 7 * 24 * 60 * 60 * 1000,
    'ماه': 30 * 24 * 60 * 60 * 1000,
    'سال': 365 * 24 * 60 * 60 * 1000
  };
  return nowMs - amount * factors[unit];
}

function validCode(value) {
  const code = String(value || '').trim();
  return CODE_PATTERN.test(code) ? code : '';
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function evaluatePlaylistPublicationWindow({ nativePosts = [], externalPosts = [], now = Date.now(), leadMs = PUBLICATION_DUE_LEAD_MS } = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const cadence = evaluatePublicationCadence({ nativePosts, externalPosts, now: nowMs });
  const nextAllowedMs = Date.parse(cadence.nextAllowedAt || '');
  const remainingMs = Number.isFinite(nextAllowedMs) ? nextAllowedMs - nowMs : null;
  const missingNextWindow = !cadence.allowed && !Number.isFinite(nextAllowedMs);
  const pause = missingNextWindow || (!cadence.allowed && remainingMs <= Math.max(0, Number(leadMs) || 0));
  return {
    pause,
    reason: missingNextWindow ? 'publication_schedule_unknown'
      : pause ? 'publication_due_approaching'
        : cadence.allowed ? 'publication_window_open' : 'publication_not_due_yet',
    nextAllowedAt: cadence.nextAllowedAt,
    remainingMs,
    cadence
  };
}

function getPublicationWindowState({ now = Date.now(), leadMs = PUBLICATION_DUE_LEAD_MS } = {}) {
  const nativeState = readJson(LEDGER_PATH, { posts: [] });
  const externalState = readJson(EXTERNAL_LEDGER_PATH, { posts: [] });
  if (!nativeState || !Array.isArray(nativeState.posts) || !externalState || !Array.isArray(externalState.posts)) {
    throw new Error('publication_cadence_state_invalid');
  }
  return evaluatePlaylistPublicationWindow({ nativePosts: nativeState.posts, externalPosts: externalState.posts, now, leadMs });
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = filePath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, filePath);
}

function createInitialState(nowIso) {
  return {
    schemaVersion: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
    ledgerSeeded: false,
    inventoryComplete: false,
    accountScan: {
      pagesScanned: 0,
      totalRows: 0,
      completedAt: null
    },
    videos: [],
    lastRun: null
  };
}

function loadState() {
  const state = readJson(STATE_PATH, null);
  if (!state) return createInitialState(new Date().toISOString());
  if (state.schemaVersion !== 1 || !Array.isArray(state.videos)) {
    throw new Error('filo_playlist_state_schema_invalid');
  }
  return state;
}

function mergeCandidate(state, incoming, nowMs = Date.now()) {
  const code = validCode(incoming && incoming.code);
  if (!code) return false;
  const title = String(incoming.title || '').trim().slice(0, 240);
  const description = String(incoming.description || '').trim().slice(0, 1400);
  const sourceTitle = String(incoming.sourceTitle || '').trim().slice(0, 240);
  const sourceDescription = String(incoming.sourceDescription || '').trim().slice(0, 1400);
  const submittedAt = String(incoming.submittedAt || '').trim();
  const createdAtRaw = String(incoming.createdAtRaw || '').trim().slice(0, 100);
  const parsedSubmittedAt = Date.parse(submittedAt);
  const relativeMs = parseRelativeCreateDate(createdAtRaw, nowMs);
  const fallbackOrder = Number.isFinite(Number(incoming.sourceOrder)) ? Number(incoming.sourceOrder) : 0;
  const priorityMs = Number.isFinite(parsedSubmittedAt) ? parsedSubmittedAt
    : Number.isFinite(Number(incoming.priorityMs)) ? Number(incoming.priorityMs)
      : relativeMs !== null ? relativeMs : nowMs - fallbackOrder * 1000;
  const existing = state.videos.find(item => item && item.code === code);
  if (existing) {
    if (!existing.title && title) existing.title = title;
    if ((!existing.description || existing.description.length < description.length) && description) existing.description = description;
    if (sourceTitle) existing.sourceTitle = sourceTitle;
    if (sourceDescription && (!existing.sourceDescription || existing.sourceDescription.length < sourceDescription.length)) {
      existing.sourceDescription = sourceDescription;
    }
    if (!existing.submittedAt && submittedAt) existing.submittedAt = submittedAt;
    if (!existing.createdAtRaw && createdAtRaw) existing.createdAtRaw = createdAtRaw;
    if (!Number.isFinite(Number(existing.priorityMs)) || (Number.isFinite(parsedSubmittedAt) && parsedSubmittedAt > Number(existing.priorityMs))) {
      existing.priorityMs = priorityMs;
    }
    if (!Array.isArray(existing.sources)) existing.sources = [];
    if (incoming.source && !existing.sources.includes(incoming.source)) existing.sources.push(incoming.source);
    if (incoming.source === 'native-ledger' && existing.status === 'assigned' &&
        existing.playlistName === 'حیوانات' && sourceTitle &&
        classifyPlaylist(sourceTitle + '\n' + sourceDescription) === 'بازی بازی') {
      existing.status = 'retry';
      existing.nextAttemptAt = null;
      existing.lastError = 'source_metadata_topic_reclassification';
    }
    return false;
  }
  state.videos.push({
    code,
    title,
    description,
    sourceTitle,
    sourceDescription,
    submittedAt,
    createdAtRaw,
    priorityMs,
    sourceOrder: Number.isFinite(Number(incoming.sourceOrder)) ? Number(incoming.sourceOrder) : null,
    sources: incoming.source ? [incoming.source] : [],
    status: 'pending',
    attempts: 0,
    nextAttemptAt: null,
    playlistName: null,
    playlistId: null,
    lastError: null,
    processedAt: null
  });
  return true;
}

function seedFromLedger(state, ledger) {
  const posts = Array.isArray(ledger && ledger.posts) ? ledger.posts : [];
  let added = 0;
  for (const post of posts) {
    if (!post || post.status !== 'public_verified') continue;
    const code = validCode(post.newVideoCode || post.publicUrl);
    if (!code) continue;
    const changed = mergeCandidate(state, {
      code,
      title: post.repostTitle || post.sourceTitle || '',
      description: post.repostDescription || '',
      sourceTitle: post.sourceTitle || '',
      sourceDescription: post.sourceDescription || '',
      submittedAt: post.submittedAt || post.publishedAt || '',
      source: 'native-ledger'
    });
    if (changed) added += 1;
  }
  state.ledgerSeeded = true;
  return added;
}

function extractAccountItems(payload) {
  if (Array.isArray(payload && payload.items)) return payload.items;
  if (payload && payload.data && Array.isArray(payload.data.items)) return payload.data.items;
  return [];
}

function hasMorePages(payload) {
  const value = payload && (payload.has_more_load ?? (payload.data && payload.data.has_more_load));
  return value === true || value === 1 || value === '1';
}

function extractPlaylists(payload) {
  const rows = Array.isArray(payload) ? payload
    : Array.isArray(payload && payload.data) ? payload.data
      : Array.isArray(payload && payload.items) ? payload.items
        : [];
  return rows.map(row => ({
    id: String(row && (row.i ?? row.id ?? row.playlist_id ?? row.playlistId) || '').trim(),
    name: String(row && (row.t ?? row.name ?? row.title ?? row.playlist_name) || '').trim()
  })).filter(item => item.id && item.name);
}

function createPlaylistIndex(playlists) {
  const index = new Map();
  for (const playlist of playlists) index.set(normalizeText(playlist.name), playlist);
  if (!index.has(normalizeText(FALLBACK_PLAYLIST))) throw new Error('filo_playlist_fallback_missing');
  return index;
}

function getPlaylistByName(index, name) {
  const key = normalizeText(name);
  const selected = index.get(key) || index.get(normalizeText(FALLBACK_PLAYLIST));
  if (!selected) throw new Error('filo_playlist_target_not_found');
  return selected;
}

function extractAccountVideo(row, page, index, nowMs) {
  return {
    code: validCode(row && (row.video_code || row.videoCode)),
    title: String(row && row.title || '').trim(),
    description: String(row && (row.message || row.description) || '').trim(),
    createdAtRaw: String(row && (row.create_date || row.create_time) || '').trim(),
    sourceOrder: (page - 1) * ROW_COUNT + index,
    source: 'filo-account'
  };
}

async function parseResponse(response, label) {
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(label + '_invalid_json_http_' + response.status());
  }
  if (!response.ok) throw new Error(label + '_http_' + response.status());
  return payload;
}

async function fetchAccountPage(request, pageNumber) {
  const response = await request.post(BASE + '/api/v1/my/videos', {
    data: { status: 1, page: pageNumber, rowCount: ROW_COUNT, title: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  const payload = await parseResponse(response, 'filo_account_video_list');
  const items = extractAccountItems(payload);
  return { payload, items, hasMore: hasMorePages(payload) };
}

async function discoverAccountInventory(request, state) {
  let totalRows = 0;
  let pagesScanned = 0;
  let added = 0;
  const fingerprints = new Set();
  for (let pageNumber = 1; pageNumber <= MAX_ACCOUNT_PAGES; pageNumber += 1) {
    const page = await fetchAccountPage(request, pageNumber);
    pagesScanned += 1;
    totalRows += page.items.length;
    const codes = [];
    page.items.forEach((row, index) => {
      const candidate = extractAccountVideo(row, pageNumber, index, Date.now());
      if (candidate.code) {
        codes.push(candidate.code);
        if (mergeCandidate(state, candidate)) added += 1;
      }
    });
    const fingerprint = codes.join(',');
    if (fingerprints.has(fingerprint) && page.hasMore) {
      throw new Error('filo_account_pagination_repeated_page_' + pageNumber);
    }
    fingerprints.add(fingerprint);
    if (!page.hasMore) {
      state.inventoryComplete = true;
      state.accountScan = {
        pagesScanned,
        totalRows,
        completedAt: new Date().toISOString()
      };
      return { pagesScanned, totalRows, added, complete: true };
    }
    if (!page.items.length) throw new Error('filo_account_pagination_empty_page_' + pageNumber);
  }
  throw new Error('filo_account_pagination_limit_reached');
}

async function syncLatestAccountPage(request, state) {
  const page = await fetchAccountPage(request, 1);
  let added = 0;
  page.items.forEach((row, index) => {
    const candidate = extractAccountVideo(row, 1, index, Date.now());
    if (candidate.code && mergeCandidate(state, candidate)) added += 1;
  });
  return { pageRows: page.items.length, hasMore: page.hasMore, added };
}

async function listPlaylists(request) {
  const response = await request.post(BASE + '/api/v1/playlist/get-my-list', {
    data: {},
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  const payload = await parseResponse(response, 'filo_playlist_list');
  const playlists = extractPlaylists(payload);
  if (!playlists.length) throw new Error('filo_playlist_list_empty');
  return playlists;
}

async function readEditModel(request, videoCode) {
  const response = await request.post(BASE + '/api/v1/video/edit', {
    data: { c: videoCode, id: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  const body = await parseResponse(response, 'filo_edit_read');
  if (!body.video || typeof body.video !== 'object') throw new Error('filo_edit_video_missing');
  const actualCode = String(body.video.video_code || body.video.videoCode || '');
  if (actualCode !== videoCode) throw new Error('filo_edit_video_identity_mismatch');
  return { body, video: body.video, model: buildFormModel(body.video, body.isRepublish) };
}

async function writeEditModel(request, model) {
  const response = await request.put(BASE + '/api/v1/video/edit', {
    data: model,
    headers: { Accept: 'application/json' },
    timeout: 25000
  });
  const body = await parseResponse(response, 'filo_edit_write');
  if (body.s !== true && body.s !== 1) {
    const status = typeof response.status === 'function' ? response.status() : Number(response.status || 0);
    const rawCode = body.error_code ?? body.code ?? body.e ?? body.error ?? body.reason ?? body.message ?? body.msg ?? '';
    const safeCode = String(rawCode || '').replace(/[^a-zA-Z0-9_.:-]/gu, '').slice(0, 80);
    throw new Error('filo_edit_write_rejected_http_' + status + (safeCode ? '_' + safeCode : ''));
  }
  return body;
}

function metadataWithoutPlaylist(model) {
  const metadata = normalizeMetadata(model);
  delete metadata.playlist_id;
  return metadata;
}

function isBlockingPublisherRun(run, nowMs = Date.now(), staleQueuedRunMs = STALE_QUEUED_PUBLISHER_RUN_MS) {
  if (!run || typeof run !== 'object') return false;
  if (run.status === 'in_progress') return true;
  if (run.status !== 'queued') return false;
  const createdAt = Date.parse(run.created_at || '');
  if (!Number.isFinite(createdAt)) return true;
  const ageMs = Number(nowMs) - createdAt;
  if (!Number.isFinite(ageMs) || ageMs < 0) return true;
  return ageMs <= Math.max(60_000, Number(staleQueuedRunMs) || STALE_QUEUED_PUBLISHER_RUN_MS);
}

async function assertPublisherIdle() {
  const token = String(process.env.GITHUB_TOKEN || '').trim();
  const repository = String(process.env.GITHUB_REPOSITORY || '').trim();
  if (!token || !repository) throw new Error('github_activity_guard_credentials_missing');
  const active = [];
  const staleQueued = [];
  const checkedAt = Date.now();
  for (const status of ['queued', 'in_progress']) {
    const url = 'https://api.github.com/repos/' + repository +
      '/actions/workflows/filo-native-republish.yml/runs?status=' + status + '&per_page=100';
    const response = await fetch(url, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('github_publisher_activity_http_' + response.status());
    const body = await response.json();
    for (const run of body.workflow_runs || []) {
      if (!run || !['queued', 'in_progress'].includes(run.status)) continue;
      const entry = { id: run.id, status: run.status, createdAt: run.created_at || null };
      if (isBlockingPublisherRun(run, checkedAt)) active.push(entry);
      else if (run.status === 'queued') staleQueued.push(entry);
    }
  }
  console.log('FILO_PLAYLIST_PUBLISHER_GUARD ' + JSON.stringify({
    checkedAt: new Date(checkedAt).toISOString(),
    activePublisherRuns: active,
    ignoredStaleQueuedRuns: staleQueued
  }));
  return active;
}

function isPublisherActiveError(error) {
  return String(error && error.message || '') === 'publisher_active';
}

async function requirePublisherIdle() {
  const active = await assertPublisherIdle();
  if (active.length) {
    const error = new Error('publisher_active');
    error.activeRuns = active;
    throw error;
  }
  return active;
}

function isPublicationDueError(error) {
  return String(error && error.message || '') === 'publication_due_window';
}

async function requirePlaylistWriteWindow() {
  await requirePublisherIdle();
  const window = getPublicationWindowState();
  console.log('FILO_PLAYLIST_PUBLICATION_GUARD ' + JSON.stringify({
    checkedAt: new Date().toISOString(), pause: window.pause, reason: window.reason,
    nextAllowedAt: window.nextAllowedAt, remainingMs: window.remainingMs,
    rolling24hCount: window.cadence.todayCount, maxDaily: window.cadence.maxDaily,
    lastOperationAt: window.cadence.lastOperationAt
  }));
  if (window.pause) {
    const error = new Error('publication_due_window');
    error.publicationWindow = window;
    throw error;
  }
  return window;
}

function selectNextCandidate(state, nowMs = Date.now()) {
  return state.videos
    .filter(video => video && (
      video.status === 'pending' ||
      (video.status === 'retry' && (!video.nextAttemptAt || Date.parse(video.nextAttemptAt) <= nowMs))
    ))
    .sort((a, b) => {
      const aPriority = Number(a.priorityMs) || 0;
      const bPriority = Number(b.priorityMs) || 0;
      if (aPriority !== bPriority) return bPriority - aPriority;
      return String(a.code).localeCompare(String(b.code));
    })[0] || null;
}

function recordRun(state, result) {
  const nowIso = new Date().toISOString();
  state.updatedAt = nowIso;
  state.lastRun = { at: nowIso, ...result };
}

function setCandidateResult(candidate, status, details = {}) {
  candidate.status = status;
  candidate.lastError = details.error ? String(details.error).slice(0, 400) : null;
  candidate.playlistName = details.playlistName || candidate.playlistName || null;
  candidate.playlistId = details.playlistId || candidate.playlistId || null;
  candidate.processedAt = details.processedAt || new Date().toISOString();
  candidate.nextAttemptAt = details.nextAttemptAt || null;
  if (details.attempts !== undefined) candidate.attempts = details.attempts;
}

async function applyToOneVideo(request, candidate, playlistIndex, beforeWrite = null) {
  const current = await readEditModel(request, candidate.code);
  const video = current.video;
  if (Number(video.status_id) !== 1) {
    return { status: 'skipped', reason: 'video_not_public', videoTitle: String(video.title || '') };
  }
  if (current.body.isLockEdit === true) {
    return { status: 'skipped', reason: 'video_edit_locked', videoTitle: String(video.title || '') };
  }
  const title = String(video.title || '').trim();
  if (!title) return { status: 'skipped', reason: 'video_title_missing' };
  const description = String(video.description || video.message || '').trim();
  const sourceEvidence = [candidate.sourceTitle, candidate.sourceDescription, title, description]
    .filter(Boolean).join('\n');
  const playlistName = classifyPlaylist(sourceEvidence);
  const target = getPlaylistByName(playlistIndex, playlistName);
  const currentPlaylistId = String(current.model.playlist_id ?? 0);
  if (currentPlaylistId === target.id) {
    return {
      status: 'already_correct',
      playlistName: target.name,
      playlistId: target.id,
      videoTitle: title
    };
  }

  const before = current.model;
  const updated = { ...before, playlist_id: Number(target.id), jost_save_cards: false };
  // Recheck immediately after the read and just before the only playlist write.
  if (typeof beforeWrite === 'function') await beforeWrite();
  await writeEditModel(request, updated);

  try {
    const verified = await readEditModel(request, candidate.code);
    if (String(verified.model.playlist_id ?? 0) !== target.id) {
      throw new Error('playlist_id_verification_mismatch');
    }
    assert.deepStrictEqual(
      metadataWithoutPlaylist(verified.model),
      metadataWithoutPlaylist(before),
      'non_playlist_metadata_changed'
    );
    assert.deepStrictEqual(verified.model.cards, before.cards, 'existing_cards_changed');
    return {
      status: 'assigned',
      playlistName: target.name,
      playlistId: target.id,
      videoTitle: title
    };
  } catch (verificationError) {
    const rollback = { ...before, jost_save_cards: false };
    try {
      await writeEditModel(request, rollback);
      const restored = await readEditModel(request, candidate.code);
      if (String(restored.model.playlist_id ?? 0) !== currentPlaylistId) {
        throw new Error('playlist_rollback_verification_mismatch');
      }
      assert.deepStrictEqual(metadataWithoutPlaylist(restored.model), metadataWithoutPlaylist(before));
      assert.deepStrictEqual(restored.model.cards, before.cards);
      throw new Error('playlist_verify_failed_original_restored:' + verificationError.message);
    } catch (rollbackError) {
      if (String(rollbackError.message || '').startsWith('playlist_verify_failed_original_restored:')) {
        throw rollbackError;
      }
      throw new Error('CRITICAL_PLAYLIST_ROLLBACK_FAILED:' + rollbackError.message);
    }
  }
}

async function main() {
  const username = String(process.env.FILO_USER || '').trim();
  const password = String(process.env.FILO_PASS || '').trim();
  if (!username || !password) throw new Error('filo_credentials_missing');

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    locale: 'fa-IR',
    viewport: { width: 1365, height: 1000 }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  let state = null;
  let candidate = null;
  let report = {
    result: 'started',
    inventoryComplete: false,
    accountPagesScanned: 0,
    accountRowsSeen: 0,
    discoveredCandidates: 0,
    queuedBefore: 0,
    queuedAfter: 0,
    assignedThisRun: 0,
    alreadyCorrectThisRun: 0,
    skippedThisRun: 0
  };

  try {
    state = loadState();
    const ledger = readJson(LEDGER_PATH, null);
    if (!state.ledgerSeeded && !ledger) throw new Error('filo_native_ledger_missing');
    if (ledger && Array.isArray(ledger.posts)) seedFromLedger(state, ledger);
    report.queuedBefore = state.videos.filter(item => ['pending', 'retry'].includes(item.status)).length;
    report.queuedAfter = report.queuedBefore;
    const activePublisherRuns = await assertPublisherIdle();
    if (activePublisherRuns.length) {
      report.result = 'skipped_publisher_active';
      report.activePublisherRuns = activePublisherRuns;
      recordRun(state, report);
      writeJsonAtomic(STATE_PATH, state);
      console.log('FILO_PLAYLIST_ASSIGNMENT ' + JSON.stringify(report));
      return;
    }
    const initialPublicationWindow = getPublicationWindowState();
    report.publicationWindow = initialPublicationWindow;
    if (initialPublicationWindow.pause) {
      report.result = 'paused_publication_due';
      report.resumeAt = initialPublicationWindow.nextAllowedAt;
      report.publicationPauseReason = initialPublicationWindow.reason;
      recordRun(state, report);
      writeJsonAtomic(STATE_PATH, state);
      console.log('FILO_PLAYLIST_ASSIGNMENT ' + JSON.stringify(report));
      return;
    }
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('filo_login_not_verified');

    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const endpoint = new URL(request.url()).pathname;
      const readPost = method === 'POST' && [
        '/api/v1/video/edit',
        '/api/v1/playlist/get-my-list',
        '/api/v1/my/videos'
      ].includes(endpoint);
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) {
        await route.continue();
      } else {
        await route.abort('blockedbyclient');
      }
    });

    const beforeCount = state.videos.length;
    let discovery;
    if (!state.inventoryComplete) {
      discovery = await discoverAccountInventory(page.request, state);
      report.accountPagesScanned = discovery.pagesScanned;
      report.accountRowsSeen = discovery.totalRows;
      report.inventoryComplete = discovery.complete;
    } else {
      discovery = await syncLatestAccountPage(page.request, state);
      report.accountPagesScanned = 1;
      report.accountRowsSeen = discovery.pageRows;
      report.inventoryComplete = true;
    }

    const playlists = await listPlaylists(page.request);
    const playlistIndex = createPlaylistIndex(playlists);
    report.playlistCount = playlists.length;
    report.discoveredCandidates = state.videos.length - beforeCount;
    report.queuedBefore = state.videos.filter(item => ['pending', 'retry'].includes(item.status)).length;

    const mode = String(process.env.PLAYLIST_ASSIGN_MODE || 'run').trim();
    if (mode === 'audit_only') {
      report.result = 'audit_only';
      report.queuedAfter = report.queuedBefore;
      recordRun(state, report);
      writeJsonAtomic(STATE_PATH, state);
      console.log('FILO_PLAYLIST_ASSIGNMENT ' + JSON.stringify(report));
      return;
    }

    let completed = 0;
    while (completed < ASSIGNMENTS_PER_RUN) {
      candidate = selectNextCandidate(state);
      if (!candidate) break;
      try {
        await requirePlaylistWriteWindow();
      } catch (guardError) {
        if (isPublisherActiveError(guardError)) {
          report.result = 'skipped_publisher_active_before_write';
          report.activePublisherRuns = guardError.activeRuns || [];
          break;
        }
        if (isPublicationDueError(guardError)) {
          report.result = 'paused_publication_due';
          report.resumeAt = guardError.publicationWindow && guardError.publicationWindow.nextAllowedAt || null;
          report.publicationWindow = guardError.publicationWindow || null;
          report.publicationPauseReason = 'publication_due_approaching';
          break;
        }
        throw guardError;
      }

      candidate.attempts = Number(candidate.attempts || 0) + 1;
      let outcome;
      try {
        outcome = await applyToOneVideo(page.request, candidate, playlistIndex, requirePlaylistWriteWindow);
      } catch (guardError) {
        // A publisher may start while the current edit model is being read. The second
        // guard runs immediately before the PUT; stop cleanly without a retry penalty.
        if (isPublisherActiveError(guardError) || isPublicationDueError(guardError)) {
          candidate.attempts = Math.max(0, Number(candidate.attempts || 0) - 1);
          if (isPublisherActiveError(guardError)) {
            report.result = 'skipped_publisher_active_before_write';
            report.activePublisherRuns = guardError.activeRuns || [];
          } else {
            report.result = 'paused_publication_due';
            report.resumeAt = guardError.publicationWindow && guardError.publicationWindow.nextAllowedAt || null;
            report.publicationWindow = guardError.publicationWindow || null;
            report.publicationPauseReason = 'publication_due_approaching';
          }
          break;
        }
        throw guardError;
      }
      if (outcome.status === 'assigned') {
        setCandidateResult(candidate, 'assigned', outcome);
        report.assignedThisRun += 1;
      } else if (outcome.status === 'already_correct') {
        setCandidateResult(candidate, 'already_correct', outcome);
        report.alreadyCorrectThisRun += 1;
      } else {
        setCandidateResult(candidate, 'skipped', {
          error: outcome.reason,
          playlistName: outcome.playlistName,
          playlistId: outcome.playlistId
        });
        report.skippedThisRun += 1;
      }
      completed += 1;
      report.lastVideo = {
        code: candidate.code,
        title: String(outcome.videoTitle || candidate.title || '').slice(0, 160),
        playlist: outcome.playlistName || null,
        status: outcome.status,
        reason: outcome.reason || null
      };
    }

    report.result = ['skipped_publisher_active_before_write', 'paused_publication_due'].includes(report.result)
      ? report.result
      : completed ? 'processed_videos' : 'no_pending_video';
    report.queuedAfter = state.videos.filter(item =>
      item.status === 'pending' ||
      (item.status === 'retry' && (!item.nextAttemptAt || Date.parse(item.nextAttemptAt) <= Date.now()))
    ).length;
    recordRun(state, report);
    writeJsonAtomic(STATE_PATH, state);
    console.log('FILO_PLAYLIST_ASSIGNMENT ' + JSON.stringify(report));
  } catch (error) {
    if (state) {
      if (candidate && candidate.status !== 'assigned' && candidate.status !== 'already_correct' && candidate.status !== 'skipped') {
        candidate.attempts = Number(candidate.attempts || 0) + 1;
        const critical = String(error && error.message || error).startsWith('CRITICAL_PLAYLIST_ROLLBACK_FAILED:');
        setCandidateResult(candidate, critical ? 'manual_review' : 'retry', {
          error: String(error && error.message || error),
          attempts: candidate.attempts,
          nextAttemptAt: critical ? null : new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString()
        });
      }
      report.result = 'failed_open_for_publication';
      report.error = String(error && error.message || error).slice(0, 400);
      report.queuedAfter = state.videos.filter(item => ['pending', 'retry'].includes(item.status)).length;
      recordRun(state, report);
      writeJsonAtomic(STATE_PATH, state);
      console.log('FILO_PLAYLIST_ASSIGNMENT ' + JSON.stringify(report));
    }
    throw error;
  } finally {
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_PLAYLIST_ASSIGNER_FATAL', String(error && error.message || error).slice(0, 600));
    process.exitCode = 1;
  });
}

module.exports = {
  normalizeText,
  classifyPlaylist,
  parseRelativeCreateDate,
  extractPlaylists,
  hasMorePages,
  mergeCandidate,
  createInitialState,
  selectNextCandidate,
  metadataWithoutPlaylist,
  isBlockingPublisherRun,
  isPublisherActiveError,
  isPublicationDueError,
  evaluatePlaylistPublicationWindow,
  getPublicationWindowState,
  ASSIGNMENTS_PER_RUN,
  PUBLICATION_DUE_LEAD_MS,
  STALE_QUEUED_PUBLISHER_RUN_MS
};
