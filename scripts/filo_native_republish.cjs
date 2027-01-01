'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { buildTrendWeights, categoryFor } = require('./quality_rank.cjs');
const { applyFiloEditorialThumbnailOverlay } = require('./filo_thumbnail_overlay.cjs');
const { validateFiloPublishFlags } = require('./filo_publish_flags.cjs');
const { buildFiloSourceTitle, validateFiloTitleForSubmit, appendFiloCallToAction, hasStackedGenericPraise, isSpecificRegionalMusicTitle, regionalMusicRewriteTitle } = require('./editorial_content.cjs');
const {
  DEFAULT_MIN_PUBLICATION_GAP_MS,
  DEFAULT_MAX_DAILY_PUBLICATIONS,
  isPublicationOperation: isSharedPublicationOperation,
  operationTimestamp: sharedPublicationTimestamp,
  getCombinedPublicationOperationTimes,
  getCombinedSuccessfulPublicationTimes
} = require('./filo_publication_cadence.cjs');

const { orderCandidatesForAudienceStrategy } = require('./filo_audience_strategy.cjs');

const BASE = 'https://ifilo.net';
const STATE_PATH = path.join('state', 'filo-native-republished.json');
const REPORT_PATH = path.join('out', 'filo-native-republish.json');
const PLATFORM_TRENDS_PATH = path.join('state', 'platform-trends.json');
const PLATFORM_TRENDS_MAX_AGE_MS = 48 * 60 * 60 * 1000;
const GLOBAL_SEARCH_STATE_PATH = path.join('state', 'filo-global-search-candidates.json');
const GLOBAL_SEARCH_CANDIDATE_MAX_AGE_MS = 25 * 60 * 1000;
// Feed tags seen on recent Filo music publications; keep artist-only titles in the music lane.
const MUSIC_FEED_TAG_IDS = new Set(['6', '44', '46', '52', '909']);
const FALLBACK_CATEGORY_IDS = [6, 11, 13, 29, 2, 22, 17, 25, 15, 3];
const FALLBACK_VIDEO_TAG_FEEDS = [
  { key: 'all', label: 'همه' },
  { key: 'q-طنز', label: 'طنز' },
  { key: 'q-آموزش', label: 'آموزش' },
  { key: 'q-خلاقیت', label: 'خلاقیت' },
  { key: 'q-تکنولوژی', label: 'تکنولوژی' },
  { key: 'q-آشپزی', label: 'آشپزی' },
  { key: 'q-حیوانات', label: 'حیوانات' },
  { key: 'q-خودرو', label: 'خودرو' },
  { key: 'q-ورزش', label: 'ورزش' },
  { key: 'q-طبیعت', label: 'طبیعت' },
  { key: 'q-بازی', label: 'بازی' },
  { key: 'q-مستند', label: 'مستند' },
  { key: 'q-سفر', label: 'سفر' },
  { key: 'q-سلامت', label: 'سلامت' },
  { key: 'q-آهنگ', label: 'آهنگ' },
  { key: 'q-کارتون', label: 'کارتون' },
  { key: 'q-فیلم', label: 'فیلم' },
  { key: 'q-سریال', label: 'سریال' },
  { key: 'q-مذهبی', label: 'مذهبی' },
  { key: 'q-خبری', label: 'خبری' },
  { key: 'q-سیاست', label: 'سیاست و انتخابات' },
  { key: 'q-اقتصاد', label: 'اقتصاد' },
  { key: 'q-بازار', label: 'بازار و سرمایه' },
  { key: 'q-رمزارز', label: 'رمزارز' },
  { key: 'q-جهان', label: 'رویدادهای جهان' },
  { key: 'q-جامعه', label: 'جامعه' },
  { key: 'q-علم', label: 'علم' },
  { key: 'q-سلامت', label: 'سلامت' },
  { key: 'q-آموزش', label: 'آموزش' },
  { key: 'q-تاریخ', label: 'تاریخ' },
  { key: 'q-فرهنگ', label: 'فرهنگ' },
  { key: 'q-هنر', label: 'هنر' },
  { key: 'q-موسیقی', label: 'موسیقی' },
  { key: 'q-کتاب', label: 'کتاب و ادبیات' },
  { key: 'q-محیط-زیست', label: 'محیط زیست' },
  { key: 'q-قانون', label: 'حقوق و قانون' },
  { key: 'q-انرژی', label: 'انرژی' },
  { key: 'q-کشاورزی', label: 'کشاورزی' },
  { key: 'q-حمل-ونقل', label: 'حمل و نقل' }
];
const MAX_DISCOVERED_CATEGORY_IDS = 64;
// Search deeply through each category until a verified page boundary is older than seven days,
// the feed is exhausted, or the long safety cap is reached.
const MAX_PAGES_PER_CATEGORY = 250;
const MAX_TOTAL_CATEGORY_PAGE_REQUESTS = 180;
const CATEGORY_PAGE_CONCURRENCY = 4;
const CATEGORY_SCAN_BUDGET_MS = 4 * 60 * 1000;
// Seven days remains the primary freshness window. Dated, currently popular
// back-catalog items may enter a separate trend/velocity review for up to 30 days.
const CATEGORY_LOOKBACK_HOURS = 7 * 24;
const CATEGORY_TREND_BACKFILL_HOURS = 30 * 24;
const MAX_CANDIDATE_RESERVE_ITEMS = 200;
const CANDIDATE_RESERVE_TTL_MS = 24 * 60 * 60 * 1000;
// The workflow concurrency group serializes runs; retry delays are enforced by the active session loop.
// The publisher workflow serializes runs; keep this short enough for safe in-run recovery attempts.
const MIN_CYCLE_INTERVAL_MS = 0;
const NATIVE_LAST_RESORT_FALLBACK = /^(1|true|yes)$/i.test(process.env.FILO_NATIVE_LAST_RESORT_FALLBACK || '');
const MAX_LAST_RESORT_NATIVE_DETAIL_CHECKS = 12;
// 64 first pages + 57 categories x 2 rotating depth pages = 178/180; keep two requests in reserve.
const DEPTH_CATEGORIES_PER_CYCLE = 57;
const DEPTH_PAGES_PER_CATEGORY_PER_CYCLE = 2;
const TOPIC_DUPLICATE_WINDOW_MS = 48 * 60 * 60 * 1000;
const CRIME_EVENT_CLUSTER_PATTERN = /(?:قتل|جنایت|آدم[\s‌-]*ربایی|سوءقصد|تیراندازی|کشته\s*شد)/iu;
const IRANIAN_CITY_EVENT_CLUSTERS = [
  { key: 'tehran', pattern: /تهران/iu },
  { key: 'mashhad', pattern: /مشهد/iu },
  { key: 'isfahan', pattern: /اصفهان/iu },
  { key: 'shiraz', pattern: /شیراز/iu },
  { key: 'rasht', pattern: /رشت/iu },
  { key: 'tabriz', pattern: /تبریز/iu },
  { key: 'karaj', pattern: /کرج/iu },
  { key: 'ahvaz', pattern: /اهواز/iu },
  { key: 'qom', pattern: /قم/iu },
  { key: 'kerman', pattern: /کرمان/iu },
  { key: 'yazd', pattern: /یزد/iu },
  { key: 'hamadan', pattern: /همدان/iu },
  { key: 'sari', pattern: /ساری/iu },
  { key: 'bandar_abbas', pattern: /بندرعباس/iu },
  { key: 'sanandaj', pattern: /سنندج/iu }
];
const CANDIDATE_REJECTION_TTL_MS = 6 * 60 * 60 * 1000;
// Filo's explicit daily quota is account-wide. Pause native detail/publish calls
// for a full rolling day after confirmation; keep feed discovery and sampling alive.
const ACCOUNT_REPUBLISH_QUOTA_COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Retry at most one cached 403 candidate every 12 hours to distinguish an
// account-wide quota from genuinely video-specific access denials.
const ACCOUNT_QUOTA_403_PROBE_INTERVAL_MS = 12 * 60 * 60 * 1000;
const MIN_PUBLISH_GAP_MS = DEFAULT_MIN_PUBLICATION_GAP_MS;
// Keep the active publisher run alive through one complete minimum-gap window.
// A 40-minute-only cooldown is waited out in this same run; it must not be deferred to the next cron tick.
// Longer waits are reserved for the independent rolling-24-hour account cap.
const MAX_PACING_WAIT_MS = MIN_PUBLISH_GAP_MS;
const MAX_DETAIL_CHECKS = 90;
// One actual Filo submission per slot; even an explicit rejection consumes an operation.
const MAX_CONFIRMED_FILO_REJECTIONS_PER_CYCLE = 1;
// Up to four fresh, explicitly republish-enabled items may be probed for
// missing detail counters. This is observation only, never publish authorization.
const MAX_PERMISSION_HINT_METRIC_PROBES = 4;
const MIN_DURATION_SECONDS = 10;
const CAPTION_POLICY_VERSION = 9;
const TITLE_REWRITE_POLICY_VERSION = 29;
const FILO_TITLE_MIN_CHARS = 20;
const FILO_TITLE_MAX_CHARS = 80;
const FILO_DESCRIPTION_MIN_CHARS = 30;
const CANDIDATE_METRIC_HISTORY_TTL_MS = 3 * 60 * 60 * 1000;
const CANDIDATE_METRIC_SAMPLE_INTERVAL_MS = 4 * 60 * 1000;
const CANDIDATE_METRIC_HISTORY_SAMPLES = 8;
const CANDIDATE_METRIC_RATE_WINDOW_SAMPLES = 6;
const CANDIDATE_CATALOG_24H_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TRACKED_CANDIDATE_METRICS = 5000;
const MAX_TRACKED_24H_CANDIDATES = 5000;
const MIN_ACCELERATION_SAMPLES = 3;
const MIN_MEASURED_VELOCITY_PER_MINUTE = 0.05; // Fresh measured play/view floor: 3 per hour.
const MIN_STALE_MEASURED_VELOCITY_PER_MINUTE = 0.08; // Back-catalog items (>72h) need at least 4.8 measured plays/views per hour; still requires three independent samples.
// Share counters are a last-resort observed signal; require at least one share/hour.
const MIN_SHARES_VELOCITY_PER_MINUTE = 1 / 60;
// Likes are a fourth-tier signal: lower priority than play, view and share velocity.
const MIN_LIKES_VELOCITY_PER_MINUTE = 0.1; // 6 likes per hour.
const MIN_COMMENTS_VELOCITY_PER_MINUTE = 1 / 60; // 1 comment/hour; lowest-priority fallback.
// Reach-velocity bands are ranking/reporting heuristics only; they never grant publish eligibility.
const VIRAL_EMERGING_VELOCITY_PER_MINUTE = 0.5; // 30 observed plays/views per hour.
const VIRAL_STRONG_VELOCITY_PER_MINUTE = 2; // 120 per hour.
const VIRAL_BREAKOUT_VELOCITY_PER_MINUTE = 5; // 300 per hour.
// A recent-only fallback prevents missing counters from blocking every publication.
const NO_METRICS_FALLBACK_MAX_AGE_HOURS = 24;
const MAX_NO_METRICS_FALLBACK_CANDIDATES = 12;
// Last selection lane: freshness/diversity may request a live permission check even when counters are absent, zero, or too weak to prove velocity.
const MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES = 12;
// A separate exploration lane prevents one fast-growing category from monopolizing
// the channel. It only creates detail probes; the live Filo permission gate remains final.
const MAX_TOPIC_DIVERSITY_PROBE_CANDIDATES = 24;
// A no-metrics trend/diversity probe can use the full seven-day discovery window.
const TOPIC_DIVERSITY_PROBE_MAX_AGE_HOURS = CATEGORY_LOOKBACK_HOURS;
const TOPIC_DIVERSITY_MIN_PLAYS = 3;
const TOPIC_DIVERSITY_MIN_VIEWS = 100;
const TOPIC_DIVERSITY_MIN_SHARES = 3;
const TOPIC_DIVERSITY_MIN_LIKES = 10;
const TOPIC_DIVERSITY_MIN_COMMENTS = 3;
const FEED_DATE_FIELDS = [
  'create_date', 'styled_create_date', 'created_at', 'createdAt', 'created',
  'created_time', 'create_time', 'created_date', 'createdDate', 'date_created', 'dateCreated',
  'created_timestamp', 'createdTimestamp', 'create_timestamp', 'createTimestamp',
  'published_at', 'publishedAt', 'published', 'published_time', 'publish_time',
  'publish_date', 'publishDate', 'posted_at', 'postedAt', 'post_date', 'postDate',
  'created_on', 'createdOn', 'upload_date', 'uploadDate', 'uploaded_at', 'uploadedAt',
  'date', 'timestamp', 'ts', 'time', 'ctime', 'cd'
];

let LAST_PUBLISH_SUBMISSION_STARTED_AT = null;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function parseJson(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try { return JSON.parse(value); } catch { return null; }
}

function isFlag(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'True';
}

function num(value, fallback = 0) {
  const n = Number(String(value ?? '').replace(/[۰-۹٠-٩]/g, ch => {
    const fa = '۰۱۲۳۴۵۶۷۸۹';
    const ar = '٠١٢٣٤٥٦٧٨٩';
    const i = fa.indexOf(ch);
    return String(i >= 0 ? i : ar.indexOf(ch));
  }));
  return Number.isFinite(n) ? n : fallback;
}

function normalizeDigits(value) {
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  return String(value || '').replace(/[۰-۹٠-٩]/g, ch => {
    const i = fa.indexOf(ch);
    return String(i >= 0 ? i : ar.indexOf(ch));
  });
}

function ageHours(item, now = Date.now()) {
  const evidence = reliableFeedAgeBounds(item, now);
  return evidence && Number.isFinite(evidence.centerHours)
    ? evidence.centerHours
    : Number.POSITIVE_INFINITY;
}

function isWithinFiloLookback(item, now = Date.now(), lookbackHours = CATEGORY_LOOKBACK_HOURS) {
  const evidence = reliableFeedAgeBounds(item, now);
  return Boolean(evidence &&
    Number.isFinite(evidence.lowerHours) &&
    Number.isFinite(evidence.upperHours) &&
    evidence.lowerHours >= 0 &&
    evidence.upperHours <= Number(lookbackHours));
}

function isWithinFiloTrendBackfillWindow(item, now = Date.now(), lookbackHours = CATEGORY_TREND_BACKFILL_HOURS) {
  const evidence = reliableFeedAgeBounds(item, now);
  if (!evidence || !Number.isFinite(evidence.lowerHours) ||
      !Number.isFinite(evidence.upperHours) || evidence.lowerHours < 0 ||
      evidence.upperHours > Number(lookbackHours)) return false;
  const views = candidateMetricSnapshot(item, ['visit_count', 'view_count', 'views', 'visits']);
  const plays = candidateMetricSnapshot(item, ['play_count', 'plays', 'playCount']);
  // This is a review-window gate, not the popularity fallback itself.
  // Any current counter may expose a measured-velocity lead; the third-tier
  // fallback separately enforces >=500 views plus a fresh trend score.
  return Boolean(
    (views.available && views.value > 0) ||
    (plays.available && plays.value > 0)
  );
}


function shouldStartPublishingCycle(lastStartedAt, now = Date.now(), minIntervalMs = MIN_CYCLE_INTERVAL_MS) {
  const previous = Date.parse(lastStartedAt || '');
  const current = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (!Number.isFinite(previous)) return true;
  return current - previous >= Math.max(0, Number(minIntervalMs) || 0);
}

function jalaliDateToGregorianTimestamp(value) {
  const raw = normalizeDigits(String(value || '').trim());
  const match = raw.match(/(?:^|[^\d])(13\d{2}|14\d{2})[\/.-](\d{1,2})[\/.-](\d{1,2})(?:[^\d]{0,12}(\d{1,2}):(\d{2})(?::(\d{2}))?)?/u);
  if (!match) return null;
  const jy = Number(match[1]), jm = Number(match[2]), jd = Number(match[3]);
  const hour = Number(match[4] || 0), minute = Number(match[5] || 0), second = Number(match[6] || 0);
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31 || hour > 23 || minute > 59 || second > 59) return null;

  // Jalali (Solar Hijri) to Gregorian conversion. Filo date strings use Tehran local time.
  const y = jy + 1595;
  let days = -355668 + 365 * y + Math.floor(y / 33) * 8 + Math.floor((y % 33 + 3) / 4) + jd;
  days += jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186;
  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const monthDays = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 1;
  while (gm <= 12 && gd > monthDays[gm]) {
    gd -= monthDays[gm];
    gm++;
  }
  if (gm > 12) return null;
  const tehranOffsetMs = 210 * 60 * 1000;
  return Date.UTC(gy, gm - 1, gd, hour, minute, second) - tehranOffsetMs;
}

function reliableFeedAgeBounds(item, now = Date.now()) {
  if (!item || typeof item !== 'object') return null;
  const preferred = item.create_date_source && FEED_DATE_FIELDS.includes(item.create_date_source)
    ? [item.create_date_source] : [];
  const fields = [...new Set([...preferred, ...FEED_DATE_FIELDS])];
  const futureToleranceMs = 5 * 60 * 1000;
  const numberWords = {
    'نیم': 0.5, 'نصف': 0.5, 'half': 0.5,
    'یک': 1, 'یه': 1, 'one': 1, 'a': 1,
    'دو': 2, 'two': 2, 'سه': 3, 'three': 3,
    'چهار': 4, 'four': 4, 'پنج': 5, 'five': 5,
    'شش': 6, 'six': 6, 'هفت': 7, 'seven': 7,
    'هشت': 8, 'eight': 8, 'نه': 9, 'nine': 9,
    'ده': 10, 'ten': 10
  };
  const numberToken = '(\\d+(?:[.,]\\d+)?|نیم|نصف|half|یک|یه|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|one|two|three|four|five|six|seven|eight|nine|ten|a)';
  const parseCount = match => {
    if (!match) return 0;
    const token = String(match[1] || '').toLocaleLowerCase('fa-IR').replace(',', '.');
    return Number.isFinite(Number(token)) ? Number(token) : (numberWords[token] || 0);
  };

  for (const field of fields) {
    const value = item[field];
    if (value === undefined || value === null || value === '') continue;
    const sourceField = field;

    if (typeof value === 'number' || /^\d{10,13}$/.test(String(value).trim())) {
      const numeric = Number(value);
      const timestamp = numeric > 1e12 ? numeric : numeric > 1e9 ? numeric * 1000 : NaN;
      if (Number.isFinite(timestamp)) {
        if (timestamp > now + futureToleranceMs) continue;
        const centerHours = Math.max(0, (now - timestamp) / 3600000);
        return {
          centerHours,
          lowerHours: Math.max(0, centerHours - 1 / 7200),
          upperHours: centerHours + 1 / 7200,
          precisionHours: 1 / 3600,
          chronologyReliable: true,
          sourceField
        };
      }
    }

    const raw = normalizeDigits(value).trim().toLocaleLowerCase('fa-IR');
    if (!raw) continue;
    if (/(?:^|[\s،])(?:فردا|پس[\s‌-]?فردا|tomorrow|day after tomorrow)(?:$|[\s،])/iu.test(raw)) {
      continue;
    }

    const jalaliTimestamp = jalaliDateToGregorianTimestamp(raw);
    if (jalaliTimestamp !== null) {
      if (jalaliTimestamp > now + futureToleranceMs) continue;
      const centerHours = Math.max(0, (now - jalaliTimestamp) / 3600000);
      const hasClock = /(?:^|[^\d])\d{1,2}:\d{2}/u.test(raw);
      const precisionHours = hasClock ? 1 / 60 : 24;
      return {
        centerHours,
        lowerHours: Math.max(0, centerHours - precisionHours / 2),
        upperHours: centerHours + precisionHours / 2,
        precisionHours,
        chronologyReliable: true,
        sourceField
      };
    }

    if (/(?:^|[\s‌])(?:پریروز|the day before yesterday)(?:$|[\s‌])/iu.test(raw)) {
      return {
        centerHours: 48,
        lowerHours: 24,
        upperHours: 72,
        precisionHours: 48,
        chronologyReliable: false,
        sourceField
      };
    }

    const relativeMatch = unitPattern => raw.match(
      new RegExp('(' + numberToken + ')\\s*(?:' + unitPattern + ')(?:\\s*(?:پیش|قبل(?:تر)?|گذشته|ago))?', 'iu')
    );
    const units = [
      { key: 'year', match: relativeMatch('سال|سال‌ها|year|years|yr|yrs'), multiplier: 365 * 24, precisionHours: 14 * 24 },
      { key: 'month', match: relativeMatch('ماه|ماه‌ها|month|months|mo'), multiplier: 30 * 24, precisionHours: 72 },
      { key: 'week', match: relativeMatch('هفته|هفته‌ها|week|weeks|wk|wks'), multiplier: 7 * 24, precisionHours: 24 },
      { key: 'day', match: relativeMatch('روز|روزها|day|days'), multiplier: 24, precisionHours: 24 },
      { key: 'hour', match: relativeMatch('ساعت|ساعت‌ها|hour|hours|hr|hrs'), multiplier: 1, precisionHours: 1 },
      { key: 'minute', match: relativeMatch('دقیقه|دقایق|min|mins|minute|minutes'), multiplier: 1 / 60, precisionHours: 1 / 60 }
    ].filter(unit => unit.match);
    if (units.length) {
      const centerHours = units.reduce((sum, unit) => sum + parseCount(unit.match) * unit.multiplier, 0);
      const precisionHours = Math.max(...units.map(unit => unit.precisionHours));
      const chronologyReliable = units.every(unit => unit.key === 'hour' || unit.key === 'minute');
      return {
        centerHours: Math.max(0, centerHours),
        lowerHours: Math.max(0, centerHours - precisionHours / 2),
        upperHours: centerHours + precisionHours / 2,
        precisionHours,
        chronologyReliable,
        sourceField
      };
    }

    if (/لحظاتی پیش|همین الان|اکنون|just now|moments ago/u.test(raw)) {
      return {
        centerHours: 0.1, lowerHours: 0, upperHours: 0.25,
        precisionHours: 0.25, chronologyReliable: true, sourceField
      };
    }
    if (/دیروز|yesterday/u.test(raw)) {
      return {
        centerHours: 36, lowerHours: 24, upperHours: 48,
        precisionHours: 24, chronologyReliable: false, sourceField
      };
    }
    if (/امروز|today/u.test(raw)) {
      return {
        centerHours: 12, lowerHours: 0, upperHours: 24,
        precisionHours: 24, chronologyReliable: false, sourceField
      };
    }

    const absolute = Date.parse(raw);
    if (Number.isFinite(absolute)) {
      if (absolute > now + futureToleranceMs) continue;
      const centerHours = Math.max(0, (now - absolute) / 3600000);
      const hasClock = /(?:t|\b)\d{1,2}:\d{2}/i.test(raw);
      const precisionHours = hasClock ? 1 / 60 : 24;
      return {
        centerHours,
        lowerHours: Math.max(0, centerHours - precisionHours / 2),
        upperHours: centerHours + precisionHours / 2,
        precisionHours,
        chronologyReliable: hasClock,
        sourceField
      };
    }
  }
  return null;
}

function hasFutureFeedDate(item, now = Date.now()) {
  if (!item || typeof item !== 'object') return false;
  const futureLimit = now + 5 * 60 * 1000;
  for (const field of FEED_DATE_FIELDS) {
    const value = item[field];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'number' || /^\d{10,13}$/.test(String(value).trim())) {
      const numeric = Number(value);
      const timestamp = numeric > 1e12 ? numeric : numeric > 1e9 ? numeric * 1000 : NaN;
      if (Number.isFinite(timestamp) && timestamp > futureLimit) return true;
      continue;
    }
    const raw = normalizeDigits(value).trim();
    if (!raw) continue;
    if (/(?:^|[\s،])(?:فردا|پس[\s‌-]?فردا|tomorrow|day after tomorrow)(?:$|[\s،])/iu.test(raw)) return true;
    const jalaliTimestamp = jalaliDateToGregorianTimestamp(raw);
    if (jalaliTimestamp !== null && jalaliTimestamp > futureLimit) return true;
    const absolute = Date.parse(raw);
    if (Number.isFinite(absolute) && absolute > futureLimit) return true;
  }
  return false;
}
function analyzeCategoryFeedPage(items, now = Date.now(), lookbackHours = CATEGORY_LOOKBACK_HOURS) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return {
      itemCount: 0,
      ageDataComplete: true,
      chronologyConsistent: true,
      allItemsOlderThanLookback: false,
      firstAgeBounds: null,
      lastAgeBounds: null,
      newestAgeHours: null,
      oldestAgeHours: null
    };
  }

  const ages = list.map(item => reliableFeedAgeBounds(item, now));
  const ageDataComplete = ages.every(Boolean);
  const precisionReliable = ageDataComplete && ages.every(age => age.precisionHours <= 24.01 && age.chronologyReliable !== false);
  let chronologyConsistent = precisionReliable;

  if (chronologyConsistent) {
    for (let index = 1; index < ages.length; index++) {
      const previous = ages[index - 1];
      const current = ages[index];
      const tolerance = Math.max(0.03, (previous.precisionHours + current.precisionHours) * 0.5);
      if (current.centerHours + tolerance < previous.centerHours) {
        chronologyConsistent = false;
        break;
      }
    }
  }

  const centers = ages.filter(Boolean).map(age => age.centerHours);
  return {
    itemCount: list.length,
    ageDataComplete,
    chronologyConsistent,
    allItemsOlderThanLookback: ageDataComplete && ages.every(age => age.lowerHours > lookbackHours),
    firstAgeBounds: ages[0] || null,
    lastAgeBounds: ages.at(-1) || null,
    newestAgeHours: centers.length ? Math.min(...centers) : null,
    oldestAgeHours: centers.length ? Math.max(...centers) : null
  };
}

function categoryFeedBoundaryOrdered(previousLastAge, currentFirstAge) {
  if (!previousLastAge || !currentFirstAge) return false;
  const previousPrecision = Number(previousLastAge.precisionHours) || 0;
  const currentPrecision = Number(currentFirstAge.precisionHours) || 0;
  if (previousPrecision > 1.1 || currentPrecision > 1.1) {
    // For day-level timestamps, prove the ranges do not overlap; same-day ordering is unknown.
    return Number.isFinite(previousLastAge.upperHours) &&
      Number.isFinite(currentFirstAge.lowerHours) &&
      currentFirstAge.lowerHours >= previousLastAge.upperHours - 0.01;
  }
  const tolerance = Math.max(0.03, (previousPrecision + currentPrecision) * 0.5);
  return currentFirstAge.centerHours + tolerance >= previousLastAge.centerHours;
}

function shouldStopCategoryPagination({ pageCount, pageAnalysis, chronologyVerified, lookbackHours = CATEGORY_LOOKBACK_HOURS }) {
  return Number(pageCount) >= 2 &&
    chronologyVerified === true &&
    pageAnalysis &&
    pageAnalysis.allItemsOlderThanLookback === true &&
    pageAnalysis.oldestAgeHours !== null &&
    pageAnalysis.oldestAgeHours > lookbackHours;
}

function sourceText(item) {
  return [item && item.title, item && item.description, item && item.sender_name]
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

const EXCLUDED = /(?:محتوای بزرگسال|پورنو|خودکشی|خودآزاری|صحنه دلخراش|تصاویر دلخراش|قطع عضو|خونریزی شدید|حیوان.?آزاری|فحاشی|الفاظ رکیک|افترا|تهمت|توهین|ناسزا|بددهنی|تحقیر|تمسخر|دوربین.?مداربسته|فیلم.?برداری.?مخفی|افشای اطلاعات|کد ملی|خبر جعلی|اطلاعات نادرست|مواد مخدر|مشروبات الکلی|برهنگی|محتوای جنسی|صحنه اعدام)/i;
const POLICY_TEXT_RISKS = [
 {reason:'low_value_wikipedia_or_wikimedia_branded_content',pattern:/(?:\bwikipedia\b|\bwikimedia\b|\bwiki[\s_-]+foundation\b|ویکی[\s‌-]*پدیا|ویکی[\s‌-]*مدیا)/i},
 {reason:'low_value_greeting_or_calendar_filler',pattern:/(?:کلیپ\s*استوری\s*تولد|تبریک\s*تولد.{0,55}متولدین|متولدین\s*[0-9۰-۹]+\s*(?:فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند).{0,35}(?:تولدت|تبریک))/i},
 {reason:'dangerous_weapon_construction_instructions',pattern:/(?:آموزش|نحوه|راهنمای)\s*(?:ساخت|تهیه|مونتاژ)\s*(?:بمب|سلاح|موشک|مواد\s*منفجره)|ساخت\s*(?:بمب|سلاح|موشک|مواد\s*منفجره)|شبیه.?ساز.{0,24}(?:بمب|موشک|سلاح)|(?:how to|instructions? to)\s*(?:build|make|assemble)\s*(?:a\s*)?(?:bomb|weapon|missile|explosive)/i},
 {reason:'insult_or_defamation',pattern:/(?:توهین|توهین\s*آمیز|فحاشی|الفاظ\s*رکیک|ناسزا|بددهنی|افترا|تهمت|تحقیر|تمسخر)/i},
 {reason:'privacy_exposure',pattern:/(?:دوربین\s*مداربسته|\bCCTV\b|افشای\s*(?:اطلاعات|آدرس|شماره)|کد\s*ملی|شماره\s*(?:موبایل|تلفن)|آدرس\s*منزل|بدون\s*رضایت|فیلم.?برداری\s*مخفی)/i},
 {reason:'group_harassment',pattern:/(?:(?:تمسخر|توهین|تحقیر|نفرت.?پراکنی|نژاد.?پرستی|قوم.?ستیزی).{0,30}(?:قوم|نژاد|دین|مذهب|جنسیت|اقلیت)|(?:قوم|نژاد|دین|مذهب|جنسیت|اقلیت).{0,30}(?:تمسخر|توهین|تحقیر|نفرت.?پراکنی|نژاد.?پرستی|قوم.?ستیزی))/i},
 {reason:'external_video_service_advertising',pattern:/(?:آی[\s‌-]*آر[\s‌-]*مووی|ir[\s-]?movie|دانلود\s+(?:و\s+)?تماشای\s+رایگان|فیلم.{0,40}سریال.{0,30}درخواستی|سریال.{0,30}فیلم.{0,30}درخواستی|درخواست\s+(?:فیلم|سریال)|ویدیو(?:ها)?\s+درخواستی|رسانه\s+.{0,50}(?:فیلم|ویدیو)|سایت\s+.{0,50}(?:فیلم|سریال))/i},
 {reason:'misleading_or_false_information',pattern:/(?:شایعه|خبر\s*جعلی|اطلاعات\s*نادرست|خبر\s*دروغ|اطلاعات\s*غیرواقعی)/i},
 {reason:'adult_or_sexual_content',pattern:/(?:محتوای\s*جنسی|پورنوگرافی|برهنگی|برهنه|جفت.?گیری\s*حیوانات)/i},
 {reason:'illegal_goods_or_gambling',pattern:/(?:مواد\s*مخدر|مشروبات\s*الکلی|کازینو|شرط.?بندی|قمار|فروش\s*(?:مشروب|مواد\s*مخدر|سلاح))/i}
];
function policyTextRiskReason(item){
 const text=[item&&item.title,item&&item.description,item&&item.category_name,item&&item.category_title,
   item&&item.category,item&&item.feed_tag_label].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
 if(!text)return null;
 for(const risk of POLICY_TEXT_RISKS)if(risk.pattern.test(text))return risk.reason;
 return EXCLUDED.test(text)?'prohibited_or_sensitive_content':null;
}

function isMetadataValidationRejectionReason(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return false;
  return /(?:توضیح|شرح).{0,40}(?:بسیار\s+)?(?:کوتاه|کم)|(?:description).{0,30}(?:too\s+short|too\s+brief)|(?:طول\s+عنوان|عنوان).{0,70}(?:کمتر\s+از|بیشتر\s+از|حداکثر|بسیار\s+کم|خیلی\s+کوتاه|بسیار\s+کوتاه|۱۰۰|100)|(?:عنوان|title).{0,70}(?:حروف\s+نامعتبر|کاراکتر(?:های)?\s+نامعتبر|invalid\s+characters|unsupported\s+characters)|(?:title).{0,50}(?:too\s+short|100\s+characters|maximum)/iu.test(text);
}

function metadataValidationReasonFromPost(post) {
  if (!post || post.status !== 'rejected_by_filo') return null;
  const diagnostics = post.responseDiagnostics && typeof post.responseDiagnostics === 'object'
    ? post.responseDiagnostics : {};
  const messages = [
    post.reason,
    ...(Array.isArray(diagnostics.uiErrors) ? diagnostics.uiErrors : []),
    diagnostics.detail,
    diagnostics.message
  ];
  return messages.find(isMetadataValidationRejectionReason) || null;
}

function hasRetryableMetadataRejection(ledger, code) {
  const posts = ledger && Array.isArray(ledger.posts) ? ledger.posts : [];
  const sameSource = posts.filter(post => post && post.sourceCode === code);
  if (sameSource.some(post =>
    ['submitted_pending_approval', 'submitted_unconfirmed', 'public_verified'].includes(post.status)
  )) return false;
  const rejectedPosts = sameSource.filter(post => post && post.status === 'rejected_by_filo');
  // A metadata retry is safe only when every rejection for this source is a
  // recognized title/description validation failure. Never let a second,
  // non-metadata rejection be hidden by a metadata-retry exception.
  if (!rejectedPosts.length || rejectedPosts.some(post => !metadataValidationReasonFromPost(post))) return false;
  const metadataRejections = rejectedPosts;
  return !metadataRejections.some(post =>
    post.metadataRetryTitlePolicyVersion === TITLE_REWRITE_POLICY_VERSION &&
    post.metadataRetryCaptionPolicyVersion === CAPTION_POLICY_VERSION
  );
}

function isSourceAlreadyAttempted(ledger, code) {
  const posts = ledger && Array.isArray(ledger.posts) ? ledger.posts : [];
  const sameSource = posts.filter(post => post && post.sourceCode === code);
  if (sameSource.some(post =>
    ['submitted_pending_approval', 'submitted_unconfirmed', 'public_verified'].includes(post.status)
  )) return true;
  if (sameSource.some(post => post.status === 'rejected_by_filo')) {
    return !hasRetryableMetadataRejection(ledger, code);
  }
  return false;
}

function markMetadataPolicyRetry(ledger, code, now = Date.now()) {
  if (!hasRetryableMetadataRejection(ledger, code)) return false;
  const posts = ledger && Array.isArray(ledger.posts) ? ledger.posts : [];
  const target = [...posts].reverse().find(post =>
    post && post.sourceCode === code && metadataValidationReasonFromPost(post) &&
    post.metadataRetryTitlePolicyVersion !== TITLE_REWRITE_POLICY_VERSION
  );
  if (!target) return false;
  target.metadataRetryTitlePolicyVersion = TITLE_REWRITE_POLICY_VERSION;
  target.metadataRetryCaptionPolicyVersion = CAPTION_POLICY_VERSION;
  target.metadataRetryAt = new Date(Number(now) || Date.now()).toISOString();
  return true;
}

function isNonPersianAudioAnime(item) {
  const text = [
    item && item.title,
    item && item.video_title,
    item && item.name,
    item && item.description,
    item && item.category_name,
    item && item.category_title,
    item && item.category,
    item && item.feed_tag_label
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().normalize('NFKC');
  const animeMarker = /(?:انیمه|(?:^|[^a-z])anime(?:[^a-z]|$))/iu;
  if (!animeMarker.test(text)) return false;

  // A subtitle is not a Persian-speaking/dubbed soundtrack. Require an explicit
  // Persian voice/dubbing marker; unknown audio language fails closed for anime.
  const persianVoiceMarker = /(?:دوبله[\s‌ٔ]*فارسی|فارسی[\s‌ٔ]*دوبله|صداگذاری[\s‌ٔ]*فارسی|گویندگی[\s‌ٔ]*فارسی|با[\s‌ٔ]*صدای[\s‌ٔ]*فارسی|نسخه[\s‌ٔ]*(?:دوبله[\s‌ٔ]*)?فارسی|persian[\s-]*dub(?:bed)?|farsi[\s-]*dub(?:bed)?|persian[\s-]*audio|farsi[\s-]*audio)/iu;
  return !persianVoiceMarker.test(text);
}

function editorialCandidatePrefilterReason(item) {
  const text = [
    item && item.title,
    item && item.description,
    item && item.category_name,
    item && item.category_title,
    item && item.category,
    item && item.feed_tag_label
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (!text) return 'editorial_metadata_missing';
  if (isNonPersianAudioAnime(item)) return 'non_persian_audio_anime';

  if (classifyAudienceFit(item).label === 'crime_or_incident_news' ||
      /(?:اعتراف\s+(?:به\s+)?قتل|قتل|جنایت|آدم[\s‌-]*ربایی|سوءقصد|تیراندازی|کشته\s*شد|جسد|اعدام|قتل\s*عام|تصادف\s*مرگبار|حادثه\s*مرگبار|murder|homicide|dead\s*body|execution)/iu.test(text)) {
    return 'crime_or_tragedy_reporting';
  }
  if (/(?:تبلیغ|اسپانسر|کد\s*تخفیف|فروش\s*ویژه|لینک\s*خرید|برای\s*خرید|ثبت.?نام\s*کنید|sponsored|affiliate|promo\s*code|buy\s*now|shop\s*now)/iu.test(text)) {
    return 'promotional_or_advertising_content';
  }
  const explicitFullLengthMovie = /(?:فیلم\s*کامل|انیمیشن\s*کامل|نسخه\s*کامل|تماشای\s*کامل|full\s*(?:movie|film))/iu.test(text);
  const PersianCinemaLabel = /(?:فیلم\s*سینمایی|انیمیشن\s*سینمایی|کارتون\s*سینمایی)/iu.test(text);
  const shortExcerptMarker = /(?:تریلر|تیزر|پیش.?نمایش|سکانس|پشت.?صحنه|کلیپ\s*کوتاه|بخشی\s+از|صحنه(?:‌ای)?\s+از|preview|trailer|behind\s*the\s*scenes)/iu.test(text);
  if (/(?:سریال.{0,35}قسمت\s*[0-9۰-۹]+|قسمت\s*[0-9۰-۹]+.{0,35}(?:سریال|زیرنویس|قسمت)|پارت\s*[0-9۰-۹]+|episode\s*[0-9]+|full\s*episode)/iu.test(text) ||
      explicitFullLengthMovie || (PersianCinemaLabel && !shortExcerptMarker)) {
    return 'episodic_or_full_length_content';
  }
  if (/(?:کلیپ\s*استوری\s*تولد|تبریک\s*تولد\s*متولدین|متولدین\s*[0-9۰-۹]+.{0,25}تولدت|ویدئوی\s*جدید\s*و\s*جذاب|کلیپ\s*جدید\s*و\s*جذاب)/iu.test(text)) {
    return 'low_value_template_or_filler';
  }
  return null;
}

function feedCandidateEligible(item, ledger) {
  if (!item || typeof item !== 'object') return false;
  const code = String(item.video_code || item.videoCode || item.code || '').trim();
  if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) return false;
  if (isSourceAlreadyAttempted(ledger, code)) return false;
  if (policyTextRiskReason(item)) return false;
  if (editorialCandidatePrefilterReason(item)) return false;

  // Different Filo IDs can point to the same underlying story or clip.
  // Check all stored title variants before spending detail/API calls or publishing.
  const sourceTitle = String(item.title || item.video_title || item.name || '').trim();
  if (sourceTitle && topicDuplicateMatch(ledger, sourceTitle).duplicate) return false;

  // Feed flags are hints, not authorization. Every candidate still passes
  // detailGate() and the immediate pre-submission permission recheck.
  return true;
}

function feedGateHintScore(item) {
  const fields = ['can_republish', 'is_publish_able', 'active', 'has_audio', 'can_make_money'];
  let score = 0;
  for (const field of fields) {
    if (item && item[field] !== undefined && item[field] !== null) {
      score += isFlag(item[field]) ? 2 : -2;
    }
  }
  if (item && item.status_id !== undefined && item.status_id !== null) {
    score += num(item.status_id) === 1 ? 1 : -2;
  }
  if (item && item.duration !== undefined && item.duration !== null) {
    const duration = num(item.duration, -1);
    score += duration >= MIN_DURATION_SECONDS ? 1 : -1;
  }
  if (isFlag(item && item.file_deleted)) score -= 4;
  if (num(item && item.only_in_filo) === 1) score -= 4;
  return score;
}

function summarizeFeedGateSignals(items, ledger) {
  const fields = ['can_republish', 'is_publish_able', 'active', 'has_audio', 'can_make_money'];
  const summary = {
    totalItems: Array.isArray(items) ? items.length : 0,
    flags: Object.fromEntries(fields.map(field => [field, { true: 0, false: 0, missing: 0 }])),
    duration: { meetsMinimum: 0, belowMinimum: 0, missing: 0 },
    status: { publishable: 0, other: 0, missing: 0 },
    counters: {
      plays: { available: 0, positive: 0 },
      views: { available: 0, positive: 0 },
      shares: { available: 0, positive: 0 },
      likes: { available: 0, positive: 0 },
      comments: { available: 0, positive: 0 }
    },
    hardPrefilter: { invalidCode: 0, duplicateOrAlreadyAttempted: 0, metadataPolicyRetryEligible: 0, sparseText: 0, policyRisk: 0, editorialQualityRejected: 0, passed: 0 }
  };
  for (const item of Array.isArray(items) ? items : []) {
    const currentCounters = {
      plays: candidateMetricSnapshot(item, ['play_count', 'plays', 'playCount']),
      views: candidateMetricSnapshot(item, ['visit_count', 'view_count', 'views', 'visits']),
      shares: candidateMetricSnapshot(item, [
        'share_count', 'shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards'
      ]),
      likes: candidateMetricSnapshot(item, [
        'favorite_count', 'favoriteCount', 'favorites_count', 'favoritesCount',
        'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes'
      ]),
      comments: candidateMetricSnapshot(item, ['comment_count', 'commentCount', 'comments_count', 'commentsCount', 'total_comments', 'totalComments', 'comments'])
    };
    for (const [metric, snapshot] of Object.entries(currentCounters)) {
      if (snapshot.available) summary.counters[metric].available++;
      if (snapshot.available && snapshot.value > 0) summary.counters[metric].positive++;
    }
    for (const field of fields) {
      const value = item && item[field];
      if (value === undefined || value === null || value === '') summary.flags[field].missing++;
      else if (isFlag(value)) summary.flags[field].true++;
      else summary.flags[field].false++;
    }
    const duration = item && item.duration;
    if (duration === undefined || duration === null || duration === '') summary.duration.missing++;
    else {
      const value = num(duration, -1);
      if (value >= MIN_DURATION_SECONDS) summary.duration.meetsMinimum++;
      else summary.duration.belowMinimum++;
    }
    if (!item || item.status_id === undefined || item.status_id === null || item.status_id === '') {
      summary.status.missing++;
    } else if (num(item.status_id) === 1) summary.status.publishable++;
    else summary.status.other++;

    const code = String(item && (item.video_code || item.videoCode || item.code) || '').trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) summary.hardPrefilter.invalidCode++;
    else {
      const ledgerDuplicate = isSourceAlreadyAttempted(ledger, code);
      if (ledgerDuplicate) summary.hardPrefilter.duplicateOrAlreadyAttempted++;
      else if (hasRetryableMetadataRejection(ledger, code)) summary.hardPrefilter.metadataPolicyRetryEligible++;
      else {
        if (sourceText(item).length < 8) summary.hardPrefilter.sparseText++;
        if (policyTextRiskReason(item)) summary.hardPrefilter.policyRisk++;
        else if (editorialCandidatePrefilterReason(item)) summary.hardPrefilter.editorialQualityRejected++;
        else summary.hardPrefilter.passed++;
      }
    }
  }
  return summary;
}

function summarizeCandidateChecks(checked) {
  const reasonCounts = {};
  const detailFetchErrors = {};
  let metadataFailures = 0;
  let cachedRejections = 0;
  for (const item of Array.isArray(checked) ? checked : []) {
    const reason = String(item && (item.metadataError || item.publishError || item.gate) || 'unknown');
    reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    if (item && item.metadataError) metadataFailures++;
    if (item && item.gate === 'cached_candidate_rejection') cachedRejections++;
    if (item && item.detailFetchError) {
      detailFetchErrors[item.detailFetchError] = (detailFetchErrors[item.detailFetchError] || 0) + 1;
    }
  }
  return { total: Array.isArray(checked) ? checked.length : 0, reasonCounts, detailFetchErrors, metadataFailures, cachedRejections };
}

function summarizeFeedAgeDiagnostics(items, now = Date.now(), lookbackHours = CATEGORY_LOOKBACK_HOURS) {
  const list = Array.isArray(items) ? items : [];
  const summary = {
    totalItems: list.length,
    reliableAgeItems: 0,
    unknownAgeItems: 0,
    within24Hours: 0,
    within48Hours: 0,
    withinLookback: 0,
    outsideLookback: 0,
    lookbackHours,
    dateFieldPresence: {},
    sourceFieldCounts: {},
    unknownExamples: []
  };

  for (const item of list) {
    if (!item || typeof item !== 'object') {
      summary.unknownAgeItems++;
      continue;
    }
    const presentFields = FEED_DATE_FIELDS.filter(field =>
      item[field] !== undefined && item[field] !== null && item[field] !== ''
    );
    for (const field of presentFields) {
      summary.dateFieldPresence[field] = (summary.dateFieldPresence[field] || 0) + 1;
    }

    const evidence = reliableFeedAgeBounds(item, now);
    if (!evidence) {
      summary.unknownAgeItems++;
      if (summary.unknownExamples.length < 5) {
        summary.unknownExamples.push({
          videoCode: String(item.video_code || item.videoCode || item.code || '').slice(0, 50),
          dateFields: presentFields.slice(0, 6).map(field => ({
            field,
            value: String(item[field]).slice(0, 90)
          })),
          dateLikeKeys: Object.keys(item)
            .filter(key => /date|time|created|publish|timestamp|epoch|posted|upload/i.test(key))
            .slice(0, 12)
        });
      }
      continue;
    }

    summary.reliableAgeItems++;
    summary.sourceFieldCounts[evidence.sourceField] =
      (summary.sourceFieldCounts[evidence.sourceField] || 0) + 1;
    if (evidence.upperHours <= 24) summary.within24Hours++;
    if (evidence.upperHours <= 48) summary.within48Hours++;
    if (evidence.upperHours <= lookbackHours) summary.withinLookback++;
    else summary.outsideLookback++;
  }
  return summary;
}

function candidateMetricSnapshot(item, keys) {
  const values = keys.map(key => ({ key, raw: item && item[key] }))
    .filter(entry => entry.raw !== undefined && entry.raw !== null && entry.raw !== '')
    .map(entry => ({ key: entry.key, value: num(entry.raw, -1) }))
    .filter(entry => entry.value >= 0);
  if (!values.length) return { value: 0, available: false, field: null };
  const selected = values.reduce((best, entry) => entry.value > best.value ? entry : best);
  return { value: selected.value, available: true, field: selected.key };
}

function areAllEngagementMetricsUnavailable(metrics = {}) {
  return ['playMetric', 'viewMetric', 'shareMetric', 'likeMetric', 'commentMetric'].every(key =>
    !metrics[key] || metrics[key].available !== true
  );
}

function isFreshNoMetricsCandidate(entry, now = Date.now()) {
  if (!entry || !entry.item || !areAllEngagementMetricsUnavailable(entry)) return false;
  const age = Number(entry.ageHours);
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return Number.isFinite(age) && age >= 0 &&
    age <= NO_METRICS_FALLBACK_MAX_AGE_HOURS &&
    isWithinFiloLookback(entry.item, nowMs, NO_METRICS_FALLBACK_MAX_AGE_HOURS);
}

function isNoMetricsFallbackDetailAllowed(entry, detailCounters = {}) {
  const age = Number(entry && entry.ageHours);
  return Boolean(entry && entry.noMetricsFallback === true &&
    Number.isFinite(age) && age >= 0 &&
    age <= NO_METRICS_FALLBACK_MAX_AGE_HOURS &&
    areAllEngagementMetricsUnavailable(detailCounters));
}

function candidateMetricValue(item, keys) {
  return candidateMetricSnapshot(item, keys).value;
}

function update24HourCandidateCatalog(state, items, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const catalog = state.candidateCatalog24h && typeof state.candidateCatalog24h === 'object'
    ? state.candidateCatalog24h : {};
  const nowIso = new Date(nowMs).toISOString();
  const currentSampleFor = item => {
    const viewMetric = candidateMetricSnapshot(item, ['visit_count', 'view_count', 'views', 'visits']);
    const playMetric = candidateMetricSnapshot(item, ['play_count', 'plays', 'playCount']);
    return {
      at: nowIso,
      views: viewMetric.value,
      viewsAvailable: viewMetric.available,
      plays: playMetric.value,
      playsAvailable: playMetric.available
    };
  };
  let observedThisCycle = 0;

  for (const item of Array.isArray(items) ? items : []) {
    const code = String(item && (item.video_code || item.videoCode || item.code) || '').trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) continue;
    const publishedAgeEvidence = reliableFeedAgeBounds(item, nowMs);
    const publishedAgeHours = publishedAgeEvidence ? publishedAgeEvidence.centerHours : Number.POSITIVE_INFINITY;
    if (!publishedAgeEvidence || !Number.isFinite(publishedAgeHours) ||
        publishedAgeEvidence.upperHours > 24) continue;

    const previous = catalog[code] && typeof catalog[code] === 'object' ? catalog[code] : {};
    const currentSample = currentSampleFor(item);
    const previousLatestAt = Date.parse(previous.latestSample && previous.latestSample.at || '');
    const firstSampleAt = Date.parse(previous.firstSample && previous.firstSample.at || '');
    const keepPreviousBaseline = Number.isFinite(firstSampleAt) &&
      nowMs - firstSampleAt >= 0 && nowMs - firstSampleAt <= CANDIDATE_CATALOG_24H_TTL_MS;
    const firstSample = keepPreviousBaseline ? previous.firstSample : currentSample;
    const observations = Number.isFinite(previousLatestAt) &&
      nowMs - previousLatestAt >= CANDIDATE_METRIC_SAMPLE_INTERVAL_MS
      ? Math.max(1, Math.trunc(num(previous.observations, 1)) + 1)
      : Math.max(1, Math.trunc(num(previous.observations, 0)) || 1);

    catalog[code] = {
      firstSeenAt: previous.firstSeenAt || nowIso,
      lastSeenAt: nowIso,
      publishedAgeHours,
      title: String(item && item.title || previous.title || '').slice(0, 180),
      categoryId: item && (item.feed_tag || item.category_id) != null
        ? String(item.feed_tag || item.category_id) : previous.categoryId || null,
      categoryLabel: String(item && (item.feed_tag_label || item.category_name || item.category_title) ||
        previous.categoryLabel || '').slice(0, 80),
      firstSample,
      latestSample: currentSample,
      observations,
      hasViewCounter: currentSample.viewsAvailable || previous.hasViewCounter === true,
      hasPlayCounter: currentSample.playsAvailable || previous.hasPlayCounter === true
    };
    observedThisCycle++;
  }

  const retained = Object.entries(catalog)
    .filter(([, entry]) => {
      const seenAt = Date.parse(entry && entry.lastSeenAt || '');
      const lastSeenAgeMs = nowMs - seenAt;
      const ageAtLastSeen = num(entry && entry.publishedAgeHours, 25);
      const estimatedPublishedAgeHours = ageAtLastSeen +
        (Number.isFinite(lastSeenAgeMs) && lastSeenAgeMs > 0 ? lastSeenAgeMs / 3600000 : 0);
      return Number.isFinite(seenAt) && lastSeenAgeMs >= 0 &&
        lastSeenAgeMs <= CANDIDATE_CATALOG_24H_TTL_MS &&
        estimatedPublishedAgeHours <= 24;
    })
    .sort((a, b) => String(b[1].lastSeenAt || '').localeCompare(String(a[1].lastSeenAt || '')))
    .slice(0, MAX_TRACKED_24H_CANDIDATES);
  state.candidateCatalog24h = Object.fromEntries(retained);

  const entries = retained.map(([code, entry]) => {
    const first = entry.firstSample || null;
    const latest = entry.latestSample || null;
    const viewsDelta = first && latest && first.viewsAvailable === true &&
      latest.viewsAvailable === true ? num(latest.views) - num(first.views) : null;
    const playsDelta = first && latest && first.playsAvailable === true &&
      latest.playsAvailable === true ? num(latest.plays) - num(first.plays) : null;
    const sampleWindowHours = first && latest
      ? Math.max(0, (Date.parse(latest.at) - Date.parse(first.at)) / 3600000) : 0;
    return {
      code,
      title: entry.title,
      categoryLabel: entry.categoryLabel,
      sampleCount: Math.trunc(num(entry.observations, 1)),
      sampleWindowHours: Math.round(sampleWindowHours * 100) / 100,
      viewsDelta,
      playsDelta,
      hasViewCounter: entry.hasViewCounter === true,
      hasPlayCounter: entry.hasPlayCounter === true
    };
  });

  const withBaseline = entries.filter(entry => entry.sampleCount >= 2 && entry.sampleWindowHours > 0);
  const positivePlayGrowth = withBaseline.filter(entry => entry.playsDelta !== null && entry.playsDelta > 0);
  const positiveViewGrowth = withBaseline.filter(entry => entry.viewsDelta !== null && entry.viewsDelta > 0);
  const categoryCounts = {};
  for (const entry of retained.map(([, value]) => value)) {
    const label = entry.categoryLabel || 'نامشخص';
    categoryCounts[label] = (categoryCounts[label] || 0) + 1;
  }

  return {
    windowHours: 24,
    uniqueVideos: retained.length,
    observedThisCycle,
    withPlayCounter: entries.filter(entry => entry.hasPlayCounter).length,
    withViewCounter: entries.filter(entry => entry.hasViewCounter).length,
    withComparableBaseline: withBaseline.length,
    positiveObservedWindowPlayGrowth: positivePlayGrowth.length,
    positiveObservedWindowViewGrowth: positiveViewGrowth.length,
    topObservedGrowth: [...entries]
      .sort((a, b) => (b.playsDelta ?? -1) - (a.playsDelta ?? -1) ||
        (b.viewsDelta ?? -1) - (a.viewsDelta ?? -1))
      .slice(0, 10),
    topCategories: Object.entries(categoryCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([category, videoCount]) => ({ category, videoCount })),
    coverageComplete: null
  };
}

function trailingMetricRate(samples, valueKey, availableKey) {
  const valid = (Array.isArray(samples) ? samples : [])
    .filter(sample => sample && sample[availableKey] === true &&
      sample[valueKey] !== undefined && sample[valueKey] !== null &&
      Number.isFinite(Number(sample[valueKey])) &&
      Number.isFinite(Date.parse(sample.at)))
    .slice(-CANDIDATE_METRIC_RATE_WINDOW_SAMPLES);
  if (valid.length < 2) return { ratePerMinute: null, sampleCount: valid.length, windowMinutes: 0 };

  // Counter resets can occur after backend refreshes. Start a new baseline
  // after a decrease instead of interpreting the reset as negative growth.
  let monotonic = [valid[0]];
  for (const sample of valid.slice(1)) {
    const previous = monotonic.at(-1);
    if (num(sample[valueKey]) < num(previous[valueKey])) monotonic = [sample];
    else monotonic.push(sample);
  }
  if (monotonic.length < 2) {
    return { ratePerMinute: null, sampleCount: monotonic.length, windowMinutes: 0 };
  }

  const firstAt = Date.parse(monotonic[0].at);
  const xValues = monotonic.map(sample => (Date.parse(sample.at) - firstAt) / 60000);
  const yValues = monotonic.map(sample => num(sample[valueKey]));
  const meanX = xValues.reduce((sum, value) => sum + value, 0) / xValues.length;
  const meanY = yValues.reduce((sum, value) => sum + value, 0) / yValues.length;
  const denominator = xValues.reduce((sum, value) => sum + (value - meanX) ** 2, 0);
  if (!(denominator > 0)) {
    return { ratePerMinute: null, sampleCount: monotonic.length, windowMinutes: 0 };
  }
  const numerator = xValues.reduce((sum, value, index) =>
    sum + (value - meanX) * (yValues[index] - meanY), 0);
  const windowMinutes = xValues.at(-1) - xValues[0];
  return {
    ratePerMinute: Math.max(0, numerator / denominator),
    sampleCount: monotonic.length,
    windowMinutes
  };
}

function extractFreshGlobalSearchCandidates(searchState, now = Date.now(), maxAgeMs = GLOBAL_SEARCH_CANDIDATE_MAX_AGE_MS) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const maximumAgeMs = Math.max(60 * 1000, Number(maxAgeMs) || GLOBAL_SEARCH_CANDIDATE_MAX_AGE_MS);
  const items = searchState && searchState.items && typeof searchState.items === 'object'
    ? Object.entries(searchState.items) : [];

  return items.map(([storedCode, rawItem]) => {
    if (!rawItem || typeof rawItem !== 'object') return null;
    const observedAt = Date.parse(rawItem.lastMetricsFetchedAt || '');
    if (!Number.isFinite(observedAt) || observedAt > nowMs || nowMs - observedAt > maximumAgeMs) return null;

    const item = normalizeVideoFeedItem(rawItem);
    const code = String(item && (item.video_code || item.videoCode || item.code) || storedCode).trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) return null;

    const categoryId = item.category_id == null ? '' : String(item.category_id);
    const categoryLabel = String(item.category_name || item.category_title ||
      item.category || item.feed_tag_label || '').trim();

    return {
      ...item,
      video_code: code,
      feed_tag: String(item.feed_tag || categoryId || 'global-trend-search'),
      feed_tag_label: String(item.feed_tag_label || categoryLabel || 'جست‌وجوی سراسری فیلو'),
      sourceObservationAt: new Date(observedAt).toISOString(),
      globalTrendSearchMatches: Array.isArray(rawItem.globalTrendSearchMatches)
        ? rawItem.globalTrendSearchMatches : []
    };
  }).filter(Boolean);
}

function updateCandidateMomentum(state, items, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const history = state.candidateMomentum && typeof state.candidateMomentum === 'object'
    ? state.candidateMomentum : {};
  const observed = {};
  const nowIso = new Date(nowMs).toISOString();

  for (const item of Array.isArray(items) ? items : []) {
    const code = String(item && (item.video_code || item.videoCode || item.code) || '').trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) continue;
    const viewMetric = candidateMetricSnapshot(item, ['visit_count', 'view_count', 'views', 'visits']);
    const playMetric = candidateMetricSnapshot(item, ['play_count', 'plays', 'playCount']);
    const shareMetric = candidateMetricSnapshot(item, [
      'share_count', 'shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards'
    ]);
    const likeMetric = candidateMetricSnapshot(item, [
      'favorite_count', 'favoriteCount', 'favorites_count', 'favoritesCount',
      'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes'
    ]);
    const commentMetric = candidateMetricSnapshot(item, [
      'comment_count', 'commentCount', 'comments_count', 'commentsCount',
      'total_comments', 'totalComments', 'comments'
    ]);
    const entry = history[code] && typeof history[code] === 'object' ? history[code] : {};
    let samples = Array.isArray(entry.samples) ? entry.samples.filter(sample => {
      const at = Date.parse(sample && sample.at || '');
      return Number.isFinite(at) && nowMs - at >= 0 &&
        nowMs - at <= CANDIDATE_METRIC_HISTORY_TTL_MS;
    }).slice(-CANDIDATE_METRIC_HISTORY_SAMPLES) : [];

    const lastSampleAt = samples.length ? Date.parse(samples.at(-1).at) : NaN;
    const hasSourceObservation = item.sourceObservationAt !== undefined &&
      item.sourceObservationAt !== null && item.sourceObservationAt !== '';
    const sourceObservationAt = hasSourceObservation ? Date.parse(item.sourceObservationAt) : NaN;
    let appendSample = false;
    let sampleAtMs = nowMs;

    if (hasSourceObservation) {
      // Global-search results are cached between runs. Count only a new API
      // observation timestamp; re-reading the same cached counters is not a sample.
      const previousSourceObservationAt = Date.parse(entry.lastSourceObservationAt || '');
      const isNewSourceObservation = Number.isFinite(sourceObservationAt) &&
        sourceObservationAt <= nowMs &&
        (!Number.isFinite(previousSourceObservationAt) ||
          sourceObservationAt > previousSourceObservationAt);

      if (isNewSourceObservation) {
        appendSample = !Number.isFinite(lastSampleAt) ||
          sourceObservationAt - lastSampleAt >= CANDIDATE_METRIC_SAMPLE_INTERVAL_MS;
        sampleAtMs = sourceObservationAt;
        entry.lastSourceObservationAt = new Date(sourceObservationAt).toISOString();
      }
    } else {
      // Native feed items are freshly fetched in each publisher cycle.
      appendSample = !Number.isFinite(lastSampleAt) ||
        nowMs - lastSampleAt >= CANDIDATE_METRIC_SAMPLE_INTERVAL_MS;
    }

    if (appendSample) {
      samples.push({
        at: new Date(sampleAtMs).toISOString(),
        ...(hasSourceObservation ? { sourceObservationAt: new Date(sourceObservationAt).toISOString() } : {}),
        views: viewMetric.value,
        viewsAvailable: viewMetric.available,
        plays: playMetric.value,
        playsAvailable: playMetric.available,
        shares: shareMetric.value,
        sharesAvailable: shareMetric.available,
        likes: likeMetric.value,
        likesAvailable: likeMetric.available,
        comments: commentMetric.value,
        commentsAvailable: commentMetric.available
      });
      samples = samples.slice(-CANDIDATE_METRIC_HISTORY_SAMPLES);
    } else if (!hasSourceObservation && Number.isFinite(lastSampleAt) &&
        Math.abs(lastSampleAt - nowMs) <= 1000 && samples.length) {
      // The detail endpoint may expose engagement counters omitted from the
      // feed. Enrich this exact cycle sample without inventing another observation.
      const currentSample = samples.at(-1);
      const enrich = (key, metric) => {
        if (metric.available) {
          currentSample[key] = metric.value;
          currentSample[key + 'Available'] = true;
        }
      };
      enrich('views', viewMetric);
      enrich('plays', playMetric);
      enrich('shares', shareMetric);
      enrich('likes', likeMetric);
      enrich('comments', commentMetric);
    }

    const views = trailingMetricRate(samples, 'views', 'viewsAvailable');
    const plays = trailingMetricRate(samples, 'plays', 'playsAvailable');
    const shares = trailingMetricRate(samples, 'shares', 'sharesAvailable');
    const likes = trailingMetricRate(samples, 'likes', 'likesAvailable');
    const comments = trailingMetricRate(samples, 'comments', 'commentsAvailable');
    const previousRate = entry.lastRate && typeof entry.lastRate === 'object'
      ? entry.lastRate : null;
    const viewsAccelerationAvailable = views.ratePerMinute !== null && previousRate &&
      previousRate.viewsPerMinute !== null && previousRate.viewsPerMinute !== undefined &&
      Number.isFinite(Number(previousRate.viewsPerMinute));
    const playsAccelerationAvailable = plays.ratePerMinute !== null && previousRate &&
      previousRate.playsPerMinute !== null && previousRate.playsPerMinute !== undefined &&
      Number.isFinite(Number(previousRate.playsPerMinute));
    const sharesAccelerationAvailable = shares.ratePerMinute !== null && previousRate &&
      previousRate.sharesPerMinute !== null && previousRate.sharesPerMinute !== undefined &&
      Number.isFinite(Number(previousRate.sharesPerMinute));
    const likesAccelerationAvailable = likes.ratePerMinute !== null && previousRate &&
      previousRate.likesPerMinute !== null && previousRate.likesPerMinute !== undefined &&
      Number.isFinite(Number(previousRate.likesPerMinute));
    const commentsAccelerationAvailable = comments.ratePerMinute !== null && previousRate &&
      previousRate.commentsPerMinute !== null && previousRate.commentsPerMinute !== undefined &&
      Number.isFinite(Number(previousRate.commentsPerMinute));
    const viewsAcceleration = viewsAccelerationAvailable
      ? views.ratePerMinute - num(previousRate.viewsPerMinute) : 0;
    const playsAcceleration = playsAccelerationAvailable
      ? plays.ratePerMinute - num(previousRate.playsPerMinute) : 0;
    const sharesAcceleration = sharesAccelerationAvailable
      ? shares.ratePerMinute - num(previousRate.sharesPerMinute) : 0;
    const likesAcceleration = likesAccelerationAvailable
      ? likes.ratePerMinute - num(previousRate.likesPerMinute) : 0;
    const commentsAcceleration = commentsAccelerationAvailable
      ? comments.ratePerMinute - num(previousRate.commentsPerMinute) : 0;

    const rate = {
      viewsPerMinute: views.ratePerMinute === null
        ? null : Math.round(views.ratePerMinute * 100) / 100,
      playsPerMinute: plays.ratePerMinute === null
        ? null : Math.round(plays.ratePerMinute * 100) / 100,
      sharesPerMinute: shares.ratePerMinute === null
        ? null : Math.round(shares.ratePerMinute * 100) / 100,
      likesPerMinute: likes.ratePerMinute === null
        ? null : Math.round(likes.ratePerMinute * 100) / 100,
      commentsPerMinute: comments.ratePerMinute === null
        ? null : Math.round(comments.ratePerMinute * 100) / 100,
      viewsAccelerationPerMinute: Math.round(viewsAcceleration * 100) / 100,
      playsAccelerationPerMinute: Math.round(playsAcceleration * 100) / 100,
      sharesAccelerationPerMinute: Math.round(sharesAcceleration * 100) / 100,
      likesAccelerationPerMinute: Math.round(likesAcceleration * 100) / 100,
      commentsAccelerationPerMinute: Math.round(commentsAcceleration * 100) / 100,
      viewsAccelerationAvailable: Boolean(viewsAccelerationAvailable),
      playsAccelerationAvailable: Boolean(playsAccelerationAvailable),
      sharesAccelerationAvailable: Boolean(sharesAccelerationAvailable),
      likesAccelerationAvailable: Boolean(likesAccelerationAvailable),
      commentsAccelerationAvailable: Boolean(commentsAccelerationAvailable),
      accelerationPerMinute: Math.round(viewsAcceleration * 100) / 100,
      playsAvailable: playMetric.available,
      playCounterPresent: playMetric.available,
      viewsAvailable: viewMetric.available,
      sharesAvailable: shareMetric.available,
      likesAvailable: likeMetric.available,
      commentsAvailable: commentMetric.available,
      playsSampleCount: plays.sampleCount,
      viewsSampleCount: views.sampleCount,
      sharesSampleCount: shares.sampleCount,
      likesSampleCount: likes.sampleCount,
      commentsSampleCount: comments.sampleCount,
      sampleCount: samples.length,
      viewsWindowMinutes: Math.round(views.windowMinutes * 100) / 100,
      playsWindowMinutes: Math.round(plays.windowMinutes * 100) / 100,
      sharesWindowMinutes: Math.round(shares.windowMinutes * 100) / 100,
      likesWindowMinutes: Math.round(likes.windowMinutes * 100) / 100,
      commentsWindowMinutes: Math.round(comments.windowMinutes * 100) / 100
    };

    const nextEntry = { ...entry, samples, lastSeenAt: nowIso, lastRate: { ...rate, at: nowIso } };
    history[code] = nextEntry;
    observed[code] = rate;
  }

  const retained = Object.entries(history)
    .filter(([, entry]) => {
      const seenAt = Date.parse(entry && entry.lastSeenAt || '');
      return Number.isFinite(seenAt) && nowMs - seenAt <= CANDIDATE_METRIC_HISTORY_TTL_MS;
    })
    .sort((a, b) => String(b[1].lastSeenAt || '').localeCompare(String(a[1].lastSeenAt || '')))
    .slice(0, MAX_TRACKED_CANDIDATE_METRICS);
  state.candidateMomentum = Object.fromEntries(retained);
  return observed;
}

function classifyAudienceFit(item) {
  const text = [
    item && item.title, item && item.description,
    item && item.category_name, item && item.category_title,
    item && item.category
  ].filter(Boolean).join(' ').toLocaleLowerCase('fa-IR');

  const groups = [
    {
      score: 0,
      label: 'crime_or_incident_news',
      pattern: /(?:قتل|جنایت|آدم[\s‌-]*ربایی|سوءقصد|تیراندازی|کشته\s*شد|تصادف\s*مرگبار|حادثه\s*مرگبار|انفجار\s*مرگبار)/i
    },
    {
      score: 0,
      label: 'news_current_affairs',
      pattern: /(?:خبر\s*فوری|اخبار|گزارش\s*خبری|تحلیل\s*سیاسی|انتخابات|مجلس|دولت|مذاکره|تحولات\s*(?:منطقه|جهان)|سیاست|سیاسی)/i
    },
    {
      score: 4,
      label: 'video_games',
      pattern: /(?:\bgta(?:\s*(?:v|5))?\b|grand theft auto|جی\s*تی\s*ای(?:\s*(?:وی|۵|5))?|minecraft|ماین.?کرفت|roblox|fortnite|free\s*fire|call\s*of\s*duty|gameplay|video games?|گیم[\s‌-]*پلی|بازی[\s‌-]*(?:کامپیوتری|ویدئویی|رایانه.?ای))/i
    },
    {
      score: 2,
      label: 'pets_animals',
      pattern: /(?:\b(?:cats?|kittens?|dogs?|pupp(?:y|ies)|pets?|birds?|parrots?|rabbits?|squirrels?|hamsters?|wildlife)\b|گربه|سگ|توله|حیوان|جانور|پرنده|طوطی|خرگوش|سنجاب|همستر|حیات.?وحش)/i
    },
    {
      score: 3,
      label: 'comedy_entertainment',
      pattern: /(?:طنز|خنده|خنده.?دار|بامزه|کمدی|شوخی|سرگرمی|استند.?آپ|دوربین.?مخفی|سوتی|واکنش.?خنده.?دار)/i
    },
    {
      score: 3,
      label: 'practical_tutorial',
      pattern: /(?:ترفند|آموزش|چگونه|روشِ?\s|روش\s|راهنما|کاربردی|نکته.?آموزشی|تعمیر|ساختن?|آشپزی|طرز.?تهیه|طرز.?پخت|دستور.?تهیه|مهارت)/i
    },
    {
      score: 3,
      label: 'celebrity_pop_culture',
      pattern: /(?:سلبریتی|بازیگر|خواننده|هنرمند|مجری|فوتبالیست|چهره.?معروف|ستاره|بهنام.?بانی|بهرام.?افشاری|حواشی.?چهره)/i
    },
    {
      score: 2,
      label: 'secondary_interest',
      pattern: /(?:فوتبال|ورزش|کشتی|بسکتبال|غذا|خوراک|حیوان|طبیعت|جنگل|منظره|حیات.?وحش|سفر|گردشگری|دانستنی|معما|راز|علمی|خودرو|ماشین)/i
    }
  ];
  return groups.find(group => group.pattern.test(text)) || { score: 1, label: 'general' };
}


function candidateTopicKey(item, audienceFit = classifyAudienceFit(item)) {
  const feedTag = String(item && item.feed_tag || '').trim().toLocaleLowerCase('fa-IR');
  if (feedTag && feedTag !== 'all') return 'feed:' + feedTag;
  const categoryId = String(item && item.category_id != null ? item.category_id : '').trim();
  if (categoryId) return 'category:' + categoryId;
  const categoryLabel = String(item && (item.category_name || item.category_title) || '')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('fa-IR');
  if (categoryLabel) return 'category-label:' + categoryLabel;
  return 'audience:' + audienceFit.label;
}

function durationPreferenceScore(item) {
  const raw = item && item.duration;
  if (raw === undefined || raw === null || raw === '') return 50;
  const duration = num(raw, -1);
  if (duration < MIN_DURATION_SECONDS) return 0;
  if (duration <= 30) return 100;
  if (duration <= 60) return 90;
  if (duration <= 100) return 75;
  if (duration <= 180) return 55;
  if (duration <= 600) return 30;
  return 10;
}

function logScaleScore(value, ceiling) {
  const n = Math.max(0, num(value));
  const cap = Math.max(1, num(ceiling, 1));
  return Math.max(0, Math.min(100, Math.log1p(n) / Math.log1p(cap) * 100));
}

function summarizeTopicDemand(entries) {
  const groups = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const key = String(entry && entry.topicKey || '');
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }

  const result = {};
  for (const [key, group] of groups.entries()) {
    const growing = group.filter(entry => entry.accelerationEvidence && entry.accelerationEvidence.passed === true);
    const velocities = growing.map(entry => {
      const metric = entry.accelerationEvidence.metric;
      return metric === 'plays' ? num(entry.momentum.playsPerMinute)
        : metric === 'views' ? num(entry.momentum.viewsPerMinute)
          : metric === 'shares' ? num(entry.momentum.sharesPerMinute)
            : metric === 'likes' ? num(entry.momentum.likesPerMinute) : num(entry.momentum.commentsPerMinute);
    });
    const accelerations = growing.map(entry => {
      const metric = entry.accelerationEvidence.metric;
      return metric === 'plays' ? num(entry.momentum.playsAccelerationPerMinute)
        : metric === 'views'
          ? num(entry.momentum.viewsAccelerationPerMinute ?? entry.momentum.accelerationPerMinute)
          : metric === 'shares' ? num(entry.momentum.sharesAccelerationPerMinute)
            : metric === 'likes' ? num(entry.momentum.likesAccelerationPerMinute) : num(entry.momentum.commentsAccelerationPerMinute);
    });
    const averageVelocity = velocities.length
      ? velocities.reduce((sum, value) => sum + value, 0) / velocities.length : 0;
    const averageAcceleration = accelerations.length
      ? accelerations.reduce((sum, value) => sum + value, 0) / accelerations.length : 0;
    const growthShareScore = group.length ? growing.length / group.length * 100 : 0;
    const activityIntensityScores = growing.map(entry => {
      const metric = entry.accelerationEvidence.metric;
      const velocity = metric === 'plays' ? num(entry.momentum.playsPerMinute)
        : metric === 'views' ? num(entry.momentum.viewsPerMinute)
          : metric === 'shares' ? num(entry.momentum.sharesPerMinute)
            : metric === 'likes' ? num(entry.momentum.likesPerMinute) : num(entry.momentum.commentsPerMinute);
      const acceleration = metric === 'plays' ? num(entry.momentum.playsAccelerationPerMinute)
        : metric === 'views'
          ? num(entry.momentum.viewsAccelerationPerMinute ?? entry.momentum.accelerationPerMinute)
          : metric === 'shares' ? num(entry.momentum.sharesAccelerationPerMinute)
            : metric === 'likes' ? num(entry.momentum.likesAccelerationPerMinute) : num(entry.momentum.commentsAccelerationPerMinute);
      // Shares and likes have smaller natural counts than play/view counters;
      // normalize each against its own scale so a valid lower-tier signal remains visible.
      const velocityCeiling = metric === 'shares' || metric === 'comments' ? 1 : metric === 'likes' ? 10 : 20;
      const accelerationCeiling = metric === 'shares' || metric === 'comments' ? 0.25 : metric === 'likes' ? 2 : 5;
      return 0.6 * logScaleScore(velocity, velocityCeiling) +
        0.4 * logScaleScore(Math.max(0, acceleration), accelerationCeiling);
    });
    const activityIntensityScore = activityIntensityScores.length
      ? activityIntensityScores.reduce((sum, score) => sum + score, 0) / activityIntensityScores.length
      : 0;
    const breadthScore = logScaleScore(group.length, 10);
    // A single item cannot establish topic-wide demand. Require corroboration
    // from at least two distinct candidates in the current Filo feed scan.
    const demandScore = group.length < 2 || growing.length < 2 ? 0 :
      Math.round((0.55 * growthShareScore + 0.30 * activityIntensityScore + 0.15 * breadthScore) * 100) / 100;
    result[key] = {
      demandScore,
      candidateCount: group.length,
      growingCandidateCount: growing.length,
      averageVelocity: Math.round(averageVelocity * 100) / 100,
      averageAcceleration: Math.round(averageAcceleration * 100) / 100
    };
  }
  return result;
}

function candidateViralOpportunity(entry) {
  const momentum = entry && entry.momentum && typeof entry.momentum === 'object'
    ? entry.momentum : {};
  const gate = entry && entry.recencyMomentumEvidence;
  if (!gate || gate.passed !== true || !['plays', 'views'].includes(gate.metric)) {
    return {
      tier: -1,
      level: 'unmeasured',
      metric: null,
      velocityPerMinute: null,
      accelerationPerMinute: null,
      accelerationAvailable: false,
      sampleCount: 0,
      score: 0
    };
  }
  const candidates = [];
  const add = (metric, available, stalled, velocityValue, sampleValue, accelerationAvailable, accelerationValue) => {
    const velocity = velocityValue == null ? NaN : Number(velocityValue);
    const samples = Math.trunc(num(sampleValue, 0));
    if (available !== true || stalled === true || samples < MIN_ACCELERATION_SAMPLES ||
        !Number.isFinite(velocity) || velocity <= 0) return;
    const acceleration = accelerationValue == null ? NaN : Number(accelerationValue);
    candidates.push({
      metric,
      velocityPerMinute: velocity,
      sampleCount: samples,
      accelerationAvailable: accelerationAvailable === true && Number.isFinite(acceleration),
      accelerationPerMinute: accelerationAvailable === true && Number.isFinite(acceleration)
        ? acceleration : null
    });
  };
  add('plays', Boolean(entry && entry.playMetric && entry.playMetric.available),
    entry && entry.playCounterZeroStalled === true, momentum.playsPerMinute,
    momentum.playsSampleCount ?? momentum.sampleCount, momentum.playsAccelerationAvailable,
    momentum.playsAccelerationPerMinute);
  add('views', Boolean(entry && entry.viewMetric && entry.viewMetric.available),
    entry && entry.viewCounterStalled === true, momentum.viewsPerMinute,
    momentum.viewsSampleCount ?? momentum.sampleCount, momentum.viewsAccelerationAvailable,
    momentum.viewsAccelerationPerMinute ?? momentum.accelerationPerMinute);

  candidates.sort((a, b) =>
    b.velocityPerMinute - a.velocityPerMinute ||
    num(b.accelerationPerMinute, 0) - num(a.accelerationPerMinute, 0)
  );
  const strongest = candidates[0];
  if (!strongest) {
    return {
      tier: -1,
      level: 'unmeasured',
      metric: null,
      velocityPerMinute: null,
      accelerationPerMinute: null,
      accelerationAvailable: false,
      sampleCount: 0,
      score: 0
    };
  }

  const velocity = strongest.velocityPerMinute;
  const tier = velocity >= VIRAL_BREAKOUT_VELOCITY_PER_MINUTE ? 3
    : velocity >= VIRAL_STRONG_VELOCITY_PER_MINUTE ? 2
      : velocity >= VIRAL_EMERGING_VELOCITY_PER_MINUTE ? 1 : 0;
  const level = tier === 3 ? 'breakout'
    : tier === 2 ? 'strong'
      : tier === 1 ? 'emerging' : 'early_signal';
  const velocityScore = logScaleScore(velocity, 20);
  const accelerationScore = strongest.accelerationAvailable
    ? logScaleScore(Math.max(0, strongest.accelerationPerMinute), 1) : null;
  const score = accelerationScore === null
    ? velocityScore
    : 0.85 * velocityScore + 0.15 * accelerationScore;
  return {
    ...strongest,
    tier,
    level,
    score: Math.round(score * 100) / 100
  };
}

function candidateMomentumScore(entry) {
  const evidence = entry && entry.accelerationEvidence;
  if (!evidence || evidence.passed !== true) return 0;
  const momentum = entry.momentum || {};
  const config = {
    plays: {
      velocity: momentum.playsPerMinute,
      acceleration: momentum.playsAccelerationPerMinute,
      velocityCeiling: 20,
      accelerationCeiling: 5
    },
    views: {
      velocity: momentum.viewsPerMinute,
      acceleration: momentum.viewsAccelerationPerMinute ?? momentum.accelerationPerMinute,
      velocityCeiling: 20,
      accelerationCeiling: 5
    },
    shares: {
      velocity: momentum.sharesPerMinute,
      acceleration: momentum.sharesAccelerationPerMinute,
      velocityCeiling: 1,
      accelerationCeiling: 0.25
    },
    likes: {
      velocity: momentum.likesPerMinute,
      acceleration: momentum.likesAccelerationPerMinute,
      velocityCeiling: 10,
      accelerationCeiling: 2
    },
    comments: {
      velocity: momentum.commentsPerMinute,
      acceleration: momentum.commentsAccelerationPerMinute,
      velocityCeiling: 1,
      accelerationCeiling: 0.25
    }
  }[evidence.metric];
  if (!config) return 0;
  const velocity = Number(config.velocity);
  if (!Number.isFinite(velocity) || velocity <= 0) return 0;
  const velocityScore = logScaleScore(velocity, config.velocityCeiling);
  const acceleration = Number(config.acceleration);
  // A missing acceleration sample must not erase already verified positive velocity.
  if (evidence.accelerationAvailable !== true || !Number.isFinite(acceleration)) {
    return velocityScore;
  }
  return 0.70 * velocityScore +
    0.30 * logScaleScore(Math.max(0, acceleration), config.accelerationCeiling);
}

function isInsufficientAccelerationSampleReason(reason) {
  return [
    'insufficient_independent_samples',
    'insufficient_play_samples',
    'insufficient_view_samples',
    'insufficient_share_samples',
    'insufficient_like_samples',
    'insufficient_comment_samples'
  ].includes(String(reason || ''));
}

function candidateAccelerationEvidence(entry) {
  const momentum = entry && entry.momentum && typeof entry.momentum === 'object' ? entry.momentum : {};
  const playCounterAvailable = Boolean(entry && entry.playMetric && entry.playMetric.available);
  const playCounterZeroStalled = Boolean(entry && entry.playCounterZeroStalled === true);
  const viewCounterAvailable = Boolean(entry && entry.viewMetric && entry.viewMetric.available);
  const viewCounterStalled = Boolean(entry && entry.viewCounterStalled === true);
  const shareCounterAvailable = Boolean(entry && entry.shareMetric && entry.shareMetric.available);
  const shareCounterStalled = Boolean(entry && entry.shareCounterStalled === true);
  const likeCounterAvailable = Boolean(entry && entry.likeMetric && entry.likeMetric.available);
  const likeCounterStalled = Boolean(entry && entry.likeCounterStalled === true);
  const commentCounterAvailable = Boolean(entry && entry.commentMetric && entry.commentMetric.available);
  const commentCounterStalled = Boolean(entry && entry.commentCounterStalled === true);

  const playSampleCount = Math.trunc(num(momentum.playsSampleCount ?? momentum.sampleCount, 0));
  const viewSampleCount = Math.trunc(num(momentum.viewsSampleCount ?? momentum.sampleCount, 0));
  const shareSampleCount = Math.trunc(num(momentum.sharesSampleCount ?? momentum.sampleCount, 0));
  const likeSampleCount = Math.trunc(num(momentum.likesSampleCount ?? momentum.sampleCount, 0));
  const commentSampleCount = Math.trunc(num(momentum.commentsSampleCount ?? momentum.sampleCount, 0));

  const playVelocity = momentum.playsPerMinute == null ? null : Number(momentum.playsPerMinute);
  const viewVelocity = momentum.viewsPerMinute == null ? null : Number(momentum.viewsPerMinute);
  const shareVelocity = momentum.sharesPerMinute == null ? null : Number(momentum.sharesPerMinute);
  const likeVelocity = momentum.likesPerMinute == null ? null : Number(momentum.likesPerMinute);
  const commentVelocity = momentum.commentsPerMinute == null ? null : Number(momentum.commentsPerMinute);

  const playAcceleration = momentum.playsAccelerationPerMinute == null ? null : Number(momentum.playsAccelerationPerMinute);
  const viewAccelerationRaw = momentum.viewsAccelerationPerMinute ?? momentum.accelerationPerMinute;
  const viewAcceleration = viewAccelerationRaw == null ? null : Number(viewAccelerationRaw);
  const shareAcceleration = momentum.sharesAccelerationPerMinute == null ? null : Number(momentum.sharesAccelerationPerMinute);
  const likeAcceleration = momentum.likesAccelerationPerMinute == null ? null : Number(momentum.likesAccelerationPerMinute);
  const commentAcceleration = momentum.commentsAccelerationPerMinute == null ? null : Number(momentum.commentsAccelerationPerMinute);

  // Reach signals lead. A lower-tier metric is considered only when every higher
  // counter is unavailable or has a sufficiently sampled, demonstrably flat history.
  const usablePlayVelocity = playCounterAvailable && !playCounterZeroStalled &&
    playSampleCount >= MIN_ACCELERATION_SAMPLES && Number.isFinite(playVelocity);
  const usableViewVelocity = viewSampleCount >= MIN_ACCELERATION_SAMPLES &&
    Number.isFinite(viewVelocity);
  const usableShareVelocity = shareCounterAvailable && shareSampleCount >= MIN_ACCELERATION_SAMPLES &&
    Number.isFinite(shareVelocity);
  const usableLikeVelocity = likeCounterAvailable && likeSampleCount >= MIN_ACCELERATION_SAMPLES &&
    Number.isFinite(likeVelocity);
  const usableCommentVelocity = commentCounterAvailable && commentSampleCount >= MIN_ACCELERATION_SAMPLES &&
    Number.isFinite(commentVelocity);

  if (usablePlayVelocity) {
    const accelerationAvailable = momentum.playsAccelerationAvailable === true &&
      Number.isFinite(playAcceleration);
    const acceleration = accelerationAvailable ? playAcceleration : 0;
    const passed = playVelocity >= MIN_MEASURED_VELOCITY_PER_MINUTE;
    return {
      passed,
      reason: !passed ? 'play_velocity_below_minimum'
        : accelerationAvailable && acceleration > 0 ? 'positive_play_acceleration'
          : 'positive_play_velocity_without_acceleration_bonus',
      metric: 'plays', sampleCount: playSampleCount, minimumSamples: MIN_ACCELERATION_SAMPLES,
      minimumVelocityPerMinute: MIN_MEASURED_VELOCITY_PER_MINUTE,
      velocityPerMinute: playVelocity, accelerationPerMinute: acceleration, accelerationAvailable
    };
  }

  if (usableViewVelocity && !viewCounterStalled &&
      (!playCounterAvailable || playCounterZeroStalled || !usablePlayVelocity)) {
    const accelerationAvailable = momentum.viewsAccelerationAvailable === true &&
      Number.isFinite(viewAcceleration);
    const acceleration = accelerationAvailable ? viewAcceleration : 0;
    const passed = viewVelocity >= MIN_MEASURED_VELOCITY_PER_MINUTE;
    const fallbackReason = playCounterZeroStalled ? 'play_counter_zero_stalled'
      : playCounterAvailable ? 'play_velocity_unavailable' : 'play_counter_unavailable';
    return {
      passed,
      reason: !passed ? 'view_velocity_below_minimum'
        : accelerationAvailable && acceleration > 0 ? 'positive_view_acceleration_fallback'
          : 'positive_view_velocity_without_acceleration_bonus',
      metric: 'views', fallbackReason, sampleCount: viewSampleCount,
      minimumSamples: MIN_ACCELERATION_SAMPLES, minimumVelocityPerMinute: MIN_MEASURED_VELOCITY_PER_MINUTE,
      velocityPerMinute: viewVelocity, accelerationPerMinute: acceleration, accelerationAvailable
    };
  }

  if (usableShareVelocity && !shareCounterStalled &&
      (!viewCounterAvailable || viewCounterStalled) &&
      (!playCounterAvailable || playCounterZeroStalled)) {
    const accelerationAvailable = momentum.sharesAccelerationAvailable === true &&
      Number.isFinite(shareAcceleration);
    const acceleration = accelerationAvailable ? shareAcceleration : 0;
    const passed = shareVelocity >= MIN_SHARES_VELOCITY_PER_MINUTE;
    const fallbackReason = playCounterZeroStalled
      ? 'play_counter_zero_stalled_and_view_counter_unavailable_or_stalled'
      : 'play_and_view_counters_unavailable_or_stalled';
    return {
      passed,
      reason: !passed ? 'share_velocity_below_minimum'
        : accelerationAvailable && acceleration > 0 ? 'positive_share_acceleration_fallback'
          : 'positive_share_velocity_without_acceleration_bonus',
      metric: 'shares', fallbackReason, sampleCount: shareSampleCount,
      minimumSamples: MIN_ACCELERATION_SAMPLES,
      minimumVelocityPerMinute: MIN_SHARES_VELOCITY_PER_MINUTE,
      velocityPerMinute: shareVelocity, accelerationPerMinute: acceleration, accelerationAvailable
    };
  }

  const shareRateObserved = Number.isFinite(shareVelocity) && shareSampleCount >= 2;
  if (usableLikeVelocity && !likeCounterStalled &&
      (!viewCounterAvailable || viewCounterStalled) &&
      (!shareCounterAvailable || shareCounterStalled || !shareRateObserved) &&
      (!playCounterAvailable || playCounterZeroStalled)) {
    const accelerationAvailable = momentum.likesAccelerationAvailable === true &&
      Number.isFinite(likeAcceleration);
    const acceleration = accelerationAvailable ? likeAcceleration : 0;
    const passed = likeVelocity >= MIN_LIKES_VELOCITY_PER_MINUTE;
    const fallbackReason = playCounterZeroStalled
      ? 'play_counter_zero_stalled_and_view_share_counters_unavailable_or_stalled'
      : 'play_view_share_counters_unavailable_or_stalled';
    return {
      passed,
      reason: !passed ? 'like_velocity_below_minimum'
        : accelerationAvailable && acceleration > 0 ? 'positive_like_acceleration_fallback'
          : 'positive_like_velocity_without_acceleration_bonus',
      metric: 'likes', fallbackReason, sampleCount: likeSampleCount,
      minimumSamples: MIN_ACCELERATION_SAMPLES,
      minimumVelocityPerMinute: MIN_LIKES_VELOCITY_PER_MINUTE,
      velocityPerMinute: likeVelocity, accelerationPerMinute: acceleration, accelerationAvailable
    };
  }

  // Comments are the fifth/lowest-priority signal. They can qualify a candidate
  // only when plays, views, shares and likes are absent or proven flat; comment
  // volume can never override a live higher-priority reach counter.
  const likeRateObserved = Number.isFinite(likeVelocity) && likeSampleCount >= 2;
  if (usableCommentVelocity && !commentCounterStalled &&
      (!viewCounterAvailable || viewCounterStalled) &&
      (!shareCounterAvailable || shareCounterStalled || !shareRateObserved) &&
      (!likeCounterAvailable || likeCounterStalled || !likeRateObserved) &&
      (!playCounterAvailable || playCounterZeroStalled)) {
    const accelerationAvailable = momentum.commentsAccelerationAvailable === true &&
      Number.isFinite(commentAcceleration);
    const acceleration = accelerationAvailable ? commentAcceleration : 0;
    const passed = commentVelocity >= MIN_COMMENTS_VELOCITY_PER_MINUTE;
    return {
      passed,
      reason: !passed ? 'comment_velocity_below_minimum'
        : accelerationAvailable && acceleration > 0 ? 'positive_comment_acceleration_fallback'
          : 'positive_comment_velocity_without_acceleration_bonus',
      metric: 'comments',
      fallbackReason: 'play_view_share_like_counters_unavailable_or_stalled',
      sampleCount: commentSampleCount,
      minimumSamples: MIN_ACCELERATION_SAMPLES,
      minimumVelocityPerMinute: MIN_COMMENTS_VELOCITY_PER_MINUTE,
      velocityPerMinute: commentVelocity,
      accelerationPerMinute: acceleration,
      accelerationAvailable
    };
  }

  const reason = playCounterAvailable && !playCounterZeroStalled
    ? playSampleCount < MIN_ACCELERATION_SAMPLES ? 'insufficient_play_samples'
      : 'play_acceleration_unavailable_and_view_acceleration_unavailable'
    : viewCounterAvailable && !viewCounterStalled
      ? viewSampleCount < MIN_ACCELERATION_SAMPLES ? 'insufficient_view_samples'
        : 'view_velocity_unavailable'
      : shareCounterAvailable && !shareCounterStalled
        ? shareSampleCount < MIN_ACCELERATION_SAMPLES ? 'insufficient_share_samples'
          : 'share_velocity_unavailable'
        : likeCounterAvailable && !likeCounterStalled
          ? likeSampleCount < MIN_ACCELERATION_SAMPLES ? 'insufficient_like_samples'
            : 'like_velocity_unavailable'
          : commentCounterAvailable
            ? commentSampleCount < MIN_ACCELERATION_SAMPLES ? 'insufficient_comment_samples'
              : 'comment_velocity_unavailable'
            : 'insufficient_independent_samples';
  return {
    passed: false,
    reason,
    metric: null,
    sampleCount: Math.max(playSampleCount, viewSampleCount, shareSampleCount, likeSampleCount, commentSampleCount),
    minimumSamples: MIN_ACCELERATION_SAMPLES,
    minimumVelocityPerMinute: commentCounterAvailable && (!viewCounterAvailable || viewCounterStalled) &&
      (!shareCounterAvailable || shareCounterStalled) && (!likeCounterAvailable || likeCounterStalled)
      ? MIN_COMMENTS_VELOCITY_PER_MINUTE
      : likeCounterAvailable && (!viewCounterAvailable || viewCounterStalled) &&
        (!shareCounterAvailable || shareCounterStalled)
        ? MIN_LIKES_VELOCITY_PER_MINUTE
        : shareCounterAvailable && (!viewCounterAvailable || viewCounterStalled)
          ? MIN_SHARES_VELOCITY_PER_MINUTE : MIN_MEASURED_VELOCITY_PER_MINUTE,
    velocityPerMinute: null,
    accelerationPerMinute: null,
    accelerationAvailable: false
  };
}
const MAX_PERMISSION_HINT_FALLBACK_AGE_HOURS = CATEGORY_LOOKBACK_HOURS;
const MAX_PERMISSION_HINT_FALLBACK_CANDIDATES = 36;
const MAX_PERSISTED_RESERVE_DETAIL_CHECKS = 20;
const MIN_TREND_FALLBACK_PLAY_COUNT = 10;
const MIN_TREND_FALLBACK_VIEW_COUNT = 500;
const MIN_TREND_FALLBACK_SHARE_COUNT = 20;
const MIN_TREND_FALLBACK_LIKE_COUNT = 100;
const MIN_TREND_FALLBACK_COMMENT_COUNT = 10;
const MIN_TREND_FALLBACK_SCORE = 35;

// Popularity thresholds rise with content age: cumulative totals must not make
// a month-old upload look like a current breakout. These are conservative
// guardrails, not substitutes for measured per-minute velocity.
function trendPopularityFallbackThresholds(ageHours) {
  const age = Number(ageHours);
  if (!Number.isFinite(age) || age < 0) {
    return { plays: Infinity, views: Infinity, shares: Infinity, likes: Infinity, comments: Infinity, trend: Infinity };
  }
  if (age > 168) return { plays: 250, views: 25000, shares: 500, likes: 2500, comments: 500, trend: 50 };
  if (age > 72) return { plays: 75, views: 5000, shares: 150, likes: 750, comments: 150, trend: 40 };
  if (age > 24) return { plays: 25, views: 1500, shares: 50, likes: 300, comments: 75, trend: 35 };
  return {
    plays: MIN_TREND_FALLBACK_PLAY_COUNT,
    views: MIN_TREND_FALLBACK_VIEW_COUNT,
    shares: MIN_TREND_FALLBACK_SHARE_COUNT,
    likes: MIN_TREND_FALLBACK_LIKE_COUNT,
    comments: MIN_TREND_FALLBACK_COMMENT_COUNT,
    trend: MIN_TREND_FALLBACK_SCORE
  };
}

// Absolute-counter fallback is a ranking signal, not a velocity estimate.
// Metric order mirrors the channel policy: plays -> views -> shares -> likes.
// The selected counter only queues a fresh detail check; it never grants rights.
const ABSOLUTE_ENGAGEMENT_PRIORITY = Object.freeze({ plays: 5, views: 4, shares: 3, likes: 2, comments: 1 });

function absoluteEngagementSnapshot(entry = {}) {
  const counters = [
    { metric: 'plays', snapshot: entry.playMetric, stalled: entry.playCounterZeroStalled === true },
    { metric: 'views', snapshot: entry.viewMetric, stalled: entry.viewCounterStalled === true },
    { metric: 'shares', snapshot: entry.shareMetric, stalled: entry.shareCounterStalled === true },
    { metric: 'likes', snapshot: entry.likeMetric, stalled: entry.likeCounterStalled === true },
    { metric: 'comments', snapshot: entry.commentMetric }
  ];
  for (const counter of counters) {
    if (!counter.snapshot || counter.snapshot.available !== true) continue;
    const value = num(counter.snapshot.value, 0);
    if (value > 0) return { metric: counter.metric, value };
  }
  return null;
}

function qualifiedAbsoluteEngagementSnapshot(entry = {}) {
  const thresholds = trendPopularityFallbackThresholds(entry.ageHours);
  const counters = [
    { metric: 'plays', snapshot: entry.playMetric },
    { metric: 'views', snapshot: entry.viewMetric },
    { metric: 'shares', snapshot: entry.shareMetric },
    { metric: 'likes', snapshot: entry.likeMetric },
    { metric: 'comments', snapshot: entry.commentMetric }
  ];
  for (const counter of counters) {
    if (!counter.snapshot || counter.snapshot.available !== true) continue;
    const value = num(counter.snapshot.value, 0);
    if (value >= num(thresholds[counter.metric], Infinity)) {
      return { metric: counter.metric, value };
    }
  }
  return null;
}

function compareAbsoluteEngagement(a, b) {
  const left = qualifiedAbsoluteEngagementSnapshot(a);
  const right = qualifiedAbsoluteEngagementSnapshot(b);
  const priority = snapshot => snapshot ? ABSOLUTE_ENGAGEMENT_PRIORITY[snapshot.metric] || 0 : 0;
  const priorityDifference = priority(right) - priority(left);
  if (priorityDifference) return priorityDifference;
  const countDifference = num(right && right.value, 0) - num(left && left.value, 0);
  if (countDifference) return countDifference;
  const leftAge = Number.isFinite(Number(a && a.ageHours)) ? Number(a.ageHours) : Number.POSITIVE_INFINITY;
  const rightAge = Number.isFinite(Number(b && b.ageHours)) ? Number(b.ageHours) : Number.POSITIVE_INFINITY;
  return leftAge - rightAge || num(b && b.rankingScore, 0) - num(a && a.rankingScore, 0);
}

// A candidate enters this fallback only when measured velocity has not passed
// and at least one current counter clears the age-adjusted popularity floor.
// Small positive counters alone are not evidence of an earning opportunity.
function isPermissionHintFallbackCandidate(entry) {
  if (!entry || !entry.item) return false;
  const age = Number(entry.ageHours);
  if (!Number.isFinite(age) || age < 0 || age > MAX_PERMISSION_HINT_FALLBACK_AGE_HOURS) return false;
  if (entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed === true) return false;
  return Boolean(qualifiedAbsoluteEngagementSnapshot(entry));
}

function buildCandidateDetailCheckQueue(ranked = [], accelerationQualified = []) {
  const permissionHintFallback = (Array.isArray(ranked) ? ranked : [])
    .filter(isPermissionHintFallbackCandidate)
    .sort(compareAbsoluteEngagement)
    .slice(0, MAX_PERMISSION_HINT_FALLBACK_CANDIDATES)
    .map(entry => {
      const absoluteEngagement = qualifiedAbsoluteEngagementSnapshot(entry);
      return {
        ...entry,
        selectionMode: 'absolute_engagement_fallback',
        rankingMetric: absoluteEngagement ? absoluteEngagement.metric : 'absolute_engagement',
        absoluteEngagement
      };
    });
  const queue = [];
  const seen = new Set();
  for (const entry of [
    ...(Array.isArray(accelerationQualified) ? accelerationQualified : []),
    ...permissionHintFallback
  ]) {
    const code = String(entry && entry.item && entry.item.video_code || '').trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    queue.push(entry);
  }
  return { permissionHintFallback, candidatesForDetailCheck: queue };
}

function buildLastResortNativeFallbackQueue(
  ranked = [], now = Date.now(), ledger = {}, limit = MAX_LAST_RESORT_NATIVE_DETAIL_CHECKS
) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const maxItems = Math.max(0, Math.min(
    MAX_LAST_RESORT_NATIVE_DETAIL_CHECKS,
    Math.trunc(num(limit, MAX_LAST_RESORT_NATIVE_DETAIL_CHECKS))
  ));
  if (!maxItems || !Array.isArray(ranked)) return [];

  return ranked
    .filter(entry => {
      const item = entry && entry.item;
      const code = String(item && item.video_code || '').trim();
      const age = Number(entry && entry.ageHours);
      if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) return false;
      if (isSourceAlreadyAttempted(ledger, code)) return false;
      if (!Number.isFinite(age) || age < 0 || age > CATEGORY_LOOKBACK_HOURS) return false;
      // Emergency mode may relax measured momentum, never the quality floor.
      const measured = Boolean(entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed === true);
      const absolute = qualifiedAbsoluteEngagementSnapshot(entry);
      const noMetrics = isFreshNoMetricsCandidate(entry, nowMs);
      return (measured || Boolean(absolute) || noMetrics) &&
        isWithinFiloLookback(item, nowMs, CATEGORY_LOOKBACK_HOURS);
    })
    // Keep the shared diversity-first ranking order, then measured momentum,
    // relevance, feed hints and freshness. No random or arbitrary content fill.
    .slice(0, maxItems)
    .map(entry => {
      const measured = Boolean(entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed === true);
      const absolute = qualifiedAbsoluteEngagementSnapshot(entry);
      const noMetrics = !measured && !absolute && isFreshNoMetricsCandidate(entry, nowMs);
      return {
        ...entry,
        detailProbeOnly: noMetrics,
        noMetricsFallback: noMetrics,
        lastResortNativeFallback: true,
        selectionMode: noMetrics ? 'one_time_last_resort_no_metrics_fallback' : 'one_time_last_resort_native_catalog'
      };
    });
}

function emergencyAudienceRepairFields({
  enabled = false,
  requestFormat = '',
  checkboxStates = {},
  preSubmitWrites = {},
  controlAvailability = {}
} = {}) {
  // The exception is only for the native multipart form where the request
  // cannot be safely rebuilt and the corresponding audience control truly
  // does not exist. A present-but-unchecked control is NOT "unavailable".
  if (enabled !== true || requestFormat !== 'multipart') return [];
  if (preSubmitWrites.isMadeByMe !== true || preSubmitWrites.hasComment !== true) return [];
  return ['madeForKids', 'over18'].filter(field =>
    preSubmitWrites[field] !== true && controlAvailability[field] === false
  );
}

function evaluateLastResortFallbackGate({
  enabled = false,
  runId = '',
  previousRunId = '',
  previousFallbackAt = '',
  now = Date.now(),
  minimumGapMs = MIN_PUBLISH_GAP_MS
} = {}) {
  if (enabled !== true) return { allowed: false, reason: 'fallback_not_enabled' };
  const token = String(runId || '').trim();
  if (!token) return { allowed: false, reason: 'fallback_run_id_missing' };
  if (token === String(previousRunId || '').trim()) {
    return { allowed: false, reason: 'fallback_already_used_in_this_workflow_run' };
  }
  const prior = Date.parse(previousFallbackAt || '');
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const minGap = Math.max(0, Number(minimumGapMs) || MIN_PUBLISH_GAP_MS);
  if (Number.isFinite(prior) && prior > nowMs + 60_000) {
    return { allowed: false, reason: 'previous_empty_slot_fallback_timestamp_is_in_the_future' };
  }
  if (Number.isFinite(prior) && prior <= nowMs && nowMs - prior < minGap) {
    return {
      allowed: false,
      reason: 'previous_empty_slot_fallback_still_within_35_minute_minimum_slot',
      retryAfterAt: new Date(prior + minGap).toISOString()
    };
  }
  return { allowed: true, reason: 'one_empty_slot_fallback_available' };
}

function buildPermissionHintMetricProbeQueue(
  ranked = [], alreadyQueued = [], ledger = {}, now = Date.now(),
  limit = MAX_PERMISSION_HINT_METRIC_PROBES
) {
  const maxItems = Math.max(0, Math.min(MAX_PERMISSION_HINT_METRIC_PROBES,
    Math.trunc(num(limit, MAX_PERMISSION_HINT_METRIC_PROBES))));
  if (!maxItems || !Array.isArray(ranked)) return [];
  const seen = new Set((Array.isArray(alreadyQueued) ? alreadyQueued : [])
    .map(entry => String(entry && entry.item && entry.item.video_code || '').trim())
    .filter(Boolean));

  return ranked
    .filter(entry => {
      const item = entry && entry.item;
      const code = String(item && item.video_code || '').trim();
      if (!/^[A-Za-z0-9_-]{5,40}$/.test(code) || seen.has(code)) return false;
      if (!isFlag(item.can_republish) || isSourceAlreadyAttempted(ledger, code)) return false;
      if (!Number.isFinite(Number(entry.ageHours)) || entry.ageHours < 0 ||
          entry.ageHours > CATEGORY_LOOKBACK_HOURS) return false;
      return isWithinFiloLookback(item, now, CATEGORY_LOOKBACK_HOURS);
    })
    .sort((a, b) =>
      Number(b.feedHintScore || 0) - Number(a.feedHintScore || 0) ||
      Number(a.ageHours) - Number(b.ageHours) ||
      Number(b.rankingScore || 0) - Number(a.rankingScore || 0)
    )
    .slice(0, maxItems)
    .map(entry => ({
      ...entry,
      detailProbeOnly: true,
      selectionMode: 'explicit_permission_metric_probe'
    }));
}

function buildNoMetricsFallbackQueue(
  ranked = [], alreadyQueued = [], ledger = {}, now = Date.now(),
  limit = MAX_NO_METRICS_FALLBACK_CANDIDATES
) {
  const maxItems = Math.max(0, Math.min(MAX_NO_METRICS_FALLBACK_CANDIDATES,
    Math.trunc(num(limit, MAX_NO_METRICS_FALLBACK_CANDIDATES))));
  if (!maxItems || !Array.isArray(ranked)) return [];
  const seen = new Set((Array.isArray(alreadyQueued) ? alreadyQueued : [])
    .map(entry => String(entry && entry.item && entry.item.video_code || '').trim())
    .filter(Boolean));
  return ranked
    .filter(entry => {
      const item = entry && entry.item;
      const code = String(item && item.video_code || '').trim();
      if (!/^[A-Za-z0-9_-]{5,40}$/.test(code) || seen.has(code)) return false;
      if (isSourceAlreadyAttempted(ledger, code)) return false;
      return isFreshNoMetricsCandidate(entry, now);
    })
    .sort((a, b) =>
      Number(a.recentCategoryPenalty || 0) - Number(b.recentCategoryPenalty || 0) ||
      Number(b.externalTopicTrendScore || 0) - Number(a.externalTopicTrendScore || 0) ||
      Number(b.topicDemandScore || 0) - Number(a.topicDemandScore || 0) ||
      Number(b.audienceFitRankScore || 0) - Number(a.audienceFitRankScore || 0) ||
      Number(b.freshnessScore || 0) - Number(a.freshnessScore || 0) ||
      Number(b.durationPreferenceScore || 0) - Number(a.durationPreferenceScore || 0) ||
      Number(a.ageHours || Infinity) - Number(b.ageHours || Infinity) ||
      Number(b.rankingScore || 0) - Number(a.rankingScore || 0)
    )
    .slice(0, maxItems)
    .map(entry => ({
      ...entry,
      detailProbeOnly: true,
      noMetricsFallback: true,
      selectionMode: 'no_metrics_freshness_trend_fallback',
      rankingMetric: 'freshness_trend'
    }));
}


function isRecentFreshnessFallbackDetailAllowed(entry, now = Date.now()) {
  const age = Number(entry && entry.ageHours);
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return Boolean(entry && entry.recentFreshnessFallback === true &&
    Number.isFinite(age) && age >= 0 && age <= CATEGORY_LOOKBACK_HOURS &&
    entry.item && isWithinFiloLookback(entry.item, nowMs, CATEGORY_LOOKBACK_HOURS));
}

// This lane does not interpret missing/zero/weak counters as popularity. It is
// deliberately the final bounded probe lane: measured velocity and qualified
// cumulative engagement stay ahead of it. The live detailGate and pre-submit
// permission recheck remain mandatory, so this queue never grants publication rights.
function buildRecentFreshnessFallbackQueue(
  ranked = [], alreadyQueued = [], ledger = {}, now = Date.now(),
  limit = MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES
) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const maxItems = Math.max(0, Math.min(
    MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES,
    Math.trunc(num(limit, MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES))
  ));
  if (!maxItems || !Array.isArray(ranked)) return [];
  const seen = new Set((Array.isArray(alreadyQueued) ? alreadyQueued : [])
    .map(entry => String(entry && entry.item && entry.item.video_code || '').trim())
    .filter(Boolean));

  return ranked
    .filter(entry => {
      const item = entry && entry.item;
      const code = String(item && item.video_code || '').trim();
      const age = Number(entry && entry.ageHours);
      if (!/^[A-Za-z0-9_-]{5,40}$/.test(code) || seen.has(code) ||
          isSourceAlreadyAttempted(ledger, code)) return false;
      if (!Number.isFinite(age) || age < 0 || age > CATEGORY_LOOKBACK_HOURS ||
          !isWithinFiloLookback(item, nowMs, CATEGORY_LOOKBACK_HOURS)) return false;
      if (entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed === true) return false;
      if (qualifiedAbsoluteEngagementSnapshot(entry)) return false;
      return true;
    })
    .sort((a, b) =>
      num(a.recentTopicCount, 0) - num(b.recentTopicCount, 0) ||
      num(b.freshnessScore, 0) - num(a.freshnessScore, 0) ||
      Math.max(num(b.externalTopicTrendScore, 0), num(b.topicDemandScore, 0)) -
        Math.max(num(a.externalTopicTrendScore, 0), num(a.topicDemandScore, 0)) ||
      num(b.feedHintScore, 0) - num(a.feedHintScore, 0) ||
      num(b.audienceFitScore, 0) - num(a.audienceFitScore, 0) ||
      num(b.durationPreferenceScore, 0) - num(a.durationPreferenceScore, 0) ||
      Number(a.ageHours) - Number(b.ageHours) ||
      num(b.rankingScore, 0) - num(a.rankingScore, 0)
    )
    .slice(0, maxItems)
    .map(entry => ({
      ...entry,
      detailProbeOnly: true,
      recentFreshnessFallback: true,
      selectionMode: 'recent_freshness_permission_probe',
      rankingMetric: 'freshness'
    }));
}

function topicDiversityMetricEvidence(entry = {}) {
  const item = entry.item && typeof entry.item === 'object' ? entry.item : {};
  const metrics = {
    playMetric: entry.playMetric || candidateMetricSnapshot(item, ['play_count', 'plays', 'playCount']),
    viewMetric: entry.viewMetric || candidateMetricSnapshot(item, ['visit_count', 'view_count', 'views', 'visits']),
    shareMetric: entry.shareMetric || candidateMetricSnapshot(item, [
      'share_count', 'shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards'
    ]),
    likeMetric: entry.likeMetric || candidateMetricSnapshot(item, [
      'favorite_count', 'favoriteCount', 'favorites_count', 'favoritesCount',
      'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes'
    ]),
    commentMetric: entry.commentMetric || candidateMetricSnapshot(item, ['comment_count', 'commentCount', 'comments_count', 'commentsCount', 'total_comments', 'totalComments', 'comments'])
  };
  if (areAllEngagementMetricsUnavailable(metrics)) {
    return { available: false, metric: null, value: null };
  }
  const floors = [
    { metric: 'plays', snapshot: metrics.playMetric, floor: TOPIC_DIVERSITY_MIN_PLAYS },
    { metric: 'views', snapshot: metrics.viewMetric, floor: TOPIC_DIVERSITY_MIN_VIEWS },
    { metric: 'shares', snapshot: metrics.shareMetric, floor: TOPIC_DIVERSITY_MIN_SHARES },
    { metric: 'likes', snapshot: metrics.likeMetric, floor: TOPIC_DIVERSITY_MIN_LIKES },
    { metric: 'comments', snapshot: metrics.commentMetric, floor: TOPIC_DIVERSITY_MIN_COMMENTS }
  ];
  const passed = floors.find(({ snapshot, floor }) =>
    snapshot && snapshot.available === true && num(snapshot.value, 0) >= floor
  );
  return passed
    ? { available: true, metric: passed.metric, value: num(passed.snapshot.value, 0) }
    : { available: false, metric: null, value: null };
}

function isTopicDiversityFallbackCandidate(entry, now = Date.now()) {
  if (!entry || !entry.item || !entry.item.video_code) return false;
  const age = Number(entry.ageHours);
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (!Number.isFinite(age) || age < 0 || age > TOPIC_DIVERSITY_PROBE_MAX_AGE_HOURS) return false;
  if (!isWithinFiloLookback(entry.item, nowMs, TOPIC_DIVERSITY_PROBE_MAX_AGE_HOURS)) return false;
  if (entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed === true) return false;

  // Only explore categories that have not already dominated the latest twelve posts.
  if (num(entry.recentTopicCount, 0) > 1) return false;
  const topicKey = String(entry.externalTopicKey || candidateExternalTopicKey(entry.item) || '');
  if (!topicKey || ['general', 'general_entertainment', 'unknown'].includes(topicKey)) return false;

  const trendScore = Math.max(
    num(entry.externalTopicTrendScore, 0),
    num(entry.topicDemandScore, 0)
  );
  if (trendScore < MIN_TREND_FALLBACK_SCORE) return false;

  // Missing counters may still proceed on a strong, fresh trend signal. Numeric
  // zero is not "missing"; when counters exist, require a modest positive floor.
  const metrics = {
    playMetric: entry.playMetric || candidateMetricSnapshot(entry.item, ['play_count', 'plays', 'playCount']),
    viewMetric: entry.viewMetric || candidateMetricSnapshot(entry.item, ['visit_count', 'view_count', 'views', 'visits']),
    shareMetric: entry.shareMetric || candidateMetricSnapshot(entry.item, [
      'share_count', 'shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards'
    ]),
    likeMetric: entry.likeMetric || candidateMetricSnapshot(entry.item, [
      'favorite_count', 'favoriteCount', 'favorites_count', 'favoritesCount',
      'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes'
    ])
  };
  return areAllEngagementMetricsUnavailable(metrics) || topicDiversityMetricEvidence({ ...entry, ...metrics }).available;
}

function isTopicDiversityFallbackDetailAllowed(entry, detailCounters = {}) {
  const age = Number(entry && entry.ageHours);
  if (!entry || entry.topicDiversityFallback !== true ||
      !Number.isFinite(age) || age < 0 || age > TOPIC_DIVERSITY_PROBE_MAX_AGE_HOURS ||
      num(entry.recentTopicCount, 0) > 1) return false;
  const topicKey = String(entry.externalTopicKey || '');
  if (!topicKey || ['general', 'general_entertainment', 'unknown'].includes(topicKey)) return false;
  const trendScore = Math.max(
    num(entry.externalTopicTrendScore, 0),
    num(entry.topicDemandScore, 0)
  );
  if (trendScore < MIN_TREND_FALLBACK_SCORE) return false;
  return areAllEngagementMetricsUnavailable(detailCounters) ||
    topicDiversityMetricEvidence({
      item: {},
      playMetric: detailCounters.playMetric,
      viewMetric: detailCounters.viewMetric,
      shareMetric: detailCounters.shareMetric,
      likeMetric: detailCounters.likeMetric,
      commentMetric: detailCounters.commentMetric
    }).available;
}

function buildTopicDiversityFallbackQueue(
  ranked = [], alreadyQueued = [], ledger = {}, now = Date.now(),
  limit = MAX_TOPIC_DIVERSITY_PROBE_CANDIDATES
) {
  const maxItems = Math.max(0, Math.min(MAX_TOPIC_DIVERSITY_PROBE_CANDIDATES,
    Math.trunc(num(limit, MAX_TOPIC_DIVERSITY_PROBE_CANDIDATES))));
  if (!maxItems || !Array.isArray(ranked)) return [];
  const seen = new Set((Array.isArray(alreadyQueued) ? alreadyQueued : [])
    .map(entry => String(entry && entry.item && entry.item.video_code || '').trim())
    .filter(Boolean));
  return ranked
    .filter(entry => {
      const code = String(entry && entry.item && entry.item.video_code || '').trim();
      return /^[A-Za-z0-9_-]{5,40}$/.test(code) &&
        !seen.has(code) &&
        !isSourceAlreadyAttempted(ledger, code) &&
        isTopicDiversityFallbackCandidate(entry, now);
    })
    .sort((a, b) =>
      num(a.recentTopicCount, 0) - num(b.recentTopicCount, 0) ||
      Math.max(num(b.externalTopicTrendScore, 0), num(b.topicDemandScore, 0)) -
        Math.max(num(a.externalTopicTrendScore, 0), num(a.topicDemandScore, 0)) ||
      num(b.rankingScore, 0) - num(a.rankingScore, 0) ||
      Number(a.ageHours || Infinity) - Number(b.ageHours || Infinity)
    )
    .slice(0, maxItems)
    .map(entry => ({
      ...entry,
      detailProbeOnly: true,
      topicDiversityFallback: true,
      noMetricsFallback: areAllEngagementMetricsUnavailable({
        playMetric: entry.playMetric,
        viewMetric: entry.viewMetric,
        shareMetric: entry.shareMetric,
        likeMetric: entry.likeMetric,
        commentMetric: entry.commentMetric
      }),
      selectionMode: 'topic_diversity_trend_probe',
      rankingMetric: 'trend_and_freshness'
    }));
}

function buildPersistedReserveFallbackCandidates(
  reserve = [], now = Date.now(), limit = MAX_PERSISTED_RESERVE_DETAIL_CHECKS, ledger = {}
) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const maxItems = Math.max(0, Math.min(MAX_PERSISTED_RESERVE_DETAIL_CHECKS,
    Math.trunc(num(limit, MAX_PERSISTED_RESERVE_DETAIL_CHECKS))));
  if (!maxItems || !Array.isArray(reserve)) return [];

  const candidates = [];
  for (const saved of reserve) {
    if (!saved || saved.requiresLiveDetailAndPermissionRecheck !== true) continue;
    const code = String(saved.sourceCode || '').trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code) || isSourceAlreadyAttempted(ledger, code)) continue;
    const observedAt = Date.parse(saved.lastObservedAt || '');
    if (!Number.isFinite(observedAt) || observedAt > nowMs ||
        nowMs - observedAt > CANDIDATE_RESERVE_TTL_MS) continue;

    const originalAgeHours = Number(saved.ageHours);
    if (!Number.isFinite(originalAgeHours) || originalAgeHours < 0) continue;
    const ageHours = originalAgeHours + (nowMs - observedAt) / 3600000;
    if (ageHours > MAX_PERMISSION_HINT_FALLBACK_AGE_HOURS) continue;

    const status = String(saved.reserveStatus || '');
    const metric = String(saved.measuredMetric || '');
    const velocity = Number(saved.velocityPerMinute);
    const sampleCount = Math.trunc(num(saved.sampleCount, 0));
    const metrics = {
      playMetric: { available: saved.playCount !== null && saved.playCount !== undefined, value: num(saved.playCount, 0) },
      viewMetric: { available: saved.viewCount !== null && saved.viewCount !== undefined, value: num(saved.viewCount, 0) },
      shareMetric: { available: saved.shareCount !== null && saved.shareCount !== undefined, value: num(saved.shareCount, 0) },
      likeMetric: { available: saved.likeCount !== null && saved.likeCount !== undefined, value: num(saved.likeCount, 0) },
      commentMetric: { available: saved.commentCount !== null && saved.commentCount !== undefined, value: num(saved.commentCount, 0) }
    };
    const absoluteEngagement = qualifiedAbsoluteEngagementSnapshot({ ...metrics, ageHours });
    const measuredQualified = status === 'measured_velocity_qualified' &&
      ['plays', 'views', 'shares', 'likes', 'comments'].includes(metric) &&
      Number.isFinite(velocity) && sampleCount >= MIN_ACCELERATION_SAMPLES &&
      velocity >= (metric === 'shares'
        ? MIN_SHARES_VELOCITY_PER_MINUTE
        : metric === 'likes' ? MIN_LIKES_VELOCITY_PER_MINUTE
          : metric === 'comments' ? MIN_COMMENTS_VELOCITY_PER_MINUTE
            : ageHours > 72 ? MIN_STALE_MEASURED_VELOCITY_PER_MINUTE : MIN_MEASURED_VELOCITY_PER_MINUTE);
    const noMetricsFallback = areAllEngagementMetricsUnavailable(metrics) &&
      ageHours <= NO_METRICS_FALLBACK_MAX_AGE_HOURS;
    if (!measuredQualified && !absoluteEngagement && !noMetricsFallback) continue;

    const title = String(saved.sourceTitle || '').trim();
    if (!title) continue;
    const item = {
      video_code: code,
      title,
      feed_tag: saved.feedTag || '',
      feed_tag_label: saved.feedTagLabel || '',
      // Persisted metrics are never proof of creator authorization.
      can_republish: false
    };
    const accelerationEvidence = measuredQualified ? {
      passed: true,
      reason: 'persisted_recent_measured_velocity_revalidated_live',
      metric,
      velocityPerMinute: velocity,
      accelerationPerMinute: num(saved.accelerationPerMinute, 0),
      sampleCount,
      minimumSamples: MIN_ACCELERATION_SAMPLES,
      minimumVelocityPerMinute: metric === 'shares'
        ? MIN_SHARES_VELOCITY_PER_MINUTE
        : metric === 'likes' ? MIN_LIKES_VELOCITY_PER_MINUTE
          : metric === 'comments' ? MIN_COMMENTS_VELOCITY_PER_MINUTE
            : ageHours > 72 ? MIN_STALE_MEASURED_VELOCITY_PER_MINUTE : MIN_MEASURED_VELOCITY_PER_MINUTE,
      accelerationAvailable: true
    } : {
      passed: false,
      reason: 'persisted_recent_absolute_engagement_requires_live_permission_recheck',
      metric: null,
      velocityPerMinute: null,
      accelerationPerMinute: null,
      sampleCount,
      minimumSamples: MIN_ACCELERATION_SAMPLES,
      minimumVelocityPerMinute: MIN_MEASURED_VELOCITY_PER_MINUTE,
      accelerationAvailable: false
    };

    candidates.push({
      item,
      ...metrics,
      ageHours,
      absoluteEngagement,
      momentum: {
        playsPerMinute: measuredQualified && metric === 'plays' ? velocity : null,
        viewsPerMinute: measuredQualified && metric === 'views' ? velocity : null,
        sharesPerMinute: measuredQualified && metric === 'shares' ? velocity : null,
        likesPerMinute: measuredQualified && metric === 'likes' ? velocity : null,
        commentsPerMinute: measuredQualified && metric === 'comments' ? velocity : null,
        playsAccelerationPerMinute: measuredQualified && metric === 'plays' ? num(saved.accelerationPerMinute, 0) : 0,
        viewsAccelerationPerMinute: measuredQualified && metric === 'views' ? num(saved.accelerationPerMinute, 0) : 0,
        sharesAccelerationPerMinute: measuredQualified && metric === 'shares' ? num(saved.accelerationPerMinute, 0) : 0,
        likesAccelerationPerMinute: measuredQualified && metric === 'likes' ? num(saved.accelerationPerMinute, 0) : 0,
        commentsAccelerationPerMinute: measuredQualified && metric === 'comments' ? num(saved.accelerationPerMinute, 0) : 0,
        playsSampleCount: measuredQualified && metric === 'plays' ? sampleCount : 0,
        viewsSampleCount: measuredQualified && metric === 'views' ? sampleCount : 0,
        sharesSampleCount: measuredQualified && metric === 'shares' ? sampleCount : 0,
        likesSampleCount: measuredQualified && metric === 'likes' ? sampleCount : 0,
        commentsSampleCount: measuredQualified && metric === 'comments' ? sampleCount : 0,
        sampleCount
      },
      accelerationEvidence,
      recencyMomentumEvidence: {
        passed: measuredQualified,
        reason: measuredQualified ? 'persisted_recent_measured_velocity' : 'persisted_recent_absolute_engagement_fallback',
        ageHours,
        metric: measuredQualified ? metric : null,
        velocityPerMinute: measuredQualified ? velocity : null,
        sampleCount
      },
      selectionMode: measuredQualified
        ? 'persisted_measured_velocity'
        : absoluteEngagement
          ? 'persisted_absolute_engagement_fallback'
          : 'persisted_no_metrics_freshness_trend_fallback',
      rankingMetric: measuredQualified ? metric : absoluteEngagement ? absoluteEngagement.metric : 'freshness_trend',
      detailProbeOnly: noMetricsFallback,
      noMetricsFallback,
      rankingScore: num(saved.rankingScore, 0),
      externalTopicTrendScore: num(saved.externalTopicTrendScore, 0),
      topicDemandScore: num(saved.topicDemandScore, 0),
      audienceFit: saved.editorialAudienceFit || 'general',
      feedHintScore: 0,
      persistedReserve: true
    });
  }

  return candidates
    .sort((a, b) =>
      Number(b.accelerationEvidence.passed) - Number(a.accelerationEvidence.passed) ||
      compareAbsoluteEngagement(a, b)
    )
    .slice(0, maxItems);
}

function buildNativeCandidateReserve(state, ranked = [], now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const prior = Array.isArray(state && state.candidateReserve) ? state.candidateReserve : [];
  const byCode = new Map();

  for (const previous of prior) {
    const code = String(previous && previous.sourceCode || '').trim();
    const observedAt = Date.parse(previous && previous.lastObservedAt || '');
    if (!code || !Number.isFinite(observedAt) || observedAt > nowMs ||
        nowMs - observedAt > CANDIDATE_RESERVE_TTL_MS) continue;
    byCode.set(code, { ...previous, observedThisCycle: false });
  }

  for (const entry of Array.isArray(ranked) ? ranked : []) {
    const code = String(entry && entry.item && entry.item.video_code || '').trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(code)) continue;
    const fallbackEligible = isPermissionHintFallbackCandidate(entry);
    const velocityQualified = Boolean(entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed);
    const noMetricsFallback = isFreshNoMetricsCandidate(entry, nowMs);
    const acceleration = entry.accelerationEvidence || {};
    const reserveStatus = velocityQualified
      ? 'measured_velocity_qualified'
      : fallbackEligible
        ? 'absolute_engagement_fallback'
        : noMetricsFallback
          ? 'no_metrics_freshness_trend_fallback'
          : acceleration.metric
            ? 'measured_velocity_watch'
            : 'awaiting_independent_samples';
    const sampleCount = Math.max(
      Math.trunc(num(entry.momentum && entry.momentum.playsSampleCount, 0)),
      Math.trunc(num(entry.momentum && entry.momentum.viewsSampleCount, 0)),
      Math.trunc(num(entry.momentum && entry.momentum.sharesSampleCount, 0)),
      Math.trunc(num(entry.momentum && entry.momentum.likesSampleCount, 0)),
      Math.trunc(num(entry.momentum && entry.momentum.commentsSampleCount, 0)),
      Math.trunc(num(acceleration.sampleCount, 0))
    );
    byCode.set(code, {
      sourceCode: code,
      sourceTitle: String(entry.item.title || '').slice(0, 180),
      sourceUrl: 'https://ifilo.net/v/' + encodeURIComponent(code),
      feedTag: String(entry.item.feed_tag || ''),
      feedTagLabel: String(entry.item.feed_tag_label || entry.item.category_name || ''),
      ageHours: Number.isFinite(Number(entry.ageHours)) ? Math.round(Number(entry.ageHours) * 100) / 100 : null,
      playCount: entry.playMetric && entry.playMetric.available ? entry.playMetric.value : null,
      viewCount: entry.viewMetric && entry.viewMetric.available ? entry.viewMetric.value : null,
      shareCount: entry.shareMetric && entry.shareMetric.available ? entry.shareMetric.value : null,
      likeCount: entry.likeMetric && entry.likeMetric.available ? entry.likeMetric.value : null,
      commentCount: entry.commentMetric && entry.commentMetric.available ? entry.commentMetric.value : null,
      measuredMetric: acceleration.metric || null,
      velocityPerMinute: acceleration.velocityPerMinute !== null &&
        acceleration.velocityPerMinute !== undefined && acceleration.velocityPerMinute !== '' &&
        Number.isFinite(Number(acceleration.velocityPerMinute))
        ? Number(acceleration.velocityPerMinute) : null,
      accelerationPerMinute: acceleration.accelerationPerMinute !== null &&
        acceleration.accelerationPerMinute !== undefined && acceleration.accelerationPerMinute !== '' &&
        Number.isFinite(Number(acceleration.accelerationPerMinute))
        ? Number(acceleration.accelerationPerMinute) : null,
      sampleCount,
      externalTopicKey: entry.externalTopicKey || null,
      externalTopicTrendScore: Number(entry.externalTopicTrendScore) || 0,
      topicDemandScore: Number(entry.topicDemandScore) || 0,
      editorialAudienceFit: entry.audienceFit || 'general',
      rankingScore: Number(entry.rankingScore) || 0,
      reserveStatus,
      requiresLiveDetailAndPermissionRecheck: true,
      observedThisCycle: true,
      lastObservedAt: new Date(nowMs).toISOString()
    });
  }

  const reserve = [...byCode.values()]
    .sort((a, b) => {
      const priority = {
        measured_velocity_qualified: 4,
        absolute_engagement_fallback: 3,
        trend_plus_popularity_fallback: 2,
        no_metrics_freshness_trend_fallback: 1,
        measured_velocity_watch: 1,
        awaiting_independent_samples: 0
      };
      return (priority[b.reserveStatus] || 0) - (priority[a.reserveStatus] || 0) ||
        Number(b.rankingScore || 0) - Number(a.rankingScore || 0) ||
        Date.parse(b.lastObservedAt || '') - Date.parse(a.lastObservedAt || '');
    })
    .slice(0, MAX_CANDIDATE_RESERVE_ITEMS);
  if (state && typeof state === 'object') state.candidateReserve = reserve;
  return reserve;
}

function candidateRecencyMomentumEvidence(entry) {
  const age = Number(entry && entry.ageHours);
  const ageKnown = Number.isFinite(age) && age >= 0;
  const ageBand = !ageKnown ? 'unknown_age'
    : age <= 24 ? 'fresh_24h'
      : age <= 72 ? '24_to_72h'
        : 'older_than_72h';
  const acceleration = entry && entry.accelerationEvidence && typeof entry.accelerationEvidence === 'object'
    ? entry.accelerationEvidence : {};
  const metricMinimumVelocity = acceleration.metric === 'shares'
    ? MIN_SHARES_VELOCITY_PER_MINUTE
    : acceleration.metric === 'likes' ? MIN_LIKES_VELOCITY_PER_MINUTE
      : acceleration.metric === 'comments' ? MIN_COMMENTS_VELOCITY_PER_MINUTE
        : MIN_MEASURED_VELOCITY_PER_MINUTE;
  // A low trickle on an old upload is not a current trend. Keep the more
  // sensitive share floor, but require a stronger measured play/view rate
  // after 72 hours; acceleration remains a ranking bonus, not a hard veto.
  const minimumVelocityPerMinute = ageBand === 'unknown_age'
    ? Math.max(0.12, metricMinimumVelocity)
    : ageBand === 'older_than_72h' && !['shares', 'likes', 'comments'].includes(acceleration.metric)
      ? Math.max(MIN_STALE_MEASURED_VELOCITY_PER_MINUTE, metricMinimumVelocity)
      : metricMinimumVelocity;
  // Playback/view velocity is the primary signal. Acceleration is a ranking
  // bonus and must not veto an otherwise positive three-sample rate.
  const requiresPositiveAcceleration = false;
  const velocityPerMinute = num(acceleration.velocityPerMinute, 0);
  const accelerationPerMinute = num(acceleration.accelerationPerMinute, 0);
  const sampleCount = Math.trunc(num(acceleration.sampleCount, 0));
  let reason = 'age_adaptive_velocity_passed';
  if (acceleration.passed !== true) reason = acceleration.reason || 'base_velocity_gate_failed';
  else if (sampleCount < MIN_ACCELERATION_SAMPLES) reason = 'insufficient_independent_samples';
  else if (velocityPerMinute < minimumVelocityPerMinute) reason = 'age_adjusted_velocity_below_minimum';
  return {
    passed: reason === 'age_adaptive_velocity_passed',
    reason,
    ageBand,
    ageHours: ageKnown ? Math.round(age * 100) / 100 : null,
    minimumIndependentSamples: MIN_ACCELERATION_SAMPLES,
    minimumVelocityPerMinute,
    requiresPositiveAcceleration,
    velocityPerMinute,
    accelerationPerMinute,
    sampleCount,
    metric: acceleration.metric || null
  };
}


function loadPlatformTrendSnapshot() {
  try {
    const snapshot = JSON.parse(fs.readFileSync(PLATFORM_TRENDS_PATH, 'utf8'));
    return snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : null;
  } catch {
    return null;
  }
}

function accountTopicWeightsFromProfile(profile, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return {};
  const generatedAt = Date.parse(profile.generatedAt || '');
  if (!Number.isFinite(generatedAt) ||
      nowMs - generatedAt > 36 * 60 * 60 * 1000 ||
      generatedAt > nowMs + 5 * 60 * 1000) return {};
  const weights = {};
  for (const [topic, metrics] of Object.entries(profile.topics || {})) {
    if (!metrics || metrics.eligibleForRanking !== true || Number(metrics.sampleCount) < 3) continue;
    const score = Number(metrics.score);
    if (!Number.isFinite(score) || score <= 0) continue;
    weights[topic] = Math.max(0, Math.min(10, score));
  }
  return weights;
}

function buildFreshPlatformTrendWeights(snapshot, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  let weights = {};
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const updatedAt = Date.parse(snapshot.updated_at || snapshot.updatedAt || '');
    const fresh = Number.isFinite(updatedAt) &&
      nowMs - updatedAt <= PLATFORM_TRENDS_MAX_AGE_MS &&
      updatedAt <= nowMs + 5 * 60 * 1000;
    const hasSupportedSource = ['telegram', 'aparat', 'youtube_cc'].some(group =>
      snapshot[group] && typeof snapshot[group] === 'object' && !Array.isArray(snapshot[group])
    );
    if (fresh && hasSupportedSource) {
      try {
        // Reuse the project's shared, tested trend aggregation. It scores
        // corroborated observations from Telegram, Aparat and YouTube CC.
        weights = buildTrendWeights(snapshot, nowMs);
      } catch {
        weights = {};
      }
    }
  }

  // Account-derived profile is aggregate-only. It is ignored unless fresh and
  // backed by at least three measured videos per topic; it never outranks
  // measured candidate-level play/view velocity.
  try {
    const profilePath = path.join(__dirname, '..', 'state', 'filo-account-performance-profile.json');
    if (fs.existsSync(profilePath)) {
      const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
      const accountWeights = accountTopicWeightsFromProfile(profile, nowMs);
      for (const [topic, score] of Object.entries(accountWeights)) {
        weights[topic] = Math.max(num(weights[topic], 0), score);
      }
    }
  } catch {
    // Missing or malformed account profile must never block publishing.
  }
  return weights;
}

function candidateExternalTopicKey(item) {
  const feedTag = String(item && (item.feed_tag ?? item.feedTag) || '').trim();
  if (MUSIC_FEED_TAG_IDS.has(feedTag)) return 'music_audio';

  const sourceText = [
    item && item.title,
    item && item.description,
    item && item.category_name,
    item && item.category_title,
    item && item.feed_tag_label,
    item && item.feed_tag,
    item && item.feedTag
  ].filter(Boolean).join(' ');
  const detectedTopic = categoryFor(sourceText);
  if (detectedTopic !== 'general_entertainment') return detectedTopic;

  // Filo's native category labels do not always use the vocabulary of the
  // shared trend classifier (for example, "آهنگ" and "موزیک ویدیو").
  // Bridge explicit feed labels to the existing taxonomy rather than
  // treating these known categories as generic entertainment.
  const feedLabels = [
    item && item.feed_tag_label,
    item && item.category_name,
    item && item.category_title
  ].filter(Boolean).join(' ').toLocaleLowerCase('fa');
  const labelAliases = [
    { topic: 'performance_magic', pattern: /آهنگ|ترانه|موزیک|موسیقی|خوانندگی|نوازندگی|دابسمش|رقص|music video|music performance|singer|song|dance/i },
    { topic: 'persian_comedy', pattern: /طنز|خنده|بامزه|کمدی|شوخی|دوربین مخفی|comedy|funny|humou?r/i },
    { topic: 'technology_demo', pattern: /هوش مصنوعی|فناوری|تکنولوژی|ربات|گجت|دستگاه هوشمند|technology|robot|gadget|AI/i },
    { topic: 'food_cooking', pattern: /آشپزی|غذا|خوراکی|دستور پخت|شیرینی|نان.?پزی|cooking|recipe|food/i },
    { topic: 'travel_culture', pattern: /سفر|گردشگری|ایرانگردی|جاذبه|معماری|فرهنگ|travel|tourism|culture/i },
    { topic: 'sports_skill', pattern: /ورزش|فوتبال|بسکتبال|والیبال|ورزشکار|sports?|football|basketball/i },
    { topic: 'pets_animals', pattern: /گربه|سگ|حیوان|جانور|پرنده|طوطی|حیات وحش|cats?|dogs?|animals?|wildlife/i },
    { topic: 'science_tech', pattern: /علمی|آزمایش|نجوم|فیزیک|کهکشان|خطای دید|معما|science|experiment|astronomy|puzzle/i },
    { topic: 'satisfying_craft', pattern: /کاردستی|ساختنی|نجاری|سفال|بازسازی|رضایت.?بخش|craft|restoration|woodworking/i },
    { topic: 'surprise_reveal', pattern: /غافلگیر|غیرمنتظره|راز|نتیجه نهایی|آخرش|surprise|unexpected|reveal/i },
    { topic: 'heartwarming', pattern: /تولد|روز دختر|روز پدر|ولادت|تبریک|جشن|مبارک|birthday|celebration|congratulations/i }
  ];
  for (const alias of labelAliases) {
    if (alias.pattern.test(feedLabels)) return alias.topic;
  }
  return detectedTopic;
}

function rankCandidatesByMomentum(items, state, now = Date.now(), platformTopicWeights = {}, currentRatesOverride = null) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const currentRates = currentRatesOverride && typeof currentRatesOverride === 'object'
    ? currentRatesOverride : updateCandidateMomentum(state, items, nowMs);
  const trendWeights = platformTopicWeights && typeof platformTopicWeights === 'object'
    ? platformTopicWeights : {};
  // Keep the last twelve successful submissions in a rolling 24-hour window.
  // Count by semantic topic and original feedTag ID so artist-only music titles
  // still count as music even when their text omits آهنگ/موزیک/موسیقی.
  const recentTopicCounts = new Map();
  const recentPosts = (state && Array.isArray(state.posts) ? state.posts : [])
    .filter(post => post && ['public_verified', 'submitted_pending_approval', 'submitted_unconfirmed'].includes(post.status))
    .filter(post => {
      const at = Date.parse(post.submittedAt || post.at || '');
      return Number.isFinite(at) && at <= nowMs && nowMs - at <= 24 * 60 * 60 * 1000;
    })
    .sort((a, b) => Date.parse(b.submittedAt || b.at || '') - Date.parse(a.submittedAt || a.at || ''))
    .slice(0, 12);
  for (const post of recentPosts) {
    const key = candidateExternalTopicKey({
      title: post.repostTitle || post.sourceTitle || '',
      description: post.repostDescription || '',
      feed_tag_label: post.feedTagLabel || '',
      category_name: post.feedTagLabel || '',
      feed_tag: post.feedTag || post.feed_tag || ''
    });
    recentTopicCounts.set(key, (recentTopicCounts.get(key) || 0) + 1);
  }

  const prepared = (Array.isArray(items) ? items : []).map(item => {
    const code = String(item && (item.video_code || item.videoCode || item.code) || '').trim();
    const saved = state && state.candidateMomentum && state.candidateMomentum[code];
    const lastRate = saved && saved.lastRate;
    const lastRateAt = Date.parse(lastRate && lastRate.at || '');
    const recentSavedRate = Number.isFinite(lastRateAt) && nowMs - lastRateAt <= 15 * 60 * 1000
      ? lastRate : null;
    const playMetric = candidateMetricSnapshot(item, ['play_count', 'plays', 'playCount']);
    const viewMetric = candidateMetricSnapshot(item, ['visit_count', 'view_count', 'views', 'visits']);
    const shareMetric = candidateMetricSnapshot(item, [
      'share_count', 'shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards'
    ]);
    const likeMetric = candidateMetricSnapshot(item, [
      'favorite_count', 'favoriteCount', 'favorites_count', 'favoritesCount',
      'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes'
    ]);
    const commentMetric = candidateMetricSnapshot(item, [
      'comment_count', 'commentCount', 'comments_count', 'commentsCount',
      'total_comments', 'totalComments', 'comments'
    ]);
    const momentum = currentRates[code] || recentSavedRate || {
      viewsPerMinute: null,
      playsPerMinute: null,
      viewsAccelerationPerMinute: 0,
      playsAccelerationPerMinute: 0,
      accelerationPerMinute: 0,
      playsAvailable: playMetric.available,
      playCounterPresent: playMetric.available,
      sharesAvailable: shareMetric.available,
      sampleCount: 1
    };
    const audienceFit = classifyAudienceFit(item);
    const categoryId = item && (item.feed_tag || item.category_id != null)
      ? String(item.feed_tag || item.category_id) : '';
    const metricHistory = state && state.candidateMomentum &&
      state.candidateMomentum[code] && Array.isArray(state.candidateMomentum[code].samples)
      ? state.candidateMomentum[code].samples : [];
    const recentSamplesFor = (valueKey, availableKey) => metricHistory
      .filter(sample => sample && sample[availableKey] === true &&
        sample[valueKey] !== undefined && sample[valueKey] !== null &&
        Number.isFinite(Number(sample[valueKey])))
      .slice(-MIN_ACCELERATION_SAMPLES);
    const isStalledCounter = (valueKey, availableKey) => {
      // Evaluate the full trailing regression window. Three flat tail samples
      // must not erase a positive rise still present in the wider six-sample window.
      const samples = metricHistory
        .filter(sample => sample && sample[availableKey] === true &&
          sample[valueKey] !== undefined && sample[valueKey] !== null &&
          Number.isFinite(Number(sample[valueKey])))
        .slice(-CANDIDATE_METRIC_RATE_WINDOW_SAMPLES);
      if (samples.length < MIN_ACCELERATION_SAMPLES) return false;
      const firstValue = num(samples[0][valueKey], NaN);
      const lastAt = Date.parse(samples.at(-1).at || '');
      const firstAt = Date.parse(samples[0].at || '');
      return Number.isFinite(firstValue) &&
        samples.every(sample => num(sample[valueKey], NaN) === firstValue) &&
        Number.isFinite(firstAt) && Number.isFinite(lastAt) &&
        lastAt - firstAt >= (MIN_ACCELERATION_SAMPLES - 1) * CANDIDATE_METRIC_SAMPLE_INTERVAL_MS;
    };
    const recentPlaySamples = recentSamplesFor('plays', 'playsAvailable');
    const playCounterZeroStalled = Boolean(
      playMetric.available && playMetric.value === 0 &&
      recentPlaySamples.length >= MIN_ACCELERATION_SAMPLES &&
      recentPlaySamples.every(sample => num(sample.plays, -1) === 0)
    );
    const viewCounterStalled = Boolean(viewMetric.available &&
      isStalledCounter('views', 'viewsAvailable'));
    const shareCounterStalled = Boolean(shareMetric.available &&
      isStalledCounter('shares', 'sharesAvailable'));
    const likeCounterStalled = Boolean(likeMetric.available &&
      isStalledCounter('likes', 'likesAvailable'));
    const commentCounterStalled = Boolean(commentMetric.available &&
      isStalledCounter('comments', 'commentsAvailable'));
    const hasPositivePlayGrowth = Boolean(momentum.playsAvailable === true &&
      momentum.playsPerMinute !== null && momentum.playsPerMinute !== undefined &&
      num(momentum.playsPerMinute) > 0);
    const hasPositiveViewGrowth = Boolean(momentum.viewsPerMinute !== null &&
      momentum.viewsPerMinute !== undefined && num(momentum.viewsPerMinute) > 0);
    const hasPositiveShareGrowth = Boolean((!viewMetric.available || viewCounterStalled) &&
      (!playMetric.available || playCounterZeroStalled) &&
      momentum.sharesPerMinute !== null && momentum.sharesPerMinute !== undefined &&
      num(momentum.sharesPerMinute) > 0);
    const hasPositiveLikeGrowth = Boolean((!viewMetric.available || viewCounterStalled) &&
      (!shareMetric.available || shareCounterStalled) &&
      (!playMetric.available || playCounterZeroStalled) &&
      momentum.likesPerMinute !== null && momentum.likesPerMinute !== undefined &&
      num(momentum.likesPerMinute) > 0);
    const hasPositiveCommentGrowth = Boolean((!viewMetric.available || viewCounterStalled) &&
      (!shareMetric.available || shareCounterStalled) &&
      (!likeMetric.available || likeCounterStalled) &&
      (!playMetric.available || playCounterZeroStalled) &&
      momentum.commentsPerMinute !== null && momentum.commentsPerMinute !== undefined &&
      num(momentum.commentsPerMinute) > 0);
    const ageEvidence = reliableFeedAgeBounds(item, nowMs);
    const age = ageEvidence ? ageEvidence.centerHours : Number.POSITIVE_INFINITY;
    const feedHintScore = feedGateHintScore(item);
    let rankingMetric = 'freshness';
    let selectionMode = 'freshness_fallback';
    if (hasPositivePlayGrowth) {
      rankingMetric = 'plays';
      selectionMode = 'measured_play_growth';
    } else if (hasPositiveViewGrowth) {
      rankingMetric = 'views';
      selectionMode = 'measured_view_growth';
    } else if (hasPositiveShareGrowth) {
      rankingMetric = 'shares';
      selectionMode = 'measured_share_growth';
    } else if (hasPositiveLikeGrowth) {
      rankingMetric = 'likes';
      selectionMode = 'measured_like_growth';
    } else if (hasPositiveCommentGrowth) {
      rankingMetric = 'comments';
      selectionMode = 'measured_comment_growth';
    } else if (playMetric.available && playMetric.value > 0) {
      rankingMetric = 'cumulative_plays';
      selectionMode = 'cumulative_play_fallback';
    } else if (viewMetric.available && viewMetric.value > 0) {
      rankingMetric = 'cumulative_views';
      selectionMode = 'cumulative_view_fallback';
    }
    const rankingTier = hasPositivePlayGrowth ? 4
      : hasPositiveViewGrowth ? 3
        : hasPositiveShareGrowth ? 2
          : hasPositiveLikeGrowth ? 1
            : hasPositiveCommentGrowth ? 0.5
              : playMetric.available && playMetric.value > 0 ? 1
              : viewMetric.available && viewMetric.value > 0 ? 0 : -1;
    const entry = {
      item,
      momentum,
      playMetric,
      viewMetric,
      shareMetric,
      likeMetric,
      commentMetric,
      playCounterZeroStalled,
      viewCounterStalled,
      shareCounterStalled,
      likeCounterStalled,
      commentCounterStalled,
      ageHours: age,
      ageEvidence,
      hasPositivePlayGrowth,
      hasPositiveViewGrowth,
      hasMeasuredGrowth: hasPositivePlayGrowth || hasPositiveViewGrowth ||
        hasPositiveShareGrowth || hasPositiveLikeGrowth || hasPositiveCommentGrowth,
      rankingMetric,
      selectionMode,
      rankingTier,
      feedHintScore,
      audienceFit: audienceFit.label,
      audienceFitScore: audienceFit.score,
      topicKey: candidateTopicKey(item, audienceFit),
      externalTopicKey: candidateExternalTopicKey(item),
      topicLabel: String(item && (item.feed_tag_label || item.category_name || item.category_title) ||
        audienceFit.label),
      durationPreferenceScore: durationPreferenceScore(item),
      freshnessScore: !Number.isFinite(age) || age < 0 ? 0
        : age <= 6 ? 100
          : age <= 24 ? 75
            : age <= 48 ? 50
              : age <= 72 ? 25 : 0,
      recentTopicCount: recentTopicCounts.get(candidateExternalTopicKey(item)) || 0,
      recentCategoryPenalty: Math.min(6, recentTopicCounts.get(candidateExternalTopicKey(item)) || 0)
    };
    entry.accelerationEvidence = candidateAccelerationEvidence(entry);
    entry.recencyMomentumEvidence = candidateRecencyMomentumEvidence(entry);
    entry.growthGatePassed = entry.recencyMomentumEvidence.passed;
    entry.rankingMetric = entry.accelerationEvidence.metric || 'freshness';
    entry.selectionMode = entry.accelerationEvidence.metric === 'plays'
      ? 'measured_play_acceleration'
      : entry.accelerationEvidence.metric === 'views'
        ? 'measured_view_acceleration_fallback'
        : entry.accelerationEvidence.metric === 'shares'
          ? 'measured_share_velocity_fallback'
          : entry.accelerationEvidence.metric === 'likes'
            ? 'measured_like_velocity_fallback'
            : entry.accelerationEvidence.metric === 'comments'
              ? 'measured_comment_velocity_fallback'
              : 'awaiting_independent_acceleration';
    entry.hasPositiveAcceleration = num(entry.accelerationEvidence.accelerationPerMinute, 0) > 0;
    entry.hasPositivePlayAcceleration = entry.accelerationEvidence.metric === 'plays' && entry.hasPositiveAcceleration;
    entry.hasPositiveViewAcceleration = entry.accelerationEvidence.metric === 'views' && entry.hasPositiveAcceleration;
    entry.hasPositiveShareAcceleration = entry.accelerationEvidence.metric === 'shares' && entry.hasPositiveAcceleration;
    entry.hasPositiveLikeAcceleration = entry.accelerationEvidence.metric === 'likes' && entry.hasPositiveAcceleration;
    entry.hasPositiveCommentAcceleration = entry.accelerationEvidence.metric === 'comments' && entry.hasPositiveAcceleration;
    const hasQualifiedAcceleration = entry.accelerationEvidence.passed === true;
    entry.rankingTier = hasQualifiedAcceleration && entry.accelerationEvidence.metric === 'plays' ? 4
      : hasQualifiedAcceleration && entry.accelerationEvidence.metric === 'views' ? 3
        : hasQualifiedAcceleration && entry.accelerationEvidence.metric === 'shares' ? 2
          : hasQualifiedAcceleration && entry.accelerationEvidence.metric === 'likes' ? 1
        : hasQualifiedAcceleration && entry.accelerationEvidence.metric === 'comments' ? 0.5 : 0;
    entry.viralOpportunity = candidateViralOpportunity(entry);
    entry.momentumScore = candidateMomentumScore(entry);
    return entry;
  }).filter(entry => {
    // Automatic publication is restricted to reliably dated content whose conservative
    // age bound is fully inside the last seven days. Unknown and older dates are discovery-only.
    if (isWithinFiloLookback(entry.item, nowMs)) return true;
    if (!isWithinFiloTrendBackfillWindow(entry.item, nowMs)) return false;
    const externalTrendScore = Math.max(0, Math.min(100,
      num(trendWeights[entry.externalTopicKey]) * 10
    ));
    const topicTrendScore = Math.max(externalTrendScore, num(entry.topicDemandScore, 0));
    return Boolean(entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed) ||
      topicTrendScore >= MIN_TREND_FALLBACK_SCORE;
  });

  const topicDemand = summarizeTopicDemand(prepared);
  return prepared.map(entry => {
    const topic = topicDemand[entry.topicKey] || {
      demandScore: 0, candidateCount: 1, growingCandidateCount: 0,
      averageVelocity: 0, averageAcceleration: 0
    };
    const externalTopicTrendScore = Math.max(0, Math.min(100,
      num(trendWeights[entry.externalTopicKey]) * 10
    ));
    const audienceFitRankScore = Math.max(0, Math.min(100, entry.audienceFitScore / 3 * 100));
    const rankingScore =
      0.50 * entry.momentumScore +
      0.10 * topic.demandScore +
      0.10 * externalTopicTrendScore +
      0.08 * entry.durationPreferenceScore +
      0.10 * entry.freshnessScore +
      0.12 * audienceFitRankScore -
      Math.min(36, entry.recentCategoryPenalty * 6);
    return {
      ...entry,
      topicDemandScore: topic.demandScore,
      externalTopicTrendScore,
      topicCandidateCount: topic.candidateCount,
      topicGrowingCandidateCount: topic.growingCandidateCount,
      topicAverageVelocity: topic.averageVelocity,
      topicAverageAcceleration: topic.averageAcceleration,
      audienceFitRankScore,
      rankingScore: Math.round(rankingScore * 100) / 100
    };
  }).sort((a, b) => {
    // Measured reach velocity leads: underused topics must never outrank a materially
    // faster-growing video. Plays and views are both considered for viral triage.
    const viralA = a.viralOpportunity || { tier: -1, velocityPerMinute: null, accelerationPerMinute: null };
    const viralB = b.viralOpportunity || { tier: -1, velocityPerMinute: null, accelerationPerMinute: null };
    if (viralA.tier !== viralB.tier) return viralB.tier - viralA.tier;
    const viralVelocityA = num(viralA.velocityPerMinute, -1);
    const viralVelocityB = num(viralB.velocityPerMinute, -1);
    if (viralVelocityA !== viralVelocityB) {
      const relativeVelocityGap = Math.abs(viralVelocityA - viralVelocityB) /
        Math.max(Math.abs(viralVelocityA), Math.abs(viralVelocityB), 0.0001);
      // Topic diversity only breaks a near-tie; it cannot beat a materially stronger trend.
      if (relativeVelocityGap <= 0.20 &&
          a.recentCategoryPenalty !== b.recentCategoryPenalty) {
        return a.recentCategoryPenalty - b.recentCategoryPenalty;
      }
      return viralVelocityB - viralVelocityA;
    }
    const viralAccelerationA = num(viralA.accelerationPerMinute, 0);
    const viralAccelerationB = num(viralB.accelerationPerMinute, 0);
    if (viralAccelerationA !== viralAccelerationB) return viralAccelerationB - viralAccelerationA;

    // If reach is unavailable, preserve the native play > view > share > like evidence order.
    if (a.rankingTier !== b.rankingTier) return b.rankingTier - a.rankingTier;
    if (a.rankingTier > 0) {
      const velocityA = num(a.accelerationEvidence && a.accelerationEvidence.velocityPerMinute, -1);
      const velocityB = num(b.accelerationEvidence && b.accelerationEvidence.velocityPerMinute, -1);
      if (velocityA !== velocityB) return velocityB - velocityA;
      const accelerationA = num(a.accelerationEvidence && a.accelerationEvidence.accelerationPerMinute, 0);
      const accelerationB = num(b.accelerationEvidence && b.accelerationEvidence.accelerationPerMinute, 0);
      if (accelerationA !== accelerationB) return accelerationB - accelerationA;
    }
    if (Math.abs(b.rankingScore - a.rankingScore) > 0.001) {
      return b.rankingScore - a.rankingScore;
    }
    if (a.feedHintScore !== b.feedHintScore) return b.feedHintScore - a.feedHintScore;
    if (a.playMetric.available !== b.playMetric.available) {
      return Number(b.playMetric.available) - Number(a.playMetric.available);
    }
    if (a.playMetric.value !== b.playMetric.value) return b.playMetric.value - a.playMetric.value;
    if (a.viewMetric.value !== b.viewMetric.value) return b.viewMetric.value - a.viewMetric.value;
    // Diversity remains useful after measured momentum and the primary quality score.
    if (a.recentTopicCount !== b.recentTopicCount) return a.recentTopicCount - b.recentTopicCount;
    return b.audienceFitScore - a.audienceFitScore ||
      a.recentCategoryPenalty - b.recentCategoryPenalty ||
      b.durationPreferenceScore - a.durationPreferenceScore ||
      a.ageHours - b.ageHours;
  });
}

function detailGate(root, video) {
  if (!root || !video) return { eligible: false, reason: 'republish_detail_missing' };
  if (isNonPersianAudioAnime(video)) return { eligible: false, reason: 'non_persian_audio_anime' };
  if (!isFlag(root.is_republish)) return { eligible: false, reason: 'filo_republish_route_not_allowed' };
  if (isFlag(root.stop_upload)) return { eligible: false, reason: 'filo_upload_temporarily_stopped' };
  if (root.limited_minutes === true || root.limited_minutes === 1 || root.limited_minutes === '1') {
    return { eligible: false, reason: 'filo_daily_upload_limit_reached' };
  }
  if (!isFlag(video.can_republish)) return { eligible: false, reason: 'creator_republish_permission_missing' };
  if (isFlag(video.over18) || isFlag(video.over_18)) return { eligible: false, reason: 'source_age_restricted' };
  if (isFlag(video.made_for_kids) || isFlag(video.madeForKids)) return { eligible: false, reason: 'source_made_for_kids' };
  if (video.active !== undefined && !isFlag(video.active)) return { eligible: false, reason: 'source_not_active' };
  if (num(video.status_id) !== 1) return { eligible: false, reason: 'source_status_not_publishable' };
  if (isFlag(video.file_deleted)) return { eligible: false, reason: 'source_file_deleted' };
  if (num(video.only_in_filo) === 1) return { eligible: false, reason: 'source_only_in_filo' };
  const policyRisk = policyTextRiskReason(video);
  if (policyRisk) return { eligible: false, reason: 'filo_policy_text_risk:' + policyRisk };
  if (!isFlag(video.has_audio)) return { eligible: false, reason: 'source_audio_missing' };
  if (!isFlag(video.can_make_money)) return { eligible: false, reason: 'source_monetization_not_enabled' };
  const duration = num(video.duration, 0);
  if (duration < MIN_DURATION_SECONDS) {
    return { eligible: false, reason: 'duration_below_monetization_minimum' };
  }
  return { eligible: true, reason: 'filo_native_republish_permitted' };
}

function normalizeComparable(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase('fa-IR')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[\s\u200c\u200e\u200f\u0640،؛:,.!?؟"'«»()\[\]{}\-–—_]/g, '');
}

function trimAtWord(text, maxLength) {
  const value = String(text || '').trim();
  if (value.length <= maxLength) return value;
  const clipped = value.slice(0, maxLength);
  const boundary = clipped.lastIndexOf(' ');
  return (boundary > maxLength * 0.65 ? clipped.slice(0, boundary) : clipped).trim();
}

function extractTrailingExpressiveEmoji(value) {
  const match = String(value || '').trim().match(/(\p{Extended_Pictographic}(?:[\uFE0E\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}]*)*)$/u);
  return match ? match[1] : '';
}

function appendTrailingExpressiveEmoji(title, emoji) {
  const value = String(title || '').trim();
  if (!value || !emoji || /\p{Extended_Pictographic}\s*$/u.test(value)) return value;
  return value + ' ' + emoji;
}

function normalizeCaptionEditorialText(value) {
  return String(value || '').normalize('NFKC')
    .replace(/[\u200B\u200D-\u200F\u2060\uFE0E]/g, '')
    .replace(/ك/g, 'ک')
    .replace(/[يى]/g, 'ی')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanRepostCaptionTitle(sourceTitle) {
  const trailingEmoji = extractTrailingExpressiveEmoji(sourceTitle);
  const title = normalizeCaptionEditorialText(sourceTitle)
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[^\s#]+/gu, ' ')
    .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(/^(?:(?:ماجرای\s+بامزه(?:‌ی|ی)?|روایت\s+تصویری|روایتی\s+از)\s*[:،؛-]?\s*)+/iu, '')
    .replace(/^\s*(?:ویدئو|ویدیو|فیلم)\s+/iu, '')
    .replace(/^\s*کلیپ\s+(?!(?:های|ها)(?:\s|$))/iu, '')
    .replace(/[\\/|]{2,}/gu, ' ')
    .replace(/(?:^|[\s،؛,|/–—-])(?:برای\s+کلیپ(?:\s+های)?\s+بیشتر|کانال\s*(?:ما|مارا|رو|را)\s*(?:را\s*)?دنبال\s*کنید|ما\s*را\s*دنبال\s*کنید|لایک\s*(?:کنید|کنین)?|فالو\s*(?:کنید|کنین)?|حمایت\s*(?:کنید|کنین)?|یادتون\s+نره|سابسکرایب\s*(?:کنید|کنین)?|عضو\s*(?:شوید|بشید))[^]*$/iu, ' ')
    .replace(/\p{Extended_Pictographic}|[\uFE0E\uFE0F]/gu, ' ')
    .replace(/([!?؟،؛:,.…–—-])\1+/gu, '$1')
    .replace(/([^\s\p{P}\p{S}])\1{3,}/gu, '$1$1')
    .replace(/\s+(?:این\s+)?(?:حتماً?\s*)?(?:ببینید|ببنید|تماشا کنید|مشاهده کنید|از دست ندید|از دست ندهید)\s*$/iu, '')
    .replace(/\s+([،؛:,.!?؟])/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return appendTrailingExpressiveEmoji(trimAtWord(title, 176), trailingEmoji);
}

function hasIncompleteEditorialTitle(value) {
  const title = normalizeCaptionEditorialText(value);
  if (!title) return true;
  if (/(?:…|\.\.\.)\s*$/u.test(title)) return true;
  // A pronoun completing a prepositional phrase (for example, «برای من»)
  // is a grammatical ending, not a dangling sentence fragment.
  if (/(?:برای|از|به|با|نزد|پیش|روی|علیه|درباره)\s+(?:من|تو|شما|ما|او|آنها)$/iu.test(title)) return false;
  const last = title.split(/\s+/u).pop() || '';
  return /^(?:و|یا|اما|اگر|که|تا|از|به|در|با|برای|بر|پس|چون|مثل|بدون|همراه|آیا|چرا|چگونه|چه|این|آن|من|تو|شما|را|رو|هم|برعهده|بهعهده|عهده|درپی|درانتظار)$/iu.test(last);
}

function fitFiloTitleLength(value) {
  // Filo has repeatedly rejected otherwise-valid submissions with a very short title
  // and with unsupported symbols. Normalize to a conservative, readable character set
  // before applying the 20–80 character publication bounds.
  let title = String(value || '').normalize('NFKC')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B\u200E-\u200F\u2060\uFEFF]/gu, ' ')
    .replace(/[^\p{L}\p{N}\p{M}\u200C\p{Extended_Pictographic}\u200D\uFE0E\uFE0F\s،؛:,.!?؟()«»'’\-–—_]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
  if (title.length > FILO_TITLE_MAX_CHARS) {
    // Never cut a sentence in the middle just to satisfy the UI limit.
    // Keep a complete clause only when a natural terminal boundary exists.
    const prefix = title.slice(0, FILO_TITLE_MAX_CHARS);
    const boundaries = [...prefix.matchAll(/[.!؟؛،—–]/gu)];
    const boundary = boundaries.length ? boundaries[boundaries.length - 1].index : -1;
    if (boundary < FILO_TITLE_MIN_CHARS) return '';
    title = prefix.slice(0, boundary).trim();
  }
  if (title.length < FILO_TITLE_MIN_CHARS || title.length > FILO_TITLE_MAX_CHARS) return '';
  if (hasIncompleteEditorialTitle(title) || editorialTitleQualityReason(title)) return '';
  return title;
}

const EDITORIAL_TITLE_STOPWORDS = new Set([
  'و', 'در', 'به', 'با', 'از', 'برای', 'که', 'این', 'آن', 'یک', 'را', 'های', 'ها',
  'کرد', 'شد', 'است', 'هست', 'هم', 'اما', 'یا', 'روی', 'تا', 'بر', 'پس', 'قبل',
  'کلیپ', 'ویدئو', 'ویدیو', 'فیلم', 'تصویر', 'تصاویر', 'طنز', 'خنده', 'بامزه',
  'جالب', 'دیدنی', 'لحظه', 'روایت', 'آموزشی'
]);

function editorialTitleTokens(value) {
  return [...new Set(normalizeCaptionEditorialText(value)
    .toLocaleLowerCase('fa-IR')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map(token => token.trim())
    .filter(token => token.length > 1 && !EDITORIAL_TITLE_STOPWORDS.has(token)))];
}

const VIEWER_DIRECTED_PROMO_PATTERNS = [
  /(?:حتما|حتماً)\s*(?:این\s*)?(?:آهنگ|موزیک|ترانه|موسیقی|ویدئو|ویدیو|کلیپ|فیلم)?\s*(?:(?:رو|را)\s*)?(?:گوش\s*(?:کنید|کنین|کن|بدید|بدین)|ببینید|تماشا\s*کنید|مشاهده\s*کنید)/iu,
  /(?:عاشقش|دوستش)\s*(?:می[\s‌]*ش(?:ید|ی|ن|ود|وی)|خواهید\s*شد|خواهی\s*داشت)/iu,
  /(?:خوشتون|خوشتان|خوشت)\s*(?:می[\s‌]*آد|می[\s‌]*اد)/iu,
  /(?:سلام\s*[,،]?\s*)?(?:ممنونم|مرسی|سپاس(?:گزارم)?|تشکر(?:\s*می[\s‌]*کنم)?)[^]{0,100}(?:حمایت|همایت|همایتم|کانال|پیج)/iu,
  /(?:حمایتم|همایتم|حمایت(?:م)?|همایت(?:م)?)[^]{0,60}(?:کانال|پیج|بازدید|سر\s*بزن)/iu,
  /(?:یه|یک)?\s*سر\s*به\s*(?:کانال|پیج)(?:م|ِم|من)?\s*(?:من)?\s*(?:بزن|سر\s*بزن)/iu,
  /(?:کانال|پیج)(?:م|ِم|من)\s*(?:رو|را)?\s*(?:دنبال|بازدید|ببین)/iu,
  /از\s+دست\s+(?:ندید|ندهید|ندین)/iu
];

function isPromotionalEditorialTitle(value) {
  const title = normalizeCaptionEditorialText(value)
    .replace(/[يى]/gu, 'ی')
    .replace(/ك/gu, 'ک');
  return VIEWER_DIRECTED_PROMO_PATTERNS.some(pattern => pattern.test(title));
}

function editorialTitleQualityReason(value) {
  const title = normalizeCaptionEditorialText(value);
  if (!title) return 'title_without_safe_editorial_rewrite';
  if (/^(?:و\s*)?(?:نظر\s+خود\s+را\s+بنویسید|نظرت(?:ان|ون)\s*(?:را?\s*بنویسید|رو\s*بگید)|کامنت\s*بگذارید|نظر\s*(?:بدید|شما\s*چیه))\s*[!؟.]*$/iu.test(title) ||
      /(?:نظر\s+خود\s+را\s+بنویسید|نظرت(?:ان|ون)\s+رو\s+بگید|کامنت\s*بگذارید)\s*[!؟.]*$/iu.test(title)) {
    return 'title_engagement_bait_without_subject';
  }
  if (/^(?:این\s+)?(?:ویدئو|ویدیو|کلیپ|فیلم)\s+(?:رو|را)\s+دوست\s+داشت(?:ی|ید|ین)\s*[!؟.]*$/iu.test(title)) {
    return 'title_engagement_bait_without_subject';
  }
  if (isPromotionalEditorialTitle(title) ||
      /(?:لایک|لایك|فالو|فالوو|حمایت(?:\s*کنید|\s*کنین)?|یادتون\s+نره|دنبال(?:\s*کنید|\s*کنین)|عضو\s*(?:شوید|بشید)|عضویت|سابسکرایب|زنگوله|برای\s+کلیپ(?:های)?\s+بیشتر|کانال\s*(?:ما|مارا|رو|را)|نظر\s*(?:خود\s+را\s+بنویسید|شما\s*چیه|شمامهم|بدید)|نظرت(?:ان|ون)\s*(?:را?\s*بنویسید|رو\s*بگید|چیه)|کامنت\s*بگذارید|تا\s+(?:انتهای|آخر)\s+(?:ویدئو|ویدیو|کلیپ)|از\s+دست\s+(?:ندید|ندهید))/iu.test(title)) {
    return 'title_promotional_or_call_to_action';
  }
  if (hasIncompleteEditorialTitle(title)) return 'title_incomplete_sentence';

  const tokens = editorialTitleTokens(title);
  const substantive = tokens.filter(token =>
    !/^(?:پارت|قسمت|بخش|part|episode|کمدی|طنز|خنده|دار|کلیپ|ویدئو|ویدیو|فیلم|شماره|\d+)$/iu.test(token)
  );
  // Genre labels and episode numbers are not a subject. Require at least
  // two independent subject-bearing tokens before accepting a numbered title.
  if (/(?:پارت|قسمت|episode|part)\s*[0-9۰-۹]+/iu.test(title) && substantive.length < 2) {
    return 'title_generic_episode_label';
  }

  if (/^(?:یک\s+)?(?:فیلم|کلیپ|ویدئو|ویدیو)\s+(?:بسیار\s+|خیلی\s+)?(?:زیبا|جذاب|عالی|رمانتیک|فوق.?العاده)(?:\s+و\s+(?:بسیار\s+)?(?:زیبا|جذاب|عالی|رمانتیک))?.{0,70}$/iu.test(title)) {
    return 'title_generic_praise_without_subject';
  }

  const lowInformationWords = new Set([
    'جذاب','عاشقانه','احساسی','رمانتیک','باورنکردنی','باور','نکردنی','فوق','العاده',
    'زیبا','قشنگ','بسیار','خیلی','دیدنی','جالب','بامزه','خنده','دار','طنز','عالی','خاص','دلنشین','هیجان',
    'انگیز','سرگرم','کننده','چشم','نواز','محشر','دوست','داشتنی','داشتین','داشتید','باحال','خوب',
    'آموزش','آشپزی','ترفند','ایده','خلاقیت','نمونه','شماره','جدید','تازه','ویدئو','ویدیو','کلیپ','فیلم','صددرصد','صد','درصد','سبک','ترانه‌ای',
    'کمدی','قسمت','پارت','موسیقی','موزیک','آهنگ','راهنمای','روش','طرز','تهیه','پخت','ساخت','درست','کردن',
    'غذای','خوراک','خوشمزه','کاربردی','کوتاه','هست','ناب','ترند','وایرال','دابسمش','کودکانه',
    'معرفی','اینستاگرام','عشق','معشوق','هوش','مصنوعی','داستان','مختلف','دنیای','قاب'
  ]);
  const genericTopicTags = new Set([
    'چالش','مسابقه','سرگرمی','ترند','وایرال','دابسمش','کودکانه','معرفی',
    'بازی','هوش','مصنوعی','داستان','مختلف','دنیای','قاب','آرایشگری',
    'جدید','تازه','قسمت','پارت','دوبله','فارسی','فصل','اینستاگرام','عشق','معشوق'
  ]);
  const genericTopicTagCount = tokens.filter(token => genericTopicTags.has(token)).length;
  const meaningfulTokens = tokens.filter(token =>
    !lowInformationWords.has(token) &&
    !(genericTopicTagCount >= 3 && genericTopicTags.has(token)) &&
    !/^\d+$/u.test(token)
  );
  if (tokens.length && meaningfulTokens.length < 2) return 'title_generic_without_subject';

  if (tokens.length < 2) {
    return 'title_not_distinct_or_editorially_clean';
  }
  return null;
}

function characterBigramDice(left, right) {
  const a = normalizeComparable(left);
  const b = normalizeComparable(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = value => {
    const counts = new Map();
    for (let i = 0; i < value.length - 1; i++) {
      const gram = value.slice(i, i + 2);
      counts.set(gram, (counts.get(gram) || 0) + 1);
    }
    return counts;
  };
  const aa = grams(a), bb = grams(b);
  let overlap = 0;
  for (const [gram, count] of aa) overlap += Math.min(count, bb.get(gram) || 0);
  return (2 * overlap) / (a.length + b.length - 2);
}

function removeRepeatedTrailingPhrase(value) {
  const words=String(value||'').trim().split(/\s+/).filter(Boolean);
  if(words.length<4)return words.join(' ');
  const normalizeWord=word=>normalizeCaptionEditorialText(word).toLocaleLowerCase('fa-IR');
  for(let n=Math.min(3,Math.floor(words.length/2));n>=1;n--){
    const tail=words.slice(-n).map(normalizeWord);
    for(let start=0;start<=words.length-(2*n);start++){
      const prior=words.slice(start,start+n).map(normalizeWord);
      if(prior.every((word,index)=>word&&word===tail[index])){
        const reduced=words.slice(0,-n).join(' ').trim();
        if(editorialTitleTokens(reduced).length>=2)return reduced;
      }
    }
  }
  return words.join(' ');
}

function compactHookTitle(value) {
  const trailingEmoji = extractTrailingExpressiveEmoji(value);
  let title = normalizeCaptionEditorialText(value);
  title = title
    .replace(/^روش\s+([^،؛:]+?)\s+برای\s+پاک\s+کردن\s+(.+)$/u, 'پاک کردن $2 به سبک $1')
    .replace(/^روش\s+پخت\s+/u, 'پخت ')
    .replace(/^روش\s+ساخت\s+/u, 'ساخت ')
    .replace(/^روش\s+آماده‌سازی\s+/u, 'آماده‌سازی ')
    .replace(/^راهنمای\s+/u, '')
    .replace(/^ترانه\s+«(.+)»\s+از\s+(.+)$/u, 'آهنگ «$1» از $2')
    .replace(/^همخوانی\s+(.+?)\s+و\s+(.+?)\s+با\s+ترانه\s+«.+»$/u, 'همخوانی $1 و $2')
    .replace(/^شوخی\s+با\s+دیدار\s+/u, 'شوخیِ بازی ')
    .replace(/^بازی\s+با\s+(.+)\s+در\s+قالب\s+طنز$/u, 'بازی طنز با $1')
    .replace(/^بهترین\s+رفیق(?:‌)?ها\s+در\s+قاب\s+طنز$/u, 'طنزِ بهترین رفیق‌ها')
    .replace(/^واکنش\s+بامزه\s+(.+?)\s+به\s+اتفاق\s+غیرمنتظره$/u, 'واکنش بامزه $1')
    .replace(/^تبریک\s+تولد\s+به\s+متولد\s+/u, 'تولد متولدین ')
    .replace(/^سنجاب\s+در\s+حال\s+خوردن\s+آجیل$/u, 'سنجاب آجیل می‌خورد')
    .replace(/^آب\s+خوردن\s+پرنده\s+از\s+در\s+بطری$/u, 'پرنده از در بطری آب می‌خورد')
    .replace(/پاک کردن/gu, 'پاک‌کردن')
    .replace(/یزدی ها/gu, 'یزدی‌ها')
    .replace(/\s+/g, ' ')
    .trim();

  // Drop generic praise even from otherwise-short titles, but keep the rewrite
  // only when it remains a complete, subject-bearing headline.
  const withoutFiller = title
    .replace(/(^|\s)(?:بسیار|خیلی|فوق‌العاده|باورنکردنی|جذاب|دیدنی|تماشایی)(?:\s+و)?(?=\s|$)/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (withoutFiller !== title &&
      withoutFiller.length >= FILO_TITLE_MIN_CHARS &&
      editorialTitleTokens(withoutFiller).length >= 2 &&
      !hasIncompleteEditorialTitle(withoutFiller)) {
    title = withoutFiller;
  }
  if (title.length > 64) {
    const prefix = title.slice(0, 65);
    const boundary = prefix.lastIndexOf(' ');
    if (boundary >= 28) title = prefix.slice(0, boundary).trim();
  }
  return appendTrailingExpressiveEmoji(title, trailingEmoji);
}

function hookTitleScore(value) {
  const title = normalizeCaptionEditorialText(value);
  const words = editorialTitleTokens(title);
  const wordCount = title.split(/\s+/u).filter(Boolean).length;
  let score = 0;
  if (wordCount >= 3 && wordCount <= 4) score += 14;
  else if (wordCount === 2 || wordCount === 5) score += 8;
  else if (wordCount === 6) score += 3;
  else if (wordCount >= 7) score -= 10;
  if (title.length <= 22) score += 10;
  else if (title.length <= 32) score += 7;
  else if (title.length <= 42) score += 4;
  else if (title.length <= 52) score += 1;
  else score -= 8;
  if (/(?:واکنش|شوت|گل|دریبل|پرش|بازسازی|پخت|ساخت|شوخی|همخوانی|رقص|شعبده|غافلگیری|مربا)/u.test(title)) score += 4;
  if (words.length < 2) score -= 20;
  if (/(?:جذاب|باورنکردنی|دیدنی|تماشایی|عالی|خاص)/u.test(title) && words.length < 3) score -= 3;
  return score;
}

function descriptionBasedTitleCandidate(sourceDescription, sourceTitle = '') {
  const normalizedSourceTitle = String(sourceTitle || '').trim();
  const cleanedSourceTitle = normalizedSourceTitle
    ? cleanRepostCaptionTitle(normalizedSourceTitle)
    : '';
  const raw = normalizeCaptionEditorialText(sourceDescription)
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[^\s#]+/gu, ' ')
    .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(/^(?:(?:در\s+این\s+(?:ویدئو|ویدیو|کلیپ|فیلم)|موضوع\s+(?:این\s+)?ویدئو)\s*[:،؛-]?\s*)+/iu, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A short/generic caption must not override a more specific source headline.
  // Only descriptions meeting Filo's safe minimum can contribute an alternate title.
  if (!raw || raw.length < FILO_DESCRIPTION_MIN_CHARS) return null;
  // Metadata stacks are not natural-language descriptions and must never become titles.
  if (isKeywordStackedMetadata(raw)) return null;
  const sentences = raw.split(/(?<=[.!؟])\s+|[\n\r]+/u);
  for (const rawSentence of sentences) {
    const sentence = rawSentence
      .replace(/^(?:(?:در\s+این\s+(?:ویدئو|ویدیو|کلیپ|فیلم)|موضوع\s+(?:این\s+)?ویدئو)\s*[:،؛-]?\s*)+/iu, '')
      .replace(/^(?:(?:لطفاً|لطفا)\s*)?(?:این\s+)?(?:ویدئو|ویدیو|کلیپ)\s+(?:را\s+)?(?:ببینید|تماشا کنید|مشاهده کنید)\s*[:،؛-]?\s*/iu, '')
      .replace(/[.!؟،؛,;]+$/u, '')
      .replace(/\s+(?:را|رو)\s*$/iu, '')
      .trim();
    if (sentence.length < 10) continue;
    let candidate;
    try {
      candidate = cleanRepostCaptionTitle(sentence)
        .replace(/\s+(?:را|رو)\s*$/iu, '')
        .trim();
    } catch { continue; }
    // A description is useful only when it contributes a genuinely distinct
    // factual subject. Rewording the same generic source title is not a rewrite.
    if (cleanedSourceTitle && characterBigramDice(cleanedSourceTitle, candidate) >= 0.72) continue;
    if (candidate.length < FILO_TITLE_MIN_CHARS) continue;
    if (editorialTitleQualityReason(candidate)) continue;
    if (policyTextRiskReason({ title: candidate })) continue;
    return fitFiloTitleLength(candidate);
  }
  return null;
}

function primaryEditorialTitleSegment(value) {
  const original = String(value || '').trim();
  // Preserve known multi-clause franchise titles so their source-specific
  // rewrite rule can retain all named characters and the actual hook.
  if (/^ناستیا\s+استیسی\s+ناستیا[\s،,]+ناستیا\s+و\s+بابایی[\s،,]+برنامه\s+کودک\s+ناستیا[\s،,]+چالش$/u.test(original)) {
    return original;
  }
  const parts = original.split(/\s*(?:\||\/|,|،|؛|;)\s*/u).map(part => part.trim()).filter(Boolean);
  if (parts.length <= 1) return original;
  // Source channels often append duplicated names/categories after commas,
  // slashes or semicolons. Select the first complete, subject-bearing clause.
  const valid = parts.find(part => part.length >= FILO_TITLE_MIN_CHARS &&
    !editorialTitleQualityReason(part) && !hasIncompleteEditorialTitle(part));
  if (!valid) return original;
  const firstTokens = editorialTitleTokens(valid);
  const suffixTokens = new Set(editorialTitleTokens(
    parts.slice(parts.indexOf(valid) + 1).join(' ')
  ));
  const repeatedSubjectTokens = firstTokens.filter(token => suffixTokens.has(token)).length;
  // Do not interpret normal artist/song or title/subtitle punctuation as a
  // category boundary. Trim only when the trailing fragments repeat the same subject.
  return repeatedSubjectTokens >= Math.min(2, firstTokens.length) ? valid : original;
}

function createDistinctRepostTitle(sourceTitle, sourceDescription = '', sourceCode = '') {
  const sourceTitleText = String(sourceTitle || '');
  const keywordTagList = sourceTitleText.split(/[\\/|]/u).filter(part => part.trim()).length >= 6;
  let cleaned = '';
  try { cleaned = primaryEditorialTitleSegment(cleanRepostCaptionTitle(sourceTitle)); } catch { cleaned = ''; }

  const rules = [
    // Remove duplicated Persian/English anime names and redundant season metadata while retaining episode/dub facts.
    [/^انیمه\s+هولمز\s+کیوتو(?:\s*[\/|]\s*Holmes\s+Of\s+Kyoto)?\s+فصل\s*[۱1]\s+قسمت\s*[۱1]\s+دوبله\s+فارسی$/iu,
      () => ['انیمه هولمز کیوتو؛ قسمت اول با دوبله فارسی']],
    // Collapse duplicate BabyBus format labels while retaining the actual railway-safety topic.
    [/^کارتون\s+بیبی\s*باس\s*[-–—]\s*انیمیشن\s+بی\s*بی\s*باس\s*[-–—]\s*(قوانین\s+ایمنی\s+راه\s+آهن)$/u,
      match => [match[1].replace(/\s+راه\s+آهن$/u, ' راه‌آهن') + ' در کارتون بیبی‌باس']],
    // Replace AI-cartoon keyword stacks with a readable headline; "viral" is omitted as unneeded hype.
    [/^کارتون\s+(.+?)\s+در\s+واقعیت\s+(?:کلیپ\s+)?طنز\s+(?:وایرالی\s+)?ساخته\s+شده\s+با\s+هوش\s+مصنوعی$/u,
      match => [match[1].trim() + ' در دنیای واقعی؛ کلیپی طنز با هوش مصنوعی']],
    // Replace keyword-stacked Sakura/anime/music metadata with a readable, source-grounded Persian headline.
    [/(?=.*(?:\banime\b|انیمه))(?=.*(?:\bsakura\b|ساکورا))(?=.*(?:ساز|نوازند|موزیک|موسیقی|آهنگ)).*/iu, () => ['ساکورا؛ اجرای ساز در دنیای انیمه']],
    [/^ناستیا\s+استیسی\s+ناستیا[\s،,]+ناستیا\s+و\s+بابایی[\s،,]+برنامه\s+کودک\s+ناستیا[\s،,]+چالش$/u,()=>['ناستیا و استیسی چالش با بابایی']],
    [/^(?:فراگمان|فراغمان|تیزر|تریلر|پیش.?نمایش)\s+(?:اول\s+)?قسمت\s+([0-9۰-۹]+|اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|یازدهم|دوازدهم)\s+سریال\s+(ترکی\s+)?(.+)$/u,m=>['سریال '+(m[2]||'')+m[3]+' قسمت '+m[1]]],
    [/^(.+?)\s*[:،]\s*(?:انیمیشن|کارتون|سریال)\s+(?:قسمت|پارت)\s*(.+)$/u,m=>[m[1]+' قسمت '+m[2]]],
    [/^آموزش\s+(?:پخت|پختن)\s+(.+)$/u,m=>['روش پخت '+m[1]]],
    [/^آموزش\s+(?:ساخت|درست کردن)\s+(.+)$/u,m=>['روش ساخت '+m[1]]],
    [/^بلوچی\s+آهنگ\s+بلوچی\s+(.+)$/u,m=>['ترانه بلوچی «'+m[1]+'»']],
    [/^دانلود\s+آهنگ(?:\s+جدید)?\s+(.+?)\s+به\s+نام\s+(.+)$/u,m=>['ترانه «'+m[2]+'» از '+m[1]]],
    [/^گروه\s+(?:موسیقی|موزیک)\s+(.+?)\s+اجرای\s+.+$/u,m=>['گروه موسیقی '+m[1]+' برای اجرای مجالس']],
    [/^آهنگ\s+(افشین\s+آذری)\s+و\s+(وفا\s+شریفوا)\s+(.+)$/u,m=>['همخوانی '+m[1]+' و '+m[2]+' با ترانه «'+m[3]+'»']],
    [/^(?:خنده\s*دار|طنز|کلیپ\s+طنز)\s+(?:پارت|قسمت)\s*([0-9۰-۹]+)(?:\s+.*)?$/u,m=>['کلیپ طنز، قسمت '+m[1]]],
    [/^([0-9۰-۹]{1,2})\s+آبان\s+ماهی\s+عزیز\s+تولدت\s+مبارک$/u,m=>['تبریک تولد به متولد '+m[1]+' آبان']],
    [/^طنر\s+بازی\s+کردن\s+با\s+(.+)$/u,m=>['بازی با '+m[1]+' در قالب طنز']],
    [/^طنز\s+بهترین\s+رفیق\s+ها$/u,()=>['بهترین رفیق‌ها در قاب طنز']],
    [/^طنز\s+دیدار\s+(.+)$/u,m=>['شوخی با دیدار '+m[1]]],
    [/^طرز\s+تهیه\s+(.+)$/u,m=>['روش پخت '+m[1],'پخت '+m[1]]],
    [/^دستور\s+تهیه\s+(.+)$/u,m=>['روش آماده‌سازی '+m[1],'آماده‌سازی '+m[1]]],
    [/^پاک\s+کردن\s+(.+?)\s+به\s+سبک\s+(.+)$/u,m=>['روش '+m[2]+' برای پاک کردن '+m[1]]],
    [/^(.+?)\s+به\s+سبک\s+(.+)$/u,m=>['روش '+m[2]+' برای '+m[1]]],
    [/^کتاب\s+صوتی\s+(.+?)\s+با\s+صدای\s+(.+)$/u,m=>['شنیدن '+m[1]+' با صدای '+m[2]]],
    [/^آموزش\s+(.+)$/u,m=>['راهنمای '+m[1]]],
    [/^چگونه\s+(.+)$/u,m=>['روش '+m[1]]],
    [/^(.+?)\s+در\s+(.+)$/u,m=>[m[2]+'؛ '+m[1]]]
  ];

  const drafts = [];
  const regionalMusicRewrite = hasStackedGenericPraise(sourceTitleText) &&
    isSpecificRegionalMusicTitle(sourceTitleText)
    ? regionalMusicRewriteTitle(sourceTitleText) : '';
  if (regionalMusicRewrite) drafts.push(regionalMusicRewrite);
  if (!keywordTagList && !regionalMusicRewrite) {
    for (const [pattern, rewrite] of rules) {
      const match = cleaned.match(pattern);
      if (match) { drafts.push(...rewrite(match)); break; }
    }
  }
  const descriptionCandidate = descriptionBasedTitleCandidate(sourceDescription, sourceTitle);
  if (descriptionCandidate) drafts.push(descriptionCandidate);
  if (!keywordTagList && !regionalMusicRewrite && cleaned && !hasStackedGenericPraise(cleaned) &&
      !editorialTitleQualityReason(cleaned) && !policyTextRiskReason({ title: cleaned })) {
    drafts.push(cleaned);
  }

  const candidates = [];
  for (const draft of drafts) {
    const factualDraft = removeRepeatedTrailingPhrase(draft);
    if (factualDraft.length < FILO_TITLE_MIN_CHARS) continue;
    const candidate = fitFiloTitleLength(compactHookTitle(factualDraft));
    if (candidates.includes(candidate)) continue;
    if (editorialTitleQualityReason(candidate)) continue;
    const tokens = editorialTitleTokens(candidate);
    if (tokens.length < 2) continue;
    if (candidate.length < FILO_TITLE_MIN_CHARS || candidate.length > FILO_TITLE_MAX_CHARS) continue;
    const contentWords = normalizeCaptionEditorialText(candidate).toLocaleLowerCase('fa-IR')
      .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[^\p{L}\p{N}]+/gu, ' ')
      .split(/\s+/).filter(token => token.length > 1 && !EDITORIAL_TITLE_STOPWORDS.has(token));
    const counts = new Map();
    for (const token of contentWords) counts.set(token, (counts.get(token) || 0) + 1);
    if ([...counts.values()].some(count => count > 1)) continue;
    // A clean, subject-bearing source headline may remain as-is. The similarity
    // guard applies only to alternate drafts, not to the validated source title.
    const keepsCleanSourceTitle = normalizeComparable(candidate) === normalizeComparable(cleaned);
    if (characterBigramDice(sourceTitle, candidate) > 0.86 && !keepsCleanSourceTitle) continue;
    if (policyTextRiskReason({ title: candidate })) continue;
    candidates.push(candidate);
  }
  if (candidates.length) {
    const cleanSourceKey = normalizeComparable(cleaned);
    const hasSpecificRewriteRule = rules.some(([pattern]) => pattern.test(cleaned));
    const isNaturalSourceTitle = value => {
      const title = normalizeCaptionEditorialText(value);
      const wordCount = title.split(/\s+/u).filter(Boolean).length;
      return !hasSpecificRewriteRule &&
        Boolean(cleanSourceKey) &&
        normalizeComparable(value) === cleanSourceKey &&
        title.length <= 56 &&
        wordCount >= 2 && wordCount <= 7 &&
        !/^(?:های|ها|طنز|خنده|کلیپ|ویدئو|ویدیو|فیلم|لحظه|قسمت|پارت|طرز|روش|آموزش|راهنمای)(?:\s|$)/u.test(title);
    };
    candidates.sort((left, right) =>
      Number(isNaturalSourceTitle(right)) - Number(isNaturalSourceTitle(left)) ||
      hookTitleScore(right) - hookTitleScore(left) || left.length - right.length
    );
    return candidates[0];
  }

  // No fallback may bypass editorial quality. A factual description can still
  // supply the subject, but the final headline is compacted before validation.
  const fallbackDescription = descriptionBasedTitleCandidate(sourceDescription, sourceTitle);
  for (const fallback of [keywordTagList ? '' : cleaned, fallbackDescription]) {
    const candidate = fitFiloTitleLength(compactHookTitle(fallback));
    if (!candidate) continue;
    if (editorialTitleQualityReason(candidate)) continue;
    if (policyTextRiskReason({ title: candidate })) continue;
    return candidate;
  }

  return '';

}

function isKeywordStackedMetadata(value) {
  const raw = String(value || '');
  const text = normalizeCaptionEditorialText(raw)
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[^\s#]+|@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(/\p{Extended_Pictographic}|[\uFE0E\uFE0F]/gu, ' ')
    .replace(/[،,؛:|/•·]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const words = text.split(/\s+/u).filter(Boolean);
  if (words.length < 8 || /[.!؟؛\n\r]/u.test(raw)) return false;
  const filler = new Set([
    'جدید','تازه','زیبا','قشنگ','جذاب','بامزه','عالی','خاص','عاشق','عشق',
    'موزیک','موسیقی','هنر','زندگی','زن','دختر','ژاپن','انیمه','ساز','بازی',
    'چالش','مسابقه','سرگرمی','داستان','هوش','مصنوعی','دابسمش','خفن','ترند',
    'وایرال','کلیپ','کودکانه','آرایشگری','معرفی','دوبله','فارسی','فصل',
    'قسمت','قهرمانان','اینستاگرام','معشوق','مختلف','دنیای','قاب',
    'new','beautiful','pretty','love','girl','woman','japan','music','song','art','life'
  ]);
  const fillerCount = words.filter(word => filler.has(word.toLocaleLowerCase('fa-IR'))).length;
  return fillerCount >= 4 && fillerCount / words.length >= 0.3;
}

function cleanRepostDescription(sourceDescription, sourceTitle, repostTitle) {
  const sourceParts = normalizeCaptionEditorialText(sourceDescription)
    .split(/(?<=[.!؟])\s+|[\n\r]+/u)
    .map(part => part.trim())
    .filter(part => part && !/(?:لایک|لایك|فالو|حمایت|یادتون\s+نره|دنبال(?:\s*کنید|\s*کنین)|عضو\s*(?:شوید|بشید)|سابسکرایب|برای\s+کلیپ(?:های)?\s+بیشتر|کانال\s*(?:ما|مارا|رو|را)|لذت\s+ببرید|نظر\s+خود\s+را\s+بنویسید|نظرت(?:ان|ون)\s+رو\s+بگید|کامنت\s+بگذارید)/iu.test(part));
  const seenDescriptionParts = new Set();
  const source = sourceParts.filter(part => {
    const key = normalizeComparable(part);
    if (!key || seenDescriptionParts.has(key)) return false;
    seenDescriptionParts.add(key);
    return true;
  }).join(' ');
  const description = source
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/#[^\s#]+/gu, ' ')
    .replace(/@[\p{L}\p{N}_.-]+/gu, ' ')
    .replace(/برای\s+شما\s+(?:عزیزان|دوستان(?:\s+عزیز)?)/giu, ' ')
    .replace(/(?:دوستان\s+عزیز|عزیزانِ?\s+همراه)/giu, ' ')
    .replace(/(?:لطفاً|لطفا)\s*(?:لایک|پسند|فالو|دنبال|عضویت|اشتراک).{0,160}$/iu, ' ')
    .replace(/(?:با\s+ما\s+همراه\s+باشید|همراه\s+ما\s+باشید)(?:\s+و\s+)?(?:لذت\s+ببرید)?/giu, ' ')
    .replace(/لذت\s+ببرید/giu, ' ')
    .replace(/(?:لایک\s+کنید|فالو\s+کنید|ما\s+را\s+دنبال\s+کنید|عضو\s+شوید)/giu, ' ')
    .replace(/\s+([،؛:,.!?؟])/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  const metadataText = String(sourceTitle || '') + ' ' + String(sourceDescription || '');
  const isSakuraAnimeMusic = /(?=.*(?:\banime\b|انیمه))(?=.*(?:\bsakura\b|ساکورا))(?=.*(?:ساز|نوازند|موزیک|موسیقی|آهنگ))/iu.test(metadataText);
  const titleIsKeywordStacked = isKeywordStackedMetadata(sourceTitle);
  const descriptionIsKeywordStacked = isKeywordStackedMetadata(sourceDescription);
  const topicText = String(repostTitle || sourceTitle || '');
  const hashtags = [];
  if (/(?:انیمه|ساکورا|کارتون|انیمیشن)/iu.test(topicText)) hashtags.push('#انیمه');
  if (/(?:موسیقی|موزیک|آهنگ|ساز|نوازند)/iu.test(topicText)) hashtags.push('#موسیقی');
  if (/(?:نوازند|ساز)/iu.test(topicText)) hashtags.push('#نوازندگی');
  const hashtagLine = [...new Set(hashtags)].slice(0, 3).join(' ');

  let editorialReplacement = '';
  if (isSakuraAnimeMusic && (titleIsKeywordStacked || descriptionIsKeywordStacked || description.length < FILO_DESCRIPTION_MIN_CHARS)) {
    editorialReplacement = 'ساکورا در این کلیپ ساز می‌نوازد و اجرای موسیقی را در فضای انیمه به تصویر می‌کشد.';
  } else if ((descriptionIsKeywordStacked || (!description && titleIsKeywordStacked)) && repostTitle) {
    const headline = cleanRepostCaptionTitle(repostTitle);
    if (headline && !policyTextRiskReason({ title: headline })) {
      editorialReplacement = 'در این کلیپ «' + headline + '» را می‌بینید. به جزئیات صحنه دقت کنید و بگویید کدام بخش بیشتر توجهتان را جلب کرد.';
    }
  }
  if (editorialReplacement && hashtagLine) editorialReplacement += '\n' + hashtagLine;

  // A concise factual fallback avoids Filo's "description too short" rejection.
  // It is grounded only in the already-authorized source title and preserves any
  // remaining factual source description; it does not invent scene details.
  const topic = cleanRepostCaptionTitle(
    hasStackedGenericPraise(sourceTitle) && repostTitle ? repostTitle : sourceTitle
  );
  const groundedFallback = topic && !policyTextRiskReason({ title: topic })
    ? 'این ویدئو دربارهٔ «' + topic + '» است.' : '';
  const finalDescription = editorialReplacement ||
    (description.length >= FILO_DESCRIPTION_MIN_CHARS
      ? description
      : [groundedFallback, description].filter(Boolean).join(' '));
  return appendFiloCallToAction(trimAtWord(finalDescription || topic || 'توضیحات تکمیلی در متن اصلی موجود نیست.', 900), 1100);
}

function createRepostMetadata(video, sourceCode) {
  const sourceTitle = String(video && video.title || '').replace(/\s+/g, ' ').trim();
  const sourceDescription = String(video && video.description || '').replace(/\s+/g, ' ').trim();
  const risk = policyTextRiskReason(video);
  if (risk) throw new Error('filo_policy_text_risk:' + risk);
  const fallbackTitle = createDistinctRepostTitle(sourceTitle, sourceDescription, sourceCode);
  const fittedTitle = fitFiloTitleLength(
    buildFiloSourceTitle(sourceTitle, sourceCode, sourceDescription, fallbackTitle)
      .replace(/[\p{Extended_Pictographic}\u200D\uFE0E\uFE0F]/gu, '')
  );
  const finalTitleCheck = validateFiloTitleForSubmit(fittedTitle);
  const title = finalTitleCheck.ok ? finalTitleCheck.title : '';
  const titleIssue = !finalTitleCheck.ok
    ? finalTitleCheck.reason
    : editorialTitleQualityReason(title) ||
      (title.length < FILO_TITLE_MIN_CHARS || title.length > FILO_TITLE_MAX_CHARS
        ? 'title_length_out_of_policy' : null);
  if (titleIssue || hasIncompleteEditorialTitle(title)) {
    throw new Error('filo_title_policy:' + (titleIssue || 'title_incomplete_sentence'));
  }
  const description = cleanRepostDescription(sourceDescription, sourceTitle, title);
  return { title, description, sourceTitle, sourceDescription, sourceCode };
}

function crimeStoryCluster(title) {
  const value = String(title || '').normalize('NFKC').toLocaleLowerCase('fa-IR');
  if (!CRIME_EVENT_CLUSTER_PATTERN.test(value)) return null;
  const city = IRANIAN_CITY_EVENT_CLUSTERS.find(entry => entry.pattern.test(value));
  return city ? 'violent_crime:' + city.key : null;
}

function topicDuplicateMatch(state,title,now=Date.now()) {
  const nowMs=Number.isFinite(Number(now))?Number(now):Date.now();
  const allPosts=state&&Array.isArray(state.posts)?state.posts:[];
  const titleKey=normalizeComparable(title);
  const acceptedStatuses=new Set(['public_verified','submitted_pending_approval','submitted_unconfirmed']);
  const titleVariants=post=>[post.repostTitle,post.title,post.sourceTitle]
    .map(value=>String(value||'').trim()).filter(Boolean);

  // Exact source or rewritten titles are never reused, even after the 48-hour
  // semantic-duplicate window. A source title must not be hidden by repostTitle.
  for(const post of allPosts){
    if(!post||!acceptedStatuses.has(post.status))continue;
    for(const previousTitle of titleVariants(post)){
      if(titleKey&&normalizeComparable(previousTitle)===titleKey){
        return {
          duplicate:true,reason:'exact_title_already_used',
          matchedTitle:previousTitle.slice(0,180),
          matchedSourceCode:post.sourceCode||null,
          jaccard:1,characterSimilarity:1
        };
      }
    }
  }

  const tokens=editorialTitleTokens(title);
  if(tokens.length<3)return {duplicate:false,reason:'insufficient_topic_tokens'};
  const current=new Set(tokens);
  const recent=allPosts
    .filter(post=>post&&acceptedStatuses.has(post.status))
    .filter(post=>{
      const at=Date.parse(post.submittedAt||post.verifiedAt||post.at||'');
      return Number.isFinite(at)&&at<=nowMs&&nowMs-at<=TOPIC_DUPLICATE_WINDOW_MS;
    })
    .sort((a,b)=>Date.parse(b.submittedAt||b.verifiedAt||b.at||'')-Date.parse(a.submittedAt||a.verifiedAt||a.at||''));
  const currentCrimeCluster = crimeStoryCluster(title);
  for(const post of recent){
    for(const previousTitle of titleVariants(post)){
      const previousCrimeCluster = crimeStoryCluster(previousTitle);
      if (currentCrimeCluster && previousCrimeCluster === currentCrimeCluster) {
        return {
          duplicate: true, reason: 'recent_story_cluster_duplicate',
          matchedTitle: previousTitle.slice(0, 180),
          matchedSourceCode: post.sourceCode || null,
          storyCluster: currentCrimeCluster
        };
      }
      const previous=new Set(editorialTitleTokens(previousTitle));
      if(previous.size<3)continue;
      const common=[...current].filter(token=>previous.has(token));
      const unionSize=new Set([...current,...previous]).size;
      const jaccard=common.length/unionSize;
      const smallerSetCoverage=common.length/Math.min(current.size,previous.size);
      const characterSimilarity=characterBigramDice(title,previousTitle);
      const sameSpecificTopic=common.length>=3&&jaccard>=0.65&&smallerSetCoverage>=0.9;
      const nearlySameTitle=characterSimilarity>=0.91;
      if(sameSpecificTopic||nearlySameTitle){
        return {
          duplicate:true,reason:'recent_topic_duplicate',
          matchedTitle:previousTitle.slice(0,180),
          matchedSourceCode:post.sourceCode||null,commonTokens:common.slice(0,8),
          jaccard:Math.round(jaccard*100)/100,
          characterSimilarity:Math.round(characterSimilarity*100)/100
        };
      }
    }
  }
  return {duplicate:false};
}

// Check the original source headline before the rewritten publication title.
// Different Filo IDs can carry the same source video under altered feed metadata;
// the detail endpoint is authoritative for the title actually being republished.
function candidateDuplicateMatch(state, sourceTitle, repostTitle, now = Date.now()) {
  const source = String(sourceTitle || '').trim();
  if (source) {
    const sourceMatch = topicDuplicateMatch(state, source, now);
    if (sourceMatch.duplicate) return { ...sourceMatch, checkedField: 'source_title' };
  }
  const repost = String(repostTitle || '').trim();
  if (repost) {
    const repostMatch = topicDuplicateMatch(state, repost, now);
    if (repostMatch.duplicate) return { ...repostMatch, checkedField: 'repost_title' };
  }
  return { duplicate: false };
}

function candidateMetadataFingerprint(video) {
  const title=normalizeCaptionEditorialText(video&&video.title||'');
  const description=normalizeCaptionEditorialText(video&&video.description||'');
  return crypto.createHash('sha256').update(title+'\0'+description).digest('hex');
}

function isTitleRewriteRejectionReason(reason) {
  return reason === 'title_without_safe_editorial_rewrite' ||
    reason === 'title_engagement_bait_without_subject' ||
    reason === 'title_not_distinct_or_editorially_clean' ||
    reason === 'source_title_too_short' ||
    reason === 'title_promotional_or_call_to_action' ||
    reason === 'title_generic_episode_label' ||
    reason === 'title_generic_praise_without_subject' ||
    reason === 'title_generic_without_subject' ||
    reason === 'title_incomplete_sentence' ||
    reason === 'title_length_out_of_policy' ||
    String(reason || '').startsWith('filo_title_policy:');
}

function detailFetchHttpDisposition(status) {
  const code = Number(status);
  if (code === 401) return 'session_expired';
  if (code === 403) return 'candidate_access_denied';
  if (code === 408 || code === 425 || code === 429 || code >= 500) return 'retryable';
  return 'permanent';
}


function isAccountRepublishQuotaMessage(value) {
  const text = String(value || '')
    .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('fa-IR');
  const explicitQuota = /سقف.{0,35}(?:بازنشر|انتشار|آپلود).{0,40}(?:تموم|تمام|پر|تکمیل|به پایان)|(?:ساعاتی|چند ساعت).{0,30}(?:بعد|دیگر).{0,30}(?:بازنشر|انتشار|مراجعه)|(?:repost|republish|upload).{0,30}(?:limit|quota).{0,30}(?:reached|exceeded|used up)/iu;
  // Filo currently returns: «شما در روز بیشتر از 36 نمیتوانید بازنشر کنید!».
  // Accept ASCII/Persian/Arabic digits and ZWNJ spelling variants as account-wide quota.
  const persianDailyLimitLead = /(?:در\s*روز|روزانه).{0,90}(?:(?:بیشتر|بیش)\s*از|حداکثر|سقف|محدودیت).{0,35}(?:[0-9۰-۹٠-٩]+)?/iu;
  const persianRepublishMention = /(?:بازنشر|بازپخش|انتشار|آپلود)/iu;
  const persianQuotaRefusal = /(?:نمی\s*توان(?:ید)?|مجاز\s*نیست(?:ید)?|امکان.{0,20}نیست|ندار(?:ید)?|به\s*پایان\s*رسیده)/iu;
  const englishDailyQuota = /(?:daily|per\s+day).{0,50}(?:repost|republish|upload).{0,50}(?:limit|quota|maximum|max|[0-9]+)/iu;
  const persianDailyQuota = persianDailyLimitLead.test(text) &&
    persianRepublishMention.test(text) && persianQuotaRefusal.test(text);
  return explicitQuota.test(text) || persianDailyQuota || englishDailyQuota.test(text);
}

function setAccountRepublishQuotaCooldown(state, now = Date.now()) {
  if (!state || typeof state !== 'object') return null;
  const detectedAt = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const recentEvents = (Array.isArray(state.accountRepublishQuotaEvents)
    ? state.accountRepublishQuotaEvents : [])
    .map(value => Date.parse(value))
    .filter(at => Number.isFinite(at) && at <= detectedAt && detectedAt - at <= 24 * 60 * 60 * 1000);
  recentEvents.push(detectedAt);
  state.accountRepublishQuotaEvents = recentEvents
    .sort((a, b) => a - b)
    .slice(-6)
    .map(at => new Date(at).toISOString());
  const occurrenceCount = state.accountRepublishQuotaEvents.length;
  // A stated per-day limit is not safely retryable after a 2–6 hour guess.
  // Use a full rolling 24-hour guard; occurrenceCount remains diagnostic only.
  const cooldownMs = ACCOUNT_REPUBLISH_QUOTA_COOLDOWN_MS;
  const entry = {
    reason: 'filo_account_republish_quota_reached',
    detectedAt: new Date(detectedAt).toISOString(),
    retryAfterAt: new Date(detectedAt + cooldownMs).toISOString(),
    cooldownMs,
    occurrenceCountIn24h: occurrenceCount
  };
  state.accountRepublishQuotaCooldown = entry;
  return entry;
}

function getAccountRepublishQuotaCooldown(state, now = Date.now()) {
  const entry = state && state.accountRepublishQuotaCooldown;
  if (!entry) return null;
  const retryAfter = Date.parse(entry.retryAfterAt || '');
  const current = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (!Number.isFinite(retryAfter) || retryAfter <= current) {
    delete state.accountRepublishQuotaCooldown;
    return null;
  }
  return { ...entry, remainingMs: retryAfter - current };
}


function releaseOneLegacy403CacheForAccountQuotaProbe(state, ranked, now = Date.now()) {
  if (!state) return null;
  const current = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (getAccountRepublishQuotaCooldown(state, current)) return null;
  const lastProbeAt = Date.parse(state.accountQuota403ProbeAt || '');
  if (Number.isFinite(lastProbeAt) && current - lastProbeAt < ACCOUNT_QUOTA_403_PROBE_INTERVAL_MS) {
    return null;
  }
  const cache = state.candidateRejections && typeof state.candidateRejections === 'object'
    ? state.candidateRejections : {};
  for (const entry of (Array.isArray(ranked) ? ranked : []).slice(0, MAX_DETAIL_CHECKS)) {
    const code = String(entry && entry.item && entry.item.video_code || '').trim();
    if (!code) continue;
    const rejection = cache[code];
    if (!rejection || rejection.reason !== 'detail_fetch:forbidden_403') continue;
    const retryAt = Date.parse(rejection.retryAfterAt || '');
    if (!Number.isFinite(retryAt) || retryAt <= current) continue;
    // Some old 403 caches were created by account-wide quota messages. Release
    // exactly one highest-ranked cached candidate at most every 12 hours. This
    // permits one authoritative response without clearing unrelated 403 entries.
    delete cache[code];
    state.accountQuota403ProbeAt = new Date(current).toISOString();
    state.accountQuota403ProbeCode = code;
    if (!state.accountQuota403ProbeMigrationAt) {
      state.accountQuota403ProbeMigrationAt = new Date(current).toISOString();
    }
    return code;
  }
  return null;
}

function getCachedDetailAccessRejection(state,code,now=Date.now()) {
  const entry = state && state.candidateRejections && state.candidateRejections[String(code || '').trim()];
  if (!entry || entry.reason !== 'detail_fetch:forbidden_403') return null;
  const retryAt = Date.parse(entry.retryAfterAt || '');
  if (!Number.isFinite(retryAt) || retryAt <= now) {
    delete state.candidateRejections[String(code || '').trim()];
    return null;
  }
  return entry;
}

function getCachedCandidateRejection(state,code,video,now=Date.now()) {
  const cache=state&&state.candidateRejections&&typeof state.candidateRejections==='object'
    ?state.candidateRejections:{};
  const key=String(code||'').trim(),entry=cache[key];
  if(!entry)return null;
  // Older publisher versions cached explicit Filo metadata rejections under the
  // generic API reason. If the ledger proves this source was rejected only for
  // title/description validation, let the one-time new-policy retry proceed.
  if(entry.reason==='filo_publish_not_accepted' && hasRetryableMetadataRejection(state,key)){
    delete cache[key];
    return null;
  }
  const retryAt=Date.parse(entry.retryAfterAt||'');
  const titlePolicyStale = isTitleRewriteRejectionReason(entry.reason) &&
    entry.titleRewritePolicyVersion !== TITLE_REWRITE_POLICY_VERSION;
  const filoMetadataPolicyStale = isMetadataValidationRejectionReason(entry.reason) &&
    (entry.titleRewritePolicyVersion !== TITLE_REWRITE_POLICY_VERSION ||
     entry.captionPolicyVersion !== CAPTION_POLICY_VERSION);
  // Older runs cached durations above 180 seconds as ineligible. That cap is
  // removed, so those stale local rejections must be reconsidered immediately.
  const obsoleteDurationMaximum = entry.reason === 'detail_gate:duration_out_of_short_form_range';
  if(titlePolicyStale || filoMetadataPolicyStale || obsoleteDurationMaximum || entry.fingerprint!==candidateMetadataFingerprint(video)||
     !Number.isFinite(retryAt)||retryAt<=now){
    delete cache[key];
    return null;
  }
  return entry;
}

function cacheCandidateRejection(state,code,video,reason,now=Date.now(),ttlMs=CANDIDATE_REJECTION_TTL_MS) {
  if(!state||!/^[A-Za-z0-9_-]{5,40}$/.test(String(code||'')))return;
  if(!state.candidateRejections||typeof state.candidateRejections!=='object')state.candidateRejections={};
  const normalizedReason=String(reason||'static_metadata_rejection').slice(0,220);
  state.candidateRejections[code]={
    fingerprint:candidateMetadataFingerprint(video),
    reason:normalizedReason,
    titleRewritePolicyVersion:(isTitleRewriteRejectionReason(normalizedReason)||isMetadataValidationRejectionReason(normalizedReason))?TITLE_REWRITE_POLICY_VERSION:null,
    captionPolicyVersion:CAPTION_POLICY_VERSION,
    rejectedAt:new Date(now).toISOString(),
    retryAfterAt:new Date(now+ttlMs).toISOString()
  };
  state.candidateRejections=Object.fromEntries(
    Object.entries(state.candidateRejections)
      .sort((a,b)=>String(b[1].rejectedAt||'').localeCompare(String(a[1].rejectedAt||'')))
      .slice(0,400)
  );
}

function isCandidateLevelFiloRejection(result) {
  if (!result || result.status !== 'rejected_by_filo' || !result.responseDiagnostics) return false;
  const diagnostics = result.responseDiagnostics;
  const keys = Array.isArray(diagnostics.bodyKeys) ? diagnostics.bodyKeys : [];
  const explicitKeys = new Set(['r', 'message', 'error', 'errors', 'reason', 'detail', 'details', 'status']);
  return keys.some(key => explicitKeys.has(String(key))) ||
    Boolean(diagnostics.r || diagnostics.message || diagnostics.error || diagnostics.reason || diagnostics.detail) ||
    (Array.isArray(diagnostics.uiErrors) && diagnostics.uiErrors.length > 0);
}

function buildFiloRejectionAuditRecord({
  sourceCode,
  sourceTitle,
  score,
  attemptResult,
  attemptedAt = new Date().toISOString()
} = {}) {
  const publishPayload = attemptResult && attemptResult.publishPayload &&
    typeof attemptResult.publishPayload === 'object'
    ? attemptResult.publishPayload : {};
  const attemptedTitle = String(publishPayload.title || '').trim();
  const diagnostics = attemptResult && attemptResult.responseDiagnostics &&
    typeof attemptResult.responseDiagnostics === 'object'
    ? attemptResult.responseDiagnostics : null;
  const numericScore = Number(score);
  const numericStatus = Number(attemptResult && attemptResult.httpStatus);

  return {
    sourceCode: String(sourceCode || '').trim(),
    sourceTitle: String(sourceTitle || '').trim().slice(0, 180) || null,
    attemptedTitle: attemptedTitle.slice(0, 180) || null,
    attemptedTitleLength: attemptedTitle.length,
    score: Number.isFinite(numericScore) ? numericScore : null,
    reason: String(attemptResult && attemptResult.reason || 'filo_publish_not_accepted').slice(0, 500),
    httpStatus: Number.isFinite(numericStatus) ? numericStatus : null,
    responseDiagnostics: diagnostics,
    submissionStartedAt: publishPayload.submissionStartedAt || null,
    attemptedAt: String(attemptedAt || new Date().toISOString())
  };
}

function imageDimensionsFromDataUrl(value) {
 const match=/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(value||''));
 if(!match)return null;
 const buffer=Buffer.from(match[2],'base64');
 if(match[1].toLowerCase()==='png'){
  const sig=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  if(buffer.length<24||!buffer.subarray(0,8).equals(sig))return null;
  const width=buffer.readUInt32BE(16),height=buffer.readUInt32BE(20);
  return width>0&&height>0?{width,height}:null;
 }
 const markers=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
 let offset=2;
 while(offset+9<buffer.length){
  if(buffer[offset]!==0xff){offset++;continue;}
  const marker=buffer[offset+1];offset+=2;
  if(marker===0xd8||marker===0xd9||(marker>=0xd0&&marker<=0xd7))continue;
  if(offset+7>=buffer.length)break;
  const length=buffer.readUInt16BE(offset);
  if(length<2||offset+length>buffer.length)break;
  if(markers.has(marker)&&length>=7){
   const height=buffer.readUInt16BE(offset+3),width=buffer.readUInt16BE(offset+5);
   return width>0&&height>0?{width,height}:null;
  }
  offset+=length;
 }
 return null;
}

function normalizePublishFieldName(value) {
  return String(value || '').replace(/[^a-z0-9\u0600-\u06ff]/gi, '').toLocaleLowerCase('en');
}

function flattenPublishBodyObject(value, params, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 5) return;
  for (const [key, item] of Object.entries(value)) {
    if (item === null || item === undefined) continue;
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      if (!params.has(key)) params.set(key, String(item));
    } else if (typeof item === 'object' && !Array.isArray(item)) {
      flattenPublishBodyObject(item, params, depth + 1);
    }
  }
}

function parseMultipartPublishBody(body, boundary) {
  const params = new Map();
  if (!boundary) return params;
  const delimiter = '--' + boundary;
  const chunks = String(body || '').split(delimiter);
  for (const chunk of chunks.slice(1)) {
    if (chunk.startsWith('--')) continue;
    const normalized = chunk.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    const separator = normalized.indexOf('\r\n\r\n');
    if (separator < 0) continue;
    const headers = normalized.slice(0, separator);
    const name = (headers.match(/content-disposition:[^\r\n]*\bname="([^"]+)"/i) || [])[1];
    if (!name) continue;
    const value = normalized.slice(separator + 4).replace(/\r?\n$/, '');
    params.set(name, value);
  }
  return params;
}

function rewriteMultipartPublishField(bodyValue, boundary, fieldName, value) {
  const body = Buffer.isBuffer(bodyValue) ? Buffer.from(bodyValue) : Buffer.from(String(bodyValue ?? ''), 'utf8');
  const token = String(boundary || '').trim();
  const name = String(fieldName || '').trim();
  if (!token || !name || /[\r\n]/.test(token + name)) return { ok: false, reason: 'multipart_boundary_or_field_invalid' };
  const marker = Buffer.from('--' + token, 'ascii');
  const closingMarker = Buffer.from('--' + token + '--', 'ascii');
  const firstMarkerAt = body.indexOf(marker);
  const closingAt = body.lastIndexOf(closingMarker);
  if (firstMarkerAt < 0 || closingAt <= firstMarkerAt) return { ok: false, reason: 'multipart_boundary_missing_or_malformed' };
  const separator = Buffer.from('\r\n\r\n', 'ascii');
  const replacementValue = Buffer.from(String(value), 'utf8');
  const parts = [body.subarray(0, firstMarkerAt)];
  let cursor = firstMarkerAt;
  let found = 0;
  let replaced = false;
  while (cursor < closingAt) {
    const markerAt = body.indexOf(marker, cursor);
    if (markerAt < 0 || markerAt >= closingAt) return { ok: false, reason: 'multipart_part_boundary_missing' };
    const nextMarkerAt = body.indexOf(marker, markerAt + marker.length);
    if (nextMarkerAt < 0 || nextMarkerAt > closingAt) return { ok: false, reason: 'multipart_next_boundary_missing' };
    const part = body.subarray(markerAt, nextMarkerAt);
    const headerEnd = part.indexOf(separator);
    if (headerEnd < 0) return { ok: false, reason: 'multipart_part_headers_malformed' };
    const headers = part.subarray(0, headerEnd).toString('latin1');
    const disposition = headers.match(/content-disposition:[^\r\n]*\bname="([^"]+)"/i);
    const isTarget = disposition && normalizePublishFieldName(disposition[1]) === normalizePublishFieldName(name);
    if (isTarget) {
      found++;
      if (!replaced) { parts.push(part.subarray(0, headerEnd + separator.length), replacementValue, Buffer.from('\r\n', 'ascii')); replaced = true; }
    } else { parts.push(part); }
    cursor = nextMarkerAt;
  }
  if (!replaced) {
    parts.push(Buffer.from('--' + token + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\n', 'ascii'), replacementValue, Buffer.from('\r\n', 'ascii'));
  }
  parts.push(body.subarray(closingAt));
  const rewritten = Buffer.concat(parts);
  const verified = parseMultipartPublishBody(rewritten.toString('utf8'), token);
  if (verified.get(name) !== String(value)) return { ok: false, reason: 'multipart_field_verification_failed' };
  return { ok: true, body: rewritten, replacedExisting: found > 0, removedDuplicates: Math.max(0, found - 1) };
}


function parseFiloPublishRequestBody(body, contentType = '') {
  const raw = String(body || '');
  const type = String(contentType || '').toLowerCase();
  if (type.includes('application/json') || (!type && /^\s*[\[{]/.test(raw))) {
    try {
      const json = JSON.parse(raw);
      const params = new Map();
      flattenPublishBodyObject(json, params);
      return { format: 'json', contentType: String(contentType || ''), raw, json, params, keys: [...params.keys()] };
    } catch {
      if (type.includes('application/json')) {
        return { format: 'invalid_json', contentType: String(contentType || ''), raw, json: null, params: new Map(), keys: [] };
      }
    }
  }
  if (type.includes('multipart/form-data')) {
    const boundary = (String(contentType).match(/boundary=(?:"([^"]+)"|([^;]+))/i) || [])[1] ||
      (String(contentType).match(/boundary=(?:"([^"]+)"|([^;]+))/i) || [])[2] || '';
    const params = parseMultipartPublishBody(raw, boundary.trim());
    return { format: 'multipart', contentType: String(contentType || ''), raw, boundary: boundary.trim(), json: null, params, keys: [...params.keys()] };
  }
  if (type.includes('application/x-www-form-urlencoded') || !type) {
    const params = new URLSearchParams(raw);
    if (params.size || !raw) {
      return { format: 'urlencoded', contentType: String(contentType || ''), raw, json: null, params: new Map(params.entries()), keys: [...params.keys()] };
    }
  }
  return { format: 'unknown', contentType: String(contentType || ''), raw, json: null, params: new Map(), keys: [] };
}

function getPublishBodyParam(params, ...aliases) {
  const entries = params instanceof Map ? [...params.entries()] : [];
  const normalized = new Map(entries.map(([key, value]) => [normalizePublishFieldName(key), value]));
  for (const alias of aliases) {
    const key = normalizePublishFieldName(alias);
    if (normalized.has(key)) return normalized.get(key);
  }
  return '';
}

function setJsonPublishBodyField(json, key, value, depth = 0) {
  if (!json || typeof json !== 'object' || Array.isArray(json) || depth > 5) return false;
  if (Object.prototype.hasOwnProperty.call(json, key)) {
    json[key] = value;
    return true;
  }
  for (const child of Object.values(json)) {
    if (child && typeof child === 'object' && !Array.isArray(child) &&
        setJsonPublishBodyField(child, key, value, depth + 1)) return true;
  }
  json[key] = value;
  return true;
}

function setPublishBodyParam(parsed, key, value) {
  if (!parsed || !(parsed.params instanceof Map) || !key) return false;
  const expected = String(value);
  const normalizedKey = normalizePublishFieldName(key);
  const existingKey = [...parsed.params.keys()].find(name => normalizePublishFieldName(name) === normalizedKey);
  if (parsed.format === 'multipart') {
    // Multipart audience flags must already be correct in the UI form; preserve the request bytes.
    return getPublishBodyParam(parsed.params, key) === expected;
  }
  if (parsed.format === 'json') {
    if (!setJsonPublishBodyField(parsed.json, existingKey || key, expected)) return false;
  } else if (parsed.format === 'urlencoded') {
    parsed.params.set(existingKey || key, expected);
    parsed.keys = [...parsed.params.keys()];
    return true;
  } else {
    return false;
  }
  parsed.params.set(existingKey || key, expected);
  parsed.keys = [...parsed.params.keys()];
  return true;
}

function serializeFiloPublishRequestBody(parsed) {
  if (!parsed || !(parsed.params instanceof Map)) return null;
  if (parsed.format === 'urlencoded') {
    const params = new URLSearchParams();
    for (const [key, value] of parsed.params.entries()) params.append(key, value);
    return params.toString();
  }
  if (parsed.format === 'json') return JSON.stringify(parsed.json);
  // Multipart bodies may contain binary or browser-managed fields. Preserve byte-for-byte;
  // the cover is optional and must never force a malformed multipart reconstruction.
  return null;
}

async function setAndVerifyFiloCheckbox(page, selector, expectedChecked) {
  const semanticTarget = selector === '#hasComment'
    ? /(?:اجازه.{0,16}ثبت نظر|ثبت نظر توسط کاربرا|ثبت نظر)/iu
    : selector === '#madeForKids'
      ? /(?:کودک|کودکان|اطفال|طفل|بچه(?:‌ها|ها)?)/iu
    : selector === '#over18'
      ? /(?:زیر|بالای|محدودیت|رده.?سنی).{0,24}(?:۱۸|18)|(?:۱۸|18).{0,24}(?:سال|سن|بزرگسال)/iu
      : null;

  const input = page.locator(selector).first();
  let inputCount = await input.count().catch(() => 0);
  let inputVisible = inputCount > 0 && await input.isVisible().catch(() => false);

  // The form may put audience controls in a collapsed secondary tab.
  if (!inputVisible) {
    for (const tabName of ['اطلاعات تکمیلی', 'اطلاعات بیشتر', 'تنظیمات پیشرفته']) {
      const tab = page.getByText(tabName, { exact: true }).first();
      if (await tab.isVisible().catch(() => false)) {
        await tab.click().catch(() => {});
        await page.waitForTimeout(250);
        break;
      }
    }
    inputCount = await input.count().catch(() => 0);
    inputVisible = inputCount > 0 && await input.isVisible().catch(() => false);
  }

  if (inputCount > 0) {
    const checked = await input.isChecked().catch(() => null);
    if (checked === expectedChecked) return checked;
    if (inputVisible) {
      if (expectedChecked) await input.check({ timeout: 7000 });
      else await input.uncheck({ timeout: 7000 });
      const verified = await input.isChecked();
      if (verified !== expectedChecked) throw new Error('filo_publish_checkbox_state_mismatch:' + selector);
      return verified;
    }
  }

  if (semanticTarget) {
    // Filo renders its checkbox inputs visually hidden inside clickable labels.
    // Playwright correctly reports those inputs as invisible; interact with the
    // visible label, then verify the real input state rather than guessing.
    const label = page.locator('label').filter({ hasText: semanticTarget }).first();
    const labelVisible = await label.isVisible().catch(() => false);
    if (labelVisible) {
      let associated = label.locator('input[type="checkbox"]').first();
      let associatedCount = await associated.count().catch(() => 0);
      if (associatedCount === 0) {
        const accessible = page.getByLabel(semanticTarget).first();
        associatedCount = await accessible.count().catch(() => 0);
        if (associatedCount > 0) associated = accessible;
      }
      if (associatedCount > 0) {
        const before = await associated.isChecked().catch(() => null);
        if (before === null) throw new Error('filo_publish_checkbox_state_unreadable:' + selector);
        if (before !== expectedChecked) await label.click({ timeout: 7000 });
        const verified = await associated.isChecked();
        if (verified !== expectedChecked) throw new Error('filo_publish_checkbox_state_mismatch:' + selector);
        return verified;
      }
      // A custom checkbox may expose the label without nesting the input.
      await label.click({ timeout: 7000 });
      const accessible = page.getByLabel(semanticTarget).first();
      if (await accessible.count().catch(() => 0)) {
        const verified = await accessible.isChecked();
        if (verified === expectedChecked) return verified;
      }
    }

    const roleCheckbox = page.getByRole('checkbox', { name: semanticTarget }).first();
    if (await roleCheckbox.count().catch(() => 0)) {
      const visible = await roleCheckbox.isVisible().catch(() => false);
      if (visible) {
        const checked = await roleCheckbox.isChecked().catch(() => null);
        if (checked === null) throw new Error('filo_publish_checkbox_state_unreadable:' + selector);
        if (checked !== expectedChecked) {
          if (expectedChecked) await roleCheckbox.check({ timeout: 7000 });
          else await roleCheckbox.uncheck({ timeout: 7000 });
        }
        const verified = await roleCheckbox.isChecked();
        if (verified !== expectedChecked) throw new Error('filo_publish_checkbox_state_mismatch:' + selector);
        return verified;
      }
    }
  }

  // The native repost route currently exposes only the comments checkbox;
  // audience flags are carried by the publish request, not by visible form controls.
  // Skip only when the live DOM confirms there is no audience checkbox at all.
  const routeUi = await page.evaluate((targetSelector) => {
    const path = location.pathname || '';
    const controls = [...document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')];
    const pattern = targetSelector === '#hasComment'
      ? /(?:اجازه.{0,16}ثبت نظر|ثبت نظر توسط کاربرا|ثبت نظر)/iu
      : targetSelector === '#madeForKids'
        ? /(?:کودک|کودکان|اطفال|طفل|بچه(?:‌ها|ها)?)/iu
        : /(?:زیر|بالای|محدودیت|رده.?سنی).{0,24}(?:۱۸|18)|(?:۱۸|18).{0,24}(?:سال|سن|بزرگسال)/iu;
    const hasAudienceControl = controls.some(element => {
      const labelText = element.labels
        ? [...element.labels].map(label => label.innerText || label.textContent || '').join(' ')
        : '';
      const nearbyText = [
        labelText,
        element.getAttribute('aria-label') || '',
        element.id || '',
        element.getAttribute('name') || '',
        element.parentElement && element.parentElement.innerText || '',
        element.parentElement && element.parentElement.parentElement && element.parentElement.parentElement.innerText || ''
      ].join(' ').replace(/[_-]/g, ' ');
      return pattern.test(nearbyText);
    });
    return { path, hasAudienceControl };
  }, selector).catch(() => ({ path: '', hasAudienceControl: true }));
  if (routeUi.path.startsWith('/republish/') && !routeUi.hasAudienceControl) {
    return false;
  }

  const diagnostics = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('input, [role="checkbox"], label, button, [role="tab"]')]
      .slice(0, 80)
      .map(element => ({
        tag: element.tagName,
        id: element.id || '',
        type: element.getAttribute('type') || '',
        role: element.getAttribute('role') || '',
        name: element.getAttribute('name') || '',
        checked: typeof element.checked === 'boolean' ? element.checked : null,
        ariaLabel: element.getAttribute('aria-label') || '',
        text: String(element.innerText || element.labels && [...element.labels].map(label => label.innerText).join(' ') || element.parentElement && element.parentElement.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120)
      }));
    return {
      url: location.pathname,
      title: document.title,
      controls,
      audienceText: String(document.body && document.body.innerText || '').slice(-1800)
    };
  }).catch(error => ({ diagnosticError: String(error && error.message || error) }));
  throw new Error('filo_publish_checkbox_not_found:' + selector + ':diagnostics=' + JSON.stringify(diagnostics).slice(0, 1800));
}

async function inspectNativeAudienceControlAvailability(page) {
  return page.evaluate(() => {
    const controls = [...document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')];
    const isVisible = element => {
      if (!element || element.disabled ||
          element.getAttribute('aria-disabled') === 'true') return false;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 &&
        style.display !== 'none' && style.visibility !== 'hidden' &&
        Number(style.opacity || 1) > 0;
    };
    const nearbyText = element => {
      const labels = element.labels
        ? [...element.labels].map(label => label.innerText || label.textContent || '').join(' ')
        : '';
      return [
        labels,
        element.getAttribute('aria-label') || '',
        element.id || '',
        element.getAttribute('name') || '',
        element.parentElement && element.parentElement.innerText || '',
        element.parentElement && element.parentElement.parentElement &&
          element.parentElement.parentElement.innerText || ''
      ].join(' ').replace(/[_-]/g, ' ');
    };
    const hasAccessibleControl = (element, pattern) => {
      if (!pattern.test(nearbyText(element))) return false;
      const labels = element.labels ? [...element.labels] : [];
      const visibleLabel = labels.some(isVisible);
      const visibleElement = isVisible(element);
      const visibleContainer = [
        element.parentElement,
        element.parentElement && element.parentElement.parentElement
      ].some(parent => isVisible(parent) && pattern.test(String(parent.innerText || parent.textContent || '')));
      return visibleElement || visibleLabel || visibleContainer;
    };
    const kidsPattern = /(?:کودک|کودکان|اطفال|طفل|بچه(?:‌ها|ها)?|kids?|children?)/iu;
    const agePattern = /(?:زیر|بالای|محدودیت|رده.?سنی).{0,24}(?:۱۸|18)|(?:under.?18|over.?18)|(?:۱۸|18).{0,24}(?:سال|سن|بزرگسال|years?)/iu;
    return {
      madeForKids: controls.some(element => hasAccessibleControl(element, kidsPattern)),
      over18: controls.some(element => hasAccessibleControl(element, agePattern))
    };
  }).catch(() => ({ madeForKids: null, over18: null }));
}

function candidateRetryGateForPublishError(reason) {
  const text = String(reason || '');
  if (text.startsWith('filo_audience_flags_unverified_before_submission:')) {
    return 'audience_flags_unverified_before_submission';
  }
  if (text.startsWith('filo_permission_gate_changed_before_submission:') ||
      text === 'source_metadata_changed_before_submission') {
    return 'permission_or_source_metadata_changed_before_submission';
  }
  return null;
}

function buildNativePublishGuardFailures({
 sourceCode,republishFrom,videoCode,isMadeByMe,canRepublish,hasComment,over18,madeForKids,canMakeMoney,dontPublish,metadataOk
}) {
 const failures=[];
 if(String(hasComment)!=='true')failures.push('comments_permission_not_enabled');
 const flagValidation = validateFiloPublishFlags({
  republishFrom,isMadeByMe,canRepublish,over18,madeForKids
 }, { sourceCode });
 failures.push(...flagValidation.failures);
 if(!/^[A-Za-z0-9_-]{5,40}$/.test(String(videoCode||'')))failures.push('new_video_code_invalid');
 if(canMakeMoney!=='true')failures.push('monetization_permission_missing');
 if(dontPublish!=='0')failures.push('source_marked_do_not_publish');
 if(!metadataOk)failures.push('metadata_policy_guard_failed');
 return failures;
}

function safeApiDiagnosticValue(value,depth=0) {
 if(value===null||value===undefined)return value;
 if(typeof value==='string')return value.replace(/[\r\n]+/g,' ').slice(0,260);
 if(typeof value==='number'||typeof value==='boolean')return value;
 if(Array.isArray(value))return value.slice(0,5).map(item=>safeApiDiagnosticValue(item,depth+1));
 if(typeof value==='object'&&depth<2){
  const output={};
  for(const key of Object.keys(value).slice(0,12))output[key]=safeApiDiagnosticValue(value[key],depth+1);
  return output;
 }
 return String(value).slice(0,120);
}

function buildUnconfirmedSubmissionResult({
 sourceCode,newVideoCode,publishPayload,repostTitle,repostDescription,reason,httpStatus,responseDiagnostics
}) {
 return {
  status:'submitted_unconfirmed',
  reason:String(reason||'publish_response_not_observed').slice(0,240),
  sourceCode:String(sourceCode||publishPayload&&publishPayload.sourceCode||''),
  newVideoCode:String(newVideoCode||publishPayload&&publishPayload.newVideoCode||'')||null,
  httpStatus:httpStatus||null,
  responseDiagnostics:responseDiagnostics||null,
  publishPayload,
  repostMetadata:repostTitle?{
   title:String(repostTitle).slice(0,180),
   description:String(repostDescription||''),
   descriptionLength:String(repostDescription||'').length
  }:null
 };
}



function thumbnailFrameQualityIsAcceptable(metrics) {
 const sampleCount=Number(metrics&&metrics.sampleCount)||0;
 const mean=Number(metrics&&metrics.meanLuminance);
 const darkRatio=Number(metrics&&metrics.darkPixelRatio);
 const deviation=Number(metrics&&metrics.luminanceStdDev);
 if(sampleCount<36||!Number.isFinite(mean)||!Number.isFinite(darkRatio)||!Number.isFinite(deviation))return false;
 // Reject genuinely near-black frames even when a few bright UI/control pixels
 // inflate variance. Mean luminance and dark-pixel coverage are independent hard guards.
 if(mean<=6&&darkRatio>=0.95)return false;
 // Also reject nearly uniform black images at slightly higher average brightness.
 if(mean<=8&&darkRatio>=0.90&&deviation<=12)return false;
 if(mean<=14&&darkRatio>=0.98&&deviation<=16)return false;
 return true;
}

function thumbnailFrameQualityScore(metrics) {
 if(!thumbnailFrameQualityIsAcceptable(metrics))return Number.NEGATIVE_INFINITY;
 const mean=Number(metrics.meanLuminance)||0;
 const darkRatio=Number(metrics.darkPixelRatio)||0;
 const deviation=Number(metrics.luminanceStdDev)||0;
 const brightnessScore=100-Math.min(100,Math.abs(mean-96)*0.55);
 const detailScore=Math.min(48,deviation*0.72);
 const darkPenalty=Math.max(0,darkRatio-0.72)*65;
 return Math.round((brightnessScore+detailScore-darkPenalty)*100)/100;
}

function thumbnailFrameTargetTimes(durationSeconds) {
 const duration=Number(durationSeconds);
 if(!Number.isFinite(duration)||duration<=0)return [];
 const upper=Math.max(0.15,duration-0.15);
 const targets=[0.08,0.18,0.32].map(fraction=>
  Math.max(0.15,Math.min(upper,duration*fraction))
 );
 return [...new Set(targets.map(value=>Math.round(value*100)/100))];
}

async function inspectThumbnailFrameDataUrl(page,dataUrl) {
 if(!/^data:image\/(?:png|jpe?g);base64,/i.test(String(dataUrl||'')))return null;
 return page.evaluate(async source=>{
  const image=new Image();
  image.src=source;
  try{await image.decode();}catch{return null;}
  if(!image.naturalWidth||!image.naturalHeight)return null;
  const canvas=document.createElement('canvas');
  canvas.width=image.naturalWidth;
  canvas.height=image.naturalHeight;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)return null;
  try{context.drawImage(image,0,0);}
  catch{return null;}
  let pixels;
  try{pixels=context.getImageData(0,0,canvas.width,canvas.height).data;}
  catch{return null;}
  const columns=16,rows=9,luminance=[];
  for(let row=0;row<rows;row++){
   for(let column=0;column<columns;column++){
    const x=Math.min(canvas.width-1,Math.floor((column+0.5)*canvas.width/columns));
    const y=Math.min(canvas.height-1,Math.floor((row+0.5)*canvas.height/rows));
    const offset=(y*canvas.width+x)*4;
    const value=0.2126*pixels[offset]+0.7152*pixels[offset+1]+0.0722*pixels[offset+2];
    luminance.push(value);
   }
  }
  const mean=luminance.reduce((sum,value)=>sum+value,0)/luminance.length;
  const variance=luminance.reduce((sum,value)=>sum+(value-mean)**2,0)/luminance.length;
  const darkCount=luminance.filter(value=>value<16).length;
  return {
   sampleCount:luminance.length,
   meanLuminance:Math.round(mean*100)/100,
   darkPixelRatio:Math.round(darkCount/luminance.length*1000)/1000,
   luminanceStdDev:Math.round(Math.sqrt(variance)*100)/100,
   width:canvas.width,
   height:canvas.height
  };
 },dataUrl);
}

function collectThumbnailImageUrls(...sources) {
 const output=[];
 const seen=new Set();
 const includeKey=/(?:poster|thumb(?:nail)?|cover|image|preview|picture|snapshot|still|photo)/i;
 const excludeKey=/(?:avatar|profile|logo|icon|emoji|sprite|favicon|author|user|channel)/i;
 const normalize=value=>{
  const raw=String(value||'').trim().replace(/&amp;/g,'&');
  if(/^data:image\/(?:png|jpe?g);base64,/i.test(raw))return raw;
  if(raw.startsWith('//'))return 'https:'+raw;
  if(raw.startsWith('/')&&!raw.startsWith('//'))return 'https://ifilo.net'+raw;
  if(/^https:\/\//i.test(raw))return raw;
  return null;
 };
 let visitedNodes=0;
 const visit=(value,path,depth)=>{
  if(output.length>=20||depth>6||visitedNodes>500)return;
  if(typeof value==='string'){
   const pathText=path.join('.');
   if(!includeKey.test(pathText)||excludeKey.test(pathText))return;
   const url=normalize(value);
   if(url&&!seen.has(url)){
    seen.add(url);
    output.push(url);
   }
   return;
  }
  if(!value||typeof value!=='object')return;
  visitedNodes++;
  if(Array.isArray(value)){
   for(const item of value)visit(item,path,depth+1);
   return;
  }
  for(const [key,item] of Object.entries(value)){
   visit(item,[...path,String(key)],depth+1);
   if(output.length>=20||visitedNodes>500)break;
  }
 };
 for(const value of sources)visit(value,[],0);
 return output.slice(0,12);
}

async function capturePlayerPosterDataUrl(page,...metadataSources) {
 const domCandidates=await page.evaluate(()=>{
  const found=[];
  const seen=new Set();
  const blocked=/avatar|profile|logo|icon|emoji|sprite|favicon|author|user|channel/i;
  const normalize=value=>{
   const raw=String(value||'').trim();
   if(!raw)return null;
   try{
    if(/^data:image\/(?:png|jpe?g);base64,/i.test(raw))return raw;
    const url=new URL(raw,location.href);
    if(url.protocol!=='https:')return null;
    return url.href;
   }catch{return null;}
  };
  const add=(raw,kind,score=0)=>{
   const url=normalize(raw);
   if(!url||seen.has(url))return;
   seen.add(url);
   found.push({url,kind,score:Number(score)||0});
  };
  const player=document.querySelector('#plr');
  if(player){
   for(const video of player.querySelectorAll('video')){
    add(video.poster||video.getAttribute('poster'),'video_poster',100000000);
    for(const attr of ['data-poster','data-thumbnail','data-thumb','data-cover','data-preview']){
     add(video.getAttribute(attr),'video_'+attr,90000000);
    }
   }
   const collectImages=(root,sourcePrefix,minimumWidth,minimumHeight)=>{
    for(const image of root.querySelectorAll('img')){
     const rect=image.getBoundingClientRect();
     const style=getComputedStyle(image);
     const identity=[
      image.alt||'',image.id||'',String(image.className||''),image.currentSrc||image.src||''
     ].join(' ');
     if(blocked.test(identity)||style.display==='none'||style.visibility==='hidden'||
        Number(style.opacity||1)<=0||rect.width<minimumWidth||rect.height<minimumHeight)continue;
     const width=Math.max(Number(image.naturalWidth)||0,rect.width);
     const height=Math.max(Number(image.naturalHeight)||0,rect.height);
     const aspect=width/Math.max(1,height);
     if(aspect<1.2||aspect>2.5)continue;
     add(image.currentSrc||image.src,sourcePrefix+'_image',width*height);
    }
   };
   collectImages(player,'player',160,90);
   let ancestor=player.parentElement;
   for(let depth=0;ancestor&&depth<2;depth++,ancestor=ancestor.parentElement){
    const identity=String(ancestor.id||'')+' '+String(ancestor.className||'');
    if(!/(?:video|player|preview|poster|thumb|cover|republish)/i.test(identity))continue;
    collectImages(ancestor,'player_wrapper',240,135);
   }
   for(const element of [player,...player.querySelectorAll('*')]){
    const identity=String(element.id||'')+' '+String(element.className||'');
    const rect=element.getBoundingClientRect();
    if(blocked.test(identity)||rect.width<160||rect.height<90)continue;
    for(const attr of ['data-poster','data-thumbnail','data-thumb','data-cover','data-preview','data-image']){
     add(element.getAttribute(attr),'player_attribute',rect.width*rect.height);
    }
    if(/(?:poster|thumb|cover|preview|video)/i.test(identity)){
     const background=getComputedStyle(element).backgroundImage||'';
     for(const match of background.matchAll(/url\((['"]?)(.*?)\1\)/g)){
      add(match[2],'player_background',rect.width*rect.height);
     }
    }
   }
  }
  for(const meta of document.querySelectorAll(
   'meta[property="og:image"],meta[name="twitter:image"],meta[name="twitter:image:src"],link[rel="image_src"]'
  )){
   add(meta.content||meta.href,'page_meta_image',1000);
  }
  return found.sort((a,b)=>b.score-a.score).slice(0,12);
 });
 const metadataCandidates=collectThumbnailImageUrls(...metadataSources)
  .map(url=>({url,kind:'candidate_metadata',score:0}));
 const candidates=[];
 const seen=new Set();
 for(const item of [...domCandidates,...metadataCandidates]){
  if(!item||!item.url||seen.has(item.url))continue;
  seen.add(item.url);
  candidates.push(item);
 }
 const isUsable=async dataUrl=>{
  if(!/^data:image\/(?:png|jpe?g);base64,/i.test(String(dataUrl||'')))return false;
  const metrics=await inspectThumbnailFrameDataUrl(page,dataUrl).catch(()=>null);
  return thumbnailFrameQualityIsAcceptable(metrics);
 };
 const fetchAsDataUrl=async source=>page.evaluate(async url=>{
  if(/^data:image\/(?:png|jpe?g);base64,/i.test(String(url||'')))return url;
  let parsed;
  try{parsed=new URL(url,location.href);}catch{return null;}
  if(parsed.protocol!=='https:')return null;
  try{
   const sameOrigin=parsed.origin===location.origin;
   const response=await fetch(parsed.href,{
    credentials:sameOrigin?'include':'omit',
    mode:'cors',
    cache:'no-store',
    signal:AbortSignal.timeout(4500)
   });
   if(!response.ok)return null;
   const blob=await response.blob();
   if(!/^image\//i.test(String(blob.type||''))||blob.size<1000||blob.size>10000000)return null;
   const dataUrl=await new Promise(resolve=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(typeof reader.result==='string'?reader.result:null);
    reader.onerror=()=>resolve(null);
    reader.readAsDataURL(blob);
   });
   if(/^data:image\/(?:png|jpe?g);base64,/i.test(String(dataUrl||'')))return dataUrl;
   if(!/^data:image\//i.test(String(dataUrl||'')))return null;
   const image=new Image();
   image.src=dataUrl;
   try{await image.decode();}catch{return null;}
   if(!image.naturalWidth||!image.naturalHeight)return null;
   const canvas=document.createElement('canvas');
   canvas.width=image.naturalWidth;
   canvas.height=image.naturalHeight;
   const context=canvas.getContext('2d');
   if(!context)return null;
   context.drawImage(image,0,0);
   return canvas.toDataURL('image/jpeg',0.92);
  }catch{return null;}
 },source).catch(()=>null);
 const screenshotAsDataUrl=async(source,index)=>{
  if(!/^https:\/\//i.test(String(source||'')))return null;
  const marker='filo-thumbnail-probe-'+index;
  const probe=await page.evaluate(async({url,marker})=>{
   const image=document.createElement('img');
   image.setAttribute('data-filo-thumbnail-probe',marker);
   image.alt='';
   image.decoding='async';
   image.style.cssText=[
    'position:fixed','left:8px','top:8px','z-index:2147483647',
    'display:block','max-width:1280px','max-height:720px',
    'width:auto','height:auto','object-fit:contain',
    'background:#fff','pointer-events:none'
   ].join(';');
   document.body.appendChild(image);
   image.src=url;
   const loaded=await Promise.race([
    image.decode().then(()=>true).catch(()=>false),
    new Promise(resolve=>setTimeout(()=>resolve(false),3500))
   ]);
   return {
    loaded:Boolean(loaded&&image.naturalWidth>=240&&image.naturalHeight>=135),
    width:image.naturalWidth||0,
    height:image.naturalHeight||0
   };
  },{url:source,marker}).catch(()=>({loaded:false}));
  if(!probe.loaded){
   await page.locator('[data-filo-thumbnail-probe="'+marker+'"]').evaluate(node=>node.remove()).catch(()=>{});
   return null;
  }
  try{
   const bytes=await page.locator('[data-filo-thumbnail-probe="'+marker+'"]').screenshot({
    type:'png',timeout:5000
   });
   return bytes&&bytes.length>1000?'data:image/png;base64,'+bytes.toString('base64'):null;
  }catch{return null;}
  finally{
   await page.locator('[data-filo-thumbnail-probe="'+marker+'"]').evaluate(node=>node.remove()).catch(()=>{});
  }
 };
 for(let index=0;index<Math.min(candidates.length,12);index++){
  const candidate=candidates[index];
  const direct=await fetchAsDataUrl(candidate.url);
  if(direct&&await isUsable(direct))return direct;
  if(index<4){
   const screenshot=await screenshotAsDataUrl(candidate.url,index);
   if(screenshot&&await isUsable(screenshot))return screenshot;
  }
 }
 return null;
}

async function inspectPlayerThumbnailDiagnostics(page) {
 return page.evaluate(()=>{
  const sanitize=value=>{
   try{
    const url=new URL(value,location.href);
    return {host:url.hostname,path:url.pathname};
   }catch{return null;}
  };
  const player=document.querySelector('#plr');
  const videos=player?[...player.querySelectorAll('video')]:[];
  const images=player?[...player.querySelectorAll('img')]:[];
  return {
   playerPresent:Boolean(player),
   videoCount:videos.length,
   videos:videos.slice(0,4).map(video=>({
    readyState:Number(video.readyState)||0,
    networkState:Number(video.networkState)||0,
    width:Number(video.videoWidth)||0,
    height:Number(video.videoHeight)||0,
    duration:Number.isFinite(video.duration)?Number(video.duration):null,
    currentSrc:sanitize(video.currentSrc||video.src),
    poster:sanitize(video.poster),
    errorCode:video.error&&Number(video.error.code)||null
   })),
   playerImageCount:images.length,
   images:images.slice(0,8).map(image=>({
    width:Number(image.naturalWidth)||0,
    height:Number(image.naturalHeight)||0,
    src:sanitize(image.currentSrc||image.src),
    alt:String(image.alt||'').slice(0,80),
    className:String(image.className||'').slice(0,100)
   })),
   metaImageCount:document.querySelectorAll(
    'meta[property="og:image"],meta[name="twitter:image"],meta[name="twitter:image:src"]'
   ).length
  };
 }).catch(error=>({diagnosticError:String(error&&error.message||error).slice(0,160)}));
}
async function captureVideoFrameDataUrl(page) {
 const canvasFrame=await page.locator('#plr video').first().evaluate(video=>{
  if(!video||video.readyState<2||!video.videoWidth||!video.videoHeight)return null;
  try{
   const canvas=document.createElement('canvas');
   canvas.width=video.videoWidth;
   canvas.height=video.videoHeight;
   const context=canvas.getContext('2d');
   if(!context)return null;
   context.drawImage(video,0,0,canvas.width,canvas.height);
   const dataUrl=canvas.toDataURL('image/jpeg',0.92);
   return dataUrl&&dataUrl.startsWith('data:image/')?dataUrl:null;
  }catch{return null;}
 }).catch(()=>null);
 let lastQuality=null;
 if(canvasFrame){
  const quality=await inspectThumbnailFrameDataUrl(page,canvasFrame).catch(()=>null);
  lastQuality=quality;
  if(thumbnailFrameQualityIsAcceptable(quality)){
   return {
    dataUrl:canvasFrame,
    source:'video_canvas',
    quality,
    score:thumbnailFrameQualityScore(quality)
   };
  }
 }else{
  // Screenshot is a last-resort capture path only when the decoded video canvas is unavailable.
  const screenshot=await page.locator('#plr video').first()
   .screenshot({type:'jpeg',quality:90,timeout:7000}).catch(()=>null);
  if(screenshot&&screenshot.length>1200){
   const screenshotDataUrl='data:image/jpeg;base64,'+screenshot.toString('base64');
   const quality=await inspectThumbnailFrameDataUrl(page,screenshotDataUrl).catch(()=>null);
   lastQuality=quality;
   if(thumbnailFrameQualityIsAcceptable(quality)){
    return {
     dataUrl:screenshotDataUrl,
     source:'video_element_screenshot',
     quality,
     score:thumbnailFrameQualityScore(quality)
    };
   }
  }
 }
 const poster=await capturePlayerPosterDataUrl(page);
 if(poster){
  const quality=await inspectThumbnailFrameDataUrl(page,poster).catch(()=>null);
  lastQuality=quality;
  if(thumbnailFrameQualityIsAcceptable(quality)){
   return {
    dataUrl:poster,
    source:'player_poster',
    quality,
    score:thumbnailFrameQualityScore(quality)
   };
  }
 }
 return {
  dataUrl:null,
  source:null,
  quality:lastQuality,
  score:null,
  reason:lastQuality?'thumbnail_frame_near_black_or_unreadable':'player_frame_and_poster_unavailable'
 };
}

async function composeFiloCoverDataUrl(page,sourceDataUrl,headline='') {
 const sourceDimensions=imageDimensionsFromDataUrl(sourceDataUrl);
 if(!sourceDimensions)return {ok:false,reason:'cover_source_image_invalid',sourceDimensions:null};
 try {
  const composed=await page.evaluate(async source=>{
   const image=new Image();
   image.src=source;
   try{await image.decode();}catch{return null;}
   if(!image.naturalWidth||!image.naturalHeight)return null;
   // Keep encoded form data comfortably below Filo's 1 MiB request-field limit.
   // URLSearchParams measures the actual x-www-form-urlencoded expansion.
   const maxEncodedLength=800000;
   const sizes=[[640,360],[480,270],[320,180]];
   for(const [width,height] of sizes){
    const canvas=document.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    const context=canvas.getContext('2d');
    if(!context)continue;
    context.fillStyle='#10141b';
    context.fillRect(0,0,width,height);
    const backgroundScale=Math.max(width/image.naturalWidth,height/image.naturalHeight)*1.12;
    const backgroundWidth=image.naturalWidth*backgroundScale;
    const backgroundHeight=image.naturalHeight*backgroundScale;
    context.save();
    context.filter='blur('+Math.max(12,Math.round(width*0.023))+'px) brightness(0.58) saturate(0.82)';
    context.drawImage(image,(width-backgroundWidth)/2,(height-backgroundHeight)/2,backgroundWidth,backgroundHeight);
    context.restore();
    context.fillStyle='rgba(5,8,13,0.12)';
    context.fillRect(0,0,width,height);
    const foregroundScale=Math.min(width/image.naturalWidth,height/image.naturalHeight);
    const foregroundWidth=image.naturalWidth*foregroundScale;
    const foregroundHeight=image.naturalHeight*foregroundScale;
    const x=(width-foregroundWidth)/2;
    const y=(height-foregroundHeight)/2;
    context.save();
    context.shadowColor='rgba(0,0,0,0.42)';
    context.shadowBlur=Math.max(8,Math.round(width*0.018));
    context.shadowOffsetY=Math.max(2,Math.round(height*0.007));
    context.drawImage(image,x,y,foregroundWidth,foregroundHeight);
    context.restore();
    const dataUrl=canvas.toDataURL('image/png');
    const encodedLength=new URLSearchParams({selectedFrame:dataUrl}).toString().length;
    if(encodedLength<=maxEncodedLength){
     return {dataUrl,encodedLength,width,height};
    }
   }
   return null;
  },sourceDataUrl);
  if(!composed||!composed.dataUrl)return {
   ok:false,reason:'cover_exceeds_filo_encoded_field_limit',sourceDimensions,
   encodedLength:null,dimensions:null,aspectRatio:null
  };
  let finalDataUrl=composed.dataUrl;
  let thumbnailTextOverlay=false;
  if(String(headline||'').trim()){
   const overlay=await applyFiloEditorialThumbnailOverlay(page,composed.dataUrl,headline,{outputMimeType:'image/png'});
   if(overlay.ok&&overlay.dataUrl){
    const overlayEncodedLength=new URLSearchParams({selectedFrame:overlay.dataUrl}).toString().length;
    if(overlayEncodedLength<=800000){
     finalDataUrl=overlay.dataUrl;
     thumbnailTextOverlay=true;
    }
   }
  }
  const dimensions=imageDimensionsFromDataUrl(finalDataUrl);
  const aspectRatio=dimensions?dimensions.width/dimensions.height:0;
  const encodedLength=new URLSearchParams({selectedFrame:finalDataUrl}).toString().length;
  const ok=Boolean(dimensions&&Math.abs(aspectRatio-(16/9))<=0.02&&encodedLength<=800000);
  return {
   ok,dataUrl:ok?finalDataUrl:null,
   strategy:ok?(thumbnailTextOverlay?'blurred_background_full_frame_contain_editorial_title_overlay_v2':'blurred_background_full_frame_contain_compact_png_v1'):null,
   thumbnailTextOverlay,
   reason:ok?null:'cover_composition_output_invalid',
   sourceDimensions,dimensions,aspectRatio:aspectRatio||null,
   encodedLength
  };
 }catch(error){
  return {ok:false,reason:'cover_composition_failed:'+String(error&&error.message||error).slice(0,140),
   sourceDimensions,dimensions:null,aspectRatio:null,encodedLength:null};
 }
}

function recordThumbnailSelection(report,selection) {
 const {coverFrameDataUrl,...summary}=selection||{};
 report.thumbnailSelection={...summary,coverFrameCaptureAvailable:Boolean(coverFrameDataUrl)};
 return selection;
}

function loadState() {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (data && Array.isArray(data.posts)) return data;
  } catch {}
  return { schemaVersion: 1, posts: [] };
}

function loadExternalPublicationPosts() {
  try {
    const external = JSON.parse(fs.readFileSync(path.join('state', 'filo-published.json'), 'utf8'));
    return Array.isArray(external.posts) ? external.posts : [];
  } catch {
    return [];
  }
}

// Read-only discovery workflows may update these files while the publisher job is
// waiting for the next eligible slot. Fetch only monitoring snapshots and the
// external publication ledger; never overwrite this run's native idempotency ledger.
const SHARED_MONITOR_SNAPSHOT_PATHS = Object.freeze([
  'state/filo-global-search-candidates.json',
  'state/platform-trends.json',
  'state/trend-intelligence.json',
  'state/filo-account-performance-profile.json',
  'state/shorts-priority.json',
  'state/filo-candidate-reserve.json',
  'state/filo-published.json'
]);

function refreshSharedMonitorSnapshotsFromMain(paths = SHARED_MONITOR_SNAPSHOT_PATHS) {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    return { attempted: false, refreshed: [], errors: [], reason: 'not_running_in_github_actions' };
  }

  try {
    execFileSync('git', ['fetch', 'origin', 'main', '--quiet'], {
      stdio: 'ignore',
      timeout: 30000
    });
  } catch (error) {
    return {
      attempted: true,
      refreshed: [],
      errors: ['git_fetch_failed:' + String(error && error.message || error).slice(0, 180)]
    };
  }

  const refreshed = [];
  const errors = [];
  for (const relativePath of paths) {
    try {
      const content = execFileSync('git', ['show', 'origin/main:' + relativePath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 10000
      });
      const parsed = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('snapshot_root_not_object');
      }
      fs.mkdirSync(path.dirname(relativePath), { recursive: true });
      fs.writeFileSync(relativePath, content.endsWith('\n') ? content : content + '\n', 'utf8');
      refreshed.push(relativePath);
    } catch (error) {
      // A file that has not been generated yet is not a failure; retain the local
      // cached copy so a missing optional source never blocks the publisher.
      const message = String(error && error.message || error);
      if (!/does not exist in|path .* does not exist|not a valid object/i.test(message)) {
        errors.push(relativePath + ':' + message.replace(/[\r\n]+/g, ' ').slice(0, 160));
      }
    }
  }

  return {
    attempted: true,
    refreshed,
    errors: errors.slice(0, 12),
    refreshedAt: new Date().toISOString()
  };
}

function publicationOperationTimestamp(post) {
  return sharedPublicationTimestamp(post);
}

function isPublicationOperation(post) {
  return isSharedPublicationOperation(post);
}

function getPublicationOperationTimes(state, now = Date.now(), externalPosts = []) {
  // Native reposts and licensed uploads target the same Filo account and share
  // one rolling 24-hour operation allowance and minimum publication gap.
  return getCombinedPublicationOperationTimes({
    nativePosts: state && Array.isArray(state.posts) ? state.posts : [],
    externalPosts: Array.isArray(externalPosts) ? externalPosts : [],
    now
  });
}

function dailyCount(state, now = Date.now(), externalPosts = []) {
  const windowStart = now - 24 * 60 * 60 * 1000;
  return getPublicationOperationTimes(state, now, externalPosts)
    .filter(at => at > windowStart).length;
}

function getPublicationPacingGate(state, now = Date.now(), externalPosts = []) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  // All actual operations count toward the 36/24h cap; only confirmed-public posts
  // start/reset the independent 40-minute interval.
  const operationTimes = getPublicationOperationTimes(state, nowMs, externalPosts);
  const successfulPublicationTimes = getCombinedSuccessfulPublicationTimes({
    nativePosts: state && Array.isArray(state.posts) ? state.posts : [],
    externalPosts: Array.isArray(externalPosts) ? externalPosts : [],
    now: nowMs
  });
  const hourStart = nowMs - 60 * 60 * 1000;
  const dayStart = nowMs - 24 * 60 * 60 * 1000;
  const rollingHour = operationTimes.filter(at => at > hourStart);
  const rolling24h = operationTimes.filter(at => at > dayStart);
  const latestOperationAt = operationTimes.at(-1) ?? null;
  const latestSuccessfulPublicationAt = successfulPublicationTimes.at(-1) ?? null;
  const gapNextEligibleAt = latestSuccessfulPublicationAt === null
    ? null
    : latestSuccessfulPublicationAt + MIN_PUBLISH_GAP_MS;
  const gapBlocked = gapNextEligibleAt !== null && gapNextEligibleAt > nowMs;
  const dailyLimitReached = rolling24h.length >= DEFAULT_MAX_DAILY_PUBLICATIONS;
  const dailyReleaseIndex = dailyLimitReached
    ? rolling24h.length - DEFAULT_MAX_DAILY_PUBLICATIONS
    : -1;
  const dailyNextEligibleAt = dailyLimitReached
    ? rolling24h[dailyReleaseIndex] + 24 * 60 * 60 * 1000
    : null;
  const blocked = gapBlocked || dailyLimitReached;
  const reasons = [];
  if (gapBlocked) reasons.push('minimum_gap_since_last_successful_publication');
  if (dailyLimitReached) reasons.push('rolling_24h_publication_cap_reached');
  const nextEligibleAt = blocked
    ? Math.max(
      gapBlocked ? gapNextEligibleAt : nowMs,
      dailyLimitReached ? dailyNextEligibleAt : nowMs
    )
    : null;

  return {
    blocked,
    reasons,
    nextEligibleAt: nextEligibleAt === null ? null : new Date(nextEligibleAt).toISOString(),
    minimumGapMs: MIN_PUBLISH_GAP_MS,
    lastOperationAt: latestOperationAt === null ? null : new Date(latestOperationAt).toISOString(),
    lastSuccessfulPublicationAt: latestSuccessfulPublicationAt === null
      ? null : new Date(latestSuccessfulPublicationAt).toISOString(),
    rollingHourOperations: rollingHour.length,
    rolling24hOperations: rolling24h.length,
    internalHourlyCap: null,
    internalDailyCap: DEFAULT_MAX_DAILY_PUBLICATIONS,
    dailyLimitReached
  };
}

async function waitForPublicationWindow(state, {
  nowFn = Date.now,
  sleepFn = sleep,
  maxWaitMs = MAX_PACING_WAIT_MS,
  externalPosts = []
} = {}) {
  const checkedAtMs = nowFn();
  let gate = getPublicationPacingGate(state, checkedAtMs, externalPosts);
  if (!gate.blocked) {
    return {
      gate,
      checkedAt: new Date(checkedAtMs).toISOString(),
      waitedMs: 0,
      requiredWaitMs: 0,
      waitSkipped: false
    };
  }

  const requiredWaitMs = Math.max(0, Date.parse(gate.nextEligibleAt) - checkedAtMs);
  if (requiredWaitMs > maxWaitMs) {
    return {
      gate,
      checkedAt: new Date(checkedAtMs).toISOString(),
      waitedMs: 0,
      requiredWaitMs,
      waitSkipped: true
    };
  }

  if (requiredWaitMs > 0) await sleepFn(requiredWaitMs);
  const resumedAtMs = nowFn();
  gate = getPublicationPacingGate(state, resumedAtMs, externalPosts);
  return {
    gate,
    checkedAt: new Date(resumedAtMs).toISOString(),
    waitedMs: Math.max(0, resumedAtMs - checkedAtMs),
    requiredWaitMs,
    waitSkipped: false
  };
}

function parseApiBody(raw) {
  const outer = parseJson(raw);
  if (!outer) return null;
  if (outer.data && typeof outer.data === 'object') return outer.data;
  if (outer.r && typeof outer.r === 'object') return outer.r;
  return outer;
}

async function visibleFirst(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  return null;
}

async function login(page) {
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_credentials_missing');

  const loginPageResponse = await page.goto(BASE + '/login?m=3&r=%2Fupload', {
    waitUntil: 'domcontentloaded',
    timeout: 30000
  });
  const loginPageHttpStatus = loginPageResponse ? loginPageResponse.status() : null;
  if (loginPageHttpStatus !== null && loginPageHttpStatus >= 400) {
    throw new Error('filo_login_page_http_' + loginPageHttpStatus);
  }
  const password = page.locator('input[type="password"]').first();
  await password.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await sleep(1200);

  const passwordForm = password.locator('xpath=ancestor::form[1]');
  const usernameSelectors = [
    'input[autocomplete="username"]',
    'input[type="tel"]',
    'input[name*="phone" i]',
    'input[name*="mobile" i]',
    'input[placeholder*="شماره"]',
    'input[placeholder="شماره موبایل یا ایمیل"]',
    'input[placeholder*="موبایل"]',
    'input[placeholder*="ایمیل"]',
    'input[type="email"]',
    'input[name*="user" i]',
    'input[name*="email" i]',
    'input[type="text"]'
  ];
  let username = await visibleFirst(passwordForm, usernameSelectors);
  if (!username) username = await visibleFirst(page, usernameSelectors);
  if (!username) throw new Error('filo_username_field_not_found');

  await username.fill(process.env.FILO_USER);
  await username.dispatchEvent('input').catch(() => {});
  await username.dispatchEvent('change').catch(() => {});
  await password.fill(process.env.FILO_PASS);
  await password.dispatchEvent('input').catch(() => {});
  await password.dispatchEvent('change').catch(() => {});
  const submit = await visibleFirst(passwordForm, [
    'button[type="submit"]', 'input[type="submit"]'
  ]) || await visibleFirst(page, [
    'button[type="submit"]', 'input[type="submit"]'
  ]);
  if (!submit) throw new Error('filo_login_submit_not_found');
  await username.press('Tab').catch(() => {});
  await password.press('Tab').catch(() => {});
  let submitEnabled = false;
  for (let attempt = 0; attempt < 24; attempt++) {
    submitEnabled = await submit.isEnabled().catch(() => false);
    if (submitEnabled) break;
    await sleep(400);
  }
  if (!submitEnabled) {
    // Retry only via ordinary trusted keyboard input. Never force-click a disabled
    // submit control or bypass any verification/challenge enforced by Filo.
    await username.fill('');
    await username.type(process.env.FILO_USER, { delay: 25 });
    await password.fill('');
    await password.type(process.env.FILO_PASS, { delay: 25 });
    await password.press('Tab').catch(() => {});
    await sleep(900);
    for (let attempt = 0; attempt < 16; attempt++) {
      submitEnabled = await submit.isEnabled().catch(() => false);
      if (submitEnabled) break;
      await sleep(350);
    }
  }
  if (!submitEnabled) {
    const fieldState = await page.locator('input').evaluateAll(nodes => nodes
      .filter(el => el.offsetParent !== null && ['text','email','tel','password'].includes(el.type))
      .slice(0, 8)
      .map(el => ({
        type: el.type,
        placeholder: String(el.getAttribute('placeholder') || '').slice(0, 60),
        required: Boolean(el.required),
        disabled: Boolean(el.disabled),
        valid: el.checkValidity(),
        valueLength: String(el.value || '').length,
        validationMessage: String(el.validationMessage || '').slice(0, 120)
      }))).catch(() => []);
    throw new Error('filo_login_submit_stayed_disabled:' + JSON.stringify({
      fieldState,
      ordinaryTypingRetry: true
    }));
  }

  const loginResponsePromise = page.waitForResponse(response => {
    try {
      const url = new URL(response.url());
      return url.hostname === 'ifilo.net' &&
        url.pathname === '/api/v1/users/login' &&
        response.request().method() === 'POST';
    } catch { return false; }
  }, { timeout: 15000 }).catch(() => null);

  await submit.click();
  const loginResponse = await loginResponsePromise;
  let responsePayload = null;
  if (loginResponse) {
    const responseText = await loginResponse.text().catch(() => '');
    responsePayload = parseJson(responseText);
  }

  const responseStatus = loginResponse ? loginResponse.status() : null;
  const responseKeys = responsePayload && typeof responsePayload === 'object'
    ? Object.keys(responsePayload).slice(0, 12)
    : [];
  const explicitApiRejection = Boolean(responsePayload && typeof responsePayload === 'object' && (
    responsePayload.success === false ||
    responsePayload.status === false ||
    responsePayload.error ||
    responsePayload.errors
  ));
  if (loginResponse && (responseStatus < 200 || responseStatus >= 400 || explicitApiRejection)) {
    throw new Error('filo_login_api_rejected:' + JSON.stringify({
      httpStatus: responseStatus,
      responseKeys,
      explicitApiRejection
    }));
  }

  await sleep(1800);
  const uploadRouteResponse = await page.goto(BASE + '/upload', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const uploadRouteHttpStatus = uploadRouteResponse ? uploadRouteResponse.status() : null;
  await sleep(1200);

  const pageEvidence = await page.evaluate(() => {
    const bodyText = (document.body && document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1600);
    const path = location.pathname;
    const hasLogoutLink = Array.from(document.querySelectorAll('a')).some(a =>
      /خروج|logout|sign.?out/i.test((a.innerText || '') + ' ' + (a.getAttribute('href') || ''))
    );
    const hasPasswordField = Array.from(document.querySelectorAll('input[type="password"]'))
      .some(input => input.offsetParent !== null);
    const hasFileInput = Boolean(document.querySelector('input[type="file"]'));
    const hasUploadForm = Boolean(document.querySelector('form[action*="upload" i], [data-upload-form], .upload-form'));
    const loginPrompt = /ورود به حساب|وارد حساب شوید|لطفا وارد شوید|رمز عبور|sign in to|please log in|login required/i.test(bodyText);
    const accessDenied = /دسترسی غیرمجاز|access denied|forbidden/i.test(document.title + ' ' + bodyText);
    return {
      path,
      title: document.title || '',
      hasLogoutLink,
      hasPasswordField,
      hasFileInput,
      hasUploadForm,
      loginPrompt,
      accessDenied
    };
  }).catch(() => ({
    path: new URL(page.url()).pathname,
    title: '',
    hasLogoutLink: false,
    hasPasswordField: false,
    hasFileInput: false,
    hasUploadForm: false,
    loginPrompt: true,
    accessDenied: false
  }));

  const cookieNames = (await page.context().cookies(BASE))
    .map(cookie => cookie.name)
    .filter(name => !/(csrf|xsrf)/i.test(name));
  const hasSessionCookie = cookieNames.some(name => /(session|auth|token|user|sid|jwt)/i.test(name));
  const isUploadRoute = /^\/upload(?:\/|$)/i.test(pageEvidence.path);
  const routeHasNoLoginScreen = isUploadRoute &&
    !pageEvidence.hasPasswordField &&
    !pageEvidence.loginPrompt &&
    !/\/login(?:\/|$)/i.test(pageEvidence.path);
  if ((uploadRouteHttpStatus !== null && uploadRouteHttpStatus >= 400) || pageEvidence.accessDenied) {
    throw new Error('filo_upload_route_access_denied:' + JSON.stringify({
      loginPageHttpStatus,
      loginApiHttpStatus: responseStatus,
      uploadRouteHttpStatus,
      pageTitle: String(pageEvidence.title || '').slice(0, 120)
    }));
  }

  const verifiedBy = pageEvidence.hasLogoutLink
    ? 'logout_link'
    : routeHasNoLoginScreen && (hasSessionCookie || pageEvidence.hasFileInput || pageEvidence.hasUploadForm)
      ? 'authenticated_upload_route'
      : null;

  if (!verifiedBy) {
    throw new Error('filo_login_not_confirmed:' + JSON.stringify({
      loginPageHttpStatus,
      loginApiHttpStatus: responseStatus,
      uploadRouteHttpStatus,
      responseKeys,
      hasSessionCookie,
      cookieNames: cookieNames.slice(0, 12),
      pageEvidence
    }));
  }

  return {
    authenticated: true,
    route: pageEvidence.path,
    verifiedBy,
    loginPageHttpStatus,
    loginApiHttpStatus: responseStatus,
    uploadRouteHttpStatus,
    responseKeys,
    hasSessionCookie
  };
}

function extractCategoryIds(payload) {
  const ids=new Set();
  const categoryKeys=new Set([
    'c','cfs','categories','categoriesforside','categories_for_side',
    'category','categorylist','category_list','maincategories','main_categories',
    'sidecategories','side_categories','categorydata','category_data',
    'categoryitems','category_items'
  ]);
  const wrapperKeys=new Set([
    'data','d','r','result','payload','master','response','content',
    'bind','binding','menu','menus','site','config'
  ]);
  const validId=value=>{
    const raw=String(value==null?'':value).trim();
    if(!/^\d{1,6}$/.test(raw))return null;
    const n=Number(raw);
    return Number.isInteger(n)&&n>0?n:null;
  };
  const visitCollection=(node,depth=0)=>{
    if(!node||depth>8)return;
    if(Array.isArray(node)){
      for(const item of node)visitCollection(item,depth+1);
      return;
    }
    if(typeof node!=='object')return;
    for(const key of ['id','i','category_id','categoryId','categoryID','cid','cat_id','catId','c_id','ci']){
      const id=validId(node[key]);
      if(id!==null){ids.add(id);break;}
    }
    for(const [key,value] of Object.entries(node)){
      const mapId=validId(key);
      if(mapId!==null&&value&&typeof value==='object')ids.add(mapId);
      if(value&&typeof value==='object')visitCollection(value,depth+1);
    }
  };
  const findCollections=(node,depth=0)=>{
    if(!node||depth>6)return;
    if(Array.isArray(node)){
      if(depth===0)visitCollection(node);
      return;
    }
    if(typeof node!=='object')return;
    for(const [key,value] of Object.entries(node)){
      const normalizedKey=String(key).replace(/[-\s]/g,'').toLowerCase();
      if(categoryKeys.has(normalizedKey))visitCollection(value);
      else if(wrapperKeys.has(normalizedKey)&&value&&typeof value==='object')findCollections(value,depth+1);
      else if(value&&typeof value==='object'&&depth<2)findCollections(value,depth+1);
    }
  };
  findCollections(payload);
  return [...ids].sort((a,b)=>a-b);
}

function summarizeCategoryCatalogPayload(payload) {
  const keysOf=value=>value&&typeof value==='object'&&!Array.isArray(value)
    ?Object.keys(value).slice(0,24):[];
  const topLevelKeys=keysOf(payload);
  const nested={};
  for(const key of topLevelKeys.slice(0,16)){
    const value=payload[key];
    if(value&&typeof value==='object'){
      nested[key]=Array.isArray(value)
        ?{
          type:'array',
          length:value.length,
          itemKeys:value.filter(item=>item&&typeof item==='object'&&!Array.isArray(item))
            .slice(0,3).map(item=>Object.keys(item).slice(0,24))
        }
        :{type:'object',keys:keysOf(value).slice(0,20)};
    }
  }
  return {
    rootType:Array.isArray(payload)?'array':payload===null?'null':typeof payload,
    rootArrayLength:Array.isArray(payload)?payload.length:null,
    topLevelKeys,nested
  };
}

async function discoverCategoryCatalog(page) {
  try {
    const payload=await page.evaluate(async()=>{
      const response=await fetch('/api/v1/bind/master',{
        method:'POST',credentials:'include',
        headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded;charset=utf-8'},
        body:'',signal:AbortSignal.timeout(9000)
      });
      if(!response.ok)throw new Error('category_catalog_http_'+response.status);
      return await response.json();
    });
    const shape=summarizeCategoryCatalogPayload(payload);
    const catalogIds=extractCategoryIds(payload);
    const ids=[...new Set([...catalogIds,...FALLBACK_CATEGORY_IDS])].slice(0,MAX_DISCOVERED_CATEGORY_IDS);
    return {
      ids,catalogIds,shape,
      source:catalogIds.length?'filo_bind_master_plus_legacy_fallback':'legacy_fallback',
      error:null
    };
  } catch(error) {
    return {
      ids:[...FALLBACK_CATEGORY_IDS],catalogIds:[],shape:null,source:'legacy_fallback',
      error:String(error&&error.message||error).slice(0,220)
    };
  }
}

function normalizeVideoFeedItem(item) {
  if (!item || typeof item !== 'object') return item;
  const normalized = { ...item };
  const alias = (target, keys) => {
    if (normalized[target] !== undefined && normalized[target] !== null) return;
    for (const key of keys) {
      if (item[key] !== undefined && item[key] !== null) {
        normalized[target] = item[key];
        return;
      }
    }
  };
  alias('video_code', ['videoCode', 'code', 'v']);
  alias('title', ['t']);
  alias('description', ['desc', 'description_text', 'de']);
  alias('category_id', ['categoryId', 'c']);
  alias('duration', ['du']);
  alias('visit_count', ['view_count', 'views', 'vc']);
  alias('play_count', ['plays', 'playCount', 'pd']);
  alias('share_count', ['shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards']);
  alias('favorite_count', ['favoriteCount', 'favorites_count', 'favoritesCount', 'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes']);
  alias('comment_count', ['commentCount', 'comments_count', 'commentsCount', 'total_comments', 'totalComments', 'comments']);
  const dateSource = FEED_DATE_FIELDS.find(key =>
    item[key] !== undefined && item[key] !== null && item[key] !== ''
  );
  alias('create_date', FEED_DATE_FIELDS.filter(key => key !== 'create_date'));
  if (dateSource && !normalized.create_date_source) normalized.create_date_source = dateSource;
  alias('has_audio', ['hst']);
  alias('can_republish', ['co']);
  alias('can_make_money', ['cr']);
  alias('active', ['ac']);
  return normalized;
}

function extractVideoTagFeeds(payload) {
  const root = parseApiBody(payload) || payload;
  const tags = root && Array.isArray(root.tags) ? root.tags
    : root && root.data && Array.isArray(root.data.tags) ? root.data.tags
    : root && root.d && Array.isArray(root.d.tags) ? root.d.tags
    : root && root.result && Array.isArray(root.result.tags) ? root.result.tags : [];
  const feeds = [];
  const seen = new Set();
  for (const item of tags) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = Object.entries(item).find(([key, label]) =>
      typeof key === 'string' && typeof label === 'string' && label.trim()
    );
    if (!entry) continue;
    const [key, label] = entry;
    const cleanKey = key.trim();
    if (!/^(?:all|\d{1,10}|q-[^/?#]{1,100})$/u.test(cleanKey) || seen.has(cleanKey)) continue;
    seen.add(cleanKey);
    feeds.push({ key: cleanKey, label: label.trim() });
  }
  return feeds;
}

function mergeVideoTagFeeds(primaryFeeds, supplementalFeeds = FALLBACK_VIDEO_TAG_FEEDS, maxCount = MAX_DISCOVERED_CATEGORY_IDS) {
  const limit = Math.max(1, Math.min(256, Math.trunc(num(maxCount, MAX_DISCOVERED_CATEGORY_IDS))));
  const normalize = feeds => {
    const seen = new Set();
    return (Array.isArray(feeds) ? feeds : []).filter(feed => {
      const key = String(feed && feed.key || '').trim();
      const label = String(feed && feed.label || '').trim();
      if (!/^(?:all|\d{1,10}|q-[^/?#]{1,100})$/u.test(key) || !label || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(feed => ({ key: String(feed.key).trim(), label: String(feed.label).trim() }));
  };
  const primary = normalize(primaryFeeds);
  const supplemental = normalize(supplementalFeeds);
  const primaryByKey = new Map(primary.map(feed => [feed.key, feed]));
  // Start with the public front-page taxonomy so the first rotating depth
  // batch covers broad, high-interest categories rather than only account
  // personalization. Live account labels still win for duplicate keys.
  const merged = supplemental.map(feed => primaryByKey.get(feed.key) || feed).slice(0, limit);
  const seen = new Set(merged.map(feed => feed.key));
  for (const feed of primary) {
    if (merged.length >= limit) break;
    if (seen.has(feed.key)) continue;
    merged.push(feed);
    seen.add(feed.key);
  }
  return merged;
}

function summarizeVideoTagPayload(payload) {
  const root = parseApiBody(payload) || payload;
  const tags = root && Array.isArray(root.tags) ? root.tags
    : root && root.data && Array.isArray(root.data.tags) ? root.data.tags
    : root && root.d && Array.isArray(root.d.tags) ? root.d.tags : [];
  return {
    rootType: Array.isArray(root) ? 'array' : root === null ? 'null' : typeof root,
    rootKeys: root && typeof root === 'object' && !Array.isArray(root)
      ? Object.keys(root).slice(0, 24) : [],
    tagCount: tags.length,
    tagItemKeys: tags.slice(0, 4).map(item =>
      item && typeof item === 'object' && !Array.isArray(item) ? Object.keys(item).slice(0, 4) : []
    )
  };
}

async function discoverVideoTagFeeds(page) {
  try {
    const result = await page.evaluate(async () => {
      const response = await fetch('/api/v1/video/recommend-user-tags', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Accept': 'application/json, text/plain, */*',
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(9000)
      });
      return {
        status: response.status,
        body: await response.text(),
        contentType: response.headers.get('content-type') || 'unknown'
      };
    });
    if (!result || result.status !== 200) {
      const hint = result ? categoryApiErrorHint(result) : 'empty_response';
      throw new Error('filo_tag_catalog_http_' + (result && result.status) + ':' + hint);
    }
    const payload = parseJson(result.body);
    const recommendedFeeds = extractVideoTagFeeds(payload);
    if (!recommendedFeeds.length) throw new Error('filo_tag_catalog_empty');
    const feeds = mergeVideoTagFeeds(recommendedFeeds, FALLBACK_VIDEO_TAG_FEEDS);
    return {
      feeds,
      source: 'filo_recommend_user_tags_plus_public_frontpage_categories',
      recommendedFeedCount: recommendedFeeds.length,
      supplementalFeedCount: Math.max(0, feeds.length - recommendedFeeds.length),
      error: null,
      shape: summarizeVideoTagPayload(payload)
    };
  } catch (error) {
    return {
      feeds: mergeVideoTagFeeds([], FALLBACK_VIDEO_TAG_FEEDS),
      source: 'static_public_frontpage_category_fallback',
      error: String(error && error.message || error).slice(0, 220),
      shape: null
    };
  }
}

function categoryApiErrorHint(result) {
  const parsed = parseJson(result && result.body);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const keys = Object.keys(parsed).slice(0, 12);
    for (const key of ['r', 'message', 'detail', 'error', 'errors', 'reason']) {
      const value = parsed[key];
      if (typeof value === 'string' && value.trim()) {
        const safe = value.replace(/[\r\n]+/g, ' ').replace(/https?:\/\/\S+/gi, '[url]').trim();
        if (!/(?:token|password|secret|cookie|authorization|session)/i.test(safe)) {
          return ('message:' + safe.slice(0, 180));
        }
      }
    }
    return 'body_keys:' + keys.join(',');
  }
  const contentType = String(result && result.contentType || 'unknown').split(';')[0].slice(0, 70);
  return 'non_json_body;content_type:' + contentType;
}

function rotatingDepthSelection(categoryIds,cursor,limit=DEPTH_CATEGORIES_PER_CYCLE) {
  const ids=Array.isArray(categoryIds)?categoryIds:[];
  if(!ids.length)return {categoryIds:[],nextCursor:0};
  const start=((num(cursor,0)%ids.length)+ids.length)%ids.length;
  const count=Math.min(ids.length,Math.max(0,Math.trunc(num(limit,DEPTH_CATEGORIES_PER_CYCLE))));
  return {
    categoryIds:Array.from({length:count},(_,index)=>ids[(start+index)%ids.length]),
    nextCursor:(start+count)%ids.length
  };
}

function nextCategoryDepthPage(currentPage) {
  const page=Math.trunc(num(currentPage,2));
  return page>=MAX_PAGES_PER_CATEGORY?2:Math.max(2,page+1);
}

function resolveDepthScanStartPage(currentPage, evidence) {
  let pageNo = Math.trunc(num(currentPage, 2));
  if (pageNo < 2 || pageNo > MAX_PAGES_PER_CATEGORY) pageNo = 2;
  const lastPageNo = Math.trunc(num(evidence && evidence.lastPageNo, 0));
  // Older deployments may have wrapped at a smaller page cap; retain their cursor evidence.
  if (pageNo === 2 && lastPageNo >= 12 && lastPageNo < MAX_PAGES_PER_CATEGORY) return lastPageNo + 1;
  if (pageNo > 2 && (!evidence || lastPageNo !== pageNo - 1)) return 2;
  return pageNo;
}

function buildCategoryPageRequestPayload(pageNo, windowWidth) {
  const normalizedWidth = Math.trunc(num(windowWidth, 0));
  return {
    rowCount: 0,
    page: Math.max(1, Math.trunc(num(pageNo, 1))),
    needAllData: 0,
    windowWidth: normalizedWidth > 0 ? normalizedWidth : 1365
  };
}

function buildVideoTagFeedPath(tagKey) {
  const key = String(tagKey || '').trim();
  if (!/^(?:all|\d{1,10}|q-[^/?#]{1,100})$/u.test(key)) {
    throw new Error('filo_tag_key_invalid');
  }
  return '/api/v1/video/ai-tag/' + encodeURIComponent(key);
}


function buildFiloGlobalSearchRequest(query, pageNo = 1, windowWidth = 1365) {
  const normalizedQuery = String(query || '').trim();
  if (!normalizedQuery) throw new Error('filo_global_search_query_empty');
  const page = Math.max(1, Math.trunc(num(pageNo, 1)));
  const width = Math.max(1, Math.trunc(num(windowWidth, 1365)));
  return {
    requestPath: '/api/v2/videos/search/' + encodeURIComponent(normalizedQuery),
    requestPayload: { rowCount: null, page, needAllData: 0, windowWidth: width }
  };
}

async function fetchFiloGlobalSearchPage(page, params = {}) {
  if (!page || typeof page.evaluate !== 'function') {
    throw new TypeError('filo_search_page_required');
  }
  const windowWidth = Number(params.windowWidth) > 0
    ? Math.trunc(Number(params.windowWidth))
    : await page.evaluate(() => Number(window.innerWidth) || 1365);
  const request = buildFiloGlobalSearchRequest(
    params.query, params.page, windowWidth
  );
  const result = await page.evaluate(async ({ requestPath, requestPayload }) => {
    const response = await fetch(requestPath, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify(requestPayload),
      signal: AbortSignal.timeout(9000)
    });
    return {
      status: response.status,
      body: await response.text(),
      contentType: response.headers.get('content-type') || 'unknown'
    };
  }, request);
  if (!result || !Number.isFinite(Number(result.status))) {
    throw new Error('filo_global_search_empty_response');
  }
  return result;
}

async function fetchCategoryPage(page, categoryId, pageNo) {
  // Match the current Filo VideoSection frontend: POST JSON to /video/ai-tag/{tagKey}.
  const windowWidth = await page.evaluate(() => Number(window.innerWidth) || 1365);
  const requestPayload = buildCategoryPageRequestPayload(pageNo, windowWidth);
  const requestPath = buildVideoTagFeedPath(categoryId);
  let result = null;
  let lastReadError = null;

  // This is a read-only feed request. Retry one time only when the browser/network
  // times out; never retry HTTP permission, authentication, rate-limit, or policy responses.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      result = await page.evaluate(async ({ requestPath, requestPayload }) => {
        const response = await fetch(requestPath, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Accept': 'application/json, text/plain, */*',
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify(requestPayload),
          signal: AbortSignal.timeout(9000)
        });
        return {
          status: response.status,
          body: await response.text(),
          contentType: response.headers.get('content-type') || 'unknown'
        };
      }, { requestPath, requestPayload });
      lastReadError = null;
      break;
    } catch (error) {
      lastReadError = error;
      const message = String(error && error.message || error);
      const transientTimeout = /(?:timeout|timed out|signal timed out)/i.test(message);
      if (!transientTimeout || attempt === 2) throw error;
      await sleep(350 * attempt);
    }
  }

  if (!result) {
    if (lastReadError) throw lastReadError;
    throw new Error('filo_tag_feed_empty_response');
  }
  if (result.status !== 200) {
    const hint = categoryApiErrorHint(result);
    throw new Error(('filo_tag_feed_http_' + result.status + ':' + hint).slice(0, 260));
  }
  const data = parseApiBody(result.body);
  if (!data) throw new Error('filo_tag_feed_invalid_json');
  const items = Array.isArray(data.items) ? data.items :
    Array.isArray(data.l) ? data.l :
    Array.isArray(data.v) ? data.v : [];
  return items.map(normalizeVideoFeedItem);
}


async function getRepublishDetail(page, code) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let result;
    try {
      result = await page.evaluate(async code => {
        const response = await fetch('/api/v1/republish/' + encodeURIComponent(code), {
          method: 'GET',
          credentials: 'include',
          referrer: location.origin + '/republish/' + encodeURIComponent(code),
          referrerPolicy: 'same-origin',
          headers: {
            'Accept': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          cache: 'no-store',
          signal: AbortSignal.timeout(7000)
        });
        return {
          status: response.status,
          body: await response.text(),
          contentType: response.headers.get('content-type') || 'unknown'
        };
      }, code);
    } catch (error) {
      lastError = 'republish_detail_network_error:' + String(error && error.message || error).slice(0, 140);
      if (attempt < 2) {
        await sleep(350 * attempt);
        continue;
      }
      throw new Error(lastError);
    }

    if (!result) throw new Error('republish_detail_empty_response');
    if (result.status !== 200) {
      const disposition = detailFetchHttpDisposition(result.status);
      if (disposition === 'candidate_access_denied') {
        const safeHint = categoryApiErrorHint(result);
        throw new Error('republish_detail_forbidden_403:' + safeHint);
      }
      if (disposition === 'session_expired') throw new Error('republish_detail_session_expired_401');
      lastError = 'republish_detail_http_' + Number(result.status || 0);
      if (disposition === 'retryable' && attempt < 2) {
        await sleep(500 * attempt);
        continue;
      }
      throw new Error(lastError);
    }

    const root = parseApiBody(result.body);
    if (!root || typeof root !== 'object') throw new Error('republish_detail_invalid_json');
    const video = root.republish_video || root.video || null;
    if (!video || typeof video !== 'object') throw new Error('republish_detail_video_missing');
    return { root, video };
  }
  throw new Error(lastError || 'republish_detail_unavailable');
}

async function seekVideoTo(page, targetSeconds) {
  return page.evaluate(async target => {
    const video = document.querySelector('#plr video');
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return { ok: false, reason: 'video_metadata_unavailable' };
    }
    video.pause();
    const safeTarget = Math.max(0.15, Math.min(video.duration - 0.15, target));
    if (Math.abs(video.currentTime - safeTarget) > 0.08) {
      await new Promise(resolve => {
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          video.removeEventListener('seeked', finish);
          resolve();
        };
        video.addEventListener('seeked', finish, { once: true });
        try {
          video.currentTime = safeTarget;
          setTimeout(finish, 4500);
        } catch {
          finish();
        }
      });
    }
    await new Promise(resolve => setTimeout(resolve, 140));
    return {
      ok: video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0,
      timeSeconds: Number(video.currentTime) || safeTarget,
      durationSeconds: Number(video.duration) || 0
    };
  }, targetSeconds);
}

async function selectThumbnailFrame(page, report) {
  const videoInfo = await page.locator('#plr video').first().evaluate(video => ({
    duration: Number(video.duration) || 0
  })).catch(() => ({ duration: 0 }));
  const targets=thumbnailFrameTargetTimes(videoInfo.duration);
  if(!targets.length){
    return recordThumbnailSelection(report,{
      strategy:'multi_timestamp_nonblack_frame_scan_v1',
      fallback:true,
      reason:'video_duration_unavailable_for_thumbnail_scan',
      framesAnalyzed:0,
      coverFrameDataUrl:null
    });
  }
  const accepted=[];
  let lastFailure='no_visually_usable_frame_found';
  for(const target of targets){
    const seek=await seekVideoTo(page,target).catch(()=>({ok:false,reason:'thumbnail_seek_failed'}));
    const captured=await captureVideoFrameDataUrl(page).catch(()=>({
      dataUrl:null,reason:'thumbnail_capture_failed'
    }));
    if(captured&&captured.dataUrl){
      accepted.push({
        ...captured,
        selectedTimeSeconds:Number(seek&&seek.timeSeconds)||target
      });
    }else if(captured&&captured.reason){
      lastFailure=captured.reason;
    }
  }
  accepted.sort((a,b)=>b.score-a.score);
  const selected=accepted[0]||null;
  return recordThumbnailSelection(report,{
    strategy:'multi_timestamp_nonblack_frame_scan_v1',
    fallback:!selected,
    reason:selected?null:lastFailure,
    selectedTimeSeconds:selected?selected.selectedTimeSeconds:null,
    framesAnalyzed:targets.length,
    usableFrames:accepted.length,
    selectedFrameSource:selected?selected.source:null,
    quality:selected?selected.quality:null,
    qualityScore:selected?selected.score:null,
    coverFrameDataUrl:selected?selected.dataUrl:null
  });
}

async function prepareAndPublish(page, candidate, detail, report, beforeSubmit = null) {
  const code = String(candidate.video_code || candidate.code);
  const sourceVideo = detail.video;
  const sourceTitle = String(sourceVideo.title || candidate.title || '').trim().slice(0, 180);
  if (!sourceTitle) throw new Error('source_title_missing');
  const repostMetadata = createRepostMetadata({ ...sourceVideo, category_id: sourceVideo.category_id || candidate.category_id }, code);

  await page.goto(BASE + '/republish/' + encodeURIComponent(code), {
    waitUntil: 'domcontentloaded',
    timeout: 30000
  });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1400);

  const titleField = page.locator('input[name="title"]').first();
  const descriptionField = page.locator('textarea').first();
  await titleField.waitFor({ state: 'visible', timeout: 12000 });
  await descriptionField.waitFor({ state: 'visible', timeout: 12000 });

  await titleField.fill(repostMetadata.title);
  await descriptionField.fill(repostMetadata.description);

  await page.locator('#plr video').first().evaluate(video=>{
    if(!video)return;
    video.muted=true;
    video.playsInline=true;
    try{
      const playback=video.play();
      if(playback&&typeof playback.catch==='function')playback.catch(()=>{});
    }catch{}
  }).catch(()=>{});
  const videoReady = await page.waitForFunction(() => {
    const video = document.querySelector('#plr video');
    return Boolean(video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0);
  }, null, { timeout: 15000 }).then(() => true).catch(() => false);

  let thumbnailSelection=null;
  try {
    thumbnailSelection=videoReady
      ? await selectThumbnailFrame(page,report)
      : null;
  } catch(error) {
    report.thumbnailPreparationError=String(error&&error.message||error).slice(0,180);
  }
  if(!thumbnailSelection||!thumbnailSelection.coverFrameDataUrl) {
    // When the player has not reached decoded-frame readiness, make one bounded
    // screenshot attempt of the visible video element. It remains subject to the
    // same non-black visual-quality gate as decoded frames.
    const lateVideoCapture=await captureVideoFrameDataUrl(page).catch(()=>null);
    if(lateVideoCapture&&lateVideoCapture.dataUrl&&
       thumbnailFrameQualityIsAcceptable(lateVideoCapture.quality)){
      thumbnailSelection=recordThumbnailSelection(report,{
        strategy:'late_visible_video_element_fallback_v1',
        fallback:true,
        reason:null,
        framesAnalyzed:1,
        usableFrames:1,
        selectedTimeSeconds:null,
        selectedFrameSource:lateVideoCapture.source||'video_element_screenshot',
        quality:lateVideoCapture.quality,
        qualityScore:lateVideoCapture.score||thumbnailFrameQualityScore(lateVideoCapture.quality),
        coverFrameDataUrl:lateVideoCapture.dataUrl
      });
    }
  }
  if(!thumbnailSelection||!thumbnailSelection.coverFrameDataUrl) {
    // Inspect the entire actual player, page preview metadata, and the same
    // candidate's API metadata. Cross-origin image URLs are captured as rendered
    // images when CORS prevents a byte fetch; every result still passes the
    // unchanged visual-quality gate before it can enter the publish payload.
    const fallbackPoster=await capturePlayerPosterDataUrl(page,candidate,sourceVideo,detail.root).catch(()=>null);
    const fallbackQuality=fallbackPoster
      ? await inspectThumbnailFrameDataUrl(page,fallbackPoster).catch(()=>null)
      : null;
    const fallbackPosterUsable=Boolean(
      fallbackPoster&&thumbnailFrameQualityIsAcceptable(fallbackQuality)
    );
    thumbnailSelection=recordThumbnailSelection(report,{
      strategy:'player_and_candidate_metadata_image_fallback_v3',
      fallback:true,
      reason:fallbackPosterUsable?null:'no_visually_usable_player_or_metadata_image',
      framesAnalyzed:thumbnailSelection&&thumbnailSelection.framesAnalyzed||0,
      usableFrames:thumbnailSelection&&thumbnailSelection.usableFrames||0,
      selectedFrameSource:fallbackPosterUsable?'player_or_candidate_metadata_image':null,
      quality:fallbackPosterUsable?fallbackQuality:
        (thumbnailSelection&&thumbnailSelection.quality)||fallbackQuality,
      qualityScore:fallbackPosterUsable?thumbnailFrameQualityScore(fallbackQuality):null,
      coverFrameDataUrl:fallbackPosterUsable?fallbackPoster:null
    });
  }
  if(!thumbnailSelection||!thumbnailSelection.coverFrameDataUrl){
    report.thumbnailCaptureDiagnostics=await inspectPlayerThumbnailDiagnostics(page).catch(()=>null);
  }

  // Cover controls are best-effort only; they must never block a publication.
  const cropButton=page.locator('button.shot-btn').first();
  if(await cropButton.isVisible().catch(()=>false)){
    await cropButton.click().catch(error=>{
      report.thumbnailButtonError=String(error&&error.message||error).slice(0,160);
    });
    await page.waitForTimeout(300);
  }else{
    report.thumbnailButtonUnavailable=true;
  }

  // Explicitly correct the actual form controls, not only the intercepted request.
  // Filo can prepopulate "made for kids" from source metadata. This general-audience
  // pipeline must submit with both audience restrictions disabled.
  const publicationCheckboxes = {
    hasComment: await setAndVerifyFiloCheckbox(page, '#hasComment', true),
    madeForKids: false,
    over18: false
  };
  if (publicationCheckboxes.hasComment !== true) {
    throw new Error('filo_audience_flags_unverified_before_submission:comments_permission_not_enabled');
  }
  const deferredCheckboxInteractionErrors = {};
  for (const [field, selector] of [
    ['madeForKids', '#madeForKids'],
    ['over18', '#over18']
  ]) {
    try {
      publicationCheckboxes[field] = await setAndVerifyFiloCheckbox(page, selector, false);
    } catch (error) {
      // In normal cycles, an inaccessible audience control skips this candidate.
      // Only the armed last-resort pass may defer it to the edit page, and only
      // after the live form confirms that the control is not accessible at all.
      const availability = await inspectNativeAudienceControlAvailability(page);
      if (!NATIVE_LAST_RESORT_FALLBACK || availability[field] !== false) {
        throw new Error(
          'filo_audience_flags_unverified_before_submission:' +
          String(error && error.message || error).replace(/[\r\n]+/g, ' ').slice(0, 180)
        );
      }
      publicationCheckboxes[field] = null;
      deferredCheckboxInteractionErrors[field] =
        String(error && error.message || error).replace(/[\r\n]+/g, ' ').slice(0, 180);
    }
  }
  report.publicationCheckboxes = publicationCheckboxes;
  report.deferredCheckboxInteractionErrors = deferredCheckboxInteractionErrors;
  const nativeAudienceControlAvailability = await inspectNativeAudienceControlAvailability(page);
  report.nativeAudienceControlAvailability = nativeAudienceControlAvailability;

  // Refresh native repost permission immediately before submission. The scheduler
  // and Filo's own upload-limit response determine the next eligible opportunity.
  if (typeof beforeSubmit === 'function') await beforeSubmit();

  let publishPayload = null;
  let thumbnailGuardBlocked = false;
  let resolveThumbnailGuardBlock;
  const thumbnailGuardBlockPromise=new Promise(resolve=>{resolveThumbnailGuardBlock=resolve;});
  await page.route('**/api/v1/video/publish', async route => {
    const request = route.request();
    const requestHeaders = request.headers();
    const parsedBody = parseFiloPublishRequestBody(
      request.postData() || '',
      requestHeaders['content-type'] || requestHeaders['Content-Type'] || ''
    );
    const params = parsedBody.params;
    const readParam = (...aliases) => getPublishBodyParam(params, ...aliases);
    // A native repost is never self-produced; audience labels are explicitly set for this general-content pipeline.
    // detailGate() rejects sources already marked as age-restricted or made exclusively for children.
    const preSubmitFlagWrites = {
      isMadeByMe: setPublishBodyParam(parsedBody, 'isMadeByMe', 'false'),
      hasComment: setPublishBodyParam(parsedBody, 'hasComment', 'true'),
      madeForKids: setPublishBodyParam(parsedBody, 'madeForKids', 'false'),
      over18: setPublishBodyParam(parsedBody, 'over18', 'false')
    };
    const deferredAudienceRepairFields = emergencyAudienceRepairFields({
      enabled: NATIVE_LAST_RESORT_FALLBACK,
      requestFormat: parsedBody.format,
      checkboxStates: publicationCheckboxes,
      preSubmitWrites: preSubmitFlagWrites,
      controlAvailability: nativeAudienceControlAvailability
    });
    const postSubmitAudienceRepairRequired = deferredAudienceRepairFields.length > 0;
    parsedBody.keys = [...params.keys()];
    const postedFrame = readParam('selectedFrame', 'selected_frame') || '';
    const selectedSourceFrame = thumbnailSelection.coverFrameDataUrl || '';
    const postedFrameQuality = postedFrame
      ? await inspectThumbnailFrameDataUrl(page,postedFrame).catch(()=>null)
      : null;
    const postedFrameUsable = Boolean(postedFrame && thumbnailFrameQualityIsAcceptable(postedFrameQuality));
    const preferredSourceFrame = selectedSourceFrame || (postedFrameUsable ? postedFrame : '');
    const thumbnailHeadline = readParam('title', 'videoTitle', 'video_title') || '';
    let coverComposition = preferredSourceFrame
      ? await composeFiloCoverDataUrl(page,preferredSourceFrame,thumbnailHeadline)
      : {ok:false,reason:'no_visually_usable_thumbnail_source'};
    let selectedFrame=coverComposition.ok?coverComposition.dataUrl:'';
    if(!coverComposition.ok&&preferredSourceFrame){
      const nativeDimensions=imageDimensionsFromDataUrl(preferredSourceFrame);
      const nativeAspect=nativeDimensions?nativeDimensions.width/nativeDimensions.height:0;
      if(nativeDimensions&&Math.abs(nativeAspect-(16/9))<=0.02){
        selectedFrame=preferredSourceFrame;
        coverComposition={ok:true,strategy:'native_16_9_frame_fallback',reason:coverComposition.reason||null,
          sourceDimensions:nativeDimensions,dimensions:nativeDimensions,aspectRatio:nativeAspect};
      }
    }
    if(selectedFrame) {
      params.set('selectedFrame',selectedFrame);
      if (parsedBody.format === 'json') {
        setJsonPublishBodyField(parsedBody.json, 'selectedFrame', selectedFrame);
      }
    } else {
      params.delete('selectedFrame');
    }
    const coverDimensions = imageDimensionsFromDataUrl(selectedFrame);
    const coverAspectRatio = coverDimensions ? coverDimensions.width / coverDimensions.height : 0;
    const coverAspectOk = Boolean(coverDimensions && Math.abs(coverAspectRatio - (16 / 9)) <= 0.02);
    const selectedFrameEncodedLength = selectedFrame ? new URLSearchParams({ selectedFrame }).toString().length : 0;
    const frameOk = Boolean(selectedFrame && selectedFrame.startsWith('data:image/') && coverDimensions && selectedFrame.length > 1000 && selectedFrameEncodedLength <= 800000);
    let outgoingBody = null;
    let thumbnailFieldApplied = false;
    let thumbnailFieldFailure = null;
    if (frameOk && parsedBody.format === 'multipart') {
      const originalBody = request.postDataBuffer() || Buffer.from(request.postData() || '', 'utf8');
      const rewritten = rewriteMultipartPublishField(originalBody, parsedBody.boundary, 'selectedFrame', selectedFrame);
      if (rewritten.ok) { outgoingBody = rewritten.body; thumbnailFieldApplied = true; }
      else thumbnailFieldFailure = rewritten.reason;
    } else if (frameOk && ['json', 'urlencoded'].includes(parsedBody.format)) {
      outgoingBody = serializeFiloPublishRequestBody(parsedBody);
      thumbnailFieldApplied = outgoingBody !== null;
      if (!thumbnailFieldApplied) thumbnailFieldFailure = 'publish_body_serialization_failed';
    } else {
      thumbnailFieldFailure = frameOk ? 'publish_body_format_unsupported' : 'thumbnail_image_invalid_or_too_large';
    }
    const republishFrom = readParam('republishFrom', 'republish_from', 'sourceCode', 'source_code', 'from_code');
    const videoCode = readParam('videoCode', 'video_code', 'newVideoCode', 'new_video_code');
    const isMadeByMe = readParam('isMadeByMe', 'is_made_by_me');
    const canRepublish = readParam('canRepublish', 'can_republish');
    const canMakeMoney = readParam('canMakeMoney', 'can_make_money');
    const dontPublish = readParam('dontPublish', 'dont_publish', 'do_not_publish');
    const hasComment = readParam('hasComment', 'has_comment');
    const over18 = readParam('over18', 'over_18');
    const madeForKids = readParam('madeForKids', 'made_for_kids');
    const outgoingTitle = readParam('title', 'videoTitle', 'video_title') || '';
    const outgoingDescription = readParam('description', 'videoDescription', 'video_description') || '';
    const outgoingTitleComparable = normalizeComparable(outgoingTitle);
    const outgoingDescriptionComparable = normalizeComparable(outgoingDescription);
    const sourceTitleComparable = normalizeComparable(repostMetadata.sourceTitle);
    const sourceDescriptionComparable = normalizeComparable(repostMetadata.sourceDescription);
    const metadataRisk = policyTextRiskReason({ title: outgoingTitle, description: outgoingDescription });
    const hasExternalLink = /(?:https?:\/\/|www\.)/i.test(outgoingTitle + ' ' + outgoingDescription);
    const metadataOk = outgoingTitle.length >= FILO_TITLE_MIN_CHARS &&
      outgoingTitle.length <= FILO_TITLE_MAX_CHARS &&
      !editorialTitleQualityReason(outgoingTitle) &&
      !hasIncompleteEditorialTitle(outgoingTitle) &&
      outgoingDescription.length <= 1100 && !metadataRisk && !hasExternalLink;
    const guardFailures = buildNativePublishGuardFailures({
      sourceCode:code,republishFrom,videoCode,isMadeByMe,canRepublish,hasComment,over18,madeForKids,canMakeMoney,dontPublish,metadataOk
    });
    const deferredAudienceFields = new Set(deferredAudienceRepairFields);
    const actionableGuardFailures = guardFailures.filter(reason => {
      if (reason === 'age_restriction_not_disabled' &&
          deferredAudienceFields.has('over18')) return false;
      if (reason === 'kids_only_flag_unexpected' &&
          deferredAudienceFields.has('madeForKids')) return false;
      return true;
    });
    for (const [field, applied] of Object.entries(preSubmitFlagWrites)) {
      if (applied !== true && !deferredAudienceFields.has(field)) {
        actionableGuardFailures.push('pre_submit_flag_not_applied:' + field);
      }
    }
    if (!frameOk) actionableGuardFailures.push('thumbnail_frame_missing_or_invalid');
    if (!thumbnailFieldApplied) actionableGuardFailures.push('thumbnail_field_not_attached_to_request');
    const requestOk = actionableGuardFailures.length === 0;

    publishPayload = {
      sourceCode: republishFrom,
      newVideoCode: videoCode,
      title: outgoingTitle.slice(0, 180),
      category: readParam('category', 'categoryId', 'category_id') || '',
      selectedFramePresent: frameOk,
      coverStatus: !frameOk ? 'cover_missing_or_invalid'
        : !thumbnailFieldApplied ? 'cover_not_attached_to_request'
        : coverAspectOk ? 'cover_ready_16_9' : 'video_frame_fallback_non_16_9',
      selectedFrameLength: selectedFrame.length,
      selectedFrameEncodedLength,
      thumbnailFieldApplied,
      thumbnailFieldFailure,
      selectedFrameType: selectedFrame.slice(0, 40),
      coverSourceDimensions: coverComposition.sourceDimensions || null,
      coverDimensions,
      coverAspectRatio: coverAspectRatio || null,
      coverAspectOk,
      publicationCheckboxes,
      nativeAudienceControlAvailability,
      preSubmitFlagWrites,
      deferredAudienceRepairFields,
      postSubmitAudienceRepairRequired,
      requestBodyFormat: parsedBody.format,
      requestContentType: parsedBody.contentType || null,
      requestBodyKeys: parsedBody.keys.slice(0, 40),
      requestBodyLength: outgoingBody === null ? parsedBody.raw.length
        : Buffer.isBuffer(outgoingBody) ? outgoingBody.length : Buffer.byteLength(String(outgoingBody)),
      coverComposition: {
        ok: Boolean(coverComposition.ok),
        strategy: coverComposition.strategy || null,
        reason: coverComposition.reason || null,
        encodedLength: coverComposition.encodedLength || null
      },
      guardFailures: actionableGuardFailures,
      thumbnailStrategy: report.thumbnailSelection && report.thumbnailSelection.strategy || 'legacy_fallback',
      thumbnailTimeSeconds: report.thumbnailSelection && report.thumbnailSelection.selectedTimeSeconds || null,
      thumbnailScore: report.thumbnailSelection && report.thumbnailSelection.qualityScore || null,
      thumbnailQuality: report.thumbnailSelection && report.thumbnailSelection.quality || null,
      thumbnailSource: report.thumbnailSelection && report.thumbnailSelection.selectedFrameSource || null,
      thumbnailUsableFrames: report.thumbnailSelection && report.thumbnailSelection.usableFrames || 0,
      thumbnailPostedFrameAccepted: postedFrameUsable,
      thumbnailFaceDetected: Boolean(report.thumbnailSelection && report.thumbnailSelection.faceDetected),
      isMadeByMe,
      isRepost: republishFrom === code && isMadeByMe === 'false',
      republishFrom,
      canRepublish,
      canMakeMoney,
      hasComment,
      over18,
      madeForKids,
      publicationFlags: { hasComment, madeForKids, over18 },
      publicationFlagsValidated: hasComment === 'true' && over18 === 'false' && madeForKids === 'false',
      audienceFlagsValidated: over18 === 'false' && madeForKids === 'false',
      dontPublish,
      guardPassed: requestOk
    };

    if (!requestOk) {
      thumbnailGuardBlocked = true;
      resolveThumbnailGuardBlock();
      await route.abort('blockedbyclient').catch(() => {});
      return;
    }
    if (!thumbnailFieldApplied || outgoingBody === null) {
      thumbnailGuardBlocked = true;
      resolveThumbnailGuardBlock();
      await route.abort('blockedbyclient').catch(() => {});
      return;
    }
    const outgoingLength = Buffer.isBuffer(outgoingBody) ? outgoingBody.length : Buffer.byteLength(String(outgoingBody));
    const outgoingHeaders = { ...requestHeaders, 'content-length': String(outgoingLength) };
    delete outgoingHeaders['transfer-encoding'];
    // Record the actual network submission instant, not the later response or public-verification time.
    publishPayload.submissionStartedAt = new Date().toISOString();
    LAST_PUBLISH_SUBMISSION_STARTED_AT = publishPayload.submissionStartedAt;
    await route.continue({ postData: outgoingBody, headers: outgoingHeaders });
  });

  const publishButton = page.getByRole('button', { name: /انتشار ویدیو|انتشار ویدئو/ }).first();
  if (!(await publishButton.isVisible().catch(() => false)) ||
      !(await publishButton.isEnabled().catch(() => false))) {
    throw new Error('filo_publish_button_not_ready');
  }

  const responsePromise = page.waitForResponse(response => {
    try {
      const url = new URL(response.url());
      return url.hostname === 'ifilo.net' &&
        url.pathname === '/api/v1/video/publish' &&
        response.request().method() === 'POST';
    } catch { return false; }
  }, { timeout: 45000 }).catch(() => null);

  await publishButton.click();
  const publishOutcome=await Promise.race([
    responsePromise.then(response=>({response})),
    thumbnailGuardBlockPromise.then(()=>({blocked:true}))
  ]);
  await page.waitForTimeout(1200);

  if (publishOutcome.blocked || thumbnailGuardBlocked || !publishPayload || !publishPayload.guardPassed) {
    return {
      status: 'blocked_before_filo_submission',
      reason: 'native_republish_payload_failed_safety_guard',
      publishPayload
    };
  }
  const publishResponse=publishOutcome.response;
  if (!publishResponse) {
    return buildUnconfirmedSubmissionResult({
      sourceCode:code,
      newVideoCode:publishPayload.newVideoCode,
      publishPayload,
      repostTitle:repostMetadata.title,
      repostDescription:repostMetadata.description,
      reason:'publish_response_not_observed'
    });
  }

  const responseText=await publishResponse.text().catch(()=>'');
  const responseBody=parseJson(responseText);
  const httpStatus=publishResponse.status();
  if(httpStatus>=500){
    return buildUnconfirmedSubmissionResult({
      sourceCode:code,newVideoCode:publishPayload.newVideoCode,publishPayload,
      repostTitle:repostMetadata.title,repostDescription:repostMetadata.description,
      reason:'filo_server_error_after_publish_submission',httpStatus,
      responseDiagnostics:{bodyKeys:responseBody&&typeof responseBody==='object'?Object.keys(responseBody).slice(0,30):[],
        r:responseBody&&safeApiDiagnosticValue(responseBody.r),
        message:responseBody&&safeApiDiagnosticValue(responseBody.message)}
    });
  }
  if([401,403,408,425,429].includes(httpStatus)){
    return {
      status:'retryable_filo_failure',
      reason:String(responseBody&&(responseBody.r||responseBody.message)||('filo_http_'+httpStatus)).slice(0,500),
      httpStatus,
      responseDiagnostics:{bodyKeys:responseBody&&typeof responseBody==='object'?Object.keys(responseBody).slice(0,30):[],
        r:responseBody&&safeApiDiagnosticValue(responseBody.r),
        message:responseBody&&safeApiDiagnosticValue(responseBody.message)},
      publishPayload
    };
  }
  if (httpStatus>=400 || !responseBody || !isFlag(responseBody.s)) {
    const diagnostics={};
    if(responseBody&&typeof responseBody==='object'){
      diagnostics.bodyKeys=Object.keys(responseBody).slice(0,30);
      for(const key of ['s','r','message','error','errors','reason','code','status','field','fields','detail','details']){
        if(Object.prototype.hasOwnProperty.call(responseBody,key))
          diagnostics[key]=safeApiDiagnosticValue(responseBody[key]);
      }
      if(responseBody.d&&typeof responseBody.d==='object')
        diagnostics.dataKeys=Object.keys(responseBody.d).slice(0,20);
    }else{
      diagnostics.bodyPreview=String(responseText||'').replace(/[\r\n]+/g,' ').slice(0,600);
    }
    const responseHeaders=await publishResponse.allHeaders().catch(()=>({}));
    diagnostics.contentType=responseHeaders['content-type']||null;
    diagnostics.httpStatusText=publishResponse.statusText();
    diagnostics.uiErrors=await page.locator('[role="alert"], .alert, .toast, .toast-message, .invalid-feedback')
      .evaluateAll(nodes=>nodes.map(node=>String(node.innerText||node.textContent||'').replace(/\s+/g,' ').trim().slice(0,180)).filter(Boolean).slice(0,8))
      .catch(()=>[]);
    return {
      status: 'rejected_by_filo',
      reason: String(responseBody && (responseBody.r || responseBody.message) || 'filo_publish_not_accepted').slice(0, 500),
      httpStatus: publishResponse.status(),
      responseDiagnostics:diagnostics,
      publishPayload
    };
  }

  const result = {
    // The publish API accepted the request, but moderation/public visibility is not inferred.
    status: 'submitted_unconfirmed',
    sourceCode: code,
    newVideoCode: publishPayload.newVideoCode,
    httpStatus: publishResponse.status(),
    publishPayload,
    repostMetadata: { title: repostMetadata.title, descriptionLength: repostMetadata.description.length },
    thumbnailSelection: report.thumbnailSelection || null,
    responseSummary: {
      success: true,
      keys: Object.keys(responseBody).slice(0, 20),
      dataKeys: responseBody.d && typeof responseBody.d === 'object' ? Object.keys(responseBody.d).slice(0, 20) : []
    }
  };

  if (publishPayload.newVideoCode) {
    if (publishPayload.postSubmitAudienceRepairRequired === true &&
        NATIVE_LAST_RESORT_FALLBACK === true) {
      result.emergencyAudienceRepair = await verifyAndRepairEmergencyAudienceFlags(
        page, publishPayload.newVideoCode, repostMetadata.title
      ).catch(error => ({
        verified: false,
        error: String(error && error.message || error).slice(0, 300)
      }));
    }

    // Public visibility is independent of the exceptional audience-edit attempt.
    const publicUrl = await verifyPublicVideo(
      page,
      publishPayload.newVideoCode,
      repostMetadata.title
    ).catch(() => null);
    if (publicUrl) {
      result.status = 'public_verified';
      result.publicUrl = publicUrl;
    }
  }

  return result;
}

async function verifyAndRepairEmergencyAudienceFlags(page, code, expectedTitle) {
  if (!code || !expectedTitle) throw new Error('emergency_audience_edit_identity_missing');
  const editUrl = BASE + '/video/edit?c=' + encodeURIComponent(code);
  const waitForEditForm = async () => {
    await page.waitForFunction(() => {
      const title = document.querySelector('input[name="title"]');
      return Boolean(
        title && title.value.trim().length > 0 &&
        document.querySelector('#hasComment') &&
        document.querySelector('#madeForKids') &&
        document.querySelector('#over18')
      );
    }, null, { timeout: 30000 });
  };
  const readFlags = () => page.evaluate(() => ({
    videoCode: new URL(location.href).searchParams.get('c') || '',
    title: document.querySelector('input[name="title"]')?.value || '',
    hasComment: Boolean(document.querySelector('#hasComment')?.checked),
    madeForKids: Boolean(document.querySelector('#madeForKids')?.checked),
    over18: Boolean(document.querySelector('#over18')?.checked)
  }));

  await page.goto(editUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await waitForEditForm();
  const before = await readFlags();
  if (before.videoCode !== code) throw new Error('emergency_audience_edit_code_mismatch');
  const normalizedExpectedTitle = normalizeComparable(expectedTitle);
  if (!normalizeComparable(before.title).includes(normalizedExpectedTitle)) {
    throw new Error('emergency_audience_edit_title_mismatch');
  }

  const changed = before.hasComment !== true ||
    before.madeForKids !== false ||
    before.over18 !== false;
  let saveHttpStatus = null;
  if (changed) {
    await setAndVerifyFiloCheckbox(page, '#hasComment', true);
    await setAndVerifyFiloCheckbox(page, '#madeForKids', false);
    await setAndVerifyFiloCheckbox(page, '#over18', false);

    const responsePromise = page.waitForResponse(response => {
      try {
        const url = new URL(response.url());
        return url.hostname === 'ifilo.net' &&
          url.pathname === '/api/v1/video/edit' &&
          response.request().method() === 'PUT';
      } catch { return false; }
    }, { timeout: 15000 }).catch(() => null);

    const saveButton = page.locator('button.saveEditVideo:visible').first();
    if (!(await saveButton.isVisible().catch(() => false)) ||
        !(await saveButton.isEnabled().catch(() => false))) {
      throw new Error('emergency_audience_edit_save_not_ready');
    }
    await saveButton.click();
    const saveResponse = await responsePromise;
    saveHttpStatus = saveResponse ? saveResponse.status() : null;
    if (!saveResponse || saveHttpStatus < 200 || saveHttpStatus >= 400) {
      throw new Error('emergency_audience_edit_save_unconfirmed');
    }
    await page.goto(editUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await waitForEditForm();
  }

  const after = await readFlags();
  const verified = after.videoCode === code &&
    normalizeComparable(after.title).includes(normalizedExpectedTitle) &&
    after.hasComment === true &&
    after.madeForKids === false &&
    after.over18 === false;
  return { videoCode: code, before, after, changed, saveHttpStatus, verified };
}

async function verifyPublicVideo(page, code, expectedTitle) {
  if (!code || !expectedTitle) return null;
  const expected = normalizeComparable(expectedTitle);
  if (!expected) return null;

  const response = await page.goto(BASE + '/v/' + encodeURIComponent(code), {
    waitUntil: 'domcontentloaded',
    timeout: 18000
  });
  await page.waitForTimeout(900);
  const visible = await page.locator('body').innerText().catch(() => '');
  const title = await page.title().catch(() => '');
  const observed = normalizeComparable(title + ' ' + visible);
  if (response && response.status() === 200 && observed.includes(expected)) {
    return BASE + '/v/' + encodeURIComponent(code);
  }
  return null;
}

async function reconcilePreviouslySubmitted(page, state) {
  const candidates = (state.posts || []).filter(post =>
    post &&
    post.newVideoCode &&
    post.repostTitle &&
    (
      ['submitted_pending_approval', 'submitted_unconfirmed'].includes(post.status) ||
      (post.emergencyAudienceRepairRequired === true && post.emergencyAudienceRepair?.verified !== true)
    )
  ).sort((a,b)=>Date.parse(b.submittedAt||'')-Date.parse(a.submittedAt||'')).slice(0,1);
  let verified = 0;
  let audienceFlagsRepaired = 0;
  let changed = false;
  for (const post of candidates) {
    if (post.emergencyAudienceRepairRequired === true &&
        post.emergencyAudienceRepair?.verified !== true) {
      post.emergencyAudienceRepair = await verifyAndRepairEmergencyAudienceFlags(
        page, post.newVideoCode, post.repostTitle
      ).catch(error => ({
        verified: false,
        error: String(error && error.message || error).slice(0, 300)
      }));
      post.emergencyAudienceRepairAttemptedAt = new Date().toISOString();
      if (post.emergencyAudienceRepair.verified === true) audienceFlagsRepaired += 1;
      changed = true;
    }

    if (['submitted_pending_approval', 'submitted_unconfirmed'].includes(post.status)) {
      const publicUrl = await verifyPublicVideo(page, post.newVideoCode, post.repostTitle).catch(() => null);
      if (publicUrl) {
        post.status = 'public_verified';
        post.publicUrl = publicUrl;
        post.verifiedAt = new Date().toISOString();
        verified += 1;
        changed = true;
      }
    }
  }
  if (changed) state.updatedAt = new Date().toISOString();
  return {
    checked: candidates.length,
    newlyPublic: verified,
    audienceFlagsRepaired,
    changed
  };
}


async function main() {
  LAST_PUBLISH_SUBMISSION_STARTED_AT = null;
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  const state = loadState();
  const report = {
    createdAt: new Date().toISOString(),
    status: 'started',
    discovery: {
      categories: [],
      categoryLabels: {},
      paginationMode: 'rotating_deep_scan_until_seven_day_boundary_or_feed_exhaustion',
      lookbackHours: CATEGORY_LOOKBACK_HOURS,
      ageDiagnosticWindowHours: CATEGORY_LOOKBACK_HOURS,
      ageAdmissionPolicy: {
        reliableDates: 'require_conservative_upper_age_bound_within_168_hours',
        unknownDates: 'discovery_diagnostics_only; excluded_from_automatic_publication',
        olderDates: 'excluded_from_automatic_publication',
        futureDates: 'exclude_beyond_five_minute_clock_tolerance'
      },
      depthCategoriesPerCycle: DEPTH_CATEGORIES_PER_CYCLE,
      depthPagesPerCategoryPerCycle: DEPTH_PAGES_PER_CATEGORY_PER_CYCLE,
      maxPagesPerCategory: MAX_PAGES_PER_CATEGORY,
      maxTotalCategoryPageRequests: MAX_TOTAL_CATEGORY_PAGE_REQUESTS,
      categoryPageConcurrency: CATEGORY_PAGE_CONCURRENCY,
      categoryScanBudgetMs: CATEGORY_SCAN_BUDGET_MS,
      categoryCatalogSource: 'not_loaded',
      categoryCatalogCount: 0,
      categoryCatalogError: null,
      categoryCatalogShape: null,
      categoryPagesAttempted: 0,
      categoryScan: [],
      categoryCoverage: null,
      categoryScanElapsedMs: 0,
      paginationStopReason: null,
      scannedItems: 0,
      eligibleFeedItems: 0,
      measuredCandidates: 0,
      duplicateTopicsSkipped: [],
      errors: []
    },
    selected: null,
    result: null,
    lastResortFallback: {
      enabled: NATIVE_LAST_RESORT_FALLBACK,
      policy: 'one-time-only-after-all-standard-sources-return-no-video',
      postSubmitAudienceEditAllowedOnlyWhenControlsAndRequestRewriteAreUnavailable: true
    }
  };
  let platformTrendSnapshot = null;
  let platformTopicWeights = {};
  let platformTrendUpdatedAt = NaN;
  const refreshPlatformTrendSignals = () => {
    platformTrendSnapshot = loadPlatformTrendSnapshot();
    platformTopicWeights = buildFreshPlatformTrendWeights(
      platformTrendSnapshot, Date.parse(report.createdAt)
    );
    platformTrendUpdatedAt = Date.parse(
      platformTrendSnapshot && (platformTrendSnapshot.updated_at || platformTrendSnapshot.updatedAt) || ''
    );
    report.discovery.crossPlatformTrendSignals = {
      source: PLATFORM_TRENDS_PATH,
      snapshotAvailable: Boolean(platformTrendSnapshot),
      snapshotUpdatedAt: Number.isFinite(platformTrendUpdatedAt)
        ? new Date(platformTrendUpdatedAt).toISOString() : null,
      snapshotAgeMinutes: Number.isFinite(platformTrendUpdatedAt)
        ? Math.round((Date.parse(report.createdAt) - platformTrendUpdatedAt) / 60000) : null,
      weightsAvailable: Object.keys(platformTopicWeights).length > 0,
      activeTopicCount: Object.keys(platformTopicWeights).length,
      topTopics: Object.entries(platformTopicWeights)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 8)
        .map(([topic, score]) => ({ topic, score }))
    };
  };
  let browser;

  try {
    const previousCycleStartedAt = state.lastCycleStartedAt || null;
    const emergencyFallbackRunId = String(process.env.GITHUB_RUN_ID || ('manual-' + report.createdAt));
    const emergencyFallbackGate = evaluateLastResortFallbackGate({
      enabled: NATIVE_LAST_RESORT_FALLBACK,
      runId: emergencyFallbackRunId,
      previousRunId: state.lastEmergencyFallbackRunId,
      previousFallbackAt: state.lastEmergencyFallbackAt,
      now: Date.parse(report.createdAt),
      minimumGapMs: MIN_PUBLISH_GAP_MS
    });
    if (NATIVE_LAST_RESORT_FALLBACK && !emergencyFallbackGate.allowed) {
      report.status = 'last_resort_fallback_throttled';
      report.result = {
        status: report.status,
        reason: emergencyFallbackGate.reason,
        retryAfterAt: emergencyFallbackGate.retryAfterAt || null,
        retryOnNextScheduledRun: true
      };
      return;
    }
    if (!NATIVE_LAST_RESORT_FALLBACK &&
        !shouldStartPublishingCycle(previousCycleStartedAt, Date.parse(report.createdAt))) {
      report.status = 'cycle_throttled';
      report.cycleThrottle = {
        minimumIntervalMs: MIN_CYCLE_INTERVAL_MS,
        previousCycleStartedAt,
        note: 'A more recent Filo cycle already started; this overlapping scheduler trigger was safely skipped.'
      };
      report.result = {
        status: report.status,
        reason: 'minimum_cycle_interval_not_elapsed',
        retryOnNextScheduledRun: true
      };
      return;
    }
    if (NATIVE_LAST_RESORT_FALLBACK) {
      state.lastEmergencyFallbackRunId = emergencyFallbackRunId;
      state.lastEmergencyFallbackAt = report.createdAt;
    } else {
      state.lastCycleStartedAt = report.createdAt;
    }
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      locale: 'fa-IR',
      viewport: { width: 1365, height: 1000 },
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/129 Safari/537.36'
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);

    report.login = await login(page);
    report.reconciliation = await reconcilePreviouslySubmitted(page, state);
    if (report.reconciliation.changed) {
      fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
    }

    // Do not rank a stale candidate list and then wait for its publication slot.
    // Wait first; while this run sleeps, the independent five-minute monitors keep
    // refreshing Filo/global and social-source snapshots in main.
    const monitorRefreshBeforeGate = refreshSharedMonitorSnapshotsFromMain();
    report.discovery.monitorSnapshotRefreshBeforeGate = monitorRefreshBeforeGate;
    let externalPublicationPosts = loadExternalPublicationPosts();
    const pacingWait = await waitForPublicationWindow(state, {
      externalPosts: externalPublicationPosts
    });
    let publicationPacing = pacingWait.gate;
    report.discovery.publicationPacing = {
      ...publicationPacing,
      waitStartedAt: new Date(Date.parse(pacingWait.checkedAt) - pacingWait.waitedMs).toISOString(),
      waitCheckedAt: pacingWait.checkedAt,
      waitedMs: pacingWait.waitedMs,
      requiredWaitMs: pacingWait.requiredWaitMs,
      waitSkipped: pacingWait.waitSkipped
    };
    report.discovery.dailyPublicationOperationCount = dailyCount(
      state, Date.parse(pacingWait.checkedAt), externalPublicationPosts
    );
    if (publicationPacing.blocked) {
      report.status = 'filo_publication_pacing_deferred';
      report.result = {
        status: report.status,
        reason: publicationPacing.reasons.join(','),
        retryAfterAt: publicationPacing.nextEligibleAt,
        retryOnNextScheduledRun: true,
        discoveryContinues: true,
        monitoringContinuesIndependently: true,
        internalOperationCaps: 'disabled',
        waitSkippedBecauseOutsideSchedulerWindow: pacingWait.waitSkipped
      };
      return;
    }

    // Data observed during the cooldown must be in the actual selection pool.
    const monitorRefreshAfterWait = pacingWait.waitedMs > 0
      ? refreshSharedMonitorSnapshotsFromMain()
      : monitorRefreshBeforeGate;
    report.discovery.monitorSnapshotRefreshAtPublicationSlot = monitorRefreshAfterWait;

    if (pacingWait.waitedMs > 0) {
      const uploadResponse = await page.goto(BASE + '/upload', {
        waitUntil: 'domcontentloaded',
        timeout: 20000
      }).catch(() => null);
      const sessionEvidence = await page.evaluate(() => {
        const text = (document.body && document.body.innerText || '').replace(/\s+/g, ' ');
        const hasPassword = Array.from(document.querySelectorAll('input[type="password"]'))
          .some(input => input.offsetParent !== null);
        const loginPrompt = /ورود به حساب|وارد حساب شوید|لطفا وارد شوید|رمز عبور|sign in to|please log in|login required/i.test(text);
        return {
          path: location.pathname,
          hasPassword,
          loginPrompt,
          hasLogoutLink: Array.from(document.querySelectorAll('a')).some(a =>
            /خروج|logout|sign.?out/i.test((a.innerText || '') + ' ' + (a.getAttribute('href') || ''))
          )
        };
      }).catch(() => ({ path: '', hasPassword: true, loginPrompt: true, hasLogoutLink: false }));
      report.discovery.sessionAfterCooldown = {
        uploadHttpStatus: uploadResponse ? uploadResponse.status() : null,
        ...sessionEvidence
      };
      if (sessionEvidence.hasPassword || sessionEvidence.loginPrompt ||
          sessionEvidence.path.startsWith('/login')) {
        report.loginAfterCooldown = await login(page);
      }
      const reconciliationAfterCooldown = await reconcilePreviouslySubmitted(page, state);
      report.reconciliationAfterCooldown = reconciliationAfterCooldown;
      if (reconciliationAfterCooldown.changed) {
        fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
      }
    }

    externalPublicationPosts = loadExternalPublicationPosts();
    const freshPacingGate = getPublicationPacingGate(state, Date.now(), externalPublicationPosts);
    report.discovery.publicationPacingAfterMonitorRefresh = freshPacingGate;
    report.discovery.dailyPublicationOperationCount = dailyCount(state, Date.now(), externalPublicationPosts);
    if (freshPacingGate.blocked) {
      report.status = 'filo_publication_pacing_deferred';
      report.result = {
        status: report.status,
        reason: freshPacingGate.reasons.join(','),
        retryAfterAt: freshPacingGate.nextEligibleAt,
        retryOnNextScheduledRun: true,
        discoveryContinues: true,
        monitoringContinuesIndependently: true,
        refreshDetectedNewAccountActivity: true
      };
      return;
    }

    report.startedAt = report.createdAt;
    report.createdAt = new Date().toISOString();
    report.discovery.selectionSnapshotAt = report.createdAt;
    refreshPlatformTrendSignals();

    const categoryCatalog = await discoverVideoTagFeeds(page);
    const tagByKey = new Map(categoryCatalog.feeds.map(feed => [feed.key, feed]));
    report.discovery.categories = categoryCatalog.feeds.map(feed => feed.key);
    report.discovery.categoryLabels = Object.fromEntries(categoryCatalog.feeds.map(feed => [feed.key, feed.label]));
    report.discovery.categoryCatalogSource = categoryCatalog.source;
    report.discovery.categoryCatalogCount = categoryCatalog.feeds.length;
    report.discovery.categoryCatalogError = categoryCatalog.error;
    report.discovery.categoryCatalogShape = categoryCatalog.shape || null;
    const byCode = new Map();
    const categoryScanStartedAt = Date.now();
    const categoryTrackers = categoryCatalog.feeds.map(feed => ({
      categoryId:feed.key,categoryLabel:feed.label,pagesFetched:0,scannedItems:0,newestAgeHours:null,oldestAgeHours:null,
      chronologyVerified:false,depthPageNo:null,stopReason:'first_page_pending',coverageComplete:false
    }));
    const trackerById=new Map(categoryTrackers.map(tracker=>[String(tracker.categoryId),tracker]));
    const firstPageAnalysis=new Map();
    let totalCategoryPageRequests=0;
    let paginationStopReason=null;

    const ingestItems=(items,tagKey)=>{
      const feed = tagByKey.get(String(tagKey));
      for(const rawItem of items||[]){
        if(!rawItem||typeof rawItem!=='object')continue;
        const item=normalizeVideoFeedItem(rawItem);
        const code=String(item.video_code||item.videoCode||item.code||'');
        if(!code)continue;
        const candidate={...item,video_code:code,feed_tag:String(tagKey),
          feed_tag_label:feed&&feed.label||String(tagKey)};
        const existing=byCode.get(code);
        if(!existing){byCode.set(code,candidate);continue;}
        const mergedTags=[...new Set([...(existing.feed_tags||[existing.feed_tag]),tagKey].filter(Boolean))];
        const preferredTag=existing.feed_tag&&existing.feed_tag!=='all'
          ?existing.feed_tag:(tagKey!=='all'?tagKey:existing.feed_tag||tagKey);
        const preferredFeed=tagByKey.get(String(preferredTag));
        const chosen=num(candidate.visit_count)+num(candidate.play_count)>
          num(existing.visit_count)+num(existing.play_count)?candidate:existing;
        byCode.set(code,{...chosen,feed_tag:String(preferredTag),
          feed_tag_label:preferredFeed&&preferredFeed.label||chosen.feed_tag_label,feed_tags:mergedTags});
      }
    };

    const scanTasks=async tasks=>{
      const results=[];
      for(let offset=0;offset<tasks.length;offset+=CATEGORY_PAGE_CONCURRENCY){
        if(totalCategoryPageRequests>=MAX_TOTAL_CATEGORY_PAGE_REQUESTS){
          paginationStopReason='global_page_request_cap';break;
        }
        if(Date.now()-categoryScanStartedAt>=CATEGORY_SCAN_BUDGET_MS){
          paginationStopReason='discovery_time_budget';break;
        }
        const remaining=MAX_TOTAL_CATEGORY_PAGE_REQUESTS-totalCategoryPageRequests;
        const batch=tasks.slice(offset,offset+Math.min(CATEGORY_PAGE_CONCURRENCY,remaining));
        if(!batch.length){paginationStopReason='global_page_request_cap';break;}
        totalCategoryPageRequests+=batch.length;
        report.discovery.categoryPagesAttempted=totalCategoryPageRequests;
        const batchResults=await Promise.all(batch.map(async task=>{
          try{return {...task,items:await fetchCategoryPage(page,task.categoryId,task.pageNo),error:null};}
          catch(error){return {...task,items:null,error:String(error&&error.message||error).slice(0,240)};}
        }));
        results.push(...batchResults);
      }
      return results;
    };

    // Refresh page one for every category each cycle to preserve timely growth samples.
    const firstPageResults=await scanTasks(categoryCatalog.feeds.map(feed=>({
      categoryId:feed.key,pageNo:1,scanType:'first'
    })));
    for(const result of firstPageResults){
      const tracker=trackerById.get(String(result.categoryId));
      if(!tracker)continue;
      if(result.error){
        tracker.stopReason='first_page_error';
        report.discovery.errors.push({categoryId:result.categoryId,pageNo:1,error:result.error});
        continue;
      }
      const items=result.items||[];
      const analysis=analyzeCategoryFeedPage(items,Date.parse(report.createdAt));
      firstPageAnalysis.set(String(result.categoryId),analysis);
      tracker.pagesFetched++;
      tracker.scannedItems+=items.length;
      report.discovery.scannedItems+=items.length;
      tracker.newestAgeHours=analysis.newestAgeHours;
      tracker.oldestAgeHours=analysis.oldestAgeHours;
      tracker.chronologyVerified=analysis.chronologyConsistent;
      ingestItems(items,result.categoryId);
      tracker.stopReason=items.length?'first_page_scanned':'empty_first_page';
      tracker.coverageComplete=items.length===0;
    }

    // Scan two deep pages for every category in the rotating window each cycle.
    const depthSelection=rotatingDepthSelection(
      categoryCatalog.feeds.map(feed=>feed.key),state.categoryDepthCursor||0,DEPTH_CATEGORIES_PER_CYCLE
    );
    state.categoryDepthCursor=depthSelection.nextCursor;
    if(!state.categoryDepthPages||typeof state.categoryDepthPages!=='object')state.categoryDepthPages={};
    if(!state.categoryDepthEvidence||typeof state.categoryDepthEvidence!=='object')state.categoryDepthEvidence={};
    const nextDepthPageByCategory=new Map();
    for(const categoryId of depthSelection.categoryIds){
      const tracker=trackerById.get(String(categoryId));
      if(!tracker||tracker.stopReason==='empty_first_page'||!firstPageAnalysis.has(String(categoryId)))continue;
      const categoryKey=String(categoryId);
      const evidence=state.categoryDepthEvidence[categoryKey];
      const pageNo=resolveDepthScanStartPage(state.categoryDepthPages[categoryKey],evidence);
      state.categoryDepthPages[categoryKey]=pageNo;
      if(pageNo===2 && evidence && Math.trunc(num(evidence.lastPageNo,0))!==1){
        delete state.categoryDepthEvidence[categoryKey];
      }
      nextDepthPageByCategory.set(categoryKey,pageNo);
    }

    const depthResults=[];
    for(let round=0;round<DEPTH_PAGES_PER_CATEGORY_PER_CYCLE;round++){
      const depthTasks=[...nextDepthPageByCategory.entries()].map(([categoryId,pageNo])=>({
        categoryId,pageNo,scanType:'depth'
      }));
      if(!depthTasks.length)break;
      const roundResults=await scanTasks(depthTasks);
      depthResults.push(...roundResults);
      for(const result of roundResults){
        const pageKey=String(result.categoryId);
        const tracker=trackerById.get(pageKey);
        if(!tracker)continue;
        if(result.error){
          tracker.stopReason='depth_page_error';
          state.categoryDepthPages[pageKey]=result.pageNo;
          nextDepthPageByCategory.delete(pageKey);
          report.discovery.errors.push({categoryId:result.categoryId,pageNo:result.pageNo,error:result.error});
          continue;
        }

        const items=result.items||[];
        const analysis=analyzeCategoryFeedPage(items,Date.parse(report.createdAt));
        tracker.pagesFetched++;
        tracker.scannedItems+=items.length;
        report.discovery.scannedItems+=items.length;
        tracker.depthPageNo=result.pageNo;
        if(analysis.newestAgeHours!==null)tracker.newestAgeHours=tracker.newestAgeHours===null
          ?analysis.newestAgeHours:Math.min(tracker.newestAgeHours,analysis.newestAgeHours);
        if(analysis.oldestAgeHours!==null)tracker.oldestAgeHours=tracker.oldestAgeHours===null
          ?analysis.oldestAgeHours:Math.max(tracker.oldestAgeHours,analysis.oldestAgeHours);
        ingestItems(items,result.categoryId);

        if(!items.length){
          state.categoryDepthPages[pageKey]=2;
          delete state.categoryDepthEvidence[pageKey];
          tracker.stopReason='empty_depth_page';
          tracker.coverageComplete=true;
          nextDepthPageByCategory.delete(pageKey);
          continue;
        }

        const previousEvidence=state.categoryDepthEvidence[pageKey]||null;
        const previousAgeBounds=result.pageNo===2
          ?(firstPageAnalysis.get(pageKey)||{}).lastAgeBounds
          :previousEvidence&&previousEvidence.lastPageNo===result.pageNo-1?previousEvidence.lastAgeBounds:null;
        const previousChronologyVerified=result.pageNo===2
          ?Boolean((firstPageAnalysis.get(pageKey)||{}).chronologyConsistent)
          :Boolean(previousEvidence&&previousEvidence.lastPageNo===result.pageNo-1&&previousEvidence.chronologyVerified);
        const boundaryOrdered=categoryFeedBoundaryOrdered(previousAgeBounds,analysis.firstAgeBounds);
        const chronologyVerified=Boolean(analysis.chronologyConsistent&&previousChronologyVerified&&boundaryOrdered);
        tracker.chronologyVerified=chronologyVerified;
        state.categoryDepthEvidence[pageKey]={
          lastPageNo:result.pageNo,lastAgeBounds:analysis.lastAgeBounds,chronologyVerified
        };

        if(shouldStopCategoryPagination({
          pageCount:result.pageNo,
          pageAnalysis:analysis,
          chronologyVerified,
          lookbackHours:CATEGORY_LOOKBACK_HOURS
        })){
          state.categoryDepthPages[pageKey]=2;
          delete state.categoryDepthEvidence[pageKey];
          tracker.stopReason='seven_day_lookback_reached';
          tracker.coverageComplete=true;
          nextDepthPageByCategory.delete(pageKey);
          continue;
        }

        if(result.pageNo>=MAX_PAGES_PER_CATEGORY){
          state.categoryDepthPages[pageKey]=2;
          delete state.categoryDepthEvidence[pageKey];
          tracker.stopReason='max_pages_per_category_cycle';
          nextDepthPageByCategory.delete(pageKey);
        }else{
          const nextPageNo=nextCategoryDepthPage(result.pageNo);
          state.categoryDepthPages[pageKey]=nextPageNo;
          tracker.stopReason='depth_page_scanned';
          nextDepthPageByCategory.set(pageKey,nextPageNo);
        }
      }
      if(roundResults.length<depthTasks.length)break;
    }

    for(const [categoryId] of nextDepthPageByCategory){
      const tracker=trackerById.get(categoryId);
      if(tracker&&tracker.stopReason==='first_page_scanned')tracker.stopReason='depth_scan_deferred_or_incomplete';
    }

    for(const tracker of categoryTrackers){
      if(tracker.stopReason==='first_page_pending')tracker.stopReason='first_page_not_scanned';
    }
    report.discovery.categoryScanElapsedMs=Date.now()-categoryScanStartedAt;
    report.discovery.paginationStopReason=paginationStopReason;
    report.discovery.categoryScan=categoryTrackers.map(tracker=>({
      categoryId:tracker.categoryId,categoryLabel:tracker.categoryLabel,
      pagesFetched:tracker.pagesFetched,scannedItems:tracker.scannedItems,
      newestAgeHours:tracker.newestAgeHours,oldestAgeHours:tracker.oldestAgeHours,
      chronologyVerified:tracker.chronologyVerified,deepPageNo:tracker.depthPageNo,
      stopReason:tracker.stopReason,coverageComplete:tracker.coverageComplete
    }));
    report.discovery.categoryCoverage={
      categoriesTotal:categoryTrackers.length,
      categoriesWithFirstPage:categoryTrackers.filter(x=>x.pagesFetched>=1).length,
      firstPageCoverageComplete:categoryTrackers.every(x=>x.pagesFetched>=1||x.stopReason==='empty_first_page'),
      depthPageRequests:depthResults.length,
      depthPagesSucceeded:depthResults.filter(x=>!x.error).length,
      categoriesPastLookback:categoryTrackers.filter(x=>x.stopReason==='seven_day_lookback_reached').length,
      categoriesExhausted:categoryTrackers.filter(x=>x.stopReason==='empty_depth_page'||x.stopReason==='empty_first_page').length,
      categoriesAtPageCap:categoryTrackers.filter(x=>x.stopReason==='max_pages_per_category_cycle').length,
      categoriesWithPageErrors:categoryTrackers.filter(x=>x.stopReason==='first_page_error'||x.stopReason==='depth_page_error').length,
      lookbackHours:CATEGORY_LOOKBACK_HOURS,
      ageDiagnosticWindowHours:CATEGORY_LOOKBACK_HOURS,
      completeLookbackCoverage:categoryTrackers.every(x=>x.coverageComplete===true),
      complete72HourCoverage:null,
      complete24HourCoverage:null
    };

    // Refresh once after the native category scan as well: the independent Filo
    // monitor may have finished another five-minute sample while this scan ran.
    report.discovery.monitorSnapshotRefreshBeforeRanking = refreshSharedMonitorSnapshotsFromMain();
    externalPublicationPosts = loadExternalPublicationPosts();
    publicationPacing = getPublicationPacingGate(state, Date.now(), externalPublicationPosts);
    report.discovery.publicationPacingBeforeRanking = publicationPacing;
    if (publicationPacing.blocked) {
      report.status = 'filo_publication_pacing_deferred';
      report.result = {
        status: report.status,
        reason: publicationPacing.reasons.join(','),
        retryAfterAt: publicationPacing.nextEligibleAt,
        retryOnNextScheduledRun: true,
        discoveryContinues: true,
        monitoringContinuesIndependently: true
      };
      return;
    }
    refreshPlatformTrendSignals();

    const cycleAt = Date.now();
    let globalSearchState = null;
    let globalSearchStateError = null;
    try {
      if (fs.existsSync(GLOBAL_SEARCH_STATE_PATH)) {
        globalSearchState = JSON.parse(fs.readFileSync(GLOBAL_SEARCH_STATE_PATH, 'utf8'));
      }
    } catch (error) {
      globalSearchStateError = String(error && error.message || error).slice(0, 180);
    }

    const globalSearchCandidates = extractFreshGlobalSearchCandidates(
      globalSearchState, cycleAt, GLOBAL_SEARCH_CANDIDATE_MAX_AGE_MS
    );
    let globalSearchMerged = 0;
    let globalSearchDuplicates = 0;
    for (const item of globalSearchCandidates) {
      if (byCode.has(item.video_code)) {
        // Prefer the native feed snapshot when both sources observed the same code.
        globalSearchDuplicates += 1;
        continue;
      }
      byCode.set(item.video_code, item);
      globalSearchMerged += 1;
    }

    report.discovery.globalSearch = {
      statePath: GLOBAL_SEARCH_STATE_PATH,
      stateAvailable: Boolean(globalSearchState),
      stateUpdatedAt: globalSearchState && globalSearchState.updatedAt || null,
      lastTrendFetchAt: globalSearchState && globalSearchState.trendsFetchedAt || null,
      cachedCandidates: globalSearchState && globalSearchState.items
        ? Object.keys(globalSearchState.items).length : 0,
      freshCandidates: globalSearchCandidates.length,
      mergedCandidates: globalSearchMerged,
      duplicatesAlreadyInNativeFeeds: globalSearchDuplicates,
      maxObservationAgeMinutes: Math.round(GLOBAL_SEARCH_CANDIDATE_MAX_AGE_MS / 60000),
      error: globalSearchStateError
    };

    const discoveredItems = [...byCode.values()];
    const currentMomentumRates = updateCandidateMomentum(state, discoveredItems, cycleAt);
    report.discovery.catalog24h = update24HourCandidateCatalog(state, discoveredItems, cycleAt);
    report.discovery.catalog24h.coverageComplete = Boolean(
      report.discovery.categoryCoverage &&
      report.discovery.categoryCoverage.completeLookbackCoverage === true
    );
    report.discovery.feedGateSignals = summarizeFeedGateSignals(discoveredItems, state);
    report.discovery.feedAgeDiagnostics = summarizeFeedAgeDiagnostics(
      discoveredItems, cycleAt, CATEGORY_LOOKBACK_HOURS
    );
    const feedCandidates = discoveredItems.filter(item => feedCandidateEligible(item, state));
    report.discovery.eligibleFeedItems = feedCandidates.length;
    const withinSevenDays = feedCandidates.filter(item => isWithinFiloLookback(item, cycleAt));
    const trendBackfillCandidates = feedCandidates.filter(item =>
      !isWithinFiloLookback(item, cycleAt) && isWithinFiloTrendBackfillWindow(item, cycleAt)
    );
    const automaticReviewWindow = [...withinSevenDays, ...trendBackfillCandidates];
    const unknownPublicationDate = feedCandidates.filter(item =>
      !reliableFeedAgeBounds(item, cycleAt) && !hasFutureFeedDate(item, cycleAt)
    ).length;
    report.discovery.sevenDayWindow = {
      lookbackHours: CATEGORY_LOOKBACK_HOURS,
      candidatesBeforeDateGate: feedCandidates.length,
      candidatesWithinWindow: withinSevenDays.length,
      candidatesOutsideWindow: Math.max(0, feedCandidates.length - withinSevenDays.length - trendBackfillCandidates.length - unknownPublicationDate),
      candidatesWithUnknownDate: unknownPublicationDate,
      unknownAndOutsideWindowExcludedFromPublication: true
    };
    report.discovery.trendBackfillWindow = {
      lookbackHours: CATEGORY_TREND_BACKFILL_HOURS,
      candidatesAddedForCurrentPopularity: trendBackfillCandidates.length,
      minimumCurrentPlaysOrViews: MIN_TREND_FALLBACK_VIEW_COUNT,
      finalFallbackRequiresFreshTrendSignal: true,
      publicationStillRequiresNativeDetailAndPermissionRecheck: true
    };

    const ranked = rankCandidatesByMomentum(
      automaticReviewWindow, state, cycleAt, platformTopicWeights, currentMomentumRates
    );
    const accelerationQualified = ranked.filter(entry =>
      entry.recencyMomentumEvidence && entry.recencyMomentumEvidence.passed
    );
    // Current measured candidates go first, then current permission-hint candidates,
    // then a bounded recent-reserve probe. Every reserve candidate still goes through
    // authoritative live detail permission checks and the immediate pre-submit recheck.
    const { permissionHintFallback, candidatesForDetailCheck: currentDetailQueue } =
      buildCandidateDetailCheckQueue(ranked, accelerationQualified);
    const nativeCandidateReserve = buildNativeCandidateReserve(state, ranked, cycleAt);
    const persistedReserveCandidates = buildPersistedReserveFallbackCandidates(
      nativeCandidateReserve, cycleAt, MAX_PERSISTED_RESERVE_DETAIL_CHECKS, state
    );
    const detailQueueSeen = new Set(currentDetailQueue.map(entry =>
      String(entry && entry.item && entry.item.video_code || '')
    ));
    const persistedDetailQueue = persistedReserveCandidates.filter(entry => {
      const code = String(entry && entry.item && entry.item.video_code || '');
      if (!code || detailQueueSeen.has(code)) return false;
      detailQueueSeen.add(code);
      return true;
    });
    const permissionHintMetricProbeQueue = buildPermissionHintMetricProbeQueue(
      ranked,
      [...currentDetailQueue, ...persistedDetailQueue],
      state,
      cycleAt,
      MAX_PERMISSION_HINT_METRIC_PROBES
    );
    const noMetricsFallbackQueue = buildNoMetricsFallbackQueue(
      ranked,
      [...currentDetailQueue, ...persistedDetailQueue, ...permissionHintMetricProbeQueue],
      state,
      cycleAt,
      MAX_NO_METRICS_FALLBACK_CANDIDATES
    );
    const topicDiversityFallbackQueue = buildTopicDiversityFallbackQueue(
      ranked,
      [...currentDetailQueue, ...persistedDetailQueue, ...permissionHintMetricProbeQueue, ...noMetricsFallbackQueue],
      state,
      cycleAt,
      MAX_TOPIC_DIVERSITY_PROBE_CANDIDATES
    );
    const recentFreshnessFallbackQueue = buildRecentFreshnessFallbackQueue(
      ranked,
      [...currentDetailQueue, ...persistedDetailQueue, ...permissionHintMetricProbeQueue,
        ...noMetricsFallbackQueue, ...topicDiversityFallbackQueue],
      state,
      cycleAt,
      MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES
    );
    const lastResortNativeQueue = NATIVE_LAST_RESORT_FALLBACK
      ? buildLastResortNativeFallbackQueue(ranked, cycleAt, state)
      : [];
    const standardCandidateQueue = [
      // Qualified measured momentum remains first. The diversity exploration lane
      // then probes underrepresented fresh topics before repeated-category fallbacks.
      ...accelerationQualified,
      ...topicDiversityFallbackQueue,
      ...currentDetailQueue,
      ...persistedDetailQueue,
      ...permissionHintMetricProbeQueue,
      ...noMetricsFallbackQueue,
      ...recentFreshnessFallbackQueue
    ];
    const unstratifiedCandidateQueue = NATIVE_LAST_RESORT_FALLBACK
      ? lastResortNativeQueue
      : standardCandidateQueue;
    let audienceProfile = null;
    try {
      const profilePath = path.join(__dirname, '..', 'state', 'filo-account-performance-profile.json');
      if (fs.existsSync(profilePath)) {
        audienceProfile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
      }
    } catch {
      // A missing or malformed audience profile must never block the native publisher.
      audienceProfile = null;
    }
    const audienceStrategy = orderCandidatesForAudienceStrategy(
      unstratifiedCandidateQueue, state, audienceProfile, cycleAt
    );
    report.discovery.audienceStrategy = audienceStrategy.summary;
    const candidatesForDetailCheck = audienceStrategy.candidates
      .filter((entry, index, all) => {
        const code = String(entry && entry.item && entry.item.video_code || '');
        return code && all.findIndex(other =>
          String(other && other.item && other.item.video_code || '') === code
        ) === index;
      }).slice(0, MAX_DETAIL_CHECKS);
    report.discovery.persistedReserveFallbackCandidates = persistedDetailQueue.length;
    report.discovery.permissionHintMetricProbeCandidates = permissionHintMetricProbeQueue.length;
    report.discovery.noMetricsFallbackCandidates = noMetricsFallbackQueue.length;
    report.discovery.topicDiversityFallbackCandidates = topicDiversityFallbackQueue.length;
    report.discovery.recentFreshnessFallbackCandidates = recentFreshnessFallbackQueue.length;
    report.discovery.recentFreshnessFallbackMaximum = MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES;
    report.discovery.recentFreshnessFallbackMaxAgeHours = CATEGORY_LOOKBACK_HOURS;
    report.discovery.topRecentFreshnessFallback = recentFreshnessFallbackQueue.slice(0, 8).map(entry => ({
      code: String(entry.item.video_code),
      title: String(entry.item.title || '').slice(0, 160),
      topic: entry.externalTopicKey,
      recentTopicCount: entry.recentTopicCount,
      freshnessScore: entry.freshnessScore,
      ageHours: entry.ageHours,
      feedHintScore: entry.feedHintScore
    }));
    report.discovery.topicDiversityFallbackMaximum = MAX_TOPIC_DIVERSITY_PROBE_CANDIDATES;
    report.discovery.topicDiversityFallbackMaxAgeHours = TOPIC_DIVERSITY_PROBE_MAX_AGE_HOURS;
    report.discovery.topicDiversityFallbackTop = topicDiversityFallbackQueue.slice(0, 8).map(entry => ({
      code: String(entry.item.video_code),
      title: String(entry.item.title || '').slice(0, 160),
      topic: entry.externalTopicKey,
      recentTopicCount: entry.recentTopicCount,
      trendScore: Math.max(num(entry.externalTopicTrendScore, 0), num(entry.topicDemandScore, 0)),
      ageHours: entry.ageHours,
      metricEvidence: topicDiversityMetricEvidence(entry)
    }));
    report.discovery.noMetricsFallbackMaximum = MAX_NO_METRICS_FALLBACK_CANDIDATES;
    report.discovery.noMetricsFallbackMaximumAgeHours = NO_METRICS_FALLBACK_MAX_AGE_HOURS;
    report.discovery.lastResortNativeFallbackCandidates = lastResortNativeQueue.length;
    report.discovery.lastResortNativeFallbackEnabled = NATIVE_LAST_RESORT_FALLBACK;
    report.discovery.permissionHintMetricProbeMaximum = MAX_PERMISSION_HINT_METRIC_PROBES;
    report.discovery.topPersistedReserveFallback = persistedDetailQueue.slice(0, 5).map(entry => ({
      code: entry.item.video_code,
      title: entry.item.title,
      mode: entry.selectionMode,
      ageHours: Math.round(entry.ageHours * 100) / 100,
      velocityMetric: entry.accelerationEvidence.metric,
      velocityPerMinute: entry.accelerationEvidence.velocityPerMinute,
      absoluteEngagement: entry.absoluteEngagement || null
    }));
    report.discovery.topAbsoluteEngagementFallback = permissionHintFallback.slice(0, 10).map(entry => ({
      code: String(entry.item.video_code),
      title: String(entry.item.title || '').slice(0, 160),
      metric: entry.absoluteEngagement && entry.absoluteEngagement.metric || null,
      count: entry.absoluteEngagement && entry.absoluteEngagement.value || null,
      ageHours: entry.ageHours,
      feedTag: entry.item.feed_tag_label || entry.item.feed_tag || null
    }));
    const nativeReserveStatusCounts = nativeCandidateReserve.reduce((counts, item) => {
      counts[item.reserveStatus] = (counts[item.reserveStatus] || 0) + 1;
      return counts;
    }, {});
    report.discovery.nativeReserve = {
      candidateCount: nativeCandidateReserve.length,
      maximumRetained: MAX_CANDIDATE_RESERVE_ITEMS,
      retentionHoursWithoutFreshObservation: CANDIDATE_RESERVE_TTL_MS / 3600000,
      statusCounts: nativeReserveStatusCounts,
      topCandidates: nativeCandidateReserve.slice(0, 10).map(item => ({
        sourceCode: item.sourceCode,
        title: item.sourceTitle,
        status: item.reserveStatus,
        measuredMetric: item.measuredMetric,
        velocityPerMinute: item.velocityPerMinute,
        plays: item.playCount,
        views: item.viewCount,
        trendScore: item.externalTopicTrendScore,
        observedThisCycle: item.observedThisCycle
      }))
    };
    report.discovery.rankedCandidates = ranked.length;
    report.discovery.measuredCandidates = ranked.filter(entry => entry.hasMeasuredGrowth).length;
    report.discovery.accelerationFilter = {
      mode: 'measured_velocity_primary_absolute_engagement_fallback',
      minimumIndependentSamples: MIN_ACCELERATION_SAMPLES,
      permissionHintFallbackMaximumAgeHours: MAX_PERMISSION_HINT_FALLBACK_AGE_HOURS,
      trendBackfillMaximumAgeHours: CATEGORY_TREND_BACKFILL_HOURS,
      permissionHintFallbackMaximumCandidates: MAX_PERMISSION_HINT_FALLBACK_CANDIDATES,
      permissionHintFallbackRequiresCurrentNumericCounter: true,
      absoluteEngagementFallbackMetricPriority: ['plays', 'views', 'shares', 'likes'],
      absoluteEngagementFallbackRequiresTrendSignal: false,
      absoluteEngagementFallbackIsNotMeasuredVelocity: true,
      absoluteEngagementFallbackStillRequiresLivePermissionAndFinalRecheck: true,
      positiveFeedPermissionHintRequired: false,
      minimumVelocityPerMinuteByAge: {
        fresh_24h: MIN_MEASURED_VELOCITY_PER_MINUTE,
        '24_to_72h': MIN_MEASURED_VELOCITY_PER_MINUTE,
        older_than_72h: MIN_STALE_MEASURED_VELOCITY_PER_MINUTE,
        unknown_age: 0.12,
        shares_all_ages: MIN_SHARES_VELOCITY_PER_MINUTE
      },
      positiveAccelerationRequiredBeyond24Hours: false,
      accelerationIsRankingBonusOnly: true,
      permissionHintMetricProbeCandidates: permissionHintMetricProbeQueue.length,
      permissionHintMetricProbeIsPublishAuthorization: false,
      noMetricsFallbackEnabled: true,
      noMetricsFallbackRequiresAllFourCountersUnavailable: true,
      noMetricsFallbackMaximumAgeHours: NO_METRICS_FALLBACK_MAX_AGE_HOURS,
      noMetricsFallbackStillRequiresLiveFiloPermission: true,
      recentFreshnessFallbackEnabled: true,
      recentFreshnessFallbackMaximumCandidates: MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES,
      recentFreshnessFallbackMaximumAgeHours: CATEGORY_LOOKBACK_HOURS,
      recentFreshnessFallbackRequiresLiveFiloPermission: true,
      recentFreshnessFallbackFeedPermissionHintRequired: false,
      recentFreshnessFallbackIsNotPublicationAuthorization: true,
      candidatesEvaluated: ranked.length,
      viralOpportunityThresholdsPerMinute: {
        emerging: VIRAL_EMERGING_VELOCITY_PER_MINUTE,
        strong: VIRAL_STRONG_VELOCITY_PER_MINUTE,
        breakout: VIRAL_BREAKOUT_VELOCITY_PER_MINUTE
      },
      viralOpportunityCounts: {
        earlySignal: ranked.filter(entry => entry.viralOpportunity && entry.viralOpportunity.tier === 0).length,
        emerging: ranked.filter(entry => entry.viralOpportunity && entry.viralOpportunity.tier === 1).length,
        strong: ranked.filter(entry => entry.viralOpportunity && entry.viralOpportunity.tier === 2).length,
        breakout: ranked.filter(entry => entry.viralOpportunity && entry.viralOpportunity.tier === 3).length,
        unmeasured: ranked.filter(entry => !entry.viralOpportunity || entry.viralOpportunity.tier < 0).length
      },
      topViralOpportunities: ranked
        .filter(entry => entry.viralOpportunity && entry.viralOpportunity.tier >= 0)
        .slice(0, 10)
        .map(entry => ({
          code: String(entry.item.video_code),
          title: String(entry.item.title || '').slice(0, 160),
          level: entry.viralOpportunity.level,
          metric: entry.viralOpportunity.metric,
          velocityPerMinute: entry.viralOpportunity.velocityPerMinute,
          accelerationPerMinute: entry.viralOpportunity.accelerationPerMinute,
          score: entry.viralOpportunity.score,
          sampleCount: entry.viralOpportunity.sampleCount
        })),
      candidatesBelowMinimumVelocity: ranked.filter(entry =>
        entry.recencyMomentumEvidence.reason === 'age_adjusted_velocity_below_minimum'
      ).length,
      candidatesFailingPositiveAccelerationForOlderContent: ranked.filter(entry =>
        entry.recencyMomentumEvidence.reason === 'positive_acceleration_required_for_older_or_unknown_content'
      ).length,
      candidatesByAgeBand: {
        fresh_24h: ranked.filter(entry => entry.recencyMomentumEvidence.ageBand === 'fresh_24h').length,
        age_24_to_72h: ranked.filter(entry => entry.recencyMomentumEvidence.ageBand === '24_to_72h').length,
        older_than_72h: ranked.filter(entry => entry.recencyMomentumEvidence.ageBand === 'older_than_72h').length,
        unknown_age: ranked.filter(entry => entry.recencyMomentumEvidence.ageBand === 'unknown_age').length
      },
      candidatesWithMeasuredGrowth: ranked.filter(entry => entry.hasMeasuredGrowth).length,
      candidatesPassingVelocityGate: accelerationQualified.length,
      candidatesWithZeroPlayCounterStalled: ranked.filter(entry =>
        entry.playCounterZeroStalled === true
      ).length,
      candidatesUsingZeroPlayViewFallback: accelerationQualified.filter(entry =>
        entry.accelerationEvidence.metric === 'views' && entry.playCounterZeroStalled === true
      ).length,
      candidatesWithInsufficientSamples: ranked.filter(entry =>
        isInsufficientAccelerationSampleReason(entry.accelerationEvidence.reason)
      ).length,
      candidatesWithPositiveVelocityButNoPositiveAcceleration: ranked.filter(entry =>
        ['positive_play_velocity_without_acceleration',
          'positive_view_velocity_without_acceleration',
          'positive_view_velocity_zero_play_counter_stalled'].includes(
          entry.accelerationEvidence.reason
        )
      ).length,
      accelerationQualifiedCandidates: accelerationQualified.length,
      permissionHintFallbackCandidates: permissionHintFallback.length,
      cumulativeOnlyFallbackExcluded: ranked.filter(entry =>
        ['cumulative_play_fallback', 'cumulative_view_fallback', 'freshness_fallback'].includes(
          entry.selectionMode
        )
      ).length,
      fallbackToCumulativeCountsAllowedForDetailCheck: true,
      fallbackToCumulativeCountsAloneGrantsPublication: false
    };
    report.discovery.accelerationQualifiedCandidates = accelerationQualified.length;
    report.discovery.permissionHintFallbackCandidates = permissionHintFallback.length;
    report.discovery.selectionFallbackUsed = !accelerationQualified.length &&
      (permissionHintFallback.length > 0 || persistedDetailQueue.length > 0 ||
       noMetricsFallbackQueue.length > 0 || topicDiversityFallbackQueue.length > 0 ||
       recentFreshnessFallbackQueue.length > 0);
    report.discovery.selectionMode = accelerationQualified.length
      ? 'measured_velocity'
      : topicDiversityFallbackQueue.length
        ? 'topic_diversity_trend_exploration'
        : permissionHintFallback.length
          ? 'explicit_republish_permission_hint_after_metric_stall'
          : persistedDetailQueue.length
            ? 'persisted_recent_candidate_reserve_revalidation'
            : noMetricsFallbackQueue.length
              ? 'no_metrics_freshness_trend_fallback'
              : recentFreshnessFallbackQueue.length
                ? 'recent_freshness_permission_probe'
                : 'no_publish_candidate';
    report.discovery.topNoMetricsFallback = noMetricsFallbackQueue.slice(0, 8).map(entry => ({
      code: String(entry.item.video_code),
      title: String(entry.item.title || '').slice(0, 160),
      ageHours: entry.ageHours,
      externalTopicTrendScore: entry.externalTopicTrendScore,
      topicDemandScore: entry.topicDemandScore,
      freshnessScore: entry.freshnessScore,
      rankingScore: entry.rankingScore
    }));
    report.discovery.topPermissionHintFallback = permissionHintFallback.slice(0, 10).map(entry => ({
      code: String(entry.item.video_code),
      title: String(entry.item.title || '').slice(0, 160),
      feedCanRepublishHint: isFlag(entry.item.can_republish),
      currentPlayCounterAvailable: entry.playMetric.available === true,
      currentViewCounterAvailable: entry.viewMetric.available === true,
      currentShareCounterAvailable: entry.shareMetric.available === true,
      currentLikeCounterAvailable: entry.likeMetric.available === true,
      currentCommentCounterAvailable: entry.commentMetric.available === true,
      detailProbeOnly: entry.detailProbeOnly === true,
      cumulativeShares: entry.shareMetric.value,
      cumulativeLikes: entry.likeMetric.value,
      cumulativeComments: entry.commentMetric.value,
      ageHours: entry.ageHours,
      feedTag: entry.item.feed_tag_label || entry.item.feed_tag || null
    }));
    report.discovery.topMomentum = ranked.slice(0, 5).map(entry => ({
      code: String(entry.item.video_code),
      selectionMode: entry.selectionMode,
      growthGatePassed: entry.growthGatePassed === true,
      recencyMomentumEvidence: entry.recencyMomentumEvidence,
      accelerationBonusActive: entry.hasPositiveAcceleration,
      accelerationEvidence: entry.accelerationEvidence,
      playCounterZeroStalled: entry.playCounterZeroStalled === true,
      feedHintScore: entry.feedHintScore,
      cumulativePlays: entry.playMetric.value,
      cumulativeViews: entry.viewMetric.value,
      cumulativeShares: entry.shareMetric.value,
      cumulativeLikes: entry.likeMetric.value,
      cumulativeComments: entry.commentMetric.value,
      rankingMetric: entry.rankingMetric,
      hasPlayCounter: entry.momentum.playCounterPresent === true,
      playsPerMinute: entry.momentum.playsPerMinute,
      playAccelerationPerMinute: entry.momentum.playsAccelerationPerMinute || 0,
      viewsPerMinute: entry.momentum.viewsPerMinute,
      viewAccelerationPerMinute: entry.momentum.viewsAccelerationPerMinute ?? entry.momentum.accelerationPerMinute ?? 0,
      commentsPerMinute: entry.momentum.commentsPerMinute,
      commentsAccelerationPerMinute: entry.momentum.commentsAccelerationPerMinute || 0,
      audienceFit: entry.audienceFit,
      feedTag: entry.item.feed_tag || null,
      feedTagLabel: entry.item.feed_tag_label || null,
      topicLabel: entry.topicLabel,
      topicDemandScore: entry.topicDemandScore,
      externalTopicKey: entry.externalTopicKey,
      externalTopicTrendScore: entry.externalTopicTrendScore,
      topicCandidateCount: entry.topicCandidateCount,
      topicGrowingCandidateCount: entry.topicGrowingCandidateCount,
      durationPreferenceScore: entry.durationPreferenceScore,
      momentumScore: Math.round(entry.momentumScore * 100) / 100,
      rankingScore: entry.rankingScore,
      ageHours: entry.ageHours
    }));
    report.discovery.topVelocityQualified = accelerationQualified.slice(0, 10).map(entry => ({
      code: String(entry.item.video_code),
      title: String(entry.item.title || '').slice(0, 160),
      metric: entry.accelerationEvidence.metric,
      playCounterZeroStalled: entry.playCounterZeroStalled === true,
      fallbackReason: entry.accelerationEvidence.fallbackReason || null,
      velocityPerMinute: entry.accelerationEvidence.velocityPerMinute,
      accelerationPerMinute: entry.accelerationEvidence.accelerationPerMinute,
      recencyMomentumEvidence: entry.recencyMomentumEvidence,
      sampleCount: entry.accelerationEvidence.sampleCount,
      ageHours: entry.ageHours,
      category: entry.item.feed_tag_label || entry.item.feed_tag || null
    }));
    report.discovery.topicDemandSummary = [...new Map(ranked.map(entry => [entry.topicKey, {
      topicKey: entry.topicKey,
      topicLabel: entry.topicLabel,
      externalTopicKey: entry.externalTopicKey,
      externalTopicTrendScore: entry.externalTopicTrendScore,
      demandScore: entry.topicDemandScore,
      candidateCount: entry.topicCandidateCount,
      growingCandidateCount: entry.topicGrowingCandidateCount,
      averageVelocity: entry.topicAverageVelocity,
      averageAcceleration: entry.topicAverageAcceleration
    }])).values()]
      .sort((a, b) => b.demandScore - a.demandScore || b.candidateCount - a.candidateCount)
      .slice(0, 12);
    const quotaCheckAt = Date.parse(report.createdAt);
    const activeAccountQuotaCooldown = getAccountRepublishQuotaCooldown(state, quotaCheckAt);
    const legacy403ProbeCode = activeAccountQuotaCooldown || !accelerationQualified.length
      ? null
      : releaseOneLegacy403CacheForAccountQuotaProbe(state, accelerationQualified, quotaCheckAt);
    report.discovery.legacy403QuotaProbeTriggered = Boolean(legacy403ProbeCode);
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');

    if (!ranked.length && !persistedDetailQueue.length) {
      report.status = feedCandidates.length ? 'no_recent_feed_candidates' : 'no_feed_candidates_after_safety_filters';
      report.result = {
        status: report.status,
        reason: feedCandidates.length
          ? 'no_candidate_has_reliable_age_inside_72_hours_or_eligible_unknown_age_for_measured_momentum'
          : 'all_discovered_items_failed_code_deduplication_or_content_safety_prefilters',
        retryOnNextScheduledRun: true
      };
      return;
    }

    if (activeAccountQuotaCooldown) {
      report.discovery.globalGateBlock = 'filo_account_republish_quota_cooldown';
      report.discovery.globalGateRetryAfterAt = activeAccountQuotaCooldown.retryAfterAt;
      report.status = 'filo_global_publish_gate_blocked';
      report.result = {
        status: report.status,
        reason: 'Filo reported the account repost quota is exhausted; fresh feed discovery and momentum sampling continue, but detail and publish requests are deferred during the cooldown',
        retryAfterAt: activeAccountQuotaCooldown.retryAfterAt,
        retryOnNextScheduledRun: true,
        discoveryContinues: true
      };
      return;
    }

    if (!candidatesForDetailCheck.length) {
      report.status = 'no_candidate_passed_measured_velocity_gate';
      report.result = {
        status: report.status,
        reason: `No measured-velocity, qualified cumulative-engagement, missing-metrics, trend-diversity, persisted-reserve, or bounded recent-freshness candidate was eligible for a live-detail recheck. The recent-freshness lane is capped at ${MAX_RECENT_FRESHNESS_FALLBACK_CANDIDATES} and seven days; every candidate still requires authoritative live permission, audio/monetization, safety, editorial, and final pre-submit checks.`,
        retryOnNextScheduledRun: true,
        discoveryContinues: true
      };
      return;
    }

    // The full discovery/ranking pass was done only after the cooldown. Recheck
    // account-wide activity once more before the live detail-check queue is used.
    externalPublicationPosts = loadExternalPublicationPosts();
    publicationPacing = getPublicationPacingGate(state, Date.now(), externalPublicationPosts);
    report.discovery.publicationPacingBeforeDetailCheck = publicationPacing;
    if (publicationPacing.blocked) {
      report.status = 'filo_publication_pacing_deferred';
      report.result = {
        status: report.status,
        reason: publicationPacing.reasons.join(','),
        retryAfterAt: publicationPacing.nextEligibleAt,
        retryOnNextScheduledRun: true,
        discoveryContinues: true,
        monitoringContinuesIndependently: true,
        internalOperationCaps: 'disabled'
      };
      return;
    }

    let selected = null;
    let result = null;
    const checked = [];
    const filoRejections = [];
    for (const entry of candidatesForDetailCheck.slice(0, MAX_DETAIL_CHECKS)) {
      const code = entry.item.video_code;
      const cachedAccessRejection = getCachedDetailAccessRejection(state,code,Date.parse(report.createdAt));
      if(cachedAccessRejection){
        checked.push({
          code,sourceTitle:String(entry.item.title||'').slice(0,180),
          feedTag:entry.item.feed_tag||null,detailFetchError:'republish_detail_forbidden_403',
          gate:'republish_detail_access_denied_403_cached',
          retryAfterAt:cachedAccessRejection.retryAfterAt
        });
        continue;
      }
      let detail = null;
      let detailFetchError = null;
      try {
        detail = await getRepublishDetail(page, code);
      } catch (error) {
        detailFetchError = String(error && error.message || error).slice(0, 180);
      }
      const check = {
        code, rankingMetric: entry.rankingMetric, selectionMode: entry.selectionMode,
        playsPerMinute: entry.momentum.playsPerMinute, viewsPerMinute: entry.momentum.viewsPerMinute,
        ageHours: entry.ageHours,
        sourceTitle: String(detail && detail.video && detail.video.title || entry.item.title || '').slice(0, 180),
        feedTag: entry.item.feed_tag || null, detailFetchError, gate: null
      };
      if (!detail && detailFetchError && isAccountRepublishQuotaMessage(detailFetchError)) {
        const cooldown = setAccountRepublishQuotaCooldown(state, Date.parse(report.createdAt));
        check.gate = 'filo_account_republish_quota_reached';
        check.detailFetchDisposition = 'global_account_quota_block';
        check.retryAfterAt = cooldown && cooldown.retryAfterAt || null;
        checked.push(check);
        report.discovery.globalGateBlock = 'filo_account_republish_quota_reached';
        report.discovery.globalGateRetryAfterAt = check.retryAfterAt;
        break;
      }
      if(!detail&&detailFetchError&&detailFetchError.startsWith('republish_detail_forbidden_403')){
        const retryAt=Date.parse(report.createdAt)+6*60*60*1000;
        cacheCandidateRejection(state,code,entry.item,'detail_fetch:forbidden_403',Date.parse(report.createdAt),6*60*60*1000);
        check.gate='republish_detail_access_denied_403';
        check.detailFetchDisposition='candidate_specific_forbidden';
        check.retryAfterAt=new Date(retryAt).toISOString();
        checked.push(check);
        continue;
      }
      if(!detail&&detailFetchError==='republish_detail_session_expired_401'){
        check.gate='filo_session_expired_401';
        check.detailFetchDisposition='global_session_failure';
        checked.push(check);
        report.discovery.globalGateBlock='filo_session_expired_401';
        break;
      }
      if (detail && detail.video) {
        const cachedRejection = getCachedCandidateRejection(state, code, detail.video, Date.parse(report.createdAt));
        if (cachedRejection) {
          check.gate = 'cached_candidate_rejection';
          check.cachedReason = cachedRejection.reason;
          check.retryAfterAt = cachedRejection.retryAfterAt;
          checked.push(check);
          continue;
        }
      }
      const gate = detail ? detailGate(detail.root, detail.video) : { eligible: false, reason: detailFetchError ? 'republish_detail_fetch_failed' : 'republish_detail_unavailable' };
      check.gate = gate.reason;
      checked.push(check);
      if (!gate.eligible) {
        const globalBlockReasons = new Set([
          'filo_republish_route_not_allowed',
          'filo_upload_temporarily_stopped',
          'filo_daily_upload_limit_reached',
          'filo_session_expired_401'
        ]);
        if (globalBlockReasons.has(gate.reason)) {
          report.discovery.globalGateBlock = gate.reason;
          break;
        }
        if (detail && detail.video && gate.reason !== 'republish_detail_missing') {
          cacheCandidateRejection(
            state, code, detail.video, 'detail_gate:' + gate.reason,
            Date.parse(report.createdAt), 60 * 60 * 1000
          );
          if (!Array.isArray(report.discovery.detailGateRejections)) report.discovery.detailGateRejections = [];
          report.discovery.detailGateRejections.push({ code, reason: gate.reason });
        }
        continue;
      }

      let effectiveEntry = entry;
      if (entry.detailProbeOnly === true) {
        const detailMetricsItem = normalizeVideoFeedItem({
          ...(detail.root && typeof detail.root === 'object' ? detail.root : {}),
          ...(detail.video && typeof detail.video === 'object' ? detail.video : {}),
          video_code: code,
          create_date: entry.item.create_date,
          styled_create_date: entry.item.styled_create_date
        });
        delete detailMetricsItem.sourceObservationAt;
        const detailRates = updateCandidateMomentum(state, [detailMetricsItem], cycleAt);
        const detailRank = rankCandidatesByMomentum(
          [detailMetricsItem], state, cycleAt, platformTopicWeights, detailRates
        )[0] || null;
        const detailCounters = {
          playMetric: candidateMetricSnapshot(detailMetricsItem, ['play_count', 'plays', 'playCount']),
          viewMetric: candidateMetricSnapshot(detailMetricsItem, ['visit_count', 'view_count', 'views', 'visits']),
          shareMetric: candidateMetricSnapshot(detailMetricsItem, ['share_count', 'shareCount', 'shares_count', 'sharesCount', 'forward_count', 'forwardCount', 'forwards']),
          likeMetric: candidateMetricSnapshot(detailMetricsItem, ['favorite_count', 'favoriteCount', 'favorites_count', 'favoritesCount', 'like_count', 'likeCount', 'likes_count', 'likesCount', 'favorites', 'likes']),
          commentMetric: candidateMetricSnapshot(detailMetricsItem, ['comment_count', 'commentCount', 'comments_count', 'commentsCount', 'total_comments', 'totalComments', 'comments'])
        };
        const detailMetricsUnavailable = areAllEngagementMetricsUnavailable(detailCounters);
        const detailAbsoluteEngagement = qualifiedAbsoluteEngagementSnapshot({
          ...detailCounters,
          ageHours: entry.ageHours,
          playCounterZeroStalled: entry.playCounterZeroStalled === true
        });
        const detailVelocityPassed = Boolean(
          detailRank && detailRank.recencyMomentumEvidence &&
          detailRank.recencyMomentumEvidence.passed === true
        );
        const noMetricsDetailFallbackPassed = isNoMetricsFallbackDetailAllowed(entry, detailCounters);
        const topicDiversityDetailFallbackPassed = isTopicDiversityFallbackDetailAllowed(entry, detailCounters);
        const recentFreshnessDetailFallbackPassed = isRecentFreshnessFallbackDetailAllowed(entry, cycleAt);
        if (!detailVelocityPassed && !detailAbsoluteEngagement &&
            !noMetricsDetailFallbackPassed && !topicDiversityDetailFallbackPassed &&
            !recentFreshnessDetailFallbackPassed) {
          check.gate = 'creator_permission_confirmed_waiting_for_velocity_or_engagement';
          check.detailProbeOnly = true;
          check.detailMetricsUnavailable = detailMetricsUnavailable;
          check.detailMetricAvailability = {
            plays: detailCounters.playMetric.available,
            views: detailCounters.viewMetric.available,
            shares: detailCounters.shareMetric.available,
            likes: detailCounters.likeMetric.available,
            comments: detailCounters.commentMetric.available
          };
          check.detailMetricSamples = {
            plays: detailRates[code] && detailRates[code].playsSampleCount || 0,
            views: detailRates[code] && detailRates[code].viewsSampleCount || 0,
            shares: detailRates[code] && detailRates[code].sharesSampleCount || 0,
            likes: detailRates[code] && detailRates[code].likesSampleCount || 0,
            comments: detailRates[code] && detailRates[code].commentsSampleCount || 0
          };
          continue;
        }
        effectiveEntry = detailVelocityPassed ? {
          ...detailRank,
          detailProbeOnly: false,
          noMetricsFallback: false,
          selectionMode: 'measured_velocity_after_detail_metric_enrichment'
        } : detailAbsoluteEngagement ? {
          ...(detailRank || entry),
          item: detailMetricsItem,
          detailProbeOnly: false,
          noMetricsFallback: false,
          selectionMode: 'absolute_engagement_fallback_after_detail_permission',
          rankingMetric: detailAbsoluteEngagement.metric,
          absoluteEngagement: detailAbsoluteEngagement
        } : topicDiversityDetailFallbackPassed ? {
          ...(detailRank || entry),
          item: detailMetricsItem,
          detailProbeOnly: false,
          topicDiversityFallback: true,
          noMetricsFallback: detailMetricsUnavailable,
          selectionMode: 'topic_diversity_trend_fallback_after_detail_permission',
          rankingMetric: 'trend_and_freshness'
        } : noMetricsDetailFallbackPassed ? {
          ...(detailRank || entry),
          item: detailMetricsItem,
          detailProbeOnly: false,
          noMetricsFallback: true,
          selectionMode: 'freshness_trend_fallback_after_detail_permission',
          rankingMetric: 'freshness_trend'
        } : {
          ...(detailRank || entry),
          item: detailMetricsItem,
          detailProbeOnly: false,
          recentFreshnessFallback: true,
          noMetricsFallback: detailMetricsUnavailable,
          selectionMode: 'recent_freshness_fallback_after_detail_permission',
          rankingMetric: 'freshness'
        };
        check.topicDiversityFallback = topicDiversityDetailFallbackPassed;
        check.selectionMode = effectiveEntry.selectionMode;
        check.rankingMetric = effectiveEntry.rankingMetric;
        check.detailMetricEnriched = true;
        check.detailMetricsUnavailable = detailMetricsUnavailable;
        check.noMetricsFallback = noMetricsDetailFallbackPassed;
        check.recentFreshnessFallback = recentFreshnessDetailFallbackPassed;
        check.detailMetricAvailability = {
          plays: detailCounters.playMetric.available,
          views: detailCounters.viewMetric.available,
          shares: detailCounters.shareMetric.available,
          likes: detailCounters.likeMetric.available
        };
        check.absoluteEngagement = detailAbsoluteEngagement;
        check.recencyMomentumEvidence = effectiveEntry.recencyMomentumEvidence || null;
      }
      let candidateMetadata;
      try {
        candidateMetadata = createRepostMetadata(detail.video, code);
      } catch (error) {
        check.gate = 'metadata_not_compliant';
        check.metadataError = String(error && error.message || error).slice(0, 160);
        cacheCandidateRejection(state,code,detail.video,check.metadataError,Date.parse(report.createdAt));
        continue;
      }

      const duplicateTopic = candidateDuplicateMatch(
        state, detail.video.title, candidateMetadata.title, Date.parse(report.createdAt)
      );
      if (duplicateTopic.duplicate) {
        check.gate = duplicateTopic.reason === 'exact_title_already_used'
          ? 'exact_title_already_used' : 'recent_topic_duplicate';
        check.duplicateTopic = duplicateTopic;
        report.discovery.duplicateTopicsSkipped.push({
          sourceCode: code,
          title: candidateMetadata.title,
          matchedTitle: duplicateTopic.matchedTitle,
          matchedSourceCode: duplicateTopic.matchedSourceCode
        });
        continue;
      }

      const candidate = {
        ...effectiveEntry.item,
        editorialScore: effectiveEntry.rankingScore,
        scoreDetails: effectiveEntry.momentum,
        momentum: effectiveEntry.momentum,
        rankingMetric: effectiveEntry.rankingMetric,
        selectionMode: effectiveEntry.selectionMode,
        topicSelectionLane: entry.topicSelectionLane || effectiveEntry.topicSelectionLane || null,
        topicSelectionTopic: entry.topicSelectionTopic || effectiveEntry.topicSelectionTopic || null,
        audienceStrategyVersion: entry.audienceStrategyVersion || effectiveEntry.audienceStrategyVersion || null,
        audienceFit: effectiveEntry.audienceFit,
        ageHours: effectiveEntry.ageHours,
        detail
      };
      let attemptResult;
      try {
        attemptResult = await prepareAndPublish(page, candidate, candidate.detail, report, async () => {
          const latestDetail = await getRepublishDetail(page, candidate.video_code).catch(() => null);
          const latestGate = latestDetail
            ? detailGate(latestDetail.root, latestDetail.video)
            : { eligible: false, reason: 'republish_detail_unavailable_before_submission' };
          if (!latestGate.eligible) {
            throw new Error('filo_permission_gate_changed_before_submission:' + latestGate.reason);
          }

          // A separate licensed-upload lane may finish during this discovery pass.
          // Refresh its ledger immediately before submit and never use an expired slot.
          const submitLedgerRefresh = refreshSharedMonitorSnapshotsFromMain(['state/filo-published.json']);
          report.discovery.submitLedgerRefresh = submitLedgerRefresh;
          const submitPacingGate = getPublicationPacingGate(
            state, Date.now(), loadExternalPublicationPosts()
          );
          if (submitPacingGate.blocked) {
            throw new Error(
              'filo_publication_pacing_changed_before_submission:' +
              submitPacingGate.reasons.join(',') + ':' + submitPacingGate.nextEligibleAt
            );
          }

          const latestMetadata = createRepostMetadata(latestDetail.video, candidate.video_code);
          const selectedMetadata = createRepostMetadata(candidate.detail.video, candidate.video_code);
          if (normalizeComparable(latestMetadata.title) !== normalizeComparable(selectedMetadata.title) ||
              normalizeComparable(latestMetadata.description) !== normalizeComparable(selectedMetadata.description)) {
            throw new Error('source_metadata_changed_before_submission');
          }
        });
      } catch (error) {
        const reason = String(error && error.message || error).slice(0, 220);
        check.publishError = reason;
        if (reason.startsWith('filo_publication_pacing_changed_before_submission:')) {
          const parts = reason.split(':');
          report.status = 'filo_publication_pacing_deferred';
          report.discovery.publicationPacingBeforeSubmission = {
            blocked: true,
            reasons: parts[1] ? parts[1].split(',') : ['shared_account_publication_gate_changed'],
            nextEligibleAt: parts[2] || null,
            detectedAt: new Date().toISOString()
          };
          report.result = {
            status: report.status,
            reason: report.discovery.publicationPacingBeforeSubmission.reasons.join(','),
            retryAfterAt: report.discovery.publicationPacingBeforeSubmission.nextEligibleAt,
            retryOnNextScheduledRun: true,
            discoveryContinues: true,
            monitoringContinuesIndependently: true,
            submitWasBlockedBeforeNetworkRequest: true
          };
          return;
        }
        const retryGate = candidateRetryGateForPublishError(reason);
        if (retryGate) {
          check.gate = retryGate;
          check.retryOnNextScheduledRun = true;
          // Continue the candidate loop. A failed metadata control must not hold
          // the Filo cycle or prevent another compliant video from using the slot.
          continue;
        }
        throw error;
      }

      if (attemptResult && attemptResult.status === 'blocked_before_filo_submission') {
        // Treat a pre-submit audience-flag/body-format mismatch as a candidate-level
        // skip. Never submit unsafe flags, but do not terminate the 40-minute minimum publication cycle:
        // continue immediately to the next eligible source while preserving cadence.
        check.publishAttempt = 'blocked_before_submission_candidate_skipped';
        const candidateGuardFailures = attemptResult.publishPayload &&
          Array.isArray(attemptResult.publishPayload.guardFailures)
          ? attemptResult.publishPayload.guardFailures : [];
        check.gate = candidateGuardFailures.includes('thumbnail_frame_missing_or_invalid')
          ? 'thumbnail_not_visually_usable'
          : 'publish_request_not_safely_rewritable';
        check.retryOnNextScheduledRun = true;
        check.publishError = (candidateGuardFailures.length
          ? candidateGuardFailures.join(',')
          : 'publish_request_not_safely_rewritable').slice(0, 220);
        continue;
      }

      if (markMetadataPolicyRetry(state, candidate.video_code, Date.parse(report.createdAt))) {
        check.metadataPolicyRetryAttempted = true;
      }
      if(isCandidateLevelFiloRejection(attemptResult)){
        const validationMessage = (attemptResult.responseDiagnostics &&
          Array.isArray(attemptResult.responseDiagnostics.uiErrors)
          ? attemptResult.responseDiagnostics.uiErrors : []).find(isMetadataValidationRejectionReason);
        const rejection=buildFiloRejectionAuditRecord({
          sourceCode:candidate.video_code,
          sourceTitle:candidate.detail && candidate.detail.video && candidate.detail.video.title || candidate.title,
          score:candidate.editorialScore,
          attemptResult:{
            ...attemptResult,
            reason:validationMessage || attemptResult.reason || 'filo_publish_not_accepted'
          },
          attemptedAt:new Date().toISOString()
        });
        filoRejections.push(rejection);
        cacheCandidateRejection(state,candidate.video_code,candidate.detail.video,rejection.reason,Date.parse(report.createdAt));
        check.publishAttempt='rejected_by_filo_candidate_level';
        check.filoHttpStatus=attemptResult.httpStatus;
        check.filoReason=rejection.reason;
        if(filoRejections.length>=MAX_CONFIRMED_FILO_REJECTIONS_PER_CYCLE)break;
        continue;
      }

      selected = candidate;
      result = attemptResult;
      break;
    }
    report.discovery.detailChecks = checked;
    report.discovery.checkedCandidateSummary = summarizeCandidateChecks(checked);
    report.discovery.filoRejections = filoRejections;
    for(const rejected of filoRejections){
      state.posts.push({
        ...rejected,
        status:'rejected_by_filo'
      });
    }
    state.posts=state.posts.slice(-1200);
    state.updatedAt=new Date().toISOString();
    // Persist momentum, depth rotation and metadata cooldowns together.
    fs.writeFileSync(STATE_PATH,JSON.stringify(state,null,2)+'\n','utf8');
    if (!selected) {
      report.status = report.discovery.globalGateBlock ? 'filo_global_publish_gate_blocked' : 'no_candidate_published_this_cycle';
      report.result = {
        status: report.status,
        reason: report.discovery.globalGateBlock
          ? report.discovery.globalGateBlock
          : filoRejections.length
            ? 'Filo explicitly rejected the checked candidates; the slot was closed safely and will retry on the next scheduled run'
            : 'no_candidate_passed_authoritative_native_permission_and_metadata_gates',
        checkedCandidates: checked.length,
        checkedCandidateSummary: report.discovery.checkedCandidateSummary,
        detailGateRejections: report.discovery.detailGateRejections || [],
        filoRejections,
        retryOnNextScheduledRun: true
      };
      return;
    }

    const selectedMetadata = createRepostMetadata(selected.detail.video, selected.video_code);
     report.selected = {
      sourceCode: selected.video_code,
      title: String(selected.detail.video.title || selected.title || '').slice(0, 220),
      repostTitle: selectedMetadata.title,
      categoryId: selected.detail.video.category_id,
      durationSeconds: num(selected.detail.video.duration),
      visits: candidateMetricValue(selected.detail.video, ['visit_count', 'views', 'view_count', 'visits']),
      plays: candidateMetricValue(selected.detail.video, ['play_count', 'plays', 'playCount']),
      rankingMetric: selected.rankingMetric,
      selectionMode: selected.selectionMode,
      audienceStrategyVersion: selected.audienceStrategyVersion || null,
      topicSelectionLane: selected.topicSelectionLane || null,
      topicSelectionTopic: selected.topicSelectionTopic || null,
      audienceFit: selected.audienceFit,
      feedTag: selected.feed_tag || null,
      feedTagLabel: selected.feed_tag_label || null,
      topicLabel: selected.topicLabel,
      externalTopicKey: selected.externalTopicKey,
      externalTopicTrendScore: selected.externalTopicTrendScore,
      topicDemandScore: selected.topicDemandScore,
      topicCandidateCount: selected.topicCandidateCount,
      topicGrowingCandidateCount: selected.topicGrowingCandidateCount,
      durationPreferenceScore: selected.durationPreferenceScore,
      momentumScore: Math.round(selected.momentumScore * 100) / 100,
      rankingScore: selected.rankingScore,
      viralOpportunityLevel: selected.viralOpportunity && selected.viralOpportunity.level || 'unmeasured',
      viralOpportunityMetric: selected.viralOpportunity && selected.viralOpportunity.metric || null,
      viralOpportunityVelocityPerMinute: selected.viralOpportunity && selected.viralOpportunity.velocityPerMinute,
      viralOpportunityAccelerationPerMinute: selected.viralOpportunity && selected.viralOpportunity.accelerationPerMinute,
      viralOpportunityScore: selected.viralOpportunity && selected.viralOpportunity.score || 0,
      playCounterPresent: selected.momentum.playCounterPresent === true,
      playsPerMinute: selected.momentum.playsPerMinute,
      playAccelerationPerMinute: selected.momentum.playsAccelerationPerMinute || 0,
      viewsPerMinute: selected.momentum.viewsPerMinute,
      viewAccelerationPerMinute: selected.momentum.viewsAccelerationPerMinute ?? selected.momentum.accelerationPerMinute ?? 0,
      ageHours: selected.ageHours,
      repostDescriptionLength: selectedMetadata.description.length
    };
    report.result = result;
    report.status = result.status;

    if (['submitted_pending_approval', 'submitted_unconfirmed', 'public_verified'].includes(result.status)) {
      state.posts.push({
        sourceCode: result.sourceCode || selected.video_code,
        sourceTitle: report.selected.title,
        repostTitle: result.repostMetadata && result.repostMetadata.title || selectedMetadata.title,
        repostDescription: result.repostMetadata && result.repostMetadata.description || selectedMetadata.description,
        captionPolicyVersion: CAPTION_POLICY_VERSION,
        categoryId: selected.detail.video.category_id || selected.category_id || null,
        feedTag: selected.feed_tag || null,
        feedTagLabel: selected.feed_tag_label || null,
        externalTopicKey: selected.externalTopicKey,
        externalTopicTrendScore: selected.externalTopicTrendScore,
        audienceStrategyVersion: selected.audienceStrategyVersion || null,
        topicSelectionLane: selected.topicSelectionLane || null,
        topicSelectionTopic: selected.topicSelectionTopic || null,
        newVideoCode: result.newVideoCode || null,
        publicUrl: result.publicUrl || null,
        emergencyAudienceRepairRequired: result.publishPayload &&
          result.publishPayload.postSubmitAudienceRepairRequired === true,
        emergencyAudienceRepair: result.emergencyAudienceRepair || null,
        status: result.status,
        score: selected.editorialScore,
        submissionStartedAt: result.publishPayload && result.publishPayload.submissionStartedAt || null,
        publicVerifiedAt: result.status === 'public_verified' ? new Date().toISOString() : null,
        submittedAt: new Date().toISOString()
      });
      state.posts = state.posts.slice(-1200);
      state.updatedAt = new Date().toISOString();
      fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
    } else if (result.status === 'rejected_by_filo' || result.status === 'retryable_filo_failure') {
      state.posts.push({
        ...buildFiloRejectionAuditRecord({
          sourceCode:selected.video_code,
          sourceTitle:report.selected && report.selected.title || selected.detail.video.title,
          score:selected.editorialScore,
          attemptResult:result,
          attemptedAt:new Date().toISOString()
        }),
        status:result.status,
        categoryId:selected.detail.video.category_id || selected.category_id || null
      });
      state.posts = state.posts.slice(-1200);
      state.updatedAt = new Date().toISOString();
      fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
    }
  } catch (error) {
    if (LAST_PUBLISH_SUBMISSION_STARTED_AT) {
      report.publicationSubmissionStartedAt = LAST_PUBLISH_SUBMISSION_STARTED_AT;
    }
    report.status = 'failed';
    report.error = String(error && error.message || error).replace(/[\r\n]+/g, ' ').slice(0, 900);
  } finally {
    if (LAST_PUBLISH_SUBMISSION_STARTED_AT) {
      report.publicationSubmissionStartedAt = report.publicationSubmissionStartedAt || LAST_PUBLISH_SUBMISSION_STARTED_AT;
    }
    if (browser) await browser.close().catch(() => {});
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('FILO_NATIVE_REPUBLISH_RESULT ' + JSON.stringify({
      status: report.status,
      scannedItems: report.discovery.scannedItems,
      eligibleFeedItems: report.discovery.eligibleFeedItems,
      categoryPageRequests: report.discovery.categoryPagesAttempted,
      categoryCoverage: report.discovery.categoryCoverage,
      paginationStopReason: report.discovery.paginationStopReason,
      selected: report.selected,
      result: report.result,
      filoRejections: report.discovery.filoRejections || [],
      errors: report.discovery.errors.slice(0, 8),
      feedGateSignals: report.discovery.feedGateSignals,
      feedAgeDiagnostics: report.discovery.feedAgeDiagnostics || null,
      topMomentum: (report.discovery.topMomentum || []).slice(0, 5),
      topVelocityQualified: (report.discovery.topVelocityQualified || []).slice(0, 10),
      detailGateRejections: (report.discovery.detailGateRejections || []).slice(0, 10),
      error: report.error
    }));
  }

  if (['failed','rejected_by_filo','filo_rejected_candidates_no_success','retryable_filo_failure'].includes(report.status)) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_NATIVE_REPUBLISH_FATAL', String(error && error.message || error).slice(0, 600));
    process.exitCode = 1;
  });
}

module.exports = {
  login,
  shouldStartPublishingCycle,
  ageHours,
  isWithinFiloLookback,
  isWithinFiloTrendBackfillWindow,
  buildNativeCandidateReserve,
  editorialCandidatePrefilterReason,
  isNonPersianAudioAnime,
  feedCandidateEligible,
  isMetadataValidationRejectionReason,
  hasRetryableMetadataRejection,
  isSourceAlreadyAttempted,
  markMetadataPolicyRetry,
  feedGateHintScore,
  summarizeFeedGateSignals,
  summarizeFeedAgeDiagnostics,
  summarizeCandidateChecks,
  fitFiloTitleLength,
  hasIncompleteEditorialTitle,
  cleanRepostCaptionTitle,
  cleanRepostDescription,
  policyTextRiskReason,
  imageDimensionsFromDataUrl,
  thumbnailFrameQualityIsAcceptable,
  thumbnailFrameQualityScore,
  thumbnailFrameTargetTimes,
  rankCandidatesByMomentum,
  createRepostMetadata,
  normalizeComparable,
  detailGate,
  buildNativePublishGuardFailures,
  candidateRetryGateForPublishError,
  detailFetchHttpDisposition,
  isAccountRepublishQuotaMessage,
  setAccountRepublishQuotaCooldown,
  getAccountRepublishQuotaCooldown,
  releaseOneLegacy403CacheForAccountQuotaProbe,
  durationPreferenceScore,
  summarizeTopicDemand,
  buildFreshPlatformTrendWeights,
  accountTopicWeightsFromProfile,
  candidateExternalTopicKey,
  getCachedDetailAccessRejection,
  jalaliDateToGregorianTimestamp,
  editorialTitleQualityReason,
  parseFiloPublishRequestBody,
  parseMultipartPublishBody,
  rewriteMultipartPublishField,
  MAX_CONFIRMED_FILO_REJECTIONS_PER_CYCLE,
  getPublishBodyParam,
  setPublishBodyParam,
  setAndVerifyFiloCheckbox,
  inspectNativeAudienceControlAvailability,
  serializeFiloPublishRequestBody,
  setJsonPublishBodyField,
  safeApiDiagnosticValue,
  categoryApiErrorHint,
  buildUnconfirmedSubmissionResult,
  composeFiloCoverDataUrl,
  capturePlayerPosterDataUrl,
  dailyCount,
  publicationOperationTimestamp,
  isPublicationOperation,
  getPublicationOperationTimes,
  getPublicationPacingGate,
  waitForPublicationWindow,
  buildCategoryPageRequestPayload,
  buildVideoTagFeedPath,
  buildFiloGlobalSearchRequest,
  fetchFiloGlobalSearchPage,
  fetchCategoryPage,
  normalizeVideoFeedItem,
  extractVideoTagFeeds,
  mergeVideoTagFeeds,
  summarizeVideoTagPayload,
  candidateMetricValue,
  candidateMetricSnapshot,
  areAllEngagementMetricsUnavailable,
  isFreshNoMetricsCandidate,
  isNoMetricsFallbackDetailAllowed,
  buildNoMetricsFallbackQueue,
  buildRecentFreshnessFallbackQueue,
  isRecentFreshnessFallbackDetailAllowed,
  topicDiversityMetricEvidence,
  isTopicDiversityFallbackCandidate,
  isTopicDiversityFallbackDetailAllowed,
  buildTopicDiversityFallbackQueue,
  updateCandidateMomentum,
  extractFreshGlobalSearchCandidates,
  update24HourCandidateCatalog,
  candidateAccelerationEvidence,
  candidateViralOpportunity,
  candidateMomentumScore,
  candidateRecencyMomentumEvidence,
  isPermissionHintFallbackCandidate,
  absoluteEngagementSnapshot,
  qualifiedAbsoluteEngagementSnapshot,
  compareAbsoluteEngagement,
  buildCandidateDetailCheckQueue,
  buildLastResortNativeFallbackQueue,
  emergencyAudienceRepairFields,
  evaluateLastResortFallbackGate,
  buildPermissionHintMetricProbeQueue,
  buildPersistedReserveFallbackCandidates,
  isInsufficientAccelerationSampleReason,
  classifyAudienceFit,
  extractCategoryIds,
  summarizeCategoryCatalogPayload,
  rotatingDepthSelection,
  nextCategoryDepthPage,
  resolveDepthScanStartPage,
  candidateMetadataFingerprint,
  getCachedCandidateRejection,
  isTitleRewriteRejectionReason,
  cacheCandidateRejection,
  removeRepeatedTrailingPhrase,
  discoverCategoryCatalog,
  reliableFeedAgeBounds,
  analyzeCategoryFeedPage,
  categoryFeedBoundaryOrdered,
  shouldStopCategoryPagination,
  editorialTitleTokens,
  characterBigramDice,
  createDistinctRepostTitle,
  compactHookTitle,
  hookTitleScore,
  descriptionBasedTitleCandidate,
  topicDuplicateMatch,
  candidateDuplicateMatch,
  isCandidateLevelFiloRejection,
  buildFiloRejectionAuditRecord
};