'use strict';

const assert = require('node:assert/strict');
const { dispatchFiloCardAutomation } = require('./filo_card_dispatch.cjs');

async function main() {
  const calls = [];
  const ok = await dispatchFiloCardAutomation({
    repository: 'Mehran0960/Goushibaaz',
    videoCode: 'Abc_123',
    token: 'test-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 204 };
    }
  });
  assert.equal(ok.status, 'dispatched');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /filo-card-transaction\.yml\/dispatches$/);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-token');
  const payload = JSON.parse(calls[0].options.body);
  assert.equal(payload.ref, 'main');
  assert.equal(payload.inputs.mode, 'apply_auto');
  assert.equal(payload.inputs.video_code, 'Abc_123');

  const invalidRepo = await dispatchFiloCardAutomation({
    repository: 'Mehran0960/other', videoCode: 'Abc_123', token: 'token',
    fetchImpl: async () => { throw new Error('must_not_call'); }
  });
  assert.equal(invalidRepo.reason, 'repository_not_allowlisted');
  const invalidCode = await dispatchFiloCardAutomation({
    repository: 'Mehran0960/Goushibaaz', videoCode: 'bad/code', token: 'token',
    fetchImpl: async () => { throw new Error('must_not_call'); }
  });
  assert.equal(invalidCode.reason, 'video_code_invalid');
  const missingToken = await dispatchFiloCardAutomation({
    repository: 'Mehran0960/Goushibaaz', videoCode: 'Abc_123', token: '',
    fetchImpl: async () => { throw new Error('must_not_call'); }
  });
  assert.equal(missingToken.reason, 'github_token_missing');
  await assert.rejects(() => dispatchFiloCardAutomation({
    repository: 'Mehran0960/Goushibaaz', videoCode: 'Abc_123', token: 'token',
    fetchImpl: async () => ({ ok: false, status: 403 })
  }), /card_workflow_dispatch_http_403/);
  console.log('filo_card_dispatch_tests_passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
