'use strict';

function normalizePublishFieldName(value) {
  return String(value || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function readNestedPublishField(payload, requestedName, depth = 0) {
  if (!payload || typeof payload !== 'object' || depth > 6) return undefined;
  const requested = normalizePublishFieldName(requestedName);
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const found = readNestedPublishField(item, requestedName, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const [key, value] of Object.entries(payload)) {
    if (normalizePublishFieldName(key) === requested) return value;
  }
  for (const value of Object.values(payload)) {
    if (value && typeof value === 'object') {
      const found = readNestedPublishField(value, requestedName, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function readPublishFlag(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes'].includes(normalized)) return true;
  if (['false', '0', 'no'].includes(normalized)) return false;
  return null;
}

function validateFiloPublishFlags(payload, options = {}) {
  const over18 = readPublishFlag(readNestedPublishField(payload, 'over18'));
  const madeForKids = readPublishFlag(readNestedPublishField(payload, 'madeForKids'));
  const isMadeByMe = readPublishFlag(readNestedPublishField(payload, 'isMadeByMe'));
  const canRepublish = readPublishFlag(readNestedPublishField(payload, 'canRepublish'));
  const isRepostRaw = readNestedPublishField(payload, 'isRepost');
  const isRepost = isRepostRaw === undefined ? null : readPublishFlag(isRepostRaw);
  const republishRaw = readNestedPublishField(payload, 'republishFrom');
  const republishFrom = republishRaw === undefined || republishRaw === null ? '' : String(republishRaw).trim();
  const nativeRepostMode = options.sourceCode !== undefined && options.sourceCode !== null;
  const failures = [];

  if (over18 !== false) failures.push('age_restriction_not_disabled');
  if (madeForKids !== false) failures.push('kids_only_flag_unexpected');
  if (isMadeByMe !== false) failures.push('source_is_not_other_user_content');

  if (nativeRepostMode) {
    if (canRepublish !== true) failures.push('native_republish_permission_missing');
    if (!String(options.sourceCode).trim() || republishFrom !== String(options.sourceCode)) {
      failures.push('source_code_mismatch');
    }
    if (isRepostRaw !== undefined && isRepost !== true) failures.push('native_repost_marker_missing');
  } else {
    // External media is submitted through the normal upload path, not Filo's
    // native-repost path. Keep permission for other users to republish this video
    // enabled; the separate native-repost marker must remain absent/false.
    if (canRepublish !== true) failures.push('external_republish_permission_not_enabled');
    if (republishFrom) failures.push('unexpected_republish_source');
    if (isRepostRaw !== undefined && isRepost !== false) {
      failures.push('unexpected_native_repost_marker');
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    flags: {
      over18, madeForKids, isMadeByMe, canRepublish,
      isRepost: isRepost === null ? Boolean(republishFrom) : isRepost,
      republishFrom
    }
  };
}

module.exports = {
  normalizePublishFieldName,
  readNestedPublishField,
  readPublishFlag,
  validateFiloPublishFlags
};
