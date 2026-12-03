'use strict';

const fs = require('node:fs');

const API_BASE = 'https://youtube.googleapis.com/youtube/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function normalizeHandle(value) {
  return String(value || '')
    .trim()
    .replace(/^https?:\/\/(?:www\.)?youtube\.com\//i, '')
    .replace(/^@/, '')
    .replace(/^\/+/, '')
    .split(/[/?#]/, 1)[0]
    .replace(/^@/, '')
    .toLowerCase();
}

function parseCredentials(raw) {
  if (!raw || !String(raw).trim()) {
    throw new Error('missing_secret:YOUTUBE_OAUTH_JSON');
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('invalid_secret_json:YOUTUBE_OAUTH_JSON');
  }

  const clientId = parsed.client_id || parsed.clientId;
  const clientSecret = parsed.client_secret || parsed.clientSecret;
  const refreshToken = parsed.refresh_token || parsed.refreshToken;

  if (![clientId, clientSecret, refreshToken].every(value =>
    typeof value === 'string' && value.trim()
  )) {
    throw new Error('secret_requires_client_id_client_secret_refresh_token');
  }

  return {
    clientId: clientId.trim(),
    clientSecret: clientSecret.trim(),
    refreshToken: refreshToken.trim()
  };
}

function assertChannelOwnership(expectedHandle, publicChannel, ownedChannels) {
  const expected = normalizeHandle(expectedHandle);
  if (!expected) throw new Error('expected_channel_handle_missing');
  if (!publicChannel || !publicChannel.id) {
    throw new Error('youtube_public_handle_lookup_returned_no_channel');
  }

  const owned = Array.isArray(ownedChannels) ? ownedChannels : [];
  const match = owned.find(channel => channel && channel.id === publicChannel.id);
  if (!match) {
    throw new Error(
      'authorized_google_account_does_not_manage_expected_channel:' + expected
    );
  }

  return {
    channelId: publicChannel.id,
    title: String(publicChannel.snippet && publicChannel.snippet.title || ''),
    handle: '@' + expected
  };
}

async function parseResponse(response, label) {
  const body = await response.text();
  let json;
  try {
    json = body ? JSON.parse(body) : {};
  } catch {
    throw new Error(label + '_returned_non_json_http_' + response.status);
  }

  if (!response.ok) {
    const reason = json.error && (json.error.message || json.error.status);
    throw new Error(label + '_http_' + response.status + (reason ? ':' + String(reason).slice(0, 180) : ''));
  }
  return json;
}

async function refreshAccessToken(credentials) {
  const body = new URLSearchParams({
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    refresh_token: credentials.refreshToken,
    grant_type: 'refresh_token'
  });

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body
  });
  const result = await parseResponse(response, 'google_oauth_refresh');
  if (!result.access_token) throw new Error('google_oauth_refresh_missing_access_token');
  return result.access_token;
}

async function youtubeGet(accessToken, params) {
  const url = new URL(API_BASE + '/channels');
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }

  const response = await fetch(url, {
    headers: { authorization: 'Bearer ' + accessToken }
  });
  return parseResponse(response, 'youtube_channels_list');
}

async function run() {
  const credentials = parseCredentials(process.env.YOUTUBE_OAUTH_JSON);
  const expectedHandle = normalizeHandle(process.env.YOUTUBE_EXPECTED_HANDLE || '@gushibaaz');
  if (!expectedHandle) throw new Error('invalid_expected_youtube_handle');

  const accessToken = await refreshAccessToken(credentials);

  const [publicLookup, ownedLookup] = await Promise.all([
    youtubeGet(accessToken, {
      part: 'id,snippet',
      forHandle: '@' + expectedHandle
    }),
    youtubeGet(accessToken, {
      part: 'id,snippet',
      mine: 'true',
      maxResults: 50
    })
  ]);

  const publicChannel = (publicLookup.items || [])[0] || null;
  const channel = assertChannelOwnership(
    expectedHandle,
    publicChannel,
    ownedLookup.items || []
  );

  const result = {
    status: 'verified',
    target: channel.handle,
    channelId: channel.channelId,
    channelTitle: channel.title,
    uploadPerformed: false
  };

  console.log('YOUTUBE_CHANNEL_PREFLIGHT_PASSED ' + JSON.stringify(result));
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        '## YouTube account connection',
        '',
        '- Status: **verified**',
        '- Expected channel: ' + channel.handle,
        '- Channel title: ' + channel.title.replace(/[<>\r\n]/g, ' '),
        '- Channel ID: ' + channel.channelId,
        '- Video uploads performed: **none**',
        ''
      ].join('\n')
    );
  }

  return result;
}

if (require.main === module) {
  run().catch(error => {
    console.error('YOUTUBE_CHANNEL_PREFLIGHT_FAILED ' + String(error && error.message || error));
    process.exitCode = 1;
  });
}

module.exports = {
  normalizeHandle,
  parseCredentials,
  assertChannelOwnership,
  refreshAccessToken,
  run
};
