'use strict';

const fs = require('node:fs');

const ALLOWED_REPOSITORY = 'Mehran0960/Goushibaaz';
const PUBLISHER_WORKFLOWS = Object.freeze([
  'filo-native-republish.yml',
  'publish-approved-video-to-filo.yml',
  'filo-playlist-assigner.yml'
]);
const TITLE_WORKFLOW = 'filo-one-video-title-correction.yml';
const MAX_QUEUED_AGE_MS = 2 * 60 * 60 * 1000;

function isBlockingPublisherRun(run, now = Date.now()) {
  if (!run || !['queued', 'in_progress'].includes(run.status)) return false;
  if (run.event === 'pull_request') return false;
  if (run.status === 'in_progress') return true;
  const createdAt = Date.parse(run.created_at || '');
  return !Number.isFinite(createdAt) || createdAt > now ||
    now - createdAt <= MAX_QUEUED_AGE_MS;
}

function hasPendingTitleRun(runs) {
  return (Array.isArray(runs) ? runs : []).some(run =>
    run && ['queued', 'in_progress'].includes(run.status) &&
    run.event !== 'pull_request'
  );
}

function shouldDispatchTitleMaintenance(publisherRuns, titleRuns, now = Date.now()) {
  return !(Array.isArray(publisherRuns) ? publisherRuns : [])
    .some(run => isBlockingPublisherRun(run, now)) &&
    !hasPendingTitleRun(titleRuns);
}

function isPullRequestValidationSource(eventName, payload) {
  return eventName === 'workflow_run' &&
    payload && payload.workflow_run &&
    payload.workflow_run.event === 'pull_request';
}

async function listWorkflowRuns(apiBase, repository, workflow, status, token) {
  const url = apiBase.replace(/\/$/u, '') + '/repos/' + repository +
    '/actions/workflows/' + workflow + '/runs?status=' + status + '&per_page=100';
  const response = await fetch(url, {
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    throw new Error('title_maintenance_coordinator_runs_http_' + response.status +
      '_' + workflow + '_' + status);
  }
  const body = await response.json();
  if (!Array.isArray(body.workflow_runs)) {
    throw new Error('title_maintenance_coordinator_runs_payload_invalid_' + workflow);
  }
  return body.workflow_runs;
}

async function readRuns(apiBase, repository, workflow, token) {
  const [queued, active] = await Promise.all([
    listWorkflowRuns(apiBase, repository, workflow, 'queued', token),
    listWorkflowRuns(apiBase, repository, workflow, 'in_progress', token)
  ]);
  const byId = new Map([...queued, ...active].map(run => [run.id, run]));
  return [...byId.values()];
}

async function dispatchTitleWorkflow(apiBase, repository, token) {
  const url = apiBase.replace(/\/$/u, '') + '/repos/' + repository +
    '/actions/workflows/' + TITLE_WORKFLOW + '/dispatches';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(15000)
  });
  if (response.status !== 204) {
    throw new Error('title_maintenance_coordinator_dispatch_http_' + response.status);
  }
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const token = process.env.GITHUB_TOKEN || '';
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  if (repository !== ALLOWED_REPOSITORY) {
    throw new Error('title_maintenance_coordinator_repository_not_allowlisted');
  }
  if (!token) throw new Error('title_maintenance_coordinator_token_missing');

  let eventPayload = {};
  if (process.env.GITHUB_EVENT_PATH) {
    eventPayload = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  }
  if (isPullRequestValidationSource(process.env.GITHUB_EVENT_NAME, eventPayload)) {
    console.log('FILO_TITLE_MAINTENANCE_COORDINATOR_SKIPPED_PULL_REQUEST_VALIDATION');
    return;
  }

  const publisherRunsByWorkflow = await Promise.all(
    PUBLISHER_WORKFLOWS.map(workflow =>
      readRuns(apiBase, repository, workflow, token).then(runs => ({ workflow, runs }))
    )
  );
  const titleRuns = await readRuns(apiBase, repository, TITLE_WORKFLOW, token);
  const publisherRuns = publisherRunsByWorkflow.flatMap(item => item.runs);
  const blockingPublishers = publisherRuns.filter(run => isBlockingPublisherRun(run));
  if (!shouldDispatchTitleMaintenance(publisherRuns, titleRuns)) {
    console.log('FILO_TITLE_MAINTENANCE_COORDINATOR_DEFERRED ' + JSON.stringify({
      blockingPublisherRuns: blockingPublishers.map(run => ({
        id: run.id,
        status: run.status,
        event: run.event
      })),
      titleMaintenanceAlreadyPending: hasPendingTitleRun(titleRuns),
      nextRetry: 'publisher-completion-event-or-next-five-minute-schedule'
    }));
    return;
  }

  await dispatchTitleWorkflow(apiBase, repository, token);
  console.log('FILO_TITLE_MAINTENANCE_COORDINATOR_DISPATCHED ' + JSON.stringify({
    workflow: TITLE_WORKFLOW,
    ref: 'main',
    queueSource: 'rebuild-from-current-live-account-inventory',
    publisherWorkflowsChecked: PUBLISHER_WORKFLOWS
  }));
}

if (require.main === module) {
  main().catch(error => {
    console.error('FILO_TITLE_MAINTENANCE_COORDINATOR_FATAL',
      String(error && error.message || error).slice(0, 500));
    process.exitCode = 1;
  });
}

module.exports = {
  PUBLISHER_WORKFLOWS,
  TITLE_WORKFLOW,
  isBlockingPublisherRun,
  hasPendingTitleRun,
  shouldDispatchTitleMaintenance,
  isPullRequestValidationSource
};
