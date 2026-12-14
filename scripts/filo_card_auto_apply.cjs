'use strict';

const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { login } = require('./filo_native_republish.cjs');
const { buildFormModel, buildFollowCard, normalizeMetadata } = require('./filo_card_apply_pilot.cjs');

const BASE = 'https://ifilo.net';
const VAULT = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const REPOSITORY = 'Mehran0960/Goushibaaz';
const VALID_STATUSES = new Set([
  'public_verified', 'published', 'submitted_pending_approval',
  'submitted_unconfirmed', 'submit_result_unconfirmed'
]);
const STOPWORDS = new Set([
  'و','در','به','از','با','برای','این','آن','یک','را','که','تا','اما','یا','هم','های',
  'جدید','کلیپ','ویدئو','ویدیو','فیلم','مدل','حجم','عدد','قسمت','شماره','آموزش','نحوه',
  'the','and','with','for','from','new','video','clip'
]);
const FAMILIES = {
  music: ['موسیقی','آهنگ','ترانه','موزیک','خوانندگی','سنتور','دف','ویولن','گیتار','نوازندگی','music','song'],
  nature: ['طبیعت','جنگل','کوه','گردش','سفر','دریا','کمپ','بیابان','طبیعی','forest','outdoor','camp'],
  automotive: ['خودرو','ماشین','موتور','رانندگی','اتومبیل','بوگیر','خوشبوکننده','car','auto'],
  food: ['آشپزی','غذا','خوراک','دستور','آشپز','نخود','عدس','لپه','لوبیا','برنج','شیرینی','کیک','food','cooking'],
  beauty: ['مو','پوست','عطر','آرایش','کرم','ریمل','شامپو','سرم','زیبایی','beauty','makeup'],
  sport: ['ورزش','تمرین','فیتنس','بدنسازی','عضله','گردن','دویدن','fitness','workout','sport'],
  animals: ['حیوان','سگ','گربه','پرنده','ماهی','حیات‌وحش','جانور','animal','pet'],
  knowledge: ['دانستنی','معما','چالش','جغرافیا','علم','سیاره','تاریخ','آزمایش','quiz','science'],
  finance: ['بورس','بازار','سرمایه','دلار','طلا','رمزارز','اقتصاد','finance','crypto'],
  tech: ['فناوری','موبایل','لپتاپ','هوش‌مصنوعی','کامپیوتر','گوشی','تکنولوژی','technology']
};

function normalizeText(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function tokens(value) {
  return new Set(normalizeText(value).split(/\s+/u)
    .filter(token => token.length > 2 && !STOPWORDS.has(token)));
}

function familyFor(value) {
  const text = normalizeText(value);
  return Object.entries(FAMILIES)
    .filter(([, terms]) => terms.some(term => text.includes(normalizeText(term))))
    .map(([family]) => family);
}

function relevance(target, candidate) {
  const a = tokens(target.title);
  const b = tokens(candidate.title);
  const shared = [...a].filter(token => b.has(token));
  const union = new Set([...a, ...b]).size || 1;
  const jaccard = shared.length / union;
  const af = familyFor(target.title);
  const bf = new Set(familyFor(candidate.title));
  const sameFamily = af.some(family => bf.has(family));
  const acceptable = (sameFamily && (shared.length >= 1 || af.length === 1)) ||
    (shared.length >= 2 && jaccard >= 0.18);
  return { acceptable, score: shared.length * 2 + (sameFamily ? 4 : 0) + jaccard, shared: shared.length, sameFamily };
}

function extractCode(value) {
  const match = String(value || '').match(/\/(?:v|video)\/([A-Za-z0-9_-]{5,40})/);
  return match ? match[1] : '';
}

function selectTargetWindow(records, runNumber = 1, hotLimit = 24, chunkSize = 96) {
  const hot = records.slice(0, hotLimit);
  const older = records.slice(hotLimit);
  if (!older.length) return hot;
  const chunkCount = Math.ceil(older.length / chunkSize);
  const run = Math.max(1, Number(runNumber) || 1);
  const bucket = (run - 1) % chunkCount;
  return [...hot, ...older.slice(bucket * chunkSize, (bucket + 1) * chunkSize)];
}

function loadTargets() {
  const records = [];
  const add = (code, title, at, status) => {
    const clean = String(code || '').trim();
    if (!/^[A-Za-z0-9_-]{5,40}$/.test(clean) || !VALID_STATUSES.has(String(status || ''))) return;
    records.push({ code: clean, title: String(title || ''), at: Date.parse(at || '') || 0 });
  };
  try {
    const state = JSON.parse(fs.readFileSync('state/filo-native-republished.json', 'utf8'));
    for (const post of Array.isArray(state.posts) ? state.posts : []) {
      add(post.newVideoCode, post.repostTitle || post.sourceTitle, post.submittedAt || post.at, post.status);
    }
  } catch {}
  try {
    const state = JSON.parse(fs.readFileSync('state/filo-published.json', 'utf8'));
    for (const post of Array.isArray(state.posts) ? state.posts : []) {
      add(post.videoCode || extractCode(post.postUrl), post.title || post.sourceTitle,
        post.submittedAt || post.publishedAt, post.status);
    }
  } catch {}
  records.sort((a, b) => b.at - a.at);
  const seen = new Set();
  const unique = records.filter(item => !seen.has(item.code) && seen.add(item.code));
  return selectTargetWindow(unique, Number(process.env.GITHUB_RUN_NUMBER || 1));
}

function toStartTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
}

function chooseCardTimes(duration) {
  const d = Math.floor(Number(duration) || 0);
  // Filo rejects suggested cards placed too close to the end of short videos.
  // Keep a conservative 10-second tail; skip videos too short for that margin.
  if (d < 15) return null;
  const latest = d - 10;
  const follow = Math.max(5, Math.min(30, Math.floor(d * 0.25), latest));
  const video = Math.min(90, latest, Math.max(follow + 2, Math.floor(d * 0.65)));
  return { follow, video: video > follow ? video : null };
}

function freePosition(cards, preferred) {
  const occupied = new Set((Array.isArray(cards) ? cards : []).map(card => Number(card && card.position)).filter(Number.isInteger));
  if (!occupied.has(preferred)) return preferred;
  for (let i = 0; i < 5; i++) if (!occupied.has(i)) return i;
  return -1;
}

function buildVideoCard(seconds, candidate, position) {
  if (!candidate || !candidate.video_code || !candidate.id || !candidate.title || !candidate.image_path) {
    throw new Error('related_video_object_incomplete');
  }
  return { type: 'v', startTime: toStartTime(seconds), data: structuredClone(candidate), position };
}

function loadMyVideos(request, pageNumber) {
  return request.post(BASE + '/api/v1/my/videos', {
    data: { status: 1, page: pageNumber, rowCount: 24, title: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  }).then(async response => {
    if (!response.ok()) throw new Error('my_videos_http_' + response.status());
    const body = await response.json();
    return Array.isArray(body.items) ? body.items : [];
  });
}

async function listProjectVideos(request, projectCodes) {
  const all = [];
  for (let page = 1; page <= 6; page++) {
    const items = await loadMyVideos(request, page);
    if (!items.length) break;
    all.push(...items.filter(item =>
      projectCodes.has(String(item.video_code || item.videoCode || '')) &&
      Number(item.status_id) === 1
    ));
    if (items.length < 24) break;
  }
  const seen = new Set();
  return all.filter(item => {
    const code = String(item.video_code || item.videoCode || '');
    if (!code || seen.has(code)) return false;
    seen.add(code);
    return true;
  });
}

async function readEditModel(request, videoCode) {
  const response = await request.post(BASE + '/api/v1/video/edit', {
    data: { c: videoCode, id: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000
  });
  if (!response.ok()) throw new Error('filo_edit_read_http_' + response.status());
  const body = await response.json();
  if (!body.video) throw new Error('filo_edit_video_missing');
  const actual = String(body.video.video_code || body.video.videoCode || '');
  if (actual !== videoCode) throw new Error('filo_edit_video_identity_mismatch');
  return { body, video: body.video, model: buildFormModel(body.video, body.isRepublish) };
}

async function getRelatedCandidate(request, target, projectVideos, projectCodes) {
  const ranked = projectVideos
    .filter(item => {
      const code = String(item.video_code || item.videoCode || '');
      return code && code !== String(target.video_code || target.videoCode || '') &&
        projectCodes.has(code) && Number(item.status_id) === 1;
    })
    .map(item => ({ item, match: relevance(target, item) }))
    .filter(row => row.match.acceptable)
    .sort((a, b) => b.match.score - a.match.score);
  for (const row of ranked.slice(0, 6)) {
    const code = String(row.item.video_code || row.item.videoCode || '');
    const detail = await readEditModel(request, code);
    const candidate = detail.video;
    if (detail.body.isLockEdit === true || Number(candidate.status_id) !== 1) continue;
    if (target.user_id != null && candidate.user_id != null &&
        String(target.user_id) !== String(candidate.user_id)) continue;
    if (!candidate.id || !candidate.title || !candidate.image_path || Number(candidate.duration || 0) <= 0) continue;
    return { candidate, match: row.match };
  }
  return null;
}

async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('github_oidc_environment_missing');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', 'filo-card-rollback-vault');
  const response = await fetch(url, {
    headers: { Authorization: 'bearer ' + requestToken },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('github_oidc_http_' + response.status);
  const body = await response.json();
  if (!body.value) throw new Error('github_oidc_token_missing');
  return body.value;
}

async function vaultBackup(token, videoCode, transactionId, snapshot) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const create = await fetch(VAULT + '/v1/backups', {
    method: 'POST', headers,
    body: JSON.stringify({ repository: REPOSITORY, videoCode, transactionId, snapshot }),
    signal: AbortSignal.timeout(20000)
  });
  if (create.status !== 201) throw new Error('vault_backup_create_failed_' + create.status);
  const query = new URLSearchParams({ repository: REPOSITORY, videoCode });
  const read = await fetch(VAULT + '/v1/backups/' + transactionId + '?' + query, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(20000)
  });
  if (!read.ok) throw new Error('vault_backup_read_failed_' + read.status);
  const body = await read.json();
  assert.deepStrictEqual(body.snapshot, snapshot, 'vault_backup_round_trip_mismatch');
}

async function putEditModel(request, payload) {
  const response = await request.put(BASE + '/api/v1/video/edit', {
    data: payload,
    headers: { Accept: 'application/json' },
    timeout: 25000
  });
  if (!response.ok()) throw new Error('filo_edit_write_http_' + response.status());
  const body = await response.json();
  if (body.s !== true && body.s !== 1) throw new Error('filo_edit_write_rejected');
}

function hasFollowCard(cards) {
  return (Array.isArray(cards) ? cards : []).some(card => card && card.type === 'f');
}
function hasVideoCard(cards) {
  return (Array.isArray(cards) ? cards : []).some(card => card && card.type === 'v');
}
function verifyVideoCard(cards, expected) {
  const matches = (Array.isArray(cards) ? cards : []).filter(card =>
    card && card.type === 'v' && card.data &&
    String(card.data.video_code || '') === String(expected.video_code)
  );
  assert.equal(matches.length, 1, 'saved_video_card_missing_or_duplicate');
  const actual = matches[0];
  assert.deepStrictEqual(actual.startTime, expected.startTime, 'saved_video_card_time_mismatch');
  assert.equal(Number(actual.position), Number(expected.position), 'saved_video_card_position_mismatch');
  for (const key of ['title', 'image_path']) {
    assert.equal(String(actual.data[key] || ''), String(expected.data[key] || ''), 'saved_video_card_' + key + '_mismatch');
  }
  assert.equal(Number(actual.data.duration || 0), Number(expected.data.duration || 0), 'saved_video_card_duration_mismatch');
}

async function applyToOneTarget(page, request, targetCode, projectVideos, projectCodes) {
  const editPage = await page.goto(BASE + '/video/edit?c=' + encodeURIComponent(targetCode), {
    waitUntil: 'domcontentloaded', timeout: 30000
  });
  if (!editPage || editPage.status() >= 400) return { result: 'target_edit_page_unavailable' };
  const titleField = page.locator('input[name="title"]');
  await titleField.waitFor({ state: 'visible', timeout: 20000 });
  const current = await readEditModel(request, targetCode);
  const target = current.video;
  if (current.body.isLockEdit === true || Number(target.status_id) !== 1 ||
      !String(target.title || '').trim() || Number(target.duration || 0) < 10 ||
      String(await titleField.inputValue()).trim() !== String(target.title).trim()) {
    return { result: 'target_not_public_editable_or_verified' };
  }
  const snapshot = current.model;
  if (snapshot.cards.length > 5) throw new Error('existing_card_count_invalid');
  const needsFollow = !hasFollowCard(snapshot.cards);
  const needsVideo = !hasVideoCard(snapshot.cards);
  if (!needsFollow && !needsVideo) return { result: 'already_complete' };

  const times = chooseCardTimes(target.duration);
  if (!times) return { result: 'target_too_short' };
  const additions = [];
  let videoCandidate = null;
  let match = null;
  if (needsVideo && times.video !== null) {
    const related = await getRelatedCandidate(request, target, projectVideos, projectCodes);
    if (related) {
      videoCandidate = related.candidate;
      match = related.match;
    }
  }
  let remaining = 5 - snapshot.cards.length;
  if (needsFollow && remaining > 0) {
    const position = freePosition([...snapshot.cards, ...additions], 1);
    if (position >= 0) {
      additions.push({ type: 'f', startTime: toStartTime(times.follow), data: '', position });
      remaining--;
    }
  }
  if (needsVideo && videoCandidate && remaining > 0 && times.video !== null) {
    const position = freePosition([...snapshot.cards, ...additions], 0);
    if (position >= 0) additions.push(buildVideoCard(times.video, videoCandidate, position));
  }
  if (!additions.length) return { result: 'no_safe_card_change' };

  const runId = process.env.GITHUB_RUN_ID || 'manual';
  const attempt = process.env.GITHUB_RUN_ATTEMPT || '1';
  const transactionId = 'goushibaaz-auto-' + runId + '-' + attempt + '-' + targetCode;
  const token = await getOidcToken();
  await vaultBackup(token, targetCode, transactionId, snapshot);
  const updated = { ...snapshot, cards: [...snapshot.cards, ...additions], jost_save_cards: true };
  let writeAttempted = false;
  try {
    writeAttempted = true;
    await putEditModel(request, updated);
    const verified = await readEditModel(request, targetCode);
    assert.deepStrictEqual(normalizeMetadata(verified.model), normalizeMetadata(snapshot), 'metadata_changed');
    assert.equal(verified.model.cards.length, updated.cards.length, 'card_count_mismatch');
    assert.deepStrictEqual(verified.model.cards.slice(0, snapshot.cards.length), snapshot.cards, 'preexisting_cards_changed');
    if (additions.some(card => card.type === 'f')) {
      assert.ok(hasFollowCard(verified.model.cards), 'follow_card_missing');
    }
    const expectedVideo = additions.find(card => card.type === 'v');
    if (expectedVideo) verifyVideoCard(verified.model.cards, expectedVideo);
    return {
      result: 'saved_and_verified', videoCode: targetCode,
      videoTitle: String(target.title).slice(0, 160),
      cardsAdded: additions.map(card => ({ type: card.type, startTime: card.startTime, position: card.position,
        relatedVideoCode: card.type === 'v' ? card.data.video_code : undefined })),
      relatedVideoTitle: videoCandidate ? String(videoCandidate.title).slice(0, 160) : '',
      relevance: match ? { score: Number(match.score.toFixed(3)), sharedTerms: match.shared, sameTopicFamily: match.sameFamily } : null,
      transactionId, cardCount: verified.model.cards.length,
      encryptedBackupRetained: true, metadataPreserved: true
    };
  } catch (verificationError) {
    if (!writeAttempted) throw verificationError;
    try {
      await putEditModel(request, { ...snapshot, jost_save_cards: true });
      const restored = await readEditModel(request, targetCode);
      assert.deepStrictEqual(restored.model.cards, snapshot.cards, 'rollback_card_array_mismatch');
      assert.deepStrictEqual(normalizeMetadata(restored.model), normalizeMetadata(snapshot), 'rollback_metadata_mismatch');
      throw new Error('verification_failed_but_original_model_restored:' +
        String(verificationError.message || verificationError).slice(0, 120) + '; backup=' + transactionId);
    } catch (rollbackError) {
      if (String(rollbackError.message || '').startsWith('verification_failed_but_original_model_restored:')) throw rollbackError;
      throw new Error('CRITICAL_ROLLBACK_FAILED:' + String(rollbackError.message || rollbackError).slice(0, 160) + '; backup=' + transactionId);
    }
  }
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== REPOSITORY) throw new Error('repository_not_allowlisted');
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('auto_cards_must_run_on_main');
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_credentials_missing');
  const targets = loadTargets();
  if (!targets.length) {
    console.log(JSON.stringify({ result: 'no_project_publications_in_state', repository: REPOSITORY }));
    return;
  }
  const projectCodes = new Set(targets.map(item => item.code));
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    const loggedIn = await login(page);
    if (!loggedIn || !loggedIn.authenticated) throw new Error('filo_login_not_verified');
    let writeEnabled = false;
    let writeCount = 0;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const apiPath = new URL(request.url()).pathname;
      const readPost = method === 'POST' &&
        ['/api/v1/video/edit', '/api/v1/playlist/get-my-list', '/api/v1/my/videos'].includes(apiPath);
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) return route.continue();
      if (method === 'PUT' && apiPath === '/api/v1/video/edit' && writeEnabled && writeCount < 2) {
        writeCount++;
        return route.continue();
      }
      return route.abort('blockedbyclient');
    });
    const projectVideos = await listProjectVideos(page.request, projectCodes);
    for (const target of targets) {
      try {
        const result = await applyToOneTarget(page, page.request, target.code, projectVideos, projectCodes);
        if (result.result === 'saved_and_verified') {
          console.log(JSON.stringify({ repository: REPOSITORY, ...result }, null, 2));
          return;
        }
      } catch (error) {
        const message = String(error && error.message || error);
        if (/^CRITICAL_ROLLBACK_FAILED:/.test(message) ||
            /^verification_failed_but_original_model_restored:/.test(message)) throw error;
        console.log(JSON.stringify({ targetCode: target.code, result: 'target_skipped', reason: message.slice(0, 100) }));
      }
    }
    console.log(JSON.stringify({ result: 'no_eligible_target', repository: REPOSITORY, inspectedTargets: targets.length }));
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
  normalizeText, tokens, familyFor, relevance, loadTargets, selectTargetWindow, toStartTime,
  chooseCardTimes, freePosition, buildVideoCard, hasFollowCard, hasVideoCard
};
