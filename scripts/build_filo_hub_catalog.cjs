'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LEDGER_PATH = path.join(ROOT, 'state', 'filo-native-republished.json');
const OUTPUT_PATH = path.join(ROOT, 'public', 'filo-hub-catalog.json');
const MAX_VIDEOS = 36;
const VIDEO_CODE_RE = /^[A-Za-z0-9_-]{4,20}$/;
const ALLOWED_THUMB_HOSTS = new Set(['star.ifilo.net', 'soil.ifilo.net']);
const METADATA_CONCURRENCY = 4;
const METADATA_TIMEOUT_MS = 12000;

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

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const point = Number(code);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
        ? String.fromCodePoint(point) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => {
      const point = Number.parseInt(code, 16);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
        ? String.fromCodePoint(point) : '';
    });
}

function extractMetaContent(html, key) {
  const tags = String(html || '').match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attributes = {};
    for (const match of tag.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
    }
    const identity = attributes.property || attributes.name || '';
    if (identity.toLowerCase() === key.toLowerCase() && attributes.content) {
      return decodeHtml(attributes.content).trim();
    }
  }
  return '';
}

function safeThumbnailUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || !ALLOWED_THUMB_HOSTS.has(url.hostname)) return null;
    if (url.username || url.password || (url.port && url.port !== '443')) return null;
    if (!url.pathname.startsWith('/filo/video/')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function cleanDescription(value, title) {
  let description = decodeHtml(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!description) return title;
  if (description.startsWith(title)) {
    description = description.slice(title.length).replace(/^[\s:：،,؛\-–—]+/, '').trim();
  }
  description = description
    .replace(/(?:👍\s*)?(?:خوشت اومد|لایک کن|گوشی.?باز رو در فیلو دنبال کن|این وید(?:ئو|یو) رو دوست داشتین|این وید(?:ئو|یو) رو پسندیدین).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const normalizedTitle = title.toLocaleLowerCase('fa-IR').replace(/[\s\p{P}\p{S}]+/gu, '');
  const normalizedDescription = description.toLocaleLowerCase('fa-IR').replace(/[\s\p{P}\p{S}]+/gu, '');
  const genericBoilerplate = /^(?:این\s+)?وید(?:ئو|یو)\s+درباره/iu.test(description);
  const repetitiveHype = /(?:بسیار\s+){2,}|(?:خیلی\s+){2,}|(?:جذاب\s+){2,}/iu.test(description);
  const titleEcho = normalizedDescription === normalizedTitle || normalizedDescription.length < 8;

  if (genericBoilerplate || repetitiveHype || titleEcho) return title;
  return (description || title).slice(0, 500);
}

function extractPublicMetadata(html, title) {
  const thumbnailUrl = safeThumbnailUrl(
    extractMetaContent(html, 'og:image') || extractMetaContent(html, 'twitter:image')
  );
  const description = cleanDescription(
    extractMetaContent(html, 'og:description') || extractMetaContent(html, 'description'),
    title
  );
  return { thumbnailUrl, description };
}

function classifyVideoCategory(title, description = '', sourceLabel = '') {
  const text = (String(sourceLabel || '') + ' ' + String(title || '') + ' ' + String(description || ''))
    .normalize('NFKC').toLocaleLowerCase('fa-IR');
  const categories = [
    { slug: 'music', label: 'موسیقی', pattern: /موسیقی|موزیک|آهنگ|اهنگ|ترانه|خواننده|خوانندگی|نوازند|سنتور|گیتار|پیانو|دستگاه موسیقی|رقص|dance|music|song|singer|instrument/i },
    { slug: 'comedy', label: 'طنز و سرگرمی', pattern: /طنز|خنده|بامزه|کمدی|شوخی|سوتی|دوربین مخفی|جوکر|prank|funny|comedy|humou?r|fail/i },
    { slug: 'food', label: 'آشپزی و غذا', pattern: /آشپزی|آشپز|غذا|خوراک|دستور پخت|طرز تهیه|کیک|شیرینی|نان پزی|قنادی|cooking|recipe|food|baking/i },
    { slug: 'animals', label: 'حیوانات', pattern: /حیوان|گربه|سگ|پرنده|طوطی|سنجاب|حیات وحش|cat|dog|animal|pet|wildlife/i },
    { slug: 'sports', label: 'ورزش و مهارت', pattern: /ورزش|فوتبال|بسکتبال|والیبال|تنیس|پارکور|ورزشکار|شنا|بدنسازی|تمرین|مهارت|trick shot|football|sport|basketball|tennis/i },
    { slug: 'technology', label: 'فناوری و هوش مصنوعی', pattern: /هوش مصنوعی|فناوری|تکنولوژی|ربات|گجت|موبایل|گوشی|کامپیوتر|نرم افزار|AI|robot|technology|gadget/i },
    { slug: 'learning', label: 'آموزش و ترفند', pattern: /آموزش|ترفند|نکته|روش|چگونه|چطور|راهنما|یاد بگیر|ساختن|کاردستی|DIY|tutorial|how to|guide|life hack/i },
    { slug: 'travel', label: 'طبیعت و سفر', pattern: /سفر|گردشگری|ایرانگردی|طبیعت|جنگل|دریا|آبشار|منظره|شهر|روستا|travel|nature|waterfall|ocean/i }
  ];
  for (const category of categories) {
    if (category.pattern.test(text)) return { categorySlug: category.slug, categoryLabel: category.label };
  }
  return { categorySlug: 'other', categoryLabel: 'ویدئوهای دیگر' };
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

    const sourceDescription = String(
      post.repostDescription || post.description || post.sourceDescription || ''
    ).trim();
    const description = cleanDescription(sourceDescription, title);
    const sourceLabel = String(
      post.feedTagLabel || post.categoryName || post.category_name || post.categoryTitle || ''
    ).trim();
    const category = classifyVideoCategory(title, description, sourceLabel);
    const item = {
      videoCode: code,
      title,
      description,
      categorySlug: category.categorySlug,
      categoryLabel: category.categoryLabel,
      submittedAt: new Date(timestamp).toISOString(),
      videoUrl: 'https://ifilo.net/v/' + code,
      embedUrl: 'https://ifilo.net/embed/' + code,
      thumbnailUrl: null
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
    schemaVersion: 3,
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

function readOptionalJson(filePath) {
  try {
    return readJson(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function enrichCatalog(catalog, previousCatalog, fetchImpl = globalThis.fetch) {
  const oldByCode = new Map(
    (Array.isArray(previousCatalog && previousCatalog.videos) ? previousCatalog.videos : [])
      .filter(video => video && VIDEO_CODE_RE.test(String(video.videoCode || '')))
      .map(video => [video.videoCode, video])
  );

  const videos = catalog.videos.map(video => {
    const old = oldByCode.get(video.videoCode) || {};
    const previousThumbnail = safeThumbnailUrl(old.thumbnailUrl);
    const previousDescription = typeof old.description === 'string' && old.description.trim()
      ? cleanDescription(old.description, video.title) : '';
    const canReuse = old.title === video.title && previousThumbnail;
    return {
      ...video,
      description: canReuse ? (previousDescription || video.title) : video.description,
      thumbnailUrl: canReuse ? previousThumbnail : null
    };
  });

  let nextIndex = 0;
  let enrichedCount = 0;
  const worker = async () => {
    while (nextIndex < videos.length) {
      const index = nextIndex++;
      const video = videos[index];
      if (video.thumbnailUrl && video.description && video.description !== video.title) continue;

      try {
        const response = await fetchImpl(video.videoUrl, {
          method: 'GET',
          headers: { accept: 'text/html', 'user-agent': 'GoushibaazVideoHub/1.0 (+public video metadata)' },
          signal: AbortSignal.timeout(METADATA_TIMEOUT_MS)
        });
        if (!response.ok) continue;
        const html = await response.text();
        const metadata = extractPublicMetadata(html, video.title);
        if (metadata.thumbnailUrl) {
          video.thumbnailUrl = metadata.thumbnailUrl;
          enrichedCount += 1;
        }
        if (metadata.description && metadata.description !== video.title) {
          video.description = metadata.description;
        }
      } catch {
        // Public-page metadata is an enhancement. A transient host error must not block publishing.
      }
    }
  };

  await Promise.all(Array.from(
    { length: Math.min(METADATA_CONCURRENCY, videos.length) },
    () => worker()
  ));

  return {
    ...catalog,
    videos,
    metadata: {
      source: 'public_ifilo_page_og',
      enrichedThumbnails: enrichedCount
    }
  };
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = filePath + '.tmp';
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tempPath, filePath);
}

async function build() {
  const catalog = buildCatalog(readJson(LEDGER_PATH));
  const previousCatalog = readOptionalJson(OUTPUT_PATH);
  const enriched = await enrichCatalog(catalog, previousCatalog);
  writeJsonAtomic(OUTPUT_PATH, enriched);
  return enriched;
}

if (require.main === module) {
  build().then(catalog => {
    console.log('FILO_HUB_CATALOG_RESULT ' + JSON.stringify({
      videos: catalog.videos.length,
      thumbnails: catalog.videos.filter(video => video.thumbnailUrl).length,
      profileUrl: catalog.profileUrl
    }));
  }).catch(error => {
    console.error('FILO_HUB_CATALOG_FAILED ' + String(error && error.stack || error));
    process.exitCode = 1;
  });
}

module.exports = {
  MAX_VIDEOS,
  VIDEO_CODE_RE,
  extractVideoCode,
  decodeHtml,
  extractMetaContent,
  safeThumbnailUrl,
  cleanDescription,
  extractPublicMetadata,
  classifyVideoCategory,
  buildCatalog,
  enrichCatalog,
  build
};