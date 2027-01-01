'use strict';

const WORKFLOW_FILE = 'filo-native-republish.yml';
const DEFAULT_MINIMUM_INTERVAL_MS = 4 * 60 * 1000;
// Match the playlist safety guard: a queued run older than the 60-minute job timeout
// plus recovery margin is treated as an abandoned GitHub queue entry, not active work.
const DEFAULT_STALE_QUEUED_RUN_MS = 2 * 60 * 60 * 1000;

function evaluateWatchdogDecision({
  workflowRuns = [],
  nowMs = Date.now(),
  minimumIntervalMs = DEFAULT_MINIMUM_INTERVAL_MS,
  staleQueuedRunMs = DEFAULT_STALE_QUEUED_RUN_MS
} = {}) {
  const runs = Array.isArray(workflowRuns) ? workflowRuns : [];
  // The PR trigger runs validation only; its publisher job is explicitly skipped.
  // Exclude PR runs from both active-run locking and last-cycle timing, otherwise a
  // long CI checkout/test can block or postpone the real scheduled publisher.
  const publisherRuns = runs.filter(run => run && run.event !== 'pull_request');
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const staleQueuedAfterMs = Math.max(
    60 * 1000,
    Number(staleQueuedRunMs) || DEFAULT_STALE_QUEUED_RUN_MS
  );
  const activeRuns = [];
  const ignoredStaleQueuedRunIds = [];

  for (const run of publisherRuns) {
    if (!run) continue;
    const status = String(run.status || '');
    if (status === 'in_progress') {
      activeRuns.push(run);
      continue;
    }
    if (status !== 'queued') continue;

    const createdAt = Date.parse(run.created_at || '');
    // Missing or future timestamps remain blocking: fail closed rather than risk
    // starting another publisher when GitHub's queue state is ambiguous.
    if (!Number.isFinite(createdAt) || createdAt > now) {
      activeRuns.push(run);
      continue;
    }

    const ageMs = now - createdAt;
    if (ageMs <= staleQueuedAfterMs) {
      activeRuns.push(run);
    } else if (run.id !== undefined) {
      ignoredStaleQueuedRunIds.push(run.id);
    }
  }

  if (activeRuns.length) {
    return {
      shouldDispatch: false,
      reason: 'native_run_already_active',
      activeRunIds: activeRuns.map(run => run.id).filter(value => value !== undefined),
      ignoredStaleQueuedRunIds
    };
  }

  const latestRun = publisherRuns
    .filter(run => run && Number.isFinite(Date.parse(run.created_at || '')))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] || null;
  const latestStartedAt = latestRun ? Date.parse(latestRun.created_at) : null;
  const elapsedMs = latestStartedAt === null ? null : now - latestStartedAt;
  const minInterval = Math.max(0, Number(minimumIntervalMs) || 0);

  if (elapsedMs !== null && elapsedMs < minInterval) {
    return {
      shouldDispatch: false,
      reason: 'native_cycle_started_recently',
      latestRunId: latestRun.id ?? null,
      elapsedMs,
      minimumIntervalMs: minInterval,
      ignoredStaleQueuedRunIds
    };
  }

  return {
    shouldDispatch: true,
    reason: latestRun ? 'native_cycle_is_overdue' : 'no_native_run_found',
    latestRunId: latestRun ? latestRun.id ?? null : null,
    elapsedMs,
    minimumIntervalMs: minInterval,
    ignoredStaleQueuedRunIds
  };
}

async function githubRequest(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: 'Bearer ' + token,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'GoushibaazFiloNativeWatchdog/1.0',
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(15000)
  });
  const bodyText = await response.text();
  let body = null;
  if (bodyText) {
    try { body = JSON.parse(bodyText); } catch { body = { message: bodyText.slice(0, 500) }; }
  }
  return { response, body };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  const apiBase = String(process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');

  if (!token) throw new Error('GITHUB_TOKEN_unavailable');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository || '')) {
    throw new Error('GITHUB_REPOSITORY_invalid');
  }

  const runsUrl = apiBase + '/repos/' + repository +
    '/actions/workflows/' + WORKFLOW_FILE + '/runs?per_page=20';
  const runsResult = await githubRequest(runsUrl, token);
  if (!runsResult.response.ok || !runsResult.body || !Array.isArray(runsResult.body.workflow_runs)) {
    throw new Error('native_workflow_runs_api_failed:' + runsResult.response.status);
  }

  const decision = evaluateWatchdogDecision({
    workflowRuns: runsResult.body.workflow_runs,
    nowMs: Date.now()
  });
  console.log('FILO_NATIVE_WATCHDOG_PREFLIGHT ' + JSON.stringify(decision));
  if (!decision.shouldDispatch) {
    console.log('FILO_NATIVE_WATCHDOG_SKIPPED ' + decision.reason);
    return;
  }

  const dispatchUrl = apiBase + '/repos/' + repository +
    '/actions/workflows/' + WORKFLOW_FILE + '/dispatches';
  const dispatch = await githubRequest(dispatchUrl, token, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main' })
  });
  if (dispatch.response.status !== 204) {
    throw new Error('native_workflow_dispatch_failed:' + dispatch.response.status +
      ':' + String(dispatch.body && dispatch.body.message || '').slice(0, 300));
  }
  console.log('FILO_NATIVE_WATCHDOG_DISPATCHED ' + JSON.stringify({
    workflow: WORKFLOW_FILE,
    ref: 'main',
    reason: decision.reason,
    latestRunId: decision.latestRunId
  }));
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_NATIVE_WATCHDOG_ERROR ' + String(error && error.message || error).slice(0, 500));
    process.exitCode = 1;
  });
}

module.exports = {
  WORKFLOW_FILE,
  DEFAULT_MINIMUM_INTERVAL_MS,
  DEFAULT_STALE_QUEUED_RUN_MS,
  evaluateWatchdogDecision
};
