'use strict';

const assert = require('node:assert/strict');
const {
  normalizeHandle,
  parseCredentials,
  assertChannelOwnership
} = require('./youtube_oauth_preflight.cjs');

assert.equal(normalizeHandle('@gushibaaz'), 'gushibaaz');
assert.equal(normalizeHandle('https://www.youtube.com/@gushibaaz/videos'), 'gushibaaz');
assert.equal(normalizeHandle('GUSHIBAAZ'), 'gushibaaz');

assert.throws(
  () => parseCredentials(''),
  /missing_secret:YOUTUBE_OAUTH_JSON/
);
assert.throws(
  () => parseCredentials('{bad json'),
  /invalid_secret_json/
);
assert.throws(
  () => parseCredentials(JSON.stringify({ client_id: 'id' })),
  /secret_requires_client_id_client_secret_refresh_token/
);

const credentials = parseCredentials(JSON.stringify({
  client_id: 'client-id',
  client_secret: 'client-secret',
  refresh_token: 'refresh-token'
}));
assert.equal(credentials.clientId, 'client-id');
assert.equal(credentials.clientSecret, 'client-secret');
assert.equal(credentials.refreshToken, 'refresh-token');

const publicChannel = {
  id: 'UC_GUSHIBAAZ_123',
  snippet: { title: 'Gushibaaz' }
};
const verified = assertChannelOwnership('@gushibaaz', publicChannel, [
  { id: 'UC_OTHER', snippet: { title: 'Other' } },
  publicChannel
]);
assert.deepEqual(verified, {
  channelId: 'UC_GUSHIBAAZ_123',
  title: 'Gushibaaz',
  handle: '@gushibaaz'
});

assert.throws(
  () => assertChannelOwnership('@gushibaaz', publicChannel, [{ id: 'UC_OTHER' }]),
  /does_not_manage_expected_channel/
);
assert.throws(
  () => assertChannelOwnership('@gushibaaz', null, []),
  /lookup_returned_no_channel/
);

console.log('youtube_oauth_preflight_tests=passed');
