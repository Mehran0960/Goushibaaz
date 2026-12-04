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
const EXTERNAL_SCAN_INTERVAL_MS = 15 * 60 * 1000;
const NATIVE_REPORT_STATUSES = new Set([
  'public_verified',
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
  now = Date.now(),
  minGapMs = DEFAULT_MIN_PUBLICATION_GAP_MS,
  intervalMs = EXTERNAL_SCAN_INTERVAL_MS
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const quotaRetryAt = Date.parse(
    nativeState.accountRepublishQuotaCooldown && nativeState.accountRepublishQuotaCooldown.retryAfterAt || ''
  );
  const accountQuotaCooldownActive = Number.isFinite(quotaRetryAt) && quotaRetryAt > nowMs;
  if (!nativeReport || !NATIVE_REPORT_STATUSES.has(String(nativeReport.status || ''))) {
    return { due: false, publishDue: false, reason: 'native_cycle_report_missing_or_unrecognized' };
  }

  const priorCandidates = [
    scheduleState.lastAttemptAt,
    externalState.lastOutcome && externalState.lastOutcome.checkedAt
  ].map(value => Date.parse(value || '')).filter(Number.isFinite);
  const priorAt = priorCandidates.length ? Math.max(...priorCandidates) : Number.NaN;
  if (Number.isFinite(priorAt) && priorAt > nowMs) {
    return { due: false, publishDue: false, reason: 'external_scan_timestamp_in_future', lastAttemptAt: new Date(priorAt).toISOString() };
  }
  if (Number.isFinite(priorAt) && nowMs - priorAt < intervalMs) {
    return {
      due: false,
      publishDue: false,
      reason: 'external_scan_interval_not_elapsed',
      lastAttemptAt: new Date(priorAt).toISOString(),
      nextDueAt: new Date(priorAt + intervalMs).toISOString()
    };
  }

  const cadence = evaluatePublicationCadence({
    nativePosts: nativeState.posts,
    externalPosts: externalState.posts,
    now: nowMs,
    minGapMs,
    maxDaily: DEFAULT_MAX_DAILY_PUBLICATIONS
  });
  const publishDue = cadence.allowed && !accountQuotaCooldownActive;
  const publicationReason = accountQuotaCooldownActive
    ? 'filo_account_republish_quota_cooldown'
    : cadence.allowed ? 'publication_slot_open' : cadence.status;

  // Discovery runs on its own 15-minute clock. Publication pacing is reported
  // separately so callers can gather fresh candidates without sending.
  return {
    due: true,
    publishDue,
    reason: 'independent_filo_discovery_scan_is_due',
    publicationReason,
    lastAttemptAt: Number.isFinite(priorAt) ? new Date(priorAt).toISOString() : null,
    nextDueAt: new Date(nowMs + intervalMs).toISOString(),
    nextAllowedAt: accountQuotaCooldownActive
      ? new Date(quotaRetryAt).toISOString()
      : cadence.nextAllowedAt,
    cadence
  };
}

function main() {
  const now = new Date();
  const nativeReport = readJson(NATIVE_REPORT_PATH, null);
  const nativeState = readJson(NATIVE_STATE_PATH, { posts: [] });
  const externalState = readJson(EXTERNAL_STATE_PATH, { posts: [] });
  const scheduleState = readJson(SCHEDULE_STATE_PATH, {});
  const decision = evaluateExternalIngestDue({
    nativeReport,
    nativeState,
    externalState,
    scheduleState,
    now: now.getTime()
  });

  if (decision.due) {
    fs.mkdirSync(path.dirname(SCHEDULE_STATE_PATH), { recursive: true });
    fs.writeFileSync(SCHEDULE_STATE_PATH, JSON.stringify({
      schemaVersion: 1,
      lastAttemptAt: now.toISOString(),
      trigger: 'independent_15_minute_filo_discovery',
      intervalMs: EXTERNAL_SCAN_INTERVAL_MS
    }, null, 2) + '\n', 'utf8');
  }

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'due=' + String(decision.due) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'publish_due=' + String(decision.publishDue === true) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'reason=' + String(decision.reason || 'unknown') + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'publish_reason=' + String(decision.publicationReason || 'publication_not_due') + '\n');
  }
  console.log('FILO_EXTERNAL_INGEST_DUE ' + JSON.stringify({
    ...decision,
    checkedAt: now.toISOString(),
    scanIntervalMs: EXTERNAL_SCAN_INTERVAL_MS,
    minPublicationGapMs: DEFAULT_MIN_PUBLICATION_GAP_MS
  }));
}

if (require.main === module) main();

module.exports = {
  EXTERNAL_SCAN_INTERVAL_MS,
  evaluateExternalIngestDue
};
