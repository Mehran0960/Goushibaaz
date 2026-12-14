import assert from "node:assert/strict";
import worker, { sanitizeCatalog, safeThumbnailUrl } from "../cloudflare/goushibaaz-video-hub/index.mjs";

const validThumbnail = "https://star.ifilo.net/filo/video/a/b/thumb.webp";
const verificationToken = "gsc-test-token-1234567890";
const sanitized = sanitizeCatalog({
  schemaVersion: 3,
  videos: [
    {
      videoCode: "Vid_123",
      title: "عنوان معتبر",
      description: "توضیح واقعی ویدئو",
      categorySlug: "music",
      categoryLabel: "موسیقی",
      thumbnailUrl: validThumbnail,
      submittedAt: "2026-12-05T12:00:00Z",
      videoUrl: "https://evil.example",
      embedUrl: "javascript:alert(1)"
    },
    { videoCode: "bad code", title: "نامعتبر", submittedAt: "2026-12-05T12:00:00Z" },
    { videoCode: "Vid_123", title: "تکراری", submittedAt: "2026-12-05T13:00:00Z" }
  ]
});
assert.equal(sanitized.videos.length, 1);
assert.equal(sanitized.schemaVersion, 2);
assert.equal(sanitized.videos[0].videoUrl, "https://ifilo.net/v/Vid_123");
assert.equal(sanitized.videos[0].embedUrl, "https://ifilo.net/embed/Vid_123");
assert.equal(sanitized.videos[0].thumbnailUrl, validThumbnail);
assert.equal(sanitized.videos[0].description, "توضیح واقعی ویدئو");
assert.equal(sanitized.videos[0].categorySlug, "music");
assert.equal(sanitized.videos[0].categoryLabel, "موسیقی");
assert.equal(safeThumbnailUrl("https://evil.example/filo/video/thumb.webp"), null);
assert.equal(safeThumbnailUrl("http://star.ifilo.net/filo/video/thumb.webp"), null);

const originalFetch = globalThis.fetch;
const fetchCalls = [];
globalThis.fetch = async (input, init) => {
  fetchCalls.push({ url: String(input), cacheTtl: init?.cf?.cacheTtl, headers: init?.headers });
  if (fetchCalls.length <= 2) return new Response("GitHub source temporarily unavailable", { status: 503 });
  return new Response(JSON.stringify({
    schemaVersion: 2,
    videos: [
      {
        videoCode: "Abc_123",
        title: "عنوان تستی",
        description: "شرح تستی و اختصاصی",
        categorySlug: "music",
        categoryLabel: "موسیقی",
        thumbnailUrl: validThumbnail,
        submittedAt: "2026-12-05T12:00:00Z"
      },
      {
        videoCode: "Def_456",
        title: "آهنگ دوم",
        description: "توضیح دوم",
        categorySlug: "music",
        categoryLabel: "موسیقی",
        thumbnailUrl: null,
        submittedAt: "2026-12-04T12:00:00Z"
      },
      {
        videoCode: "Ghi_789",
        title: "ویدئوی طنز",
        description: "توضیح طنز",
        categorySlug: "comedy",
        categoryLabel: "طنز و سرگرمی",
        thumbnailUrl: null,
        submittedAt: "2026-12-03T12:00:00Z"
      }
    ]
  }), { status: 200, headers: { "content-type": "application/json" } });
};

try {
  const request = new Request("https://hub.example/");
  const response = await worker.fetch(request, { GOOGLE_SITE_VERIFICATION: verificationToken }, { waitUntil() {} });
  assert.equal(response.status, 200);
  assert.equal(fetchCalls.length, 3);
  assert.ok(fetchCalls[0].url.includes("api.github.com/repos/Mehran0960/Goushibaaz/contents/public/filo-hub-catalog.json"));
  assert.ok(fetchCalls[1].url.includes("raw.githubusercontent.com"));
  assert.ok(fetchCalls[2].url.includes("cdn.jsdelivr.net"));
  assert.equal(fetchCalls[0].cacheTtl, 300);
  assert.equal(fetchCalls[0].headers.accept, "application/vnd.github.raw+json");
  assert.equal(fetchCalls[0].headers["X-GitHub-Api-Version"], "2022-11-28");
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("cache-control"), /max-age=30, s-maxage=60/);
  assert.match(response.headers.get("content-security-policy"), /img-src[^;]*star\.ifilo\.net/);
  assert.match(response.headers.get("content-security-policy"), /frame-src https:\/\/ifilo\.net/);
  assert.match(response.headers.get("permissions-policy"), /autoplay=\(\)/);
  const html = await response.text();
  assert.match(html, /عنوان تستی/);
  assert.match(html, /data-play="Abc_123"/);
  assert.match(html, /https:\/\/ifilo\.net\/v\/Abc_123/);
  assert.match(html, /card-thumb/);
  assert.match(html, /category\/music/);
  assert.match(html, /موسیقی \(2\)/);
  assert.match(html, /شرح تستی و اختصاصی/);
  assert.match(html, /https:\/\/star\.ifilo\.net\/filo\/video\/a\/b\/thumb\.webp/);
  assert.doesNotMatch(html, /<iframe[^>]+src=/i);
  assert.match(html, /robots" content="index,follow"/);
  assert.match(html, new RegExp('<meta name="google-site-verification" content="' + verificationToken + '">'));

  const detail = await worker.fetch(new Request("https://hub.example/video/Abc_123"), { GOOGLE_SITE_VERIFICATION: verificationToken });
  assert.equal(detail.status, 200);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /<h1>عنوان تستی<\/h1>/);
  assert.match(detailHtml, /ویدئوهای مرتبط در موسیقی/);
  assert.match(detailHtml, /آهنگ دوم/);
  assert.match(detailHtml, /category\/music/);
  assert.match(detailHtml, /<iframe src="https:\/\/ifilo\.net\/embed\/Abc_123"/);
  assert.match(detailHtml, /property="og:image"/);
  assert.match(detailHtml, /twitter:card" content="summary_large_image"/);
  assert.match(detailHtml, new RegExp('<meta name="google-site-verification" content="' + verificationToken + '">'));
  const jsonLdMatch = detailHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(jsonLdMatch, "detail page should expose JSON-LD");
  const structuredData = JSON.parse(jsonLdMatch[1]);
  const videoObject = structuredData.find(item => item["@type"] === "VideoObject");
  assert.ok(videoObject);
  assert.equal(videoObject.name, "عنوان تستی");
  assert.equal(videoObject.thumbnailUrl, validThumbnail);
  assert.equal(videoObject.embedUrl, "https://ifilo.net/embed/Abc_123");
  assert.equal(videoObject.uploadDate, "2026-12-05T12:00:00.000Z");
  assert.ok(structuredData.some(item => item["@type"] === "BreadcrumbList"));

  const invalidVerification = await worker.fetch(new Request("https://hub.example/"), { GOOGLE_SITE_VERIFICATION: '" onload="alert(1)' });
  assert.doesNotMatch(await invalidVerification.text(), /google-site-verification/);

  const notFound = await worker.fetch(new Request("https://hub.example/video/Unknown_1"));
  assert.equal(notFound.status, 404);

  const methodNotAllowed = await worker.fetch(new Request("https://hub.example/", { method: "POST" }));
  assert.equal(methodNotAllowed.status, 405);

  const catalogResponse = await worker.fetch(new Request("https://hub.example/api/catalog"));
  const catalogJson = await catalogResponse.json();
  assert.equal(catalogJson.videos.length, 3);
  assert.equal(catalogJson.videos[0].thumbnailUrl, validThumbnail);
  assert.equal(catalogJson.videos[0].categorySlug, "music");

  const categoryPage = await worker.fetch(new Request("https://hub.example/category/music"));
  assert.equal(categoryPage.status, 200);
  const categoryHtml = await categoryPage.text();
  assert.match(categoryHtml, /موسیقی/);
  assert.match(categoryHtml, /عنوان تستی/);
  assert.match(categoryHtml, /آهنگ دوم/);
  assert.match(categoryHtml, /robots" content="index,follow"/);

  const singleItemCategory = await worker.fetch(new Request("https://hub.example/category/comedy"));
  assert.equal(singleItemCategory.status, 200);
  assert.match(await singleItemCategory.text(), /robots" content="noindex,follow"/);

  const missingCategory = await worker.fetch(new Request("https://hub.example/category/not-a-category"));
  assert.equal(missingCategory.status, 404);

  const robots = await worker.fetch(new Request("https://hub.example/robots.txt"));
  assert.match(await robots.text(), /Sitemap:/);

  const sitemap = await worker.fetch(new Request("https://hub.example/sitemap.xml"));
  const sitemapXml = await sitemap.text();
  assert.match(sitemapXml, /xmlns:video="http:\/\/www\.google\.com\/schemas\/sitemap-video\/1\.1"/);
  assert.match(sitemapXml, /\/video\/Abc_123/);
  assert.match(sitemapXml, /\/category\/music/);
  assert.doesNotMatch(sitemapXml, /\/category\/comedy/);
  assert.match(sitemapXml, /<video:thumbnail_loc>https:\/\/star\.ifilo\.net\/filo\/video\/a\/b\/thumb\.webp<\/video:thumbnail_loc>/);
  assert.match(sitemapXml, /<video:player_loc>https:\/\/ifilo\.net\/embed\/Abc_123<\/video:player_loc>/);
  assert.match(sitemapXml, /<video:publication_date>2026-12-05T12:00:00\.000Z<\/video:publication_date>/);
} finally {
  globalThis.fetch = originalFetch;
}

console.log("FILO_VIDEO_HUB_WORKER_TESTS_OK");