'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LEDGER = path.join(ROOT, 'state', 'filo-native-republished.json');
const STATE = path.join(ROOT, 'state', 'filo-social-link-share.json');
const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
const VIDEO_URL_RE = /^https:\/\/ifilo\.net\/v\/([A-Za-z0-9_-]{4,20})\/?$/;

function eligiblePosts(ledger) {
  const posts = Array.isArray(ledger && ledger.posts) ? ledger.posts : [];
  const byCode = new Map();
  for (const post of posts) {
    if (!post || post.status !== 'public_verified') continue;
    const url = typeof post.publicUrl === 'string' ? post.publicUrl.trim() : '';
    const match = url.match(VIDEO_URL_RE);
    const title = typeof post.repostTitle === 'string' ? post.repostTitle.trim() : '';
    const timestamp = Date.parse(post.submittedAt || post.publishedAt || '');
    if (!match || !title || title.length > 180 || !Number.isFinite(timestamp)) continue;
    const item = { videoCode: match[1], title, url: 'https://ifilo.net/v/' + match[1], submittedAt: new Date(timestamp).toISOString() };
    const previous = byCode.get(item.videoCode);
    if (!previous || Date.parse(item.submittedAt) > Date.parse(previous.submittedAt)) byCode.set(item.videoCode, item);
  }
  return Array.from(byCode.values()).sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
}

function selectNextPost(posts, channelState) {
  const sent = channelState && channelState.sentVideoCodes && typeof channelState.sentVideoCodes === 'object'
    ? channelState.sentVideoCodes : {};
  return posts.find(post => !sent[post.videoCode]) || null;
}

function buildMessage(post) {
  return [
    post.title,
    '',
    'تماشای ویدئو در فیلو: ' + post.url,
    'برای دیدن ویدئوهای تازه، کانال گوشی‌باز را در فیلو دنبال کنید: https://ifilo.net/funtime24'
  ].join('\n');
}

function buildStepSummary(results, eligibleCount, generatedAt = new Date().toISOString()) {
  const lines = [
    "## Filo link distribution",
    "",
    "- Checked at (UTC): " + generatedAt,
    "- Eligible public Filo links: " + Math.max(0, Number(eligibleCount) || 0),
    "- This job only shares public Filo URLs to configured owned channels; it does not publish to Filo or play videos.",
    ""
  ];
  for (const result of Array.isArray(results) ? results : []) {
    const status = String(result.status || "unknown");
    const detail = status === "sent"
      ? "video " + String(result.videoCode || "unknown")
      : status === "error"
        ? String(result.error || "unspecified error").replace(/[\\r\\n]+/g, " ").slice(0, 180)
        : status;
    lines.push("- **" + String(result.platform || "channel") + ":** " + detail);
  }
  return lines.join("\n") + "\n";
}

function appendStepSummary(file, results, eligibleCount, generatedAt) {
  if (!file) return false;
  try {
    fs.appendFileSync(file, buildStepSummary(results, eligibleCount, generatedAt), "utf8");
    return true;
  } catch (error) {
    console.warn("FILO_LINK_SHARE_SUMMARY_WRITE_FAILED " + String(error && error.message || error).slice(0, 160));
    return false;
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
}

async function apiCall(base, token, method, payload) {
  const response = await fetch(base + '/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) {
    throw new Error(method + ' failed: HTTP ' + response.status + ' ' + String(data.description || data.error_code || 'unknown').slice(0, 180));
  }
  return data.result;
}

async function shareDestination(config, posts, state, now) {
  if (!config.token || !config.chatId) return { platform: config.platform, status: 'skipped_missing_credentials' };
  const channelState = state.channels[config.platform] || { lastSentAt: null, sentVideoCodes: {} };
  const lastSent = Date.parse(channelState.lastSentAt || '');
  if (Number.isFinite(lastSent) && now - lastSent < MIN_INTERVAL_MS) {
    return { platform: config.platform, status: 'skipped_cooldown' };
  }

  const bot = await apiCall(config.base, config.token, 'getMe');
  const chat = await apiCall(config.base, config.token, 'getChat', { chat_id: config.chatId });
  if (!chat || chat.type !== 'channel' || !chat.id) throw new Error(config.platform + ': configured target is not a channel');
  const member = await apiCall(config.base, config.token, 'getChatMember', { chat_id: chat.id, user_id: bot.id });
  if (!member || !['administrator', 'creator'].includes(member.status)) {
    throw new Error(config.platform + ': bot is not an administrator of the target channel');
  }

  const post = selectNextPost(posts, channelState);
  if (!post) return { platform: config.platform, status: 'skipped_no_new_video' };
  await apiCall(config.base, config.token, 'sendMessage', {
    chat_id: chat.id,
    text: buildMessage(post),
    disable_web_page_preview: false
  });

  state.channels[config.platform] = {
    lastSentAt: new Date(now).toISOString(),
    sentVideoCodes: { ...(channelState.sentVideoCodes || {}), [post.videoCode]: true }
  };
  return { platform: config.platform, status: 'sent', videoCode: post.videoCode, title: post.title };
}

async function main(env = process.env) {
  const ledger = readJson(LEDGER, { posts: [] });
  const state = readJson(STATE, { schemaVersion: 1, channels: {} });
  if (!state.channels || typeof state.channels !== 'object') state.channels = {};
  const posts = eligiblePosts(ledger);
  if (!posts.length) {
    console.log('FILO_LINK_SHARE_NO_ELIGIBLE_PUBLIC_POST');
    appendStepSummary(env.GITHUB_STEP_SUMMARY, [
      { platform: 'telegram', status: 'not_attempted_no_eligible_post' },
      { platform: 'bale', status: 'not_attempted_no_eligible_post' }
    ], 0);
    return;
  }

  const configs = [
    { platform: 'telegram', base: 'https://api.telegram.org', token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID },
    { platform: 'bale', base: 'https://tapi.bale.ai', token: env.BALE_BOT_TOKEN, chatId: env.BALE_CHANNEL_ID }
  ];
  const results = [];
  let changed = false;
  const now = Date.now();
  for (const config of configs) {
    try {
      const result = await shareDestination(config, posts, state, now);
      results.push(result);
      if (result.status === 'sent') changed = true;
    } catch (error) {
      let safeError = String(error.message || error).slice(0, 220);
      for (const secret of [config.token, config.chatId]) {
        if (secret) safeError = safeError.split(String(secret)).join("[redacted]");
      }
      results.push({ platform: config.platform, status: 'error', error: safeError });
    }
  }
  if (changed) writeJsonAtomic(STATE, state);
  appendStepSummary(env.GITHUB_STEP_SUMMARY, results, posts.length, new Date(now).toISOString());
  console.log('FILO_LINK_SHARE_RESULT ' + JSON.stringify(results));
  if (results.some(item => item.status === 'error')) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_LINK_SHARE_FATAL ' + String(error.stack || error));
    process.exitCode = 1;
  });
}

module.exports = { MIN_INTERVAL_MS, eligiblePosts, selectNextPost, buildMessage, buildStepSummary, appendStepSummary };