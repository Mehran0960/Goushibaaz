'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULTS = Object.freeze({
  maxTrackedVideos: 30,
  addPerRun: 4,
  samplePerRun: 15,
  concurrency: 2,
  timeoutMs: 12000,
  maxHtmlBytes: 3_000_000,
  maxSnapshotsPerVideo: 45,
  userAgent: 'GoushibaazPublicFiloMetrics/1.0 (+public-page-metadata-only; no playback automation)'
});

const VIDEO_CODE_RE = /^[A-Za-z0-9_-]{4,20}$/;

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error('Invalid JSON in ' + path.basename(filePath) + ': ' + error.message);
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = filePath + '.tmp';
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tempPath, filePath);
}

function parseVideoCode(value) {
  if (typeof value !== 'string') return null;
  const candidate = value.trim();
  if (VIDEO_CODE_RE.test(candidate)) return candidate;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.hostname !== 'ifilo.net' || url.username || url.password) return null;
    if (url.port && url.port !== '443') return null;
    const match = url.pathname.match(/^\/v\/([A-Za-z0-9_-]{4,20})\/?$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function canonicalVideoUrl(videoCode) {
  const code = parseVideoCode(videoCode);
  if (!code) throw new Error('Invalid Filo video code');
  return 'https://ifilo.net/v/' + code;
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

function normalizeDigits(value) {
  return String(value || '')
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

function parseCounter(value) {
  if (value == null) return null;
  const cleaned = normalizeDigits(decodeHtml(String(value)))
    .replace(/[,\u060C\u066C.\s\u00A0]/g, '')
    .trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function extractSpanCounter(html, wantedClass) {
  const expression = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
  let match;
  while ((match = expression.exec(html))) {
    const classMatch = match[1].match(/\bclass\s*=\s*(["'])(.*?)\1/i);
    if (!classMatch) continue;
    const classes = classMatch[2].split(/\s+/);
    if (!classes.includes(wantedClass)) continue;
    const text = match[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return parseCounter(text);
  }
  return null;
}

function walkVideoObjects(value, output) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) walkVideoObjects(item, output);
    return;
  }
  const type = value['@type'];
  const isVideoObject = type === 'VideoObject' || (Array.isArray(type) && type.includes('VideoObject'));
  if (isVideoObject) output.push(value);
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') walkVideoObjects(child, output);
  }
}

function extractVideoObject(html) {
  const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const videoObjects = [];
  let match;
  while ((match = scripts.exec(html))) {
    if (!/\btype\s*=\s*(["'])application\/ld\+json\1/i.test(match[1])) continue;
    const raw = match[2].trim();
    if (!raw) continue;
    try {
      walkVideoObjects(JSON.parse(raw), videoObjects);
    } catch {
      // Ignore malformed structured data; the visible page counter remains primary.
    }
  }
  return videoObjects[0] || null;
}

function extractWatchCount(videoObject) {
  if (!videoObject) return null;
  const items = Array.isArray(videoObject.interactionStatistic)
    ? videoObject.interactionStatistic
    : [videoObject.interactionStatistic];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const interaction = String(item.interactionType || '');
    if (interaction && !/WatchAction/i.test(interaction)) continue;
    const count = parseCounter(item.userInteractionCount);
    if (count != null) return count;
  }
  return null;
}

function extractMetaContent(html, property) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const propertyMatch = tag.match(/\bproperty\s*=\s*(["'])(.*?)\1/i);
    const nameMatch = tag.match(/\bname\s*=\s*(["'])(.*?)\1/i);
    const key = propertyMatch ? propertyMatch[2] : (nameMatch ? nameMatch[2] : '');
    if (key !== property) continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i);
    if (contentMatch) return decodeHtml(contentMatch[2]);
  }
  return null;
}

function parsePublicVideoPage(html) {
  if (typeof html !== 'string' || html.length === 0) {
    throw new Error('Filo page HTML is empty');
  }
  if (Buffer.byteLength(html, 'utf8') > DEFAULTS.maxHtmlBytes) {
    throw new Error('Filo page HTML exceeds the configured size limit');
  }

  const videoObject = extractVideoObject(html);
  const title = (videoObject && videoObject.name) || extractMetaContent(html, 'og:title') || null;
  const displayedVisits = extractSpanCounter(html, 'visit');
  const structuredWatchCount = extractWatchCount(videoObject);

  const counterSource = displayedVisits != null
    ? 'displayed_visit'
    : structuredWatchCount != null
      ? 'jsonld_watch_action'
      : null;
  const primaryCount = displayedVisits != null ? displayedVisits : structuredWatchCount;
  const hasJsonLd = /<script\b[^>]*type\s*=\s*(["'])application\/ld\+json\1/i.test(html);

  return {
    title: title ? String(title).trim().replace(/\s+-\s+فیلو$/u, '') : null,
    publicVisits: displayedVisits,
    likes: extractSpanCounter(html, 'favorite'),
    comments: extractSpanCounter(html, 'comment'),
    shares: extractSpanCounter(html, 'share-count'),
    structuredWatchCount,
    primaryCount,
    counterSource,
    counterMismatch: displayedVisits != null && structuredWatchCount != null && displayedVisits !== structuredWatchCount,
    parseStatus: counterSource === 'displayed_visit'
      ? 'ok'
      : counterSource === 'jsonld_watch_action'
        ? 'structured_only'
        : 'public_counter_missing',
    diagnostics: {
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      hasJsonLd,
      hasVideoObject: Boolean(videoObject),
      hasDisplayedVisitCounter: displayedVisits != null,
      hasStructuredWatchCount: structuredWatchCount != null,
      hasVisitClassMarker: /class\s*=\s*(["'])[^"']*(?:^|\s)visit(?:\s|$)[^"']*\1/i.test(html),
      hasTitle: Boolean(title)
    }
  };
}

function getVerifiedPosts(nativeLedger) {
  const posts = Array.isArray(nativeLedger && nativeLedger.posts) ? nativeLedger.posts : [];
  const mapped = [];
  for (const post of posts) {
    if (!post || post.status !== 'public_verified') continue;
    const code = parseVideoCode(post.newVideoCode || post.publicUrl);
    if (!code) continue;
    const submittedAt = post.submittedAt || post.publishedAt || null;
    const submittedMs = submittedAt ? Date.parse(submittedAt) : NaN;
    mapped.push({
      videoCode: code,
      publicUrl: canonicalVideoUrl(code),
      title: String(post.repostTitle || post.sourceTitle || '').trim(),
      categoryId: post.categoryId == null ? null : String(post.categoryId),
      submittedAt: Number.isFinite(submittedMs) ? new Date(submittedMs).toISOString() : null
    });
  }
  const unique = new Map();
  for (const post of mapped) {
    const existing = unique.get(post.videoCode);
    if (!existing || Date.parse(post.submittedAt || 0) > Date.parse(existing.submittedAt || 0)) {
      unique.set(post.videoCode, post);
    }
  }
  return Array.from(unique.values()).sort((a, b) =>
    Date.parse(b.submittedAt || 0) - Date.parse(a.submittedAt || 0)
  );
}

function selectDiversePosts(posts, excludedCodes, limit) {
  const excluded = excludedCodes instanceof Set ? excludedCodes : new Set(excludedCodes || []);
  const candidates = posts.filter(post => !excluded.has(post.videoCode));
  const groups = new Map();
  for (const post of candidates) {
    const key = post.categoryId || 'unknown';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(post);
  }
  for (const items of groups.values()) {
    items.sort((a, b) => Date.parse(b.submittedAt || 0) - Date.parse(a.submittedAt || 0));
  }
  const keys = Array.from(groups.keys()).sort((a, b) => {
    const aDate = Date.parse(groups.get(a)[0].submittedAt || 0);
    const bDate = Date.parse(groups.get(b)[0].submittedAt || 0);
    return bDate - aDate;
  });
  const selected = [];
  while (selected.length < limit) {
    let added = false;
    for (const key of keys) {
      const item = groups.get(key).shift();
      if (!item) continue;
      selected.push(item);
      added = true;
      if (selected.length >= limit) break;
    }
    if (!added) break;
  }
  return selected;
}

function createInitialState(nowIso) {
  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    policy: {
      maxTrackedVideos: DEFAULTS.maxTrackedVideos,
      addPerRun: DEFAULTS.addPerRun,
      samplePerRun: DEFAULTS.samplePerRun,
      pageRequestsAreReadOnly: true,
      playbackOrEngagementAutomation: false
    },
    trackedVideos: [],
    lastRun: null
  };
}

function hoursBetween(older, newer) {
  const delta = Date.parse(newer) - Date.parse(older);
  return Number.isFinite(delta) && delta > 0 ? delta / 3600000 : null;
}

function snapshotCounter(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  if (Number.isFinite(snapshot.primaryCount)) {
    return {
      value: snapshot.primaryCount,
      source: snapshot.counterSource || 'displayed_visit'
    };
  }
  // Backward compatibility with snapshots written before source labels were added.
  if (Number.isFinite(snapshot.publicVisits)) {
    return { value: snapshot.publicVisits, source: 'displayed_visit' };
  }
  return null;
}

function calculateGrowth(video) {
  const snapshots = Array.isArray(video.snapshots) ? video.snapshots : [];
  if (snapshots.length < 2) return null;
  const current = snapshots[snapshots.length - 1];
  const previous = snapshots[snapshots.length - 2];
  const currentCounter = snapshotCounter(current);
  const previousCounter = snapshotCounter(previous);
  if (!currentCounter || !previousCounter || currentCounter.source !== previousCounter.source) return null;
  const hours = hoursBetween(previous.checkedAt, current.checkedAt);
  if (!hours) return null;
  const delta = currentCounter.value - previousCounter.value;
  return {
    deltaCount: delta,
    elapsedHours: Number(hours.toFixed(2)),
    countPerHour: Number((delta / hours).toFixed(2)),
    counterSource: currentCounter.source,
    counterDecreased: delta < 0
  };
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function fetchPublicVideoMetric(video, options) {
  const fetchImpl = options.fetchImpl || fetch;
  const nowIso = options.nowIso || new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULTS.timeoutMs);
  try {
    const response = await fetchImpl(video.publicUrl, {
      method: 'GET',
      redirect: 'error',
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'user-agent': DEFAULTS.userAgent
      },
      signal: controller.signal
    });
    if (!response || !response.ok) {
      return {
        videoCode: video.videoCode,
        attemptedAt: nowIso,
        error: 'http_' + (response ? response.status : 'no_response')
      };
    }
    const html = await response.text();
    if (Buffer.byteLength(html, 'utf8') > DEFAULTS.maxHtmlBytes) {
      return { videoCode: video.videoCode, attemptedAt: nowIso, error: 'html_too_large' };
    }
    const parsed = parsePublicVideoPage(html);
    return {
      videoCode: video.videoCode,
      attemptedAt: nowIso,
      metric: parsed,
      diagnostics: parsed.diagnostics
    };
  } catch (error) {
    return {
      videoCode: video.videoCode,
      attemptedAt: nowIso,
      error: error && error.name === 'AbortError' ? 'request_timeout' : String(error && error.message || error).slice(0, 180)
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildMarkdownReport(state, run) {
  const tracked = Array.isArray(state.trackedVideos) ? state.trackedVideos : [];
  const measured = tracked.map(video => ({
    video,
    growth: calculateGrowth(video),
    latest: Array.isArray(video.snapshots) && video.snapshots.length
      ? video.snapshots[video.snapshots.length - 1]
      : null
  }));
  const ranked = measured
    .filter(item => item.growth && !item.growth.counterDecreased)
    .sort((a, b) => b.growth.countPerHour - a.growth.countPerHour)
    .slice(0, 15);

  const lines = [
    '# گزارش پایش بازدید عمومی ویدئوهای فیلو',
    '',
    '- زمان اجرا (UTC): ' + run.checkedAt,
    '- شناسه‌های عمومیِ پایش‌شده: ' + tracked.length,
    '- درخواست‌های صفحه در این اجرا: ' + run.attempted,
    '- پاسخ دارای شمارندهٔ نمایشی صفحه: ' + run.parsedDisplayed,
    '- پاسخ دارای WatchAction در JSON-LD (fallback): ' + run.parsedStructuredOnly,
    '- خطا/نبود هر دو شمارنده: ' + run.errors,
    '- صفحات دارای JSON-LD: ' + run.diagnosticSummary.pagesWithJsonLd,
    '- صفحات دارای VideoObject: ' + run.diagnosticSummary.pagesWithVideoObject,
    '- صفحات دارای شمارندهٔ نمایشی visit: ' + run.diagnosticSummary.pagesWithDisplayedVisitCounter,
    '- صفحات دارای WatchAction قابل‌خواندن: ' + run.diagnosticSummary.pagesWithStructuredWatchCount,
    '- اختلاف شمارندهٔ نمایشی و دادهٔ ساختاریافته: ' + run.counterMismatches,
    '',
    'این گزارش فقط شمارندهٔ عمومی صفحه را ثبت می‌کند؛ بازدید یکتا، زمان تماشا، نگهداشت مخاطب یا دنبال‌کنندهٔ جدید را اندازه نمی‌گیرد.',
    '',
    '## بیشترین رشد مشاهده‌شده در نمونهٔ پایش',
    ''
  ];
  if (!ranked.length) {
    lines.push('هنوز دو snapshot قابل‌مقایسه برای هیچ ویدئویی موجود نیست.');
  } else {
    lines.push('| ویدئو | شمارندهٔ فعلی | منبع شمارنده | تغییر بین دو نمونه | تغییر/ساعت |');
    lines.push('|---|---:|---|---:|---:|');
    for (const item of ranked) {
      const currentCounter = snapshotCounter(item.latest);
      const sourceLabel = item.growth.counterSource === 'jsonld_watch_action'
        ? 'JSON-LD WatchAction'
        : 'شمارندهٔ نمایشی صفحه';
      lines.push('| [' + (item.video.title || item.video.videoCode).replace(/\|/g, ' ') +
        '](' + item.video.publicUrl + ') | ' + currentCounter.value +
        ' | ' + sourceLabel +
        ' | ' + (item.growth.deltaCount > 0 ? '+' : '') + item.growth.deltaCount +
        ' | ' + item.growth.countPerHour + ' |');
    }
  }
  lines.push('', '## وضعیت و محدودیت‌ها', '');
  lines.push('- برداشت فقط از صفحهٔ عمومی ifilo.net/v/<code> انجام می‌شود؛ هیچ login، API خصوصی، دریافت فایل ویدئو یا درخواست پخش اجرا نمی‌شود.');
  lines.push('- اولویت شمارنده با مقدار نمایشی visit است؛ اگر آن در HTML خام نباشد، WatchAction داخل JSON-LD فقط با برچسب منبع مستقل به‌عنوان fallback ثبت می‌شود. دو منبع هیچ‌گاه در یک نرخ رشد با هم مخلوط نمی‌شوند.');
  lines.push('- این نمونه به‌صورت چرخشی از پست‌های public_verified انتخاب می‌شود و نمایندهٔ تمام پست‌ها یا کل مخاطبان فیلو نیست.');
  lines.push('- هر کاهش شمارنده یا تغییر ساختار صفحه باید پیش از نتیجه‌گیری بررسی شود؛ رشد منفی به‌صورت رشد مثبت رتبه‌بندی نمی‌شود.');
  return lines.join('\n') + '\n';
}

async function runMetrics(options = {}) {
  const root = options.root || ROOT;
  const now = options.now instanceof Date ? options.now : new Date();
  const nowIso = now.toISOString();
  const nativePath = path.join(root, 'state', 'filo-native-republished.json');
  const statePath = path.join(root, 'state', 'filo-view-metrics.json');
  const reportPath = path.join(root, 'reports', 'latest-filo-view-metrics.md');
  const jsonReportPath = path.join(root, 'out', 'filo-public-view-metrics.json');

  const nativeLedger = readJson(nativePath, null);
  if (!nativeLedger) throw new Error('Native Filo publication ledger is missing');
  const existingState = readJson(statePath, createInitialState(nowIso));
  if (existingState.schemaVersion !== 1 || !Array.isArray(existingState.trackedVideos)) {
    throw new Error('Unsupported or invalid Filo public metrics state schema');
  }

  const verifiedPosts = getVerifiedPosts(nativeLedger);
  const tracked = existingState.trackedVideos;
  const trackedCodes = new Set(tracked.map(video => video.videoCode));
  const initialSeed = tracked.length === 0;
  const newLimit = initialSeed ? DEFAULTS.maxTrackedVideos : DEFAULTS.addPerRun;
  const newPosts = selectDiversePosts(verifiedPosts, trackedCodes, newLimit);

  for (const post of newPosts) {
    tracked.push({
      ...post,
      firstTrackedAt: nowIso,
      lastAttemptAt: null,
      lastCheckedAt: null,
      lastError: null,
      snapshots: []
    });
  }

  tracked.sort((a, b) => Date.parse(b.submittedAt || 0) - Date.parse(a.submittedAt || 0));
  if (tracked.length > DEFAULTS.maxTrackedVideos) {
    tracked.splice(DEFAULTS.maxTrackedVideos);
  }

  const due = tracked.slice().sort((a, b) => {
    const aUnsampled = !Array.isArray(a.snapshots) || a.snapshots.length === 0;
    const bUnsampled = !Array.isArray(b.snapshots) || b.snapshots.length === 0;
    if (aUnsampled !== bUnsampled) return aUnsampled ? -1 : 1;
    if (aUnsampled) return Date.parse(b.submittedAt || 0) - Date.parse(a.submittedAt || 0);
    return Date.parse(a.lastAttemptAt || a.lastCheckedAt || 0) - Date.parse(b.lastAttemptAt || b.lastCheckedAt || 0);
  }).slice(0, DEFAULTS.samplePerRun);

  const results = await mapLimit(due, DEFAULTS.concurrency, video =>
    fetchPublicVideoMetric(video, { ...options, nowIso })
  );

  let parsed = 0;
  let parsedDisplayed = 0;
  let parsedStructuredOnly = 0;
  let counterMismatches = 0;
  let errors = 0;
  const resultMap = new Map(results.map(result => [result.videoCode, result]));
  for (const video of tracked) {
    const result = resultMap.get(video.videoCode);
    if (!result) continue;
    video.lastAttemptAt = result.attemptedAt;
    if (result.error) {
      video.lastError = result.error;
      errors += 1;
      continue;
    }
    const metric = result.metric;
    video.lastDiagnostics = metric.diagnostics || result.diagnostics || null;
    const hasUsableCounter = metric.parseStatus === 'ok' || metric.parseStatus === 'structured_only';
    video.lastError = hasUsableCounter ? null : metric.parseStatus;
    if (hasUsableCounter) {
      parsed += 1;
      if (metric.parseStatus === 'ok') parsedDisplayed += 1;
      else parsedStructuredOnly += 1;
      if (metric.counterMismatch) counterMismatches += 1;
      video.lastCheckedAt = result.attemptedAt;
      video.snapshots = Array.isArray(video.snapshots) ? video.snapshots : [];
      video.snapshots.push({
        checkedAt: result.attemptedAt,
        primaryCount: metric.primaryCount,
        counterSource: metric.counterSource,
        publicVisits: metric.publicVisits,
        likes: metric.likes,
        comments: metric.comments,
        shares: metric.shares,
        structuredWatchCount: metric.structuredWatchCount,
        counterMismatch: metric.counterMismatch
      });
      if (video.snapshots.length > DEFAULTS.maxSnapshotsPerVideo) {
        video.snapshots = video.snapshots.slice(-DEFAULTS.maxSnapshotsPerVideo);
      }
    } else {
      errors += 1;
    }
  }

  const diagnosticSummary = {
    pagesWithJsonLd: results.filter(result => result.metric && result.metric.diagnostics && result.metric.diagnostics.hasJsonLd).length,
    pagesWithVideoObject: results.filter(result => result.metric && result.metric.diagnostics && result.metric.diagnostics.hasVideoObject).length,
    pagesWithDisplayedVisitCounter: results.filter(result => result.metric && result.metric.diagnostics && result.metric.diagnostics.hasDisplayedVisitCounter).length,
    pagesWithStructuredWatchCount: results.filter(result => result.metric && result.metric.diagnostics && result.metric.diagnostics.hasStructuredWatchCount).length
  };
  const run = {
    checkedAt: nowIso,
    attempted: due.length,
    parsed,
    parsedDisplayed,
    parsedStructuredOnly,
    errors,
    counterMismatches,
    diagnosticSummary,
    newTracked: newPosts.length,
    nativePublicVerifiedCount: verifiedPosts.length,
    trackedCount: tracked.length
  };
  existingState.updatedAt = nowIso;
  existingState.policy = {
    maxTrackedVideos: DEFAULTS.maxTrackedVideos,
    addPerRun: DEFAULTS.addPerRun,
    samplePerRun: DEFAULTS.samplePerRun,
    concurrency: DEFAULTS.concurrency,
    pageRequestsAreReadOnly: true,
    playbackOrEngagementAutomation: false
  };
  existingState.lastRun = run;
  existingState.trackedVideos = tracked;

  writeJsonAtomic(statePath, existingState);
  const markdown = buildMarkdownReport(existingState, run);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, markdown, 'utf8');
  writeJsonAtomic(jsonReportPath, {
    generatedAt: nowIso,
    run,
    trackedVideos: tracked.map(video => ({
      videoCode: video.videoCode,
      publicUrl: video.publicUrl,
      title: video.title,
      submittedAt: video.submittedAt,
      snapshots: video.snapshots,
      growth: calculateGrowth(video),
      lastError: video.lastError,
      lastDiagnostics: video.lastDiagnostics || null
    }))
  });
  return { run, state: existingState, markdown };
}

if (require.main === module) {
  runMetrics()
    .then(({ run }) => {
      console.log('FILO_PUBLIC_VIEW_METRICS_RESULT ' + JSON.stringify(run));
    })
    .catch(error => {
      console.error('FILO_PUBLIC_VIEW_METRICS_FAILED ' + String(error && error.stack || error));
      process.exitCode = 1;
    });
}

module.exports = {
  DEFAULTS,
  parseVideoCode,
  canonicalVideoUrl,
  parseCounter,
  extractSpanCounter,
  extractWatchCount,
  parsePublicVideoPage,
  getVerifiedPosts,
  selectDiversePosts,
  calculateGrowth,
  runMetrics
};
