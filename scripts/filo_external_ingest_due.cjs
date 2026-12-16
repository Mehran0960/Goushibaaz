'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { evaluatePublicationCadence } = require('./filo_publication_cadence.cjs');

const EXTERNAL_SCAN_INTERVAL_MS = 15 * 60 * 1000;
const GLOBAL_DISCOVERY_INTERVAL_MS = 15 * 60 * 1000;
const EXTERNAL_PUBLICATION_MIN_GAP_MS = 15 * 60 * 1000;

function readJson(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function scheduleDecision(scheduleState, nowMs, intervalMs, label) {
  const priorAt = Date.parse(scheduleState && scheduleState.lastAttemptAt || '');
  if (Number.isFinite(priorAt) && priorAt > nowMs) {
    return {
      due: false,
      reason: label + '_timestamp_in_future',
      lastAttemptAt: new Date(priorAt).toISOString()
    };
  }
  if (Number.isFinite(priorAt) && nowMs - priorAt < intervalMs) {
    return {
      due: false,
      reason: label + '_interval_not_elapsed',
      lastAttemptAt: new Date(priorAt).toISOString(),
      nextDueAt: new Date(priorAt + intervalMs).toISOString()
    };
  }
  return {
    due: true,
    reason: label + '_is_due',
    lastAttemptAt: Number.isFinite(priorAt) ? new Date(priorAt).toISOString() : null,
    nextDueAt: new Date(nowMs + intervalMs).toISOString()
  };
}

function evaluateExternalIngestDue({
  externalState = {},
  scheduleState = {},
  globalDiscoveryScheduleState = {},
  now = Date.now(),
  minGapMs = EXTERNAL_PUBLICATION_MIN_GAP_MS,
  intervalMs = EXTERNAL_SCAN_INTERVAL_MS,
  discoveryIntervalMs = GLOBAL_DISCOVERY_INTERVAL_MS
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();

  // Read-only trend/catalog discovery has its own clock and continues even
  // while the external publisher is waiting for its next publication slot.
  const discovery = scheduleDecision(
    globalDiscoveryScheduleState,
    nowMs,
    discoveryIntervalMs,
    'global_discovery'
  );
  const cadence = evaluatePublicationCadence({
    nativePosts: [],
    externalPosts: Array.isArray(externalState.posts) ? externalState.posts : [],
    now: nowMs,
    minGapMs,
    maxDaily: null
  });

  // Include the last check outcome so a scan that found no candidate still
  // respects the 15-minute scan cadence, without affecting native reposts.
  const priorCandidates = [
    scheduleState && scheduleState.lastAttemptAt,
    externalState.lastOutcome && externalState.lastOutcome.checkedAt
  ].map(value => Date.parse(value || '')).filter(Number.isFinite);
  const priorAt = priorCandidates.length ? Math.max(...priorCandidates) : Number.NaN;

  let publicationDue = scheduleDecision(
    { lastAttemptAt: Number.isFinite(priorAt) ? new Date(priorAt).toISOString() : null },
    nowMs,
    intervalMs,
    'external_scan'
  );

  if (!cadence.allowed) {
    publicationDue = {
      due: false,
      reason: cadence.status,
      lastAttemptAt: cadence.lastOperationAt,
      nextDueAt: cadence.nextAllowedAt
    };
  }

  return {
    due: publicationDue.due,
    reason: publicationDue.reason,
    lastAttemptAt: publicationDue.lastAttemptAt || null,
    nextDueAt: publicationDue.nextDueAt || null,
    cadence,
    discoveryDue: discovery.due,
    discoveryReason: discovery.reason,
    discoveryLastAttemptAt: discovery.lastAttemptAt || null,
    discoveryNextDueAt: discovery.nextDueAt || null
  };
}

function main() {
  const now = new Date();
  const externalState = readJson(path.join('state', 'filo-published.json'), { posts: [] });
  const scheduleState = readJson(path.join('state', 'filo-external-ingest-schedule.json'), {});
  const globalDiscoveryScheduleState = readJson(path.join('state', 'filo-global-discovery-schedule.json'), {});
  const decision = evaluateExternalIngestDue({
    externalState,
    scheduleState,
    globalDiscoveryScheduleState,
    now: now.getTime()
  });

  if (decision.discoveryDue) {
    fs.mkdirSync(path.dirname(path.join('state', 'filo-global-discovery-schedule.json')), { recursive: true });
    fs.writeFileSync(path.join('state', 'filo-global-discovery-schedule.json'), JSON.stringify({
      schemaVersion: 1,
      lastAttemptAt: now.toISOString(),
      trigger: 'independent_15_minute_global_catalog_discovery',
      intervalMs: GLOBAL_DISCOVERY_INTERVAL_MS
    }, null, 2) + '\n', 'utf8');
  }

  if (decision.due) {
    fs.mkdirSync(path.dirname(path.join('state', 'filo-external-ingest-schedule.json')), { recursive: true });
    fs.writeFileSync(path.join('state', 'filo-external-ingest-schedule.json'), JSON.stringify({
      schemaVersion: 1,
      lastAttemptAt: now.toISOString(),
      trigger: 'independent_15_minute_licensed_upload',
      intervalMs: EXTERNAL_SCAN_INTERVAL_MS
    }, null, 2) + '\n', 'utf8');
  }

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'due=' + String(decision.due) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'reason=' + String(decision.reason || 'unknown') + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'discovery_due=' + String(decision.discoveryDue) + '\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'discovery_reason=' + String(decision.discoveryReason || 'unknown') + '\n');
  }
  console.log('FILO_EXTERNAL_INGEST_DUE ' + JSON.stringify({
    ...decision,
    checkedAt: now.toISOString(),
    scanIntervalMs: EXTERNAL_SCAN_INTERVAL_MS,
    globalDiscoveryIntervalMs: GLOBAL_DISCOVERY_INTERVAL_MS,
    minPublicationGapMs: EXTERNAL_PUBLICATION_MIN_GAP_MS,
    rollingDailyPublicationCap: null
  }));
}

if (require.main === module) main();

module.exports = {
  EXTERNAL_SCAN_INTERVAL_MS,
  GLOBAL_DISCOVERY_INTERVAL_MS,
  EXTERNAL_PUBLICATION_MIN_GAP_MS,
  evaluateExternalIngestDue
};
