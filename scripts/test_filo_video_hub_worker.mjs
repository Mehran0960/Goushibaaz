import assert from "node:assert/strict";
import worker, { sanitizeCatalog } from "../cloudflare/goushibaaz-video-hub/index.mjs";

const sanitized = sanitizeCatalog({
  schemaVersion: 1,
  videos: [
    { videoCode: "Vid_123", title: "عنوان معتبر", submittedAt: "2026-12-05T12:00:00Z", videoUrl: "https://evil.example", embedUrl: "javascript:alert(1)" },
    { videoCode: "bad code", title: "نامعتبر", submittedAt: "2026-12-05T12:00:00Z" },
    { videoCode: "Vid_123", title: "تکراری", submittedAt: "2026-12-05T13:00:00Z" }
  ]
});
assert.equal(sanitized.videos.length, 1);
assert.equal(sanitized.videos[0].videoUrl, "https://ifilo.net/v/Vid_123");
assert.equal(sanitized.videos[0].embedUrl, "https://ifilo.net/embed/Vid_123");

const originalFetch = globalThis.fetch;
const fetchCalls = [];
globalThis.fetch = async (input, init) => {
  fetchCalls.push({ url: String(input), cacheTtl: init?.cf?.cacheTtl });
  if (fetchCalls.length === 1) return new Response("GitHub raw temporarily unavailable", { status: 503 });
  return new Response(JSON.stringify({
    schemaVersion: 1,
    videos: [
      { videoCode: "Abc_123", title: "عنوان تستی", submittedAt: "2026-12-05T12:00:00Z" }
    ]
  }), { status: 200, headers: { "content-type": "application/json" } });
};

try {
  const request = new Request("https://hub.example/");
  const response = await worker.fetch(request, {}, { waitUntil() {} });
  assert.equal(response.status, 200);
  assert.equal(fetchCalls.length, 2);
  assert.ok(fetchCalls[0].url.includes("raw.githubusercontent.com"));
  assert.ok(fetchCalls[1].url.includes("cdn.jsdelivr.net"));
  assert.equal(fetchCalls[0].cacheTtl, 30);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("cache-control"), /max-age=30, s-maxage=60/);
  assert.match(response.headers.get("content-security-policy"), /frame-src https:\/\/ifilo\.net/);
  assert.match(response.headers.get("permissions-policy"), /autoplay=\(\)/);
  const html = await response.text();
  assert.match(html, /عنوان تستی/);
  assert.match(html, /data-play="Abc_123"/);
  assert.match(html, /https:\/\/ifilo\.net\/v\/Abc_123/);
  assert.doesNotMatch(html, /<iframe[^>]+src=/i);
  assert.match(html, /ifilo\.net\/embed\//);
  assert.match(html, /robots" content="index,follow"/);

  const detail = await worker.fetch(new Request("https://hub.example/video/Abc_123"));
  assert.equal(detail.status, 200);
  assert.match(await detail.text(), /عنوان تستی/);

  const notFound = await worker.fetch(new Request("https://hub.example/video/Unknown_1"));
  assert.equal(notFound.status, 404);

  const methodNotAllowed = await worker.fetch(new Request("https://hub.example/", { method: "POST" }));
  assert.equal(methodNotAllowed.status, 405);

  const catalogResponse = await worker.fetch(new Request("https://hub.example/api/catalog"));
  const catalogJson = await catalogResponse.json();
  assert.equal(catalogJson.videos.length, 1);

  const robots = await worker.fetch(new Request("https://hub.example/robots.txt"));
  assert.match(await robots.text(), /Sitemap:/);

  const sitemap = await worker.fetch(new Request("https://hub.example/sitemap.xml"));
  assert.match(await sitemap.text(), /\/video\/Abc_123/);
} finally {
  globalThis.fetch = originalFetch;
}

console.log("FILO_VIDEO_HUB_WORKER_TESTS_OK");
