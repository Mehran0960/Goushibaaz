'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { fetchIranGoogleTrends } = require('./google_trends_iran.cjs');
const {
  buildFiloTrendQueries,
  searchFiloGlobalTopic,
  mapWithConcurrency,
  normalizePersian
} = require('./filo_global_search.cjs');
const {
  login,
  fetchFiloGlobalSearchPage,
  normalizeVideoFeedItem,
  ageHours: filoAgeHours
} = require('./filo_native_republish.cjs');

const BASE = 'https://ifilo.net';
const STATE_PATH = path.join('state', 'filo-global-search-candidates.json');
const REPORT_PATH = path.join('out', 'filo-global-search-worker.json');
const MAX_TOPICS = 40;
const MAX_QUERIES_PER_TOPIC = 3;
const MAX_QUERIES_PER_RUN = 12;
const PAGES_PER_QUERY_PER_RUN = 12;
const SEARCH_CONCURRENCY = 4;
const MAX_CACHED_CANDIDATES = 5000;
const MAX_CACHED_CANDIDATE_AGE_HOURS = 30 * 24;
const MIN_METRIC_SAMPLE_INTERVAL_MS = 5 * 60 * 1000;
const MAX_METRIC_HISTORY_SAMPLES = 6;
const QUERY_RETRY_COOLDOWN_MS = 4 * 60 * 1000;
const COMPLETED_QUERY_REFRESH_MS = 60 * 60 * 1000;
const REFRESH_TOP_PAGES = 5;
const ACTIVE_QUERY_TTL_MS = 72 * 60 * 60 * 1000;

const isoNow = () => new Date().toISOString();
const safeNumber = value => {
  const n = Number(String(value ?? '').replace(/[۰-۹٠-٩]/g, ch => {
    const fa = '۰۱۲۳۴۵۶۷۸۹';
    const ar = '٠١٢٣٤٥٦٧٨٩';
    const i = fa.indexOf(ch);
    return String(i >= 0 ? i : ar.indexOf(ch));
  }));
  return Number.isFinite(n) ? n : 0;
};

function readJson(filePath, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function loadState() {
  const saved = readJson(STATE_PATH, null);
  if (!saved || saved.schemaVersion !== 1 || !saved.queries || !saved.items) {
    return {
      schemaVersion: 1,
      createdAt: isoNow(),
      updatedAt: null,
      trendsFetchedAt: null,
      trends: [],
      queries: {},
      items: {},
      totalPagesFetched: 0,
      totalVideosSeen: 0
    };
  }
  return saved;
}

function compactVideo(item) {
  const normalized = normalizeVideoFeedItem(item) || {};
  const fields = [
    'video_code', 'title', 'description', 'sender_name',
    'category_id', 'category_name', 'category_title', 'category',
    'duration', 'duration_seconds', 'duration_minutes',
    'visit_count', 'view_count', 'views', 'visits', 'play_count', 'plays', 'playCount',
    'share_count', 'shares', 'comment_count', 'comments', 'commentCount', 'comments_count',
    'reply_count', 'replyCount', 'favorite_count', 'favorites', 'create_date', 'styled_create_date', 'created_at',
    'lastMetricsFetchedAt',
    'active', 'file_deleted', 'only_in_filo', 'has_audio',
    'can_republish', 'can_make_money', 'is_publish_able', 'status_id'
  ];
  const output = {};
  for (const key of fields) {
    const value = normalized[key];
    if (value !== undefined && value !== null && value !== '') output[key] = value;
  }
  output.video_code = String(output.video_code || '').trim();
  output.title = String(output.title || '').replace(/\s+/g, ' ').trim();
  return output;
}

function nullableNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).replace(/[۰-۹٠-٩]/g, ch => {
    const fa = '۰۱۲۳۴۵۶۷۸۹';
    const ar = '٠١٢٣٤٥٦٧٨٩';
    const i = fa.indexOf(ch);
    return String(i >= 0 ? i : ar.indexOf(ch));
  }).replace(/,/g, '').trim();
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function counterValue(item, keys) {
  for (const key of keys) {
    if (!item || item[key] === undefined || item[key] === null || item[key] === '') continue;
    const value = nullableNumber(item[key]);
    if (value !== null && value >= 0) return value;
  }
  return null;
}

function candidateAgeHours(item, now = Date.now()) {
  const age = filoAgeHours(item || {}, now);
  return Number.isFinite(age) && age >= 0 ? age : null;
}

function appendMetricObservation(previous, current, historyKey, keys, observedAt) {
  const history = (Array.isArray(previous && previous[historyKey]) ? previous[historyKey] : [])
    .filter(sample => sample && Number.isFinite(Date.parse(sample.at)) && nullableNumber(sample.value) !== null)
    .map(sample => ({ at: new Date(Date.parse(sample.at)).toISOString(), value: nullableNumber(sample.value) }))
    .slice(-MAX_METRIC_HISTORY_SAMPLES);
  const currentValue = counterValue(current, keys);
  if (currentValue === null || !Number.isFinite(observedAt)) return history;

  if (!history.length) {
    const previousAt = Date.parse(previous && previous.lastMetricsFetchedAt || '');
    const previousValue = counterValue(previous, keys);
    if (previousValue !== null && Number.isFinite(previousAt) && previousAt < observedAt) {
      history.push({ at: new Date(previousAt).toISOString(), value: previousValue });
    }
  }

  const last = history.at(-1);
  if (!last) {
    history.push({ at: new Date(observedAt).toISOString(), value: currentValue });
  } else {
    const lastAt = Date.parse(last.at);
    if (observedAt > lastAt && observedAt - lastAt >= MIN_METRIC_SAMPLE_INTERVAL_MS) {
      history.push({ at: new Date(observedAt).toISOString(), value: currentValue });
    }
  }
  return history.slice(-MAX_METRIC_HISTORY_SAMPLES);
}

function metricHistoryEvidence(history) {
  const samples = (Array.isArray(history) ? history : [])
    .map(sample => ({ at: Date.parse(sample && sample.at || ''), value: nullableNumber(sample && sample.value) }))
    .filter(sample => Number.isFinite(sample.at) && sample.value !== null)
    .sort((a, b) => a.at - b.at)
    .slice(-3);
  if (samples.length < 2) return null;

  const previous = samples.at(-2);
  const latest = samples.at(-1);
  const elapsedHours = (latest.at - previous.at) / 3600000;
  if (!(elapsedHours > 0)) return null;
  const velocityPerHour = (latest.value - previous.value) / elapsedHours;
  let accelerationPerHour2 = null;
  if (samples.length >= 3) {
    const first = samples[0];
    const previousElapsedHours = (previous.at - first.at) / 3600000;
    if (previousElapsedHours > 0) {
      const previousVelocity = (previous.value - first.value) / previousElapsedHours;
      const averageIntervalHours = (elapsedHours + previousElapsedHours) / 2;
      if (averageIntervalHours > 0) accelerationPerHour2 = (velocityPerHour - previousVelocity) / averageIntervalHours;
    }
  }
  return { velocityPerHour, accelerationPerHour2, sampleCount: samples.length, latestAt: new Date(latest.at).toISOString() };
}

function candidateGrowthEvidence(item, now = Date.now()) {
  const candidate = item || {};
  const playEvidence = metricHistoryEvidence(candidate.playMetricHistory);
  const viewEvidence = metricHistoryEvidence(candidate.viewMetricHistory);
  const shareEvidence = metricHistoryEvidence(candidate.shareMetricHistory);
  const commentEvidence = metricHistoryEvidence(candidate.commentMetricHistory);
  const likeEvidence = metricHistoryEvidence(candidate.favoriteMetricHistory);

  // Only positive measured growth wins a velocity tier. If plays are flat or
  // unavailable, measured views are the fallback; then aggregate social growth.
  if (playEvidence && playEvidence.velocityPerHour > 0) {
    return { tier: 6, metric: 'plays', ...playEvidence };
  }
  if (viewEvidence && viewEvidence.velocityPerHour > 0) {
    return { tier: 5, metric: 'views', ...viewEvidence };
  }

  const engagementEvidence = [shareEvidence, commentEvidence, likeEvidence]
    .filter(row => row && row.velocityPerHour > 0);
  if (engagementEvidence.length) {
    return {
      tier: 4,
      metric: 'social_engagement_velocity',
      velocityPerHour: engagementEvidence.reduce((sum, row) => sum + row.velocityPerHour, 0),
      accelerationPerHour2: engagementEvidence.some(row => row.accelerationPerHour2 !== null)
        ? engagementEvidence.reduce((sum, row) => sum + (row.accelerationPerHour2 || 0), 0) : null,
      sampleCount: Math.max(...engagementEvidence.map(row => row.sampleCount)),
      latestAt: engagementEvidence.map(row => row.latestAt).filter(Boolean).sort().at(-1) || null
    };
  }

  const views = counterValue(candidate, ['visit_count', 'view_count', 'views', 'visits']);
  const plays = counterValue(candidate, ['play_count', 'plays', 'playCount']);
  const shares = counterValue(candidate, ['share_count', 'shares', 'forward_count', 'forwards']);
  const comments = counterValue(candidate, ['comment_count', 'comments', 'commentCount', 'comments_count', 'reply_count', 'replyCount']);
  const likes = counterValue(candidate, ['favorite_count', 'favorites', 'like_count', 'likes']);
  const engagementCount = (shares || 0) + (comments || 0) + (likes || 0);
  if (engagementCount > 0) {
    return {
      tier: 3,
      metric: 'social_engagement',
      velocityPerHour: engagementCount,
      accelerationPerHour2: null,
      sampleCount: 0,
      latestAt: null
    };
  }
  if (plays !== null && plays > 0) {
    return { tier: 2, metric: 'cumulative_plays', velocityPerHour: plays, accelerationPerHour2: null, sampleCount: 0, latestAt: null };
  }

  const age = candidateAgeHours(candidate, now);
  if (age !== null && age > 0 && age <= MAX_CACHED_CANDIDATE_AGE_HOURS && views !== null && views > 0) {
    return { tier: 1, metric: 'views_per_age_proxy', velocityPerHour: views / age, accelerationPerHour2: null, sampleCount: 0, latestAt: null };
  }
  return { tier: 0, metric: 'unmeasured', velocityPerHour: -1, accelerationPerHour2: null, sampleCount: 0, latestAt: null };
}

function compareGrowthFirst(a, b, now = Date.now()) {
  const growthA = candidateGrowthEvidence(a, now);
  const growthB = candidateGrowthEvidence(b, now);
  if (growthA.tier !== growthB.tier) return growthB.tier - growthA.tier;
  if (growthA.velocityPerHour !== growthB.velocityPerHour) return growthB.velocityPerHour - growthA.velocityPerHour;
  const accelerationA = growthA.accelerationPerHour2 ?? Number.NEGATIVE_INFINITY;
  const accelerationB = growthB.accelerationPerHour2 ?? Number.NEGATIVE_INFINITY;
  if (accelerationA !== accelerationB) return accelerationB - accelerationA;
  const ageA = candidateAgeHours(a, now);
  const ageB = candidateAgeHours(b, now);
  if (ageA === null && ageB !== null) return 1;
  if (ageA !== null && ageB === null) return -1;
  if (ageA !== null && ageB !== null && ageA !== ageB) return ageA - ageB;
  return candidateRetentionScore(b) - candidateRetentionScore(a) ||
    String(b && b.lastTrendMatchedAt || '').localeCompare(String(a && a.lastTrendMatchedAt || ''));
}

function candidateRetentionScore(item) {
  const views = Math.max(safeNumber(item.visit_count), safeNumber(item.views), safeNumber(item.view_count), safeNumber(item.visits));
  const plays = Math.max(safeNumber(item.play_count), safeNumber(item.plays), safeNumber(item.playCount));
  const shares = Math.max(safeNumber(item.share_count), safeNumber(item.shares));
  const comments = Math.max(safeNumber(item.comment_count), safeNumber(item.comments), safeNumber(item.commentCount));
  const favorites = Math.max(safeNumber(item.favorite_count), safeNumber(item.favorites));
  const engagement = views + 2 * plays + 3 * shares + 2 * comments + 2 * favorites;
  const matches = Array.isArray(item.globalTrendSearchMatches) ? item.globalTrendSearchMatches.length : 0;
  const persianBonus = /[\u0600-\u06FF]/.test(String(item.title || '')) ? 4 : 0;
  const textBonus = String(item.title || '').length >= 15 ? 2 : 0;
  return Math.log1p(engagement) * 3 + Math.min(12, matches * 3) + persianBonus + textBonus;
}

function mergeCandidate(itemsByCode, incoming) {
  const compact = compactVideo(incoming);
  const code = compact.video_code;
  if (!/^[A-Za-z0-9_-]{5,40}$/.test(code) || compact.title.length < 5) return false;

  const previous = itemsByCode[code] || {};
  const previousMatches = Array.isArray(previous.globalTrendSearchMatches)
    ? previous.globalTrendSearchMatches : [];
  const currentMatch = incoming.globalTrendSearch || null;
  const matches = [...previousMatches];
  if (currentMatch) {
    const identity = normalizePersian(currentMatch.trendTitle || currentMatch.query);
    const queryIdentity = normalizePersian(currentMatch.query);
    if (!matches.some(match =>
      normalizePersian(match.trendTitle || match.query) === identity &&
      normalizePersian(match.query) === queryIdentity
    )) matches.push(currentMatch);
  }

  const observedAt = Date.parse(compact.lastMetricsFetchedAt || '') || Date.now();
  const viewMetricHistory = appendMetricObservation(
    previous, compact, 'viewMetricHistory', ['visit_count', 'view_count', 'views', 'visits'], observedAt
  );
  const playMetricHistory = appendMetricObservation(
    previous, compact, 'playMetricHistory', ['play_count', 'plays', 'playCount'], observedAt
  );
  const shareMetricHistory = appendMetricObservation(
    previous, compact, 'shareMetricHistory', ['share_count', 'shares', 'forward_count', 'forwards'], observedAt
  );
  const commentMetricHistory = appendMetricObservation(
    previous, compact, 'commentMetricHistory', ['comment_count', 'comments', 'commentCount', 'comments_count', 'reply_count', 'replyCount'], observedAt
  );
  const favoriteMetricHistory = appendMetricObservation(
    previous, compact, 'favoriteMetricHistory', ['favorite_count', 'favorites', 'like_count', 'likes'], observedAt
  );
  itemsByCode[code] = {
    ...previous,
    ...compact,
    viewMetricHistory,
    playMetricHistory,
    shareMetricHistory,
    commentMetricHistory,
    favoriteMetricHistory,
    globalTrendSearchMatches: matches.slice(-12),
    lastMetricsFetchedAt: compact.lastMetricsFetchedAt || isoNow(),
    lastTrendMatchedAt: isoNow()
  };
  return true;
}

function pruneCandidates(itemsByCode, now = Date.now()) {
  for (const [code, item] of Object.entries(itemsByCode)) {
    const age = candidateAgeHours(item, now);
    if (age !== null && age > MAX_CACHED_CANDIDATE_AGE_HOURS) delete itemsByCode[code];
  }
  const entries = Object.entries(itemsByCode);
  if (entries.length <= MAX_CACHED_CANDIDATES) return entries.length;
  entries.sort((a, b) => compareGrowthFirst(a[1], b[1], now));
  for (const [code] of entries.slice(MAX_CACHED_CANDIDATES)) delete itemsByCode[code];
  return Math.min(entries.length, MAX_CACHED_CANDIDATES);
}

function refreshQueryDefinitions(state, trends, now = Date.now()) {
  const definitions = buildFiloTrendQueries(trends, {
    maxTopics: MAX_TOPICS,
    maxQueriesPerTopic: MAX_QUERIES_PER_TOPIC
  });
  const currentKeys = new Set();
  for (const query of Object.values(state.queries)) query.activeInLatestFeed = false;

  for (const definition of definitions) {
    const key = normalizePersian(definition.query);
    if (!key) continue;
    currentKeys.add(key);
    const existing = state.queries[key] || {
      query: definition.query,
      normalized: key,
      nextPage: 1,
      complete: false,
      pagesFetched: 0,
      videosSeen: 0,
      createdAt: isoNow(),
      lastAttemptAt: null,
      lastError: null
    };
    existing.query = definition.query;
    existing.trendTitle = definition.trendTitle;
    existing.trendTraffic = definition.trendTraffic;
    existing.trendPublishedAt = definition.trendPublishedAt;
    existing.trendKeywords = definition.trendKeywords;
    existing.lastTrendSeenAt = isoNow();
    existing.activeInLatestFeed = true;
    state.queries[key] = existing;
  }

  for (const [key, query] of Object.entries(state.queries)) {
    const seenAt = Date.parse(query && query.lastTrendSeenAt || query && query.createdAt || '');
    if (!currentKeys.has(key) && Number.isFinite(seenAt) && now - seenAt > ACTIVE_QUERY_TTL_MS) {
      delete state.queries[key];
    }
  }
  return definitions.length;
}

function selectQueriesForRun(state, now = Date.now()) {
  for (const query of Object.values(state.queries)) {
    if (!query || !query.complete || !query.activeInLatestFeed) continue;
    const completedAt = Date.parse(query.completedAt || query.lastAttemptAt || '');
    if (Number.isFinite(completedAt) && now - completedAt >= COMPLETED_QUERY_REFRESH_MS) {
      query.complete = false;
      query.refreshOnly = true;
      query.nextPage = 1;
      query.lastAttemptAt = null;
    }
  }

  const recentlySeen = query => {
    if (query.activeInLatestFeed !== false) return true;
    const seenAt = Date.parse(query.lastTrendSeenAt || query.createdAt || '');
    return Number.isFinite(seenAt) && now - seenAt <= ACTIVE_QUERY_TTL_MS;
  };
  const eligible = Object.values(state.queries)
    .filter(query => query && !query.complete && recentlySeen(query))
    .filter(query => {
      const lastAttempt = Date.parse(query.lastAttemptAt || '');
      return !Number.isFinite(lastAttempt) || now - lastAttempt >= QUERY_RETRY_COOLDOWN_MS;
    });

  const byOldestAttempt = (a, b) => {
    const aTime = Date.parse(a.lastAttemptAt || a.createdAt || '') || 0;
    const bTime = Date.parse(b.lastAttemptAt || b.createdAt || '') || 0;
    return aTime - bTime || Number(a.nextPage || 1) - Number(b.nextPage || 1);
  };
  const current = eligible.filter(query => query.activeInLatestFeed !== false).sort(byOldestAttempt);
  const backlog = eligible.filter(query => query.activeInLatestFeed === false).sort(byOldestAttempt);

  // Reserve two of twelve slots for recently trending topics that have since
  // left the live RSS feed. This prevents incomplete global searches from
  // being abandoned while still giving current topics scheduling priority.
  const backlogSlots = Math.min(2, backlog.length, MAX_QUERIES_PER_RUN);
  const currentSlots = Math.min(current.length, MAX_QUERIES_PER_RUN - backlogSlots);
  return [
    ...current.slice(0, currentSlots),
    ...backlog.slice(0, backlogSlots),
    ...current.slice(currentSlots),
    ...backlog.slice(backlogSlots)
  ].slice(0, MAX_QUERIES_PER_RUN);
}

function combineQuerySearchResults(headRefresh, deepScan) {
  const unique = new Map();
  for (const item of [...(headRefresh && headRefresh.results || []), ...(deepScan && deepScan.results || [])]) {
    const code = String(item && (item.video_code || item.videoCode || item.code) || '').trim();
    if (code) unique.set(code, item);
  }
  const results = [...unique.values()];
  return {
    query: String(deepScan && deepScan.query || headRefresh && headRefresh.query || ''),
    results,
    pagesFetched: safeNumber(headRefresh && headRefresh.pagesFetched) +
      safeNumber(deepScan && deepScan.pagesFetched),
    startPage: Number(deepScan && deepScan.startPage) || null,
    nextPage: Number(deepScan && deepScan.nextPage) ||
      Number(headRefresh && headRefresh.nextPage) || 1,
    complete: Boolean(deepScan && deepScan.complete),
    termination: String(deepScan && deepScan.termination ||
      headRefresh && headRefresh.termination || 'unknown'),
    totalUniqueVideos: results.length,
    pages: [
      ...(headRefresh && Array.isArray(headRefresh.pages)
        ? headRefresh.pages.map(page => ({ ...page, scanPhase: 'head_refresh' })) : []),
      ...(deepScan && Array.isArray(deepScan.pages)
        ? deepScan.pages.map(page => ({ ...page, scanPhase: 'deep_scan' })) : [])
    ],
    headRefreshPagesFetched: safeNumber(headRefresh && headRefresh.pagesFetched),
    deepPagesFetched: safeNumber(deepScan && deepScan.pagesFetched)
  };
}

function applyQueryResult(state, query, result) {
  const key = query.normalized;
  const target = state.queries[key];
  if (!target) return { added: 0 };

  let added = 0;
  for (const item of result.results || []) {
    if (mergeCandidate(state.items, item)) added += 1;
  }

  target.pagesFetched = safeNumber(target.pagesFetched) + safeNumber(result.pagesFetched);
  target.videosSeen = safeNumber(target.videosSeen) + safeNumber(result.totalUniqueVideos);
  const refreshFailed = result.termination === 'request_failed' || /^http_\d+/.test(String(result.termination || ''));
  target.nextPage = query.refreshOnly
    ? 1
    : Math.max(1, safeNumber(result.nextPage) || safeNumber(target.nextPage) || 1);
  target.complete = query.refreshOnly
    ? !refreshFailed
    : Boolean(result.complete);
  target.termination = query.refreshOnly && !refreshFailed
    ? 'recent_first_pages_refreshed'
    : String(result.termination || '');
  if (query.refreshOnly && !refreshFailed) {
    target.refreshOnly = false;
    target.lastRefreshAt = isoNow();
  }
  target.lastAttemptAt = isoNow();
  target.lastError = refreshFailed
    ? String(result.pages && result.pages.at(-1) && result.pages.at(-1).error || result.termination).slice(0, 180)
    : null;
  if (target.complete) target.completedAt = isoNow();
  state.totalPagesFetched = safeNumber(state.totalPagesFetched) + safeNumber(result.pagesFetched);
  state.totalVideosSeen = safeNumber(state.totalVideosSeen) + safeNumber(result.results && result.results.length);
  return { added };
}

async function runSearchBatch(context, selectedQueries) {
  return mapWithConcurrency(selectedQueries, SEARCH_CONCURRENCY, async query => {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    try {
      await page.goto(BASE + '/upload', { waitUntil: 'domcontentloaded', timeout: 25000 });
      const fetchPage = params => fetchFiloGlobalSearchPage(page, params);
      const headRefresh = await searchFiloGlobalTopic(query.query, fetchPage, {
        startPage: 1,
        maxPages: REFRESH_TOP_PAGES,
        pageSize: 20,
        windowWidth: 1365,
        topicSearch: query
      });

      // Refresh recent pages on every selected query so high-interest candidates
      // receive new independent counter observations instead of aging out in cache.
      if (query.refreshOnly) return headRefresh;

      const deepStartPage = Math.max(REFRESH_TOP_PAGES + 1, safeNumber(query.nextPage) || 1);
      const deepScan = await searchFiloGlobalTopic(query.query, fetchPage, {
        startPage: deepStartPage,
        maxPages: Math.max(1, PAGES_PER_QUERY_PER_RUN - REFRESH_TOP_PAGES),
        pageSize: 20,
        windowWidth: 1365,
        topicSearch: query
      });
      return combineQuerySearchResults(headRefresh, deepScan);
    } finally {
      await page.close().catch(() => {});
    }
  });
}

async function main() {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  const state = loadState();
  const report = {
    createdAt: isoNow(),
    status: 'started',
    trends: { status: 'not_fetched', count: 0 },
    errors: [],
    search: { queriesSelected: 0, queriesCompleted: 0, pagesFetched: 0, newCandidates: 0, results: [] }
  };
  let browser;

  try {
    const feed = await fetchIranGoogleTrends({ timeoutMs: 8000, maxItems: 40 });
    const trends = Array.isArray(feed.items) ? feed.items : [];
    report.trends = {
      status: feed.ok ? 'active' : 'unavailable',
      source: feed.source,
      fetchedAt: feed.fetchedAt,
      count: trends.length,
      error: feed.error || null,
      topics: trends.slice(0, MAX_TOPICS).map(item => ({ title: item.title, traffic: item.traffic }))
    };
    if (feed.ok) {
      state.trendsFetchedAt = feed.fetchedAt;
      state.trends = trends.slice(0, MAX_TOPICS).map(item => ({
        title: item.title,
        keywords: item.keywords,
        traffic: item.traffic,
        publishedAt: item.publishedAt,
        ageHours: item.ageHours
      }));
      refreshQueryDefinitions(state, trends);
    } else {
      // A temporary Trends RSS outage must not erase the last valid active-topic set.
      for (const query of Object.values(state.queries)) {
        if (query && query.activeInLatestFeed === undefined) query.activeInLatestFeed = true;
      }
    }

    const selected = selectQueriesForRun(state);
    report.search.queriesSelected = selected.length;
    if (!selected.length) {
      report.status = Object.keys(state.queries).length ? 'all_current_queries_complete' : 'no_searchable_trends';
    } else {
      if (!process.env.FILO_USER || !process.env.FILO_PASS) throw new Error('filo_credentials_missing');
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({
        locale: 'fa-IR',
        viewport: { width: 1365, height: 1000 },
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/129 Safari/537.36'
      });
      const loginPage = await context.newPage();
      loginPage.setDefaultTimeout(12000);
      report.login = await login(loginPage);
      await loginPage.close().catch(() => {});

      const results = await runSearchBatch(context, selected);
      let addedCandidates = 0;
      for (let i = 0; i < results.length; i += 1) {
        const query = selected[i];
        const result = results[i];
        const applied = applyQueryResult(state, query, result);
        addedCandidates += applied.added;
        report.search.pagesFetched += safeNumber(result.pagesFetched);
        if (result.complete) report.search.queriesCompleted += 1;
        report.search.results.push({
          query: query.query,
          startPage: result.startPage,
          nextPage: result.nextPage,
          pagesFetched: result.pagesFetched,
          headRefreshPagesFetched: result.headRefreshPagesFetched || result.pagesFetched,
          deepPagesFetched: result.deepPagesFetched || 0,
          uniqueVideos: result.totalUniqueVideos,
          complete: result.complete,
          termination: result.termination
        });
      }
      report.search.newCandidates = addedCandidates;
      report.search.queriesInProgress = Object.values(state.queries).filter(query => !query.complete).length;
      report.search.queriesCompleteTotal = Object.values(state.queries).filter(query => query.complete).length;
      report.search.queriesTotal = Object.keys(state.queries).length;
      const candidateValues = Object.values(state.items);
      const cycleAt = Date.parse(report.createdAt);
      report.search.staleCandidatesPruned = candidateValues.filter(item => {
        const age = candidateAgeHours(item, cycleAt);
        return age !== null && age > MAX_CACHED_CANDIDATE_AGE_HOURS;
      }).length;
      report.search.freshCandidatesBeforePrune = candidateValues.filter(item => {
        const age = candidateAgeHours(item, cycleAt);
        return age !== null && age <= MAX_CACHED_CANDIDATE_AGE_HOURS;
      }).length;
      report.search.measuredPlayVelocityCandidates = candidateValues.filter(item => {
        const evidence = candidateGrowthEvidence(item, cycleAt);
        return evidence.metric === 'plays' && evidence.tier === 4;
      }).length;
      report.search.measuredViewVelocityCandidates = candidateValues.filter(item => {
        const evidence = candidateGrowthEvidence(item, cycleAt);
        return evidence.metric === 'views' && evidence.tier === 3;
      }).length;
      report.search.proxyVelocityCandidates = candidateValues.filter(item =>
        candidateGrowthEvidence(item, cycleAt).tier === 2
      ).length;
      report.search.candidatesRetained = pruneCandidates(state.items, cycleAt);
      report.status = 'search_batch_completed';
    }
  } catch (error) {
    report.status = 'failed';
    report.error = String(error && error.message || error).replace(/[\r\n]+/g, ' ').slice(0, 600);
  } finally {
    if (browser) await browser.close().catch(() => {});
    state.updatedAt = isoNow();
    report.state = {
      updatedAt: state.updatedAt,
      queryCount: Object.keys(state.queries).length,
      completedQueries: Object.values(state.queries).filter(query => query.complete).length,
      totalPagesFetched: state.totalPagesFetched,
      totalVideosSeen: state.totalVideosSeen,
      candidatesRetained: Object.keys(state.items).length
    };
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('FILO_GLOBAL_TREND_SEARCH_RESULT ' + JSON.stringify(report));
  }

  if (report.status === 'failed') process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_GLOBAL_TREND_SEARCH_FATAL', String(error && error.message || error).slice(0, 600));
    process.exitCode = 1;
  });
}

module.exports = {
  compactVideo,
  candidateRetentionScore,
  candidateAgeHours,
  metricHistoryEvidence,
  candidateGrowthEvidence,
  compareGrowthFirst,
  mergeCandidate,
  combineQuerySearchResults,
  pruneCandidates,
  refreshQueryDefinitions,
  selectQueriesForRun,
  applyQueryResult,
  MAX_QUERIES_PER_RUN,
  PAGES_PER_QUERY_PER_RUN,
  MIN_METRIC_SAMPLE_INTERVAL_MS
};
