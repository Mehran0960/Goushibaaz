'use strict';

const { chromium } = require('playwright');
const { login } = require('./filo_native_republish.cjs');
const { resolveTitleCorrection } = require('./filo_title_correction.cjs');

const BASE = 'https://ifilo.net';

async function parseJsonResponse(response, label) {
  const raw = await response.text();
  let body;
  try { body = JSON.parse(raw); } catch { throw new Error(label + '_invalid_json_http_' + response.status()); }
  if (!response.ok) throw new Error(label + '_http_' + response.status());
  return body;
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const videoCode = String(process.env.FILO_TITLE_INSPECT_CODE || '').trim();
  if (repository !== 'Mehran0960/Goushibaaz') throw new Error('filo_title_inspect_repository_not_allowlisted');
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('filo_title_inspect_must_run_on_main');
  const correction = resolveTitleCorrection(videoCode);
  if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_title_inspect_credentials_missing');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  try {
    const loginResult = await login(page);
    if (!loginResult || !loginResult.authenticated) throw new Error('filo_title_inspect_login_not_verified');

    // This diagnostic allows only safe reads. No page-originated API mutation is permitted.
    await page.route('**/api/**', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const endpoint = new URL(request.url()).pathname;
      const readPost = method === 'POST' && endpoint === '/api/v1/video/edit';
      if (['GET', 'HEAD', 'OPTIONS'].includes(method) || readPost) await route.continue();
      else await route.abort('blockedbyclient');
    });

    const pageResponse = await page.goto(BASE + '/video/edit?c=' + encodeURIComponent(videoCode), {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });
    if (!pageResponse || pageResponse.status() >= 400) throw new Error('filo_title_inspect_edit_page_unavailable');
    const titleField = page.locator('input[name="title"]');
    await titleField.waitFor({ state: 'visible', timeout: 20000 });

    // This POST is the platform's read-model endpoint; it does not save or mutate a video.
    const response = await page.request.post(BASE + '/api/v1/video/edit', {
      data: { c: videoCode, id: '' },
      headers: { Accept: 'application/json' },
      timeout: 20000
    });
    const body = await parseJsonResponse(response, 'filo_title_inspect_read');
    if (!body.video || typeof body.video !== 'object') throw new Error('filo_title_inspect_video_missing');
    const actualCode = String(body.video.video_code || body.video.videoCode || '');
    if (actualCode !== correction.videoCode) throw new Error('filo_title_inspect_video_identity_mismatch');
    const visibleTitle = String(await titleField.inputValue()).trim();
    const apiTitle = String(body.video.title || '').trim();
    if (visibleTitle !== apiTitle) throw new Error('filo_title_inspect_visible_api_title_mismatch');

    console.log(JSON.stringify({
      result: 'read_only_inspection_complete',
      videoCode,
      title: apiTitle,
      statusId: body.video.status_id ?? null,
      categoryId: body.video.category_id ?? null,
      playlistId: body.video.playlist_id ?? null,
      isLockEdit: body.isLockEdit === true,
      cardsCount: Array.isArray(body.video.cards) ? body.video.cards.length : 0,
      noWritePerformed: true
    }));
  } finally {
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_TITLE_INSPECT_FATAL', String(error && error.message || error).slice(0, 500));
    process.exitCode = 1;
  });
}
