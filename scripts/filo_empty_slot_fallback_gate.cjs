'use strict';

const NATIVE_EMPTY_SLOT_STATUSES = new Set([
  'no_candidate_passed_measured_velocity_gate',
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_published_this_cycle'
]);

const EXTERNAL_EMPTY_SLOT_STATUSES = new Set([
  'no_prepared_candidate_including_original_backup',
  'no_eligible_candidate_including_original_backup'
]);

const MAX_EVIDENCE_GAP_MS = 30 * 60 * 1000;

function evaluateEmptySlotFallback({
  nativeReport,
  externalState,
  externalStepOutcome,
  externalDue,
  externalDiscoveryStepOutcome,
  externalDiscoveryDue,
  externalDiscoveryEligibleCandidateCount,
  externalDueReason = '',
  nativeState,
  now = Date.now(),
  maxEvidenceGapMs = MAX_EVIDENCE_GAP_MS
} = {}) {
  const nativeStatus = String(nativeReport && nativeReport.status || '');
  if (!NATIVE_EMPTY_SLOT_STATUSES.has(nativeStatus)) {
    return { eligible: false, reason: 'native_cycle_did_not_confirm_empty_candidate_slot', nativeStatus };
  }

  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const maxGap = Math.max(60_000, Number(maxEvidenceGapMs) || MAX_EVIDENCE_GAP_MS);
  const nativeAt = Date.parse(nativeReport && nativeReport.createdAt || '');
  if (!Number.isFinite(nativeAt) || nativeAt > nowMs + 60_000 || nowMs - nativeAt > maxGap) {
    return { eligible: false, reason: 'native_empty_slot_evidence_missing_or_stale' };
  }

  const quotaRetryAt = Date.parse(
    nativeState && nativeState.accountRepublishQuotaCooldown &&
    nativeState.accountRepublishQuotaCooldown.retryAfterAt || ''
  );
  if (Number.isFinite(quotaRetryAt) && quotaRetryAt > nowMs) {
    return {
      eligible: false,
      reason: 'filo_account_republish_quota_cooldown',
      retryAfterAt: new Date(quotaRetryAt).toISOString()
    };
  }
  if (nativeReport && nativeReport.discovery && nativeReport.discovery.globalGateBlock) {
    return {
      eligible: false,
      reason: 'native_filo_global_publish_gate_active',
      gate: String(nativeReport.discovery.globalGateBlock).slice(0, 180)
    };
  }

  let externalStatus = '';
  let externalAt = Number.NaN;
  let externalEvidenceMode = '';

  if (externalDue === true || externalDue === 'true') {
    if (!['success', 'failure'].includes(String(externalStepOutcome || ''))) {
      return { eligible: false, reason: 'licensed_external_publisher_did_not_run' };
    }
    const outcome = externalState && externalState.lastOutcome || {};
    externalStatus = String(outcome.status || '');
    if (!EXTERNAL_EMPTY_SLOT_STATUSES.has(externalStatus)) {
      return {
        eligible: false,
        reason: 'licensed_external_sources_not_confirmed_empty',
        externalStatus: externalStatus || null
      };
    }
    externalAt = Date.parse(outcome.checkedAt || '');
    externalEvidenceMode = 'licensed_external_publication_attempt';
  } else if (
    externalDiscoveryDue === true || externalDiscoveryDue === 'true'
  ) {
    // Discovery-only runs may be used only when the publication cadence itself
    // is open and the 15-minute licensed scan interval is the sole reason the
    // external publisher did not run. Quota/cooldown/session errors are not empty slots.
    if (String(externalDueReason || '') !== 'external_scan_interval_not_elapsed') {
      return {
        eligible: false,
        reason: 'publication_cadence_or_external_global_gate_blocks_fallback',
        externalDueReason: String(externalDueReason || '') || null
      };
    }
    if (String(externalDiscoveryStepOutcome || '') !== 'success') {
      return { eligible: false, reason: 'licensed_external_read_only_discovery_did_not_complete' };
    }
    const count = Number(externalDiscoveryEligibleCandidateCount);
    const discovery = externalState && externalState.externalDiscovery || {};
    if (!Number.isFinite(count) || count !== 0 ||
        discovery.publicationAttempted !== false) {
      return {
        eligible: false,
        reason: 'licensed_external_read_only_discovery_found_candidates_or_incomplete',
        eligibleCandidateCount: Number.isFinite(count) ? count : null
      };
    }
    externalStatus = 'discovery_only_completed_no_eligible_candidates';
    externalAt = Date.parse(discovery.checkedAt || '');
    externalEvidenceMode = 'licensed_external_read_only_discovery';
  } else if (
    String(externalDueReason || '') === 'external_scan_interval_not_elapsed' &&
    EXTERNAL_EMPTY_SLOT_STATUSES.has(String(externalState && externalState.lastOutcome &&
      externalState.lastOutcome.status || ''))
  ) {
    // A recent external publication scan can remain valid for the 15-minute
    // scan cadence. Reuse it only while fresh and only when no quota/cadence
    // gate is active; this avoids suppressing the one empty-slot retry.
    const outcome = externalState.lastOutcome;
    externalStatus = String(outcome.status || '');
    externalAt = Date.parse(outcome.checkedAt || '');
    externalEvidenceMode = 'recent_persisted_licensed_external_empty_result';
    if (!Number.isFinite(externalAt) || externalAt > nowMs + 60_000 ||
        nowMs - externalAt > 15 * 60 * 1000) {
      return { eligible: false, reason: 'persisted_external_empty_result_stale' };
    }
  } else {
    return { eligible: false, reason: 'licensed_external_publication_and_discovery_not_due' };
  }

  const usesPersistedPriorExternalEvidence =
    externalEvidenceMode === 'recent_persisted_licensed_external_empty_result';
  if (!Number.isFinite(externalAt) || externalAt > nowMs + 60_000 ||
      (!usesPersistedPriorExternalEvidence && externalAt < nativeAt) ||
      Math.abs(externalAt - nativeAt) > maxGap || nowMs - externalAt > maxGap) {
    return { eligible: false, reason: 'empty_slot_evidence_missing_stale_or_out_of_order' };
  }

  return {
    eligible: true,
    reason: 'native_and_licensed_external_candidate_sources_confirmed_empty',
    nativeStatus,
    externalStatus,
    externalEvidenceMode,
    evidenceGapMs: externalAt - nativeAt,
    maxEvidenceGapMs: maxGap
  };
}

function main() {
  const fs = require('node:fs');
  const path = require('node:path');
  const readJson = filePath => {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
    catch { return null; }
  };
  const decision = evaluateEmptySlotFallback({
    nativeReport: readJson(path.join('out', 'filo-native-republish.json')),
    externalState: readJson(path.join('state', 'filo-published.json')),
    externalStepOutcome: process.env.EXTERNAL_STEP_OUTCOME,
    externalDue: process.env.EXTERNAL_PUBLICATION_DUE,
    externalDiscoveryStepOutcome: process.env.EXTERNAL_DISCOVERY_STEP_OUTCOME,
    externalDiscoveryDue: process.env.EXTERNAL_DISCOVERY_DUE,
    externalDiscoveryEligibleCandidateCount: process.env.EXTERNAL_DISCOVERY_ELIGIBLE_CANDIDATE_COUNT,
    externalDueReason: process.env.EXTERNAL_DUE_REASON,
    nativeState: readJson(path.join('state', 'filo-native-republished.json')),
    now: Date.now()
  });

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT,
      'fallback_due=' + String(decision.eligible) + '\n' +
      'fallback_reason=' + String(decision.reason || 'unknown') + '\n');
  }
  console.log('FILO_EMPTY_SLOT_FALLBACK_GATE ' + JSON.stringify(decision));
}

if (require.main === module) main();

module.exports = {
  NATIVE_EMPTY_SLOT_STATUSES,
  EXTERNAL_EMPTY_SLOT_STATUSES,
  evaluateEmptySlotFallback
};
