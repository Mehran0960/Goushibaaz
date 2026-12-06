'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = process.cwd();
const INPUTS = {
  trendIntelligence: path.join(ROOT, 'state', 'trend-intelligence.json'),
  platformTrends: path.join(ROOT, 'state', 'platform-trends.json'),
  globalFiloSearch: path.join(ROOT, 'state', 'filo-global-search-candidates.json'),
  shortsPriority: path.join(ROOT, 'state', 'shorts-priority.json'),
  nativeLedger: path.join(ROOT, 'state', 'filo-native-republished.json')
};
const OUTPUT = path.join(ROOT, 'state', 'filo-cross-platform-reserve.json');
const MAX_OBSERVATION_AGE_HOURS = 48;
const MAX_NATIVE_RESERVE_AGE_HOURS = 6;
const MIN_TREND_POPULARITY_VIEWS = 500;
const MAX_RESERVE_ITEMS = 250;

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function numeric(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  const normalized = String(value).replace(/[۰-۹٠-٩]/g, ch => {
    const index = fa.indexOf(ch);
    return String(index >= 0 ? index : ar.indexOf(ch));
  }).replace(/[,،\s]/g, '');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function timeMs(value) {
  if (value === undefined || value === null || value === '') return NaN;
  if (typeof value === 'number' || /^\d{10,13}$/.test(String(value))) {
    const number = Number(value);
    return number < 1e12 ? number * 1000 : number;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : NaN;
}

function canonicalUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|fbclid|gclid|si|feature|ref|ref_src|playlist)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
    return url.toString();
  } catch {
    return '';
  }
}

function normalizedTitle(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase('fa-IR')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[\u200c\u200e\u200f\u0640]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function digest(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function normalizedPlatform(value, source = '') {
  const candidates = [String(value || '').toLowerCase(), String(source || '').toLowerCase()].filter(Boolean);
  for (const raw of candidates) {
    if (raw.includes('telegram') || raw.includes('t.me/')) return 'telegram';
    if (raw.includes('aparat')) return 'aparat';
    if (raw.includes('youtube') || raw.includes('youtu.be/')) return 'youtube';
    if (raw.includes('instagram')) return 'instagram';
    if (raw.includes('tiktok')) return 'tiktok';
    if (raw.includes('facebook')) return 'facebook';
    if (raw.includes('reddit')) return 'reddit';
    if (raw.includes('vimeo')) return 'vimeo';
    if (raw.includes('dailymotion')) return 'dailymotion';
    if (raw.includes('twitch')) return 'twitch';
    if (raw.includes('snapchat')) return 'snapchat';
    if (raw.includes('likee')) return 'likee';
    if (raw.includes('kwai')) return 'kwai';
    if (raw.includes('bilibili')) return 'bilibili';
    if (raw.includes('x.com') || raw === 'x' || raw.includes('twitter')) return 'x';
    if (raw.includes('filo') || raw.includes('native_filo') || raw.includes('ifilo.net')) return 'filo';
    if (raw.includes('pexels')) return 'pexels';
    if (raw.includes('wikimedia') || raw.includes('commons')) return 'wikimedia_commons';
    if (raw.includes('archive.org') || raw.includes('internet_archive')) return 'internet_archive';
  }
  const fallback = candidates.find(value => value !== 'social') || candidates[0] || 'unknown';
  return fallback.replace(/[^a-z0-9_-]+/g, '_').slice(0, 40) || 'unknown';
}

function freshness(observedAt, nowMs, maxAgeHours = MAX_OBSERVATION_AGE_HOURS) {
  const at = timeMs(observedAt);
  if (!Number.isFinite(at) || at > nowMs + 5 * 60 * 1000) return { fresh: false, ageHours: null };
  const ageHours = Math.max(0, (nowMs - at) / 3600000);
  return { fresh: ageHours <= maxAgeHours, ageHours };
}

function candidateFrom(raw, options = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const url = canonicalUrl(raw.url || raw.source_url || raw.video_url || raw.videoUrl || raw.canonical_url);
  if (!url) return null;
  const title = String(raw.title || raw.sourceTitle || raw.video_title || '').replace(/\s+/g, ' ').trim();
  if (title.length < 5) return null;

  const platform = normalizedPlatform(
    raw.source_platform || raw.sourcePlatform || raw.platform || options.platform,
    [raw.source, options.source, raw.url, raw.source_url, raw.video_url].filter(Boolean).join(' ')
  );
  const observedAt = raw.metrics_observed_at || raw.last_seen_at || raw.discovered_at ||
    raw.lastMetricsFetchedAt || raw.lastObservedAt || raw.updated_at || options.fallbackObservedAt || null;
  const fresh = freshness(observedAt, options.nowMs, options.maxAgeHours || MAX_OBSERVATION_AGE_HOURS);
  if (!fresh.fresh) return null;

  const plays = numeric(raw.plays ?? raw.play_count ?? raw.playCount ?? raw.cumulativePlays);
  const views = numeric(raw.views ?? raw.last_views ?? raw.view_count ?? raw.visit_count ?? raw.visits ?? raw.cumulativeViews);
  const playsVelocity = numeric(raw.plays_velocity_per_hour ?? raw.playsVelocityPerHour ?? raw.play_velocity_per_hour);
  const observedShortsViewsVelocity = numeric(raw.observed_views_per_hour);
  const viewsVelocity = observedShortsViewsVelocity ??
    numeric(raw.views_velocity_per_hour ?? raw.velocity_per_hour ?? raw.velocityPerHour ?? raw.viewsVelocityPerHour);
  const viewsPerHourProxy = numeric(raw.views_per_hour_proxy ?? raw.viewsPerHourProxy);
  const playsKind = String(raw.plays_velocity_kind || raw.playsVelocityKind || raw.play_velocity_kind || '');
  const viewsKind = String(raw.views_velocity_kind || raw.velocity_kind || raw.velocityKind || '');
  const observedPlays = playsKind === 'observed' && playsVelocity !== null && playsVelocity > 0;
  const observedViews = (
    (viewsKind === 'observed' && viewsVelocity !== null && viewsVelocity > 0) ||
    (observedShortsViewsVelocity !== null && observedShortsViewsVelocity > 0)
  );

  let metricType = null;
  let velocityPerHour = null;
  let velocityEvidence = 'unavailable';
  if (observedPlays) {
    metricType = 'plays';
    velocityPerHour = playsVelocity;
    velocityEvidence = 'observed';
  } else if (observedViews) {
    metricType = 'views';
    velocityPerHour = viewsVelocity;
    velocityEvidence = 'observed';
  }

  const trendScore = Math.max(
    0,
    numeric(raw.momentum_priority_score ?? raw.momentumPriorityScore, 0) || 0,
    numeric(raw.follow_growth_score ?? raw.followGrowthScore, 0) || 0,
    numeric(raw.youtube_chart_signal_score ?? raw.youtubeChartSignalScore, 0) || 0,
    numeric(raw.trend_score ?? raw.trendScore, 0) || 0
  );
  const lastTrendMatchedAt = raw.lastTrendMatchedAt || raw.last_trend_matched_at || null;
  const recentTrendMatch = Number.isFinite(timeMs(lastTrendMatchedAt)) &&
    freshness(lastTrendMatchedAt, options.nowMs, 48).fresh;
  const recentHistory = Array.isArray(raw.history) ? raw.history.length >= 2
    : Array.isArray(raw.views_history) ? raw.views_history.length >= 2 : false;
  const trendSignal = !Boolean(raw.stale_signal ?? raw.staleSignal) &&
    (trendScore >= 3 || recentTrendMatch || recentHistory);

  const rightsStatus = String(raw.rights_status || raw.rightsStatus ||
    raw.rights_decision || raw.license_status || 'not_assessed');
  const nativeFilo = platform === 'filo' || options.sourceType === 'native_filo_reserve';
  const rightsPrecleared = raw.permission_verified === true || raw.republish_eligible === true ||
    raw.rights_verified === true || raw.owner_permission_verified === true ||
    raw.explicit_permission_verified === true;
  const publicationStatus = nativeFilo
    ? 'native_permission_hint_only_requires_live_detail_check'
    : rightsPrecleared
      ? 'rights_cleared_file_and_destination_checks_pending'
      : 'discovery_only_rights_pending';
  const titleKey = normalizedTitle(title);
  const metricSampleCount = Math.max(
    Math.trunc(numeric(raw.viewsSampleCount ?? raw.views_sample_count, 0) || 0),
    Math.trunc(numeric(raw.playsSampleCount ?? raw.plays_sample_count, 0) || 0),
    Array.isArray(raw.history) ? raw.history.length : 0,
    Array.isArray(raw.views_history) ? raw.views_history.length : 0
  );

  let rankingTier = 4;
  let selectionBasis = 'awaiting_trusted_velocity_or_trend';
  if (metricType === 'plays') {
    rankingTier = 1;
    selectionBasis = 'observed_play_velocity';
  } else if (metricType === 'views') {
    rankingTier = 2;
    selectionBasis = 'observed_view_velocity';
  } else if (trendSignal && views !== null && views >= MIN_TREND_POPULARITY_VIEWS) {
    rankingTier = 3;
    selectionBasis = 'trend_plus_popularity_fallback';
  }

  const publishedAt = raw.published_at || raw.publishedAt || raw.create_date || raw.published || null;
  const candidateKey = platform + ':' + digest(url).slice(0, 20);
  return {
    candidateKey,
    platform,
    source: String(raw.source || options.source || 'unknown'),
    discoveryLane: String(options.source || 'unknown'),
    canonicalUrl: url,
    title,
    description: String(raw.description || raw.caption || '').slice(0, 1200),
    titleFingerprint: titleKey ? digest(titleKey) : null,
    publishedAt,
    lastObservedAt: new Date(timeMs(observedAt)).toISOString(),
    observationAgeHours: Math.round(fresh.ageHours * 100) / 100,
    plays,
    views,
    metricType,
    velocityPerHour,
    viewsPerHourProxy,
    velocityEvidence,
    metricSampleCount,
    trendScore: Math.round(trendScore * 100) / 100,
    trendSignal,
    rankingTier,
    selectionBasis,
    candidateAction: String(raw.candidate_action || raw.candidateAction || 'monitor'),
    rightsStatus,
    publicationStatus,
    publicationAuthorized: false,
    rightsPreclearedByDiscoveryLedger: rightsPrecleared,
    requiresIndependentRightsCheck: !nativeFilo && !rightsPrecleared,
    requiresFileAccessAndDestinationCheck: !nativeFilo,
    requiresLiveDetailAndPermissionRecheck: nativeFilo,
    nativePermissionHint: nativeFilo ? raw.can_republish ?? raw.feedCanRepublishHint ?? null : null,
    creator: String(raw.sender_name || raw.creator || raw.channel || raw.telegram_channel || ''),
    contentLane: String(raw.content_lane || raw.lane || 'unclassified'),
    staleSignal: Boolean(raw.stale_signal ?? raw.staleSignal)
  };
}

function addCandidate(map, candidate) {
  if (!candidate) return;
  const previous = map.get(candidate.canonicalUrl);
  if (!previous) {
    map.set(candidate.canonicalUrl, {
      ...candidate,
      discoveredFrom: [candidate.source + '@' + candidate.discoveryLane]
    });
    return;
  }

  const chosen = candidate.rankingTier < previous.rankingTier ||
    (candidate.rankingTier === previous.rankingTier && candidate.velocityPerHour > (previous.velocityPerHour || 0))
    ? candidate : previous;
  map.set(candidate.canonicalUrl, {
    ...previous,
    ...chosen,
    discoveredFrom: [...new Set([
      ...(previous.discoveredFrom || []),
      candidate.source + '@' + candidate.discoveryLane
    ])]
  });
}

function platformCollectionCandidates(snapshot, nowMs) {
  const candidates = [];
  if (!snapshot || typeof snapshot !== 'object') return candidates;
  for (const [collection, records] of Object.entries(snapshot)) {
    if (!records || typeof records !== 'object' || Array.isArray(records)) continue;
    const platform = collection === 'youtube_cc' ? 'youtube' : collection;
    for (const record of Object.values(records)) {
      if (!record || typeof record !== 'object') continue;
      const item = candidateFrom(record, {
        platform,
        source: 'platform_trends_' + collection,
        sourceType: 'platform_trend_snapshot',
        nowMs,
        fallbackObservedAt: snapshot.updated_at
      });
      if (item) candidates.push(item);
    }
  }
  return candidates;
}

function trendIntelligenceCandidates(snapshot, nowMs) {
  const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : [];
  return items.map(item => candidateFrom(item, {
    source: 'trend_intelligence',
    nowMs,
    fallbackObservedAt: snapshot && snapshot.updated_at
  })).filter(Boolean);
}

function shortsPriorityCandidates(snapshot, nowMs) {
  const items = snapshot && Array.isArray(snapshot.candidates) ? snapshot.candidates : [];
  return items.map(item => candidateFrom(item, {
    source: 'persian_shorts_priority',
    nowMs,
    fallbackObservedAt: snapshot && snapshot.generated_at
  })).filter(Boolean);
}

function globalFiloCandidates(snapshot, nowMs) {
  const items = snapshot && snapshot.items && typeof snapshot.items === 'object'
    ? Object.values(snapshot.items) : [];
  return items.map(item => {
    if (!item || typeof item !== 'object') return null;
    const matches = Array.isArray(item.globalTrendSearchMatches) ? item.globalTrendSearchMatches : [];
    const traffic = matches.map(match => numeric(match && match.trendTraffic, 0) || 0);
    const latestTrendMatch = item.lastTrendMatchedAt || item.lastMetricsFetchedAt;
    const synthetic = {
      ...item,
      url: item.url || item.source_url || (item.video_code || item.v
        ? 'https://ifilo.net/v/' + encodeURIComponent(item.video_code || item.v)
        : ''),
      title: item.title || item.t,
      views: item.visit_count ?? item.vc ?? item.views,
      trend_score: traffic.length ? Math.max(...traffic.map(value => Math.log10(value + 1))) : 0,
      lastTrendMatchedAt: latestTrendMatch,
      source: 'filo_global_trend_catalog',
      platform: 'filo'
    };
    return candidateFrom(synthetic, {
      platform: 'filo',
      source: 'filo_global_trend_catalog',
      sourceType: 'filo_global_search',
      nowMs,
      fallbackObservedAt: snapshot && snapshot.updatedAt
    });
  }).filter(Boolean);
}

function nativeReserveCandidates(ledger, nowMs) {
  const items = ledger && Array.isArray(ledger.candidateReserve) ? ledger.candidateReserve : [];
  return items.map(item => {
    if (!item || typeof item !== 'object') return null;
    const synthetic = {
      ...item,
      url: item.sourceUrl,
      title: item.sourceTitle,
      views: item.viewCount,
      plays: item.playCount,
      velocity_per_hour: item.measuredMetric === 'views'
        ? numeric(item.velocityPerMinute, 0) * 60 : null,
      plays_velocity_per_hour: item.measuredMetric === 'plays'
        ? numeric(item.velocityPerMinute, 0) * 60 : null,
      plays_velocity_kind: item.measuredMetric === 'plays' ? 'observed' : '',
      views_velocity_kind: item.measuredMetric === 'views' ? 'observed' : '',
      last_seen_at: item.lastObservedAt,
      source_platform: 'filo',
      source: 'native_filo_candidate_reserve',
      rights_status: 'native_permission_hint_only'
    };
    return candidateFrom(synthetic, {
      platform: 'filo',
      source: 'native_filo_candidate_reserve',
      sourceType: 'native_filo_reserve',
      nowMs,
      maxAgeHours: MAX_NATIVE_RESERVE_AGE_HOURS
    });
  }).filter(Boolean);
}

function platformPercentiles(candidates) {
  const groups = new Map();
  for (const candidate of candidates) {
    if (!candidate.metricType || candidate.velocityPerHour === null) continue;
    const key = candidate.platform + ':' + candidate.metricType;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candidate.velocityPerHour);
  }
  const result = new Map();
  for (const candidate of candidates) {
    if (!candidate.metricType || candidate.velocityPerHour === null) {
      result.set(candidate.canonicalUrl, 0);
      continue;
    }
    const group = groups.get(candidate.platform + ':' + candidate.metricType) || [];
    const below = group.filter(value => value <= candidate.velocityPerHour).length;
    result.set(candidate.canonicalUrl, group.length ? Math.round((below / group.length) * 100) : 0);
  }
  return result;
}

function buildReserve(inputs = {}, now = Date.now()) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const byUrl = new Map();
  const add = candidate => addCandidate(byUrl, candidate);

  for (const item of trendIntelligenceCandidates(inputs.trendIntelligence, nowMs)) add(item);
  for (const item of platformCollectionCandidates(inputs.platformTrends, nowMs)) add(item);
  for (const item of shortsPriorityCandidates(inputs.shortsPriority, nowMs)) add(item);
  for (const item of globalFiloCandidates(inputs.globalFiloSearch, nowMs)) add(item);
  for (const item of nativeReserveCandidates(inputs.nativeLedger, nowMs)) add(item);

  const candidates = [...byUrl.values()];
  const percentiles = platformPercentiles(candidates);
  for (const candidate of candidates) {
    candidate.platformVelocityPercentile = percentiles.get(candidate.canonicalUrl) || 0;
    const popularity = candidate.views === null ? 0 : Math.log10(candidate.views + 1);
    candidate.priorityScore = Math.round((
      (candidate.rankingTier === 1 ? 300 : candidate.rankingTier === 2 ? 200 : candidate.rankingTier === 3 ? 100 : 0) +
      candidate.platformVelocityPercentile * 0.6 +
      Math.min(20, candidate.trendScore * 1.5) +
      Math.min(20, popularity * 3) +
      Math.min(10, Math.log10((candidate.viewsPerHourProxy || 0) + 1) * 2)
    ) * 100) / 100;
    candidate.duplicateTitleGroup = candidate.titleFingerprint;
  }

  candidates.sort((a, b) =>
    a.rankingTier - b.rankingTier ||
    b.priorityScore - a.priorityScore ||
    a.observationAgeHours - b.observationAgeHours
  );

  const titleGroups = new Map();
  for (const candidate of candidates) {
    if (!candidate.titleFingerprint) continue;
    titleGroups.set(candidate.titleFingerprint, (titleGroups.get(candidate.titleFingerprint) || 0) + 1);
  }
  const items = candidates.slice(0, MAX_RESERVE_ITEMS).map(candidate => ({
    ...candidate,
    exactTitleMatchesAcrossSources: titleGroups.get(candidate.titleFingerprint) || 1
  }));

  const platformCounts = {};
  const statusCounts = {};
  const tierCounts = {};
  for (const item of items) {
    platformCounts[item.platform] = (platformCounts[item.platform] || 0) + 1;
    statusCounts[item.publicationStatus] = (statusCounts[item.publicationStatus] || 0) + 1;
    tierCounts[String(item.rankingTier)] = (tierCounts[String(item.rankingTier)] || 0) + 1;
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date(nowMs).toISOString(),
    maxObservationAgeHours: MAX_OBSERVATION_AGE_HOURS,
    maxNativeReserveAgeHours: MAX_NATIVE_RESERVE_AGE_HOURS,
    rankingOrder: ['observed_play_velocity', 'observed_view_velocity', 'fresh_trend_plus_high_views'],
    publicationRule: 'Discovery and ranking do not grant rights. External sources remain discovery_only until item-level reuse rights, file access, and all Filo gates are independently verified.',
    coverage: {
      candidateCount: candidates.length,
      retainedCount: items.length,
      platformCounts,
      publicationStatusCounts: statusCounts,
      rankingTierCounts: tierCounts,
      sourceUpdatedAt: {
        trendIntelligence: inputs.trendIntelligence && inputs.trendIntelligence.updated_at || null,
        platformTrends: inputs.platformTrends && inputs.platformTrends.updated_at || null,
        shortsPriority: inputs.shortsPriority && inputs.shortsPriority.generated_at || null,
        globalFiloSearch: inputs.globalFiloSearch && inputs.globalFiloSearch.updatedAt || null,
        nativeLedger: inputs.nativeLedger && inputs.nativeLedger.updatedAt || null
      }
    },
    items
  };
}

function main() {
  const nowMs = Date.now();
  const previous = readJson(OUTPUT);
  // Native publisher cycles run every five minutes. Persisting the reserve at
  // most every fifteen minutes avoids turning each scan into a state commit.
  const previousGeneratedAt = timeMs(previous && previous.generatedAt);
  if (Number.isFinite(previousGeneratedAt) && nowMs - previousGeneratedAt >= 0 &&
      nowMs - previousGeneratedAt < 15 * 60 * 1000) {
    console.log('FILO_CROSS_PLATFORM_RESERVE_SKIP ' + JSON.stringify({
      reason: 'minimum_reserve_persist_interval_not_elapsed',
      generatedAt: previous.generatedAt
    }));
    return;
  }
  const inputs = {
    trendIntelligence: readJson(INPUTS.trendIntelligence),
    platformTrends: readJson(INPUTS.platformTrends),
    shortsPriority: readJson(INPUTS.shortsPriority),
    globalFiloSearch: readJson(INPUTS.globalFiloSearch),
    nativeLedger: readJson(INPUTS.nativeLedger)
  };
  const result = buildReserve(inputs, nowMs);
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log('FILO_CROSS_PLATFORM_RESERVE ' + JSON.stringify({
    generatedAt: result.generatedAt,
    candidateCount: result.coverage.candidateCount,
    retainedCount: result.coverage.retainedCount,
    platformCounts: result.coverage.platformCounts,
    publicationStatusCounts: result.coverage.publicationStatusCounts,
    rankingTierCounts: result.coverage.rankingTierCounts,
    topCandidates: result.items.slice(0, 10).map(item => ({
      platform: item.platform,
      title: item.title.slice(0, 100),
      rankingTier: item.rankingTier,
      selectionBasis: item.selectionBasis,
      velocityPerHour: item.velocityPerHour,
      metricType: item.metricType,
      views: item.views,
      publicationStatus: item.publicationStatus
    }))
  }));
}

if (require.main === module) main();

module.exports = {
  canonicalUrl,
  normalizedTitle,
  candidateFrom,
  buildReserve,
  shortsPriorityCandidates
};
