'use strict';

const RETRY_DELAYS_SECONDS = Object.freeze([120, 300, 600]);
const MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length + 1;

const SUCCESS_STATUSES = new Set([
  'submitted_pending_approval',
  'submitted_unconfirmed',
  'public_verified'
]);

const NON_RETRYABLE_GATE_STATUSES = new Set([
  'cycle_throttled',
  'filo_publication_pacing_deferred',
  'filo_global_publish_gate_blocked',
  'last_resort_fallback_throttled'
]);

const RETRYABLE_PRE_SUBMISSION_STATUSES = new Set([
  'failed',
  'no_recent_feed_candidates',
  'no_feed_candidates_after_safety_filters',
  'no_candidate_passed_measured_velocity_gate',
  'no_candidate_published_this_cycle'
]);

function hasSubmissionEvidence(report) {
  if (!report || typeof report !== 'object') return false;
  const result = report.result && typeof report.result === 'object' ? report.result : {};
  const discovery = report.discovery && typeof report.discovery === 'object' ? report.discovery : {};
  const rejections = Array.isArray(discovery.filoRejections) ? discovery.filoRejections : [];

  return Boolean(
    report.publicationSubmissionStartedAt ||
    result.submissionStartedAt ||
    (result.publishPayload && result.publishPayload.submissionStartedAt) ||
    rejections.length ||
    ['rejected_by_filo', 'retryable_filo_failure', 'filo_rejected_candidates_no_success'].includes(String(report.status || '')) ||
    SUCCESS_STATUSES.has(String(report.status || ''))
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
    return { action: 'stop', code: 11, reason: 'publication_submitted_or_verified' };
  }

  if (hasSubmissionEvidence(report)) {
    return { action: 'stop', code: 10, reason: 'submission_started_do_not_retry_before_account_gap' };
  }

  if (NON_RETRYABLE_GATE_STATUSES.has(status)) {
    return { action: 'stop', code: 11, reason: 'publication_gate_blocks_retry' };
  }

  if (RETRYABLE_PRE_SUBMISSION_STATUSES.has(status)) {
    return {
      action: 'retry',
      code: 0,
      reason: status === 'failed' ? 'failure_before_any_publish_submission' : 'no_publication_without_submission',
      delaysSeconds: RETRY_DELAYS_SECONDS,
      maxAttempts: MAX_ATTEMPTS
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
  MAX_ATTEMPTS,
  hasSubmissionEvidence,
  evaluatePublicationRetry
};
