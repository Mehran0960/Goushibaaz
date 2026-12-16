'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LICENSED_UPLOAD_INTERVAL_MS = 15 * 60 * 1000;
const SCHEDULE_STATE_PATH = path.join('state', 'filo-licensed-upload-schedule.json');

function evaluateLicensedUploadDispatch({
  scheduleState = {},
  now = Date.now(),
  intervalMs = LICENSED_UPLOAD_INTERVAL_MS
} = {}) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const safeInterval = Math.max(60_000, Number(intervalMs) || LICENSED_UPLOAD_INTERVAL_MS);
  const lastStartedAt = Date.parse(scheduleState.lastStartedAt || '');

  if (Number.isFinite(lastStartedAt) && lastStartedAt > nowMs) {
    return {
      due: false,
      reason: 'licensed_upload_schedule_timestamp_in_future',
      lastStartedAt: new Date(lastStartedAt).toISOString(),
      nextDueAt: null
    };
  }

  if (Number.isFinite(lastStartedAt) && nowMs - lastStartedAt < safeInterval) {
    return {
      due: false,
      reason: 'licensed_upload_interval_not_elapsed',
      lastStartedAt: new Date(lastStartedAt).toISOString(),
      nextDueAt: new Date(lastStartedAt + safeInterval).toISOString()
    };
  }

  return {
    due: true,
    reason: Number.isFinite(lastStartedAt) ? 'independent_licensed_upload_slot_open' : 'first_licensed_upload_slot',
    lastStartedAt: Number.isFinite(lastStartedAt) ? new Date(lastStartedAt).toISOString() : null,
    nextDueAt: new Date(nowMs + safeInterval).toISOString()
  };
}

function main() {
  const now = new Date();
  let scheduleState = {};
  try {
    scheduleState = JSON.parse(fs.readFileSync(SCHEDULE_STATE_PATH, 'utf8'));
  } catch {}

  const decision = evaluateLicensedUploadDispatch({
    scheduleState,
    now: now.getTime()
  });

  if (decision.due) {
    fs.mkdirSync(path.dirname(SCHEDULE_STATE_PATH), { recursive: true });
    fs.writeFileSync(SCHEDULE_STATE_PATH, JSON.stringify({
      schemaVersion: 1,
      lastStartedAt: now.toISOString(),
      intervalMs: LICENSED_UPLOAD_INTERVAL_MS,
      trigger: 'independent_15_minute_licensed_fresh_upload'
    }, null, 2) + '\n', 'utf8');
  }

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT,
      'due=' + String(decision.due) + '\n' +
      'reason=' + String(decision.reason || 'unknown') + '\n');
  }

  console.log('FILO_LICENSED_UPLOAD_DISPATCH ' + JSON.stringify({
    ...decision,
    checkedAt: now.toISOString(),
    intervalMs: LICENSED_UPLOAD_INTERVAL_MS,
    dailyCap: null,
    source: 'rights-cleared-licensed-file-ingestion'
  }));
}

if (require.main === module) main();

module.exports = {
  LICENSED_UPLOAD_INTERVAL_MS,
  SCHEDULE_STATE_PATH,
  evaluateLicensedUploadDispatch
};
