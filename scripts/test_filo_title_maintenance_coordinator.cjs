'use strict';

const assert = require('node:assert/strict');
const {
  isBlockingPublisherRun,
  hasPendingTitleRun,
  shouldDispatchTitleMaintenance,
  isPullRequestValidationSource
} = require('./filo_title_maintenance_coordinator.cjs');

const now = Date.parse('2027-01-01T14:00:00.000Z');
assert.equal(isBlockingPublisherRun({
  status: 'in_progress', event: 'schedule'
}, now), true, 'an active scheduled publisher always blocks title maintenance');
assert.equal(isBlockingPublisherRun({
  status: 'in_progress', event: 'workflow_dispatch'
}, now), true, 'an active manually started publisher always blocks title maintenance');
assert.equal(isBlockingPublisherRun({
  status: 'queued', event: 'workflow_dispatch', created_at: '2027-01-01T13:59:00.000Z'
}, now), true, 'a recently queued publisher blocks title maintenance');
assert.equal(isBlockingPublisherRun({
  status: 'queued', event: 'workflow_dispatch', created_at: '2027-01-01T10:00:00.000Z'
}, now), false, 'a stale queued run follows the same two-hour stale-run policy as the title transaction guard');
assert.equal(isBlockingPublisherRun({
  status: 'queued', event: 'workflow_dispatch', created_at: 'not-a-date'
}, now), true, 'an undated queued publisher is treated conservatively');
assert.equal(isBlockingPublisherRun({
  status: 'in_progress', event: 'pull_request'
}, now), false, 'PR validation is not a live publication');
assert.equal(isBlockingPublisherRun({
  status: 'completed', event: 'schedule'
}, now), false, 'completed publishers do not block maintenance');

assert.equal(hasPendingTitleRun([]), false);
assert.equal(hasPendingTitleRun([{ status: 'in_progress', event: 'workflow_dispatch' }]), true,
  'the coordinator must not create overlapping title-maintenance runs');
assert.equal(hasPendingTitleRun([{ status: 'queued', event: 'workflow_run' }]), true,
  'a queued title-maintenance run prevents duplicate dispatch');
assert.equal(hasPendingTitleRun([{ status: 'in_progress', event: 'pull_request' }]), false,
  'title PR validation does not prevent live maintenance dispatch');

assert.equal(shouldDispatchTitleMaintenance([], [], now), true,
  'an idle account with no title run should dispatch maintenance');
assert.equal(shouldDispatchTitleMaintenance([
  { status: 'in_progress', event: 'workflow_dispatch' }
], [], now), false, 'an active publisher always takes priority');
assert.equal(shouldDispatchTitleMaintenance([], [
  { status: 'in_progress', event: 'workflow_dispatch' }
], now), false, 'an existing title run must be allowed to finish first');
assert.equal(isPullRequestValidationSource('workflow_run', {
  workflow_run: { event: 'pull_request' }
}), true);
assert.equal(isPullRequestValidationSource('workflow_run', {
  workflow_run: { event: 'schedule' }
}), false);
assert.equal(isPullRequestValidationSource('schedule', {}), false);

console.log('FILO_TITLE_MAINTENANCE_COORDINATOR_TESTS_PASSED');
