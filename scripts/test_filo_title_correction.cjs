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
  assertOriginalRestored
} = require('./filo_title_correction.cjs');
const { buildFormModel } = require('./filo_card_apply_pilot.cjs');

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
