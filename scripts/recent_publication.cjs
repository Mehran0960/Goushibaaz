'use strict';

const DEFAULT_LOOKBACK_HOURS = 168;
const FUTURE_TOLERANCE_MS = 0;

function parsePublicationTimestamp(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' || /^\d{10,13}$/.test(String(value).trim())) {
    const numeric = Number(value);
    const timestamp = numeric > 1e12 ? numeric : numeric > 1e9 ? numeric * 1000 : NaN;
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  const raw = String(value).trim();
  // Accept an unambiguous ISO calendar date or an ISO timestamp with an explicit zone.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) &&
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)) {
    return null;
  }
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw) &&
      new Date(parsed).toISOString().slice(0, 10) !== raw) return null;
  return parsed;
}

function publicationAgeHours(value, now = Date.now()) {
  const timestamp = parsePublicationTimestamp(value);
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return timestamp === null ? null : (nowMs - timestamp) / 3600000;
}

function isPublishedWithinLookback(value, now = Date.now(), lookbackHours = DEFAULT_LOOKBACK_HOURS) {
  const ageHours = publicationAgeHours(value, now);
  const maximumAge = Number(lookbackHours);
  return ageHours !== null &&
    Number.isFinite(maximumAge) &&
    ageHours >= FUTURE_TOLERANCE_MS &&
    ageHours <= maximumAge;
}

module.exports = {
  DEFAULT_LOOKBACK_HOURS,
  parsePublicationTimestamp,
  publicationAgeHours,
  isPublishedWithinLookback
};
