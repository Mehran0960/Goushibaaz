const CATALOG_URLS = [
  // The Contents API with the raw media type avoids stale raw-CDN branch snapshots.
  // A five-minute edge cache limits anonymous API usage while keeping new posts fresh.
  "https://api.github.com/repos/Mehran0960/Goushibaaz/contents/public/filo-hub-catalog.json?ref=main",
  "https://raw.githubusercontent.com/Mehran0960/Goushibaaz/main/public/filo-hub-catalog.json",
  "https://cdn.jsdelivr.net/gh/Mehran0960/Goushibaaz@main/public/filo-hub-catalog.json"
];
const PROFILE_URL = "https://ifilo.net/funtime24";
const VIDEO_URL = "https://ifilo.net/v/";
const EMBED_URL = "https://ifilo.net/embed/";
const CODE_RE = /^[A-Za-z0-9_-]{4,20}$/;
const MAX_CATALOG_BYTES = 200000;

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function validCode(value) {
  return typeof value === "string" && CODE_RE.test(value);
}

function safeThumbnailUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !["star.ifilo.net", "soil.ifilo.net"].includes(url.hostname)) return null;
    if (url.username || url.password || (url.port && url.port !== "443")) return null;
    if (!url.pathname.startsWith("/filo/video/")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeJsonLd(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function sanitizeCatalog(input) {
  if (!input || ![1, 2, 3].includes(input.schemaVersion) || !Array.isArray(input.videos)) {
    return { schemaVersion: 3, channelName: "گوشی‌باز", profileUrl: PROFILE_URL, videos: [] };
  }

  const seen = new Set();
  const videos = [];
  for (const item of input.videos) {
    if (!item || !validCode(item.videoCode) || seen.has(item.videoCode)) continue;
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 180) : "";
    const timestamp = item.submittedAt ? Date.parse(item.submittedAt) : NaN;
    if (!title || !Number.isFinite(timestamp)) continue;
    seen.add(item.videoCode);
    const description = typeof item.description === "string" && item.description.trim()
      ? item.description.trim().slice(0, 500) : title;
    const categorySlug = typeof item.categorySlug === "string" &&
      /^[a-z0-9-]{2,30}$/.test(item.categorySlug) ? item.categorySlug : "other";
    const categoryLabel = typeof item.categoryLabel === "string" && item.categoryLabel.trim()
      ? item.categoryLabel.trim().slice(0, 60) : "ویدئوهای دیگر";
    videos.push({
      videoCode: item.videoCode,
      title,
      description,
      categorySlug,
      categoryLabel,
      thumbnailUrl: safeThumbnailUrl(item.thumbnailUrl),
      submittedAt: new Date(timestamp).toISOString(),
      videoUrl: VIDEO_URL + item.videoCode,
      embedUrl: EMBED_URL + item.videoCode
    });
  }

  videos.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  return {
    schemaVersion: 3,
    channelName: "گوشی‌باز",
    profileUrl: PROFILE_URL,
    videos: videos.slice(0, 36)
  };
}

async function loadCatalog() {
  let lastError = "catalog_unavailable";
  for (const source of CATALOG_URLS) {
    try {
      const isGithubContentsApi = source.startsWith("https://api.github.com/");
      const response = await fetch(source, {
        method: "GET",
        redirect: "follow",
        headers: {
          accept: isGithubContentsApi ? "application/vnd.github.raw+json" : "application/json",
          ...(isGithubContentsApi ? { "X-GitHub-Api-Version": "2022-11-28" } : {})
        },
        cf: { cacheTtl: isGithubContentsApi ? 300 : 30, cacheEverything: true }
      });
      if (!response.ok) {
        lastError = "catalog_http_" + response.status;
        continue;
      }

      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > MAX_CATALOG_BYTES) {
        lastError = "catalog_too_large";
        continue;
      }

      const parsed = JSON.parse(text);
      const catalog = sanitizeCatalog(parsed);
      if (Array.isArray(parsed.videos) && parsed.videos.length > 0 && catalog.videos.length === 0) {
        lastError = "catalog_schema_invalid";
        continue;
      }
      return { error: null, catalog };
    } catch (error) {
      lastError = String(error && error.message || error).slice(0, 160);
    }
  }

  return { error: lastError, catalog: sanitizeCatalog(null) };
}

function formatDate(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "";
  return new Date(timestamp).toLocaleDateString("fa-IR", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}

function videoCard(video) {
  const code = escapeHtml(video.videoCode);
  const title = escapeHtml(video.title);
  const description = escapeHtml(video.description || "");
  const date = escapeHtml(formatDate(video.submittedAt));
  const categorySlug = /^[a-z0-9-]{2,30}$/.test(String(video.categorySlug || "")) ? video.categorySlug : "other";
  const categoryLabel = escapeHtml(video.categoryLabel || "ویدئوهای دیگر");
  const path = "/video/" + encodeURIComponent(video.videoCode);
  const categoryLink = '<a class="video-mark" href="/category/' + encodeURIComponent(categorySlug) + '">' + categoryLabel + '</a>';
  const thumbnail = video.thumbnailUrl
    ? '<a class="card-thumb" href="' + path + '" aria-label="مشاهدهٔ ' + title + '"><img src="' +
      escapeHtml(video.thumbnailUrl) + '" alt="' + title + '" loading="lazy" decoding="async" width="720" height="404"></a>'
    : "";
  const descriptionHtml = description && description !== title
    ? '<p class="card-description">' + description + '</p>' : "";
  const searchText = escapeHtml((video.title + " " + (video.description || "") + " " + (video.categoryLabel || "")).toLocaleLowerCase("fa-IR"));
  return '<article class="video-card" data-search="' + searchText + '">' +
    '<div class="card-topline">' + categoryLink + '<time>' + date + "</time></div>" +
    "<h2><a href=\"" + path + "\">" + title + "</a></h2>" + descriptionHtml + thumbnail +
    '<div class="player-shell">' +
    '<button class="play-button" type="button" data-play="' + code + '" data-title="' + title + '">' +
    '<span class="play-icon" aria-hidden="true">▶</span> پخش ویدئو</button>' +
    "<p>با انتخاب شما، پلیر رسمی فیلو باز می‌شود.</p></div>" +
    '<div class="card-links">' +
    '<a href="' + VIDEO_URL + code + '" target="_blank" rel="noopener">مشاهدهٔ مستقیم در فیلو ↗</a>' +
    '<a href="' + path + '">صفحهٔ این ویدئو</a></div></article>';
}

function categoryGroups(catalog, minimumCount = 2) {
  const groups = new Map();
  for (const video of Array.isArray(catalog && catalog.videos) ? catalog.videos : []) {
    const slug = /^[a-z0-9-]{2,30}$/.test(String(video.categorySlug || "")) ? video.categorySlug : "other";
    const label = String(video.categoryLabel || "ویدئوهای دیگر").slice(0, 60);
    const group = groups.get(slug) || { slug, label, videos: [] };
    group.videos.push(video);
    groups.set(slug, group);
  }
  return Array.from(groups.values())
    .filter(group => group.videos.length >= Math.max(1, Number(minimumCount) || 2))
    .sort((a, b) => b.videos.length - a.videos.length || a.label.localeCompare(b.label, "fa"));
}

function renderCategory(catalog, group, canonical, googleSiteVerification) {
  const cards = group.videos.map(videoCard).join("");
  const body = '<main><section class="hero category-hero">' +
    '<p class="tagline"><a href="/">← بازگشت به همهٔ ویدئوها</a></p>' +
    "<h2>" + escapeHtml(group.label) + "</h2>" +
    "<p>ویدئوهای هم‌موضوع گوشی‌باز را یک‌جا ببینید. هر پخش با انتخاب خودتان در پلیر رسمی فیلو انجام می‌شود.</p>" +
    '<div class="actions"><a class="pill-link pill-primary" href="' + PROFILE_URL + '" target="_blank" rel="noopener">دنبال‌کردن گوشی‌باز در فیلو ↗</a></div>' +
    "</section><div class=\"toolbar\"><h2>ویدئوهای این موضوع <span class=\"tagline\">(" + group.videos.length + ")</span></h2></div>" +
    '<section class="grid" aria-label="ویدئوهای ' + escapeHtml(group.label) + '">' + cards + "</section></main>";
  return layout({
    title: group.label + " | ویدئوهای گوشی‌باز در فیلو",
    description: "فهرست ویدئوهای " + group.label + " در کانال گوشی‌باز؛ پخش از پلیر رسمی فیلو.",
    canonical,
    googleSiteVerification,
    robots: group.videos.length >= 2 ? "index,follow" : "noindex,follow",
    body
  });
}
function playerScript() {
  return "<script>" +
    "(()=>{" +
    "const re=/^[A-Za-z0-9_-]{4,20}$/;" +
    "document.addEventListener('click',(event)=>{" +
    "const button=event.target.closest('[data-play]');if(!button)return;" +
    "const code=button.dataset.play||'';if(!re.test(code))return;" +
    "const shell=button.closest('.player-shell');if(!shell||shell.dataset.loaded==='1')return;" +
    "const frame=document.createElement('iframe');" +
    "frame.src='https://ifilo.net/embed/'+code;" +
    "frame.title='پخش '+(button.dataset.title||'ویدئو');" +
    "frame.loading='lazy';" +
    "frame.referrerPolicy='strict-origin-when-cross-origin';" +
    "frame.allow='fullscreen; picture-in-picture';" +
    "frame.setAttribute('allowfullscreen','');" +
    "shell.dataset.loaded='1';shell.replaceChildren(frame);" +
    "});" +
    "const search=document.getElementById('video-search');" +
    "const cards=Array.from(document.querySelectorAll('.video-card'));" +
    "if(search){search.addEventListener('input',()=>{" +
    "const term=search.value.trim().toLocaleLowerCase('fa-IR');" +
    "for(const card of cards){card.hidden=term!==''&&!card.dataset.search.includes(term);}" +
    "});}" +
    "})();" +
    "</script>";
}

function normalizeGoogleSiteVerification(value) {
  const token = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9_-]{20,128}$/.test(token) ? token : "";
}

function layout(options) {
  const title = escapeHtml(options.title);
  const description = escapeHtml(options.description);
  const canonical = escapeHtml(options.canonical);
  const robots = options.robots || "index,follow";
  return '<!doctype html><html lang="fa" dir="rtl"><head>' +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    '<meta name="color-scheme" content="dark"><meta name="theme-color" content="#10182b">' +
    '<meta name="description" content="' + description + '">' +
    '<meta name="robots" content="' + robots + '">' +
    (normalizeGoogleSiteVerification(options.googleSiteVerification)
      ? '<meta name="google-site-verification" content="' + normalizeGoogleSiteVerification(options.googleSiteVerification) + '">' : "") +
    '<link rel="canonical" href="' + canonical + '">' +
    '<meta property="og:type" content="' + escapeHtml(options.type || "website") + '"><meta property="og:title" content="' + title + '">' +
    '<meta property="og:description" content="' + description + '"><meta property="og:site_name" content="گوشی‌باز"><meta property="og:locale" content="fa_IR"><meta property="og:url" content="' + canonical + '">' +
    (options.image ? '<meta property="og:image" content="' + escapeHtml(options.image) + '"><meta name="twitter:image" content="' + escapeHtml(options.image) + '">' : "") +
    '<meta name="twitter:card" content="' + (options.image ? "summary_large_image" : "summary") + '"><meta name="twitter:title" content="' + title + '"><meta name="twitter:description" content="' + description + '">' +
    "<link rel=\"preconnect\" href=\"https://ifilo.net\" crossorigin><link rel=\"preconnect\" href=\"https://star.ifilo.net\" crossorigin>" +
    "<title>" + title + "</title>" + (options.head || "") +
    "<style>" +
    ":root{color-scheme:dark;--bg:#0c1323;--panel:#151f34;--text:#f2f5fc;--muted:#a9b5ca;--line:#293952;--accent:#68d5cb;--accent2:#a5efe4}" +
    "*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at top,#172741 0%,var(--bg) 58%);color:var(--text);font-family:Tahoma,'Vazirmatn',system-ui,sans-serif;line-height:1.75}" +
    "a{color:var(--accent2);text-decoration:none}a:hover{text-decoration:underline}.wrap{width:min(1120px,calc(100% - 28px));margin:auto}" +
    "header{padding:30px 0 22px;border-bottom:1px solid var(--line)}.brand{display:flex;align-items:center;gap:12px}" +
    ".brand-mark{width:44px;height:44px;border-radius:14px;background:linear-gradient(140deg,#71ded2,#3a8eab);display:grid;place-items:center;color:#0b1725;font-size:23px;font-weight:900}" +
    ".brand h1{font-size:clamp(22px,4vw,32px);line-height:1.35;margin:0}.tagline{margin:7px 0 0;color:var(--muted);font-size:14px}" +
    ".hero{padding:24px 0 18px}.hero p{color:var(--muted);max-width:760px;margin:6px 0 0}.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}" +
    ".pill-link{border:1px solid var(--line);border-radius:999px;padding:8px 14px;font-size:13px}.pill-primary{background:var(--accent);border-color:var(--accent);color:#08202a;font-weight:800}" +
    ".toolbar{display:flex;gap:12px;align-items:center;justify-content:space-between;margin:18px 0}.toolbar h2{font-size:18px;margin:0}" +
    "input[type=search]{width:min(100%,360px);background:#101b2d;border:1px solid var(--line);border-radius:12px;padding:12px 14px;color:var(--text);font:inherit;outline:none}" +
    "input[type=search]:focus{border-color:var(--accent)}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}" +
    ".video-card{min-width:0;background:linear-gradient(160deg,var(--panel),#111b2d);border:1px solid var(--line);border-radius:18px;padding:16px;box-shadow:0 12px 32px #0002}" +
    ".card-topline{display:flex;align-items:center;justify-content:space-between;color:var(--muted);font-size:12px}.video-mark{background:#243c50;color:var(--accent2);border-radius:999px;padding:3px 9px}" +
    ".category-nav{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 22px}.category-pill{border:1px solid var(--line);border-radius:999px;padding:6px 12px;color:var(--accent2);font-size:12px}.category-pill:hover{background:#20334b;text-decoration:none}.card-description{color:var(--muted);font-size:13px;line-height:1.8;margin:0 0 12px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.video-card h2{font-size:17px;line-height:1.65;margin:10px 0 14px}.card-thumb{display:block;overflow:hidden;border-radius:13px;background:#0d1728}.card-thumb img,.detail-poster{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:13px}.player-shell{min-height:96px;display:grid;place-content:center;justify-items:center;gap:6px;padding:14px;border:1px dashed #3b506b;border-radius:14px;background:#0d1728}" +
    ".player-shell p{font-size:11px;color:var(--muted);margin:0;text-align:center}.play-button{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:999px;background:var(--accent);color:#08202a;padding:10px 20px;font:inherit;font-weight:800;cursor:pointer}" +
    ".play-button:hover{background:var(--accent2)}.play-icon{font-size:12px}iframe{width:100%;aspect-ratio:16/9;border:0;border-radius:12px;background:#000;display:block}" +
    ".card-links{display:flex;gap:14px;flex-wrap:wrap;margin-top:14px;font-size:12px}.empty{color:var(--muted);background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px}" +
    ".detail{max-width:820px;margin:26px auto}.detail h1{font-size:clamp(21px,4vw,28px);line-height:1.6}.detail-description{color:var(--muted);max-width:760px}.detail .player-shell{min-height:140px;margin:16px 0}.related-section{margin:30px 0}.related-section h2{font-size:19px}.category-hero{padding-bottom:10px}" +
    "footer{margin-top:42px;padding:24px 0 34px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}footer p{margin:5px 0}" +
    "@media(max-width:720px){.grid{grid-template-columns:1fr}.toolbar{align-items:stretch;flex-direction:column}.toolbar input{width:100%}.video-card{padding:14px}header{padding-top:22px}}" +
    "</style></head><body><div class=\"wrap\">" +
    '<header><a class="brand" href="/" aria-label="صفحهٔ اصلی گوشی‌باز"><span class="brand-mark" aria-hidden="true">گ</span>' +
    "<span><h1>گوشی‌باز</h1><p class=\"tagline\">ویدئوهای تازه؛ مستقیم از فیلو</p></span></a></header>" +
    options.body +
    '<footer><p>نسخهٔ اصلی ویدئوها روی فیلو میزبانی می‌شود؛ این صفحه فقط لینک و پلیر رسمی فیلو را نمایش می‌دهد.</p>' +
    '<p><a href="' + PROFILE_URL + '" target="_blank" rel="noopener">کانال گوشی‌باز در فیلو</a></p></footer></div>' +
    playerScript() + "</body></html>";
}

function renderHome(catalog, canonical, catalogError, googleSiteVerification) {
  const cards = catalog.videos.map(videoCard).join("");
  const categories = categoryGroups(catalog);
  const categoryNav = categories.length
    ? '<nav class="category-nav" aria-label="دسته‌بندی ویدئوها">' + categories.map(group =>
        '<a class="category-pill" href="/category/' + encodeURIComponent(group.slug) + '">' +
        escapeHtml(group.label) + " (" + group.videos.length + ")</a>"
      ).join("") + "</nav>"
    : "";
  const status = catalogError
    ? '<p class="empty">فهرست موقتاً در دسترس نیست؛ کانال اصلی فیلو را باز کنید.</p>'
    : catalog.videos.length
      ? ""
      : '<p class="empty">هنوز ویدئوی عمومیِ تأییدشده‌ای در فهرست قرار نگرفته است.</p>';

  const body = '<main><section class="hero"><h2>ویدئوهای تازهٔ گوشی‌باز</h2>' +
    "<p>ویدئوها از کانال عمومی گوشی‌باز در فیلو انتخاب شده‌اند. یک موضوع را انتخاب کنید یا ویدئوی موردنظرتان را جست‌وجو کنید؛ پخش فقط با انتخاب شما شروع می‌شود.</p>" +
    '<div class="actions"><a class="pill-link pill-primary" href="' + PROFILE_URL + '" target="_blank" rel="noopener">رفتن به کانال فیلو ↗</a>' +
    '<a class="pill-link" href="/sitemap.xml">نقشهٔ صفحه‌ها</a></div></section>' +
    categoryNav +
    '<div class="toolbar"><h2>آخرین ویدئوها <span class="tagline">(' + catalog.videos.length + ")</span></h2>" +
    '<input id="video-search" type="search" placeholder="جست‌وجو در عنوان، توضیح یا موضوع…" aria-label="جست‌وجوی ویدئو"></div>' +
    status + '<section class="grid" aria-label="فهرست ویدئوها">' + cards + "</section></main>";

  return layout({
    title: "ویدئوهای تازهٔ گوشی‌باز | فیلو",
    description: "فهرست موضوعی و پخش انتخابی ویدئوهای عمومی گوشی‌باز؛ با پلیر رسمی فیلو.",
    canonical,
    googleSiteVerification,
    robots: catalog.videos.length >= 2 ? "index,follow" : "noindex,follow",
    body
  });
}

function renderDetail(video, catalog, canonical, googleSiteVerification) {
  const title = escapeHtml(video.title);
  const description = escapeHtml(video.description || video.title);
  const code = escapeHtml(video.videoCode);
  const date = escapeHtml(formatDate(video.submittedAt));
  const categorySlug = /^[a-z0-9-]{2,30}$/.test(String(video.categorySlug || "")) ? video.categorySlug : "other";
  const categoryLabel = String(video.categoryLabel || "ویدئوهای دیگر");
  const related = (Array.isArray(catalog && catalog.videos) ? catalog.videos : [])
    .filter(item => item.videoCode !== video.videoCode && item.categorySlug === categorySlug)
    .slice(0, 4);
  const relatedSection = related.length
    ? '<section class="related-section"><h2>ویدئوهای مرتبط در ' + escapeHtml(categoryLabel) + '</h2>' +
      '<div class="grid">' + related.map(videoCard).join("") + '</div>' +
      '<p><a href="/category/' + encodeURIComponent(categorySlug) + '">دیدن همهٔ ویدئوهای این موضوع ↗</a></p></section>'
    : '<p class="tagline"><a href="/">بازگشت به فهرست ویدئوهای گوشی‌باز</a></p>';
  const poster = video.thumbnailUrl
    ? '<img class="detail-poster" src="' + escapeHtml(video.thumbnailUrl) + '" alt="' + title + '" width="720" height="404" fetchpriority="high">'
    : "";
  const body = '<main class="detail"><p class="tagline"><a href="/">← بازگشت به فهرست ویدئوها</a></p>' +
    '<p class="tagline"><a href="/category/' + encodeURIComponent(categorySlug) + '">' + escapeHtml(categoryLabel) + '</a> · گوشی‌باز · ' + date + "</p><h1>" + title + "</h1>" +
    '<p class="detail-description">' + description + "</p>" + poster +
    '<div class="player-shell"><iframe src="' + EMBED_URL + code + '" title="پخش ' + title + '" loading="eager" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen; picture-in-picture" allowfullscreen></iframe>' +
    "<p>پخش خودکار غیرفعال است؛ برای تماشا از کنترل‌های پلیر رسمی فیلو استفاده کنید.</p></div>" +
    '<p><a href="' + VIDEO_URL + code + '" target="_blank" rel="noopener">مشاهدهٔ مستقیم این ویدئو در فیلو ↗</a></p>' +
    '<p>برای دیدن ویدئوهای جدیدتر، <a href="' + PROFILE_URL + '" target="_blank" rel="noopener">گوشی‌باز را در فیلو دنبال کنید</a>.</p>' +
    relatedSection + '</main>';

  const structuredData = [{
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "گوشی‌باز", "item": canonical.replace(/\/video\/[^/]+$/, "/") },
      { "@type": "ListItem", "position": 2, "name": video.title, "item": canonical }
    ]
  }];
  if (video.thumbnailUrl) {
    structuredData.unshift({
      "@context": "https://schema.org",
      "@type": "VideoObject",
      "@id": canonical + "#video",
      "name": video.title,
      "description": video.description || video.title,
      "thumbnailUrl": video.thumbnailUrl,
      "uploadDate": video.submittedAt,
      "embedUrl": video.embedUrl,
      "url": canonical,
      "mainEntityOfPage": canonical,
      "inLanguage": "fa-IR",
      "publisher": { "@type": "Organization", "name": "گوشی‌باز", "url": PROFILE_URL }
    });
  }

  return layout({
    title: video.title + " | گوشی‌باز",
    description: video.description || video.title,
    canonical,
    image: video.thumbnailUrl,
    type: "video.other",
    googleSiteVerification,
    head: '<script type="application/ld+json">' + safeJsonLd(structuredData) + "</script>",
    body
  });
}
function xmlEscape(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function response(body, status, contentType, headOnly) {
  return new Response(headOnly ? null : body, {
    status: status || 200,
    headers: {
      "content-type": contentType || "text/html; charset=utf-8",
      "cache-control": "public, max-age=30, s-maxage=60",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "autoplay=(), camera=(), microphone=()",
      "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src https://ifilo.net; img-src 'self' data: https://star.ifilo.net https://soil.ifilo.net; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'"
    }
  });
}

export { safeThumbnailUrl, normalizeGoogleSiteVerification };

export default {
  async fetch(request, env = {}) {
    const googleSiteVerification = normalizeGoogleSiteVerification(env && env.GOOGLE_SITE_VERIFICATION);
    const url = new URL(request.url);
    const origin = url.origin;

    if (request.method !== "GET" && request.method !== "HEAD") {
      return response("Method Not Allowed", 405, "text/plain; charset=utf-8", request.method === "HEAD");
    }

    if (url.pathname === "/robots.txt") {
      return response("User-agent: *\nAllow: /\nSitemap: " + origin + "/sitemap.xml\n", 200, "text/plain; charset=utf-8", request.method === "HEAD");
    }

    const loaded = await loadCatalog();
    const catalog = loaded.catalog;

    if (url.pathname === "/api/catalog") {
      return response(JSON.stringify(catalog), 200, "application/json; charset=utf-8", request.method === "HEAD");
    }

    if (url.pathname === "/sitemap.xml") {
      const urls = [
        "<url><loc>" + xmlEscape(origin + "/") + "</loc></url>",
        ...categoryGroups(catalog).map(group =>
          "<url><loc>" + xmlEscape(origin + "/category/" + group.slug) + "</loc></url>"
        ),
        ...catalog.videos.map(video => {
          const loc = xmlEscape(origin + "/video/" + video.videoCode);
          const lastmod = "<lastmod>" + video.submittedAt.slice(0, 10) + "</lastmod>";
          const image = video.thumbnailUrl
            ? "<image:image><image:loc>" + xmlEscape(video.thumbnailUrl) + "</image:loc></image:image>"
            : "";
          const videoEntry = video.thumbnailUrl
            ? "<video:video>" +
              "<video:thumbnail_loc>" + xmlEscape(video.thumbnailUrl) + "</video:thumbnail_loc>" +
              "<video:title>" + xmlEscape(video.title) + "</video:title>" +
              "<video:description>" + xmlEscape(video.description || video.title) + "</video:description>" +
              "<video:player_loc>" + xmlEscape(video.embedUrl) + "</video:player_loc>" +
              "<video:publication_date>" + xmlEscape(video.submittedAt) + "</video:publication_date>" +
              "</video:video>"
            : "";
          return "<url><loc>" + loc + "</loc>" + lastmod + image + videoEntry + "</url>";
        })
      ];
      return response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">' +
        urls.join("") + "</urlset>", 200, "application/xml; charset=utf-8", request.method === "HEAD");
    }
    const categoryMatch = url.pathname.match(/^\/category\/([a-z0-9-]{2,30})\/?$/);
    if (categoryMatch) {
      const group = categoryGroups(catalog, 1).find(item => item.slug === categoryMatch[1]);
      if (!group) {
        return response("Not Found", 404, "text/plain; charset=utf-8", request.method === "HEAD");
      }
      return response(
        renderCategory(catalog, group, origin + "/category/" + group.slug, googleSiteVerification),
        200, "text/html; charset=utf-8", request.method === "HEAD"
      );
    }

    const match = url.pathname.match(/^\/video\/([A-Za-z0-9_-]{4,20})\/?$/);
    if (match) {
      const video = catalog.videos.find(item => item.videoCode === match[1]);
      if (!video) {
        return response("Not Found", 404, "text/plain; charset=utf-8", request.method === "HEAD");
      }
      return response(renderDetail(video, catalog, origin + "/video/" + video.videoCode, googleSiteVerification), 200, "text/html; charset=utf-8", request.method === "HEAD");
    }

    if (url.pathname !== "/" && url.pathname !== "") {
      return response("Not Found", 404, "text/plain; charset=utf-8", request.method === "HEAD");
    }

    return response(renderHome(catalog, origin + "/", loaded.error, googleSiteVerification), 200, "text/html; charset=utf-8", request.method === "HEAD");
  }
};