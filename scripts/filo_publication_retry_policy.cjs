'use strict';

const RETRY_DELAYS_SECONDS = Object.freeze([120, 300, 600]);
const DISCOVERY_RETRY_DELAY_SECONDS = 120;

const CONTINUOUS_DISCOVERY_STATUSES = new Set([
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_passed_measured_velocity_gate',
  'no_candidate_published_this_cycle',
  'filo_rejected_candidates_no_success',
  'rejected_by_filo',
  'submitted_pending_approval',
  'submitted_unconfirmed',
  'cycle_throttled',
  'filo_publication_pacing_deferred',
  'filo_global_publish_gate_blocked',
  'last_resort_fallback_throttled'
]);

const SUCCESS_STATUSES = new Set(['public_verified', 'published']);

const NON_RETRYABLE_GATE_STATUSES = new Set([]);

const RETRYABLE_PRE_SUBMISSION_STATUSES = new Set(['failed']);

function hasSubmissionEvidence(report) {
  if (!report || typeof report !== 'object') return false;
  const status = String(report.status || (report.result && report.result.status) || '');
  if (SUCCESS_STATUSES.has(status) || CONTINUOUS_DISCOVERY_STATUSES.has(status)) return false;
  const result = report.result && typeof report.result === 'object' ? report.result : {};
  return Boolean(
    report.publicationSubmissionStartedAt ||
    result.submissionStartedAt ||
    (result.publishPayload && result.publishPayload.submissionStartedAt) ||
    status === 'retryable_filo_failure'
  );
}

function evaluatePublicationRetry(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return { action: 'stop', code: 11, reason: 'missing_or_invalid_report' };
  }

  const status = String(report.status || (report.result && report.result.status) || '');
  if (!status || status === 'started') {
    return { action: 'stop', code: 11, reason: 'report_incomplete_or_unknown' };
  }

  if (SUCCESS_STATUSES.has(status)) {
    return { action: 'stop', code: 12, reason: 'successful_publication_confirmed_start_next_40_minute_timer' };
  }

  if (hasSubmissionEvidence(report)) {
    return { action: 'stop', code: 10, reason: 'submission_outcome_uncertain_or_platform_throttle_do_not_repeat_blindly' };
  }

  if (NON_RETRYABLE_GATE_STATUSES.has(status)) {
    return { action: 'stop', code: 11, reason: 'publication_gate_blocks_new_submission' };
  }

  if (CONTINUOUS_DISCOVERY_STATUSES.has(status)) {
    return {
      action: 'continue_discovery',
      code: 20,
      reason: status === 'submitted_pending_approval' || status === 'submitted_unconfirmed'
        ? 'submission_not_public_yet_keep_reconciling_and_searching'
        : ['filo_publication_pacing_deferred', 'filo_global_publish_gate_blocked'].includes(status)
          ? 'account_cooldown_or_rolling_cap_active_keep_read_only_discovery_until_submission_is_allowed'
          : 'no_successful_publication_keep_scanning_until_found',
      retryDelaySeconds: DISCOVERY_RETRY_DELAY_SECONDS,
      unboundedWithinActiveSession: true
    };
  }

  if (RETRYABLE_PRE_SUBMISSION_STATUSES.has(status)) {
    return {
      action: 'retry',
      code: 0,
      reason: 'failure_before_any_publish_submission',
      delaysSeconds: RETRY_DELAYS_SECONDS,
      retryForeverWithCappedBackoff: true
    };
  }

  return { action: 'stop', code: 11, reason: 'unrecognized_status_fail_closed', status };
}

function main(argv = process.argv.slice(2)) {
  const fs = require('node:fs');
  const file = argv[0];
  if (!file || !fs.existsSync(file)) {
    console.error('FILO_PUBLICATION_RETRY_POLICY ' + JSON.stringify({
      action: 'stop', reason: 'report_file_missing'
    }));
    process.exitCode = 11;
    return;
  }

  let report;
  try {
    report = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    console.error('FILO_PUBLICATION_RETRY_POLICY ' + JSON.stringify({
      action: 'stop', reason: 'report_json_invalid'
    }));
    process.exitCode = 11;
    return;
  }

  const decision = evaluatePublicationRetry(report);
  console.log('FILO_PUBLICATION_RETRY_POLICY ' + JSON.stringify(decision));
  process.exitCode = decision.code;
}

if (require.main === module) main();

module.exports = {
  RETRY_DELAYS_SECONDS,
  DISCOVERY_RETRY_DELAY_SECONDS,
  CONTINUOUS_DISCOVERY_STATUSES,
  SUCCESS_STATUSES,
  hasSubmissionEvidence,
  evaluatePublicationRetry
};
