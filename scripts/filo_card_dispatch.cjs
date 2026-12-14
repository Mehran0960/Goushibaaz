'use strict';

const VIDEO_CODE_PATTERN = /^[A-Za-z0-9_-]{5,40}$/;
const ALLOWED_REPOSITORY = 'Mehran0960/Goushibaaz';

async function dispatchFiloCardAutomation({
  repository = process.env.GITHUB_REPOSITORY || '',
  videoCode,
  token = process.env.GITHUB_TOKEN || '',
  fetchImpl = globalThis.fetch
} = {}) {
  const code = String(videoCode || '').trim();
  if (repository !== ALLOWED_REPOSITORY) return { status: 'skipped', reason: 'repository_not_allowlisted' };
  if (!VIDEO_CODE_PATTERN.test(code)) return { status: 'skipped', reason: 'video_code_invalid' };
  if (!token) return { status: 'skipped', reason: 'github_token_missing' };
  if (typeof fetchImpl !== 'function') return { status: 'skipped', reason: 'fetch_unavailable' };

  const url = 'https://api.github.com/repos/' + repository +
    '/actions/workflows/filo-card-transaction.yml/dispatches';
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2026-03-10',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      ref: 'main',
      inputs: { mode: 'apply_auto', video_code: code }
    })
  });
  if (!response || !response.ok) {
    throw new Error('card_workflow_dispatch_http_' + Number(response && response.status || 0));
  }
  return { status: 'dispatched', httpStatus: Number(response.status), videoCode: code };
}

module.exports = { dispatchFiloCardAutomation, VIDEO_CODE_PATTERN, ALLOWED_REPOSITORY };
