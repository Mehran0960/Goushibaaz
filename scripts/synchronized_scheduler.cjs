'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATE_DIR = '.scheduler-state';
const STATE_PATH = path.join(STATE_DIR, 'state.json');
// Dispatch one shared preparation run; its completion fans the same artifact out to five independent destination workflows.
const ACTIVE_PLATFORMS = [
  { key: 'shared', workflow: 'prepare-shared-video.yml', stateFile: 'state/shared-publications.json' }
];
// Three established destination workflows are always budgeted; Eitaa/Jetra consume capacity only when configured.
const OPTIONAL_DESTINATION_RESERVE =
  (process.env.EITAA_DESTINATION_CONFIGURED === 'true' ? 1 : 0) +
  (process.env.JETRA_DESTINATION_CONFIGURED === 'true' ? 1 : 0);
const FUTURE_PLATFORM_RESERVE = 3 + OPTIONAL_DESTINATION_RESERVE;
const MAX_DESTINATION_STARTS_PER_UTC_DAY = 1200;
const INTERVALS = [5, 8, 10, 15, 20, 25, 30, 40, 50, 60, 90, 120, 180, 240, 360, 480, 720, 960, 1200, 1440];
const MIN_DISPATCH_INTERVAL_MINUTES = 40;
const MAX_DISPATCH_INTERVAL_MINUTES = 40;
const API_VERSION = '2022-11-28';
const TOKEN = process.env.GH_TOKEN;
const CURRENT_REPO = process.env.GITHUB_REPOSITORY;
const OTHER_PUBLIC_REPOS = ['Mehran0960/ai_news_bot', 'Mehran0960/TrendsUpLoader'];
const RECENT_WINDOW_MS = 60 * 60 * 1000;
const OUTCOME_FRESH_MS = 2 * 60 * 60 * 1000;
const KNOWN_ELIGIBLE = new Set([
  'candidate_ready', 'published', 'submitted_pending_approval', 'submit_result_unconfirmed',
  'submitted_unconfirmed', 'upload_failed_retryable', 'dry_run_ready_no_post_sent'
]);

const output = (key, value) => fs.appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + String(value) + '\n');
const log = (event, details = {}) => console.log(event, JSON.stringify(details));
const iso = value => new Date(value).toISOString();

function utcDay(ms) { return new Date(ms).toISOString().slice(0, 10); }

function nextUtcMidnight(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 2, 0);
}

function freshState(now) {
  return {
    schema: 3,
    utcDay: utcDay(now),
    daily: { total: 0, shared: 0 },
    lastIntervalMinutes: null,
    lastDispatchAt: null,
    nextDueAt: null,
    pendingDestinations: [],
    lastDecision: 'initialized'
  };
}

function clampLegacyNextDueAt(state, now) {
  const dueAt = Date.parse(state && state.nextDueAt || '');
  const lastDispatchAt = Date.parse(state && state.lastDispatchAt || '');
  if (!Number.isFinite(dueAt) && !Number.isFinite(lastDispatchAt)) return false;
  const anchor = Number.isFinite(lastDispatchAt) ? lastDispatchAt : now;
  const minimumDueAt = anchor + MIN_DISPATCH_INTERVAL_MINUTES * 60000;
  if (Number.isFinite(dueAt) && dueAt >= minimumDueAt) return false;
  state.nextDueAt = iso(minimumDueAt);
  state.lastIntervalMinutes = MIN_DISPATCH_INTERVAL_MINUTES;
  state.lastDecision = 'raised_legacy_next_due_to_minimum_interval';
  return true;
}

function normalizeState(state, now) {
  if (!state || state.schema !== 3) {
    const priorDue = state && state.nextDueAt;
    const priorInterval = state && state.lastIntervalMinutes;
    state = freshState(now);
    state.nextDueAt = priorDue || null;
    state.lastIntervalMinutes = Number.isFinite(Number(priorInterval)) ? Number(priorInterval) : null;
    state.lastDecision = 'migrated_to_synchronized_cadence';
  }
  if (!state.daily || typeof state.daily !== 'object') state.daily = { total: 0 };
  const cleanCount = value => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  };
  state.daily.total = cleanCount(state.daily.total);
  for (const p of ACTIVE_PLATFORMS) state.daily[p.key] = cleanCount(state.daily[p.key]);
  if (state.utcDay !== utcDay(now)) {
    state.utcDay = utcDay(now);
    state.daily = { total: 0 };
    for (const p of ACTIVE_PLATFORMS) state.daily[p.key] = 0;
    state.pendingDestinations = [];
    state.lastDecision = 'daily_counters_reset';
  }
  if (!Array.isArray(state.pendingDestinations)) state.pendingDestinations = [];
  state.pendingDestinations = [...new Set(state.pendingDestinations)].filter(
    key => ACTIVE_PLATFORMS.some(p => p.key === key)
  );
  if (![...INTERVALS, null].includes(state.lastIntervalMinutes)) state.lastIntervalMinutes = null;
  return state;
}

async function api(url, options = {}) {
  if (!TOKEN) throw new Error('GITHUB_TOKEN_unavailable');
  return fetch(url, {
    ...options,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: 'Bearer ' + TOKEN,
      'x-github-api-version': API_VERSION,
      'user-agent': 'GoushibaazSynchronizedPublisherScheduler/1.0',
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(15000)
  });
}

async function publicRuns(repo) {
  const response = await fetch('https://api.github.com/repos/' + repo + '/actions/runs?per_page=100', {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'GoushibaazSynchronizedPublisherScheduler/1.0' },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return { ok: false, status: response.status, runs: [] };
  const payload = await response.json();
  return { ok: true, status: response.status, runs: payload.workflow_runs || [] };
}

async function readOutcome(file) {
  try {
    const response = await api('https://api.github.com/repos/' + CURRENT_REPO + '/contents/' + file + '?ref=main');
    if (!response.ok) return null;
    const payload = await response.json();
    if (!payload.content) return null;
    const state = JSON.parse(Buffer.from(payload.content, 'base64').toString('utf8'));
    return state.lastOutcome && typeof state.lastOutcome === 'object' ? state.lastOutcome : null;
  } catch {
    return null;
  }
}

function outcomeFresh(outcome, now) {
  const age = outcome && Date.parse(outcome.checkedAt);
  return Number.isFinite(age) && age <= now && now - age <= OUTCOME_FRESH_MS;
}

function intervalForPressure({ accountActive, recentRuns, remaining, outcomes, budgetedPlatforms }) {
  let floor = 5;
  // Conservative estimate against the lowest standard GitHub-hosted runner concurrency tier.
  const projectedConcurrency = accountActive + ACTIVE_PLATFORMS.length + FUTURE_PLATFORM_RESERVE;
  if (projectedConcurrency >= 20) floor = Math.max(floor, 90);
  else if (projectedConcurrency >= 17) floor = Math.max(floor, 50);
  else if (projectedConcurrency >= 14) floor = Math.max(floor, 30);
  else if (projectedConcurrency >= 11) floor = Math.max(floor, 20);
  else if (projectedConcurrency >= 8) floor = Math.max(floor, 10);

  // Recent runs are a pressure signal, not a claim about exact billing or remaining minutes.
  if (recentRuns >= 400) floor = Math.max(floor, 90);
  else if (recentRuns >= 300) floor = Math.max(floor, 50);
  else if (recentRuns >= 200) floor = Math.max(floor, 30);
  else if (recentRuns >= 140) floor = Math.max(floor, 20);
  else if (recentRuns >= 100) floor = Math.max(floor, 10);

  // GITHUB_TOKEN's actual response headers are authoritative for this repository's API quota.
  if (remaining !== null) {
    if (remaining <= 25) floor = Math.max(floor, 1440);
    else if (remaining <= 75) floor = Math.max(floor, 120);
    else if (remaining <= 150) floor = Math.max(floor, 90);
    else if (remaining <= 250) floor = Math.max(floor, 60);
    else if (remaining <= 400) floor = Math.max(floor, 40);
    else if (remaining <= 600) floor = Math.max(floor, 20);
  }

  const fresh = outcomes.filter(x => outcomeFresh(x, Date.now()));
  const noCandidates = fresh.filter(x => x.status === 'no_eligible_candidate').length;
  if (noCandidates >= ACTIVE_PLATFORMS.length) floor = Math.max(floor, 15);
  else if (noCandidates > 0) floor = Math.max(floor, 10);

  // The daily cap includes all five destination slots in its forecast.
  const effectiveFloor = Math.max(floor, MIN_DISPATCH_INTERVAL_MINUTES);
  const choices = INTERVALS.filter(n =>
    n >= effectiveFloor &&
    n <= MAX_DISPATCH_INTERVAL_MINUTES &&
    budgetedPlatforms * Math.ceil(1440 / n) <= MAX_DESTINATION_STARTS_PER_UTC_DAY
  );
  // Publication spacing has priority over the adaptive pressure estimate.
  // If pressure would demand a longer pause, keep retrying within this capped window.
  const selected = choices[0] || MAX_DISPATCH_INTERVAL_MINUTES;
  return {
    selected,
    floor,
    projectedStartsAtSelected: budgetedPlatforms * Math.ceil(1440 / selected)
  };
}

async function persist(state, changed) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
  output('state_changed', changed ? 'true' : 'false');
}

async function dispatchOne(platform) {
  try {
    const response = await api('https://api.github.com/repos/' + CURRENT_REPO + '/actions/workflows/' + platform.workflow + '/dispatches', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ref: 'main' })
    });
    if (response.status === 204) return { key: platform.key, workflow: platform.workflow, ok: true, status: 204 };
    const body = (await response.text()).slice(0, 350);
    return {
      key: platform.key, workflow: platform.workflow, ok: false, status: response.status, error: body,
      remaining: response.headers.get('x-ratelimit-remaining'), reset: response.headers.get('x-ratelimit-reset')
    };
  } catch (error) {
    return { key: platform.key, workflow: platform.workflow, ok: false, status: 0,
      error: String(error && error.message || error).slice(0, 250) };
  }
}

async function readOnlyDiagnostics(now) {
  const runsResponse = await api('https://api.github.com/repos/' + CURRENT_REPO + '/actions/runs?per_page=100');
  const remainingHeader = runsResponse.headers.get('x-ratelimit-remaining');
  const remaining = remainingHeader === null ? null : Number(remainingHeader);
  if (!runsResponse.ok) {
    log('SCHEDULER_DRY_RUN_FAILED', { phase: 'current_repo_runs', status: runsResponse.status, remaining });
    return;
  }
  const currentPayload = await runsResponse.json();
  const currentRuns = currentPayload.workflow_runs || [];
  const externalResults = await Promise.all(OTHER_PUBLIC_REPOS.map(publicRuns));
  const externalComplete = externalResults.every(x => x.ok);
  const allObservedRuns = [...currentRuns, ...externalResults.flatMap(x => x.runs)];
  const observedActive = allObservedRuns.filter(run => ['queued', 'in_progress'].includes(run.status)).length;
  const observedRecentRuns = allObservedRuns.filter(run => {
    const created = Date.parse(run.created_at || '');
    return Number.isFinite(created) && created >= now - RECENT_WINDOW_MS;
  }).length;
  const accountActive = observedActive + (externalComplete ? 0 : 6);
  const recentRuns = observedRecentRuns + (externalComplete ? 0 : 30);
  const outcomeResults = await Promise.all(ACTIVE_PLATFORMS.map(p => readOutcome(p.stateFile)));
  const cadence = intervalForPressure({
    accountActive,
    recentRuns,
    remaining: Number.isFinite(remaining) ? remaining : null,
    outcomes: outcomeResults.filter(Boolean),
    budgetedPlatforms: ACTIVE_PLATFORMS.length + FUTURE_PLATFORM_RESERVE
  });
  const observedPublisherPaths = new Set([
    '.github/workflows/prepare-shared-video.yml',
    '.github/workflows/publish-shared-video-to-rubika.yml',
    '.github/workflows/publish-shared-video-to-bale.yml',
    '.github/workflows/publish-shared-video-to-telegram.yml',
    '.github/workflows/publish-shared-video-to-eitaa.yml',
    '.github/workflows/publish-shared-video-to-jetra.yml'
  ]);
  const publishersActive = currentRuns.filter(run => observedPublisherPaths.has(run.path) &&
    ['queued', 'in_progress'].includes(run.status));
  log('SCHEDULER_READ_ONLY_DIAGNOSTICS', {
    dispatchPerformed: false,
    activePublisherRuns: publishersActive.map(run => ({ id: run.id, path: run.path, status: run.status })),
    accountLoad: { activeRuns: accountActive, recentRunsLastHour: recentRuns, externalMetricsComplete: externalComplete },
    apiQuota: { remaining, limit: runsResponse.headers.get('x-ratelimit-limit'), reset: runsResponse.headers.get('x-ratelimit-reset') },
    availabilityOutcomes: outcomeResults.map((outcome, i) => ({
      platform: ACTIVE_PLATFORMS[i].key,
      status: outcome && outcome.status || 'unknown',
      checkedAt: outcome && outcome.checkedAt || null
    })),
    chosenIntervalMinutes: Math.min(
      MAX_DISPATCH_INTERVAL_MINUTES,
      Math.max(cadence.selected, externalComplete ? MIN_DISPATCH_INTERVAL_MINUTES : 15)
    ),
    dailyStartCap: MAX_DESTINATION_STARTS_PER_UTC_DAY,
    budgetedPlatformsIncludingFutureReserve: ACTIVE_PLATFORMS.length + FUTURE_PLATFORM_RESERVE,
    projectedDailyStartsAtSelectedInterval: cadence.projectedStartsAtSelected
  });
}

async function main() {
  const now = Date.now();
  const eventName = process.env.GITHUB_EVENT_NAME || 'unknown';
  // Scheduled, manual and narrowly path-filtered code-push events all perform one bounded tick.
  // The workflow only listens to pushes touching this scheduler or its own workflow file.
  if (!['schedule', 'workflow_dispatch', 'push'].includes(eventName)) {
    await readOnlyDiagnostics(now);
    output('state_changed', 'false');
    log('SCHEDULER_NOOP', { reason: 'unsupported event; no platforms were dispatched', eventName });
    return;
  }
  log('SCHEDULER_TRIGGER', { eventName, mode: 'one_bounded_tick' });
  fs.mkdirSync(STATE_DIR, { recursive: true });
  let state;
  try { state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch { state = freshState(now); }
  const oldDay = state.utcDay;
  state = normalizeState(state, now);
  const legacyDueClamped = clampLegacyNextDueAt(state, now);
  let changed = oldDay !== state.utcDay || !fs.existsSync(STATE_PATH) || legacyDueClamped;

  if (state.nextDueAt && Number.isFinite(Date.parse(state.nextDueAt)) && now < Date.parse(state.nextDueAt)) {
    log('SCHEDULER_NOT_DUE', { now: iso(now), nextDueAt: state.nextDueAt, daily: state.daily });
    if (changed) await persist(state, true); else output('state_changed', 'false');
    return;
  }

  const budgetedPlatforms = ACTIVE_PLATFORMS.length + FUTURE_PLATFORM_RESERVE;
  if (state.daily.total >= MAX_DESTINATION_STARTS_PER_UTC_DAY && state.pendingDestinations.length === 0) {
    state.nextDueAt = iso(nextUtcMidnight(now));
    state.lastDecision = 'daily_destination_start_cap_reached';
    await persist(state, true);
    log('SCHEDULER_DAILY_CAP', { cap: MAX_DESTINATION_STARTS_PER_UTC_DAY, daily: state.daily, nextDueAt: state.nextDueAt });
    return;
  }

  const runsResponse = await api('https://api.github.com/repos/' + CURRENT_REPO + '/actions/runs?per_page=100');
  const remainingHeader = runsResponse.headers.get('x-ratelimit-remaining');
  const remaining = remainingHeader === null ? null : Number(remainingHeader);
  if (!runsResponse.ok) {
    const retrySeconds = Number(runsResponse.headers.get('retry-after') || 0);
    const resetSeconds = Number(runsResponse.headers.get('x-ratelimit-reset') || 0);
    const waitMs = retrySeconds > 0 ? retrySeconds * 1000 + 15000
      : resetSeconds * 1000 > now ? resetSeconds * 1000 - now + 30000 : 27 * 60000;
    state.nextDueAt = iso(now + Math.min(
      MAX_DISPATCH_INTERVAL_MINUTES * 60000,
      Math.max(5 * 60000, waitMs)
    ));
    state.lastDecision = 'github_run_status_api_blocked_' + runsResponse.status;
    await persist(state, true);
    log('SCHEDULER_GITHUB_API_BLOCKED', { status: runsResponse.status, remaining, nextDueAt: state.nextDueAt });
    return;
  }
  const currentPayload = await runsResponse.json();
  const currentRuns = currentPayload.workflow_runs || [];
  // Only an in-flight preparation blocks the next candidate. Destination runs are isolated;
  // slow Telegram/Bale/Rubika/Eitaa/Jetra delivery must never freeze fresh discovery slots.
  const publisherPathSet = new Set([
    '.github/workflows/prepare-shared-video.yml'
  ]);
  const activePublishers = currentRuns.filter(run => publisherPathSet.has(run.path) && ['queued', 'in_progress'].includes(run.status));
  if (activePublishers.length) {
    state.nextDueAt = iso(now + 5 * 60000);
    state.lastDecision = 'wait_for_previous_synchronized_publishers';
    await persist(state, true);
    log('SCHEDULER_DEFER_ACTIVE_PUBLISHER', {
      active: activePublishers.map(run => ({ path: run.path, status: run.status, id: run.id })),
      nextDueAt: state.nextDueAt
    });
    return;
  }

  // Include current activity from the user's other public publishing repositories in capacity decisions.
  const externalResults = await Promise.all(OTHER_PUBLIC_REPOS.map(publicRuns));
  const externalComplete = externalResults.every(x => x.ok);
  const allObservedRuns = [...currentRuns, ...externalResults.flatMap(x => x.runs)];
  // If an external public Actions endpoint is rate-limited, reserve extra headroom instead of treating its load as zero.
  const observedActive = allObservedRuns.filter(run => ['queued', 'in_progress'].includes(run.status)).length;
  const observedRecentRuns = allObservedRuns.filter(run => {
    const created = Date.parse(run.created_at || '');
    return Number.isFinite(created) && created >= now - RECENT_WINDOW_MS;
  }).length;
  const accountActive = observedActive + (externalComplete ? 0 : 6);
  const recentRuns = observedRecentRuns + (externalComplete ? 0 : 30);

  const outcomeResults = await Promise.all(ACTIVE_PLATFORMS.map(p => readOutcome(p.stateFile)));
  const cadence = intervalForPressure({
    accountActive,
    recentRuns,
    remaining: Number.isFinite(remaining) ? remaining : null,
    outcomes: outcomeResults.filter(Boolean),
    budgetedPlatforms
  });
  let selectedInterval = cadence.selected;
  if (!externalComplete) selectedInterval = Math.min(
    MAX_DISPATCH_INTERVAL_MINUTES,
    Math.max(selectedInterval, MIN_DISPATCH_INTERVAL_MINUTES)
  );

  const planned = state.pendingDestinations.length
    ? ACTIVE_PLATFORMS.filter(p => state.pendingDestinations.includes(p.key))
    : ACTIVE_PLATFORMS;
  // Avoid crowding the lowest standard hosted-runner concurrency tier; if capacity is tight, skip every platform together.
  const projectedConcurrency = accountActive + planned.length + FUTURE_PLATFORM_RESERVE;
  if (projectedConcurrency >= 20) {
    state.nextDueAt = iso(now + selectedInterval * 60000);
    state.lastIntervalMinutes = selectedInterval;
    state.lastDecision = 'deferred_for_account_runner_capacity';
    await persist(state, true);
    log('SCHEDULER_DEFER_ACCOUNT_CAPACITY', {
      accountActive,
      planned: planned.map(p => p.key),
      reserveForFuturePlatforms: FUTURE_PLATFORM_RESERVE,
      selectedInterval,
      nextDueAt: state.nextDueAt
    });
    return;
  }

  if (state.daily.total + planned.length > MAX_DESTINATION_STARTS_PER_UTC_DAY) {
    state.nextDueAt = iso(nextUtcMidnight(now));
    state.lastDecision = 'daily_start_cap_would_be_exceeded';
    await persist(state, true);
    log('SCHEDULER_DAILY_CAP', { cap: MAX_DESTINATION_STARTS_PER_UTC_DAY, daily: state.daily, planned: planned.map(p => p.key) });
    return;
  }

  // These REST dispatches are deliberately launched together for a synchronized publication slot.
  const dispatches = await Promise.all(planned.map(dispatchOne));
  const accepted = dispatches.filter(x => x.ok);
  const failed = dispatches.filter(x => !x.ok);
  for (const item of accepted) {
    state.daily.total += 1;
    state.daily[item.key] = Number(state.daily[item.key] || 0) + 1;
  }
  state.pendingDestinations = failed.map(x => x.key);
  state.lastDispatchAt = iso(now);
  state.lastIntervalMinutes = selectedInterval;
  state.nextDueAt = iso(now + selectedInterval * 60000);
  state.lastDecision = failed.length ? 'partial_synchronized_dispatch_retry_pending' : 'synchronized_dispatch_accepted';
  await persist(state, true);
  log('SCHEDULER_SYNCHRONIZED_DISPATCH', {
    platformCount: ACTIVE_PLATFORMS.length,
    attemptedTogether: planned.map(p => p.key),
    accepted,
    failed,
    nextIntervalMinutes: selectedInterval,
    nextDueAt: state.nextDueAt,
    accountLoad: { activeRuns: accountActive, recentRunsLastHour: recentRuns, externalMetricsComplete: externalComplete },
    apiQuota: { remaining, limit: runsResponse.headers.get('x-ratelimit-limit'), reset: runsResponse.headers.get('x-ratelimit-reset') },
    availabilityOutcomes: outcomeResults.map((outcome, i) => ({
      platform: ACTIVE_PLATFORMS[i].key,
      status: outcome && outcome.status || 'unknown',
      checkedAt: outcome && outcome.checkedAt || null
    })),
    daily: state.daily,
    dailyStartCap: MAX_DESTINATION_STARTS_PER_UTC_DAY,
    budgetedPlatformsIncludingFutureReserve: budgetedPlatforms,
    projectedDailyStartsAtSelectedInterval: cadence.projectedStartsAtSelected
  });
  if (failed.length) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(async error => {
    console.error('SCHEDULER_ERROR', String(error && error.message || error).slice(0, 400));
    output('state_changed', 'false');
    process.exitCode = 1;
  });
}

module.exports = {
  intervalForPressure,
  clampLegacyNextDueAt,
  MIN_DISPATCH_INTERVAL_MINUTES,
  MAX_DISPATCH_INTERVAL_MINUTES
};
