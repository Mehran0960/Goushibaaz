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
  now = Date.now(),
  maxEvidenceGapMs = MAX_EVIDENCE_GAP_MS
} = {}) {
  if (externalDue !== true && externalDue !== 'true') {
    return { eligible: false, reason: 'licensed_external_publication_not_due' };
  }
  if (!['success', 'failure'].includes(String(externalStepOutcome || ''))) {
    return { eligible: false, reason: 'licensed_external_publisher_did_not_run' };
  }

  const nativeStatus = String(nativeReport && nativeReport.status || '');
  if (!NATIVE_EMPTY_SLOT_STATUSES.has(nativeStatus)) {
    return { eligible: false, reason: 'native_cycle_did_not_confirm_empty_candidate_slot', nativeStatus };
  }

  const outcome = externalState && externalState.lastOutcome || {};
  const externalStatus = String(outcome.status || '');
  if (!EXTERNAL_EMPTY_SLOT_STATUSES.has(externalStatus)) {
    return {
      eligible: false,
      reason: 'licensed_external_sources_not_confirmed_empty',
      externalStatus: externalStatus || null
    };
  }

  const nativeAt = Date.parse(nativeReport && nativeReport.createdAt || '');
  const externalAt = Date.parse(outcome.checkedAt || '');
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const maxGap = Math.max(60_000, Number(maxEvidenceGapMs) || MAX_EVIDENCE_GAP_MS);
  if (!Number.isFinite(nativeAt) || !Number.isFinite(externalAt) ||
      externalAt < nativeAt || externalAt > nowMs + 60_000 ||
      externalAt - nativeAt > maxGap || nowMs - externalAt > maxGap) {
    return { eligible: false, reason: 'empty_slot_evidence_missing_stale_or_out_of_order' };
  }

  return {
    eligible: true,
    reason: 'native_and_licensed_external_candidate_sources_confirmed_empty',
    nativeStatus,
    externalStatus,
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
