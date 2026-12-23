'use strict';

const assert = require('node:assert/strict');
const {
  selectLatestPublishedVideoCode, extractSchemaSnippets, summarizeEditVideoModel,
  extractPlaylistApiRoutes, summarizePlaylistListResponse,
} = require('./filo_card_ui_probe.cjs');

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

const playlistRoutes = extractPlaylistApiRoutes([
  'axios({method:`POST`,url:`/api/v1/playlist/get-my-list`,data:{}});',
  'axios({method:`POST`,url:`/api/v1/playlist/create`,data:{title:e}});',
  'axios({method:`POST`,url:`/api/v1/playlist/add-video`,data:{playlist_id:t}});',
].join(''));
assert.deepEqual(playlistRoutes.map(item => item.path), [
  '/api/v1/playlist/get-my-list',
  '/api/v1/playlist/create',
  '/api/v1/playlist/add-video',
]);
assert.ok(playlistRoutes[1].snippet.includes('title:e'));

const playlistSummary = summarizePlaylistListResponse([
  { i: 17, t: 'طنز و سرگرمی', video_count: 8, is_public: true, user_id: 999, auth_token: 'never-log' },
  { playlist_id: 'p2', playlist_name: 'آموزش و ترفند', count: 4, owner_email: 'private@example.test' },
], 200);
assert.equal(playlistSummary.httpStatus, 200);
assert.equal(playlistSummary.topLevelType, 'array');
assert.equal(playlistSummary.itemCount, 2);
assert.equal(playlistSummary.playlists[0].id, 17);
assert.equal(playlistSummary.playlists[0].name, 'طنز و سرگرمی');
assert.equal(playlistSummary.playlists[0].videoCount, 8);
assert.equal(playlistSummary.playlists[1].id, 'p2');
assert.equal(playlistSummary.playlists[1].name, 'آموزش و ترفند');
assert.equal(playlistSummary.playlists[1].videoCount, 4);
assert.equal(JSON.stringify(playlistSummary).includes('never-log'), false);
assert.equal(JSON.stringify(playlistSummary).includes('private@example.test'), false);
assert.equal(JSON.stringify(playlistSummary).includes('999'), false);
assert.equal(playlistSummary.readOnly, true);

const wrappedPlaylistSummary = summarizePlaylistListResponse({
  success: true,
  data: { playlists: [{ id: 'list-3', title: 'موسیقی', total_count: 12 }] },
}, 200);
assert.equal(wrappedPlaylistSummary.itemCount, 1);
assert.equal(wrappedPlaylistSummary.playlists[0].id, 'list-3');
assert.equal(wrappedPlaylistSummary.playlists[0].name, 'موسیقی');

console.log('FILO_PLAYLIST_READ_ONLY_DISCOVERY_TESTS_PASSED');
