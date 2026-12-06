'use strict';

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function measuredGrowthTier(item) {
  const rate = numberOrNull(item && item.observed_views_per_hour);
  const proxy = numberOrNull(item && item.views_per_hour_proxy);
  if (rate !== null && rate > 0) return 0;
  if (rate === null && proxy !== null && proxy > 0) return 1;
  if (rate === null) return 2;
  return 3;
}

function freshnessTier(item) {
  const age = numberOrNull(item && item.age_hours);
  if (age === null || age < 0) return 0;
  if (age <= 24) return 3;
  if (age <= 48) return 2;
  if (age <= 168) return 1;
  return 0;
}

function compareCandidates(a, b) {
  const tierA = measuredGrowthTier(a);
  const tierB = measuredGrowthTier(b);
  if (tierA !== tierB) return tierA - tierB;

  if (tierA === 0) {
    const rateA = numberOrNull(a.observed_views_per_hour) || 0;
    const rateB = numberOrNull(b.observed_views_per_hour) || 0;
    if (rateA !== rateB) return rateB - rateA;
  } else if (tierA === 1) {
    const proxyA = numberOrNull(a.views_per_hour_proxy) || 0;
    const proxyB = numberOrNull(b.views_per_hour_proxy) || 0;
    if (proxyA !== proxyB) return proxyB - proxyA;
  } else if (tierA === 3) {
    const rateA = numberOrNull(a.observed_views_per_hour) || 0;
    const rateB = numberOrNull(b.observed_views_per_hour) || 0;
    if (rateA !== rateB) return rateB - rateA;
  }

  const freshA = freshnessTier(a);
  const freshB = freshnessTier(b);
  if (freshA !== freshB) return freshB - freshA;
  if ((b.local_content_score || 0) !== (a.local_content_score || 0)) {
    return (b.local_content_score || 0) - (a.local_content_score || 0);
  }
  if ((b.vertical_score || 0) !== (a.vertical_score || 0)) {
    return (b.vertical_score || 0) - (a.vertical_score || 0);
  }
  const formatA = a.format_fit === 'persian_priority' ? 2 : a.format_fit === 'language_neutral_candidate' ? 1 : 0;
  const formatB = b.format_fit === 'persian_priority' ? 2 : b.format_fit === 'language_neutral_candidate' ? 1 : 0;
  if (formatA !== formatB) return formatB - formatA;
  const viewsA = numberOrNull(a.views) || 0;
  const viewsB = numberOrNull(b.views) || 0;
  return viewsB - viewsA;
}

function sortCandidates(items) {
  return (Array.isArray(items) ? [...items] : []).sort(compareCandidates);
}

module.exports = { numberOrNull, measuredGrowthTier, compareCandidates, sortCandidates };
