'use strict';

const assert = require('node:assert/strict');
const { validateFiloPublishFlags, readNestedPublishField, readPublishFlag } = require('./filo_publish_flags.cjs');

assert.equal(readPublishFlag(readNestedPublishField({ data: { has_comment: 'true' } }, 'hasComment')), true);
assert.equal(readPublishFlag(readNestedPublishField({ hasComment: 'false' }, 'hasComment')), false);
assert.equal(readPublishFlag(readNestedPublishField({ hasComment: 1 }, 'hasComment')), true);

const nativeSafe = validateFiloPublishFlags({
  republishFrom: 'Source001', isMadeByMe: 'false', madeForKids: 'false',
  over18: 'false', canRepublish: 'true'
}, { sourceCode: 'Source001' });
assert.equal(nativeSafe.ok, true);
assert.deepEqual(nativeSafe.flags, {
  over18: false, madeForKids: false, isMadeByMe: false,
  canRepublish: true, isRepost: true, republishFrom: 'Source001'
});

assert.ok(validateFiloPublishFlags({ republishFrom: 'Source001', isMadeByMe: 'false',
  madeForKids: 'false', over18: 'true', canRepublish: 'true'
}, { sourceCode: 'Source001' }).failures.includes('age_restriction_not_disabled'));
assert.ok(validateFiloPublishFlags({ republishFrom: 'Source001', isMadeByMe: 'false',
  madeForKids: 'true', over18: 'false', canRepublish: 'true'
}, { sourceCode: 'Source001' }).failures.includes('kids_only_flag_unexpected'));
assert.ok(validateFiloPublishFlags({ republishFrom: 'Source001', isMadeByMe: 'true',
  madeForKids: 'false', over18: 'false', canRepublish: 'true'
}, { sourceCode: 'Source001' }).failures.includes('source_is_not_other_user_content'));
assert.ok(validateFiloPublishFlags({ republishFrom: 'Source001', isMadeByMe: 'false',
  madeForKids: 'false', over18: 'false', canRepublish: 'false'
}, { sourceCode: 'Source001' }).failures.includes('native_republish_permission_missing'));
assert.ok(validateFiloPublishFlags({ republishFrom: 'AnotherSource', isMadeByMe: 'false',
  madeForKids: 'false', over18: 'false', canRepublish: 'true'
}, { sourceCode: 'Source001' }).failures.includes('source_code_mismatch'));

const externalSafe = validateFiloPublishFlags({
  republishFrom: '', isMadeByMe: false, madeForKids: false, over18: false, canRepublish: true
});
assert.equal(externalSafe.ok, true);
assert.deepEqual(externalSafe.flags, {
  over18: false, madeForKids: false, isMadeByMe: false,
  canRepublish: true, isRepost: false, republishFrom: ''
});

assert.ok(validateFiloPublishFlags({
  republishFrom: '', isMadeByMe: false, madeForKids: false, over18: false, canRepublish: false
}).failures.includes('external_republish_permission_not_enabled'),
'external uploads must keep permission for others to republish enabled');

assert.ok(validateFiloPublishFlags({
  republishFrom: '', isRepost: true, isMadeByMe: false,
  madeForKids: false, over18: false, canRepublish: false
}).failures.includes('unexpected_native_repost_marker'));

assert.ok(validateFiloPublishFlags({
  republishFrom: 'FiloSource01', isMadeByMe: false,
  madeForKids: false, over18: false, canRepublish: false
}).failures.includes('unexpected_republish_source'));

assert.ok(validateFiloPublishFlags({
  republishFrom: '', isMadeByMe: false, madeForKids: false, over18: false
}).failures.includes('external_republish_permission_not_enabled'),
'external new uploads must fail closed when permission for others to republish is missing');
assert.equal(validateFiloPublishFlags({ data: {
  republish_from: 'Source001', is_made_by_me: 'false', made_for_kids: 0,
  over_18: 0, can_republish: 1
}}, { sourceCode: 'Source001' }).ok, true,
'nested JSON and snake_case API aliases should validate');

assert.equal(validateFiloPublishFlags({ data: {
  republish_from: '', is_made_by_me: 'false', made_for_kids: 0,
  over_18: 0, can_republish: 1
}}).ok, true,
'new external uploads must keep republish permission enabled in nested snake_case API payloads');

assert.ok(validateFiloPublishFlags({ data: {
  republish_from: '', is_made_by_me: 'false', made_for_kids: 0,
  over_18: 0, can_republish: 0
}}).failures.includes('external_republish_permission_not_enabled'),
'new external uploads must fail when permission for others to republish is disabled');

assert.equal(validateFiloPublishFlags({ data: {
  republish_from: '', is_repost: false, is_made_by_me: 'false',
  made_for_kids: 0, over_18: 0, can_republish: 1
}}).ok, true,
'an explicit false native-repost marker is valid for external uploads');

assert.ok(validateFiloPublishFlags({ data: {
  republish_from: '', is_repost: 'unknown', is_made_by_me: 'false',
  made_for_kids: 0, over_18: 0, can_republish: 1
}}).failures.includes('unexpected_native_repost_marker'),
'an unreadable native-repost marker must fail closed when the API includes it');

console.log('Filo publish flag tests passed.');


