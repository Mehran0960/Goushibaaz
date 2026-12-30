'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { login, candidateExternalTopicKey } = require('./filo_native_republish.cjs');

const BASE = 'https://ifilo.net';
const VAULT_BASE = 'https://filo-card-rollback-vault.m-hoseyni-6966.workers.dev';
const REPOSITORY = 'Mehran0960/Goushibaaz';
const METRICS_VIDEO_CODE = 'metrics';
const INDEX_PATH = path.join(__dirname, '..', 'state', 'filo-account-metrics-index.json');
const PROFILE_PATH = path.join(__dirname, '..', 'state', 'filo-account-performance-profile.json');
const VIDEO_PAGE_SIZE = 24;
const MAX_VIDEO_PAGES = 100;
const MAX_HISTORY_SNAPSHOTS = 12;
const MIN_SAMPLE_HOURS = 6;
const MAX_SAMPLE_HOURS = 72;

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function extractVideoItems(payload) {
  if (payload && Array.isArray(payload.items)) return payload.items;
  if (payload && payload.data && Array.isArray(payload.data.items)) return payload.data.items;
  return [];
}

function normalizeVideo(video) {
  if (!video || typeof video !== 'object') return null;
  const code = String(video.video_code || video.videoCode || '').trim();
  if (!code) return null;
  return {
    videoCode: code,
    title: String(video.title || '').slice(0, 180),
    statusId: Number(video.status_id ?? video.statusId ?? 0),
    statusTitle: String(video.status_title || video.statusTitle || ''),
    visitCount: safeNumber(video.visit_count ?? video.visitCount ?? video.view_count ?? video.viewCount),
    playCount: safeNumber(video.play_count ?? video.playCount ?? video.plays),
    favoriteCount: safeNumber(
      video.favorite_count ?? video.favoriteCount ?? video.favorites_count ??
      video.favoritesCount ?? video.like_count ?? video.likeCount ??
      video.likes_count ?? video.likesCount
    ),
    shareCount: safeNumber(
      video.share_count ?? video.shareCount ?? video.shares_count ??
      video.sharesCount ?? video.forward_count ?? video.forwardCount ??
      video.forwards
    ),
    commentCount: safeNumber(
      video.comment_count ?? video.commentCount ?? video.comments_count ??
      video.commentsCount
    ),
    createdAt: String(video.create_date || video.create_time || ''),
    durationSeconds: safeNumber(video.duration),
    republishCount: safeNumber(video.republish_count),
  };
}

function isPublishedStatus(video, statusMap = {}) {
  const label = String(video && (video.statusTitle || statusMap[video.statusId]) || '').normalize('NFKC').toLocaleLowerCase('fa-IR');
  if (/(منتشر\s*نشده|تایید\s*نشده|تأیید\s*نشده|در\s*انتظار|در\s*حال\s*بررسی|رد\s*شده|حذف\s*شده|مسدود|pending|review|rejected|deleted|blocked)/i.test(label)) return false;
  if (/(منتشر|تایید|تأیید|approved|published|public)/i.test(label)) return true;
  return Number(video && video.statusId) === 1;
}

function selectComparableSnapshot(video, snapshots, capturedAt) {
  const currentAt = Date.parse(capturedAt || '');
  if (!Number.isFinite(currentAt)) return null;
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const snapshot of snapshots) {
    const previousAt = Date.parse(snapshot && snapshot.capturedAt || '');
    const elapsedHours = (currentAt - previousAt) / 3600000;
    if (!(elapsedHours >= MIN_SAMPLE_HOURS && elapsedHours <= MAX_SAMPLE_HOURS)) continue;
    const previous = Array.isArray(snapshot.videos)
      ? snapshot.videos.find(item => item && item.videoCode === video.videoCode)
      : null;
    if (!previous) continue;
    const distance = Math.abs(elapsedHours - 24);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { snapshot, previous, elapsedHours };
    }
  }
  return best;
}

function buildAccountPerformanceProfile(snapshots, now = new Date()) {
  const ordered = (Array.isArray(snapshots) ? snapshots : [])
    .filter(snapshot => snapshot && Array.isArray(snapshot.videos) && Number.isFinite(Date.parse(snapshot.capturedAt || '')))
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
  const latest = ordered[0];
  const groups = new Map();
  let measuredVideos = 0;
  let measuredShareVideos = 0;
  let measuredCommentVideos = 0;

  const counterDelta = (currentValue, previousValue) =>
    typeof currentValue === 'number' && Number.isFinite(currentValue) &&
    typeof previousValue === 'number' && Number.isFinite(previousValue)
      ? currentValue - previousValue : null;
  const perThousand = (delta, denominator) =>
    delta !== null && delta >= 0 && denominator !== null && denominator > 0
      ? delta / denominator * 1000 : null;

  if (latest) {
    for (const video of latest.videos) {
      if (!video || !isPublishedStatus(video)) continue;
      const match = selectComparableSnapshot(video, ordered.slice(1), latest.capturedAt);
      if (!match) continue;

      const deltaVisits = counterDelta(video.visitCount, match.previous.visitCount);
      const deltaPlays = counterDelta(video.playCount, match.previous.playCount);
      const deltaFavorites = counterDelta(video.favoriteCount, match.previous.favoriteCount);
      const deltaShares = counterDelta(video.shareCount, match.previous.shareCount);
      const deltaComments = counterDelta(video.commentCount, match.previous.commentCount);

      // Preserve the established reach/play/favorite safeguards. Optional share
      // and comment counters may decrease after moderation; ignore only that
      // optional signal instead of discarding otherwise valid reach evidence.
      if ([deltaVisits, deltaPlays, deltaFavorites].some(value => value !== null && value < 0)) continue;
      if (deltaVisits === null && deltaPlays === null) continue;

      const topic = candidateExternalTopicKey({ title: video.title });
      const sharesPerThousandViews = perThousand(deltaShares, deltaVisits);
      const commentsPerThousandViews = perThousand(deltaComments, deltaVisits);
      const sample = {
        viewsPerHour: deltaVisits === null ? null : deltaVisits / match.elapsedHours,
        playsPerHour: deltaPlays === null ? null : deltaPlays / match.elapsedHours,
        favoritesPerThousandViews: perThousand(deltaFavorites, deltaVisits),
        sharesPerThousandViews,
        commentsPerThousandViews,
      };
      (groups.get(topic) || groups.set(topic, []).get(topic)).push(sample);
      measuredVideos += 1;
      if (sharesPerThousandViews !== null) measuredShareVideos += 1;
      if (commentsPerThousandViews !== null) measuredCommentVideos += 1;
    }
  }

  const topicMetrics = {};
  const raw = {};
  for (const [topic, samples] of groups.entries()) {
    const values = key => samples.map(item => item[key]).filter(Number.isFinite);
    const views = values('viewsPerHour');
    const plays = values('playsPerHour');
    const favorites = values('favoritesPerThousandViews');
    const shares = values('sharesPerThousandViews');
    const comments = values('commentsPerThousandViews');
    raw[topic] = {
      sampleCount: samples.length,
      viewSampleCount: views.length,
      playSampleCount: plays.length,
      medianViewsPerHour: median(views),
      medianPlaysPerHour: median(plays),
      medianFavoritesPerThousandViews: median(favorites),
      medianSharesPerThousandViews: median(shares),
      medianCommentsPerThousandViews: median(comments),
      favoriteSampleCount: favorites.length,
      shareSampleCount: shares.length,
      commentSampleCount: comments.length,
    };
  }

  const maxFor = key => Math.max(0, ...Object.values(raw).map(item => item[key] || 0));
  const maxima = {
    views: maxFor('medianViewsPerHour'),
    plays: maxFor('medianPlaysPerHour'),
    shares: maxFor('medianSharesPerThousandViews'),
    favorites: maxFor('medianFavoritesPerThousandViews'),
    comments: maxFor('medianCommentsPerThousandViews'),
  };
  // Play count is the primary success signal for this channel. Keep its
  // weight strictly above views; engagement counters remain supporting signals.
  const dimensions = [
    ['medianPlaysPerHour', maxima.plays, 0.70],
    ['medianViewsPerHour', maxima.views, 0.15],
    ['medianSharesPerThousandViews', maxima.shares, 0.08],
    ['medianFavoritesPerThousandViews', maxima.favorites, 0.05],
    ['medianCommentsPerThousandViews', maxima.comments, 0.02],
  ];

  for (const [topic, metrics] of Object.entries(raw)) {
    // Normalize only signals actually available for this topic. If Filo does
    // not expose a counter, that dimension is omitted rather than treated as 0.
    const available = dimensions.filter(([key, maximum]) =>
      maximum > 0 && Number.isFinite(metrics[key])
    );
    const availableWeight = available.reduce((sum, [, , weight]) => sum + weight, 0);
    const weighted = available.reduce((sum, [key, maximum, weight]) =>
      sum + (metrics[key] / maximum) * weight, 0);
    const score = availableWeight > 0 ? Math.round((weighted / availableWeight) * 1000) / 100 : 0;
    topicMetrics[topic] = {
      sampleCount: metrics.sampleCount,
      viewSampleCount: metrics.viewSampleCount,
      playSampleCount: metrics.playSampleCount,
      medianViewsPerHour: metrics.medianViewsPerHour,
      medianPlaysPerHour: metrics.medianPlaysPerHour,
      medianFavoritesPerThousandViews: metrics.medianFavoritesPerThousandViews,
      medianSharesPerThousandViews: metrics.medianSharesPerThousandViews,
      medianCommentsPerThousandViews: metrics.medianCommentsPerThousandViews,
      score,
      confidence: metrics.sampleCount >= 8 ? 'high' : metrics.sampleCount >= 3 ? 'medium' : 'low',
      eligibleForRanking: metrics.sampleCount >= 3,
      favoriteSampleCount: metrics.favoriteSampleCount,
      shareSampleCount: metrics.shareSampleCount,
      commentSampleCount: metrics.commentSampleCount,
    };
  }

  const commentReportAvailable = ordered.some(snapshot =>
    snapshot.reports && snapshot.reports.commentReport &&
    Array.isArray(snapshot.reports.commentReport.l)
  );

  return {
    schemaVersion: 3,
    generatedAt: now.toISOString(),
    source: 'authenticated Filo creator analytics; encrypted raw snapshots; aggregate topic reach and engagement scores only',
    summary: {
      snapshotsUsed: ordered.length,
      measuredVideos,
      measuredShareVideos,
      measuredCommentVideos,
      topicCount: Object.keys(topicMetrics).length,
      rankingEligibleTopics: Object.values(topicMetrics).filter(item => item.eligibleForRanking).length,
      commentReportAvailable,
    },
    topics: topicMetrics,
    uploaderPage: summarizeFiloUploaderProbe(latest && latest.uploaderPageProbe),
    safeguards: {
      minimumVideosPerTopicForRanking: 3,
      onlyPublishedVideos: true,
      sameVideoCodeComparisonsOnly: true,
      comparisonWindowHours: [MIN_SAMPLE_HOURS, MAX_SAMPLE_HOURS],
      negativePrimaryCounterDeltasExcluded: true,
      negativeOptionalEngagementDeltasIgnoredIndividually: true,
      unavailableOptionalCountersDoNotBlockProfile: true,
      perVideoCommentCountsOnlyWhenReturnedByFilo: true,
      performanceWeights: {
        plays: 0.70,
        views: 0.15,
        shares: 0.08,
        favorites: 0.05,
        comments: 0.02,
      },
      primaryPerformanceMetric: 'plays_per_hour',
      noVideoTitlesOrIdsInProfile: true,
      rawAccountMetricsEncryptedInCloudflareD1: true,
    },
  };
}
async function getOidcToken() {
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) throw new Error('github_oidc_environment_missing');
  const url = new URL(requestUrl);
  url.searchParams.set('audience', 'filo-card-rollback-vault');
  const response = await fetch(url, {
    headers: { Authorization: 'bearer ' + requestToken },
  });
  if (!response.ok) throw new Error('github_oidc_token_request_' + response.status);
  const data = await response.json();
  if (!data.value) throw new Error('github_oidc_token_missing');
  return data.value;
}

async function vaultRequest(method, url, token, body) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('metrics_vault_' + method.toLowerCase() + '_' + response.status + '_' + String(payload.error || 'failed'));
  return payload;
}

async function fetchCreatorAnalytics(page) {
  const endpoints = {
    account: '/api/v1/user/analytics',
    playReport: '/api/v1/user/analytics/play-report?d=7',
    commentReport: '/api/v1/user/analytics/comment-report?d=7',
    favoriteReport: '/api/v1/user/analytics/favorite-report?d=7',
    uploadReport: '/api/v1/user/analytics/upload-report?d=7',
  };
  const reports = {};
  for (const [key, endpoint] of Object.entries(endpoints)) {
    const response = await page.request.post(BASE + endpoint, {
      data: {},
      headers: { Accept: 'application/json', Origin: BASE, Referer: BASE + '/user/analytics' },
      timeout: 20000,
    });
    if (!response.ok()) throw new Error('filo_analytics_' + key + '_http_' + response.status());
    reports[key] = await response.json();
  }
  return reports;
}

async function fetchStatusMap(page) {
  const response = await page.request.post(BASE + '/api/v1/videos/video-status-list', {
    data: {},
    headers: { Accept: 'application/json', Origin: BASE, Referer: BASE + '/my/videos' },
    timeout: 20000,
  });
  if (!response.ok()) throw new Error('filo_video_status_list_http_' + response.status());
  const payload = await response.json();
  const rows = payload && Array.isArray(payload.data) ? payload.data : [];
  return Object.fromEntries(rows.map(row => [Number(row.i), String(row.t || '')]));
}

async function fetchAllPublishedVideos(page, statusMap = {}) {
  const videos = [];
  let pageNumber = 1;
  let hasMore = true;
  while (hasMore && pageNumber <= MAX_VIDEO_PAGES) {
    const response = await page.request.post(BASE + '/api/v1/my/videos', {
      data: {
        page: pageNumber,
        rowCount: VIDEO_PAGE_SIZE,
        filter: '',
        videoType: 'all',
      },
      headers: { Accept: 'application/json', Origin: BASE, Referer: BASE + '/my/videos' },
      timeout: 20000,
    });
    if (!response.ok()) throw new Error('filo_my_videos_http_' + response.status());
    const payload = await response.json();
    const rows = extractVideoItems(payload);
    const normalizedRows = rows.map(normalizeVideo).filter(Boolean).map(item => ({
      ...item,
      statusTitle: item.statusTitle || String(statusMap[item.statusId] || ''),
    }));
    videos.push(...normalizedRows.filter(item => isPublishedStatus(item, statusMap)));
    hasMore = Number(payload && payload.has_more_load || 0) === 1 && rows.length > 0;
    pageNumber += 1;
  }
  if (pageNumber > MAX_VIDEO_PAGES && hasMore) throw new Error('filo_video_pagination_safety_limit');
  return videos;
}

async function inspectFiloUploaderPage(context, now = new Date()) {
  const page = await context.newPage();
  const apiObservations = new Map();
  page.setDefaultTimeout(10000);

  page.on('response', response => {
    let url;
    try { url = new URL(response.url()); } catch { return; }
    if (url.origin !== BASE || !url.pathname.startsWith('/api/v1/')) return;
    const method = response.request().method();
    const key = method + ' ' + url.pathname;
    if (apiObservations.has(key) || apiObservations.size >= 30) return;

    const observation = (async () => {
      const headers = response.headers();
      const contentType = String(headers['content-type'] || '').split(';')[0].trim();
      let topLevelKeys = [];
      let itemKeys = [];
      let collectionCount = null;

      if (/json/i.test(contentType)) {
        const payload = await response.json().catch(() => null);
        if (payload && typeof payload === 'object') {
          topLevelKeys = Object.keys(payload).slice(0, 40);
          const containers = [payload, payload.data, payload.result]
            .filter(value => value && typeof value === 'object');
          for (const container of containers) {
            if (Array.isArray(container)) {
              collectionCount = container.length;
              if (container[0] && typeof container[0] === 'object') {
                itemKeys = Object.keys(container[0]).slice(0, 40);
              }
              break;
            }
            for (const keyName of ['items', 'list', 'rows', 'videos', 'channels']) {
              if (Array.isArray(container[keyName])) {
                collectionCount = container[keyName].length;
                if (container[keyName][0] && typeof container[keyName][0] === 'object') {
                  itemKeys = Object.keys(container[keyName][0]).slice(0, 40);
                }
                break;
              }
            }
            if (collectionCount !== null) break;
          }
        }
      }

      return {
        method,
        path: url.pathname,
        status: response.status(),
        contentType,
        topLevelKeys,
        collectionCount,
        itemKeys,
      };
    })().catch(() => ({
      method,
      path: url.pathname,
      status: response.status(),
      contentType,
      topLevelKeys: [],
      collectionCount: null,
      itemKeys: [],
    }));
    apiObservations.set(key, observation);
  });

  try {
    let pageResponse = null;
    let navigationError = null;
    try {
      pageResponse = await page.goto(BASE + '/channel/uploader', {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      });
      await page.waitForTimeout(1200);
    } catch (error) {
      navigationError = String(error && error.message || error).slice(0, 180);
    }

    const dom = await page.evaluate(() => {
      const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
      const links = Array.from(document.querySelectorAll('a[href]')).map(anchor => {
        try {
          const url = new URL(anchor.href, location.href);
          if (url.origin !== location.origin) return null;
          const path = url.pathname;
          let type = null;
          if (/^\/v\//i.test(path)) type = 'video';
          else if (/^\/channel\//i.test(path) && path !== '/channel/uploader') type = 'channel';
          else if (/^\/(?:user|u|profile)\//i.test(path)) type = 'profile';
          if (!type) return null;
          return {
            type,
            path,
            label: clean(anchor.innerText || anchor.getAttribute('aria-label') || anchor.getAttribute('title')).slice(0, 140)
          };
        } catch {
          return null;
        }
      }).filter(Boolean).slice(0, 100);

      return {
        headingCount: document.querySelectorAll('h1,h2,h3').length,
        visibleTextSample: clean(document.body && document.body.innerText).slice(0, 1600),
        links,
      };
    });

    const apiObservationsSettled = await Promise.allSettled(Array.from(apiObservations.values()));
    const observedEndpoints = apiObservationsSettled
      .filter(item => item.status === 'fulfilled')
      .map(item => item.value)
      .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

    let finalPath = null;
    try { finalPath = new URL(page.url()).pathname; } catch {}
    const httpStatus = pageResponse && typeof pageResponse.status === 'function'
      ? pageResponse.status() : null;

    return {
      status: navigationError ? 'navigation_error' : (httpStatus === 200 ? 'loaded' : 'http_' + String(httpStatus || 'unknown')),
      capturedAt: now.toISOString(),
      httpStatus,
      finalPath,
      headingCount: Number(dom.headingCount) || 0,
      visibleTextSample: String(dom.visibleTextSample || '').slice(0, 1600),
      links: Array.isArray(dom.links) ? dom.links : [],
      apiEndpoints: observedEndpoints,
      navigationError,
    };
  } catch (error) {
    return {
      status: 'probe_error',
      capturedAt: now.toISOString(),
      httpStatus: null,
      finalPath: null,
      headingCount: 0,
      visibleTextSample: '',
      links: [],
      apiEndpoints: [],
      navigationError: String(error && error.message || error).slice(0, 180),
    };
  } finally {
    await page.close().catch(() => {});
  }
}

function summarizeFiloUploaderProbe(probe) {
  if (!probe || typeof probe !== 'object' || Array.isArray(probe)) {
    return {
      status: 'not_observed',
      capturedAt: null,
      httpStatus: null,
      finalPath: null,
      headingCount: 0,
      linkCounts: { total: 0, channel: 0, video: 0, profile: 0 },
      apiEndpoints: [],
    };
  }
  const links = Array.isArray(probe.links) ? probe.links : [];
  const count = type => links.filter(link => link && link.type === type).length;
  const endpoints = Array.isArray(probe.apiEndpoints) ? probe.apiEndpoints : [];
  return {
    status: String(probe.status || 'unknown').slice(0, 40),
    capturedAt: String(probe.capturedAt || '').slice(0, 40) || null,
    httpStatus: Number.isFinite(Number(probe.httpStatus)) ? Number(probe.httpStatus) : null,
    finalPath: String(probe.finalPath || '').startsWith('/') ? String(probe.finalPath).slice(0, 120) : null,
    headingCount: Number(probe.headingCount) || 0,
    linkCounts: {
      total: links.length,
      channel: count('channel'),
      video: count('video'),
      profile: count('profile'),
    },
    apiEndpoints: endpoints.slice(0, 30).map(endpoint => ({
      method: String(endpoint && endpoint.method || '').slice(0, 8),
      path: String(endpoint && endpoint.path || '').startsWith('/api/v1/')
        ? String(endpoint.path).slice(0, 180) : null,
      status: Number.isFinite(Number(endpoint && endpoint.status)) ? Number(endpoint.status) : null,
      contentType: String(endpoint && endpoint.contentType || '').slice(0, 60),
      topLevelKeys: Array.isArray(endpoint && endpoint.topLevelKeys)
        ? endpoint.topLevelKeys.slice(0, 40).map(value => String(value).slice(0, 60)) : [],
      collectionCount: Number.isFinite(Number(endpoint && endpoint.collectionCount))
        ? Number(endpoint.collectionCount) : null,
      itemKeys: Array.isArray(endpoint && endpoint.itemKeys)
        ? endpoint.itemKeys.slice(0, 40).map(value => String(value).slice(0, 60)) : [],
    })),
  };
}

async function readPreviousSnapshots(index, token) {
  const ids = Array.isArray(index && index.transactionIds) ? index.transactionIds.slice(0, MAX_HISTORY_SNAPSHOTS) : [];
  const snapshots = [];
  for (const transactionId of ids) {
    const query = new URLSearchParams({ repository: REPOSITORY, videoCode: METRICS_VIDEO_CODE });
    try {
      const result = await vaultRequest('GET',
        VAULT_BASE + '/v1/backups/' + encodeURIComponent(transactionId) + '?' + query,
        token);
      if (result.snapshot && result.snapshot.capturedAt) snapshots.push(result.snapshot);
    } catch (error) {
      if (!String(error.message).includes('_404_')) throw error;
    }
  }
  return snapshots;
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== REPOSITORY) throw new Error('repository_not_allowlisted');
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('ref_not_allowlisted');
  const username = String(process.env.FILO_USER || '').trim();
  const password = String(process.env.FILO_PASS || '').trim();
  if (!username || !password) throw new Error('filo_credentials_missing');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);

  try {
    const loginResult = await login(page);
    if (!loginResult || loginResult.authenticated !== true) throw new Error('filo_login_not_verified');

    const statusMap = await fetchStatusMap(page);
    const [reports, videos] = await Promise.all([
      fetchCreatorAnalytics(page),
      fetchAllPublishedVideos(page, statusMap),
    ]);
    if (!videos.length) throw new Error('filo_public_video_metrics_empty');

    // Optional read-only page inspection: failures are reported but never block account
    // metrics collection, the account-performance profile, or the independent publisher.
    const uploaderPageProbe = await inspectFiloUploaderPage(context);

    const token = await getOidcToken();
    const index = fs.existsSync(INDEX_PATH)
      ? JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'))
      : { schemaVersion: 1, transactionIds: [] };
    const previousSnapshots = await readPreviousSnapshots(index, token);
    const capturedAt = new Date().toISOString();
    const transactionId = 'metrics-' + capturedAt.replace(/[^0-9]/g, '').slice(0, 14) + '-' + String(process.env.GITHUB_RUN_ID || 'manual').replace(/[^A-Za-z0-9-]/g, '').slice(0, 24);
    const snapshot = {
      id: transactionId,
      title: 'Encrypted Filo creator analytics snapshot',
      description: 'Read-only account metrics; no video or account settings were changed.',
      status_id: 1,
      duration: 0,
      has_comment: 1,
      allow_download: 0,
      made_by_me: 1,
      made_for_kids: 0,
      over18: 0,
      cards: [],
      jost_save_cards: false,
      subtitle_file_name: '',
      capturedAt,
      videos,
      reports,
      uploaderPageProbe,
    };

    if (JSON.stringify(snapshot).length > 480000) throw new Error('metrics_snapshot_size_safety_limit');

    const created = await vaultRequest('POST', VAULT_BASE + '/v1/backups', token, {
      repository: REPOSITORY,
      videoCode: METRICS_VIDEO_CODE,
      transactionId,
      snapshot,
    });
    const query = new URLSearchParams({ repository: REPOSITORY, videoCode: METRICS_VIDEO_CODE });
    const restored = await vaultRequest('GET',
      VAULT_BASE + '/v1/backups/' + encodeURIComponent(transactionId) + '?' + query,
      token);
    assert.deepStrictEqual(restored.snapshot, snapshot, 'encrypted_metrics_round_trip_mismatch');

    const allSnapshots = [snapshot, ...previousSnapshots];
    const profile = buildAccountPerformanceProfile(allSnapshots);
    const nextIndex = {
      schemaVersion: 1,
      updatedAt: capturedAt,
      transactionIds: [transactionId, ...(Array.isArray(index.transactionIds) ? index.transactionIds : [])]
        .filter((value, position, array) => array.indexOf(value) === position)
        .slice(0, MAX_HISTORY_SNAPSHOTS),
    };

    fs.mkdirSync(path.dirname(INDEX_PATH), { recursive: true });
    fs.writeFileSync(INDEX_PATH, JSON.stringify(nextIndex, null, 2) + '\n', 'utf8');
    fs.writeFileSync(PROFILE_PATH, JSON.stringify(profile, null, 2) + '\n', 'utf8');

    const summary = {
      authenticated: true,
      publishedVideosObserved: videos.length,
      encryptedSnapshotStored: created.encrypted === true,
      encryptedRoundTripVerified: true,
      snapshotsUsed: profile.summary.snapshotsUsed,
      measuredVideos: profile.summary.measuredVideos,
      measuredShareVideos: profile.summary.measuredShareVideos,
      measuredCommentVideos: profile.summary.measuredCommentVideos,
      uploaderPageStatus: profile.uploaderPage.status,
      uploaderPageChannelLinks: profile.uploaderPage.linkCounts.channel,
      uploaderPageVideoLinks: profile.uploaderPage.linkCounts.video,
      uploaderPageApiEndpointCount: profile.uploaderPage.apiEndpoints.length,
      topicCount: profile.summary.topicCount,
      rankingEligibleTopics: profile.summary.rankingEligibleTopics,
      commentReportAvailable: profile.summary.commentReportAvailable,
      rawStatsPrinted: false,
      videoMetadataChanged: false,
      published: false,
    };
    console.log('FILO_ACCOUNT_METRICS_SYNC ' + JSON.stringify(summary));
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        '\n## Filo account analytics sync\n\n' +
        '- Authenticated read-only extraction: **passed**\n' +
        '- Published videos sampled: **' + videos.length + '**\n' +
        '- Videos with comparable historical metrics: **' + profile.summary.measuredVideos + '**\n' +
        '- Videos with usable per-video share-rate samples: **' + profile.summary.measuredShareVideos + '**\n' +
        '- Videos with usable per-video comment-rate samples: **' + profile.summary.measuredCommentVideos + '**\n' +
        '- Uploader page probe: **' + profile.uploaderPage.status + '**; channel links: **' + profile.uploaderPage.linkCounts.channel + '**; video links: **' + profile.uploaderPage.linkCounts.video + '**; observed API routes: **' + profile.uploaderPage.apiEndpoints.length + '**\n' +
        '- Topics eligible for ranking (minimum three measured videos): **' + profile.summary.rankingEligibleTopics + '**\n' +
        '- Account-level comment report: **' + (profile.summary.commentReportAvailable ? 'available' : 'unavailable') + '**\n' +
        '- Raw account metrics stored encrypted in Cloudflare D1; only aggregate topic scores are written to the repository.\n' +
        '- No videos, settings, cards, comments, likes or publication queues were modified.\n');
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_ACCOUNT_METRICS_SYNC_FAILED ' + String(error && error.message || error).slice(0, 300));
    process.exitCode = 1;
  });
}

module.exports = {
  normalizeVideo,
  selectComparableSnapshot,
  buildAccountPerformanceProfile,
  extractVideoItems,
  isPublishedStatus,
  summarizeFiloUploaderProbe,
};
