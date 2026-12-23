'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  isBlockingPublisherRun,
  getPublicationWindowState
} = require('./filo_playlist_assigner.cjs');

const STATE_PATH = path.join(__dirname, '..', 'state', 'filo-playlist-assignments.json');
const MAX_RESUME_WAIT_MS = 90 * 1000;
const RESUME_GRACE_MS = 1500;
const POLL_INTERVAL_MS = 5000;

function readState(filePath = STATE_PATH) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function planNextBatch(state, publicationWindow = null, nowMs = Date.now()) {
  const lastRun = state && state.lastRun;
  if (!lastRun) return { dispatch: false, reason: 'no_run_state' };
  const queuedAfter = Math.max(0, Number(lastRun.queuedAfter) || 0);
  if (!queuedAfter) return { dispatch: false, reason: 'queue_empty' };

  if (lastRun.result === 'processed_videos') {
    if (publicationWindow && publicationWindow.pause) {
      if (!Number.isFinite(Date.parse(publicationWindow.nextAllowedAt || ''))) {
        return { dispatch: false, reason: 'publication_schedule_unknown' };
      }
      return {
        dispatch: true,
        reason: 'publication_due_approaching',
        resumeAt: publicationWindow.nextAllowedAt
      };
    }
    return { dispatch: true, reason: 'batch_remaining', resumeAt: null };
  }

  if (lastRun.result === 'paused_publication_due') {
    const resumeAt = lastRun.resumeAt ||
      (lastRun.publicationWindow && lastRun.publicationWindow.nextAllowedAt) || null;
    if (!Number.isFinite(Date.parse(resumeAt || ''))) {
      return { dispatch: false, reason: 'publication_resume_time_missing' };
    }
    return { dispatch: true, reason: 'publication_due_passed', resumeAt };
  }

  return { dispatch: false, reason: 'run_did_not_finish_a_batch' };
}

async function sleep(ms) {
  await new Promise(resolve => setTimeout(resolve, ms));
}

async function waitUntilResumeAt(resumeAt, {
  now = () => Date.now(),
  sleepImpl = sleep,
  maxWaitMs = MAX_RESUME_WAIT_MS
} = {}) {
  const targetMs = Date.parse(resumeAt || '');
  if (!Number.isFinite(targetMs)) return { waited: false, reason: 'resume_time_invalid' };
  const waitMs = Math.max(0, targetMs + RESUME_GRACE_MS - now());
  if (waitMs > maxWaitMs) {
    return { waited: false, reason: 'resume_time_outside_short_wait_window', waitMs };
  }
  while (now() < targetMs + RESUME_GRACE_MS) {
    const remaining = targetMs + RESUME_GRACE_MS - now();
    await sleepImpl(Math.min(POLL_INTERVAL_MS, Math.max(1, remaining)));
  }
  return { waited: true, reason: 'publication_window_passed', waitMs };
}

async function getActivePublisherRuns({ fetchImpl = fetch, repository, token, nowMs = Date.now() }) {
  const active = [];
  for (const status of ['queued', 'in_progress']) {
    const url = 'https://api.github.com/repos/' + repository +
      '/actions/workflows/filo-native-republish.yml/runs?status=' + status + '&per_page=100';
    const response = await fetchImpl(url, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });
    if (!response.ok) throw new Error('github_publisher_activity_http_' + response.status);
    const body = await response.json();
    for (const run of body.workflow_runs || []) {
      if (run && isBlockingPublisherRun(run, nowMs)) {
        active.push({ id: run.id, status: run.status, createdAt: run.created_at || null });
      }
    }
  }
  return active;
}

async function dispatchNextBatch({
  statePath = STATE_PATH,
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
  fetchImpl = fetch,
  now = () => Date.now(),
  sleepImpl = sleep
} = {}) {
  const state = readState(statePath);
  const lastRun = state.lastRun;
  const publicationWindow = lastRun && lastRun.result === 'processed_videos'
    ? getPublicationWindowState({ now: now() })
    : null;
  const plan = planNextBatch(state, publicationWindow, now());
  if (!plan.dispatch) {
    const result = { dispatched: false, reason: plan.reason, queuedAfter: Number(lastRun && lastRun.queuedAfter) || 0 };
    console.log('FILO_PLAYLIST_BATCH_CHAIN ' + JSON.stringify(result));
    return result;
  }

  if (plan.resumeAt) {
    const waited = await waitUntilResumeAt(plan.resumeAt, { now, sleepImpl });
    if (!waited.waited) {
      const result = { dispatched: false, reason: waited.reason, resumeAt: plan.resumeAt, queuedAfter: lastRun.queuedAfter };
      console.log('FILO_PLAYLIST_BATCH_CHAIN ' + JSON.stringify(result));
      return result;
    }
  }

  if (!repository || !token) throw new Error('playlist_batch_dispatch_credentials_missing');
  const activePublisherRuns = await getActivePublisherRuns({
    fetchImpl, repository, token, nowMs: now()
  });
  if (activePublisherRuns.length) {
    const result = {
      dispatched: false,
      reason: 'publisher_active',
      activePublisherRuns,
      queuedAfter: lastRun.queuedAfter
    };
    console.log('FILO_PLAYLIST_BATCH_CHAIN ' + JSON.stringify(result));
    return result;
  }

  const url = 'https://api.github.com/repos/' + repository +
    '/actions/workflows/filo-playlist-assigner.yml/dispatches';
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ ref: 'main', inputs: { mode: 'run' } })
  });
  if (!response.ok) throw new Error('github_playlist_workflow_dispatch_http_' + response.status);
  const result = {
    dispatched: true,
    reason: plan.reason,
    resumeAt: plan.resumeAt || null,
    queuedAfter: lastRun.queuedAfter
  };
  console.log('FILO_PLAYLIST_BATCH_CHAIN ' + JSON.stringify(result));
  return result;
}

if (require.main === module) {
  dispatchNextBatch().catch(error => {
    console.error('FILO_PLAYLIST_BATCH_CHAIN_FATAL', String(error && error.message || error).slice(0, 500));
    process.exitCode = 1;
  });
}

module.exports = {
  MAX_RESUME_WAIT_MS,
  planNextBatch,
  waitUntilResumeAt,
  getActivePublisherRuns,
  dispatchNextBatch
};
