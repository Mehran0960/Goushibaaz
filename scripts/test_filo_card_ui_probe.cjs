'use strict';

const assert = require('node:assert/strict');
const { selectLatestPublishedVideoCode } = require('./filo_card_ui_probe.cjs');

const state = {
  posts: [
    { status: 'public_verified', newVideoCode: 'oldCode1', submittedAt: '2026-12-10T09:00:00Z' },
    { status: 'submitted_pending_approval', newVideoCode: 'pending1', submittedAt: '2026-12-13T10:00:00Z' },
    { status: 'public_verified', newVideoCode: 'newCode2', submittedAt: '2026-12-13T12:00:00Z' },
    { status: 'public_verified', newVideoCode: 'bad code', submittedAt: '2026-12-13T13:00:00Z' },
  ],
};

assert.deepEqual(selectLatestPublishedVideoCode(state), {
  code: 'newCode2',
  submittedAt: '2026-12-13T12:00:00Z',
});
assert.throws(
  () => selectLatestPublishedVideoCode({ posts: [{ status: 'submitted_pending_approval', newVideoCode: 'pending1' }] }),
  /no_public_verified_video/,
);
console.log('FILO_CARD_UI_PROBE_SELECTOR_TESTS_PASSED');
