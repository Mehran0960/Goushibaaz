'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { execFileSync } = require('node:child_process');

const TARGET_HANDLE = '@gushibaaz';
const TARGET_CHANNEL_ID = 'UC98J6frB2O9ihBAW0AdEQog';
const FILO_BASE = 'https://ifilo.net';
const SOURCE_STATE_PATH = path.join('state', 'filo-native-republished.json');
const LEDGER_PATH = path.join('state', 'youtube-published.json');
const OUTPUT_DIR = path.join('out', 'youtube-publisher');
const MAX_MEDIA_BYTES = 500 * 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

function normalizeHandle(value) {
  return String(value || '').trim().replace(/^@/, '').toLowerCase();
}

function parseCredentials(raw) {
  if (!raw || !String(raw).trim()) throw new Error('missing_secret:YOUTUBE_OAUTH_JSON');
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('invalid_secret_json:YOUTUBE_OAUTH_JSON'); }
  const credentials = {
    clientId: String(value.client_id || value.clientId || '').trim(),
    clientSecret: String(value.client_secret || value.clientSecret || '').trim(),
    refreshToken: String(value.refresh_token || value.refreshToken || '').trim()
  };
  if (!credentials.clientId || !credentials.clientSecret || !credentials.refreshToken) {
    throw new Error('secret_requires_client_id_client_secret_refresh_token');
  }
  return credentials;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function safeFiloPageUrl(post) {
  const code = String(post && post.newVideoCode || '').trim();
  if (!/^[A-Za-z0-9_-]{4,20}$/.test(code)) throw new Error('invalid_filo_video_code');
  const expected = FILO_BASE + '/v/' + encodeURIComponent(code);
  const supplied = String(post.publicUrl || '').trim();
  if (supplied && supplied.replace(/\/+$/, '') !== expected) {
    throw new Error('filo_public_url_code_mismatch');
  }
  return expected;
}

function selectPost(sourceState, ledger, baselineAt, now = Date.now(), includeBaseline = false) {
  const posts = Array.isArray(sourceState && sourceState.posts) ? sourceState.posts : [];
  const items = Array.isArray(ledger && ledger.items) ? ledger.items : [];
  const failures = ledger && ledger.failures && typeof ledger.failures === 'object'
    ? ledger.failures : {};
  const known = new Set(items.map(item => String(item.filoVideoCode || '')).filter(Boolean));
  const baseline = Date.parse(baselineAt || '1970-01-01T00:00:00.000Z');
  const eligible = posts.filter(post => {
    if (!post || post.status !== 'public_verified' || !post.newVideoCode ||
        !(post.youtubeTitle || post.sourceTitle || post.repostTitle)) return false;
    const code = String(post.newVideoCode);
    if (known.has(code)) return false;
    const failure = failures[code];
    const retryAt = Date.parse(failure && failure.nextRetryAt || '');
    if (Number.isFinite(retryAt) && retryAt > now) return false;
    const submittedAt = Date.parse(post.submittedAt || post.verifiedAt || '');
    if (!Number.isFinite(submittedAt) || submittedAt > now) return false;
    if (!includeBaseline && submittedAt <= baseline) return false;
    try { safeFiloPageUrl(post); } catch { return false; }
    return true;
  });
  eligible.sort((a, b) => Date.parse(a.submittedAt || a.verifiedAt) - Date.parse(b.submittedAt || b.verifiedAt));
  return eligible[0] || null;
}

function recordSourceFailure(ledger, post, error, now = Date.now()) {
  if (!ledger.failures || typeof ledger.failures !== 'object') ledger.failures = {};
  const code = String(post && post.newVideoCode || '');
  if (!code) return;
  const previous = ledger.failures[code] || {};
  const attempts = Math.max(0, Number(previous.attempts) || 0) + 1;
  const backoffMinutes = [10, 30, 120, 360, 1440][Math.min(attempts - 1, 4)];
  const safeError = String(error && error.message || error || 'unknown_source_error')
    .replace(/[\r\n]+/g, ' ').slice(0, 500);
  const nextRetryAt = new Date(now + backoffMinutes * 60 * 1000).toISOString();
  ledger.failures[code] = {
    attempts,
    lastAttemptAt: new Date(now).toISOString(),
    nextRetryAt,
    lastError: safeError
  };
  ledger.lastOutcome = {
    status: 'source_download_retry_scheduled',
    filoVideoCode: code,
    attempts,
    nextRetryAt,
    error: safeError
  };
}
function clampText(value, maxLength) {
  return Array.from(String(value || '').replace(/\s+/g, ' ').trim()).slice(0, maxLength).join('');
}

function buildYouTubeMetadata(post) {
  const title = clampText(post.youtubeTitle || post.sourceTitle || post.repostTitle, 100);
  if (!title) throw new Error('youtube_title_missing');

  // Never reuse Filo's caption or CTA on YouTube.
  const description = [
    title,
    '',
    'برای ویدئوهای بیشتر، کانال گوشی‌باز را دنبال کنید.'
  ].join('\n').slice(0, 5000);
  const labels = [post.feedTagLabel, post.topicSelectionTopic, 'گوشی‌باز']
    .map(value => clampText(value, 60)).filter(Boolean);
  return {
    snippet: {
      title,
      description,
      categoryId: '24',
      defaultLanguage: 'fa',
      tags: [...new Set(labels)].slice(0, 10)
    },
    status: {
      privacyStatus: 'public',
      selfDeclaredMadeForKids: false
    }
  };
}
function isAllowedFiloMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      (url.hostname === 'ifilo.net' || url.hostname.endsWith('.ifilo.net')) &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function mediaKind(url, contentType = '') {
  const value = String(url || '').toLowerCase();
  const type = String(contentType || '').toLowerCase();
  if (/\.(?:ts|m4s|aac)(?:$|[?#])/.test(value) || type.includes('mp2t')) return null;
  if (/\.m3u8(?:$|[?#])/.test(value) || type.includes('mpegurl')) return 'hls';
  if (/\.mpd(?:$|[?#])/.test(value) || type.includes('dash+xml')) return 'dash';
  if (/\.(?:mp4|m4v|webm|mov)(?:$|[?#])/.test(value) ||
      type.startsWith('video/mp4') || type.startsWith('video/webm') || type.startsWith('video/quicktime')) return 'direct';
  return null;
}

async function parseApiResponse(response, label) {
  const raw = await response.text();
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok) {
    const detail = body.error && (body.error.message || body.error.status);
    throw new Error(label + '_http_' + response.status + (detail ? ':' + String(detail).slice(0, 180) : ''));
  }
  return body;
}

async function refreshAccessToken(credentials) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token'
    }),
    signal: AbortSignal.timeout(25000)
  });
  const result = await parseApiResponse(response, 'google_oauth_refresh');
  if (!result.access_token) throw new Error('google_oauth_refresh_missing_access_token');
  return result.access_token;
}

async function youtubeGet(accessToken, params) {
  const url = new URL('https://youtube.googleapis.com/youtube/v3/channels');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, {
    headers: { authorization: 'Bearer ' + accessToken },
    signal: AbortSignal.timeout(25000)
  });
  return parseApiResponse(response, 'youtube_channels_list');
}

async function verifyTargetChannel(accessToken) {
  const [publicLookup, ownedLookup] = await Promise.all([
    youtubeGet(accessToken, { part: 'id,snippet', forHandle: TARGET_HANDLE }),
    youtubeGet(accessToken, { part: 'id,snippet', mine: 'true', maxResults: 50 })
  ]);
  const publicChannel = (publicLookup.items || [])[0];
  const owned = Array.isArray(ownedLookup.items) ? ownedLookup.items : [];
  if (!publicChannel || publicChannel.id !== TARGET_CHANNEL_ID) {
    throw new Error('target_handle_channel_id_mismatch:' + TARGET_HANDLE);
  }
  if (owned.length !== 1 || owned[0].id !== TARGET_CHANNEL_ID) {
    throw new Error('authorized_account_channel_is_not_exclusively_target:' + TARGET_HANDLE);
  }
  return {
    handle: TARGET_HANDLE,
    channelId: TARGET_CHANNEL_ID,
    channelTitle: String(publicChannel.snippet && publicChannel.snippet.title || '')
  };
}

function cookiesForUrl(cookies, urlValue) {
  const url = new URL(urlValue);
  return (cookies || []).filter(cookie => {
    const domain = String(cookie.domain || '').replace(/^\./, '');
    return url.hostname === domain || url.hostname.endsWith('.' + domain);
  }).map(cookie => cookie.name + '=' + cookie.value).join('; ');
}

function parseSsrVideoData(html) {
  const source = String(html || '');
  const marker = 'window.__SSR_VIDEO__';
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) return null;
  const objectStart = source.indexOf('{', markerIndex + marker.length);
  if (objectStart < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = objectStart; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const value = JSON.parse(source.slice(objectStart, index + 1));
          return value && typeof value === 'object' ? value : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function extractMediaUrl(page, pageUrl, responseCandidates) {
  const info = await page.evaluate(() => {
    const video = document.querySelector('#plr video, video');
    const ssr = window.__SSR_VIDEO__ || {};
    const sources = [];
    if (ssr.videoUrl) sources.push({ url: ssr.videoUrl, type: 'video/mp4' });
    if (ssr.streamUrl) sources.push({ url: ssr.streamUrl, type: 'application/x-mpegURL' });
    if (video) {
      if (video.currentSrc) sources.push({ url: video.currentSrc, type: video.getAttribute('type') || '' });
      if (video.src) sources.push({ url: video.src, type: video.getAttribute('type') || '' });
      for (const source of video.querySelectorAll('source')) {
        if (source.src) sources.push({ url: source.src, type: source.type || '' });
      }
    }
    const performanceUrls = performance.getEntriesByType('resource')
      .map(entry => entry.name).filter(Boolean);
    return {
      title: document.title || '',
      hasVideo: Boolean(video || ssr.videoUrl || ssr.streamUrl),
      duration: Number(ssr.duration || video && video.duration) || null,
      sources,
      performanceUrls
    };
  });

  if (!info.hasVideo) throw new Error('filo_public_page_video_element_missing');
  const candidates = [];
  for (const source of info.sources || []) {
    if (source.url && isAllowedFiloMediaUrl(source.url)) {
      const kind = mediaKind(source.url, source.type);
      if (kind) candidates.push({ url: source.url, kind, contentType: source.type || '' });
    }
  }
  for (const item of responseCandidates || []) {
    if (item.url && isAllowedFiloMediaUrl(item.url)) {
      const kind = mediaKind(item.url, item.contentType);
      if (kind) candidates.push({ ...item, kind });
    }
  }
  for (const url of info.performanceUrls || []) {
    if (isAllowedFiloMediaUrl(url)) {
      const kind = mediaKind(url);
      if (kind) candidates.push({ url, kind, contentType: '' });
    }
  }
  const unique = [...new Map(candidates.map(item => [item.url, item])).values()];
  const priority = { direct: 0, hls: 1, dash: 2 };
  unique.sort((a, b) => priority[a.kind] - priority[b.kind]);
  if (!unique.length) {
    throw new Error('filo_media_stream_not_found; video=' + Boolean(info.hasVideo) +
      '; observedMediaResponses=' + String((responseCandidates || []).length));
  }
  return { ...unique[0], duration: info.duration };
}

async function downloadDirect(url, outputPath, headers) {
  const response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw new Error('filo_media_download_http_' + response.status);
  if (!isAllowedFiloMediaUrl(response.url || url)) throw new Error('filo_media_redirect_host_invalid:' + new URL(response.url || url).hostname);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_MEDIA_BYTES) throw new Error('filo_media_exceeds_size_limit');
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(outputPath));
  const size = fs.statSync(outputPath).size;
  if (size < 50000 || size > MAX_MEDIA_BYTES) throw new Error('filo_media_file_size_invalid');
  return size;
}

function runFfmpeg(args, label) {
  try {
    execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 240000 });
  } catch (error) {
    const stderr = error && error.stderr ? String(error.stderr).slice(-600) : '';
    throw new Error(label + ':' + stderr.replace(/[\r\n]+/g, ' ').slice(0, 500));
  }
}

function probeMedia(filePath) {
  const raw = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height',
    '-of', 'json', filePath
  ], { encoding: 'utf8', timeout: 30000 });
  const data = JSON.parse(raw);
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const video = streams.find(stream => stream.codec_type === 'video');
  if (!video) throw new Error('downloaded_media_has_no_video_stream');
  return {
    durationSeconds: Number(data.format && data.format.duration) || null,
    width: Number(video.width) || null,
    height: Number(video.height) || null
  };
}

async function visibleFiloLocator(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  return null;
}

async function loginFiloForMedia(page, context) {
  if (!process.env.FILO_USER || !process.env.FILO_PASS) {
    throw new Error('filo_credentials_missing_for_youtube_source');
  }
  const loginResponsePage = await page.goto(FILO_BASE + '/login?m=3&r=%2Fupload', {
    waitUntil: 'domcontentloaded',
    timeout: 30000
  });
  const loginPageStatus = loginResponsePage ? loginResponsePage.status() : null;
  if (loginPageStatus !== null && loginPageStatus >= 400) {
    throw new Error('filo_login_page_http_' + loginPageStatus);
  }

  const password = page.locator('input[type="password"]').first();
  await password.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const passwordForm = password.locator('xpath=ancestor::form[1]');
  const usernameSelectors = [
    'input[autocomplete="username"]', 'input[type="tel"]',
    'input[name*="phone" i]', 'input[name*="mobile" i]',
    'input[placeholder*="شماره"]', 'input[type="email"]',
    'input[name*="user" i]', 'input[name*="email" i]', 'input[type="text"]'
  ];
  const username = await visibleFiloLocator(passwordForm, usernameSelectors) ||
    await visibleFiloLocator(page, usernameSelectors);
  if (!username) throw new Error('filo_username_field_not_found');

  await username.fill(process.env.FILO_USER);
  await username.dispatchEvent('input').catch(() => {});
  await username.dispatchEvent('change').catch(() => {});
  await password.fill(process.env.FILO_PASS);
  await password.dispatchEvent('input').catch(() => {});
  await password.dispatchEvent('change').catch(() => {});
  const submit = await visibleFiloLocator(passwordForm, [
    'button[type="submit"]', 'input[type="submit"]'
  ]) || await visibleFiloLocator(page, [
    'button[type="submit"]', 'input[type="submit"]'
  ]);
  if (!submit) throw new Error('filo_login_submit_not_found');

  let enabled = false;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    enabled = await submit.isEnabled().catch(() => false);
    if (enabled) break;
    await page.waitForTimeout(400);
  }
  if (!enabled) {
    await username.fill('');
    await username.type(process.env.FILO_USER, { delay: 25 });
    await password.fill('');
    await password.type(process.env.FILO_PASS, { delay: 25 });
    await username.press('Tab').catch(() => {});
    await password.press('Tab').catch(() => {});
    await page.waitForTimeout(900);
    for (let attempt = 0; attempt < 16; attempt += 1) {
      enabled = await submit.isEnabled().catch(() => false);
      if (enabled) break;
      await page.waitForTimeout(350);
    }
  }
  if (!enabled) throw new Error('filo_login_submit_stayed_disabled');

  const loginResponsePromise = page.waitForResponse(response => {
    try {
      const url = new URL(response.url());
      return url.hostname === 'ifilo.net' &&
        url.pathname === '/api/v1/users/login' &&
        response.request().method() === 'POST';
    } catch { return false; }
  }, { timeout: 15000 }).catch(() => null);

  await submit.click();
  const loginResponse = await loginResponsePromise;
  let responsePayload = null;
  if (loginResponse) {
    const responseText = await loginResponse.text().catch(() => '');
    try { responsePayload = JSON.parse(responseText); } catch { responsePayload = null; }
  }
  const responseStatus = loginResponse ? loginResponse.status() : null;
  const explicitApiRejection = Boolean(responsePayload && typeof responsePayload === 'object' && (
    responsePayload.success === false || responsePayload.status === false ||
    responsePayload.error || responsePayload.errors
  ));
  if (!loginResponse || responseStatus < 200 || responseStatus >= 400 || explicitApiRejection) {
    throw new Error('filo_login_api_rejected:' + JSON.stringify({
      httpStatus: responseStatus,
      explicitApiRejection,
      responseKeys: responsePayload && typeof responsePayload === 'object'
        ? Object.keys(responsePayload).slice(0, 12) : []
    }));
  }

  await page.waitForTimeout(1800);
  const uploadResponse = await page.goto(FILO_BASE + '/upload', {
    waitUntil: 'domcontentloaded',
    timeout: 30000
  });
  const evidence = await page.evaluate(() => {
    const bodyText = String(document.body && document.body.innerText || '')
      .replace(/\s+/g, ' ').slice(0, 900);
    const path = location.pathname;
    const hasLogoutLink = Array.from(document.querySelectorAll('a')).some(a =>
      /خروج|logout|sign.?out/i.test((a.innerText || '') + ' ' + (a.getAttribute('href') || ''))
    );
    const hasPasswordField = Array.from(document.querySelectorAll('input[type="password"]'))
      .some(input => input.offsetParent !== null);
    const hasFileInput = Boolean(document.querySelector('input[type="file"]'));
    const hasUploadForm = Boolean(document.querySelector(
      'form[action*="upload" i], [data-upload-form], .upload-form'
    ));
    const loginPrompt = /ورود به حساب|وارد حساب شوید|لطفا وارد شوید|رمز عبور|sign in to|please log in|login required/i.test(bodyText);
    const accessDenied = /دسترسی غیرمجاز|access denied|forbidden/i.test((document.title || '') + ' ' + bodyText);
    return { path, title: document.title || '', hasLogoutLink, hasPasswordField, hasFileInput, hasUploadForm, loginPrompt, accessDenied };
  }).catch(() => ({
    path: new URL(page.url()).pathname, title: '', hasLogoutLink: false,
    hasPasswordField: true, hasFileInput: false, hasUploadForm: false,
    loginPrompt: true, accessDenied: false
  }));

  const cookieNames = (await context.cookies(FILO_BASE))
    .map(cookie => cookie.name)
    .filter(name => !/(csrf|xsrf)/i.test(name));
  const hasSessionCookie = cookieNames.some(name => /(session|auth|token|user|sid|jwt)/i.test(name));
  const isUploadRoute = /^\/upload(?:\/|$)/i.test(evidence.path);
  const routeHasNoLoginScreen = isUploadRoute &&
    !evidence.hasPasswordField && !evidence.loginPrompt &&
    !/\/login(?:\/|$)/i.test(evidence.path);
  const verifiedBy = evidence.hasLogoutLink
    ? 'logout_link'
    : routeHasNoLoginScreen && (hasSessionCookie || evidence.hasFileInput || evidence.hasUploadForm)
      ? 'authenticated_upload_route'
      : null;

  if ((uploadResponse && uploadResponse.status() >= 400) || evidence.accessDenied || !verifiedBy) {
    throw new Error('filo_login_not_confirmed:' + JSON.stringify({
      loginPageHttpStatus: loginPageStatus,
      loginApiHttpStatus: responseStatus,
      uploadRouteHttpStatus: uploadResponse ? uploadResponse.status() : null,
      hasSessionCookie,
      cookieNames: cookieNames.slice(0, 12),
      evidence
    }));
  }
  return { authenticated: true, verifiedBy, hasSessionCookie };
}
function findDirectFiloMediaUrl(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const candidate = value.trim();
    try {
      if (isAllowedFiloMediaUrl(candidate) && mediaKind(candidate, 'video/mp4') === 'direct') return candidate;
    } catch {}
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findDirectFiloMediaUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const preferred = ['videoUrl','video_url','fileUrl','file_url','mediaUrl','media_url','downloadUrl','download_url','url','src'];
    for (const key of preferred) {
      if (value[key] !== undefined) {
        const found = findDirectFiloMediaUrl(value[key], depth + 1);
        if (found) return found;
      }
    }
    for (const [key, nested] of Object.entries(value)) {
      if (!preferred.includes(key)) {
        const found = findDirectFiloMediaUrl(nested, depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

async function downloadFiloMedia(post, workDir) {
  const pageUrl = safeFiloPageUrl(post);
  const { chromium } = require('playwright');
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      locale: 'fa-IR',
      viewport: { width: 1365, height: 1000 },
      userAgent: USER_AGENT
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const login = await loginFiloForMedia(page, context);
    console.log('YOUTUBE_SOURCE_SESSION_VERIFIED ' + JSON.stringify(login));

    const sourceCode = String(post.sourceCode || post.newVideoCode);
    let detailDirectUrl = null;
    let detailStatus = null;

    // A previously published Filo video may no longer be eligible for
    // /api/v1/republish/{sourceCode}. It is already public_verified, so try
    // its public page before treating a 403 as a media failure.
    try {
      const detailResult = await page.evaluate(async code => {
        const response = await fetch('/api/v1/republish/' + encodeURIComponent(code), {
          method: 'GET',
          credentials: 'include',
          referrer: location.origin + '/republish/' + encodeURIComponent(code),
          referrerPolicy: 'same-origin',
          headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          cache: 'no-store',
          signal: AbortSignal.timeout(7000)
        });
        return { status: response.status, body: await response.text() };
      }, sourceCode);
      detailStatus = detailResult ? detailResult.status : null;
      if (detailResult && detailResult.status === 200) {
        let detailPayload;
        try { detailPayload = JSON.parse(detailResult.body); }
        catch { throw new Error('filo_republish_detail_invalid_json'); }
        const detailRoot = detailPayload && detailPayload.data && typeof detailPayload.data === 'object'
          ? detailPayload.data
          : detailPayload && detailPayload.r && typeof detailPayload.r === 'object'
            ? detailPayload.r : detailPayload;
        const detailVideo = detailRoot && (detailRoot.republish_video || detailRoot.video);
        if (detailVideo && typeof detailVideo === 'object') {
          detailDirectUrl = findDirectFiloMediaUrl(detailRoot) || findDirectFiloMediaUrl(detailVideo);
          console.log('YOUTUBE_SOURCE_DETAIL_VERIFIED ' + JSON.stringify({
            sourceCode,
            videoFields: Object.keys(detailVideo).slice(0, 24),
            directMediaUrlFound: Boolean(detailDirectUrl)
          }));
        }
      } else {
        console.log('YOUTUBE_REPUBLISH_DETAIL_UNAVAILABLE ' + JSON.stringify({ status: detailStatus }));
      }
    } catch (error) {
      console.log('YOUTUBE_REPUBLISH_DETAIL_FALLBACK ' + String(error && error.message || error).slice(0, 220));
    }

    let mediaPageUrl = pageUrl;
    let ssr = null;
    let mediaInfo = detailDirectUrl
      ? { kind: 'direct', url: detailDirectUrl, duration: 0 }
      : null;

    if (!mediaInfo) {
      const pageResponse = await page.goto(pageUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });
      if (pageResponse && pageResponse.status() < 400) {
        await page.waitForLoadState('networkidle', { timeout: 7000 }).catch(() => {});
        await page.waitForTimeout(500);
        ssr = await page.evaluate(() => window.__SSR_VIDEO__ || null).catch(() => null);
        try {
          mediaInfo = await extractMediaUrl(page, mediaPageUrl, []);
        } catch (error) {
          console.log('YOUTUBE_PUBLIC_PAGE_MEDIA_UNAVAILABLE ' + String(error && error.message || error).slice(0, 220));
        }
      } else {
        console.log('YOUTUBE_PUBLIC_PAGE_UNAVAILABLE ' + JSON.stringify({
          status: pageResponse ? pageResponse.status() : null
        }));
      }
    }

    if (!mediaInfo) {
      mediaPageUrl = FILO_BASE + '/republish/' + encodeURIComponent(sourceCode);
      const republishResponse = await page.goto(mediaPageUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(800);
      if (!republishResponse || republishResponse.status() >= 400) {
        throw new Error('filo_media_pages_unavailable:' + JSON.stringify({
          publicPageStatus: null,
          republishPageStatus: republishResponse ? republishResponse.status() : null,
          republishDetailStatus: detailStatus
        }));
      }
      ssr = await page.evaluate(() => window.__SSR_VIDEO__ || null).catch(() => null);
      mediaInfo = await extractMediaUrl(page, mediaPageUrl, []);
    }

    const pageIdentity = await page.evaluate(() => ({
      videoCode: String((window.__SSR_VIDEO__ || {}).videoCode || '')
    })).catch(() => ({ videoCode: '' }));
    const expectedPageCode = mediaPageUrl.includes('/republish/') ? sourceCode : String(post.newVideoCode);
    if (pageIdentity.videoCode && pageIdentity.videoCode !== expectedPageCode) {
      throw new Error('filo_authenticated_video_code_mismatch');
    }

    const selectedUrl = String(detailDirectUrl || (ssr && ssr.videoUrl) || (mediaInfo && mediaInfo.url) || '').trim();
    if (!selectedUrl || !isAllowedFiloMediaUrl(selectedUrl)) {
      throw new Error('filo_media_url_missing_or_untrusted');
    }
    const selectedKind = mediaKind(selectedUrl, mediaInfo && mediaInfo.contentType || '');
    if (!['direct', 'hls'].includes(selectedKind)) {
      throw new Error('filo_media_kind_unsupported:' + String(selectedKind || 'unknown'));
    }

    const rawPath = path.join(workDir, 'filo-source.mp4');
    const finalPath = path.join(workDir, 'youtube-upload.mp4');
    const cookies = await context.cookies();
    let bytes;
    if (selectedKind === 'direct') {
      bytes = await downloadDirect(selectedUrl, rawPath, {
        'user-agent': USER_AGENT,
        referer: mediaPageUrl,
        accept: '*/*',
        cookie: cookiesForUrl(cookies, selectedUrl)
      });
      fs.copyFileSync(rawPath, finalPath);
    } else {
      const cookieHeader = cookiesForUrl(cookies, selectedUrl);
      const requestHeaders = [
        'Referer: ' + mediaPageUrl,
        'User-Agent: ' + USER_AGENT,
        ...(cookieHeader ? ['Cookie: ' + cookieHeader] : [])
      ].join('\r\n') + '\r\n';
      runFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error',
        '-headers', requestHeaders,
        '-i', selectedUrl,
        '-c', 'copy',
        '-movflags', '+faststart',
        finalPath
      ], 'filo_hls_download_failed');
    }

    const probe = probeMedia(finalPath);
    const stat = fs.statSync(finalPath);
    if (stat.size < 50000 || stat.size > MAX_MEDIA_BYTES) {
      throw new Error('youtube_upload_file_size_invalid');
    }
    if (!probe.width || !probe.height || !probe.durationSeconds) {
      throw new Error('filo_mp4_probe_incomplete');
    }
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(finalPath)).digest('hex');
    return {
      filePath: finalPath,
      bytes: stat.size,
      sha256,
      durationSeconds: probe.durationSeconds || Number(ssr && ssr.duration) || mediaInfo.duration || null,
      width: probe.width,
      height: probe.height,
      sourceKind: selectedKind === 'hls' ? 'hls_transcoded_container' : 'direct',
      sourceHost: new URL(selectedUrl).hostname,
      sourceVideoCode: String((ssr && ssr.videoCode) || post.newVideoCode),
      accessRoute: mediaPageUrl.includes('/republish/') ? 'authenticated_republish_page' : 'public_video_page'
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
async function startResumableUpload(accessToken, metadata, media) {
  const response = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + accessToken,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-length': String(media.bytes),
        'x-upload-content-type': 'video/mp4'
      },
      body: JSON.stringify(metadata),
      signal: AbortSignal.timeout(30000)
    }
  );
  if (!response.ok) {
    const body = await parseApiResponse(response, 'youtube_resumable_start');
    return body;
  }
  const location = response.headers.get('location');
  if (!location) throw new Error('youtube_resumable_session_url_missing');
  const url = new URL(location);
  if (url.protocol !== 'https:' || !['www.googleapis.com', 'youtube.googleapis.com'].includes(url.hostname)) {
    throw new Error('youtube_resumable_session_host_invalid');
  }
  return { uploadUrl: location };
}

async function uploadMedia(accessToken, metadata, media, onUploadStarted = null) {
  const session = await startResumableUpload(accessToken, metadata, media);
  if (!session.uploadUrl) throw new Error('youtube_resumable_session_not_created');
  if (typeof onUploadStarted === 'function') await onUploadStarted();
  const file = fs.readFileSync(media.filePath);
  const response = await fetch(session.uploadUrl, {
    method: 'PUT',
    headers: {
      authorization: 'Bearer ' + accessToken,
      'content-type': 'video/mp4',
      'content-length': String(file.length)
    },
    body: file,
    signal: AbortSignal.timeout(300000)
  });
  const result = await parseApiResponse(response, 'youtube_video_upload');
  const videoId = String(result.id || '').trim();
  const channelId = String(result.snippet && result.snippet.channelId || '').trim();
  if (!videoId) throw new Error('youtube_upload_response_missing_video_id');
  if (channelId !== TARGET_CHANNEL_ID) {
    throw new Error('youtube_upload_returned_unexpected_channel_id');
  }
  return {
    videoId,
    channelId,
    url: 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId),
    privacyStatus: result.status && result.status.privacyStatus || 'unknown',
    uploadStatus: result.status && result.status.uploadStatus || 'unknown'
  };
}

function checkQueue() {
  const mode = String(process.env.YOUTUBE_MODE || 'dry_run').toLowerCase();
  if (!['dry_run', 'publish'].includes(mode)) throw new Error('invalid_youtube_mode');
  const sourceState = readJson(SOURCE_STATE_PATH, null);
  if (!sourceState || !Array.isArray(sourceState.posts)) throw new Error('filo_native_publication_state_missing');
  const ledger = readJson(LEDGER_PATH, createLedger());
  if (ledger.targetChannelId !== TARGET_CHANNEL_ID || normalizeHandle(ledger.targetHandle) !== normalizeHandle(TARGET_HANDLE)) {
    throw new Error('youtube_ledger_target_mismatch');
  }
  // Manual/push dry-runs are diagnostic only and may re-test a temporarily
  // failed source. Scheduled publishing always respects the stored backoff.
  const selectionLedger = mode === 'dry_run' ? { ...ledger, failures: {} } : ledger;
  let post = selectPost(sourceState, selectionLedger, ledger.baselineAt, Date.now(), false);
  if (mode === 'dry_run' && !post) {
    post = (sourceState.posts || []).filter(candidate => {
      if (!candidate || candidate.status !== 'public_verified' || !candidate.newVideoCode || !candidate.repostTitle) return false;
      try { safeFiloPageUrl(candidate); return true; } catch { return false; }
    }).sort((a, b) => Date.parse(b.submittedAt || b.verifiedAt || '') - Date.parse(a.submittedAt || a.verifiedAt || ''))[0] || null;
  }
  const due = Boolean(post);
  const output = 'due=' + String(due).toLowerCase() + '\n' +
    'mode=' + mode + '\n' +
    'filo_video_code=' + (due ? String(post.newVideoCode) : '') + '\n';
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, output);
  console.log('YOUTUBE_QUEUE_CHECK ' + JSON.stringify({
    due, mode, target: TARGET_HANDLE,
    filoVideoCode: due ? String(post.newVideoCode) : null
  }));
  return { due, post };
}

function createLedger() {
  return {
    schemaVersion: 1,
    targetHandle: TARGET_HANDLE,
    targetChannelId: TARGET_CHANNEL_ID,
    baselineAt: '2026-12-25T02:50:54.000Z',
    items: [],
    failures: {},
    lastOutcome: null
  };
}

async function run() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const mode = String(process.env.YOUTUBE_MODE || 'dry_run').toLowerCase();
  if (!['dry_run', 'publish'].includes(mode)) throw new Error('invalid_youtube_mode');
  const credentials = parseCredentials(process.env.YOUTUBE_OAUTH_JSON);
  const sourceState = readJson(SOURCE_STATE_PATH, null);
  if (!sourceState || !Array.isArray(sourceState.posts)) throw new Error('filo_native_publication_state_missing');

  const ledger = readJson(LEDGER_PATH, createLedger());
  if (ledger.targetChannelId !== TARGET_CHANNEL_ID || normalizeHandle(ledger.targetHandle) !== normalizeHandle(TARGET_HANDLE)) {
    throw new Error('youtube_ledger_target_mismatch');
  }
  if (!Array.isArray(ledger.items)) ledger.items = [];
  if (!ledger.failures || typeof ledger.failures !== 'object') ledger.failures = {};

  const accessToken = await refreshAccessToken(credentials);
  const channel = await verifyTargetChannel(accessToken);
  console.log('YOUTUBE_TARGET_VERIFIED ' + JSON.stringify(channel));

  // Dry-runs may re-test a failed candidate without changing the schedule's retry policy.
  const selectionLedger = mode === 'dry_run' ? { ...ledger, failures: {} } : ledger;
  let post = selectPost(sourceState, selectionLedger, ledger.baselineAt, Date.now(), false);
  let probeOnly = false;
  if (mode === 'dry_run' && !post) {
    const probeCandidates = (sourceState.posts || []).filter(candidate => {
      if (!candidate || candidate.status !== 'public_verified' || !candidate.newVideoCode || !candidate.repostTitle) return false;
      try { safeFiloPageUrl(candidate); return true; } catch { return false; }
    }).sort((a, b) => Date.parse(b.submittedAt || b.verifiedAt || '') - Date.parse(a.submittedAt || a.verifiedAt || ''));
    post = probeCandidates[0] || null;
    probeOnly = Boolean(post);
  }
  if (!post) {
    console.log('YOUTUBE_NO_NEW_ELIGIBLE_FILO_VIDEO');
    return;
  }

  const code = String(post.newVideoCode);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'goushibaaz-youtube-'));
  let media;
  try {
    try {
      media = await downloadFiloMedia(post, workDir);
      if (ledger.failures[code]) delete ledger.failures[code];
    } catch (error) {
      const safeError = String(error && error.message || error || 'unknown_source_error')
        .replace(/[\r\n]+/g, ' ').slice(0, 500);
      if (mode === 'dry_run') {
        // Diagnostic pushes must never postpone the scheduled publisher.
        ledger.lastOutcome = {
          status: 'dry_run_source_error',
          target: TARGET_HANDLE,
          targetChannelId: TARGET_CHANNEL_ID,
          filoVideoCode: code,
          error: safeError,
          checkedAt: new Date().toISOString()
        };
        writeJson(LEDGER_PATH, ledger);
        console.error('YOUTUBE_DRY_RUN_SOURCE_FAILED ' + safeError);
      } else {
        recordSourceFailure(ledger, post, safeError);
        writeJson(LEDGER_PATH, ledger);
        console.error('YOUTUBE_SOURCE_RETRY_SCHEDULED ' + JSON.stringify(ledger.failures[code]));
      }
      throw error;
    }
    const metadata = buildYouTubeMetadata(post);
    const record = {
      filoVideoCode: code,
      filoPublicUrl: safeFiloPageUrl(post),
      title: metadata.snippet.title,
      topicKey: clampText(post.topicSelectionTopic || post.feedTagLabel || post.categoryId || 'unclassified', 80),
      topicLabel: clampText(post.feedTagLabel || '', 60),
      submittedAt: post.submittedAt || post.verifiedAt || null,
      mediaSha256: media.sha256,
      mediaBytes: media.bytes,
      durationSeconds: media.durationSeconds,
      dimensions: { width: media.width, height: media.height },
      checkedAt: new Date().toISOString()
    };

    if (mode === 'dry_run' || probeOnly) {
      ledger.lastOutcome = {
        status: 'dry_run_media_verified',
        target: TARGET_HANDLE,
        targetChannelId: TARGET_CHANNEL_ID,
        probeOnly,
        ...record
      };
      writeJson(LEDGER_PATH, ledger);
      console.log('YOUTUBE_DRY_RUN_MEDIA_VERIFIED ' + JSON.stringify({
        target: TARGET_HANDLE, title: record.title, filoVideoCode: code,
        bytes: media.bytes, sha256: media.sha256, durationSeconds: media.durationSeconds,
        dimensions: record.dimensions, uploadPerformed: false
      }));
      return;
    }

    if (ledger.items.some(item => item.filoVideoCode === code)) {
      console.log('YOUTUBE_DUPLICATE_SKIP ' + code);
      return;
    }

    const item = {
      ...record,
      status: 'upload_started',
      uploadStartedAt: null
    };
    let uploadStarted = false;
    let uploaded;
    try {
      uploaded = await uploadMedia(accessToken, metadata, media, async () => {
        uploadStarted = true;
        item.uploadStartedAt = new Date().toISOString();
        ledger.items.push(item);
        ledger.lastOutcome = { status: 'upload_started', filoVideoCode: code, checkedAt: item.uploadStartedAt };
        writeJson(LEDGER_PATH, ledger);
      });
    } catch (error) {
      const failedAt = new Date().toISOString();
      const safeError = String(error && error.message || error).replace(/[\r\n]+/g, ' ').slice(0, 500);
      if (uploadStarted) {
        item.status = 'submitted_unconfirmed';
        item.error = safeError;
        item.failedAt = failedAt;
      }
      ledger.lastOutcome = {
        status: uploadStarted ? 'submitted_unconfirmed' : 'resumable_session_creation_failed',
        filoVideoCode: code,
        checkedAt: failedAt,
        error: safeError
      };
      writeJson(LEDGER_PATH, ledger);
      throw error;
    }
    item.status = 'uploaded';
    item.videoId = uploaded.videoId;
    item.youtubeUrl = uploaded.url;
    item.channelId = uploaded.channelId;
    item.privacyStatus = uploaded.privacyStatus;
    item.uploadStatus = uploaded.uploadStatus;
    item.uploadedAt = new Date().toISOString();
    ledger.lastOutcome = {
      status: 'uploaded',
      target: TARGET_HANDLE,
      channelId: TARGET_CHANNEL_ID,
      filoVideoCode: code,
      videoId: uploaded.videoId,
      youtubeUrl: uploaded.url,
      uploadedAt: item.uploadedAt
    };
    writeJson(LEDGER_PATH, ledger);
    console.log('YOUTUBE_UPLOAD_SUCCEEDED ' + JSON.stringify(ledger.lastOutcome));
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const task = process.argv.includes('--check-queue') ? Promise.resolve(checkQueue()) : run();
  task.catch(error => {
    console.error('YOUTUBE_PUBLISHER_FAILED ' + String(error && error.message || error).slice(0, 700));
    process.exitCode = 1;
  });
}

module.exports = {
  TARGET_HANDLE,
  TARGET_CHANNEL_ID,
  parseCredentials,
  parseSsrVideoData,
  safeFiloPageUrl,
  selectPost,
  buildYouTubeMetadata,
  isAllowedFiloMediaUrl,
  mediaKind,
  createLedger,
  recordSourceFailure,
  checkQueue
};
