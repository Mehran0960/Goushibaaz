'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { login } = require('./filo_native_republish.cjs');
const { buildFormModel, normalizeMetadata } = require('./filo_card_apply_pilot.cjs');
const { buildFiloSourceTitle, validateFiloTitleForSubmit } = require('./editorial_content.cjs');

const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const PLAYLIST_STATE = path.join(__dirname, '..', 'state', 'filo-playlist-assignments.json');
const NATIVE_STATE = path.join(__dirname, '..', 'state', 'filo-native-republished.json');
const FULL_INVENTORY_BATCH = 'full-inventory-20270101';
let inventoryTitleAuditCache = null;

const TITLE_CORRECTIONS = Object.freeze({
  'GzVK0hM': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'GzVK0hM',
    expectedOldTitle: 'آهنگ قشنگ هندی عالی صددرصد',
    newTitle: 'ترانه زیبا به سبک هندی',
    expectedPlaylist: 'موسیقی'
  }),
  'viQ2U2C': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'viQ2U2C',
    expectedOldTitle: 'انیمه هولمز کیوتو Holmes Of Kyoto فصل ۱ قسمت ۱ دوبله فارسی',
    newTitle: 'انیمه هولمز کیوتو؛ قسمت اول با دوبله فارسی',
    expectedPlaylist: 'فیلم و سریال'
  }),
  'MzlUTlN': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'MzlUTlN',
    expectedOldTitle: 'نیما،نوب سگ قسمت جدید چالش بازی سرگرمی مسابقه',
    newTitle: '«نیما نوب سگ»؛ سرقت از بانک در جی‌تی‌ای ۵',
    expectedPlaylist: 'بازی بازی'
  }),
  'Rt3BlFd': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'Rt3BlFd',
    expectedOldTitle: 'کارتون بیبی باس - انیمیشن بی بی باس - قوانین ایمنی راه آهن',
    newTitle: 'قوانین ایمنی راه‌آهن در کارتون بیبی‌باس',
    expectedPlaylist: 'فیلم و سریال',
    expectedCurrentCategoryId: 0,
    restoreCategoryId: 21
  }),
  'OTUkOKJ': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'OTUkOKJ',
    expectedOldTitle: 'کارتون پهلوانان در واقعیت کلیپ طنز وایرالی ساخته شده با هوش',
    newTitle: 'پهلوانان در دنیای واقعی؛ کلیپی طنز با هوش مصنوعی',
    expectedPlaylist: 'طنز و سرگرمی'
  }),
  'Cak0f5H': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'Cak0f5H',
    expectedOldTitle: 'این ویدیو رو دوست داشتین',
    newTitle: 'داستان یک گربه با هوش مصنوعی؛ قسمت ۳۶',
    expectedPlaylist: 'حیوانات'
  }),
  'ojpC4tK': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'ojpC4tK',
    expectedOldTitle: 'بیماری اختاپوس 🎬',
    newTitle: 'بیماری اختاپوس در انیمیشن باب اسفنجی',
    expectedPlaylist: 'فیلم و سریال'
  }),
  'IqDmh51': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'IqDmh51',
    expectedOldTitle: 'آهنگ زیبای مادر 🎵',
    newTitle: 'ترانه‌ای برای تبریک روز مادر',
    expectedPlaylist: 'مناسبتی'
  }),
  'ZtP8M8j': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'ZtP8M8j',
    expectedOldTitle: 'انیمیشن جدید مورچه',
    newTitle: 'ماجرای پیک‌نیک مورچه در طبیعت',
    expectedPlaylist: 'فیلم و سریال'
  }),
  'JPfBC3D': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'JPfBC3D',
    expectedOldTitle: 'جالب و باحال و بامزه و دیدنی و خنده دار از تلاش بی وقفه و نتیجه بخش کودکان برای',
    newTitle: 'تلاش کودکان برای فوت کردن شمع کیک تولد',
    expectedPlaylist: 'مناسبتی'
  }),
  'HguBxDK': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'HguBxDK',
    expectedOldTitle: 'به دنیای لحظههای جذاب و دیدنی خوش آمدید',
    newTitle: 'ترانه «پریزاد» از حجت اشرف‌زاده',
    expectedPlaylist: 'متفرقه'
  }),
  'tDq3CaS': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'tDq3CaS',
    expectedOldTitle: 'خیلی آهنگش خوبههه',
    newTitle: 'آهنگ خارجی «Freaked Out»',
    expectedPlaylist: 'موسیقی'
  }),
  '7Z2cZzc': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: '7Z2cZzc',
    expectedOldTitle: 'پس از ۱۳ سال انتظار',
    newTitle: 'بازسازی صحنه‌های خاطره‌انگیز با GTA 6',
    expectedPlaylist: 'نوستالژی'
  }),
  'RtGr844': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'RtGr844',
    expectedOldTitle: 'چالش جالب آشپزی من در برابر مادربزرگ 598- ترفندها و راهکارهای',
    newTitle: 'چالش آشپزی من در برابر مادربزرگ',
    expectedPlaylist: 'ترفندهای کاربردی'
  }),
  'kBfjYW2': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'kBfjYW2',
    expectedOldTitle: '«میا پلیز»؛ چیزهایی که تو سفر با خودم میبرم خبرهای مهم',
    newTitle: '«میا پلیز»؛ چیزهایی که در سفر با خودم می‌برم',
    expectedPlaylist: 'فیلم و سریال'
  }),
  '4t6XaTi': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: '4t6XaTi',
    expectedOldTitle: 'شن روان فرو می رود!؛ کارتون سگهای نگهبان - انیمیشن پاترول',
    newTitle: 'شهردار گودوی در شن روان فرو می‌رود',
    expectedPlaylist: 'حیوانات'
  }),
  'ZmJ9z2v': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'ZmJ9z2v',
    expectedOldTitle: 'جنگل؛ زیبا از کمک به حیوانات',
    newTitle: 'ساخت حوضچه‌ای در جنگل برای حیوانات',
    expectedPlaylist: 'حیوانات'
  }),
  'WWhXOt5': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'WWhXOt5',
    expectedOldTitle: 'زیبای حفار Digger 2026 زیرنویس فارسی',
    newTitle: 'فیلم «حفار» (Digger، ۲۰۲۶) با زیرنویس فارسی',
    expectedPlaylist: 'فیلم و سریال'
  }),
  'fePVE72': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'fePVE72',
    expectedOldTitle: 'غریبه ها: قسمت سوم The Strangers: Chapter 3 2026 زیرنویس فارسی',
    newTitle: 'فیلم «غریبه‌ها: قسمت سوم» (۲۰۲۶) با زیرنویس فارسی',
    expectedPlaylist: 'تعقیب و گریز'
  }),
  '6V5fBKI': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: '6V5fBKI',
    expectedOldTitle: 'فراگمان اول قسمت اول سریال «جواهر» با بازی الچین سانگو و ارتان',
    newTitle: 'سریال «جواهر»؛ پیش‌نمایش قسمت اول',
    expectedPlaylist: 'بازی بازی'
  }),
  'sh8e7AZ': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'sh8e7AZ',
    expectedOldTitle: 'دوبله طنز و هیجان انگیز قسمت های باب اسفنجی',
    newTitle: 'دوبله خنده‌دار شخصیت‌های باب اسفنجی',
    expectedPlaylist: 'طنز و سرگرمی'
  }),
  'c5N7Cmb': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'c5N7Cmb',
    expectedOldTitle: 'کوتاه آهنگ راسوی کوچولو برای بچه ها',
    newTitle: 'آواز راسوی کوچولو؛ ترانه‌ای کودکانه',
    expectedPlaylist: 'موسیقی'
  }),
  'u0nRJ5r': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'u0nRJ5r',
    expectedOldTitle: 'کوتاه آهنگ قایق کوچولو روی آب برای بچه ها',
    newTitle: 'ترانه کودکانهٔ قایق کوچولو روی آب',
    expectedPlaylist: 'وسیله نقلیه'
  }),
  'JVEfzNu': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'JVEfzNu',
    expectedOldTitle: 'کوتاه آهنگ کشاورز کوچولو و مزرعه برای بچه ها',
    newTitle: 'آواز کشاورز کوچولو در مزرعه',
    expectedPlaylist: 'موسیقی'
  }),
  'KLWwCNg': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'KLWwCNg',
    expectedOldTitle: 'کوتاه آهنگ پل لندن کوچولو برای بچه ها',
    newTitle: 'ترانه کودکانهٔ پل لندن کوچولو',
    expectedPlaylist: 'موسیقی'
  }),
  'QXzoDhi': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'QXzoDhi',
    expectedOldTitle: 'کوتاه آهنگ ده تا کوچولو روی تخت برای بچه ها',
    newTitle: 'ترانه کودکانهٔ ده کوچولو روی تخت',
    expectedPlaylist: 'موسیقی'
  }),
  'sANxzlP': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'sANxzlP',
    expectedOldTitle: 'بعضی آهنگ‌ها فقط شنیده نمی‌شن، بلکه با تک‌تک کلماتشون به دل آدم',
    newTitle: 'آهنگی که با کلماتش به دل می‌نشیند',
    expectedPlaylist: 'موسیقی'
  }),
  '6RKP2bY': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: '6RKP2bY',
    expectedOldTitle: 'تجربه لذت بخش آشپزی و طبیعت گردی در جنگل های گیلان',
    newTitle: 'آشپزی و طبیعت‌گردی در جنگل‌های گیلان',
    expectedPlaylist: 'متفرقه'
  }),
  'oLiVa4V': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'oLiVa4V',
    expectedOldTitle: 'موقعیت سال 1384،وقتی اینترنتی نبود که آهنگ مورد علاقه تو به عشقت',
    newTitle: 'فرستادن آهنگ برای عشق در سال ۱۳۸۴',
    expectedPlaylist: 'موسیقی'
  }),
  'Gp3k9Ma': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'Gp3k9Ma',
    expectedOldTitle: 'انیمیشن کوتاه: گربه نارنجی، حیوانات بانمک. گربه هوش مصنوعی.',
    newTitle: 'انیمیشن کوتاه گربه نارنجی با هوش مصنوعی',
    expectedPlaylist: 'حیوانات'
  }),
  '17RV3oq': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: '17RV3oq',
    expectedOldTitle: 'کارتون گربه آشپز. گربه هوش مصنوعی',
    newTitle: 'گربه نارنجی در حال آشپزی',
    expectedPlaylist: 'حیوانات'
  }),
  'ISh09S1': Object.freeze({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'ISh09S1',
    expectedOldTitle: 'این روبرای آدمای تنها وشکست خؤرده میخونه',
    newTitle: 'ترانه‌ای آرامش‌بخش برای دل‌شکستگان',
    expectedPlaylist: 'موسیقی'
  })
});
const TITLE_CORRECTION = TITLE_CORRECTIONS['GzVK0hM'];

const TITLE_CORRECTION_BATCHES = Object.freeze({
  'backfill-20270101': Object.freeze([
    'GzVK0hM','viQ2U2C','MzlUTlN','Rt3BlFd','OTUkOKJ','Cak0f5H','ojpC4tK',
    'IqDmh51','ZtP8M8j','JPfBC3D','HguBxDK','tDq3CaS','7Z2cZzc',
    'RtGr844','kBfjYW2','4t6XaTi','ZmJ9z2v','WWhXOt5','fePVE72','6V5fBKI',
    'sh8e7AZ','c5N7Cmb','u0nRJ5r','JVEfzNu','KLWwCNg','QXzoDhi','sANxzlP',
    '6RKP2bY','oLiVa4V','Gp3k9Ma','17RV3oq','ISh09S1'
  ])
});

function extractLiveInventoryPage(payload) {
  const rows = Array.isArray(payload && payload.items) ? payload.items
    : Array.isArray(payload && payload.data && payload.data.items) ? payload.data.items
      : [];
  const hasMoreValue = payload && (payload.has_more_load ??
    (payload.data && payload.data.has_more_load));
  const hasMore = hasMoreValue === true || hasMoreValue === 1 || hasMoreValue === '1';
  const items = rows.map(row => ({
    videoCode: String(row && (row.video_code || row.videoCode) || '').trim(),
    title: String(row && row.title || '').trim(),
    description: String(row && (row.message || row.description) || '').trim()
  })).filter(item => /^[A-Za-z0-9]{7}$/u.test(item.videoCode));
  return { rows, items, hasMore };
}

async function fetchLiveFiloAccountInventory() {
  if (!process.env.FILO_USER || !process.env.FILO_PASS) {
    throw new Error('title_correction_filo_credentials_missing');
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    locale: 'fa-IR',
    viewport: { width: 1365, height: 1000 }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) {
      throw new Error('title_correction_filo_login_not_verified');
    }

    const itemsByCode = new Map();
    const fingerprints = new Set();
    let pagesScanned = 0;
    let totalRows = 0;
    const maxPages = 400;
    const rowCount = 24;

    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      const response = await page.request.post(BASE + '/api/v1/my/videos', {
        data: { status: 1, page: pageNumber, rowCount, title: '' },
        headers: { Accept: 'application/json' },
        timeout: 20000
      });
      const payload = await parseJsonResponse(response, 'title_correction_live_inventory');
      const parsed = extractLiveInventoryPage(payload);
      pagesScanned += 1;
      totalRows += parsed.rows.length;

      const fingerprint = parsed.items.map(item => item.videoCode).join(',');
      if (fingerprints.has(fingerprint) && parsed.hasMore) {
        throw new Error('title_correction_live_inventory_repeated_page_' + pageNumber);
      }
      fingerprints.add(fingerprint);

      for (const item of parsed.items) {
        const existing = itemsByCode.get(item.videoCode);
        if (!existing || item.title.length > existing.title.length ||
            item.description.length > existing.description.length) {
          itemsByCode.set(item.videoCode, {
            videoCode: item.videoCode,
            title: item.title || (existing && existing.title) || '',
            description: item.description || (existing && existing.description) || ''
          });
        }
      }

      if (!parsed.hasMore) {
        if (pagesScanned > 1 && parsed.rows.length === 0 && itemsByCode.size === 0) {
          throw new Error('title_correction_live_inventory_empty');
        }
        return {
          items: [...itemsByCode.values()],
          pagesScanned,
          totalRows,
          completed: true,
          completedAt: new Date().toISOString()
        };
      }
      if (!parsed.rows.length) {
        throw new Error('title_correction_live_inventory_empty_page_' + pageNumber);
      }
    }

    throw new Error('title_correction_live_inventory_page_limit_reached');
  } finally {
    await browser.close().catch(() => {});
  }
}

function buildInventoryTitleAudit(liveInventory = null) {
  const nativeState = JSON.parse(fs.readFileSync(NATIVE_STATE, 'utf8'));
  const playlistState = JSON.parse(fs.readFileSync(PLAYLIST_STATE, 'utf8'));
  if (!Array.isArray(nativeState.posts) || !Array.isArray(playlistState.videos) ||
      playlistState.inventoryComplete !== true ||
      !playlistState.accountScan || !playlistState.accountScan.completedAt) {
    throw new Error('title_correction_inventory_incomplete');
  }
  if (liveInventory && (liveInventory.completed !== true || !Array.isArray(liveInventory.items) ||
      !Number.isInteger(liveInventory.pagesScanned) || !liveInventory.completedAt)) {
    throw new Error('title_correction_live_inventory_incomplete');
  }

  const assignmentByCode = new Map(
    playlistState.videos
      .filter(item => item && /^[A-Za-z0-9]{7}$/u.test(String(item.code || '')))
      .map(item => [String(item.code), item])
  );
  const liveByCode = new Map(
    (liveInventory ? liveInventory.items : [])
      .filter(item => item && /^[A-Za-z0-9]{7}$/u.test(String(item.videoCode || '')))
      .map(item => [String(item.videoCode), item])
  );
  const liveCodeSet = liveInventory ? new Set(liveByCode.keys()) : null;
  const records = new Map();
  const nativePublic = nativeState.posts.filter(post => post && post.status === 'public_verified');

  for (const post of nativePublic) {
    const code = String(post.newVideoCode || '').trim();
    if (!/^[A-Za-z0-9]{7}$/u.test(code)) continue;
    const assignment = assignmentByCode.get(code) || null;
    const live = liveByCode.get(code) || null;
    records.set(code, {
      videoCode: code,
      currentTitle: String((live && live.title) || post.repostTitle || (assignment && assignment.title) || '').trim(),
      sourceTitle: String(post.sourceTitle || (assignment && assignment.sourceTitle) || '').trim(),
      sourceContext: [
        post.repostDescription,
        assignment && assignment.sourceDescription,
        assignment && assignment.description,
        live && live.description
      ].filter(Boolean).join('\n'),
      expectedPlaylist: assignment && ['assigned', 'already_correct'].includes(assignment.status)
        ? String(assignment.playlistName || '').trim() : '',
      playlistId: assignment ? String(assignment.playlistId || '') : '',
      playlistStatus: assignment ? String(assignment.status || '') : 'missing',
      inventorySource: 'native-public-ledger',
      sourceCode: String(post.sourceCode || ''),
      liveVisible: liveInventory ? Boolean(live) : null
    });
  }

  for (const row of playlistState.videos) {
    if (!row || !Array.isArray(row.sources) || !row.sources.includes('filo-account')) continue;
    const code = String(row.code || '').trim();
    if (!/^[A-Za-z0-9]{7}$/u.test(code) || records.has(code)) continue;
    const live = liveByCode.get(code) || null;
    records.set(code, {
      videoCode: code,
      currentTitle: String((live && live.title) || row.title || '').trim(),
      sourceTitle: String(row.sourceTitle || row.title || '').trim(),
      sourceContext: [
        row.sourceDescription,
        row.description,
        live && live.description
      ].filter(Boolean).join('\n'),
      expectedPlaylist: ['assigned', 'already_correct'].includes(row.status) ? String(row.playlistName || '').trim() : '',
      playlistId: String(row.playlistId || ''),
      playlistStatus: String(row.status || ''),
      inventorySource: 'filo-account-inventory',
      sourceCode: '',
      liveVisible: liveInventory ? Boolean(live) : null
    });
  }

  if (liveInventory) {
    for (const live of liveByCode.values()) {
      if (records.has(live.videoCode)) continue;
      const row = assignmentByCode.get(live.videoCode) || null;
      records.set(live.videoCode, {
        videoCode: live.videoCode,
        currentTitle: live.title,
        sourceTitle: String((row && (row.sourceTitle || row.title)) || live.title || '').trim(),
        sourceContext: [row && row.sourceDescription, row && row.description, live.description]
          .filter(Boolean).join('\n'),
        expectedPlaylist: row && ['assigned', 'already_correct'].includes(row.status)
          ? String(row.playlistName || '').trim() : '',
        playlistId: row ? String(row.playlistId || '') : '',
        playlistStatus: row ? String(row.status || '') : 'missing',
        inventorySource: 'live-filo-account',
        sourceCode: '',
        liveVisible: true
      });
    }
  }

  const safeCandidates = [];
  const manualReview = [];
  const waitingPlaylist = [];
  const absentFromLive = [];
  const acceptable = [];
  const reviewedItems = [];
  const dynamicCorrections = Object.create(null);

  for (const item of records.values()) {
    const currentTitle = item.currentTitle;
    const sourceTitle = item.sourceTitle || currentTitle;
    const currentCheck = validateFiloTitleForSubmit(currentTitle);
    const proposedTitle = buildFiloSourceTitle(
      sourceTitle,
      item.sourceCode || item.videoCode,
      item.sourceContext,
      currentTitle
    );
    const proposedCheck = proposedTitle ? validateFiloTitleForSubmit(proposedTitle) : null;
    const staticTarget = Object.prototype.hasOwnProperty.call(TITLE_CORRECTIONS, item.videoCode);
    let reviewStatus = 'acceptable';
    let reason = 'current_title_passes_policy_and_no_better_source_supported_rewrite';

    if (liveInventory && !item.liveVisible) {
      reviewStatus = 'not_present_in_live_public_inventory';
      reason = 'snapshot_or_native_ledger_entry_not_visible_in_current_public_video_list';
      absentFromLive.push(item.videoCode);
    } else if (staticTarget && currentTitle === TITLE_CORRECTIONS[item.videoCode].newTitle) {
      reviewStatus = 'already_correct';
      reason = 'preapproved_title_already_matches_live_account';
      acceptable.push(item.videoCode);
    } else if (staticTarget && currentTitle !== TITLE_CORRECTIONS[item.videoCode].expectedOldTitle) {
      reviewStatus = 'manual_review_required';
      reason = 'live_title_differs_from_preapproved_original_title';
      manualReview.push({
        videoCode: item.videoCode,
        currentTitle,
        sourceTitle,
        sourceContext: item.sourceContext,
        inventorySource: item.inventorySource,
        reason
      });
    } else if (staticTarget) {
      if (['assigned', 'already_correct'].includes(item.playlistStatus) &&
          item.expectedPlaylist && item.playlistId) {
        reviewStatus = 'preapproved_static_target';
        reason = 'exact_original_title_and_confirmed_playlist_match_allowlist';
        safeCandidates.push({
          videoCode: item.videoCode,
          expectedOldTitle: currentTitle,
          newTitle: TITLE_CORRECTIONS[item.videoCode].newTitle,
          expectedPlaylist: item.expectedPlaylist,
          inventorySource: item.inventorySource,
          reason,
          staticAllowlist: true
        });
      } else {
        reviewStatus = 'waiting_for_playlist_confirmation';
        reason = 'preapproved_title_waiting_for_confirmed_playlist_assignment';
        waitingPlaylist.push({
          videoCode: item.videoCode,
          currentTitle,
          proposedTitle: TITLE_CORRECTIONS[item.videoCode].newTitle,
          playlistStatus: item.playlistStatus,
          inventorySource: item.inventorySource
        });
      }
    } else if (proposedTitle && proposedTitle !== currentTitle && proposedCheck && proposedCheck.ok) {
      if (['assigned', 'already_correct'].includes(item.playlistStatus) &&
          item.expectedPlaylist && item.playlistId) {
        reviewStatus = 'safe_source_backed_candidate';
        reason = currentCheck.ok
          ? 'source_supported_editorial_rewrite_improves_existing_title'
          : 'current_title_fails_policy_and_source_supports_replacement';
        const correction = Object.freeze({
          repository: 'Mehran0960/Goushibaaz',
          videoCode: item.videoCode,
          expectedOldTitle: currentTitle,
          newTitle: proposedCheck.title,
          expectedPlaylist: item.expectedPlaylist,
          expectedPlaylistId: item.playlistId,
          inventorySource: item.inventorySource,
          sourceTitle
        });
        dynamicCorrections[item.videoCode] = correction;
        safeCandidates.push({
          videoCode: item.videoCode,
          expectedOldTitle: currentTitle,
          newTitle: proposedCheck.title,
          expectedPlaylist: item.expectedPlaylist,
          inventorySource: item.inventorySource,
          reason
        });
      } else {
        reviewStatus = 'waiting_for_playlist_confirmation';
        reason = 'source_supported_rewrite_exists_but_playlist_assignment_is_not_confirmed';
        waitingPlaylist.push({
          videoCode: item.videoCode,
          currentTitle,
          proposedTitle: proposedCheck.title,
          playlistStatus: item.playlistStatus,
          inventorySource: item.inventorySource
        });
      }
    } else if (!currentCheck.ok) {
      reviewStatus = 'manual_review_required';
      reason = proposedTitle
        ? 'generated_replacement_did_not_pass_title_policy'
        : 'source_metadata_does_not_support_a_safe_replacement';
      manualReview.push({
        videoCode: item.videoCode,
        currentTitle,
        sourceTitle,
        sourceContext: item.sourceContext,
        inventorySource: item.inventorySource,
        reason
      });
    } else {
      acceptable.push(item.videoCode);
    }

    reviewedItems.push({
      videoCode: item.videoCode,
      currentTitle,
      proposedTitle: proposedTitle && proposedTitle !== currentTitle ? proposedTitle : null,
      reviewStatus,
      reason,
      playlistStatus: item.playlistStatus,
      expectedPlaylist: item.expectedPlaylist || null,
      inventorySource: item.inventorySource,
      liveVisible: item.liveVisible
    });
  }

  const liveRows = liveInventory ? liveInventory.items.length : null;
  const report = {
    generatedAt: new Date().toISOString(),
    method: liveInventory
      ? 'live authenticated Filo public account inventory merged with native publication ledger and playlist evidence'
      : 'repository native public ledger + complete Filo account inventory snapshot; offline test mode only',
    inventoryComplete: true,
    liveInventory: liveInventory ? {
      pagesScanned: liveInventory.pagesScanned,
      totalRows: liveInventory.totalRows,
      uniqueCodes: liveRows,
      completedAt: liveInventory.completedAt
    } : null,
    accountScan: playlistState.accountScan,
    nativePublicVerifiedCount: nativePublic.length,
    uniqueInventoryCount: records.size,
    liveAccountCount: liveInventory ? liveRows : null,
    reviewedCount: reviewedItems.length,
    liveReviewedCount: liveInventory
      ? reviewedItems.filter(item => item.liveVisible).length : null,
    notPresentInLivePublicInventoryCount: absentFromLive.length,
    policyAcceptableCount: acceptable.length,
    safeSourceBackedCandidateCount: safeCandidates.length,
    waitingForPlaylistConfirmationCount: waitingPlaylist.length,
    manualReviewRequiredCount: manualReview.length,
    staticAllowlistCount: Object.keys(TITLE_CORRECTIONS).length,
    safeCandidates,
    waitingPlaylist,
    absentFromLive,
    manualReview,
    items: reviewedItems
  };

  return {
    ...report,
    correctionsByCode: dynamicCorrections,
    liveCodeSet,
    report
  };
}
function getInventoryTitleAudit() {
  if (!inventoryTitleAuditCache) inventoryTitleAuditCache = buildInventoryTitleAudit();
  return inventoryTitleAuditCache;
}

function resolveTitleCorrection(videoCode) {
  const correctionKey = String(videoCode || '').trim().replace(/^run-filo-title-correction:/u, '');
  const correction = TITLE_CORRECTIONS[correctionKey] ||
    getInventoryTitleAudit().correctionsByCode[correctionKey];
  if (!correction) throw new Error('title_correction_video_not_allowlisted');
  return correction;
}

function resolveTitleCorrectionBatch(batchId) {
  const key = String(batchId || '').trim().replace(/^run-filo-title-correction:/u, '');
  if (key === FULL_INVENTORY_BATCH) {
    const audit = getInventoryTitleAudit();
    // Rebuild the pending queue from the current inventory on every attempt.
    // Already-correct items and items whose live titles changed are not retried.
    return [...new Set(audit.safeCandidates.map(item => item.videoCode))];
  }
  const batch = TITLE_CORRECTION_BATCHES[key];
  return batch ? [...batch] : null;
}

function assertAuthorizedTarget(repository, ref, videoCode = 'GzVK0hM') {
  const correction = resolveTitleCorrection(videoCode);
  if (repository !== correction.repository) throw new Error('title_correction_repository_not_allowlisted');
  if (ref !== 'refs/heads/main') throw new Error('title_correction_must_run_on_main');
  if (correction.newTitle.length < 20 || correction.newTitle.length > 80) {
    throw new Error('title_correction_title_length_invalid');
  }
}

function planTitleCorrection(currentTitle, correction = TITLE_CORRECTION) {
  const title = String(currentTitle || '').trim();
  if (title === correction.newTitle) return 'already_correct';
  if (title !== correction.expectedOldTitle) {
    throw new Error('title_correction_expected_title_mismatch');
  }
  return 'update';
}

function metadataWithoutTitle(model) {
  const metadata = normalizeMetadata(model);
  delete metadata.title;
  return metadata;
}

function readPlaylistState(correction = TITLE_CORRECTION) {
  const state = JSON.parse(fs.readFileSync(PLAYLIST_STATE, 'utf8'));
  const entry = Array.isArray(state.videos)
    ? state.videos.find(item => item && item.code === correction.videoCode)
    : null;
  if (!entry || !['assigned', 'already_correct'].includes(entry.status) ||
      entry.playlistName !== correction.expectedPlaylist || !String(entry.playlistId || '').trim()) {
    throw new Error('title_correction_video_not_confirmed_in_playlist_backfill');
  }
  return entry;
}

async function parseJsonResponse(response, label) {
  const raw = await response.text();
  const status = typeof response.status === 'function' ? response.status() : Number(response.status);
  let body;
  try { body = JSON.parse(raw); } catch { throw new Error(label + '_invalid_json_http_' + status); }
  if (!response.ok) throw new Error(label + '_http_' + status);
  return body;
}

function isBlockingPublisherRun(run) {
  if (!run || !['queued', 'in_progress'].includes(run.status)) return false;
  // Pull-request runs execute validation only; the publisher's republish job
  // is skipped for this event, so they must not lock title-only maintenance.
  return run.event !== 'pull_request';
}

async function assertPublishersIdle(repository, token) {
  if (!token) throw new Error('title_correction_github_token_missing');
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  for (const workflow of ['filo-native-republish.yml', 'publish-approved-video-to-filo.yml', 'filo-playlist-assigner.yml']) {
    for (const status of ['queued', 'in_progress']) {
      const url = 'https://api.github.com/repos/' + repository +
        '/actions/workflows/' + workflow + '/runs?status=' + status + '&per_page=100';
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('title_correction_publisher_guard_http_' + response.status);
      const body = await response.json();
      const now = Date.now();
      for (const run of body.workflow_runs || []) {
        if (!isBlockingPublisherRun(run)) continue;
        if (run.status === 'in_progress') {
          throw new Error('title_correction_publisher_active_' + workflow + '_' + run.id);
        }
        const createdAt = Date.parse(run.created_at || '');
        if (!Number.isFinite(createdAt) || createdAt > now || now - createdAt <= 2 * 60 * 60 * 1000) {
          throw new Error('title_correction_publisher_queued_' + workflow + '_' + run.id);
        }
      }
    }
  }
}

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('title_correction_oidc_environment_missing');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', 'filo-card-rollback-vault');
  const response = await fetch(url, {
    headers: { Authorization: 'bearer ' + requestToken },
    signal: AbortSignal.timeout(12000)
  });
  const body = await parseJsonResponse(response, 'title_correction_oidc');
  if (!body.value) throw new Error('title_correction_oidc_token_missing');
  return body.value;
}

async function vaultBackup(token, repository, videoCode, transactionId, snapshot) {
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json'
  };
  const create = await fetch(VAULT + '/v1/backups', {
    method: 'POST',
    headers,
    body: JSON.stringify({ repository, videoCode, transactionId, snapshot }),
    signal: AbortSignal.timeout(20000)
  });
  const createBody = await parseJsonResponse(create, 'title_correction_vault_backup');
  if (create.status !== 201) throw new Error('title_correction_vault_backup_status_' + create.status);

  const query = new URLSearchParams({ repository, videoCode });
  const read = await fetch(VAULT + '/v1/backups/' + transactionId + '?' + query, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(20000)
  });
  const readBody = await parseJsonResponse(read, 'title_correction_vault_read');
  assert.deepStrictEqual(readBody.snapshot, snapshot, 'title_correction_vault_round_trip_mismatch');
  return createBody;
}

async function readEditModel(request, correction = TITLE_CORRECTION) {
  const response = await request.post(BASE + '/api/v1/video/edit', {
    data: { c: correction.videoCode, id: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  const body = await parseJsonResponse(response, 'title_correction_edit_read');
  if (!body.video || typeof body.video !== 'object') throw new Error('title_correction_video_missing');
  const actualCode = String(body.video.video_code || body.video.videoCode || '');
  if (actualCode !== correction.videoCode) throw new Error('title_correction_video_identity_mismatch');
  return { body, video: body.video, model: buildFormModel(body.video, body.isRepublish) };
}

async function putEditModel(request, payload) {
  const response = await request.put(BASE + '/api/v1/video/edit', {
    data: payload,
    headers: { Accept: 'application/json' },
    timeout: 25000
  });
  const body = await parseJsonResponse(response, 'title_correction_edit_write');
  if (body.s !== true && body.s !== 1) throw new Error('title_correction_edit_write_rejected');
  return body;
}

function buildTitleCorrectionPayload(snapshot, correction) {
  // Filo's frontend uses jost_save_cards=true only for the card-editor's
  // specialized save action. Normal metadata edits (including title) must
  // leave it false, otherwise the API may acknowledge the request while
  // persisting only the cards branch and silently ignoring the title.
  const payload = { ...snapshot, title: correction.newTitle, jost_save_cards: false };
  if (Number.isInteger(correction.restoreCategoryId)) {
    payload.category_id = correction.restoreCategoryId;
  }
  return payload;
}

function buildTitleRollbackPayload(snapshot) {
  // Rollback is also a normal metadata-form save, not a card-editor save.
  // Keep the full cards array unchanged while selecting the ordinary save branch.
  return { ...snapshot, jost_save_cards: false };
}

function assertTitleOnlyChange(before, after, expectedTitle, expectedMetadataOverrides = {}) {
  assert.equal(String(after.video.title || '').trim(), expectedTitle, 'title_correction_title_not_persisted');
  const expectedModel = { ...before.model, ...expectedMetadataOverrides };
  assert.deepStrictEqual(
    metadataWithoutTitle(after.model),
    metadataWithoutTitle(expectedModel),
    'title_correction_other_metadata_changed'
  );
  assert.deepStrictEqual(after.model.cards, before.model.cards, 'title_correction_cards_changed');
}

function assertOriginalRestored(before, after) {
  assert.equal(String(after.video.title || '').trim(), String(before.video.title || '').trim());
  assert.deepStrictEqual(metadataWithoutTitle(after.model), metadataWithoutTitle(before.model));
  assert.deepStrictEqual(after.model.cards, before.model.cards);
}

async function applyTitleCorrection(repository, correction) {
  assertAuthorizedTarget(repository, process.env.GITHUB_REF || '', correction.videoCode);
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('title_correction_filo_credentials_missing');
  readPlaylistState(correction);

  await assertPublishersIdle(repository, process.env.GITHUB_TOKEN);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    locale: 'fa-IR',
    viewport: { width: 1365, height: 1000 }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('title_correction_filo_login_not_verified');

    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const endpoint = new URL(request.url()).pathname;
      const readPost = method === 'POST' && endpoint === '/api/v1/video/edit';
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) await route.continue();
      else await route.abort('blockedbyclient');
    });

    const editPage = await page.goto(BASE + '/video/edit?c=' + encodeURIComponent(correction.videoCode), {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });
    if (!editPage || editPage.status() >= 400) throw new Error('title_correction_edit_page_unavailable');

    const titleField = page.locator('input[name="title"]');
    await titleField.waitFor({ state: 'visible', timeout: 20000 });

    const current = await readEditModel(page.request, correction);
    if (current.body.isLockEdit === true) throw new Error('title_correction_video_edit_locked');
    const playlistAssignment = readPlaylistState(correction);
    const expectedPlaylistId = String(correction.expectedPlaylistId || playlistAssignment.playlistId || '').trim();
    if (!expectedPlaylistId || String(current.model.playlist_id || '').trim() !== expectedPlaylistId) {
      throw new Error('title_correction_live_playlist_mismatch');
    }
    if (Number(current.video.status_id) !== 1) throw new Error('title_correction_video_not_public');
    if (Number.isInteger(correction.expectedCurrentCategoryId) &&
        Number(current.model.category_id) !== correction.expectedCurrentCategoryId) {
      throw new Error('title_correction_current_category_mismatch');
    }
    if (String(await titleField.inputValue()).trim() !== String(current.video.title || '').trim()) {
      throw new Error('title_correction_visible_form_mismatch');
    }

    const plan = planTitleCorrection(current.video.title, correction);
    if (plan === 'already_correct') {
      const result = {
        result: 'already_correct',
        videoCode: correction.videoCode,
        title: correction.newTitle,
        changed: false
      };
      console.log(JSON.stringify(result));
      return result;
    }

    const before = current;
    const snapshot = current.model;
    const token = await getOidcToken();
    const transactionId = 'goushibaaz-title-' + process.env.GITHUB_RUN_ID + '-' +
      process.env.GITHUB_RUN_ATTEMPT + '-' + correction.videoCode;
    await vaultBackup(token, repository, correction.videoCode, transactionId, snapshot);

    // Recheck the publisher immediately before the single video-edit write.
    await assertPublishersIdle(repository, process.env.GITHUB_TOKEN);

    const updated = buildTitleCorrectionPayload(snapshot, correction);
    let writeError = null;
    try {
      await putEditModel(page.request, updated);
    } catch (error) {
      writeError = error;
    }

    let verified = null;
    let verificationError = writeError;
    try {
      verified = await readEditModel(page.request, correction);
      const expectedMetadataOverrides = Number.isInteger(correction.restoreCategoryId)
        ? { category_id: correction.restoreCategoryId } : {};
      assertTitleOnlyChange(before, verified, correction.newTitle, expectedMetadataOverrides);
      verificationError = null;
    } catch (error) {
      verificationError = error;
    }

    if (verificationError) {
      if (verified) {
        const unchanged = String(verified.video.title || '').trim() === String(snapshot.title || '').trim() &&
          JSON.stringify(metadataWithoutTitle(verified.model)) === JSON.stringify(metadataWithoutTitle(snapshot)) &&
          JSON.stringify(verified.model.cards) === JSON.stringify(snapshot.cards);
        if (unchanged && writeError) throw writeError;
      }
      try {
        await putEditModel(page.request, buildTitleRollbackPayload(snapshot));
        const restored = await readEditModel(page.request, correction);
        assertOriginalRestored(before, restored);
      } catch (rollbackError) {
        throw new Error('CRITICAL_TITLE_CORRECTION_ROLLBACK_FAILED:' + String(rollbackError.message || rollbackError).slice(0, 250));
      }
      throw new Error('title_correction_verification_failed_original_restored:' +
        String(verificationError.message || verificationError).slice(0, 250));
    }

    const result = {
      result: 'saved_and_verified',
      videoCode: correction.videoCode,
      previousTitle: correction.expectedOldTitle,
      title: correction.newTitle,
      transactionId,
      encryptedBackupRetained: true,
      titleOnlyChange: !Number.isInteger(correction.restoreCategoryId),
      restoredCategoryId: Number.isInteger(correction.restoreCategoryId) ? correction.restoreCategoryId : null,
      playlistAssignmentPreserved: true,
      published: false,
      deleted: false
    };
    console.log(JSON.stringify(result));
    return result;
  } finally {
    await browser.close().catch(() => {});
  }
}




async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const requested = String(process.env.FILO_TITLE_CORRECTION_CODE || '').trim();
  const requestedKey = requested.replace(/^run-filo-title-correction:/u, '');
  if (repository !== 'Mehran0960/Goushibaaz') throw new Error('title_correction_repository_not_allowlisted');
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('title_correction_must_run_on_main');

  let fullInventoryAudit = null;
  if (requestedKey === FULL_INVENTORY_BATCH) {
    await assertPublishersIdle(repository, process.env.GITHUB_TOKEN);
    const liveInventory = await fetchLiveFiloAccountInventory();
    fullInventoryAudit = buildInventoryTitleAudit(liveInventory);
    inventoryTitleAuditCache = fullInventoryAudit;
  }

  const batch = resolveTitleCorrectionBatch(requestedKey);
  const targetCodes = batch || [requestedKey];
  if (!targetCodes.length || !targetCodes[0]) throw new Error('title_correction_code_missing');
  if (fullInventoryAudit) {
    const outputDirectory = path.join(__dirname, '..', 'out');
    fs.mkdirSync(outputDirectory, { recursive: true });
    fs.writeFileSync(
      path.join(outputDirectory, 'filo-title-review-audit.json'),
      JSON.stringify(fullInventoryAudit.report, null, 2),
      'utf8'
    );
    console.log('FILO_TITLE_REVIEW_AUDIT', JSON.stringify({
      inventoryComplete: fullInventoryAudit.inventoryComplete,
      nativePublicVerifiedCount: fullInventoryAudit.nativePublicVerifiedCount,
      uniqueInventoryCount: fullInventoryAudit.uniqueInventoryCount,
      reviewedCount: fullInventoryAudit.reviewedCount,
      policyAcceptableCount: fullInventoryAudit.policyAcceptableCount,
      safeSourceBackedCandidateCount: fullInventoryAudit.safeSourceBackedCandidateCount,
      waitingForPlaylistConfirmationCount: fullInventoryAudit.waitingForPlaylistConfirmationCount,
      manualReviewRequiredCount: fullInventoryAudit.manualReviewRequiredCount,
      accountScanCompletedAt: fullInventoryAudit.accountScan.completedAt,
      liveInventory: fullInventoryAudit.liveInventory
    }));
  }

  const results = [];
  let stoppedByPublisher = false;
  for (const videoCode of targetCodes) {
    const correction = resolveTitleCorrection(videoCode);
    try {
      const result = await applyTitleCorrection(repository, correction);
      results.push(result);
    } catch (error) {
      const reason = String(error && error.message || error).slice(0, 500);
      results.push({ result: 'failed', videoCode, reason });
      console.error('FILO_TITLE_CORRECTION_ITEM_FAILED', JSON.stringify({ videoCode, reason }));
      if (/title_correction_publisher_(?:active|queued)|CRITICAL_TITLE_CORRECTION_ROLLBACK_FAILED|title_correction_filo_credentials_missing|title_correction_filo_login_not_verified|title_correction_oidc_|title_correction_vault_/u.test(reason)) {
        stoppedByPublisher = /title_correction_publisher_(?:active|queued)/u.test(reason);
        console.error('FILO_TITLE_CORRECTION_BATCH_STOPPED', JSON.stringify({ videoCode, reason }));
        break;
      }
    }
  }

  const summary = {
    result: results.some(item => item.result === 'failed') ? 'completed_with_failures' : 'completed',
    requestedBatch: batch ? requestedKey : null,
    requestedCount: targetCodes.length,
    processedCount: results.length,
    savedAndVerified: results.filter(item => item.result === 'saved_and_verified').length,
    alreadyCorrect: results.filter(item => item.result === 'already_correct').length,
    failed: results.filter(item => item.result === 'failed').length,
    stoppedByPublisher,
    inventoryAudit: fullInventoryAudit ? {
      uniqueInventoryCount: fullInventoryAudit.uniqueInventoryCount,
      reviewedCount: fullInventoryAudit.reviewedCount,
      safeSourceBackedCandidateCount: fullInventoryAudit.safeSourceBackedCandidateCount,
      waitingForPlaylistConfirmationCount: fullInventoryAudit.waitingForPlaylistConfirmationCount,
      manualReviewRequiredCount: fullInventoryAudit.manualReviewRequiredCount
    } : null,
    results
  };
  console.log('FILO_TITLE_CORRECTION_BATCH_RESULT', JSON.stringify(summary));
  if (summary.failed > 0) process.exitCode = 1;
}
if (require.main === module) {
  main().catch(error => {
    console.error('FILO_TITLE_CORRECTION_FATAL', String(error && error.message || error).slice(0, 600));
    process.exitCode = 1;
  });
}

module.exports = {
  TITLE_CORRECTION,
  TITLE_CORRECTIONS,
  TITLE_CORRECTION_BATCHES,
  resolveTitleCorrection,
  resolveTitleCorrectionBatch,
  buildInventoryTitleAudit,
  extractLiveInventoryPage,
  assertAuthorizedTarget,
  planTitleCorrection,
  metadataWithoutTitle,
  assertTitleOnlyChange,
  assertOriginalRestored,
  isBlockingPublisherRun,
  buildTitleCorrectionPayload,
  buildTitleRollbackPayload
};
