'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const BASE = 'https://ifilo.net';
const STATE_PATH = path.join(__dirname, '..', 'state', 'filo-native-republished.json');
const CODE_PATTERN = /^[A-Za-z0-9_-]{5,40}$/;

function selectLatestPublishedVideoCode(state) {
  const posts = Array.isArray(state && state.posts) ? state.posts : [];
  const eligible = posts
    .filter(post => post && post.status === 'public_verified' && CODE_PATTERN.test(String(post.newVideoCode || '')))
    .sort((a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || ''));
  if (!eligible.length) throw new Error('filo_card_probe_no_public_verified_video');
  return {
    code: String(eligible[0].newVideoCode),
    submittedAt: String(eligible[0].submittedAt || ''),
  };
}

function compactText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 900);
}


function extractSchemaSnippets(source, tokens, maxHits = 18) {
  const snippets = [];
  for (const token of tokens) {
    let offset = 0;
    while ((offset = source.indexOf(token, offset)) >= 0 && snippets.length < maxHits) {
      const left = Math.max(0, offset - 1100);
      const right = Math.min(source.length, offset + token.length + 2400);
      snippets.push({
        token,
        snippet: source.slice(left, right).replace(/\\s+/g, ' ').slice(0, 3600),
      });
      offset += token.length;
    }
    if (snippets.length >= maxHits) break;
  }
  return snippets;
}

function extractPlaylistApiRoutes(source, maxHits = 30) {
  const text = String(source || '');
  const routes = [];
  const seen = new Set();
  const pattern = /\/api\/v\d+\/playlist(?:\/[A-Za-z0-9_-]+)*/g;
  for (const match of text.matchAll(pattern)) {
    const route = match[0];
    if (seen.has(route)) continue;
    seen.add(route);
    const left = Math.max(0, match.index - 420);
    const right = Math.min(text.length, match.index + route.length + 760);
    routes.push({
      path: route,
      snippet: text.slice(left, right).replace(/\\s+/g, ' ').slice(0, 1300),
    });
    if (routes.length >= Math.max(1, Number(maxHits) || 30)) break;
  }
  return routes;
}

function summarizePlaylistListResponse(payload, httpStatus = null) {
  const collectionKeys = [
    'items', 'list', 'rows', 'playlists', 'playlist_list',
    'playlistList', 'my_list', 'myList',
  ];
  const containers = [payload, payload && payload.data, payload && payload.result]
    .filter(value => value && typeof value === 'object');
  let items = [];
  for (const container of containers) {
    if (Array.isArray(container)) {
      items = container;
      break;
    }
    for (const key of collectionKeys) {
      if (Array.isArray(container[key])) {
        items = container[key];
        break;
      }
    }
    if (items.length) break;
  }

  const pick = (record, aliases) => {
    for (const key of aliases) {
      const value = record && record[key];
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return value;
      }
    }
    return null;
  };
  const playlists = items.slice(0, 60).map(record => ({
    id: pick(record, ['id', 'i', 'playlist_id', 'playlistId', 'list_id', 'listId', 'code']),
    name: pick(record, [
      'name', 'title', 't', 'playlist_name', 'playlistName',
      'list_name', 'listName', 'name_fa', 'title_fa',
    ]),
    videoCount: pick(record, [
      'video_count', 'videoCount', 'count', 'total_count', 'totalCount', 'c',
    ]),
    isPublic: pick(record, ['is_public', 'isPublic', 'public']),
    status: pick(record, ['status', 'status_id', 'statusId']),
    keys: Object.keys(record && typeof record === 'object' ? record : {}).slice(0, 40),
  }));

  return {
    httpStatus: httpStatus === null || httpStatus === undefined || !Number.isFinite(Number(httpStatus)) ? null : Number(httpStatus),
    topLevelType: Array.isArray(payload) ? 'array' : (payload === null ? 'null' : typeof payload),
    topLevelKeys: payload && !Array.isArray(payload) && typeof payload === 'object'
      ? Object.keys(payload).slice(0, 40) : [],
    itemCount: items.length,
    firstItemKeys: items[0] && typeof items[0] === 'object'
      ? Object.keys(items[0]).slice(0, 40) : [],
    playlists,
    readOnly: true,
  };
}

function summarizeEditVideoModel(video) {
  if (!video || typeof video !== 'object' || Array.isArray(video)) return null;
  const cards = Array.isArray(video.cards) ? video.cards.slice(0, 5) : [];
  return {
    videoKeys: ['video_code','videoCode','title','duration','status_id','cards','jost_save_cards'].filter(key => Object.prototype.hasOwnProperty.call(video, key)),
    videoCode: String(video.video_code || video.videoCode || '').slice(0, 60),
    title: String(video.title || '').slice(0, 180),
    duration: video.duration ?? null,
    statusId: video.status_id ?? video.statusId ?? null,
    cardCount: Array.isArray(video.cards) ? video.cards.length : null,
    cards: cards.map(card => {
      const value = card && card.data;
      return {
        keys: card && typeof card === 'object' ? Object.keys(card).slice(0, 20) : [],
        type: String(card && card.type || ''),
        startTime: Array.isArray(card && card.startTime) ? card.startTime.slice(0, 3) : null,
        position: card ? (card.position ?? null) : null,
        dataType: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
        data: value && typeof value === 'object' ? {
          keys: ['video_code','videoCode','title','duration','status_id','image_path'].filter(key => Object.prototype.hasOwnProperty.call(value, key)),
          videoCode: String(value.video_code || value.videoCode || '').slice(0, 60),
          title: String(value.title || '').slice(0, 180),
        } : String(value ?? '').slice(0, 100),
      };
    }),
    jostSaveCards: video.jost_save_cards ?? null,
  };
}

async function visibleExactTab(page, label) {
  const items = await page.locator('.tab-label').evaluateAll(nodes => nodes.map((el, index) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      index,
      text: String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
      visible: Boolean(rect.width && rect.height) && style.visibility !== 'hidden' && style.display !== 'none',
    };
  }).filter(item => item.visible));
  const matches = items.filter(item => item.text === label);
  if (matches.length !== 1) {
    return { opened: false, reason: 'tab_not_unique', count: matches.length, visibleTabs: items.slice(0, 30) };
  }
  await page.locator('.tab-label').nth(matches[0].index).click();
  await page.waitForTimeout(350);
  return { opened: true, tab: matches[0] };
}

async function inspectCardJavascriptBundles(page) {
  const sources = await page.evaluate(() => Array.from(
    new Set(performance.getEntriesByType('resource')
      .map(entry => String(entry.name || ''))
      .filter(url => {
        try {
          const parsed = new URL(url);
          return parsed.hostname === 'ifilo.net' &&
            /\.js(?:$|\?)/i.test(parsed.pathname);
        } catch { return false; }
      })
  )).slice(0, 60));

  const matches = [];
  const playlistApiRoutes = [];
  const patterns = [
    'openAddSuggestVideo', 'addCardFollowBtn', 'add-video-box',
    'chose-video', 'suggest-set-card', 'setTimesuggestVido',
    'VideoSelector', 'get-my-list', 'myVideoCart', '/api/v1/bind/master', 'function Wt', 'function Rt', 'function Lt', 'function It', 'cards.push', 'startTime:['
  ];
  for (const url of sources) {
    try {
      const response = await page.request.get(url, { timeout: 10000 });
      if (!response.ok()) continue;
      const source = await response.text();
      const routeEvidence = extractPlaylistApiRoutes(source, 24);
      if (routeEvidence.length) {
        playlistApiRoutes.push({ asset: new URL(url).pathname, routes: routeEvidence });
      }
      const hits = [];
      for (const token of patterns) {
        let start = 0;
        let found = 0;
        while ((start = source.indexOf(token, start)) >= 0 && found < 4) {
          const left = Math.max(0, start - 260);
          const right = Math.min(source.length, start + token.length + 520);
          hits.push({
            token,
            snippet: source.slice(left, right).replace(/\s+/g, ' ').slice(0, 900),
          });
          start += token.length;
          found += 1;
          if (hits.length >= 24) break;
        }
        if (hits.length >= 24) break;
      }
      const assetPath = new URL(url).pathname;
      if (hits.length) matches.push({ url: assetPath, hits });

      // Collect only narrowly allowlisted snippets from the edit bundle. This is
      // source inspection only: no form submission or write request is performed.
      if ((assetPath.includes('/EditVideo-') || assetPath.includes('/VideoSelector-')) && assetPath.endsWith('.js')) {
        const schemaPatterns = assetPath.includes('/EditVideo-') ? [
          'jost_save_cards', 'function Wt', 'function Rt', 'function Ht',
          'selectedVideo', 'type:`v`', 'type:`f`', 'method:`PUT`',
          '/api/v1/video/edit', 'cards.push', 'startTime:[', 'function Z(',
          'cards:Array.isArray', 'setTimesuggestVido'
        ] : [
          'selectedVideo', 'video_code', 'videoCode', 'function U(', 'emit(',
          'videoCode:', 'video_code:', '/api/v1/my/videos'
        ];
        const schemaHits = extractSchemaSnippets(source, schemaPatterns, 18);
        if (schemaHits.length) matches.push({ url: assetPath, schemaHits });
      }
    } catch (error) {
      // Keep this diagnostic best-effort; an unavailable asset must not block other inspection.
    }
  }

  const vueHandlers = await page.locator('#openAddSuggestVideo, #addCardFollowBtn').evaluateAll(nodes =>
    nodes.map(el => {
      const vnode = el.__vnode || el._vnode || null;
      const parent = el.__vueParentComponent || null;
      const onClick = vnode && vnode.props && (vnode.props.onClick || vnode.props.onclick);
      return {
        id: String(el.id || ''),
        className: String(el.className || '').slice(0, 120),
        vnodePropNames: vnode && vnode.props ? Object.keys(vnode.props).slice(0, 30) : [],
        clickHandler: onClick
          ? String(Array.isArray(onClick) ? onClick[0] : onClick).slice(0, 1800)
          : '',
        parentComponent: parent ? {
          typeName: String(parent.type && (parent.type.name || parent.type.__name) || '').slice(0, 120),
          setupStateKeys: parent.setupState ? Object.keys(parent.setupState).slice(0, 50) : [],
          exposedKeys: parent.exposed ? Object.keys(parent.exposed).slice(0, 30) : [],
        } : null,
      };
    })
  ).catch(() => []);

  return {
    scriptUrlsSeen: sources.length,
    matchedAssets: matches.slice(0, 12),
    playlistApiRoutes: playlistApiRoutes.slice(0, 20),
    vueHandlers,
    readOnly: true,
  };
}

async function readCardModal(page) {
  const modal = page.locator('.add-card-modal');
  return modal.evaluateAll(roots => roots.slice(0, 2).map(root => ({
    text: String(root.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1200),
    fields: Array.from(root.querySelectorAll('input,select,textarea')).map((el, index) => ({
      index,
      tag: el.tagName.toLowerCase(),
      type: String(el.type || ''),
      id: String(el.id || ''),
      name: String(el.name || ''),
      value: String(el.value || ''),
      options: el.tagName.toLowerCase() === 'select'
        ? Array.from(el.options || []).map(option => ({
            value: option.value,
            text: String(option.textContent || '').trim(),
            selected: Boolean(option.selected),
          }))
        : [],
    })),
    buttons: Array.from(root.querySelectorAll('button')).map(button => ({
      text: String(button.innerText || '').replace(/\s+/g, ' ').trim(),
      id: String(button.id || ''),
      className: String(button.className || '').slice(0, 120),
    })),
  })));
}

async function selectAccountPublishedVideo(page) {
  const response = await page.request.post(BASE + '/api/v1/my/videos', {
    data: { status: 1, page: 1, rowCount: 24, title: '' },
    headers: { Accept: 'application/json' },
    timeout: 20000,
  });
  if (!response.ok()) throw new Error('filo_card_probe_account_video_list_http_' + response.status());
  const payload = await response.json();
  const data = payload && (payload.data ?? payload.d ?? payload);
  const rows = Array.isArray(data) ? data
    : data && Array.isArray(data.items) ? data.items
    : Array.isArray(payload.items) ? payload.items
    : [];
  const selected = rows.find(item => item && CODE_PATTERN.test(String(item.video_code || item.videoCode || '')) && String(item.title || '').trim());
  if (!selected) throw new Error('filo_card_probe_no_public_account_video');
  return {
    code: String(selected.video_code || selected.videoCode),
    title: String(selected.title || '').slice(0, 180),
    accountVideoCount: rows.length,
  };
}

async function main() {
  const username = String(process.env.FILO_USER || '').trim();
  const password = String(process.env.FILO_PASS || '').trim();
  if (!username || !password) throw new Error('filo_credentials_missing');

  const { chromium } = require('playwright');
  const { login } = require('./filo_native_republish.cjs');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    locale: 'fa-IR',
    viewport: { width: 1365, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  const report = {
    videoCode: '',
    videoTitle: '',
    accountVideoCount: 0,
    loginVerified: false,
    editFormVerified: false,
    cardTab: null,
    cardButtonClicked: false,
    nestedAddClicked: false,
    modal: [],
    blockedWriteRequests: [],
    allowedReadRequests: [],
    saved: false,
    published: false,
    deleted: false,
  };

  try {
    const loginResult = await login(page);
    report.loginVerified = Boolean(loginResult && loginResult.authenticated);
    const selected = await selectAccountPublishedVideo(page);
    report.videoCode = selected.code;
    report.videoTitle = selected.title;
    report.accountVideoCount = selected.accountVideoCount;

    const blockedWrites = report.blockedWriteRequests;
    const allowedReads = report.allowedReadRequests;
    await page.route('**/*', async route => {
      const request = route.request();
      const method = String(request.method() || 'GET').toUpperCase();
      const parsed = new URL(request.url());
      // Filo uses POST for these read-only form/data fetches. The known save path
      // is PUT /api/v1/video/edit, which remains blocked by this guard.
      const readOnlyPostPaths = new Set([
        '/api/v1/video/edit',
        '/api/v1/playlist/get-my-list',
        '/api/v1/my/videos',
      ]);
      const readOnlyRequest = ['GET', 'HEAD', 'OPTIONS'].includes(method) ||
        (method === 'POST' && readOnlyPostPaths.has(parsed.pathname));
      if (!readOnlyRequest) {
        blockedWrites.push({ method, path: parsed.pathname });
        await route.abort('blockedbyclient').catch(() => {});
      } else {
        if (parsed.hostname === 'ifilo.net' || parsed.hostname.endsWith('.ifilo.net')) {
          allowedReads.push({ method, path: parsed.pathname });
        }
        await route.continue();
      }
    });

    const apiDiagnostics = [];
    const failedRequests = [];
    const consoleErrors = [];
    const pageErrors = [];

    page.on('response', async response => {
      const parsed = new URL(response.url());
      if (parsed.hostname !== 'ifilo.net' || !parsed.pathname.startsWith('/api/')) return;
      const request = response.request();
      const event = {
        method: request.method(),
        path: parsed.pathname,
        status: response.status(),
      };
      try {
        event.contentType = String((await response.allHeaders())['content-type'] || '').slice(0, 100);
        if (request.method() === 'POST' && [
          '/api/v1/video/edit',
          '/api/v1/playlist/get-my-list',
          '/api/v1/bind/master',
        ].includes(parsed.pathname)) {
          const payload = await response.json();
          if (payload && typeof payload === 'object') {
            event.responseKeys = Object.keys(payload).slice(0, 30);
            event.statusFlag = payload.s ?? payload.success ?? payload.status ?? null;
            event.message = String(payload.r ?? payload.message ?? payload.error ?? '').slice(0, 200);
            const data = payload.data ?? payload;
            const items = Array.isArray(payload.items) ? payload.items
              : Array.isArray(data) ? data
              : data && Array.isArray(data.items) ? data.items
              : [];
            event.dataKeys = data && typeof data === 'object' && !Array.isArray(data)
              ? Object.keys(data).slice(0, 30) : [];
            if (parsed.pathname === '/api/v1/video/edit') {
              const video = data && typeof data === 'object' ? (data.video ?? payload.video) : payload.video;
              event.videoModel = summarizeEditVideoModel(video);
            }
            event.itemCount = items.length;
            if (parsed.pathname === '/api/v1/playlist/get-my-list') {
              event.playlistList = summarizePlaylistListResponse(payload, response.status());
            } else {
              event.itemsPreview = items.slice(0, 24).map(item => ({
              videoCode: String(item.video_code || item.videoCode || '').slice(0, 60),
              title: String(item.title || '').slice(0, 180),
              statusId: item.status_id ?? null,
              duration: item.duration ?? null,
              playCount: item.play_count ?? null,
              visitCount: item.visit_count ?? null,
              createDate: String(item.create_date || item.create_time || '').slice(0, 60),
              }));
            }
            event.hasMore = data && typeof data === 'object' && !Array.isArray(data)
              ? data.has_more_load ?? null : null;
          }
        }
      } catch {
        event.responseBodyReadable = false;
      }
      apiDiagnostics.push(event);
    });
    page.on('requestfailed', request => {
      const parsed = new URL(request.url());
      if (parsed.hostname === 'ifilo.net') {
        failedRequests.push({
          method: request.method(),
          path: parsed.pathname,
          error: String(request.failure()?.errorText || '').slice(0, 140),
        });
      }
    });
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(String(message.text() || '').slice(0, 240));
    });
    page.on('pageerror', error => pageErrors.push(String(error && error.message || error).slice(0, 240)));

    const editUrl = BASE + '/video/edit?c=' + encodeURIComponent(selected.code);
    const editResponse = await page.goto(editUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    if (editResponse && editResponse.status() >= 400) {
      throw new Error('filo_card_probe_edit_http_' + editResponse.status());
    }
    await page.waitForTimeout(1200);
    const editPageEvidence = await page.evaluate(() => ({
      url: location.href.split('?')[0],
      path: location.pathname,
      pageTitle: String(document.title || '').slice(0, 140),
      videoCode: new URL(location.href).searchParams.get('c') || '',
      bodyText: String(document.body && document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1200),
      inputs: Array.from(document.querySelectorAll('input,textarea,select')).slice(0, 60).map(el => ({
        tag: el.tagName.toLowerCase(),
        type: String(el.type || ''),
        id: String(el.id || ''),
        name: String(el.name || ''),
        value: String(el.value || '').slice(0, 120),
        placeholder: String(el.placeholder || '').slice(0, 100),
        visible: Boolean(el.offsetParent),
      })),
    }));
    report.editPageEvidence = editPageEvidence;
    report.editApiDiagnostics = apiDiagnostics
      .filter(event => event.path === '/api/v1/video/edit')
      .slice(0, 3)
      .map(event => ({
        method: event.method,
        status: event.status,
        responseKeys: event.responseKeys || [],
        videoModel: event.videoModel || null,
      }));
    report.playlistDiagnostics = apiDiagnostics
      .filter(event => event.path === '/api/v1/playlist/get-my-list')
      .map(event => ({
        status: event.status,
        playlistList: event.playlistList || summarizePlaylistListResponse(null, event.status),
      }));
    report.cardJavascript = await inspectCardJavascriptBundles(page);
    const titleInput = editPageEvidence.inputs.find(input => input.tag === 'input' && input.name === 'title' && input.visible);
    if (!titleInput || !titleInput.value.trim()) {
      console.log('FILO_NATIVE_CARD_UI_EDIT_PAGE_DIAGNOSTIC ' + JSON.stringify({
        videoCode: selected.code,
        loginVerified: report.loginVerified,
        editResponseStatus: editResponse ? editResponse.status() : null,
        editPageEvidence,
        cardJavascript: report.cardJavascript,
        blockedWriteRequests: report.blockedWriteRequests,
        allowedReadRequests: report.allowedReadRequests,
        apiDiagnostics,
        failedRequests: failedRequests.slice(0, 30),
        consoleErrors: consoleErrors.slice(0, 20),
        pageErrors: pageErrors.slice(0, 20),
      }));
      return; // Source inspection remains useful even when Filo does not hydrate this edit form.
    }

    const formIdentity = await page.evaluate(() => ({
      videoCode: new URL(location.href).searchParams.get('c') || '',
      title: String(document.querySelector('input[name="title"]')?.value || '').slice(0, 180),
      editPath: location.pathname,
    }));
    if (formIdentity.videoCode !== selected.code || formIdentity.editPath !== '/video/edit') {
      throw new Error('filo_card_probe_video_identity_mismatch');
    }
    report.editFormVerified = true;

    const details = await visibleExactTab(page, 'اطلاعات تکمیلی');
    if (!details.opened) throw new Error('filo_card_probe_details_tab_not_found');
    const card = await visibleExactTab(page, 'اضافه کردن کارت');
    report.cardTab = card;
    if (!card.opened) throw new Error('filo_card_probe_card_tab_not_found');

    const addCardButton = page.locator('#addCardFollowBtn');
    if (await addCardButton.count() !== 1 || !(await addCardButton.isVisible())) {
      throw new Error('filo_card_probe_add_button_not_unique');
    }
    await addCardButton.click();
    report.cardButtonClicked = true;
    await page.waitForTimeout(300);

    const nestedAdd = page.locator('.add-card-modal button').filter({
      hasText: /^\s*اضافه کردن کارت\s*$/,
    });
    if (await nestedAdd.count() === 1 && await nestedAdd.first().isVisible()) {
      await nestedAdd.first().click();
      report.nestedAddClicked = true;
      await page.waitForTimeout(350);
    }
    report.modal = await readCardModal(page);

    const cardTypeSelects = page.locator('.add-card-modal select');
    let videoTypeSelect = null;
    for (let index = 0; index < await cardTypeSelects.count(); index++) {
      const candidate = cardTypeSelects.nth(index);
      const optionTexts = await candidate.locator('option').allTextContents();
      if (optionTexts.some(text => text.trim() === 'ویدیو') &&
          optionTexts.some(text => text.trim() === 'دنبال کردن')) {
        videoTypeSelect = candidate;
        break;
      }
    }

    report.videoCardPicker = {
      typeChanged: false,
      panelVisibleBeforeToggle: false,
      panelVisibleAfterToggle: false,
      chooserClicked: false,
      selectorOpened: false,
      selectorText: '',
      selectorControls: [],
      listApiResponses: [],
      blockedWritesBeforeList: [],
    };

    const listResponses = report.videoCardPicker.listApiResponses;
    const onMyVideoListResponse = async response => {
      const request = response.request();
      const parsed = new URL(response.url());
      if (parsed.pathname !== '/api/v1/my/videos' || request.method() !== 'POST') return;
      const item = { status: response.status(), path: parsed.pathname };
      try {
        const payload = await response.json();
        if (payload && typeof payload === 'object') {
          item.topLevelKeys = Object.keys(payload).slice(0, 30);
          const data = payload.data ?? payload;
          const items = Array.isArray(data) ? data
            : data && Array.isArray(data.items) ? data.items
            : Array.isArray(payload.items) ? payload.items
            : [];
          item.dataKeys = data && typeof data === 'object' && !Array.isArray(data)
            ? Object.keys(data).slice(0, 30) : [];
          item.itemCount = items.length;
          item.hasMore = data && typeof data === 'object' && !Array.isArray(data)
            ? data.has_more_load ?? null : payload.has_more_load ?? null;
          item.itemsPreview = items.slice(0, 24).map(video => ({
            videoCode: String(video.video_code || video.videoCode || '').slice(0, 60),
            title: String(video.title || '').slice(0, 180),
            statusId: video.status_id ?? null,
            duration: video.duration ?? null,
            playCount: video.play_count ?? null,
            visitCount: video.visit_count ?? null,
            createDate: String(video.create_date || video.create_time || '').slice(0, 60),
          }));
          if (items.length && items[0] && typeof items[0] === 'object') {
            item.firstItemKeys = Object.keys(items[0]).slice(0, 30);
          }
        }
      } catch {
        item.jsonReadable = false;
      }
      listResponses.push(item);
    };
    page.on('response', onMyVideoListResponse);

    if (videoTypeSelect) {
      await videoTypeSelect.selectOption({ label: 'ویدیو' });
      report.videoCardPicker.typeChanged = true;
      await page.waitForTimeout(300);

      const videoPanel = page.locator('.add-video-box').first();
      report.videoCardPicker.panelVisibleBeforeToggle = await videoPanel.isVisible().catch(() => false);

      if (!report.videoCardPicker.panelVisibleBeforeToggle) {
        const toggle = page.locator('#openAddSuggestVideo');
        if (await toggle.count() === 1 && await toggle.isVisible()) {
          await toggle.click();
          await page.waitForTimeout(300);
        }
      }
      report.videoCardPicker.panelVisibleAfterToggle = await videoPanel.isVisible().catch(() => false);

      const chooser = page.locator('.add-video-box:visible .chose-video:visible').first();
      if (await chooser.count() === 1) {
        await chooser.click();
        report.videoCardPicker.chooserClicked = true;
        await page.waitForTimeout(900);
      }

      const selectorBodyText = compactText(await page.locator('body').innerText());
      const selectorPromptVisible = await page.getByText('ویدیوی موردنظرت رو انتخاب کن.', { exact: true }).isVisible().catch(() => false);
      const selectorModalVisible = await page.locator('.video-modal').evaluateAll(nodes => nodes.some(el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return Boolean(rect.width && rect.height) && style.visibility !== 'hidden' && style.display !== 'none';
      }));
      // Filo's chooser can render its fixed-position modal body even when the
      // outer .video-modal wrapper reports zero geometry. Detect the actual
      // visible controls and video rows as independent UI evidence.
      const visibleSearchInputs = await page.locator('.search-active-video-input:visible').count();
      const visibleVideoRows = await page.locator('.modal-body:visible .item:visible').count();
      const successfulVideoList = listResponses.some(item => item.status >= 200 && item.status < 300 && item.itemCount > 0);
      const renderedVideoList = visibleSearchInputs === 1 && visibleVideoRows > 0;
      report.videoCardPicker.selectorOpened = selectorModalVisible ||
        (selectorPromptVisible && (successfulVideoList || renderedVideoList)) || renderedVideoList;
      report.videoCardPicker.selectorDetectionEvidence = {
        selectorModalCount: await page.locator('.video-modal').count(),
        selectorModalVisible,
        selectorPromptVisible,
        visibleSearchInputs,
        visibleVideoRows,
        successfulVideoList,
        renderedVideoList,
      };
      report.videoCardPicker.selectorText = selectorBodyText.slice(-1800);
      report.videoCardPicker.selectorControls = await page.locator(
        '.video-modal button:visible, .video-modal input:visible, .video-modal [role="button"]:visible'
      ).evaluateAll(nodes => nodes.slice(0, 60).map(el => ({
        tag: el.tagName.toLowerCase(),
        type: String(el.type || ''),
        text: String(el.innerText || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        placeholder: String(el.placeholder || '').slice(0, 100),
      }))).catch(() => []);
    }
    page.off('response', onMyVideoListResponse);

    report.bodyText = compactText(await page.locator('body').innerText());
    report.bodyText = report.bodyText.slice(-1200);

    console.log('FILO_NATIVE_CARD_UI_PROBE ' + JSON.stringify(report));
    console.log('FILO_NATIVE_CARD_UI_PROBE_ONLY saved=false published=false deleted=false');
  } finally {
    await context.clearCookies().catch(() => {});
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_NATIVE_CARD_UI_PROBE_FAILED', String(error && error.message || error).slice(0, 300));
    process.exitCode = 1;
  });
}

module.exports = {
  selectLatestPublishedVideoCode,
  extractSchemaSnippets,
  summarizeEditVideoModel,
  extractPlaylistApiRoutes,
  summarizePlaylistListResponse,
};
