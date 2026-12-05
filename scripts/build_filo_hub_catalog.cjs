'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LEDGER_PATH = path.join(ROOT, 'state', 'filo-native-republished.json');
const OUTPUT_PATH = path.join(ROOT, 'public', 'filo-hub-catalog.json');
const MAX_VIDEOS = 36;
const VIDEO_CODE_RE = /^[A-Za-z0-9_-]{4,20}$/;

function extractVideoCode(post) {
  const rawCode = typeof post.newVideoCode === 'string' ? post.newVideoCode.trim() : '';
  if (VIDEO_CODE_RE.test(rawCode)) return rawCode;

  const rawUrl = typeof post.publicUrl === 'string' ? post.publicUrl : '';
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'ifilo.net' || url.username || url.password) return null;
    if (url.port && url.port !== '443') return null;
    const match = url.pathname.match(/^\/v\/([A-Za-z0-9_-]{4,20})\/?$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function buildCatalog(nativeLedger) {
  const posts = Array.isArray(nativeLedger && nativeLedger.posts) ? nativeLedger.posts : [];
  const unique = new Map();

  for (const post of posts) {
    if (!post || post.status !== 'public_verified') continue;
    const code = extractVideoCode(post);
    const title = typeof post.repostTitle === 'string' ? post.repostTitle.trim() : '';
    const rawDate = post.submittedAt || post.publishedAt || null;
    const timestamp = rawDate ? Date.parse(rawDate) : NaN;

    if (!code || !title || title.length > 180 || !Number.isFinite(timestamp)) continue;

    const item = {
      videoCode: code,
      title,
      submittedAt: new Date(timestamp).toISOString(),
      videoUrl: 'https://ifilo.net/v/' + code,
      embedUrl: 'https://ifilo.net/embed/' + code
    };
    const existing = unique.get(code);
    if (!existing || Date.parse(item.submittedAt) > Date.parse(existing.submittedAt)) {
      unique.set(code, item);
    }
  }

  const videos = Array.from(unique.values())
    .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))
    .slice(0, MAX_VIDEOS);

  return {
    schemaVersion: 1,
    channelName: 'گوشی‌باز',
    profileUrl: 'https://ifilo.net/funtime24',
    videos
  };
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error('Invalid JSON in ' + path.relative(ROOT, filePath) + ': ' + error.message);
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = filePath + '.tmp';
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tempPath, filePath);
}

function build() {
  const catalog = buildCatalog(readJson(LEDGER_PATH));
  writeJsonAtomic(OUTPUT_PATH, catalog);
  return catalog;
}

if (require.main === module) {
  try {
    const catalog = build();
    console.log('FILO_HUB_CATALOG_RESULT ' + JSON.stringify({
      videos: catalog.videos.length,
      profileUrl: catalog.profileUrl
    }));
  } catch (error) {
    console.error('FILO_HUB_CATALOG_FAILED ' + String(error && error.stack || error));
    process.exitCode = 1;
  }
}

module.exports = { MAX_VIDEOS, VIDEO_CODE_RE, extractVideoCode, buildCatalog, build };
