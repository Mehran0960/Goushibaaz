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
  const parsed = Date.parse(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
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
