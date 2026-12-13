'use strict';

const assert = require('node:assert/strict');
const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const PILOT_VIDEO_CODE = 'Bgt6LRt';
const PILOT_START_SECONDS = 30;

function buildFormModel(video, isRepublish) {
  if (!video || typeof video !== 'object' || Array.isArray(video)) throw new Error('edit_video_model_missing');
  return {
    id: video.id,
    title: video.title ?? '',
    description: video.description ?? '',
    playlist_id: video.playlist_id ?? 0,
    category_id: video.category_id ?? 0,
    status_id: video.status_id ?? '',
    has_comment: !!video.has_comment,
    allow_download: !!video.allow_download,
    only_in_filo: Number(video.only_in_filo) || 0,
    lat: 0,
    lng: 0,
    image_name: '',
    made_for_kids: !!video.made_for_kids,
    over18: !!video.over18,
    can_republish: !!video.can_republish,
    made_by_me: !!video.made_by_me,
    is_republish: !!isRepublish,
    video_url: video.video_url || '',
    cards: Array.isArray(video.cards) ? structuredClone(video.cards) : [],
    jost_save_cards: false,
    subtitle_file_name: video.subtitle_file_name || video.subtitleFileName || '',
  };
}

function normalizeMetadata(model) {
  return {
    id: String(model.id ?? ''),
    title: String(model.title ?? ''),
    description: String(model.description ?? ''),
    playlist_id: String(model.playlist_id ?? 0),
    category_id: String(model.category_id ?? 0),
    status_id: String(model.status_id ?? ''),
    has_comment: !!model.has_comment,
    allow_download: !!model.allow_download,
    only_in_filo: Number(model.only_in_filo) || 0,
    lat: Number(model.lat) || 0,
    lng: Number(model.lng) || 0,
    image_name: String(model.image_name ?? ''),
    made_for_kids: !!model.made_for_kids,
    over18: !!model.over18,
    can_republish: !!model.can_republish,
    made_by_me: !!model.made_by_me,
    is_republish: !!model.is_republish,
    video_url: String(model.video_url ?? ''),
    subtitle_file_name: String(model.subtitle_file_name ?? ''),
  };
}

function buildFollowCard(startSeconds) {
  const seconds = Number(startSeconds);
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 86399) throw new Error('invalid_follow_card_time');
  return { type: 'f', startTime: [0, 0, seconds], data: '', position: 1 };
}

function assertPilotTarget(repository, videoCode, startSeconds) {
  if (repository !== 'Mehran0960/Goushibaaz') throw new Error('pilot_repo_not_allowlisted');
  if (videoCode !== PILOT_VIDEO_CODE) throw new Error('pilot_video_code_not_allowlisted');
  if (Number(startSeconds) !== PILOT_START_SECONDS) throw new Error('pilot_time_not_allowlisted');
}

async function parseJsonResponse(response, label) {
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(label + '_invalid_json_http_' + response.status()); }
  if (!response.ok) throw new Error(label + '_http_' + response.status());
  return body;
}

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('github_oidc_environment_missing');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', 'filo-card-rollback-vault');
  const response = await fetch(url, { headers: { Authorization: 'bearer ' + requestToken } });
  const body = await parseJsonResponse(response, 'github_oidc');
  if (!body.value) throw new Error('github_oidc_token_missing');
  return body.value;
}

async function vaultBackup(token, repository, videoCode, transactionId, snapshot) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const create = await fetch(VAULT + '/v1/backups', {
    method: 'POST', headers,
    body: JSON.stringify({ repository, videoCode, transactionId, snapshot }),
  });
  const createBody = await parseJsonResponse(create, 'vault_backup_create');
  if (create.status !== 201) throw new Error('vault_backup_create_unexpected_status_' + create.status);
  const query = new URLSearchParams({ repository, videoCode });
  const read = await fetch(VAULT + '/v1/backups/' + transactionId + '?' + query, {
    headers: { Authorization: 'Bearer ' + token },
  });
  const readBody = await parseJsonResponse(read, 'vault_backup_read');
  assert.deepStrictEqual(readBody.snapshot, snapshot, 'vault_backup_round_trip_mismatch');
  return { headers, createBody };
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
  const startSeconds = Number(process.env.START_SECONDS || 0);
  assertPilotTarget(repository, videoCode, startSeconds);
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('transaction_must_run_on_main');
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_credentials_missing');

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let transactionId = '';
  let saveSubmitted = false;

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('filo_login_not_verified');

    // Block every page-originated mutation. The explicit APIRequestContext PUT below
    // is the only write path and is reached only after the encrypted backup round-trip.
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
    if (!String(video.title || '').trim()) throw new Error('filo_video_title_missing');
    if (Number(video.duration || 0) <= startSeconds + 5) throw new Error('follow_card_time_after_video_end');
    if (String(await titleField.inputValue()).trim() !== String(video.title).trim()) {
      throw new Error('filo_edit_form_title_mismatch');
    }

    const snapshot = current.model;
    if (snapshot.cards.length > 5) throw new Error('existing_card_count_invalid');
    const alreadyPresent = snapshot.cards.some(card =>
      card && card.type === 'f' && card.data === '' &&
      Array.isArray(card.startTime) && card.startTime.length === 3 &&
      Number(card.startTime[0]) === 0 && Number(card.startTime[1]) === 0 &&
      Number(card.startTime[2]) === startSeconds && Number(card.position) === 1
    );
    if (alreadyPresent) {
      console.log(JSON.stringify({ result: 'already_present', repository, videoCode, cardSaved: true, changed: false }));
      return;
    }
    if (snapshot.cards.length >= 5) throw new Error('maximum_card_count_reached');

    const token = await getOidcToken();
    transactionId = 'goushibaaz-follow-' + process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT;
    await vaultBackup(token, repository, videoCode, transactionId, snapshot);

    const card = buildFollowCard(startSeconds);
    const updated = { ...snapshot, cards: [...snapshot.cards, card], jost_save_cards: true };
    saveSubmitted = true;
    await putEditModel(page.request, updated);

    try {
      const verified = await readEditModel(page.request, videoCode);
      assert.deepStrictEqual(verified.model.cards, updated.cards, 'saved_card_array_mismatch');
      for (const key of Object.keys(snapshot)) {
        if (key === 'cards' || key === 'jost_save_cards') continue;
        assert.deepStrictEqual(normalizeMetadata(verified.model), normalizeMetadata(snapshot), 'metadata_changed');
      }
      console.log(JSON.stringify({
        result: 'saved_and_verified',
        repository,
        videoCode,
        videoTitle: String(video.title).slice(0, 180),
        transactionId,
        card: { type: 'f', startTime: [0, 0, startSeconds], data: '', position: 1 },
        cardCount: verified.model.cards.length,
        encryptedBackupRetained: true,
        metadataPreserved: true,
        published: false,
        deleted: false,
      }));
    } catch (verificationError) {
      // Restore the exact pre-transaction form model from the in-memory copy,
      // which was already round-trip verified in the encrypted rollback vault.
      const restorePayload = { ...snapshot, jost_save_cards: true };
      try {
        await putEditModel(page.request, restorePayload);
        const restored = await readEditModel(page.request, videoCode);
        assert.deepStrictEqual(restored.model.cards, snapshot.cards, 'rollback_card_array_mismatch');
        for (const key of Object.keys(snapshot)) {
          if (key === 'cards' || key === 'jost_save_cards') continue;
          assert.deepStrictEqual(normalizeMetadata(restored.model), normalizeMetadata(snapshot), 'rollback_metadata_mismatch');
        }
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

module.exports = { buildFormModel, buildFollowCard, assertPilotTarget, normalizeMetadata };
