'use strict';

const assert = require('node:assert/strict');
const {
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
  buildTitleCorrectionPayload,
  buildTitleRollbackPayload,
  isBlockingPublisherRun
} = require('./filo_title_correction.cjs');
const { buildFormModel } = require('./filo_card_apply_pilot.cjs');
const { validateFiloTitleForSubmit } = require('./editorial_content.cjs');


assert.equal(isBlockingPublisherRun({ status: 'in_progress', event: 'schedule' }), true,
  'a scheduled live publisher run must block title maintenance');
assert.equal(isBlockingPublisherRun({ status: 'queued', event: 'workflow_dispatch' }), true,
  'a manually triggered live publisher run must block title maintenance');
assert.equal(isBlockingPublisherRun({ status: 'in_progress', event: 'pull_request' }), false,
  'a pull request validation run must not block title maintenance');
assert.equal(isBlockingPublisherRun({ status: 'queued', event: 'pull_request' }), false,
  'a queued pull request validation run must not block title maintenance');
assert.equal(isBlockingPublisherRun({ status: 'completed', event: 'schedule' }), false,
  'a completed publisher run must not block title maintenance');

// Historical maintenance is intentionally unlimited per safe idle window.

const inventoryAudit = buildInventoryTitleAudit();
const livePageWithTopLevelItems = extractLiveInventoryPage({
  items: [
    { video_code: 'Abc1234', title: 'عنوان زندهٔ نمونه', message: 'شرح نمونه' },
    { videoCode: 'Def5678', title: 'عنوان دوم', description: 'شرح دوم' },
    { video_code: 'bad', title: 'شناسه نامعتبر' }
  ],
  has_more_load: 1
});
assert.equal(livePageWithTopLevelItems.hasMore, true);
assert.equal(livePageWithTopLevelItems.rows.length, 3);
assert.deepEqual(livePageWithTopLevelItems.items, [
  { videoCode: 'Abc1234', title: 'عنوان زندهٔ نمونه', description: 'شرح نمونه' },
  { videoCode: 'Def5678', title: 'عنوان دوم', description: 'شرح دوم' }
]);
const livePageWithNestedItems = extractLiveInventoryPage({
  data: {
    items: [{ video_code: 'Ghi9012', title: 'عنوان صفحه بعد', message: 'شرح' }],
    has_more_load: false
  }
});
assert.equal(livePageWithNestedItems.hasMore, false);
assert.equal(livePageWithNestedItems.items[0].videoCode, 'Ghi9012');

assert.equal(inventoryAudit.inventoryComplete, true,
  'the full title review requires a completed Filo account inventory snapshot');
assert.ok(inventoryAudit.uniqueInventoryCount >= 1000,
  'the title review must cover the full historical account inventory');
assert.equal(inventoryAudit.reviewedCount, inventoryAudit.uniqueInventoryCount,
  'every unique video in the inventory must receive a title review status');
assert.ok(inventoryAudit.nativePublicVerifiedCount >= 1000,
  'the published native ledger must be included in the review');
assert.ok(inventoryAudit.safeCandidates.every(item =>
  item.expectedOldTitle && item.newTitle && item.expectedPlaylist &&
  validateFiloTitleForSubmit(item.newTitle).ok
), 'every automatically eligible candidate must have a valid evidence-based title and confirmed playlist');
const fullInventoryCodes = resolveTitleCorrectionBatch('full-inventory-20270101');
assert.equal(fullInventoryCodes.length, inventoryAudit.safeCandidates.length,
  'the full inventory queue must contain exactly the currently safe, still-pending candidates');
assert.deepEqual(new Set(fullInventoryCodes), new Set(inventoryAudit.safeCandidates.map(item => item.videoCode)),
  'the full inventory queue must be rebuilt from safe candidates only');
assert.equal(new Set(fullInventoryCodes).size, fullInventoryCodes.length,
  'the full inventory correction batch must not contain duplicate video codes');
assert.ok(fullInventoryCodes.every(code =>
  !inventoryAudit.items.some(item => item.videoCode === code && item.reviewStatus === 'already_correct')
), 'already-correct static targets must not consume later idle windows');
for (const candidate of inventoryAudit.safeCandidates) {
  assert.ok(fullInventoryCodes.includes(candidate.videoCode));
  assert.equal(resolveTitleCorrection(candidate.videoCode).newTitle, candidate.newTitle);
  assertAuthorizedTarget('Mehran0960/Goushibaaz', 'refs/heads/main', candidate.videoCode);
}

assertAuthorizedTarget('Mehran0960/Goushibaaz', 'refs/heads/main');
assert.equal(TITLE_CORRECTION.videoCode, 'GzVK0hM');
assert.equal(TITLE_CORRECTION.newTitle, 'ترانه زیبا به سبک هندی');
assert.ok(TITLE_CORRECTION.newTitle.length >= 20 && TITLE_CORRECTION.newTitle.length <= 80);

const kyotoCorrection = resolveTitleCorrection('viQ2U2C');
assert.equal(kyotoCorrection.expectedOldTitle, 'انیمه هولمز کیوتو Holmes Of Kyoto فصل ۱ قسمت ۱ دوبله فارسی');
assert.equal(kyotoCorrection.newTitle, 'انیمه هولمز کیوتو؛ قسمت اول با دوبله فارسی');
assert.equal(kyotoCorrection.expectedPlaylist, 'فیلم و سریال');
assert.ok(kyotoCorrection.newTitle.length >= 20 && kyotoCorrection.newTitle.length <= 80);
assert.equal(planTitleCorrection(kyotoCorrection.expectedOldTitle, kyotoCorrection), 'update');
assert.equal(planTitleCorrection(kyotoCorrection.newTitle, kyotoCorrection), 'already_correct');
assert.throws(() => planTitleCorrection('عنوان غیرمنتظره', kyotoCorrection), /expected_title_mismatch/);
assert.throws(() => resolveTitleCorrection('Unknown01'), /not_allowlisted/);
assertAuthorizedTarget('Mehran0960/Goushibaaz', 'refs/heads/main', 'viQ2U2C');

const gtaEpisodeCorrection = resolveTitleCorrection('MzlUTlN');
assert.equal(gtaEpisodeCorrection.expectedOldTitle, 'نیما،نوب سگ قسمت جدید چالش بازی سرگرمی مسابقه');
assert.equal(gtaEpisodeCorrection.newTitle, '«نیما نوب سگ»؛ سرقت از بانک در جی‌تی‌ای ۵');
assert.equal(gtaEpisodeCorrection.expectedPlaylist, 'بازی بازی');
assert.equal(planTitleCorrection(gtaEpisodeCorrection.expectedOldTitle, gtaEpisodeCorrection), 'update');
assert.equal(planTitleCorrection(gtaEpisodeCorrection.newTitle, gtaEpisodeCorrection), 'already_correct');
assert.throws(() => planTitleCorrection('عنوان غیرمنتظره', gtaEpisodeCorrection), /expected_title_mismatch/);
assertAuthorizedTarget('Mehran0960/Goushibaaz', 'refs/heads/main', 'MzlUTlN');


const recoveryCorrection = resolveTitleCorrection('Rt3BlFd');
assert.equal(recoveryCorrection.expectedCurrentCategoryId, 0,
  'the failed transaction left category_id absent/zero in the live edit model');
assert.equal(recoveryCorrection.restoreCategoryId, 21,
  'restore the exact pre-transaction category id captured in the encrypted backup snapshot');
const recoverySnapshot = {
  id: 901,
  title: recoveryCorrection.expectedOldTitle,
  description: 'same description',
  playlist_id: 12345,
  category_id: 0,
  status_id: 1,
  has_comment: true,
  allow_download: false,
  only_in_filo: 0,
  lat: 0,
  lng: 0,
  image_name: '',
  made_for_kids: false,
  over18: false,
  can_republish: false,
  made_by_me: false,
  is_republish: false,
  video_url: 'https://ifilo.net/video/Rt3BlFd',
  cards: [{ type: 'f', startTime: [0, 0, 12], data: '', position: 1 }],
  jost_save_cards: false,
  subtitle_file_name: ''
};
const recoveryPayload = buildTitleCorrectionPayload(recoverySnapshot, recoveryCorrection);
assert.equal(recoveryPayload.title, recoveryCorrection.newTitle);
assert.equal(recoveryPayload.category_id, 21);
assert.equal(recoveryPayload.jost_save_cards, false,
  'title updates must use the normal metadata-save branch, not the card-only save branch');
assert.deepEqual(recoveryPayload.cards, recoverySnapshot.cards,
  'the existing card array must be sent unchanged');
const recoveryRollbackPayload = buildTitleRollbackPayload(recoverySnapshot);
assert.equal(recoveryRollbackPayload.title, recoverySnapshot.title);
assert.equal(recoveryRollbackPayload.category_id, 0);
assert.equal(recoveryRollbackPayload.jost_save_cards, false,
  'rollback must also use the normal metadata-save branch');
const recoveryVideoBase = { title: recoverySnapshot.title, category_id: 0 };
const recoveryBefore = {
  video: { ...recoveryVideoBase },
  model: { ...recoverySnapshot }
};
const recoveryAfter = {
  video: { ...recoveryVideoBase, title: recoveryCorrection.newTitle, category_id: 21 },
  model: { ...recoveryPayload }
};
assertTitleOnlyChange(recoveryBefore, recoveryAfter, recoveryCorrection.newTitle, { category_id: 21 });
const badRecoveryAfter = {
  video: { ...recoveryVideoBase, title: recoveryCorrection.newTitle, category_id: 21 },
  model: { ...recoveryPayload, description: 'unintended change' }
};
assert.throws(
  () => assertTitleOnlyChange(recoveryBefore, badRecoveryAfter, recoveryCorrection.newTitle, { category_id: 21 }),
  /other_metadata_changed/
);

const auditedBackfills = [
  ['Rt3BlFd', 'کارتون بیبی باس - انیمیشن بی بی باس - قوانین ایمنی راه آهن',
    'قوانین ایمنی راه‌آهن در کارتون بیبی‌باس', 'فیلم و سریال'],
  ['OTUkOKJ', 'کارتون پهلوانان در واقعیت کلیپ طنز وایرالی ساخته شده با هوش',
    'پهلوانان در دنیای واقعی؛ کلیپی طنز با هوش مصنوعی', 'طنز و سرگرمی'],
  ['Cak0f5H', 'این ویدیو رو دوست داشتین',
    'داستان یک گربه با هوش مصنوعی؛ قسمت ۳۶', 'حیوانات'],
  ['ojpC4tK', 'بیماری اختاپوس 🎬',
    'بیماری اختاپوس در انیمیشن باب اسفنجی', 'فیلم و سریال'],
  ['IqDmh51', 'آهنگ زیبای مادر 🎵',
    'ترانه‌ای برای تبریک روز مادر', 'مناسبتی'],
  ['ZtP8M8j', 'انیمیشن جدید مورچه',
    'ماجرای پیک‌نیک مورچه در طبیعت', 'فیلم و سریال'],
  ['JPfBC3D', 'جالب و باحال و بامزه و دیدنی و خنده دار از تلاش بی وقفه و نتیجه بخش کودکان برای',
    'تلاش کودکان برای فوت کردن شمع کیک تولد', 'مناسبتی'],
  ['HguBxDK', 'به دنیای لحظههای جذاب و دیدنی خوش آمدید',
    'ترانه «پریزاد» از حجت اشرف‌زاده', 'متفرقه'],
  ['tDq3CaS', 'خیلی آهنگش خوبههه',
    'آهنگ خارجی «Freaked Out»', 'موسیقی'],
  ['7Z2cZzc', 'پس از ۱۳ سال انتظار',
    'بازسازی صحنه‌های خاطره‌انگیز با GTA 6', 'نوستالژی'],
  ['RtGr844', 'چالش جالب آشپزی من در برابر مادربزرگ 598- ترفندها و راهکارهای',
    'چالش آشپزی من در برابر مادربزرگ', 'ترفندهای کاربردی'],
  ['kBfjYW2', '«میا پلیز»؛ چیزهایی که تو سفر با خودم میبرم خبرهای مهم',
    '«میا پلیز»؛ چیزهایی که در سفر با خودم می‌برم', 'فیلم و سریال'],
  ['4t6XaTi', 'شن روان فرو می رود!؛ کارتون سگهای نگهبان - انیمیشن پاترول',
    'شهردار گودوی در شن روان فرو می‌رود', 'حیوانات'],
  ['ZmJ9z2v', 'جنگل؛ زیبا از کمک به حیوانات',
    'ساخت حوضچه‌ای در جنگل برای حیوانات', 'حیوانات'],
  ['WWhXOt5', 'زیبای حفار Digger 2026 زیرنویس فارسی',
    'فیلم «حفار» (Digger، ۲۰۲۶) با زیرنویس فارسی', 'فیلم و سریال'],
  ['fePVE72', 'غریبه ها: قسمت سوم The Strangers: Chapter 3 2026 زیرنویس فارسی',
    'فیلم «غریبه‌ها: قسمت سوم» (۲۰۲۶) با زیرنویس فارسی', 'تعقیب و گریز'],
  ['6V5fBKI', 'فراگمان اول قسمت اول سریال «جواهر» با بازی الچین سانگو و ارتان',
    'سریال «جواهر»؛ پیش‌نمایش قسمت اول', 'بازی بازی'],
  ['sh8e7AZ', 'دوبله طنز و هیجان انگیز قسمت های باب اسفنجی',
    'دوبله خنده‌دار شخصیت‌های باب اسفنجی', 'طنز و سرگرمی'],
  ['c5N7Cmb', 'کوتاه آهنگ راسوی کوچولو برای بچه ها',
    'آواز راسوی کوچولو؛ ترانه‌ای کودکانه', 'موسیقی'],
  ['u0nRJ5r', 'کوتاه آهنگ قایق کوچولو روی آب برای بچه ها',
    'ترانه کودکانهٔ قایق کوچولو روی آب', 'وسیله نقلیه'],
  ['JVEfzNu', 'کوتاه آهنگ کشاورز کوچولو و مزرعه برای بچه ها',
    'آواز کشاورز کوچولو در مزرعه', 'موسیقی'],
  ['KLWwCNg', 'کوتاه آهنگ پل لندن کوچولو برای بچه ها',
    'ترانه کودکانهٔ پل لندن کوچولو', 'موسیقی'],
  ['QXzoDhi', 'کوتاه آهنگ ده تا کوچولو روی تخت برای بچه ها',
    'ترانه کودکانهٔ ده کوچولو روی تخت', 'موسیقی'],
  ['sANxzlP', 'بعضی آهنگ‌ها فقط شنیده نمی‌شن، بلکه با تک‌تک کلماتشون به دل آدم',
    'آهنگی که با کلماتش به دل می‌نشیند', 'موسیقی'],
  ['6RKP2bY', 'تجربه لذت بخش آشپزی و طبیعت گردی در جنگل های گیلان',
    'آشپزی و طبیعت‌گردی در جنگل‌های گیلان', 'متفرقه'],
  ['oLiVa4V', 'موقعیت سال 1384،وقتی اینترنتی نبود که آهنگ مورد علاقه تو به عشقت',
    'فرستادن آهنگ برای عشق در سال ۱۳۸۴', 'موسیقی'],
  ['Gp3k9Ma', 'انیمیشن کوتاه: گربه نارنجی، حیوانات بانمک. گربه هوش مصنوعی.',
    'انیمیشن کوتاه گربه نارنجی با هوش مصنوعی', 'حیوانات'],
  ['17RV3oq', 'کارتون گربه آشپز. گربه هوش مصنوعی',
    'گربه نارنجی در حال آشپزی', 'حیوانات'],
  ['ISh09S1', 'این روبرای آدمای تنها وشکست خؤرده میخونه',
    'ترانه‌ای آرامش‌بخش برای دل‌شکستگان', 'موسیقی']
];

for (const [code, oldTitle, newTitle, playlist] of auditedBackfills) {
  const correction = resolveTitleCorrection(code);
  assert.equal(correction.expectedOldTitle, oldTitle, code + ' old title snapshot');
  assert.equal(correction.newTitle, newTitle, code + ' proposed title');
  assert.equal(correction.expectedPlaylist, playlist, code + ' playlist guard');
  assert.equal(planTitleCorrection(oldTitle, correction), 'update', code + ' update plan');
  assert.equal(planTitleCorrection(newTitle, correction), 'already_correct', code + ' idempotency');
  assert.equal(validateFiloTitleForSubmit(newTitle).ok, true, code + ' Filo title policy');
  assertAuthorizedTarget('Mehran0960/Goushibaaz', 'refs/heads/main', code);
}
const backfillCodes = resolveTitleCorrectionBatch('backfill-20270101');
assert.deepEqual(backfillCodes, TITLE_CORRECTION_BATCHES['backfill-20270101']);
const expectedBatchCodes = new Set([
  'GzVK0hM','viQ2U2C','MzlUTlN',
  ...auditedBackfills.map(([code]) => code)
]);
assert.equal(backfillCodes.length, 32,
  'the historical batch must contain all 13 previously audited and 19 newly audited codes');
assert.deepEqual(new Set(backfillCodes), expectedBatchCodes,
  'the batch must exactly match the individually validated correction set');
assert.equal(new Set(backfillCodes).size, backfillCodes.length,
  'the historical title batch must not contain duplicate video codes');
assert.equal(resolveTitleCorrectionBatch('unknown-batch'), null);

assert.equal(
  resolveTitleCorrection('run-filo-title-correction:Rt3BlFd').videoCode,
  'Rt3BlFd',
  'the issue command prefix must resolve to one allowlisted video'
);


assert.throws(() => assertAuthorizedTarget('other/repo', 'refs/heads/main'), /repository_not_allowlisted/);
assert.throws(() => assertAuthorizedTarget('Mehran0960/Goushibaaz', 'refs/heads/other'), /must_run_on_main/);

assert.equal(planTitleCorrection(TITLE_CORRECTION.expectedOldTitle), 'update');
assert.equal(planTitleCorrection(TITLE_CORRECTION.newTitle), 'already_correct');
assert.throws(() => planTitleCorrection('عنوانی غیر از عنوان مورد انتظار'), /expected_title_mismatch/);

const rawVideo = {
  id: 123,
  title: TITLE_CORRECTION.expectedOldTitle,
  description: 'description stays exactly the same',
  playlist_id: 1733168091823348,
  category_id: 5,
  status_id: 1,
  has_comment: 1,
  allow_download: 1,
  only_in_filo: 0,
  made_for_kids: 0,
  over18: 0,
  can_republish: 1,
  made_by_me: 1,
  is_republish: 0,
  video_url: 'https://ifilo.net/video/GzVK0hM',
  cards: [{ type: 'f', startTime: [0, 0, 30], data: '', position: 1 }],
  subtitle_file_name: ''
};
const beforeModel = buildFormModel(rawVideo, false);
const afterModel = { ...beforeModel, title: TITLE_CORRECTION.newTitle, jost_save_cards: false };
const before = { video: rawVideo, model: beforeModel };
const after = { video: { ...rawVideo, title: TITLE_CORRECTION.newTitle }, model: afterModel };

assert.deepEqual(metadataWithoutTitle(beforeModel), metadataWithoutTitle(afterModel));
assert.equal(afterModel.jost_save_cards, false,
  'a title-only save must not enter Filo card-editor save mode');
assertTitleOnlyChange(before, after, TITLE_CORRECTION.newTitle);
assertOriginalRestored(before, { video: rawVideo, model: beforeModel });

const corrupted = { video: { ...rawVideo, title: TITLE_CORRECTION.newTitle, description: 'changed' },
  model: { ...afterModel, description: 'changed' } };
assert.throws(() => assertTitleOnlyChange(before, corrupted, TITLE_CORRECTION.newTitle), /other_metadata_changed/);

console.log('FILO_TITLE_CORRECTION_TESTS_PASSED');
