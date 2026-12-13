'use strict';

const assert = require('node:assert/strict');
const { selectLatestPublishedVideoCode, extractSchemaSnippets, summarizeEditVideoModel } = require('./filo_card_ui_probe.cjs');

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

const schemaSource = "function Rt(){let a={type:`f`,startTime:[0,0,1],data:` `,position:1},M.value.cards.push(a)} function Wt(){M.value.jost_save_cards=!0,Z(),Q()}";
const schema = extractSchemaSnippets(schemaSource, ['function Rt', 'function Wt']);
assert.equal(schema.length, 2);
assert.match(schema[0].snippet, /startTime:\[0,0,1\]/);
assert.match(schema[1].snippet, /jost_save_cards/);

const model = summarizeEditVideoModel({
  video_code: 'abc123',
  title: 'Sample video',
  duration: 90,
  status_id: 1,
  cards: [{ type: 'f', startTime: [0, 0, 1], data: '', position: 1 }],
  unrelated_secret_field: 'must-not-be-emitted',
});
assert.equal(model.videoCode, 'abc123');
assert.equal(model.cardCount, 1);
assert.deepEqual(model.cards[0], {
  keys: ['type', 'startTime', 'data', 'position'],
  type: 'f',
  startTime: [0, 0, 1],
  position: 1,
  dataType: 'string',
  data: '',
});
assert.equal(JSON.stringify(model).includes('must-not-be-emitted'), false);
