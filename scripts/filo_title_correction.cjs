'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { login } = require('./filo_native_republish.cjs');
const { buildFormModel, normalizeMetadata } = require('./filo_card_apply_pilot.cjs');

const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const PLAYLIST_STATE = path.join(__dirname, '..', 'state', 'filo-playlist-assignments.json');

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
  })
});
const TITLE_CORRECTION = TITLE_CORRECTIONS['GzVK0hM'];

function resolveTitleCorrection(videoCode) {
  const correctionKey = String(videoCode || '').trim().replace(/^run-filo-title-correction:/u, '');
  const correction = TITLE_CORRECTIONS[correctionKey];
  if (!correction) throw new Error('title_correction_video_not_allowlisted');
  return correction;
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
  if (!entry || entry.status !== 'assigned' || entry.playlistName !== correction.expectedPlaylist) {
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
  for (const workflow of ['filo-native-republish.yml', 'publish-approved-video-to-filo.yml']) {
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
  const payload = { ...snapshot, title: correction.newTitle, jost_save_cards: true };
  if (Number.isInteger(correction.restoreCategoryId)) {
    payload.category_id = correction.restoreCategoryId;
  }
  return payload;
}

function buildTitleRollbackPayload(snapshot) {
  // Save the complete unchanged card array alongside the form metadata. The
  // platform's proven card-save path preserves category fields; false can reset them.
  return { ...snapshot, jost_save_cards: true };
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

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const correction = resolveTitleCorrection(process.env.FILO_TITLE_CORRECTION_CODE || '');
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
      console.log(JSON.stringify({
        result: 'already_correct',
        videoCode: correction.videoCode,
        title: correction.newTitle,
        changed: false
      }));
      return;
    }

    const before = current;
    const snapshot = current.model;
    const token = await getOidcToken();
    const transactionId = 'goushibaaz-title-' + process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT;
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

    console.log(JSON.stringify({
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
    }));
  } finally {
    await browser.close().catch(() => {});
  }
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
  resolveTitleCorrection,
  assertAuthorizedTarget,
  planTitleCorrection,
  metadataWithoutTitle,
  assertTitleOnlyChange,
  assertOriginalRestored,
  isBlockingPublisherRun,
  buildTitleCorrectionPayload,
  buildTitleRollbackPayload
};
