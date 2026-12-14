'use strict';

const assert = require('node:assert/strict');
const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const CODE_PATTERN = /^[A-Za-z0-9_-]{5,40}$/;
const STOP_WORDS = new Set([
  'و','در','به','از','با','برای','که','این','آن','یک','را','تا','روی','اما','یا','هم','های','ها',
  'the','and','for','with','from','this','that','your','you','are','how','what','video','فیلم','ویدئو','ویدیو'
]);

function titleTokens(value) {
  const clean = String(value || '').normalize('NFKC')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .toLowerCase();
  return new Set(clean.match(/[\p{L}\p{N}]{2,}/gu)?.filter(token =>
    token.length >= 2 && !STOP_WORDS.has(token)
  ) || []);
}

function relatedVideoScore(target, candidate) {
  if (!target || !candidate) return null;
  const targetCode = String(target.video_code || target.videoCode || '');
  const candidateCode = String(candidate.video_code || candidate.videoCode || '');
  if (!CODE_PATTERN.test(candidateCode) || candidateCode === targetCode) return null;
  if (Number(candidate.status_id) !== 1 || !String(candidate.title || '').trim()) return null;
  if (target.user_id != null && candidate.user_id != null &&
      String(target.user_id) !== String(candidate.user_id)) return null;

  const left = titleTokens([target.title, target.category_name].filter(Boolean).join(' '));
  const right = titleTokens([candidate.title, candidate.category_name].filter(Boolean).join(' '));
  const overlap = [...left].filter(token => right.has(token)).length;
  const union = new Set([...left, ...right]).size;
  const jaccard = union ? overlap / union : 0;
  const targetCategory = Number(target.category_id || 0);
  const candidateCategory = Number(candidate.category_id || 0);
  const sameCategory = targetCategory > 1 && targetCategory === candidateCategory;
  if (!(overlap >= 2 && jaccard >= 0.12) && !(sameCategory && overlap >= 1)) return null;
  return Math.round((jaccard * 5 + overlap * 0.15 + (sameCategory ? 1 : 0)) * 1000) / 1000;
}

function selectRelatedVideo(target, rows) {
  const candidates = (Array.isArray(rows) ? rows : [])
    .map(video => ({ video, score: relatedVideoScore(target, video) }))
    .filter(item => item.score !== null)
    .sort((a, b) => b.score - a.score ||
      String(b.video.create_date || b.video.created_at || '').localeCompare(String(a.video.create_date || a.video.created_at || '')));
  return candidates.length ? { ...candidates[0].video, _cardRelevanceScore: candidates[0].score } : null;
}

function cardTimes(duration) {
  const length = Math.floor(Number(duration) || 0);
  if (length < 18) throw new Error('video_too_short_for_cards');
  const latest = length - 8;
  const follow = Math.max(5, Math.min(30, Math.floor(length * 0.28)));
  const related = Math.max(follow + 5, Math.min(latest, Math.floor(length * 0.76)));
  return { follow: Math.min(follow, latest), related: related > follow ? related : null };
}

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

function buildCardsToAdd(snapshot, relatedVideo, duration) {
  const cards = Array.isArray(snapshot.cards) ? snapshot.cards : [];
  if (cards.length > 5) throw new Error('existing_card_count_invalid');
  const times = cardTimes(duration);
  const additions = [];
  const hasFollow = cards.some(card => card && card.type === 'f');
  if (!hasFollow) {
    additions.push({ type: 'f', startTime: [0, 0, times.follow], data: '', position: 1 });
  }
  if (relatedVideo && times.related !== null && cards.length + additions.length < 5) {
    const relatedCode = String(relatedVideo.video_code || relatedVideo.videoCode || '');
    const alreadyRelated = cards.some(card => card && card.type === 'v' &&
      card.data && typeof card.data === 'object' &&
      String(card.data.video_code || card.data.videoCode || '') === relatedCode);
    if (!alreadyRelated) {
      const data = { ...relatedVideo };
      delete data._cardRelevanceScore;
      additions.push({ type: 'v', startTime: [0, 0, times.related], data, position: 0 });
    }
  }
  if (cards.length + additions.length > 5) throw new Error('maximum_card_count_reached');
  return additions;
}

async function parseJsonResponse(response, label) {
  const raw = await response.text();
  let body;
  try { body = JSON.parse(raw); } catch { throw new Error(label + '_invalid_json_http_' + response.status()); }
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

async function listAccountVideos(request) {
  const rows = [];
  for (let page = 1; page <= 3; page += 1) {
    const response = await request.post(BASE + '/api/v1/my/videos', {
      data: { status: 1, page, rowCount: 24, title: '' },
      headers: { Accept: 'application/json' },
      timeout: 20000,
    });
    const payload = await parseJsonResponse(response, 'filo_my_videos');
    const data = payload && (payload.data ?? payload.d ?? payload);
    const items = Array.isArray(data) ? data
      : data && Array.isArray(data.items) ? data.items
      : Array.isArray(payload.items) ? payload.items
      : [];
    rows.push(...items);
    if (items.length < 24) break;
  }
  return rows;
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
  if (repository !== 'Mehran0960/Goushibaaz') throw new Error('automatic_card_repo_not_allowlisted');
  if (!CODE_PATTERN.test(videoCode)) throw new Error('video_code_invalid');
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('automatic_card_requires_main');
  const username = process.env.FILO_USER || '';
  const password = process.env.FILO_PASS || '';
  if (!username || !password) throw new Error('filo_credentials_missing');

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let writeStarted = false;

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('filo_login_not_verified');
    let writeEnabled = false;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const pathname = new URL(request.url()).pathname;
      const readPost = method === 'POST' && [
        '/api/v1/video/edit', '/api/v1/my/videos', '/api/v1/playlist/get-my-list'
      ].includes(pathname);
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) return route.continue();
      if (method === 'PUT' && pathname === '/api/v1/video/edit' && writeEnabled) return route.continue();
      return route.abort('blockedbyclient');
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
    if (String(await titleField.inputValue()).trim() !== String(video.title).trim()) {
      throw new Error('filo_edit_form_title_mismatch');
    }

    const relatedRows = await listAccountVideos(page.request);
    const relatedVideo = selectRelatedVideo(video, relatedRows);
    const additions = buildCardsToAdd(current.model, relatedVideo, video.duration);
    if (!additions.length) {
      console.log(JSON.stringify({
        result: 'already_complete_or_no_relevant_video',
        repository, videoCode, videoTitle: String(video.title).slice(0, 180),
        relatedVideoCode: relatedVideo && (relatedVideo.video_code || relatedVideo.videoCode) || null,
        cardCount: current.model.cards.length, changed: false
      }));
      return;
    }

    const token = await getOidcToken();
    const transactionId = 'goushibaaz-auto-cards-' + process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT;
    await vaultBackup(token, repository, videoCode, transactionId, current.model);
    const updated = { ...current.model, cards: [...current.model.cards, ...additions], jost_save_cards: true };

    writeEnabled = true;
    writeStarted = true;
    try {
      await putEditModel(page.request, updated);
      const verified = await readEditModel(page.request, videoCode);
      assert.deepStrictEqual(verified.model.cards, updated.cards, 'saved_card_array_mismatch');
      assert.deepStrictEqual(normalizeMetadata(verified.model), normalizeMetadata(current.model), 'metadata_changed');
      console.log(JSON.stringify({
        result: 'saved_and_verified',
        repository, videoCode, videoTitle: String(video.title).slice(0, 180),
        relatedVideoCode: relatedVideo && (relatedVideo.video_code || relatedVideo.videoCode) || null,
        addedCards: additions.map(card => ({
          type: card.type, startTime: card.startTime, position: card.position,
          relatedVideoCode: card.type === 'v' ? (card.data.video_code || card.data.videoCode) : null
        })),
        cardCount: verified.model.cards.length,
        encryptedBackupRetained: true, metadataPreserved: true,
        published: false, deleted: false
      }));
    } catch (verificationError) {
      const restore = { ...current.model, jost_save_cards: true };
      try {
        await putEditModel(page.request, restore);
        const restored = await readEditModel(page.request, videoCode);
        assert.deepStrictEqual(restored.model.cards, current.model.cards, 'rollback_card_array_mismatch');
        assert.deepStrictEqual(normalizeMetadata(restored.model), normalizeMetadata(current.model), 'rollback_metadata_mismatch');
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

module.exports = {
  titleTokens, relatedVideoScore, selectRelatedVideo,
  cardTimes, buildFormModel, normalizeMetadata, buildCardsToAdd
};
