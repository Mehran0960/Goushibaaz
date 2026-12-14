'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const REPOSITORY = 'Mehran0960/Goushibaaz';
const CUTOFF = Date.parse('2026-12-14T00:00:00Z');
const NATIVE_LEDGER = path.join('state', 'filo-native-republished.json');
const EXTERNAL_LEDGER = path.join('state', 'filo-published.json');
const CARD_STATE = path.join('state', 'filo-card-automation.json');
const MAX_TARGET_CHECKS = 12;
const DEFER_MS = 6 * 60 * 60 * 1000;

function readJson(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : fallback;
  } catch {
    return fallback;
  }
}

function readCardState() {
  const state = readJson(CARD_STATE, {});
  if (!state.processed || typeof state.processed !== 'object') state.processed = {};
  if (!state.deferred || typeof state.deferred !== 'object') state.deferred = {};
  state.schemaVersion = 1;
  return state;
}

function extractCode(post) {
  const direct = String(post && (post.newVideoCode || post.videoCode || post.video_code) || '').trim();
  if (/^[A-Za-z0-9]{6,16}$/.test(direct)) return direct;
  const url = String(post && (post.postUrl || post.publicUrl || post.videoUrl) || '');
  const match = url.match(/\/v\/([A-Za-z0-9]{6,16})(?:[/?#]|$)/);
  return match ? match[1] : '';
}

function timestampOf(post) {
  const raw = post && (post.submittedAt || post.attemptedAt || post.publishedAt || post.createdAt);
  const ts = Date.parse(String(raw || ''));
  return Number.isFinite(ts) ? ts : 0;
}

function collectDueTargets(nativeLedger, externalLedger, cardState, now = Date.now()) {
  const byCode = new Map();
  const sources = [
    { name: 'native', posts: Array.isArray(nativeLedger && nativeLedger.posts) ? nativeLedger.posts : [] },
    { name: 'external', posts: Array.isArray(externalLedger && externalLedger.posts) ? externalLedger.posts : [] }
  ];
  for (const source of sources) {
    for (const post of source.posts) {
      if (!post || post.status !== 'public_verified') continue;
      const code = extractCode(post);
      const submittedAt = timestampOf(post);
      if (!code || submittedAt < CUTOFF || submittedAt > now + 5 * 60 * 1000) continue;
      if (cardState.processed[code]) continue;
      const deferred = cardState.deferred[code];
      if (deferred && now - Date.parse(deferred.checkedAt || '') < DEFER_MS) continue;
      const previous = byCode.get(code);
      const item = {
        videoCode: code,
        submittedAt,
        source: source.name,
        title: String(post.repostTitle || post.title || post.sourceTitle || '').slice(0, 180)
      };
      if (!previous || submittedAt < previous.submittedAt) byCode.set(code, item);
    }
  }
  return [...byCode.values()].sort((a, b) => a.submittedAt - b.submittedAt);
}

function hasDueCandidates() {
  const state = readCardState();
  return collectDueTargets(
    readJson(NATIVE_LEDGER, { posts: [] }),
    readJson(EXTERNAL_LEDGER, { posts: [] }),
    state
  ).length > 0;
}

function tokens(value) {
  const stop = new Set([
    'برای','این','آن','یک','از','با','در','به','تا','و','یا','که','را','می','شود','شد','است','های','تر',
    'the','and','for','with','from','this','that','your','you','are','how','what','video','clip','short'
  ]);
  return new Set(String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/u)
    .map(x => x.trim()).filter(x => x.length >= 3 && !stop.has(x)));
}

function selectRelatedVideo(target, items) {
  const targetTokens = tokens(target.title);
  const targetCategory = String(target.category_id || target.categoryId || '').trim();
  const targetUser = target.user_id == null ? '' : String(target.user_id);
  const candidates = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || Number(item.status_id) !== 1 || Number(item.duration || 0) < 8) continue;
    const code = String(item.video_code || item.videoCode || '').trim();
    if (!/^[A-Za-z0-9]{6,16}$/.test(code) || code === String(target.video_code || target.videoCode || '')) continue;
    if (targetUser && item.user_id != null && targetUser !== String(item.user_id)) continue;
    const itemTokens = tokens(item.title);
    const overlap = [...targetTokens].filter(token => itemTokens.has(token));
    const category = String(item.category_id || item.categoryId || '').trim();
    const sameCategory = Boolean(targetCategory && category && targetCategory === category);
    if (!(overlap.length >= 2 || (sameCategory && overlap.length >= 1))) continue;
    candidates.push({ item, score: overlap.length + (sameCategory ? 1 : 0), overlapCount: overlap.length });
  }
  candidates.sort((a, b) => b.score - a.score || b.overlapCount - a.overlapCount);
  if (!candidates.length) return null;
  if (candidates.length > 1 && candidates[0].score === candidates[1].score) return null;
  return candidates[0].item;
}

function toStartTime(seconds) {
  const value = Math.max(0, Math.trunc(seconds));
  return [Math.floor(value / 3600), Math.floor((value % 3600) / 60), value % 60];
}

function buildAutoCards(snapshot, target, related) {
  const cards = Array.isArray(snapshot.cards) ? snapshot.cards : [];
  if (cards.length > 5) throw new Error('existing_card_count_invalid');
  const added = [];
  const duration = Math.trunc(Number(target.duration || 0));
  if (duration < 12) return added;
  const followTime = Math.max(5, Math.min(duration - 5, Math.floor(duration * 0.76)));
  if (!cards.some(card => card && card.type === 'f')) {
    added.push({ type: 'f', startTime: toStartTime(followTime), data: '', position: 1 });
  }
  const hasVideoCard = cards.some(card => card && card.type === 'v');
  if (related && !hasVideoCard && duration >= 24 && cards.length + added.length < 5) {
    const videoTime = Math.max(5, Math.floor(duration * 0.42));
    if (followTime - videoTime >= 5 && videoTime < duration - 5) {
      added.unshift({
        type: 'v',
        startTime: toStartTime(videoTime),
        data: structuredClone(related),
        position: 0
      });
    }
  }
  return added.slice(0, Math.max(0, 5 - cards.length));
}

function assertPersistedAutoCards(actual, expected) {
  for (const card of expected) {
    const matches = (actual || []).filter(item =>
      item && item.type === card.type &&
      JSON.stringify(item.startTime) === JSON.stringify(card.startTime) &&
      Number(item.position) === Number(card.position) &&
      (card.type !== 'v' || String(item.data && item.data.video_code || '') === String(card.data.video_code))
    );
    assert.equal(matches.length, 1, 'auto_card_missing_or_duplicate');
    if (card.type === 'v') {
      const saved = matches[0].data || {};
      assert.equal(String(saved.title || ''), String(card.data.title || ''), 'auto_video_card_title_mismatch');
      assert.equal(Number(saved.duration || 0), Number(card.data.duration || 0), 'auto_video_card_duration_mismatch');
      assert.equal(String(saved.image_path || ''), String(card.data.image_path || ''), 'auto_video_card_image_mismatch');
    } else {
      assert.equal(matches[0].data, '', 'auto_follow_card_data_mismatch');
    }
  }
}

function writeCardState(state) {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(CARD_STATE), { recursive: true });
  fs.writeFileSync(CARD_STATE, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

async function parseResponse(response, label) {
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
  const body = await parseResponse(await fetch(url, {
    headers: { Authorization: 'bearer ' + requestToken }
  }), 'github_oidc');
  if (!body.value) throw new Error('github_oidc_token_missing');
  return body.value;
}

async function vaultBackup(token, videoCode, transactionId, snapshot) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const create = await fetch(VAULT + '/v1/backups', {
    method: 'POST', headers,
    body: JSON.stringify({ repository: REPOSITORY, videoCode, transactionId, snapshot })
  });
  await parseResponse(create, 'vault_backup_create');
  if (create.status !== 201) throw new Error('vault_backup_create_unexpected_status_' + create.status);
  const query = new URLSearchParams({ repository: REPOSITORY, videoCode });
  const read = await fetch(VAULT + '/v1/backups/' + transactionId + '?' + query, {
    headers: { Authorization: 'Bearer ' + token }
  });
  const result = await parseResponse(read, 'vault_backup_read');
  assert.deepStrictEqual(result.snapshot, snapshot, 'vault_backup_round_trip_mismatch');
}

async function readEditModel(request, videoCode) {
  const response = await request.post(BASE + '/api/v1/video/edit', {
    data: { c: videoCode, id: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  const body = await parseResponse(response, 'filo_edit_read');
  if (!body.video) throw new Error('filo_edit_video_missing');
  const actualCode = String(body.video.video_code || body.video.videoCode || '');
  if (actualCode !== videoCode) throw new Error('filo_edit_video_identity_mismatch');
  const { buildFormModel } = require('./filo_card_apply_pilot.cjs');
  return { body, video: body.video, model: buildFormModel(body.video, body.isRepublish) };
}

async function readMyVideos(request) {
  const response = await request.post(BASE + '/api/v1/my/videos', {
    data: { status: 1, page: 1, rowCount: 50, title: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  const body = await parseResponse(response, 'filo_my_videos_read');
  return Array.isArray(body.items) ? body.items : [];
}

async function putEditModel(request, payload) {
  const response = await request.put(BASE + '/api/v1/video/edit', {
    data: payload,
    headers: { Accept: 'application/json' },
    timeout: 25000
  });
  const body = await parseResponse(response, 'filo_edit_write');
  if (body.s !== true && body.s !== 1) throw new Error('filo_edit_write_rejected');
}

async function runAutoApply() {
  if (process.env.GITHUB_REPOSITORY !== REPOSITORY) throw new Error('repository_not_allowlisted');
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('transaction_must_run_on_main');
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_credentials_missing');

  const cardState = readCardState();
  const targets = collectDueTargets(
    readJson(NATIVE_LEDGER, { posts: [] }),
    readJson(EXTERNAL_LEDGER, { posts: [] }),
    cardState
  ).slice(0, MAX_TARGET_CHECKS);
  if (!targets.length) {
    console.log(JSON.stringify({ result: 'no_due_candidate', repository: REPOSITORY }));
    return;
  }

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const writeGuard = { enabled: false, count: 0 };

  try {
    const loginResult = await login(page);
    if (!loginResult || loginResult.authenticated !== true) throw new Error('filo_login_not_verified');
    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const requestPath = new URL(request.url()).pathname;
      const readPost = method === 'POST' && [
        '/api/v1/video/edit', '/api/v1/playlist/get-my-list', '/api/v1/my/videos'
      ].includes(requestPath);
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) await route.continue();
      else if (method === 'PUT' && requestPath === '/api/v1/video/edit' &&
          writeGuard.enabled && writeGuard.count < 2) {
        writeGuard.count += 1;
        await route.continue();
      } else {
        await route.abort('blockedbyclient');
      }
    });

    const title = await page.title();
    let deferredCount = 0;
    for (const target of targets) {
      try {
        const editPage = await page.goto(BASE + '/video/edit?c=' + encodeURIComponent(target.videoCode), {
          waitUntil: 'domcontentloaded', timeout: 30000
        });
        if (!editPage || editPage.status() >= 400) throw new Error('filo_edit_page_unavailable');
        const titleField = page.locator('input[name="title"]');
        await titleField.waitFor({ state: 'visible', timeout: 20000 });
        const current = await readEditModel(page.request, target.videoCode);
        const video = current.video;
        if (current.body.isLockEdit === true || Number(video.status_id) !== 1) {
          cardState.deferred[target.videoCode] = {
            checkedAt: new Date().toISOString(),
            reason: current.body.isLockEdit === true ? 'edit_locked' : 'not_public'
          };
          deferredCount++;
          continue;
        }
        if (!String(video.title || '').trim() ||
            String(await titleField.inputValue()).trim() !== String(video.title).trim()) {
          throw new Error('filo_edit_form_title_mismatch');
        }
        const snapshot = current.model;
        if (snapshot.cards.length > 5) throw new Error('existing_card_count_invalid');
        const related = await readMyVideos(page.request);
        const relatedVideo = selectRelatedVideo(video, related);
        const additions = buildAutoCards(snapshot, video, relatedVideo);
        if (!additions.length) {
          const hasFollow = snapshot.cards.some(card => card && card.type === 'f');
          const hasVideo = snapshot.cards.some(card => card && card.type === 'v');
          if (hasFollow && !hasVideo && !relatedVideo && Number(video.duration || 0) >= 24 && snapshot.cards.length < 5) {
            cardState.deferred[target.videoCode] = {
              checkedAt: new Date().toISOString(),
              reason: 'no_relevant_public_related_video_yet'
            };
            deferredCount++;
            continue;
          }
          cardState.processed[target.videoCode] = {
            status: 'no_change_needed',
            processedAt: new Date().toISOString(),
            reason: snapshot.cards.length >= 5 ? 'card_limit_or_existing_cards' : 'all_available_cards_already_present_or_video_too_short',
            source: target.source
          };
          delete cardState.deferred[target.videoCode];
          writeCardState(cardState);
          console.log(JSON.stringify({
            result: 'no_change_needed',
            repository: REPOSITORY,
            videoCode: target.videoCode,
            cardCount: snapshot.cards.length
          }));
          return;
        }

        const token = await getOidcToken();
        const transactionId = 'goushibaaz-auto-' + process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT;
        await vaultBackup(token, target.videoCode, transactionId, snapshot);

        const updated = { ...snapshot, cards: [...snapshot.cards, ...additions], jost_save_cards: true };
        writeGuard.enabled = true;
        try {
          await putEditModel(page.request, updated);
          const verified = await readEditModel(page.request, target.videoCode);
          assert.deepStrictEqual(
            verified.model.cards.slice(0, snapshot.cards.length),
            snapshot.cards,
            'preexisting_cards_changed'
          );
          assert.equal(verified.model.cards.length, updated.cards.length, 'saved_card_count_mismatch');
          assertPersistedAutoCards(verified.model.cards, additions);
          const { normalizeMetadata } = require('./filo_card_apply_pilot.cjs');
          assert.deepStrictEqual(normalizeMetadata(verified.model), normalizeMetadata(snapshot), 'metadata_changed');
          const completeCards = verified.model.cards;
          const awaitingRelated = Number(video.duration || 0) >= 24 &&
            !completeCards.some(card => card && card.type === 'v') && completeCards.length < 5;
          if (awaitingRelated) {
            delete cardState.processed[target.videoCode];
            cardState.deferred[target.videoCode] = {
              checkedAt: new Date().toISOString(),
              reason: 'follow_saved_waiting_for_relevant_related_video'
            };
          } else {
            cardState.processed[target.videoCode] = {
              status: 'saved_and_verified',
              processedAt: new Date().toISOString(),
              source: target.source,
              addedTypes: additions.map(card => card.type),
              relatedVideoCode: (additions.find(card => card.type === 'v') || {}).data
                ? additions.find(card => card.type === 'v').data.video_code : null,
              transactionId
            };
            delete cardState.deferred[target.videoCode];
          }
          writeCardState(cardState);
          console.log(JSON.stringify({
            result: 'saved_and_verified',
            repository: REPOSITORY,
            videoCode: target.videoCode,
            addedTypes: additions.map(card => card.type),
            relatedVideoCode: (additions.find(card => card.type === 'v') || {}).data
              ? additions.find(card => card.type === 'v').data.video_code : null,
            awaitingRelatedVideo: awaitingRelated,
            cardCount: verified.model.cards.length,
            backupRetained: true,
            metadataPreserved: true
          }));
          return;
        } catch (verificationError) {
          try {
            await putEditModel(page.request, { ...snapshot, jost_save_cards: true });
            const restored = await readEditModel(page.request, target.videoCode);
            assert.deepStrictEqual(restored.model.cards, snapshot.cards, 'rollback_cards_mismatch');
            const { normalizeMetadata } = require('./filo_card_apply_pilot.cjs');
            assert.deepStrictEqual(normalizeMetadata(restored.model), normalizeMetadata(snapshot), 'rollback_metadata_mismatch');
            throw new Error('verification_failed_but_original_model_restored:' +
              String(verificationError.message || verificationError) + '; backup=' + transactionId);
          } catch (rollbackError) {
            if (String(rollbackError.message || '').startsWith('verification_failed_but_original_model_restored:')) {
              throw rollbackError;
            }
            throw new Error('CRITICAL_ROLLBACK_FAILED:' +
              String(rollbackError.message || rollbackError) + '; backup=' + transactionId);
          }
        }
      } catch (error) {
        if (String(error && error.message || error).includes('not_public') ||
            String(error && error.message || error).includes('edit_locked')) {
          cardState.deferred[target.videoCode] = {
            checkedAt: new Date().toISOString(),
            reason: String(error.message || error).slice(0, 100)
          };
          deferredCount++;
          continue;
        }
        throw error;
      }
    }
    writeCardState(cardState);
    console.log(JSON.stringify({
      result: 'no_public_target_ready',
      repository: REPOSITORY,
      checked: targets.length,
      deferred: deferredCount
    }));
  } finally {
    await browser.close().catch(() => {});
  }
}

if (process.argv.includes('--check-due')) {
  const due = hasDueCandidates();
  console.log(JSON.stringify({ due }));
  process.exitCode = due ? 0 : 1;
} else if (require.main === module) {
  runAutoApply().catch(error => {
    console.error('FILO_CARD_AUTO_APPLY_FAILED', String(error && error.message || error).slice(0, 300));
    process.exitCode = 1;
  });
}

module.exports = {
  collectDueTargets,
  selectRelatedVideo,
  buildAutoCards,
  assertPersistedAutoCards,
  hasDueCandidates
};
