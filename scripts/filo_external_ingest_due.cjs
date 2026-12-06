'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_MIN_PUBLICATION_GAP_MS,
  DEFAULT_MAX_DAILY_PUBLICATIONS,
  evaluatePublicationCadence
} = require('./filo_publication_cadence.cjs');

const NATIVE_REPORT_PATH = path.join('out', 'filo-native-republish.json');
const NATIVE_STATE_PATH = path.join('state', 'filo-native-republished.json');
const EXTERNAL_STATE_PATH = path.join('state', 'filo-published.json');
const SCHEDULE_STATE_PATH = path.join('state', 'filo-external-ingest-schedule.json');
const GLOBAL_DISCOVERY_SCHEDULE_STATE_PATH = path.join('state', 'filo-global-discovery-schedule.json');
const EXTERNAL_SCAN_INTERVAL_MS = 15 * 60 * 1000;
const GLOBAL_DISCOVERY_INTERVAL_MS = 15 * 60 * 1000;
const ORIGINAL_FALLBACK_NATIVE_STATUSES = new Set([
  'no_candidate_passed_measured_velocity_gate',
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_published_this_cycle'
]);
const NATIVE_REPORT_STATUSES = new Set([
  'public_verified',
  'filo_publication_pacing_deferred',
  'filo_global_publish_gate_blocked',
  'no_candidate_passed_measured_velocity_gate',
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_published_this_cycle'
]);

function readJson(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function evaluateExternalIngestDue({
  nativeReport,
  nativeState = {},
  externalState = {},
  scheduleState = {},
  globalDiscoveryScheduleState = {},
  now = Date.now(),
  minGapMs = DEFAULT_MIN_PUBLICATION_GAP_MS,
  intervalMs = EXTERNAL_SCAN_INTERVAL_MS,
  discoveryIntervalMs = GLOBAL_DISCOVERY_INTERVAL_MS,
  enableOriginalFallback = false
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const nativeStatus = String(nativeReport && nativeReport.status || '');
  if (!nativeReport || !NATIVE_REPORT_STATUSES.has(nativeStatus)) {
    return {
      due: false,
      reason: 'native_cycle_report_missing_or_unrecognized',
      discoveryDue: false,
      discoveryReason: 'native_cycle_report_missing_or_unrecognized'
    };
  }

  // Authenticated catalog discovery is read-only and intentionally independent
  // of the publication cooldown and rolling operation cap. Those controls only
  // gate actual submissions below.
  const discoveryPriorAt = Date.parse(globalDiscoveryScheduleState.lastAttemptAt || '');
  let discovery = {
    discoveryDue: true,
    discoveryReason: 'independent_global_catalog_discovery_is_due',
    discoveryLastAttemptAt: Number.isFinite(discoveryPriorAt) ? new Date(discoveryPriorAt).toISOString() : null,
    discoveryNextDueAt: new Date(nowMs + discoveryIntervalMs).toISOString()
  };
  if (Number.isFinite(discoveryPriorAt) && discoveryPriorAt > nowMs) {
    discovery = {
      discoveryDue: false,
      discoveryReason: 'global_discovery_timestamp_in_future',
      discoveryLastAttemptAt: new Date(discoveryPriorAt).toISOString()
    };
  } else if (Number.isFinite(discoveryPriorAt) && nowMs - discoveryPriorAt < discoveryIntervalMs) {
    discovery = {
      discoveryDue: false,
      discoveryReason: 'global_discovery_interval_not_elapsed',
      discoveryLastAttemptAt: new Date(discoveryPriorAt).toISOString(),
      discoveryNextDueAt: new Date(discoveryPriorAt + discoveryIntervalMs).toISOString()
    };
  }

  const quotaRetryAt = Date.parse(
    nativeState.accountRepublishQuotaCooldown && nativeState.accountRepublishQuotaCooldown.retryAfterAt || ''
  );
  if (Number.isFinite(quotaRetryAt) && quotaRetryAt > nowMs) {
    return {
      due: false,
      reason: 'filo_account_republish_quota_cooldown',
      retryAfterAt: new Date(quotaRetryAt).toISOString(),
      nextAllowedAt: new Date(quotaRetryAt).toISOString(),
      originalFallbackDue: false,
      originalFallbackReason: null,
      ...discovery
    };
  }

  const cadence = evaluatePublicationCadence({
    nativePosts: nativeState.posts,
    externalPosts: externalState.posts,
    now: nowMs,
    minGapMs,
    maxDaily: DEFAULT_MAX_DAILY_PUBLICATIONS
  });
  // In-house generic content is not a trend-led video substitute. Keep this
  // lane disabled unless explicitly enabled as an emergency operational choice.
  const originalFallbackEligible = enableOriginalFallback === true &&
    ORIGINAL_FALLBACK_NATIVE_STATUSES.has(nativeStatus) && cadence.allowed;

  const priorCandidates = [
    scheduleState.lastAttemptAt,
    externalState.lastOutcome && externalState.lastOutcome.checkedAt
  ].map(value => Date.parse(value || '')).filter(Number.isFinite);
  const priorAt = priorCandidates.length ? Math.max(...priorCandidates) : Number.NaN;
  if (Number.isFinite(priorAt) && priorAt > nowMs) {
    return {
      due: false,
      reason: 'external_scan_timestamp_in_future',
      lastAttemptAt: new Date(priorAt).toISOString(),
      originalFallbackDue: originalFallbackEligible,
      originalFallbackReason: originalFallbackEligible ? 'native_no_candidate_and_shared_cadence_allows_original_backup' : null,
      ...discovery
    };
  }
  if (Number.isFinite(priorAt) && nowMs - priorAt < intervalMs) {
    return {
      due: false,
      reason: 'external_scan_interval_not_elapsed',
      lastAttemptAt: new Date(priorAt).toISOString(),
      nextDueAt: new Date(priorAt + intervalMs).toISOString(),
      originalFallbackDue: originalFallbackEligible,
      originalFallbackReason: originalFallbackEligible ? 'native_no_candidate_and_shared_cadence_allows_original_backup' : null,
      ...discovery
    };
  }

  if (!cadence.allowed) {
    return {
      due: false,
      reason: cadence.status,
      lastOperationAt: cadence.lastOperationAt,
      nextAllowedAt: cadence.nextAllowedAt,
      cadence,
      originalFallbackDue: false,
      originalFallbackReason: null,
      ...discovery
    };
  }

  return {
    due: true,
    reason: 'independent_licensed_external_scan_is_due',
    lastAttemptAt: Number.isFinite(priorAt) ? new Date(priorAt).toISOString() : null,
    nextDueAt: new Date(nowMs + intervalMs).toISOString(),
    cadence,
    originalFallbackDue: false,
    originalFallbackReason: null,
    ...discovery
  };
}

function main() {
  const now = new Date();
  const nativeReport = readJson(NATIVE_REPORT_PATH, null);
  const nativeState = readJson(NATIVE_STATE_PATH, { posts: [] });
  const externalState = readJson(EXTERNAL_STATE_PATH, { posts: [] });
  const scheduleState = readJson(SCHEDULE_STATE_PATH, {});
  const globalDiscoveryScheduleState = readJson(GLOBAL_DISCOVERY_SCHEDULE_STATE_PATH, {});
  const decision = evaluateExternalIngestDue({
    nativeReport,
    nativeState,
    externalState,
    scheduleState,
    globalDiscoveryScheduleState,
    now: now.getTime(),
    enableOriginalFallback: process.env.FILO_ENABLE_ORIGINAL_PUZZLE_FALLBACK === 'true'
  });

  if (decision.discoveryDue) {
    fs.mkdirSync(path.dirname(GLOBAL_DISCOVERY_SCHEDULE_STATE_PATH), { recursive: true });
    fs.writeFileSync(GLOBAL_DISCOVERY_SCHEDULE_STATE_PATH, JSON.stringify({
      schemaVersion: 1,
      lastAttemptAt: now.toISOString(),
      trigger: 'independent_15_minute_global_catalog_discovery',
      intervalMs: GLOBAL_DISCOVERY_INTERVAL_MS
    }, null, 2) + '\n', 'utf8');
  }

  if (decision.due) {
    fs.mkdirSync(path.dirname(SCHEDULE_STATE_PATH), { recursive: true });
    fs.writeFileSync(SCHEDULE_STATE_PATH, JSON.stringify({
      schemaVersion: 1,
      lastAttemptAt: now.toISOString(),
      trigger: 'independent_15_minute_licensed_scan',
      intervalMs: EXTERNAL_SCAN_INTERVAL_MS
    }, null, 2) + '\n', 'utf8');
  }

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'due=' + String(decision.due) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'reason=' + String(decision.reason || 'unknown') + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'discovery_due=' + String(decision.discoveryDue) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'discovery_reason=' + String(decision.discoveryReason || 'unknown') + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'original_fallback_due=' + String(decision.originalFallbackDue) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'original_fallback_reason=' + String(decision.originalFallbackReason || 'none') + '\n');
  }
  console.log('FILO_EXTERNAL_INGEST_DUE ' + JSON.stringify({
    ...decision,
    checkedAt: now.toISOString(),
    scanIntervalMs: EXTERNAL_SCAN_INTERVAL_MS,
    globalDiscoveryIntervalMs: GLOBAL_DISCOVERY_INTERVAL_MS,
    minPublicationGapMs: DEFAULT_MIN_PUBLICATION_GAP_MS
  }));
}

if (require.main === module) main();

module.exports = {
  EXTERNAL_SCAN_INTERVAL_MS,
  GLOBAL_DISCOVERY_INTERVAL_MS,
  evaluateExternalIngestDue
};
