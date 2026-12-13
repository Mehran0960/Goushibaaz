'use strict';

const assert = require('node:assert/strict');
const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const PILOT_VIDEO_CODE = 'Bgt6LRt';
const RELATED_VIDEO_CODE = 'NDmGUlv';
const PILOT_START_SECONDS = 90;
const PILOT_POSITION = 0;
const { buildFormModel, normalizeMetadata } = require('./filo_card_apply_pilot.cjs');

function assertPilotTarget(repository, videoCode, relatedCode, startSeconds, position) {
  if (repository !== 'Mehran0960/Goushibaaz') throw new Error('pilot_repo_not_allowlisted');
  if (videoCode !== PILOT_VIDEO_CODE) throw new Error('pilot_video_code_not_allowlisted');
  if (relatedCode !== RELATED_VIDEO_CODE) throw new Error('related_video_code_not_allowlisted');
  if (Number(startSeconds) !== PILOT_START_SECONDS) throw new Error('pilot_time_not_allowlisted');
  if (Number(position) !== PILOT_POSITION) throw new Error('pilot_position_not_allowlisted');
}

function isRelatedOutdoorPair(targetTitle, candidateTitle) {
  const target = String(targetTitle || '').toLowerCase();
  const candidate = String(candidateTitle || '').toLowerCase();
  const outdoorTerms = ['جنگل', 'طبیعت', 'کوه', 'سفر', 'گردش', 'دریا', 'outdoor', 'forest', 'camp'];
  return outdoorTerms.some(term => target.includes(term)) &&
    outdoorTerms.some(term => candidate.includes(term));
}

function buildVideoCard(startSeconds, videoObject, position) {
  const seconds = Number(startSeconds);
  const pos = Number(position);
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 86399) throw new Error('invalid_video_card_time');
  if (!Number.isInteger(pos) || pos < 0 || pos > 3) throw new Error('invalid_video_card_position');
  if (!videoObject || typeof videoObject !== 'object' || Array.isArray(videoObject) ||
      !videoObject.video_code || !videoObject.id || !videoObject.title) {
    throw new Error('related_video_object_invalid');
  }
  return { type: 'v', startTime: [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60], data: structuredClone(videoObject), position: pos };
}

function assertVideoCardPersisted(actualCards, expectedCard, candidate) {
  const matches = actualCards.filter(card =>
    card && card.type === 'v' && card.data &&
    String(card.data.video_code || '') === String(candidate.video_code)
  );
  assert.equal(matches.length, 1, 'persisted_video_card_missing_or_duplicate');
  const actual = matches[0];
  assert.deepStrictEqual(actual.startTime, expectedCard.startTime, 'persisted_video_card_time_mismatch');
  assert.equal(Number(actual.position), Number(expectedCard.position), 'persisted_video_card_position_mismatch');
  assert.equal(String(actual.data.title || ''), String(candidate.title || ''), 'persisted_video_card_title_mismatch');
  assert.equal(Number(actual.data.duration || 0), Number(candidate.duration || 0), 'persisted_video_card_duration_mismatch');
  assert.equal(String(actual.data.slide_player_path || ''), String(candidate.slide_player_path || ''), 'persisted_video_card_player_path_mismatch');
  assert.equal(String(actual.data.wall_path || ''), String(candidate.wall_path || ''), 'persisted_video_card_wall_path_mismatch');
  assert.equal(String(actual.data.image_thumb_url || ''), String(candidate.image_thumb_url || ''), 'persisted_video_card_thumbnail_mismatch');
  return actual;
}

async function parseJsonResponse(response, label) {
  const bodyText = await response.text();
  let body;
  try { body = JSON.parse(bodyText); } catch { throw new Error(label + '_invalid_json_http_' + response.status()); }
  if (!response.ok) throw new Error(label + '_http_' + response.status());
  return body;
}

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('github_oidc_environment_missing');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', 'filo-card-rollback-vault');
  const body = await parseJsonResponse(await fetch(url, { headers: { Authorization: 'bearer ' + requestToken } }), 'github_oidc');
  if (!body.value) throw new Error('github_oidc_token_missing');
  return body.value;
}

async function vaultBackup(token, repository, videoCode, transactionId, snapshot) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const create = await fetch(VAULT + '/v1/backups', {
    method: 'POST', headers,
    body: JSON.stringify({ repository, videoCode, transactionId, snapshot }),
  });
  await parseJsonResponse(create, 'vault_backup_create');
  if (create.status !== 201) throw new Error('vault_backup_create_unexpected_status_' + create.status);
  const query = new URLSearchParams({ repository, videoCode });
  const read = await fetch(VAULT + '/v1/backups/' + transactionId + '?' + query, {
    headers: { Authorization: 'Bearer ' + token },
  });
  const readBody = await parseJsonResponse(read, 'vault_backup_read');
  assert.deepStrictEqual(readBody.snapshot, snapshot, 'vault_backup_round_trip_mismatch');
}

async function readEditModel(request, videoCode) {
  const response = await request.post(BASE + '/api/v1/video/edit', {
    data: { c: videoCode, id: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000,
  });
  const body = await parseJsonResponse(response, 'filo_edit_read');
  if (!body.video) throw new Error('filo_edit_video_missing');
  const actualCode = String(body.video.video_code || body.video.videoCode || '');
  if (actualCode !== videoCode) throw new Error('filo_edit_video_identity_mismatch');
  return { body, video: body.video, model: buildFormModel(body.video, body.isRepublish) };
}

async function readRelatedVideo(request, targetVideo) {
  const response = await request.post(BASE + '/api/v1/my/videos', {
    data: { status: 1, page: 1, rowCount: 24, title: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000,
  });
  const body = await parseJsonResponse(response, 'filo_my_videos_read');
  const items = Array.isArray(body.items) ? body.items : [];
  const candidate = items.find(item => String(item.video_code || '') === RELATED_VIDEO_CODE);
  if (!candidate) throw new Error('related_video_not_in_account_archive_page_1');
  if (Number(candidate.status_id) !== 1 || Number(candidate.duration || 0) <= 0) {
    throw new Error('related_video_not_public_or_invalid');
  }
  if (String(candidate.video_code) === String(targetVideo.video_code)) throw new Error('related_video_is_target');
  if (targetVideo.user_id != null && candidate.user_id != null &&
      String(targetVideo.user_id) !== String(candidate.user_id)) {
    throw new Error('related_video_owner_mismatch');
  }
  if (!isRelatedOutdoorPair(targetVideo.title, candidate.title)) {
    throw new Error('related_video_relevance_not_confirmed');
  }
  return candidate;
}

async function putEditModel(request, payload) {
  const response = await request.put(BASE + '/api/v1/video/edit', {
    data: payload,
    headers: { Accept: 'application/json' },
    timeout: 25000,
  });
  const body = await parseJsonResponse(response, 'filo_edit_write');
  if (body.s !== true && body.s !== 1) throw new Error('filo_edit_write_rejected');
  return body;
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const videoCode = String(process.env.VIDEO_CODE || '');
  const relatedCode = String(process.env.RELATED_VIDEO_CODE || '');
  const startSeconds = Number(process.env.START_SECONDS || 0);
  const position = Number(process.env.CARD_POSITION || -1);
  assertPilotTarget(repository, videoCode, relatedCode, startSeconds, position);
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('transaction_must_run_on_main');
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_credentials_missing');

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('filo_login_not_verified');
    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const path = new URL(request.url()).pathname;
      const readPost = method === 'POST' && [
        '/api/v1/video/edit', '/api/v1/playlist/get-my-list', '/api/v1/my/videos'
      ].includes(path);
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) await route.continue();
      else await route.abort('blockedbyclient');
    });

    const editPage = await page.goto(BASE + '/video/edit?c=' + encodeURIComponent(videoCode), {
      waitUntil: 'domcontentloaded', timeout: 30000,
    });
    if (!editPage || editPage.status() >= 400) throw new Error('filo_edit_page_unavailable');
    const titleField = page.locator('input[name="title"]');
    await titleField.waitFor({ state: 'visible', timeout: 20000 });

    const current = await readEditModel(page.request, videoCode);
    const video = current.video;
    if (current.body.isLockEdit === true) throw new Error('filo_video_edit_locked');
    if (Number(video.status_id) !== 1) throw new Error('filo_video_not_public');
    if (Number(video.duration || 0) <= startSeconds + 5) throw new Error('video_card_time_after_video_end');
    if (String(await titleField.inputValue()).trim() !== String(video.title).trim()) {
      throw new Error('filo_edit_form_title_mismatch');
    }

    const candidate = await readRelatedVideo(page.request, video);
    const snapshot = current.model;
    if (snapshot.cards.length > 5) throw new Error('existing_card_count_invalid');
    const alreadyPresent = snapshot.cards.some(card =>
      card && card.type === 'v' && card.data &&
      String(card.data.video_code || '') === RELATED_VIDEO_CODE &&
      Array.isArray(card.startTime) && card.startTime.length === 3 &&
      Number(card.startTime[0]) === 0 && Number(card.startTime[1]) === 1 &&
      Number(card.startTime[2]) === 30 && Number(card.position) === position
    );
    if (alreadyPresent) {
      console.log(JSON.stringify({ result: 'already_present', repository, videoCode, relatedVideoCode: relatedCode, changed: false }));
      return;
    }
    if (snapshot.cards.length >= 5) throw new Error('maximum_card_count_reached');

    const token = await getOidcToken();
    const transactionId = 'goushibaaz-video-' + process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT;
    await vaultBackup(token, repository, videoCode, transactionId, snapshot);

    const card = buildVideoCard(startSeconds, candidate, position);
    const updated = { ...snapshot, cards: [...snapshot.cards, card], jost_save_cards: true };
    try {
      await putEditModel(page.request, updated);
      const verified = await readEditModel(page.request, videoCode);
      assert.equal(verified.model.cards.length, updated.cards.length, 'saved_video_card_count_mismatch');
      assert.deepStrictEqual(verified.model.cards.slice(0, snapshot.cards.length), snapshot.cards, 'preexisting_cards_changed');
      const persistedCard = assertVideoCardPersisted(verified.model.cards, card, candidate);
      assert.deepStrictEqual(normalizeMetadata(verified.model), normalizeMetadata(snapshot), 'metadata_changed');
      console.log(JSON.stringify({
        result: 'saved_and_verified',
        repository,
        videoCode,
        videoTitle: String(video.title).slice(0, 180),
        relatedVideoCode: relatedCode,
        relatedVideoTitle: String(candidate.title).slice(0, 180),
        relevance: 'shared outdoor/nature theme',
        transactionId,
        card: { type: 'v', startTime: [0, 1, 30], position, dataVideoCode: relatedCode },
        cardCount: verified.model.cards.length,
        persistedDataKeys: Object.keys(persistedCard.data).sort(),
        encryptedBackupRetained: true,
        metadataPreserved: true,
        published: false,
        deleted: false,
      }));
    } catch (verificationError) {
      const restorePayload = { ...snapshot, jost_save_cards: true };
      try {
        await putEditModel(page.request, restorePayload);
        const restored = await readEditModel(page.request, videoCode);
        assert.deepStrictEqual(restored.model.cards, snapshot.cards, 'rollback_card_array_mismatch');
        assert.deepStrictEqual(normalizeMetadata(restored.model), normalizeMetadata(snapshot), 'rollback_metadata_mismatch');
        throw new Error('verification_failed_but_original_model_restored:' + verificationError.message + '; backup=' + transactionId);
      } catch (rollbackError) {
        if (String(rollbackError.message || '').startsWith('verification_failed_but_original_model_restored:')) throw rollbackError;
        throw new Error('CRITICAL_ROLLBACK_FAILED:' + rollbackError.message + '; backup=' + transactionId);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(String(error && error.message || error));
    process.exitCode = 1;
  });
}

module.exports = { assertPilotTarget, isRelatedOutdoorPair, buildVideoCard, assertVideoCardPersisted };
