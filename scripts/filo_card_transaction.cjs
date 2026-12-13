'use strict';

const assert = require('node:assert/strict');

const BASE = 'https://ifilo.net';
const VAULT_BASE = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const REPOSITORY = 'Mehran0960/Goushibaaz';
const ALLOWED_VIDEO_CODE = '4VnDscA';
const AUDIENCE = 'filo-card-rollback-vault';

function isFlag(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'True';
}

function normalizeEditResponse(payload, expectedVideoCode) {
  if (!payload || typeof payload !== 'object') throw new Error('filo_edit_response_invalid');
  if (isFlag(payload.isLockEdit)) throw new Error('filo_video_locked');
  const video = payload.video;
  if (!video || typeof video !== 'object' || Array.isArray(video)) throw new Error('filo_video_model_missing');

  const returnedCode = String(video.video_code || video.videoCode || video.code || '');
  if (returnedCode !== expectedVideoCode) throw new Error('filo_video_code_mismatch');
  const statusId = Number(video.status_id ?? video.statusId);
  if (!Number.isFinite(statusId) || statusId !== 1) throw new Error('filo_video_not_public_status_1');
  if (video.id === null || video.id === undefined || String(video.id).trim() === '') {
    throw new Error('filo_video_id_missing');
  }
  if (!String(video.title || '').trim()) throw new Error('filo_video_title_missing');

  const cards = Array.isArray(video.cards) ? video.cards : [];
  if (cards.length > 5) throw new Error('filo_card_count_invalid');

  return {
    id: video.id,
    title: String(video.title ?? ''),
    description: String(video.description ?? ''),
    playlist_id: video.playlist_id ?? 0,
    category_id: video.category_id ?? 0,
    has_comment: Boolean(video.has_comment),
    allow_download: Boolean(video.allow_download),
    only_in_filo: Number(video.only_in_filo) || 0,
    lat: 0,
    lng: 0,
    status_id: video.status_id,
    image_name: '',
    made_for_kids: Boolean(video.made_for_kids),
    over18: Boolean(video.over18),
    can_republish: Boolean(video.can_republish),
    made_by_me: Boolean(video.made_by_me),
    is_republish: payload.isRepublish,
    cards: JSON.parse(JSON.stringify(cards)),
    video_url: String(video.video_url ?? ''),
    jost_save_cards: false,
    subtitle_file_name: String(video.subtitle_file_name || video.subtitleFileName || ''),
  };
}

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('github_oidc_environment_missing');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', AUDIENCE);
  const response = await fetch(url, {
    headers: { Authorization: 'bearer ' + requestToken },
  });
  if (!response.ok) throw new Error('github_oidc_token_request_' + response.status);
  const data = await response.json();
  if (!data.value) throw new Error('github_oidc_token_missing');
  return data.value;
}

async function findAccountVideo(page, expectedCode) {
  for (let pageNumber = 1; pageNumber <= 6; pageNumber += 1) {
    const response = await page.request.post(BASE + '/api/v1/my/videos', {
      data: { status: 1, page: pageNumber, rowCount: 24, title: '' },
      headers: { Accept: 'application/json' },
      timeout: 20000,
    });
    if (!response.ok()) throw new Error('account_video_list_http_' + response.status());
    const payload = await response.json();
    const data = payload && (payload.data ?? payload.d ?? payload);
    const rows = Array.isArray(data) ? data
      : data && Array.isArray(data.items) ? data.items
      : Array.isArray(payload.items) ? payload.items
      : [];
    const selected = rows.find(item =>
      item && String(item.video_code || item.videoCode || '') === expectedCode
    );
    if (selected) {
      const status = Number(selected.status_id ?? selected.statusId ?? 0);
      if (status !== 1) throw new Error('account_video_not_public_status_1');
      return selected;
    }
    if (rows.length < 24) break;
  }
  throw new Error('target_video_not_found_in_authenticated_account_list');
}

async function backupAndVerify(snapshot, videoCode) {
  const token = await getOidcToken();
  const transactionId = 'pilot-' + videoCode;
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json',
  };
  const create = await fetch(VAULT_BASE + '/v1/backups', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      repository: REPOSITORY,
      videoCode,
      transactionId,
      snapshot,
    }),
  });
  const createBody = await create.json();
  if (create.status !== 201 && create.status !== 409) {
    throw new Error('vault_backup_create_failed_' + create.status + '_' + JSON.stringify(createBody));
  }

  const query = new URLSearchParams({ repository: REPOSITORY, videoCode });
  const read = await fetch(VAULT_BASE + '/v1/backups/' + transactionId + '?' + query, {
    headers: { Authorization: 'Bearer ' + token },
  });
  const readBody = await read.json();
  if (!read.ok) throw new Error('vault_backup_read_failed_' + read.status + '_' + JSON.stringify(readBody));
  assert.deepStrictEqual(readBody.snapshot, snapshot, 'vault_snapshot_mismatch');
  return { backupId: transactionId, created: create.status === 201, store: readBody.store || 'D1' };
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  if (repository !== REPOSITORY) throw new Error('repository_not_allowlisted');
  const videoCode = String(process.env.VIDEO_CODE || '');
  if (videoCode !== ALLOWED_VIDEO_CODE) throw new Error('video_code_not_allowlisted');

  const username = String(process.env.FILO_USER || '').trim();
  const password = String(process.env.FILO_PASS || '').trim();
  if (!username || !password) throw new Error('filo_credentials_missing');

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('filo_login_not_verified');
    const accountVideo = await findAccountVideo(page, videoCode);

    const responsePromise = page.waitForResponse(response =>
      new URL(response.url()).hostname === 'ifilo.net' &&
      new URL(response.url()).pathname === '/api/v1/video/edit' &&
      response.request().method() === 'POST'
    );
    const navigation = await page.goto(BASE + '/video/edit?c=' + encodeURIComponent(videoCode), {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    if (navigation && navigation.status() >= 400) throw new Error('filo_edit_route_http_' + navigation.status());
    const editResponse = await responsePromise;
    if (!editResponse.ok()) throw new Error('filo_edit_api_http_' + editResponse.status());
    const payload = await editResponse.json();

    await page.waitForFunction(() => {
      const field = document.querySelector('input[name="title"]');
      return Boolean(field && field.offsetParent !== null && String(field.value || '').trim());
    }, undefined, { timeout: 10000 });

    const formTitle = await page.locator('input[name="title"]').inputValue();
    const snapshot = normalizeEditResponse(payload, videoCode);
    if (formTitle !== snapshot.title) throw new Error('filo_form_title_model_mismatch');

    if (String(accountVideo.title || '') !== snapshot.title) throw new Error('account_list_title_model_mismatch');
    const duration = Number(accountVideo.duration || payload.video.duration || payload.video.video_duration || 0);
    if (!Number.isFinite(duration) || duration < 10) throw new Error('filo_video_duration_invalid');

    const result = await backupAndVerify(snapshot, videoCode);
    console.log(JSON.stringify({
      mode: 'backup-only',
      repository,
      videoCode,
      title: snapshot.title.slice(0, 120),
      statusId: snapshot.status_id,
      duration,
      cardCount: snapshot.cards.length,
      backupId: result.backupId,
      backupCreated: result.created,
      backupStore: result.store,
      encryptedRoundTripVerified: true,
      filoPutSent: false,
      cardSaved: false,
      videoMetadataChanged: false,
    }));
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(String(error && error.message || error));
    process.exitCode = 1;
  });
}

module.exports = { normalizeEditResponse };
