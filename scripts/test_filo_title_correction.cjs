'use strict';

const assert = require('node:assert/strict');
const {
  TITLE_CORRECTION,
  TITLE_CORRECTIONS,
  resolveTitleCorrection,
  assertAuthorizedTarget,
  planTitleCorrection,
  metadataWithoutTitle,
  assertTitleOnlyChange,
  assertOriginalRestored,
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
    'بازسازی صحنه‌های خاطره‌انگیز با GTA 6', 'نوستالژی']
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
assertTitleOnlyChange(before, after, TITLE_CORRECTION.newTitle);
assertOriginalRestored(before, { video: rawVideo, model: beforeModel });

const corrupted = { video: { ...rawVideo, title: TITLE_CORRECTION.newTitle, description: 'changed' },
  model: { ...afterModel, description: 'changed' } };
assert.throws(() => assertTitleOnlyChange(before, corrupted, TITLE_CORRECTION.newTitle), /other_metadata_changed/);

console.log('FILO_TITLE_CORRECTION_TESTS_PASSED');
