'use strict';

const assert = require('node:assert/strict');
const {
  ageHours,
  isWithinFiloLookback,
  isWithinFiloTrendBackfillWindow,
  editorialCandidatePrefilterReason,
  buildNativeCandidateReserve,
  buildLastResortNativeFallbackQueue,
  emergencyAudienceRepairFields,
  evaluateLastResortFallbackGate,
  shouldStartPublishingCycle,
  feedCandidateEligible,
  feedGateHintScore,
  isMetadataValidationRejectionReason,
  hasRetryableMetadataRejection,
  isSourceAlreadyAttempted,
  markMetadataPolicyRetry,
  summarizeFeedGateSignals,
  summarizeFeedAgeDiagnostics,
  summarizeCandidateChecks,
  fitFiloTitleLength,
  hasIncompleteEditorialTitle,
  cleanRepostCaptionTitle,
  cleanRepostDescription,
  policyTextRiskReason,
  imageDimensionsFromDataUrl,
  createRepostMetadata,
  normalizeComparable,
  detailGate,
  buildNativePublishGuardFailures,
  candidateRetryGateForPublishError,
  parseFiloPublishRequestBody,
  parseMultipartPublishBody,
  getPublishBodyParam,
  setPublishBodyParam,
  setAndVerifyFiloCheckbox,
  inspectNativeAudienceControlAvailability,
  serializeFiloPublishRequestBody,
  setJsonPublishBodyField,
  safeApiDiagnosticValue,
  categoryApiErrorHint,
  detailFetchHttpDisposition,
  getCachedDetailAccessRejection,
  jalaliDateToGregorianTimestamp,
  editorialTitleQualityReason,
  buildUnconfirmedSubmissionResult,
  composeFiloCoverDataUrl,
  dailyCount,
  getPublicationOperationTimes,
  getPublicationPacingGate,
  waitForPublicationWindow,
  buildCategoryPageRequestPayload,
  buildVideoTagFeedPath,
  buildFiloGlobalSearchRequest,
  fetchFiloGlobalSearchPage,
  normalizeVideoFeedItem,
  extractVideoTagFeeds,
  mergeVideoTagFeeds,
  summarizeVideoTagPayload,
  candidateMetricValue,
  candidateMetricSnapshot,
  updateCandidateMomentum,
  extractFreshGlobalSearchCandidates,
  update24HourCandidateCatalog,
  candidateAccelerationEvidence,
  candidateRecencyMomentumEvidence,
  isPermissionHintFallbackCandidate,
  absoluteEngagementSnapshot,
  buildCandidateDetailCheckQueue,
  buildPermissionHintMetricProbeQueue,
  buildPersistedReserveFallbackCandidates,
  isInsufficientAccelerationSampleReason,
  classifyAudienceFit,
  durationPreferenceScore,
  summarizeTopicDemand,
  buildFreshPlatformTrendWeights,
  candidateExternalTopicKey,
  isAccountRepublishQuotaMessage,
  setAccountRepublishQuotaCooldown,
  getAccountRepublishQuotaCooldown,
  releaseOneLegacy403CacheForAccountQuotaProbe,
  rankCandidatesByMomentum,
  extractCategoryIds,
  summarizeCategoryCatalogPayload,
  rotatingDepthSelection,
  nextCategoryDepthPage,
  resolveDepthScanStartPage,
  getCachedCandidateRejection,
  candidateMetadataFingerprint,
  isTitleRewriteRejectionReason,
  cacheCandidateRejection,
  removeRepeatedTrailingPhrase,
  reliableFeedAgeBounds,
  analyzeCategoryFeedPage,
  categoryFeedBoundaryOrdered,
  shouldStopCategoryPagination,
  editorialTitleTokens,
  createDistinctRepostTitle,
  compactHookTitle,
  hookTitleScore,
  descriptionBasedTitleCandidate,
  topicDuplicateMatch,
  candidateDuplicateMatch,
  isCandidateLevelFiloRejection,
  buildFiloRejectionAuditRecord
} = require('./filo_native_republish.cjs');

assert.equal(
  candidateRetryGateForPublishError(
    'filo_audience_flags_unverified_before_submission:timeout'
  ),
  'audience_flags_unverified_before_submission',
  'an unverified audience checkbox must skip only this candidate and allow the next eligible candidate'
);
assert.equal(
  candidateRetryGateForPublishError(
    'filo_permission_gate_changed_before_submission:source_ineligible'
  ),
  'permission_or_source_metadata_changed_before_submission'
);
assert.equal(
  candidateRetryGateForPublishError('unrelated_browser_failure'),
  null,
  'unrelated errors must retain the existing cycle-level error handling'
);

const emergencyNow = Date.parse('2026-12-14T12:00:00.000Z');
const emergencyRanked = [
  {
    item: { video_code: 'Fresh001', title: 'ویدئوی تازه', create_date: emergencyNow - 2 * 3600000 },
    ageHours: 2, rankingScore: 25, feedHintScore: 4, rankingTier: 0
  },
  {
    item: { video_code: 'Old0001', title: 'ویدئوی قدیمی', create_date: emergencyNow - 8 * 86400000 },
    ageHours: 192, rankingScore: 99, feedHintScore: 9, rankingTier: 0
  },
  {
    item: { video_code: 'NoDate1', title: 'بدون تاریخ' },
    ageHours: null, rankingScore: 80, feedHintScore: 8, rankingTier: 0
  },
  {
    item: { video_code: 'Already1', title: 'قبلاً ارسال‌شده', create_date: emergencyNow - 3600000 },
    ageHours: 1, rankingScore: 100, feedHintScore: 10, rankingTier: 0
  }
];
const emergencyQueue = buildLastResortNativeFallbackQueue(
  emergencyRanked,
  emergencyNow,
  { posts: [{ sourceCode: 'Already1', status: 'submitted_pending_approval' }] }
);
assert.deepEqual(emergencyQueue.map(entry => entry.item.video_code), ['Fresh001'],
  'the one-time fallback may relax momentum only; it must retain the seven-day date gate and skip prior submissions');
assert.equal(emergencyQueue[0].lastResortNativeFallback, true);
assert.equal(emergencyQueue[0].detailProbeOnly, false);
assert.equal(emergencyQueue[0].selectionMode, 'one_time_last_resort_native_catalog');
assert.equal(buildLastResortNativeFallbackQueue(emergencyRanked, emergencyNow, {}, 99).length, 2,
  'the emergency native candidate review must stay bounded');

assert.deepEqual(emergencyAudienceRepairFields({
  enabled: false,
  requestFormat: 'multipart',
  checkboxStates: { madeForKids: false, over18: false },
  preSubmitWrites: { isMadeByMe: true, hasComment: true, madeForKids: false, over18: false },
  controlAvailability: { madeForKids: false, over18: false }
}), [], 'routine cycles must never defer audience settings to post-publication editing');
assert.deepEqual(emergencyAudienceRepairFields({
  enabled: true,
  requestFormat: 'multipart',
  checkboxStates: { madeForKids: false, over18: false },
  preSubmitWrites: { isMadeByMe: true, hasComment: true, madeForKids: false, over18: false },
  controlAvailability: { madeForKids: false, over18: false }
}), ['madeForKids', 'over18'],
  'only the armed last-resort multipart pass may defer flags when the controls truly do not exist');
assert.deepEqual(emergencyAudienceRepairFields({
  enabled: true,
  requestFormat: 'multipart',
  checkboxStates: { madeForKids: false, over18: false },
  preSubmitWrites: { isMadeByMe: true, hasComment: true, madeForKids: false, over18: false },
  controlAvailability: { madeForKids: true, over18: true }
}), [],
  'a visible checkbox that is already unchecked is available, not missing');
assert.deepEqual(emergencyAudienceRepairFields({
  enabled: true,
  requestFormat: 'urlencoded',
  checkboxStates: { madeForKids: false, over18: false },
  preSubmitWrites: { isMadeByMe: true, hasComment: true, madeForKids: false, over18: false },
  controlAvailability: { madeForKids: false, over18: false }
}), [],
  'JSON and URL-encoded requests must be repaired before submission, never deferred');
assert.deepEqual(emergencyAudienceRepairFields({
  enabled: true,
  requestFormat: 'multipart',
  checkboxStates: { madeForKids: false, over18: false },
  preSubmitWrites: { isMadeByMe: true, hasComment: false, madeForKids: false, over18: false },
  controlAvailability: { madeForKids: false, over18: false }
}), [],
  'comments and self-production flags remain mandatory before any exceptional submit');
assert.deepEqual(emergencyAudienceRepairFields({
  enabled: true,
  requestFormat: 'multipart',
  checkboxStates: { madeForKids: true, over18: false },
  preSubmitWrites: { isMadeByMe: true, hasComment: true, madeForKids: true, over18: true },
  controlAvailability: { madeForKids: true, over18: true }
}), [],
  'successful pre-submit request rewriting means no post-submit repair is allowed or needed');

const fallbackRunNow = Date.parse('2026-12-14T10:40:00.000Z');
assert.deepEqual(evaluateLastResortFallbackGate({
  enabled: true,
  runId: 'workflow-100',
  previousRunId: '',
  previousFallbackAt: '',
  now: fallbackRunNow,
  minimumGapMs: 40 * 60 * 1000
}), { allowed: true, reason: 'one_empty_slot_fallback_available' });
assert.equal(evaluateLastResortFallbackGate({
  enabled: true,
  runId: 'workflow-100',
  previousRunId: 'workflow-100',
  previousFallbackAt: '',
  now: fallbackRunNow
}).allowed, false, 'the fallback may run only once within the same workflow run');
assert.equal(evaluateLastResortFallbackGate({
  enabled: true,
  runId: 'workflow-101',
  previousRunId: 'workflow-100',
  previousFallbackAt: new Date(fallbackRunNow - 15 * 60 * 1000).toISOString(),
  now: fallbackRunNow,
  minimumGapMs: 40 * 60 * 1000
}).allowed, false, 'a new workflow run must not repeat the empty-slot exception inside the same 40-minute slot');
assert.equal(evaluateLastResortFallbackGate({
  enabled: true,
  runId: 'workflow-102',
  previousRunId: 'workflow-100',
  previousFallbackAt: new Date(fallbackRunNow - 41 * 60 * 1000).toISOString(),
  now: fallbackRunNow,
  minimumGapMs: 40 * 60 * 1000
}).allowed, true, 'a later publication slot may independently use its own one-time fallback');
assert.equal(evaluateLastResortFallbackGate({
  enabled: true,
  runId: 'workflow-future-clock',
  previousRunId: 'workflow-100',
  previousFallbackAt: new Date(fallbackRunNow + 5 * 60 * 1000).toISOString(),
  now: fallbackRunNow,
  minimumGapMs: 40 * 60 * 1000
}).allowed, false, 'future timestamps must fail closed rather than re-arm the exception');
assert.equal(evaluateLastResortFallbackGate({
  enabled: false,
  runId: 'workflow-103',
  now: fallbackRunNow
}).allowed, false);
assert.equal(evaluateLastResortFallbackGate({
  enabled: true,
  runId: '',
  now: fallbackRunNow
}).allowed, false, 'a missing workflow token must fail closed');

const measuredCandidate = {
  item: { video_code: 'Measured01', can_republish: false },
  ageHours: 12,
  playMetric: { available: true, value: 10 },
  viewMetric: { available: true, value: 100 },
  recencyMomentumEvidence: { passed: true }
};
const hintedCandidateA = {
  item: { video_code: 'Hinted01', can_republish: true },
  ageHours: 18,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: true, value: 1200 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 45,
  topicDemandScore: 20
};
const weakMeasuredCandidate = {
  item: { video_code: 'WeakMeasured01', can_republish: true },
  ageHours: 30,
  playMetric: { available: true, value: 25 },
  viewMetric: { available: true, value: 5000 },
  accelerationEvidence: { metric: 'views', velocityPerMinute: 0.03, sampleCount: 6 },
  externalTopicTrendScore: 90,
  topicDemandScore: 80
};
const measuredRateWithoutAcceleration = {
  item: { video_code: 'MeasuredRate01', can_republish: true },
  ageHours: 30,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: true, value: 5000 },
  momentum: { playsPerMinute: null, viewsPerMinute: 0.02, viewsSampleCount: 3, sampleCount: 3 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 3 },
  externalTopicTrendScore: 90,
  topicDemandScore: 80
};
const lowTrendCandidate = {
  item: { video_code: 'LowTrend01', can_republish: true },
  ageHours: 30,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: true, value: 5000 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 10,
  topicDemandScore: 12
};
const tooOldCandidate = {
  item: { video_code: 'TooOld01', can_republish: true },
  ageHours: 80,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: true, value: 5000 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 90,
  topicDemandScore: 80
};
const stalledHighViewsFallbackCandidate = {
  item: { video_code: 'StalledHighViews01', can_republish: true },
  ageHours: 18,
  playMetric: { available: true, value: 0 },
  viewMetric: { available: true, value: 120000 },
  viewCounterStalled: true,
  accelerationEvidence: { metric: 'views', velocityPerMinute: 0, sampleCount: 6 },
  recencyMomentumEvidence: { passed: false, reason: 'age_adjusted_velocity_below_minimum' }
};
const highLikesFallbackCandidate = {
  item: { video_code: 'LikeFallback01', can_republish: true },
  ageHours: 18,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: true, value: 140 },
  momentum: { playsPerMinute: null, viewsPerMinute: null, sharesPerMinute: null, sampleCount: 1 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 48,
  topicDemandScore: 0
};
const highSharesFallbackCandidate = {
  item: { video_code: 'ShareFallback01', can_republish: true },
  ageHours: 20,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: true, value: 24 },
  likeMetric: { available: false, value: 0 },
  momentum: { playsPerMinute: null, viewsPerMinute: null, sharesPerMinute: null, sampleCount: 1 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 46,
  topicDemandScore: 0
};
const highAgeWeakPopularityCandidate = {
  item: { video_code: 'OldWeakPopularity01', can_republish: true },
  ageHours: 240,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: true, value: 10000 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 },
  momentum: { playsPerMinute: null, viewsPerMinute: null, sharesPerMinute: null, sampleCount: 1 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 90,
  topicDemandScore: 0
};
const detailQueueResult = buildCandidateDetailCheckQueue(
  [measuredCandidate, hintedCandidateA, weakMeasuredCandidate, measuredRateWithoutAcceleration, lowTrendCandidate, tooOldCandidate, stalledHighViewsFallbackCandidate, highLikesFallbackCandidate, highSharesFallbackCandidate, highAgeWeakPopularityCandidate],
  [measuredCandidate]
);
assert.deepEqual(
  detailQueueResult.candidatesForDetailCheck.map(entry => entry.item.video_code),
  ['Measured01', 'WeakMeasured01', 'StalledHighViews01', 'MeasuredRate01', 'LowTrend01', 'TooOld01', 'Hinted01', 'ShareFallback01', 'LikeFallback01'],
  'measured velocity stays first; otherwise rank by plays, views, shares, then likes using the strongest current counter'
);
assert.equal(detailQueueResult.permissionHintFallback.length, 8,
  'fallback accepts positive current counters even when measured velocity or trend score is weak');
assert.deepEqual(absoluteEngagementSnapshot(weakMeasuredCandidate), { metric: 'plays', value: 25 });
assert.deepEqual(absoluteEngagementSnapshot(stalledHighViewsFallbackCandidate), { metric: 'views', value: 120000 },
  'a positive cumulative view count stays eligible when the source counter has stalled');
assert.equal(isPermissionHintFallbackCandidate(stalledHighViewsFallbackCandidate), true,
  'a stalled counter is not a hard publication-selection veto; live detail permission remains required');
assert.equal(detailQueueResult.permissionHintFallback[0].item.video_code, 'WeakMeasured01',
  'the highest-priority positive counter leads the fallback queue');
assert.equal(isPermissionHintFallbackCandidate(highLikesFallbackCandidate), true,
  'high likes plus current trend evidence may enter fallback when no trustworthy play/view rate exists');
assert.equal(isPermissionHintFallbackCandidate(highSharesFallbackCandidate), true,
  'high shares plus current trend evidence may enter fallback when no trustworthy play/view rate exists');
assert.equal(isPermissionHintFallbackCandidate({
  ...highLikesFallbackCandidate,
  likeMetric: { available: true, value: 1000 },
  momentum: { playsPerMinute: null, viewsPerMinute: 0.02, viewsSampleCount: 3, sampleCount: 3 }
}), true, 'high likes remain eligible as an absolute-counter fallback when the measured view rate is sub-threshold');
assert.equal(isPermissionHintFallbackCandidate(highAgeWeakPopularityCandidate), false,
  'a 10-day-old video with only 10,000 cumulative views must not pass the age-adaptive popularity fallback');
assert.equal(isPermissionHintFallbackCandidate(weakMeasuredCandidate), true,
  'a weak measured rate falls back to its strongest observed counter');
assert.equal(isPermissionHintFallbackCandidate(measuredRateWithoutAcceleration), true,
  'a measured but sub-threshold view rate may fall back to its absolute counter');
assert.equal(isPermissionHintFallbackCandidate(lowTrendCandidate), true,
  'a positive view counter does not need a separate trend score in the fallback');
assert.equal(isPermissionHintFallbackCandidate(tooOldCandidate), true,
  'an 80-hour-old item remains inside the seven-day fallback window');
assert.equal(isPermissionHintFallbackCandidate(highAgeWeakPopularityCandidate), false,
  'an item outside the seven-day publication window cannot enter the fallback');


const persistedReserveNow = Date.parse('2026-12-07T05:10:00.000Z');
const persistedReserveCandidates = buildPersistedReserveFallbackCandidates([
  {
    sourceCode:'ReserveTrend01',
    sourceTitle:'ویدیوی فارسی محبوب با روند تازه',
    feedTag:'q-طنز',
    feedTagLabel:'طنز',
    ageHours:28,
    viewCount:1600,
    measuredMetric:null,
    velocityPerMinute:null,
    sampleCount:1,
    externalTopicTrendScore:61,
    topicDemandScore:0,
    rankingScore:42,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  },
  {
    sourceCode:'ReserveMeasured01',
    sourceTitle:'ویدیوی فارسی با سرعت اندازه‌گیری‌شده',
    feedTag:'q-آموزش',
    feedTagLabel:'آموزش',
    ageHours:30,
    playCount:1200,
    viewCount:5000,
    measuredMetric:'plays',
    velocityPerMinute:0.4,
    accelerationPerMinute:0.02,
    sampleCount:4,
    externalTopicTrendScore:20,
    topicDemandScore:0,
    rankingScore:65,
    reserveStatus:'measured_velocity_qualified',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  },
  {
    sourceCode:'ReserveLike01',
    sourceTitle:'ویدیوی محبوب با لایک بالا',
    ageHours:26,
    viewCount:null,
    shareCount:null,
    likeCount:320,
    measuredMetric:null,
    externalTopicTrendScore:48,
    rankingScore:39,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  },
  {
    sourceCode:'ReserveShare01',
    sourceTitle:'ویدیوی محبوب با اشتراک بالا',
    ageHours:26,
    viewCount:null,
    shareCount:55,
    likeCount:null,
    measuredMetric:null,
    externalTopicTrendScore:46,
    rankingScore:35,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  },
  {
    sourceCode:'ReserveOldWeak01',
    sourceTitle:'ویدیوی قدیمی با بازدید تجمعی متوسط',
    ageHours:240,
    viewCount:10000,
    shareCount:null,
    likeCount:null,
    measuredMetric:null,
    externalTopicTrendScore:90,
    rankingScore:90,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  },
  {
    sourceCode:'ReserveRetainedWithin24h01',
    sourceTitle:'نامزد مشاهده‌شده در ۲۴ ساعت اخیر',
    ageHours:24,
    viewCount:900,
    measuredMetric:null,
    externalTopicTrendScore:90,
    reserveStatus:'absolute_engagement_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-06T22:00:00.000Z'
  },
  {
    sourceCode:'ReserveExpired01',
    sourceTitle:'نامزد منقضی‌شده بیش از ۲۴ ساعت',
    ageHours:24,
    viewCount:2000,
    measuredMetric:null,
    externalTopicTrendScore:90,
    reserveStatus:'absolute_engagement_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-06T04:00:00.000Z'
  },
  {
    sourceCode:'ReserveWeakTrend01',
    sourceTitle:'نامزد بدون سیگنال روند کافی',
    ageHours:24,
    viewCount:900,
    measuredMetric:null,
    externalTopicTrendScore:12,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  },
  {
    sourceCode:'ReserveNoRecheck01',
    sourceTitle:'نامزد بدون الزام بازبینی زنده',
    ageHours:24,
    viewCount:900,
    measuredMetric:null,
    externalTopicTrendScore:90,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:false,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  }
], persistedReserveNow);
assert.deepEqual(
  persistedReserveCandidates.map(entry => entry.item.video_code),
  ['ReserveMeasured01','ReserveTrend01','ReserveWeakTrend01','ReserveRetainedWithin24h01','ReserveShare01','ReserveLike01'],
  'the persisted reserve ranks measured velocity first, keeps observations inside 24 hours, then checks the strongest cumulative counters'
);
assert.equal(persistedReserveCandidates[0].accelerationEvidence.passed, true,
  'a persisted measured-velocity candidate retains its measured qualification for live detail recheck');
assert.equal(persistedReserveCandidates[1].item.can_republish, false,
  'persisted reserve metadata is not treated as authorization');
assert.deepEqual(persistedReserveCandidates[1].absoluteEngagement, { metric: 'views', value: 1600 });
assert.deepEqual(persistedReserveCandidates[2].absoluteEngagement, { metric: 'views', value: 900 });
assert.deepEqual(persistedReserveCandidates[3].absoluteEngagement, { metric: 'views', value: 900 },
  'a reserve candidate observed seven hours ago remains inside the new 24-hour retention window');
assert.equal(persistedReserveCandidates.some(entry => entry.item.video_code === 'ReserveExpired01'), false,
  'a candidate whose last observation is older than 24 hours is expired from the reserve');
assert.equal(persistedReserveCandidates[4].shareMetric.value, 55,
  'the persistent reserve preserves a high-share counter for live detail recheck');
assert.equal(persistedReserveCandidates[5].likeMetric.value, 320,
  'the persistent reserve preserves a high-like counter for live detail recheck');
assert.equal(persistedReserveCandidates.some(entry => entry.item.video_code === 'ReserveOldWeak01'), false,
  'a stale low-popularity candidate must not re-enter from the persistent reserve');
assert.equal(persistedReserveCandidates[1].ageHours, 28 + (10 / 60),
  'the reserve candidate age advances while the candidate is retained');

const attemptedReserveCandidates = buildPersistedReserveFallbackCandidates([
  {
    sourceCode:'ReserveAlreadyPosted',
    sourceTitle:'قبلاً ارسال شده',
    ageHours:24,
    viewCount:900,
    measuredMetric:null,
    externalTopicTrendScore:90,
    reserveStatus:'trend_plus_popularity_fallback',
    requiresLiveDetailAndPermissionRecheck:true,
    lastObservedAt:'2026-12-07T05:00:00.000Z'
  }
], persistedReserveNow, 5, {
  posts:[{sourceCode:'ReserveAlreadyPosted',status:'public_verified'}]
});
assert.equal(attemptedReserveCandidates.length, 0,
  'a source already submitted or published must never be revived from reserve');

const rejectionAudit = buildFiloRejectionAuditRecord({
  sourceCode:'AbC1234',
  sourceTitle:'عنوان اصلی منبع',
  score:87.5,
  attemptResult:{
    status:'rejected_by_filo',
    reason:'طول عنوان ویدیو بسیار کم است!',
    httpStatus:200,
    responseDiagnostics:{bodyKeys:['r'],r:'طول عنوان ویدیو بسیار کم است!'},
    publishPayload:{title:'عنوان واقعی ارسال‌شده برای فیلو',description:'شرح آزمایشی'}
  },
  attemptedAt:'2026-12-04T10:00:00.000Z'
});
assert.equal(rejectionAudit.sourceCode,'AbC1234');
assert.equal(rejectionAudit.sourceTitle,'عنوان اصلی منبع');
assert.equal(rejectionAudit.attemptedTitle,'عنوان واقعی ارسال‌شده برای فیلو');
assert.equal(rejectionAudit.attemptedTitleLength,'عنوان واقعی ارسال‌شده برای فیلو'.length);
assert.equal(rejectionAudit.score,87.5);
assert.equal(rejectionAudit.reason,'طول عنوان ویدیو بسیار کم است!');
assert.equal(rejectionAudit.httpStatus,200);
assert.equal(rejectionAudit.attemptedAt,'2026-12-04T10:00:00.000Z');
assert.deepEqual(rejectionAudit.responseDiagnostics,{bodyKeys:['r'],r:'طول عنوان ویدیو بسیار کم است!'});

const missingAttemptTitle = buildFiloRejectionAuditRecord({
  sourceCode:'Source01',
  attemptResult:{reason:'unknown rejection'}
});
assert.equal(missingAttemptTitle.attemptedTitle,null);
assert.equal(missingAttemptTitle.attemptedTitleLength,0,
  'older or incomplete rejection responses must remain auditable without inventing a title');

const valid = {
  video_code: 'AbC1234',
  title: 'یک چالش بامزه و غیرمنتظره در مسابقه فوتبال',
  description: 'لحظه جالب و خنده دار مسابقه',
  category_id: 6,
  duration: 28,
  visit_count: 1200,
  play_count: 900,
  share_count: 20,
  create_date: '۲ ساعت پیش',
  can_republish: 1,
  is_publish_able: 1,
  active: 1,
  status_id: 1,
  file_deleted: 0,
  only_in_filo: 0,
  has_audio: 1,
  can_make_money: 1
};

assert.equal(ageHours({ create_date: '۲ ساعت پیش' }), 2);
assert.equal(ageHours({ create_date: ' نیم ساعت پیش' }), 0.5,
  'half-hour Persian relative timestamps must be parsed as fresh, reliable age evidence');
assert.equal(ageHours({ create_date: 'نصف ساعت پیش' }), 0.5,
  'the common Persian half-hour synonym must be supported');
const jalaliNow = Date.parse('2026-11-05T06:30:00.000Z');
assert.equal(ageHours({ create_date: '۱۴۰۵/۰۸/۱۴ ساعت ۰۹:۳۰' }, jalaliNow), 0.5,
  'Jalali timestamps must also drive candidate ranking and the one-week freshness window');
assert.equal(ageHours({ create_date: '۱۴۰۵/۰۸/۱۴' }, jalaliNow), 10,
  'date-only Jalali values use the conservative start of the Tehran day');
const ageWindowNow = Date.parse('2026-11-05T12:00:00.000Z');
const timestampSeconds = Math.floor((ageWindowNow - 70 * 60 * 60 * 1000) / 1000);
const timestampFeedItem = normalizeVideoFeedItem({
  v: 'Epoch70', t: 'ویدئوی دارای زمان یونیکس', timestamp: timestampSeconds
});
assert.equal(timestampFeedItem.create_date_source, 'timestamp');
assert.equal(ageHours(timestampFeedItem, ageWindowNow), 70,
  'numeric Unix timestamps in seconds must be parsed as reliable publication dates');
assert.equal(ageHours({ create_date: 'زمان انتشار نامشخص' }, ageWindowNow), Number.POSITIVE_INFINITY,
  'unknown dates must not receive a fabricated 36-hour age and enter the one-week detail-probe window');
assert.equal(ageHours({
  create_date: Math.floor((ageWindowNow + 2 * 60 * 60 * 1000) / 1000)
}, ageWindowNow), Number.POSITIVE_INFINITY,
  'future timestamps beyond clock-skew tolerance must be rejected');

const globalObservationAt = Date.parse('2026-11-05T10:00:00.000Z');
const globalSearchState = {
  updatedAt: new Date(globalObservationAt).toISOString(),
  items: {
    Global01: {
      v: 'Global01', t: 'یک ویدئوی ترند از جست‌وجوی سراسری فیلو',
      c: 6, du: 28, vc: 100, pd: 10, hst: 1, co: 1, cr: 1, ac: 1,
      category_name: 'طنز',
      lastMetricsFetchedAt: new Date(globalObservationAt).toISOString(),
      globalTrendSearchMatches: [{ query: 'طنز ترند', trendTitle: 'طنز ترند' }]
    },
    GlobalStale: {
      v: 'GlobalStale', t: 'نامزد قدیمی', vc: 100,
      lastMetricsFetchedAt: new Date(globalObservationAt - 40 * 60000).toISOString()
    },
    GlobalFuture: {
      v: 'GlobalFuture', t: 'نامزد دارای زمان آینده', vc: 100,
      lastMetricsFetchedAt: new Date(globalObservationAt + 6 * 60000).toISOString()
    }
  }
};
const freshGlobalCandidates = extractFreshGlobalSearchCandidates(
  globalSearchState, globalObservationAt + 5 * 60000, 25 * 60000
);
assert.equal(freshGlobalCandidates.length, 1,
  'only cached global-search metrics observed in the freshness window may enter the native queue');
assert.equal(freshGlobalCandidates[0].video_code, 'Global01');
assert.equal(freshGlobalCandidates[0].category_id, 6,
  'compact Filo category aliases must be normalized before global candidates are ranked');
assert.equal(freshGlobalCandidates[0].play_count, 10);
assert.equal(freshGlobalCandidates[0].feed_tag_label, 'طنز');
assert.equal(freshGlobalCandidates[0].sourceObservationAt, new Date(globalObservationAt).toISOString());

const globalMomentumState = { candidateMomentum: {} };
const globalFirstCycleAt = globalObservationAt + 5 * 60000;
updateCandidateMomentum(globalMomentumState, freshGlobalCandidates, globalFirstCycleAt);
assert.equal(globalMomentumState.candidateMomentum.Global01.samples.length, 1);
assert.equal(globalMomentumState.candidateMomentum.Global01.samples[0].at,
  new Date(globalObservationAt).toISOString(),
  'the metric sample must retain the original API observation timestamp');
updateCandidateMomentum(globalMomentumState, freshGlobalCandidates, globalFirstCycleAt + 5 * 60000);
assert.equal(globalMomentumState.candidateMomentum.Global01.samples.length, 1,
  're-reading an unchanged cached observation must not manufacture an independent sample');

const secondGlobalObservation = {
  ...freshGlobalCandidates[0],
  play_count: 30,
  visit_count: 200,
  sourceObservationAt: new Date(globalObservationAt + 15 * 60000).toISOString()
};
updateCandidateMomentum(globalMomentumState, [secondGlobalObservation], globalObservationAt + 20 * 60000);
assert.equal(globalMomentumState.candidateMomentum.Global01.samples.length, 2,
  'a new, later API observation must be counted as a new independent sample');
assert.equal(globalMomentumState.candidateMomentum.Global01.samples[1].plays, 30);

const thirdGlobalObservation = {
  ...secondGlobalObservation,
  play_count: 80,
  visit_count: 400,
  sourceObservationAt: new Date(globalObservationAt + 30 * 60000).toISOString()
};
updateCandidateMomentum(globalMomentumState, [thirdGlobalObservation], globalObservationAt + 35 * 60000);
assert.equal(globalMomentumState.candidateMomentum.Global01.samples.length, 3,
  'three separate global-search API observations should build a valid momentum history');
assert.ok(globalMomentumState.candidateMomentum.Global01.lastSourceObservationAt);

const windowMomentumState = { candidateMomentum: {} };
const windowRank = rankCandidatesByMomentum([
  { video_code:'Window70', title:'ویدئوی دارای تاریخ معتبر', create_date:'۷۰ ساعت پیش', visit_count:100, plays:10 },
  { video_code:'Window169', title:'ویدئوی خارج از پنجرهٔ هفت‌روزه', create_date:'۱۶۹ ساعت پیش', visit_count:100, plays:10 },
  { video_code:'UnknownAge', title:'ویدئوی بدون تاریخ قابل‌اعتماد', visit_count:100, plays:10 },
  { video_code:'FutureAge', title:'ویدئوی دارای تاریخ آینده', timestamp:Math.floor((ageWindowNow + 60*60*1000)/1000), visit_count:100, plays:10 }
], windowMomentumState, ageWindowNow);
assert.deepEqual(windowRank.map(entry => entry.item.video_code), ['Window70'],
  'only reliably dated candidates within the seven-day window may be ranked for publication');
const unknownSecond = rankCandidatesByMomentum([
  { video_code:'UnknownAge', title:'ویدئوی بدون تاریخ قابل‌اعتماد', visit_count:120, plays:20 }
], windowMomentumState, ageWindowNow + 5*60*1000);
assert.equal(unknownSecond.length, 0,
  'unknown-age sources remain discovery-only regardless of metric sample count');
const unknownThird = rankCandidatesByMomentum([
  { video_code:'UnknownAge', title:'ویدئوی بدون تاریخ قابل‌اعتماد', visit_count:160, plays:40 }
], windowMomentumState, ageWindowNow + 10*60*1000);
assert.equal(unknownThird.length, 0,
  'unknown-age sources must never enter automatic publication, even after three metric samples');

const recencyFresh = candidateRecencyMomentumEvidence({
  ageHours: 4,
  accelerationEvidence: { passed:true, velocityPerMinute:0.06, accelerationPerMinute:0.01, sampleCount:3, metric:'plays' }
});
assert.equal(recencyFresh.passed,true, 'fresh content with measured velocity should qualify');
const recencyFreshFlat = candidateRecencyMomentumEvidence({
  ageHours: 4,
  accelerationEvidence: { passed:true, velocityPerMinute:0.06, accelerationPerMinute:0, sampleCount:3, metric:'plays' }
});
assert.equal(recencyFreshFlat.passed,true,
  'fresh content does not need positive acceleration when three samples prove positive velocity');
const recencyMidAge = candidateRecencyMomentumEvidence({
  ageHours: 48,
  accelerationEvidence: { passed:true, velocityPerMinute:0.06, accelerationPerMinute:0.01, sampleCount:4, metric:'plays' }
});
assert.equal(recencyMidAge.passed,true,
  'known-age content with three independent samples and velocity above 0.05 per minute qualifies without requiring positive acceleration');
const viewAccelerationFallback = candidateAccelerationEvidence({
  playMetric:{available:true,value:500}, playCounterZeroStalled:false,
  momentum:{playsSampleCount:2,playsPerMinute:1,playsAccelerationAvailable:false,playsAccelerationPerMinute:0,
    viewsSampleCount:3,viewsPerMinute:2,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:0.2}
});
assert.equal(viewAccelerationFallback.metric,'views','view acceleration is fallback when play acceleration cannot be calculated');
assert.equal(viewAccelerationFallback.passed,true);

const shareAccelerationFallback = candidateAccelerationEvidence({
  playMetric:{available:false,value:null},
  viewMetric:{available:false,value:null},
  shareMetric:{available:true,value:45},
  momentum:{sharesSampleCount:3,sharesPerMinute:0.05,sharesAccelerationAvailable:true,sharesAccelerationPerMinute:0.01}
});
assert.equal(shareAccelerationFallback.metric,'shares',
  'observed share velocity is the third metric only when both play and view counters are unavailable');
assert.equal(shareAccelerationFallback.passed,true,
  'one or more measured shares per hour across independent samples can qualify as the final counter fallback');
const shareTopicDemand = summarizeTopicDemand([
  { topicKey:'share-topic', accelerationEvidence:shareAccelerationFallback,
    momentum:{sharesPerMinute:0.05,sharesAccelerationPerMinute:0.01} }
])['share-topic'];
assert.equal(shareTopicDemand.averageVelocity,0.05,
  'topic-level summaries must report shares per minute for share-qualified candidates');
assert.equal(shareTopicDemand.averageAcceleration,0.01,
  'topic-level summaries must report share acceleration rather than reading a missing view rate');
assert.equal(candidateRecencyMomentumEvidence({
  ageHours:4,
  accelerationEvidence:shareAccelerationFallback
}).passed,true,
  'the recency gate must apply the share-specific minimum rate rather than the higher play/view threshold');

const slowViewMustNotFallThroughToShares = candidateAccelerationEvidence({
  playMetric:{available:false,value:null},
  viewMetric:{available:true,value:500},
  shareMetric:{available:true,value:45},
  momentum:{
    viewsSampleCount:3,viewsPerMinute:0.01,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:0.01,
    sharesSampleCount:3,sharesPerMinute:4,sharesAccelerationAvailable:true,sharesAccelerationPerMinute:1
  }
});
assert.equal(slowViewMustNotFallThroughToShares.metric,'views');
assert.equal(slowViewMustNotFallThroughToShares.passed,false,
  'a weak but available view counter must not be bypassed by a faster share counter');

const playCounterMustRemainPrimary = candidateAccelerationEvidence({
  playMetric:{available:true,value:100},
  viewMetric:{available:false,value:null},
  shareMetric:{available:true,value:45},
  playCounterZeroStalled:false,
  momentum:{
    playsSampleCount:3,playsPerMinute:0,playsAccelerationAvailable:true,playsAccelerationPerMinute:0,
    sharesSampleCount:3,sharesPerMinute:4,sharesAccelerationAvailable:true,sharesAccelerationPerMinute:1
  }
});
assert.equal(playCounterMustRemainPrimary.metric,'plays');
assert.equal(playCounterMustRemainPrimary.passed,false,
  'a present non-stalled play counter remains authoritative even when shares grow');

const shareMetricState = {candidateMomentum:{}};
const shareMetricStart = Date.parse('2026-11-06T04:00:00.000Z');
const shareMetricBase = {
  video_code:'ShareRate01',
  title:'مهارت غیرمنتظره در فوتبال',
  create_date:'۲ ساعت پیش',
  share_count:0
};
for (const [minute, shares] of [[0,0],[5,5],[10,20],[15,45]]) {
  updateCandidateMomentum(shareMetricState,[{...shareMetricBase,share_count:shares}],shareMetricStart+minute*60000);
}
const shareRate = shareMetricState.candidateMomentum.ShareRate01.lastRate;
assert.equal(shareRate.sharesAvailable,true);
assert.equal(shareRate.sharesSampleCount,4);
assert.ok(shareRate.sharesPerMinute > 0);
assert.equal(shareRate.playsPerMinute,null);
assert.equal(shareRate.viewsPerMinute,null);
const shareRank = rankCandidatesByMomentum(
  [{...shareMetricBase,share_count:45}],
  shareMetricState,
  shareMetricStart+15*60000
);
assert.equal(shareRank.length,1);
assert.equal(shareRank[0].accelerationEvidence.metric,'shares');
assert.equal(shareRank[0].growthGatePassed,true,
  'a candidate with no play/view counters may qualify through measured share growth only');

const likeMetricState = { candidateMomentum:{} };
const likeMetricBase = {
  video_code:'LikeRate01',
  title:'واکنش طنز با رشد لایک',
  create_date:'۲ ساعت پیش',
  favorite_count:0
};
for (const [minute, likes] of [[0,0],[5,5],[10,20],[15,45]]) {
  updateCandidateMomentum(likeMetricState,[{...likeMetricBase,favorite_count:likes}],shareMetricStart+minute*60000);
}
const unopposedLikeRate = likeMetricState.candidateMomentum.LikeRate01.lastRate;
assert.equal(unopposedLikeRate.likesAvailable,true);
assert.equal(unopposedLikeRate.likesSampleCount,4);
assert.ok(unopposedLikeRate.likesPerMinute > 0);
assert.equal(unopposedLikeRate.playsPerMinute,null);
assert.equal(unopposedLikeRate.viewsPerMinute,null);
const likeRank = rankCandidatesByMomentum(
  [{...likeMetricBase,favorite_count:45}],
  likeMetricState,
  shareMetricStart+15*60000
);
assert.equal(likeRank.length,1);
assert.equal(likeRank[0].accelerationEvidence.metric,'likes');
assert.equal(likeRank[0].growthGatePassed,true,
  'measured like velocity may qualify only after play, view and share counters are unavailable');

const likeCannotBypassViewState = { candidateMomentum:{} };
const likeCannotBypassViewBase = {
  video_code:'LikeNoViewOverride01',
  title:'رشد لایک اما بازدید با سرعت پایین',
  create_date:'۲ ساعت پیش',
  visit_count:100,
  favorite_count:0
};
for (const [minute, likes, views] of [[0,0,100],[10,10,100],[20,25,100],[30,50,101]]) {
  updateCandidateMomentum(likeCannotBypassViewState,[{
    ...likeCannotBypassViewBase,favorite_count:likes,visit_count:views
  }],shareMetricStart+minute*60000);
}
const likeCannotBypassViewRank = rankCandidatesByMomentum(
  [{...likeCannotBypassViewBase,favorite_count:50,visit_count:101}],
  likeCannotBypassViewState,
  shareMetricStart+30*60000
);
assert.equal(likeCannotBypassViewRank.length,1);
assert.equal(likeCannotBypassViewRank[0].viewCounterStalled,false);
assert.ok(likeCannotBypassViewRank[0].momentum.viewsPerMinute > 0);
assert.ok(likeCannotBypassViewRank[0].momentum.viewsPerMinute < 0.05);
assert.equal(likeCannotBypassViewRank[0].accelerationEvidence.metric,'views');
assert.equal(likeCannotBypassViewRank[0].accelerationEvidence.passed,false);
assert.equal(likeCannotBypassViewRank[0].growthGatePassed,false,
  'likes must not bypass a present, non-stalled view counter even when measured view velocity is below threshold');

const stalledViewShareState = { candidateMomentum:{} };
const stalledViewShareBase = {
  video_code:'ShareAfterFlatView01',
  title:'مهارت ورزشی با رشد اشتراک',
  create_date:'۲ ساعت پیش',
  play_count:0,
  visit_count:100,
  share_count:0
};
for (const [minute, shares] of [[0,0],[5,5],[10,20],[15,45]]) {
  updateCandidateMomentum(stalledViewShareState,[{
    ...stalledViewShareBase, share_count:shares
  }],shareMetricStart+minute*60000);
}
const stalledViewShareRank = rankCandidatesByMomentum(
  [{...stalledViewShareBase,share_count:45}],
  stalledViewShareState,
  shareMetricStart+15*60000
);
assert.equal(stalledViewShareRank.length,1);
assert.equal(stalledViewShareRank[0].viewCounterStalled,true,
  'a view counter unchanged across three independent samples must be marked stalled');
assert.equal(stalledViewShareRank[0].playCounterZeroStalled,true,
  'a zero play counter unchanged across independent samples may use the share fallback');
assert.equal(stalledViewShareRank[0].accelerationEvidence.metric,'shares',
  'measured share velocity may be used when play count is zero-stalled and views are demonstrably flat');
assert.equal(stalledViewShareRank[0].growthGatePassed,true);

const likesMetricState = { candidateMomentum:{} };
const likesMetricBase = {
  video_code:'LikeRate01',
  title:'ویدئوی فارسی با رشد علاقه‌مندی',
  create_date:'۲ ساعت پیش',
  play_count:0,
  visit_count:100,
  share_count:20,
  favorite_count:0
};
for (const [minute, likes] of [[0,0],[5,10],[10,25],[15,50]]) {
  updateCandidateMomentum(likesMetricState,[{
    ...likesMetricBase, favorite_count:likes
  }],shareMetricStart+minute*60000);
}
const likeRate = likesMetricState.candidateMomentum.LikeRate01?.lastRate;
assert.equal(likeRate.likesAvailable,true);
assert.equal(likeRate.likesSampleCount,4);
assert.ok(likeRate.likesPerMinute >= 0.1,
  'likes must have a positive, measured rate before entering the fourth fallback tier');
assert.equal(likeRate.playsPerMinute,0);
const likeFallbackRank = rankCandidatesByMomentum(
  [{...likesMetricBase,favorite_count:50}],
  likesMetricState,
  shareMetricStart+15*60000
);
assert.equal(likeFallbackRank.length,1);
assert.equal(likeFallbackRank[0].viewCounterStalled,true);
assert.equal(likeFallbackRank[0].shareCounterStalled,true);
assert.equal(likeFallbackRank[0].playCounterZeroStalled,true,
  'a zero play counter must be proven stalled before the lower-priority like fallback');
assert.equal(likeFallbackRank[0].accelerationEvidence.metric,'likes');
assert.equal(likeFallbackRank[0].growthGatePassed,true,
  'a measured like breakout may qualify only after play, view and share counters are flat');
assert.equal(candidateRecencyMomentumEvidence({
  ageHours:2,accelerationEvidence:likeFallbackRank[0].accelerationEvidence
}).passed,true);


const permissionProbeNow = Date.parse('2026-12-07T10:00:00.000Z');
const probeCandidate = {
  item: {
    video_code: 'ProbeFresh01',
    title: 'ویدئوی تازه با مجوز پیشنهادی',
    can_republish: 1,
    create_date: new Date(permissionProbeNow - 2 * 60 * 60 * 1000).toISOString()
  },
  ageHours: 2,
  feedHintScore: 5,
  rankingScore: 50
};
const permissionProbeQueue = buildPermissionHintMetricProbeQueue([
  probeCandidate,
  {
    ...probeCandidate,
    item: { ...probeCandidate.item, video_code: 'ProbeFresh02', create_date: new Date(permissionProbeNow - 5 * 60 * 60 * 1000).toISOString() },
    ageHours: 5,
    feedHintScore: 4
  },
  {
    ...probeCandidate,
    item: { ...probeCandidate.item, video_code: 'ProbeNoPermission', can_republish: 0 }
  },
  {
    ...probeCandidate,
    item: { ...probeCandidate.item, video_code: 'ProbeOld', create_date: new Date(permissionProbeNow - 8 * 24 * 60 * 60 * 1000).toISOString() },
    ageHours: 192
  },
  {
    ...probeCandidate,
    item: { ...probeCandidate.item, video_code: 'ProbeAlreadyQueued' }
  },
  {
    ...probeCandidate,
    item: { ...probeCandidate.item, video_code: 'ProbeAlreadyAttempted' }
  }
], [
  { item: { video_code: 'ProbeAlreadyQueued' } }
], {
  posts: [{ sourceCode: 'ProbeAlreadyAttempted', status: 'submitted_pending_approval' }]
}, permissionProbeNow, 4);
assert.deepEqual(permissionProbeQueue.map(entry => entry.item.video_code), [
  'ProbeFresh01', 'ProbeFresh02'
], 'only fresh, feed-permission-hinted, non-duplicate candidates may enter the bounded detail-probe lane');
assert.ok(permissionProbeQueue.every(entry => entry.detailProbeOnly === true));
assert.ok(permissionProbeQueue.every(entry => entry.selectionMode === 'explicit_permission_metric_probe'));
assert.ok(permissionProbeQueue.every(entry => !entry.recencyMomentumEvidence || entry.recencyMomentumEvidence.passed !== true),
  'a probe hint must not be presented as measured growth or publication authorization');

const detailEnrichmentState = { candidateMomentum: {} };
const detailEnrichmentNow = permissionProbeNow + 5 * 60 * 1000;
updateCandidateMomentum(detailEnrichmentState, [{
  video_code: 'DetailEnrich01',
  visit_count: 100,
  play_count: 0
}], detailEnrichmentNow);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples.length, 1);
const detailEnrichedRates = updateCandidateMomentum(detailEnrichmentState, [{
  video_code: 'DetailEnrich01',
  visit_count: 100,
  play_count: 0,
  share_count: 18,
  favorite_count: 42
}], detailEnrichmentNow);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples.length, 1,
  'detail counters enrich the same cycle sample and must not manufacture a second observation');
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].shares, 18);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].sharesAvailable, true);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].likes, 42);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].likesAvailable, true);
assert.equal(detailEnrichedRates.DetailEnrich01.sharesSampleCount, 1);
assert.equal(detailEnrichedRates.DetailEnrich01.likesSampleCount, 1);

const negativePlayAcceleration = candidateAccelerationEvidence({
  playMetric:{available:true,value:500}, playCounterZeroStalled:false,
  momentum:{playsSampleCount:3,playsPerMinute:2,playsAccelerationAvailable:true,playsAccelerationPerMinute:-0.2,
    viewsSampleCount:3,viewsPerMinute:3,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:0.5}
});
assert.equal(negativePlayAcceleration.metric,'plays','play remains authoritative when its counter is available');
assert.equal(negativePlayAcceleration.passed,true,
  'positive measured play velocity remains evidence even when acceleration is not positive');
assert.equal(candidateRecencyMomentumEvidence({
  ageHours:48, accelerationEvidence:negativePlayAcceleration
}).passed,true,
  'older content with positive measured velocity remains eligible even when acceleration is negative');
const recencyMidAgeFlat = candidateRecencyMomentumEvidence({
  ageHours: 48,
  accelerationEvidence: { passed:true, velocityPerMinute:0.10, accelerationPerMinute:0, sampleCount:4, metric:'plays' }
});
assert.equal(recencyMidAgeFlat.passed,true,
  'flat acceleration must not veto an independently measured positive rate');
const staleLowMomentum = candidateRecencyMomentumEvidence({
  ageHours: 96,
  accelerationEvidence: { passed:true, velocityPerMinute:0.06, accelerationPerMinute:0.03, sampleCount:6, metric:'views' }
});
assert.equal(staleLowMomentum.passed,false,
  'a back-catalog video below the adjusted 4.8 views/hour floor must not qualify as a current trend');
const staleThresholdMomentum = candidateRecencyMomentumEvidence({
  ageHours: 96,
  accelerationEvidence: { passed:true, velocityPerMinute:0.08, accelerationPerMinute:0.01, sampleCount:6, metric:'views' }
});
assert.equal(staleThresholdMomentum.passed,true,
  'a back-catalog video at the adjusted measured-velocity floor may proceed to the unchanged permission and quality gates');
const staleStrongMomentum = candidateRecencyMomentumEvidence({
  ageHours: 96,
  accelerationEvidence: { passed:true, velocityPerMinute:0.13, accelerationPerMinute:0.02, sampleCount:6, metric:'views' }
});
assert.equal(staleStrongMomentum.passed,true);
const sevenDayBoundaryMomentum = candidateRecencyMomentumEvidence({
  ageHours: 168,
  accelerationEvidence: { passed:true, velocityPerMinute:0.05, accelerationPerMinute:-0.05, sampleCount:3, metric:'views' }
});
assert.equal(sevenDayBoundaryMomentum.passed,false,
  'a seven-day-old item at the weak base velocity floor must remain in reserve, not auto-publish');
const belowVelocityFloor = candidateRecencyMomentumEvidence({
  ageHours: 96,
  accelerationEvidence: { passed:true, velocityPerMinute:0.049, accelerationPerMinute:0.2, sampleCount:6, metric:'views' }
});
assert.equal(belowVelocityFloor.passed,false,
  'positive acceleration must not rescue a measured velocity below the minimum floor');

const permissionHintFallbackEligible = {
  item: { can_republish: 1, title: 'ویدئوی دارای مجوز بازنشر' },
  ageHours: 48,
  playMetric: { available: false, value: null },
  viewMetric: { available: true, value: 1600 },
  accelerationEvidence: { metric: null, velocityPerMinute: null, sampleCount: 1 },
  externalTopicTrendScore: 45,
  topicDemandScore: 20
};
assert.equal(isPermissionHintFallbackCandidate(permissionHintFallbackEligible), true,
  'a recent, high-view source with a strong trend signal can proceed to detail checks when velocity is unavailable');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  item: { ...permissionHintFallbackEligible.item, can_republish: 0 }
}), true, 'a false feed permission bit must not suppress a bounded detail probe because the detail endpoint is authoritative');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  item: { title: 'ویدئوی دارای مجوز بازنشر' }
}), true, 'a missing feed permission bit must not suppress a bounded detail probe');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  playMetric: { available: false, value: null },
  viewMetric: { available: false, value: null }
}), false, 'the detail probe must require at least one current numeric source counter');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  ageHours: 72
}), true, 'the trend-only fallback includes content through the 72-hour freshness boundary');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  ageHours: 73,
  viewMetric: { available: true, value: 6000 }
}), true, 'the trend-only fallback can include dated popular content beyond 72 hours only with the higher age-adjusted view threshold');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  ageHours: 30 * 24 + 1
}), false, 'the trend-only fallback must exclude content older than 30 days');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  ageHours: 10 * 24,
  viewMetric: { available: true, value: 400 }
}), false, 'the third-tier popularity fallback still requires at least 500 current views');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  momentum: { playsPerMinute: null, viewsPerMinute: null, playsSampleCount: 3, viewsSampleCount: 3 }
}), true, 'null velocity values mean the metric is unavailable and permit the bounded popularity fallback');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  ageHours: Number.POSITIVE_INFINITY
}), false, 'unknown-age sources must not use the detail probe fallback');
assert.equal(isPermissionHintFallbackCandidate({
  ...permissionHintFallbackEligible,
  accelerationEvidence: { passed: false, sampleCount: 0 },
  momentum: { sampleCount: 0 }
}), true, 'a current numeric feed counter is sufficient for detail-only probing without a velocity history');
const unknownFastMomentum = candidateRecencyMomentumEvidence({
  ageHours:Number.POSITIVE_INFINITY,
  accelerationEvidence: { passed:true, velocityPerMinute:0.15, accelerationPerMinute:0.01, sampleCount:5, metric:'views' }
});
assert.equal(unknownFastMomentum.passed,true);
assert.equal(candidateRecencyMomentumEvidence({
  ageHours:Number.POSITIVE_INFINITY,
  accelerationEvidence: { passed:true, velocityPerMinute:0.10, accelerationPerMinute:0.01, sampleCount:5, metric:'views' }
}).passed,false);

const backfillNow = Date.parse('2026-11-05T12:00:00.000Z');
const tenDayOldTimestamp = Math.floor((backfillNow - 10 * 24 * 60 * 60 * 1000) / 1000);
assert.equal(isWithinFiloTrendBackfillWindow({
  video_code: 'OldTrend01',
  title: 'ویدئوی فارسی ترند با بازدید زیاد',
  timestamp: tenDayOldTimestamp,
  visit_count: 1500
}, backfillNow), true, 'a dated ten-day-old item with a current high counter may enter trend backfill');
assert.equal(isWithinFiloTrendBackfillWindow({
  video_code: 'OldTrend02',
  title: 'ویدئوی فارسی کم بازدید اما دارای شمارندهٔ معتبر',
  timestamp: tenDayOldTimestamp,
  visit_count: 400
}, backfillNow), true,
  'a current counter must allow measured-velocity evaluation even when lifetime views are low');
assert.equal(isWithinFiloTrendBackfillWindow({
  video_code: 'UnknownTrend',
  title: 'ویدئوی بدون تاریخ',
  visit_count: 1500
}, backfillNow), false, 'unknown-age items must remain excluded from automatic trend backfill');

const ageDiagnostic = summarizeFeedAgeDiagnostics([
  normalizeVideoFeedItem({v:'Age70A',cd:'۷۰ ساعت پیش'}),
  normalizeVideoFeedItem({v:'Age73B',cd:'۷۳ ساعت پیش'}),
  normalizeVideoFeedItem({v:'NoDate1',t:'بدون تاریخ'})
], ageWindowNow, 72);
assert.equal(ageDiagnostic.reliableAgeItems,2);
assert.equal(ageDiagnostic.withinLookback,1);
assert.equal(ageDiagnostic.outsideLookback,1);
assert.equal(ageDiagnostic.unknownAgeItems,1);
assert.equal(ageDiagnostic.sourceFieldCounts.cd,2);
assert.equal(shouldStartPublishingCycle(null, Date.parse('2026-11-05T04:20:00.000Z')), true,
  'the first publishing cycle should start immediately');
assert.equal(shouldStartPublishingCycle('2026-11-05T04:17:00.000Z',
  Date.parse('2026-11-05T04:17:01.000Z')), false,
  'a duplicate dispatch one second later must not start another expensive discovery cycle');
assert.equal(shouldStartPublishingCycle('2026-11-05T04:17:00.000Z',
  Date.parse('2026-11-05T04:20:59.999Z')), false,
  'the duplicate-start gate remains closed immediately before the 4-minute sample boundary');
assert.equal(shouldStartPublishingCycle('2026-11-05T04:17:00.000Z',
  Date.parse('2026-11-05T04:21:00.000Z')), true,
  'a new scan is eligible after the 4-minute sample boundary, preserving intended 5-minute discovery cycles');
assert.equal(shouldStartPublishingCycle('2026-11-05T04:18:00.000Z',
  Date.parse('2026-11-05T04:17:59.000Z')), false,
  'a future prior-cycle timestamp is rejected to guard against clock skew');
assert.equal(feedCandidateEligible(valid, { posts: [] }), true);
const prefilterDuplicateLedger = {
  posts: [{
    sourceCode: 'OriginalSource01',
    status: 'public_verified',
    sourceTitle: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
    repostTitle: 'پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده',
    submittedAt: '2026-12-06T12:55:34.438Z'
  }]
};
assert.equal(feedCandidateEligible({
  ...valid,
  video_code: 'DifferentID99',
  title: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم'
}, prefilterDuplicateLedger), false,
'a different source ID must not permit the same story to be republished under a new video code');
assert.equal(feedCandidateEligible({ ...valid, video_code:'Military01', title:'فیلم/ لحظه رهگیری و انهدام پهپاد MQ۹ آمریکایی در شرق تنگه هرمز' }, { posts:[] }), true,
  'conflict reporting remains discoverable; actual content and Filo permissions are checked later');
assert.equal(feedCandidateEligible({ ...valid, video_code:'Military02', title:'ویدئوی سرگرم‌کننده', feed_tag_label:'سپاه پاسداران' }, { posts:[] }), true,
  'military/institutional labels are not topic-based discovery bans');
assert.equal(feedCandidateEligible({ ...valid, video_code:'Birthday01', title:'23 آبان ماهی تولدت مبارک / کلیپ استوری تولد متولدین 23 آبان ماهی' }, { posts:[] }), false,
  'generic birthday-story greeting templates are low-value filler');
assert.equal(feedCandidateEligible({ ...valid, video_code:'CrimeJunk01', title:'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم' }, { posts:[] }), false,
  'sensational crime reporting must not be sent to the entertainment channel');
assert.equal(feedCandidateEligible({ ...valid, video_code:'EpisodeJunk01', title:'سریال پاکستانی بانو قسمت ۱۴ زیرنویس فارسی ۲۰۲۶' }, { posts:[] }), false,
  'numbered full-series episodes must not enter the automatic entertainment queue');
assert.equal(feedCandidateEligible({ ...valid, video_code:'FullMovieFa01', title:'فیلم سینمایی حیوانات / اکشن / آمریکا 2026 دوبله فارسی' }, { posts:[] }), false,
  'Persian titles identifying a full cinema film must not enter the short-form reserve');
assert.equal(feedCandidateEligible({ ...valid, video_code:'AnimatedMovieFa01', title:'انیمیشن سینمایی دوبله فارسی پوکوهانتس ۲ سفر به دنیای جدید' }, { posts:[] }), false,
  'Persian full-length animated films must be rejected before ranking');
assert.equal(feedCandidateEligible({ ...valid, video_code:'MovieTrailer01', title:'تریلر فیلم سینمایی حیوانات 2026' }, { posts:[] }), true,
  'a clearly labeled trailer remains eligible as a short-form excerpt');
assert.equal(feedCandidateEligible({ ...valid, video_code:'MovieScene01', title:'سکانسی از فیلم سینمایی حیوانات' }, { posts:[] }), true,
  'a clearly labeled short scene from a film remains eligible for normal quality and rights checks');
assert.equal(feedCandidateEligible({ ...valid, video_code:'MovieComplete01', title:'فیلم کامل دوبله فارسی حیوانات' }, { posts:[] }), false,
  'an explicit full-version title is rejected even if it also includes a short-excerpt marker');
assert.equal(feedCandidateEligible({ ...valid, video_code:'PromoJunk01', title:'ویدئوی آموزش خرید با کد تخفیف ویژه فروشگاه' }, { posts:[] }), false,
  'promotional clips must not enter the automatic entertainment queue');
assert.equal(editorialCandidatePrefilterReason({ title:'اعتراف دختر به قتل در تهران' }), 'crime_or_tragedy_reporting');
assert.equal(feedCandidateEligible({ ...valid, video_code:'TinyTitle', title:'کم', description:'', sender_name:'' }, { posts:[] }), true,
  'a very short or missing source title must not block discovery; title fallback happens later');
assert.equal(feedCandidateEligible({ ...valid, can_republish: 0 }, { posts: [] }), true,
  'feed permission bits are advisory; final permission is checked against the detail endpoint');
assert.equal(feedCandidateEligible({ ...valid, is_publish_able: 0 }, { posts: [] }), true,
  'a stale feed publishable bit must not block the authoritative detail check');
assert.equal(feedCandidateEligible({ ...valid, only_in_filo: 1 }, { posts: [] }), true,
  'the authoritative detail gate owns only-in-Filo restrictions');
assert.equal(feedCandidateEligible({ ...valid, duration: 8 }, { posts: [] }), true,
  'compact duration is a hint and the detail duration gate remains authoritative');
assert.equal(feedCandidateEligible({ ...valid, duration: 9 }, { posts: [] }), true);
assert.equal(feedCandidateEligible({ ...valid, duration: 10 }, { posts: [] }), true);
assert.equal(feedCandidateEligible({ ...valid, duration: 240 }, { posts: [] }), true);

const metadataRejectedLedger = {posts:[{
  sourceCode:valid.video_code,
  status:'rejected_by_filo',
  reason:'توضیح بسیار کوتاه است!',
  responseDiagnostics:{uiErrors:['توضیح بسیار کوتاه است!']}
}]};
assert.equal(cleanRepostCaptionTitle('🎈🎈 یک اتفاق جالب!!! در بازی فوتبال 😂'), 'یک اتفاق جالب! در بازی فوتبال 😂');
assert.equal(editorialTitleQualityReason('و نظر خود را بنویسید'), 'title_engagement_bait_without_subject');
const cleanedDescription = cleanRepostDescription(
  'این ویدئو درباره فوتبال است. لطفاً لایک کنید و نظر خود را بنویسید. این ویدئو درباره فوتبال است.',
  'فوتبال',
  'یک صحنه از مسابقه فوتبال'
);
assert.ok(!/لایک کنید|نظر خود را بنویسید/u.test(cleanedDescription),
  'source engagement bait must be removed before the standard CTA is appended');
assert.ok(cleanedDescription.includes('خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن'),
  'native repost descriptions must carry the standard project CTA');
assert.equal(cleanedDescription.split('خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن').length - 1, 1);
assert.ok(cleanedDescription.includes('این ویدئو درباره فوتبال است.'),
  'the first descriptive sentence must be retained even when a factual minimum-length prefix is added');
assert.ok(cleanedDescription.length >= 30);
assert.equal(cleanedDescription.split('این ویدئو درباره فوتبال است').length - 1, 1,
  'duplicate description sentences must be removed');
assert.equal(createDistinctRepostTitle('و نظر خود را بنویسید', '', 'AbC1234'),
  '',
  'a generic engagement prompt must never become the repost title or expose an internal source code');
assert.equal(candidateExternalTopicKey({
  title:'ویدئوی کوتاه',
  feed_tag_label:'تولد'
}), 'heartwarming',
  'explicit celebration feeds should map into the shared heartwarming topic');
assert.equal(isMetadataValidationRejectionReason('توضیح بسیار کوتاه است!'),true);
assert.equal(hasRetryableMetadataRejection(metadataRejectedLedger,valid.video_code),true);
assert.equal(isSourceAlreadyAttempted(metadataRejectedLedger,valid.video_code),false,
  'a known Filo metadata rejection may be retried once after the metadata policy upgrade');
assert.equal(feedCandidateEligible(valid,metadataRejectedLedger),true);
assert.equal(markMetadataPolicyRetry(metadataRejectedLedger,valid.video_code,Date.parse('2026-11-06T00:00:00.000Z')),true);
assert.equal(hasRetryableMetadataRejection(metadataRejectedLedger,valid.video_code),false,
  'a metadata-policy retry must be consumed only once per policy version');
assert.equal(feedCandidateEligible(valid,metadataRejectedLedger),false,
  'the same rejected source must not cycle repeatedly after its single retry');
const legacyMetadataCache = {
  posts: metadataRejectedLedger.posts,
  candidateRejections: {
    [valid.video_code]: {
      reason:'filo_publish_not_accepted',
      fingerprint:'legacy-generic-fingerprint',
      retryAfterAt:'2026-11-06T06:00:00.000Z'
    }
  }
};
assert.equal(getCachedCandidateRejection(legacyMetadataCache,valid.video_code,valid,
  Date.parse('2026-11-06T00:30:00.000Z')),null,
  'a generic legacy API cache must not block the one-time retry when the ledger proves a specific metadata rejection');
assert.equal(legacyMetadataCache.candidateRejections[valid.video_code],undefined);
const nonMetadataRejectedLedger = {posts:[{sourceCode:valid.video_code,status:'rejected_by_filo',reason:'403 forbidden'}]};
assert.equal(feedCandidateEligible(valid,nonMetadataRejectedLedger),false,
  'permission/access failures must not be re-opened by a metadata-only retry');
const mixedRejectionLedger = {posts:[
  {sourceCode:valid.video_code,status:'rejected_by_filo',reason:'توضیح بسیار کوتاه است!',responseDiagnostics:{uiErrors:['توضیح بسیار کوتاه است!']}},
  {sourceCode:valid.video_code,status:'rejected_by_filo',reason:'creator_republish_permission_missing'}
]};
assert.equal(feedCandidateEligible(valid,mixedRejectionLedger),false,
  'any non-metadata rejection for the same source must block the metadata-only retry exception');
assert.equal(feedCandidateEligible(valid,{posts:[{sourceCode:valid.video_code,status:'public_verified'}]}),false,
  'a previously verified publication must never be submitted again');
assert.equal(feedCandidateEligible({ ...valid, title: 'خبر فوری جنگ و حمله نظامی' }, { posts: [] }), true);
assert.equal(feedCandidateEligible({ ...valid, title: 'پیغام توهین آمیز در پایان مسابقه' }, { posts: [] }), false);
assert.equal(feedCandidateEligible({ ...valid, title: 'سکانس سریال ایرانی' }, { posts: [] }), true,
  'film and series subjects are not blocked by title alone; item-level rights checks remain authoritative');
assert.equal(feedCandidateEligible({ ...valid, title: 'تصاویر دوربین مداربسته بدون رضایت افراد' }, { posts: [] }), false);
assert.equal(policyTextRiskReason({ title: 'پیغام توهین آمیز به یک بازیکن' }), 'insult_or_defamation');
assert.equal(policyTextRiskReason({ title: 'Kin Wikipedia 25 15 9x16 Clean' }),
  'low_value_wikipedia_or_wikimedia_branded_content',
  'Wikipedia-branded source clips should not enter the native Filo publication pool');
assert.equal(policyTextRiskReason({ description: 'A documentary clip from Wikimedia Commons' }),
  'low_value_wikipedia_or_wikimedia_branded_content',
  'Wikimedia-branded descriptions must be filtered even when the title is neutral');
assert.equal(feedCandidateEligible({ ...valid, title: 'Kin Wikipedia 25 30 AI 9x16' }, { posts: [] }), false,
  'Wikipedia-branded items must be rejected before native publication');
assert.equal(policyTextRiskReason({ title: 'شبیه ساز بمب اتم در تهران' }), 'dangerous_weapon_construction_instructions');
assert.equal(feedCandidateEligible({ ...valid, title: 'شبیه ساز بمب اتم در تهران' }, { posts: [] }), false);
assert.equal(policyTextRiskReason({ description: 'دانلود و تماشای رایگان جدیدترین ویدیوها با کیفیت عالی در رسانه آی‌آرمووی.' }), 'external_video_service_advertising');
assert.equal(feedCandidateEligible({ ...valid, title: 'رقص و حرکات موزون' }, { posts: [] }), true,
  'music and dance subjects are not automatically prohibited');
assert.equal(feedCandidateEligible({ ...valid, title: 'صحنه اعدام با سلاح' }, { posts: [] }), false);
assert.equal(feedCandidateEligible(valid, { posts: [{ sourceCode: 'AbC1234', status: 'submitted_pending_approval' }] }), false);
assert.equal(feedCandidateEligible(valid, { posts: [{ sourceCode: 'AbC1234', status: 'submitted_unconfirmed' }] }), false);
assert.equal(
  normalizeComparable('ماجرای بامزه‌ی «دستشویی رفتن آقایون»'),
  normalizeComparable('ماجرای بامزه ی «دستشویی رفتن آقایون»')
);
assert.equal(
  normalizeComparable('كلیپ خنده دار'),
  normalizeComparable('کلیپ خنده دار')
);
assert.deepEqual(
  extractCategoryIds({
    c: [{ id: 6, name: 'طنز' }, { category_id: '42', title: 'تکنولوژی' }],
    cfs: { 7: { name: 'ورزش' } }
  }),
  [6, 7, 42],
  'the live Filo category catalogue should be read from both main and side category collections'
);
assert.deepEqual(extractCategoryIds({
  s:true,d:{c:[{id:8},{categoryId:'51'}],cfs:{9:{title:'ورزش'}}}
}),[8,9,51],'wrapped Filo response envelope must be supported');
assert.deepEqual(extractCategoryIds({
  data:{result:{categories:[{category_id:14}]}}
}),[14],'nested result/category collections must be supported');
assert.deepEqual(buildCategoryPageRequestPayload(2, 1365), {
  rowCount: 0, page: 2, needAllData: 0, windowWidth: 1365
}, 'category feed body must match the current Filo JSON request contract');
assert.deepEqual(buildCategoryPageRequestPayload('3', 0), {
  rowCount: 0, page: 3, needAllData: 0, windowWidth: 1365
}, 'invalid window width must safely use the same browser fallback');
assert.equal(buildVideoTagFeedPath('q-طنز'), '/api/v1/video/ai-tag/q-%D8%B7%D9%86%D8%B2');
assert.equal(buildVideoTagFeedPath('all'), '/api/v1/video/ai-tag/all');
const globalSearchRequest = buildFiloGlobalSearchRequest('طنز خنده دار', 3, 1440);
assert.equal(
  globalSearchRequest.requestPath,
  '/api/v2/videos/search/%D8%B7%D9%86%D8%B2%20%D8%AE%D9%86%D8%AF%D9%87%20%D8%AF%D8%A7%D8%B1'
);
assert.deepEqual(globalSearchRequest.requestPayload, {
  rowCount: null, page: 3, needAllData: 0, windowWidth: 1440
});
assert.throws(() => buildFiloGlobalSearchRequest('   '), /filo_global_search_query_empty/);

(async () => {
  let capturedRequest = null;
  const fakeSearchPage = {
    async evaluate(fn, arg) {
      const previousFetch = global.fetch;
      global.fetch = async (requestPath, options) => {
        capturedRequest = { requestPath, options };
        return {
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({
            data: { p: 2, hm: 0, l: [{ v: 'Search01', t: 'نتیجه جست‌وجوی طنز' }] }
          })
        };
      };
      try {
        return await fn(arg);
      } finally {
        global.fetch = previousFetch;
      }
    }
  };
  const searchPageResponse = await fetchFiloGlobalSearchPage(fakeSearchPage, {
    query: 'طنز خنده دار', page: 2, windowWidth: 1440
  });
  assert.equal(searchPageResponse.status, 200);
  assert.equal(capturedRequest.requestPath, globalSearchRequest.requestPath);
  assert.equal(capturedRequest.options.method, 'POST');
  assert.equal(capturedRequest.options.credentials, 'include');
  assert.deepEqual(JSON.parse(capturedRequest.options.body), {
    rowCount: null, page: 2, needAllData: 0, windowWidth: 1440
  });
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
assert.equal(buildVideoTagFeedPath('1058'), '/api/v1/video/ai-tag/1058',
  'authenticated Filo sessions expose numeric tag keys and route them directly');
assert.throws(() => buildVideoTagFeedPath('../upload'), /filo_tag_key_invalid/);
assert.deepEqual(extractVideoTagFeeds({
  tags: [{ all: 'همه' }, { 'q-طنز': 'طنز' }, { 'q-آشپزی': 'آشپزی' }]
}), [
  { key: 'all', label: 'همه' },
  { key: 'q-طنز', label: 'طنز' },
  { key: 'q-آشپزی', label: 'آشپزی' }
], 'tag feeds should follow Filo recommend-user-tags response');
assert.deepEqual(extractVideoTagFeeds({
  tags: [{ all: 'همه' }, { '1058': 'طنز' }, { '6': 'آشپزی' }]
}), [
  { key: 'all', label: 'همه' },
  { key: '1058', label: 'طنز' },
  { key: '6', label: 'آشپزی' }
], 'numeric topic keys used by authenticated Filo sessions must be discovered');
assert.deepEqual(extractVideoTagFeeds({
  data: { tags: [{ 'q-آموزش': 'آموزش' }] }
}), [{ key: 'q-آموزش', label: 'آموزش' }], 'wrapped tag payload should be supported');

const mergedTagFeeds = mergeVideoTagFeeds([
  { key: 'all', label: 'همهٔ شخصی' },
  { key: '1058', label: 'طنز' },
  { key: 'q-طنز', label: 'طنز منتخب' }
]);
assert.equal(mergedTagFeeds.find(feed => feed.key === 'all').label, 'همهٔ شخصی',
  'live personalized tags should keep their own labels');
assert.equal(mergedTagFeeds.find(feed => feed.key === 'q-طنز').label, 'طنز منتخب',
  'live tag definitions should take precedence over duplicate public tags');
assert.deepEqual(mergedTagFeeds.slice(0, 4).map(feed => feed.key),
  ['all', 'q-طنز', 'q-آموزش', 'q-خلاقیت'],
  'the first depth-scan batch should prioritize public high-interest categories');
for (const key of ['q-آشپزی', 'q-آموزش', 'q-طبیعت', 'q-حیوانات', 'q-خودرو']) {
  assert.ok(mergedTagFeeds.some(feed => feed.key === key),
    'public front-page category must remain discoverable: ' + key);
}
const cappedTagFeeds = mergeVideoTagFeeds(
  Array.from({ length: 64 }, (_, index) => ({ key: String(index + 100), label: 'شخصی ' + index }))
);
assert.equal(cappedTagFeeds.length, 64,
  'the merged category catalog must respect the configured request cap');
assert.ok(cappedTagFeeds.some(feed => feed.key === 'q-طنز'),
  'public category coverage must be reserved even when the personalized catalog is large');
const compactFeedItem = normalizeVideoFeedItem({
  v: 'AbC1234', t: 'یک کلیپ طنز', c: 6, du: 32, vc: 100, pd: 12,
  cd: '۲ ساعت پیش', hst: 1, co: 1, cr: 1, ac: 1
});
assert.deepEqual({
  video_code: compactFeedItem.video_code, title: compactFeedItem.title,
  category_id: compactFeedItem.category_id, duration: compactFeedItem.duration,
  visit_count: compactFeedItem.visit_count, play_count: compactFeedItem.play_count,
  create_date: compactFeedItem.create_date, has_audio: compactFeedItem.has_audio,
  can_republish: compactFeedItem.can_republish, can_make_money: compactFeedItem.can_make_money,
  active: compactFeedItem.active
}, {
  video_code: 'AbC1234', title: 'یک کلیپ طنز', category_id: 6, duration: 32,
  visit_count: 100, play_count: 12, create_date: '۲ ساعت پیش',
  has_audio: 1, can_republish: 1, can_make_money: 1, active: 1
}, 'compact Filo feed fields must be normalized before eligibility and momentum checks');
assert.equal(feedCandidateEligible({
  ...normalizeVideoFeedItem({v:'AbC1234',t:'یک چالش بامزه تازه و جذاب',c:6,du:28,vc:120,pd:10,cd:'۲ ساعت پیش',hst:1,co:1,cr:1,ac:1}),
  status_id:1
}, {posts:[]}), true, 'compact Filo records without an is_publish_able field pass discovery prefilter but still face detailGate');
assert.equal(feedCandidateEligible({
  ...normalizeVideoFeedItem({v:'AbC1234',t:'یک چالش بامزه تازه و جذاب',c:6,du:28,vc:120,pd:10,cd:'۲ ساعت پیش',hst:1,co:1,cr:1,ac:1}),
  is_publish_able:0,status_id:1
}, {posts:[]}), true, 'an explicit unpublishable feed flag is rechecked against authoritative details');
const feedSignals = summarizeFeedGateSignals([
  normalizeVideoFeedItem({v:'AbC1234',t:'ویدیوی تازه و مفید',du:28,vc:90,pd:5,hst:0,co:0,cr:1,ac:1}),
  normalizeVideoFeedItem({v:'ZzY9876',t:'ویدیوی تازه و مفید',du:240,vc:50,pd:0,hst:1,co:1,cr:1,ac:1}),
  normalizeVideoFeedItem({v:'QqW0001',t:'ویدئوی کوتاه',du:8}),
  normalizeVideoFeedItem({v:'Tiny001',t:'کم',du:12})
], {posts:[]});
assert.equal(feedSignals.totalItems, 4);
assert.equal(feedSignals.flags.can_republish.false, 1);
assert.equal(feedSignals.flags.has_audio.false, 1);
assert.equal(feedSignals.duration.belowMinimum, 1,
  'duration diagnostics must count only videos below the monetization minimum; long videos remain eligible for detail review');
assert.equal(feedSignals.hardPrefilter.sparseText, 1,
  'sparse title/description text should be reported diagnostically, not excluded');
assert.equal(feedSignals.hardPrefilter.passed, 4,
  'sparse but non-risky metadata must still pass the discovery prefilter');

assert.deepEqual(extractCategoryIds([{id:3},{id:4}]),[3,4],
  'direct category arrays must be supported');
assert.deepEqual(extractCategoryIds({
  c: [{ i: 6, n: 'طنز' }, { i: 14, n: 'آموزش' }],
  cfs: [{ i: 29, n: 'آشپزی' }]
}), [6, 14, 29], 'compact catalogue entries may expose category IDs as i');
const compactShape = summarizeCategoryCatalogPayload({
  c: [{ i: 6, n: 'طنز' }], cfs: [{ i: 14, n: 'آموزش' }]
});
assert.deepEqual(compactShape.nested.c.itemKeys[0], ['i', 'n'],
  'catalogue diagnostics should expose item field names without raw values');
assert.deepEqual(rotatingDepthSelection([1,2,3,4,5],3,2),
  {categoryIds:[4,5],nextCursor:0});
assert.deepEqual(rotatingDepthSelection([1,2,3],2,12),
  {categoryIds:[3,1,2],nextCursor:2});
assert.equal(nextCategoryDepthPage(2),3);
assert.equal(nextCategoryDepthPage(3),4,
  'the deep search must continue beyond the former three-page cap');
assert.equal(nextCategoryDepthPage(250),2,
  'the deep search cursor wraps only after the long safety cap');
assert.equal(resolveDepthScanStartPage(2,{lastPageNo:3}),2,
  'the latest page-two/page-three cycle should restart at page two');
assert.equal(resolveDepthScanStartPage(3,{lastPageNo:2}),3,
  'a contiguous shallow cursor should continue to page three');
assert.equal(resolveDepthScanStartPage(81,{lastPageNo:80}),81,
  'deep-search cursors must continue through the expanded page range');
assert.equal(resolveDepthScanStartPage(2,{lastPageNo:80}),81,
  'a previous continuous deep scan must resume at its next page');
assert.equal(resolveDepthScanStartPage(2,{lastPageNo:1}),2,
  'ordinary first depth scan should start at page two');
assert.equal(resolveDepthScanStartPage(14,{lastPageNo:12}),2,
  'non-contiguous cursors must restart safely');
assert.deepEqual(
  Object.keys(summarizeCategoryCatalogPayload({s:true,d:{c:[],cfs:[]}}).nested),
  ['d']
);

const feedNow = Date.parse('2026-11-04T12:00:00.000Z');
const recentOrderedPage = analyzeCategoryFeedPage([
  { create_date: '۳ ساعت پیش' },
  { create_date: '۴ ساعت پیش' },
  { create_date: '۵ ساعت پیش' }
], feedNow);
assert.equal(recentOrderedPage.chronologyConsistent, true,
  'a newest-to-oldest feed page with reliable relative timestamps should be recognized');
assert.equal(recentOrderedPage.allItemsOlderThanLookback, false);

const oldOrderedPage = analyzeCategoryFeedPage([
  { create_date: '۱۶۹ ساعت پیش' },
  { create_date: '۱۷۰ ساعت پیش' },
  { create_date: '۱۷۱ ساعت پیش' }
], feedNow);
assert.equal(oldOrderedPage.chronologyConsistent, true);
assert.equal(oldOrderedPage.allItemsOlderThanLookback, true,
  'the one-week lookback must account conservatively for relative-time rounding');
assert.equal(shouldStopCategoryPagination({
  pageCount: 2, pageAnalysis: oldOrderedPage, chronologyVerified: true
}), true, 'a verified page boundary fully beyond seven days ends that category scan');
assert.equal(shouldStopCategoryPagination({
  pageCount: 2, pageAnalysis: oldOrderedPage, chronologyVerified: false
}), false, 'unverified page order must never stop discovery early');
const withinWeekPage = analyzeCategoryFeedPage([
  { create_date: '۱۶۶ ساعت پیش' },
  { create_date: '۱۶۷ ساعت پیش' },
  { create_date: '۱۶۸ ساعت پیش' }
], feedNow);
assert.equal(withinWeekPage.allItemsOlderThanLookback, false,
  'sources within one week must remain inside the diagnostic window');

const reversedPage = analyzeCategoryFeedPage([
  { create_date: '۵ ساعت پیش' },
  { create_date: '۲ ساعت پیش' }
], feedNow);
assert.equal(reversedPage.chronologyConsistent, false,
  'a page with a material newest/oldest inversion must never authorize early pagination stop');

const ambiguousPage = analyzeCategoryFeedPage([
  { create_date: 'دیروز' },
  { create_date: '۲ روز پیش' }
], feedNow);
assert.equal(ambiguousPage.chronologyConsistent, false,
  'ambiguous relative labels must not be treated as proof of chronological ordering');

const jalaliTimestamp = jalaliDateToGregorianTimestamp('۱۴۰۵/۰۸/۱۴ ۰۹:۳۰');
assert.equal(new Date(jalaliTimestamp).toISOString(), '2026-11-05T06:00:00.000Z',
  'a Jalali datetime must be converted to its correct Gregorian UTC instant');
const jalaliAge = reliableFeedAgeBounds(
  { create_date: '۱۴۰۵/۰۸/۱۴ ساعت ۰۹:۳۰' },
  Date.parse('2026-11-05T06:30:00.000Z')
);
assert.equal(jalaliAge.centerHours, 0.5,
  'Filo Solar Hijri timestamps must use Tehran local time and preserve minute precision');
const jalaliDateOnlyAge = reliableFeedAgeBounds(
  { create_date: '۱۴۰۵/۰۸/۰۵' },
  Date.parse('2026-11-05T06:30:00.000Z')
);
assert.equal(jalaliDateOnlyAge.precisionHours, 24,
  'date-only Jalali values must retain conservative day-level uncertainty');
assert.ok(jalaliDateOnlyAge.lowerHours > 168,
  'a Jalali date safely older than one week can establish the expanded cutoff');
const yesterdayBounds = reliableFeedAgeBounds({ create_date: 'دیروز' }, feedNow);
assert.equal(yesterdayBounds.lowerHours, 24,
  'the label yesterday must retain the exact conservative lower boundary');
const dayBeforeYesterdayBounds = reliableFeedAgeBounds({ create_date: 'پریروز' }, feedNow);
assert.deepEqual(
  [dayBeforeYesterdayBounds.lowerHours, dayBeforeYesterdayBounds.upperHours],
  [24, 72],
  'the Persian day-before-yesterday label must keep conservative calendar-day bounds'
);
const oneWeekBounds = reliableFeedAgeBounds({ create_date: '۱ هفته پیش' }, feedNow);
assert.equal(oneWeekBounds.centerHours, 168);
assert.ok(oneWeekBounds.lowerHours > 72,
  'one-week-old candidates must be recognized as old rather than left with unknown age');
const oneMonthBounds = reliableFeedAgeBounds({ create_date: '1 ماه پیش' }, feedNow);
assert.equal(oneMonthBounds.centerHours, 30 * 24);
assert.ok(oneMonthBounds.lowerHours > 72,
  'month-old Filo labels must be recognized without fabricating recency');
const threeYearsBounds = reliableFeedAgeBounds({ create_date: '3 سال پیش' }, feedNow);
assert.equal(threeYearsBounds.centerHours, 3 * 365 * 24);
const threeDaysBounds = reliableFeedAgeBounds({ create_date: '۳ روز پیش' }, feedNow);
assert.equal(threeDaysBounds.centerHours, 72);
assert.ok(threeDaysBounds.upperHours > 72,
  'relative-time age bounds must remain conservative at the three-day boundary');
const strictLookbackNow = Date.parse('2026-11-10T12:00:00.000Z');
assert.equal(isWithinFiloLookback({
  create_date: new Date(strictLookbackNow - 167 * 60 * 60 * 1000).toISOString()
}, strictLookbackNow), true);
assert.equal(isWithinFiloLookback({
  create_date: new Date(strictLookbackNow - 169 * 60 * 60 * 1000).toISOString()
}, strictLookbackNow), false);
assert.equal(isWithinFiloLookback({ title: 'بدون تاریخ' }, strictLookbackNow), false,
  'unknown publication dates must not enter automatic publication');
assert.equal(isWithinFiloLookback({
  create_date: new Date(strictLookbackNow + 6 * 60 * 1000).toISOString()
}, strictLookbackNow), false,
  'future publication dates must not enter automatic publication');
assert.equal(ageHours({ create_date: 'فردا' }, feedNow), Number.POSITIVE_INFINITY,
  'future Persian relative labels must never be assigned a recent age');
const jalaliOrderedPage = analyzeCategoryFeedPage([
  { create_date: '۱۴۰۵/۰۸/۰۵' },
  { create_date: '۱۴۰۵/۰۸/۰۴' }
], Date.parse('2026-11-05T06:30:00.000Z'));
assert.equal(jalaliOrderedPage.ageDataComplete, true);
assert.equal(jalaliOrderedPage.chronologyConsistent, true);
assert.equal(jalaliOrderedPage.allItemsOlderThanLookback, true,
  'consecutive Jalali date-only feed entries can safely prove a full page is older than one week');
const previousPageLast = reliableFeedAgeBounds({ create_date: '۲۴ ساعت پیش' }, feedNow);
const nextPageFirst = reliableFeedAgeBounds({ create_date: '۲۵ ساعت پیش' }, feedNow);
const outOfOrderPageFirst = reliableFeedAgeBounds({ create_date: '۲۲ ساعت پیش' }, feedNow);
assert.equal(categoryFeedBoundaryOrdered(previousPageLast, nextPageFirst), true,
  'successive page boundaries should remain newest-to-oldest');
assert.equal(categoryFeedBoundaryOrdered(previousPageLast, outOfOrderPageFirst), false,
  'a newer item on a later page invalidates the pagination ordering assumption');
const sameDateBoundary = {
  centerHours: 48, lowerHours: 36, upperHours: 60, precisionHours: 24, chronologyReliable: true
};
const ambiguousDateBoundary = {
  centerHours: 48, lowerHours: 36, upperHours: 60, precisionHours: 24, chronologyReliable: true
};
const nextDayBoundary = {
  centerHours: 72, lowerHours: 60, upperHours: 84, precisionHours: 24, chronologyReliable: true
};
assert.equal(categoryFeedBoundaryOrdered(sameDateBoundary, ambiguousDateBoundary), false,
  'same-day date-only pagination boundaries cannot prove ordering within a day');
assert.equal(categoryFeedBoundaryOrdered(sameDateBoundary, nextDayBoundary), true,
  'non-overlapping consecutive date ranges can prove day-level pagination order');

assert.equal(shouldStopCategoryPagination({
  pageCount: 1, pageAnalysis: oldOrderedPage, chronologyVerified: true
}), false, 'the first page alone cannot establish cross-page ordering');
assert.equal(shouldStopCategoryPagination({
  pageCount: 2, pageAnalysis: oldOrderedPage, chronologyVerified: true
}), true, 'two consistent old pages can safely close the 24-hour window');
assert.equal(shouldStopCategoryPagination({
  pageCount: 3, pageAnalysis: oldOrderedPage, chronologyVerified: false
}), false, 'unverified category ordering must continue to the configured safety cap');

assert.ok(editorialTitleTokens('کلیپ طنز بهرام افشاری').includes('بهرام'));

assert.equal(editorialTitleQualityReason('من و رفیقام طنز دیلان برای کلیپ های بیشتر کانال مارا دنبال کنید'),
  'title_promotional_or_call_to_action',
  'the actual promotional title seen in the live ledger must be rejected');
assert.equal(editorialTitleQualityReason('خنده دار پارت ۱۹ طنز کمدی'), 'title_generic_episode_label',
  'genre labels and episode numbers alone do not identify the video subject');
assert.equal(editorialTitleQualityReason('شوخی با خرید لباس در فروشگاه، قسمت ۱۹'), null,
  'a numbered episode remains eligible when at least two subject-bearing terms are present');
assert.equal(editorialTitleQualityReason('پارت ۱۹'), 'title_generic_episode_label',
  'a number-only episode label without a source topic remains generic');
assert.equal(editorialTitleQualityReason('روش پخت خورشت بامیه با مرغ'), null,
  'specific subject-driven cooking titles must remain eligible');


assert.equal(
  createDistinctRepostTitle('ناستیا استیسی ناستیا، ناستیا و بابایی، برنامه کودک ناستیا، چالش'),
  'ناستیا و استیسی چالش با بابایی',
  'the Nastya source title should drop repeated names and generic category stuffing'
);
assert.equal(
  createDistinctRepostTitle('فراگمان اول قسمت یازدهم سریال ترکی امور اوستا'),
  'سریال ترکی امور اوستا قسمت یازدهم',
  'a series title should lead with the actual series and retain its episode number'
);
assert.equal(
  createDistinctRepostTitle('دارک ماشین: انیمیشن قسمت هشتم'),
  'دارک ماشین قسمت هشتم',
  'a named animation and its episode number should survive compact rewriting'
);

assert.equal(compactHookTitle('روش پخت خورشت بامیه با مرغ'), 'پخت خورشت بامیه با مرغ');
assert.equal(compactHookTitle('روش یزدی ها برای پاک کردن انار'), 'پاک‌کردن انار به سبک یزدی‌ها');
assert.equal(compactHookTitle('سنجاب در حال خوردن آجیل'), 'سنجاب آجیل می‌خورد');
assert.equal(compactHookTitle('پیانو نوازی برای روز مادر ❤️'), 'پیانو نوازی برای روز مادر ❤️',
  'the Filo title cleaner must preserve a source-provided expressive emoji');
assert.equal(createDistinctRepostTitle('پیانو نوازی برای روز مادر ❤️'), 'پیانو نوازی برای روز مادر ❤️',
  'a concise, subject-and-occasion title should keep its natural source wording');
assert.equal(createDistinctRepostTitle('ورزش نکنی سنگین تری 😂'), 'ورزش نکنی سنگین تری 😂',
  'a source-grounded conversational joke should not be formalized into generic clickbait');
assert.equal(
  createDistinctRepostTitle(
    'ورزش نکنی سنگین تری 😂',
    'در این ویدئو دربارهٔ اهمیت ورزش و تحرک روزانه صحبت می‌شود.'
  ),
  'ورزش نکنی سنگین تری 😂',
  'a clean source headline should outrank an alternate description-based hook'
);
assert.equal(createDistinctRepostTitle('انیمیشن باب اسفنجی'), '',
  'a clear but too-short subject label must be expanded from source facts or withheld');
assert.equal(compactHookTitle('آب خوردن پرنده از در بطری'), 'پرنده از در بطری آب می‌خورد');
assert.equal(compactHookTitle('این اتفاق بسیار جذاب برای یک سنجاب افتاد'), 'این اتفاق برای یک سنجاب افتاد',
  'generic praise should be removed even when the source title is not longer than the title target');
assert.ok(hookTitleScore('پخت خورشت بامیه با مرغ') > hookTitleScore('روش آماده‌سازی یک غذای بسیار جذاب و فوق‌العاده'));
assert.ok(hookTitleScore('سنجاب آجیل می‌خورد') > hookTitleScore('سنجاب در حال خوردن آجیل'),
  'short subject-action titles should outrank wordier equivalents');
const trimmedHook = compactHookTitle('این حرکت بسیار جذاب و تماشایی در فوتبال برای همه تماشاگران یک مسابقه محلی اتفاق افتاد');
assert.doesNotMatch(trimmedHook, /بسیار|جذاب|تماشایی/u,
  'long hooks should remove generic Persian praise words before shortening');
assert.ok(createDistinctRepostTitle('طرز تهیه خورشت بامیه با مرغ').split(/\s+/u).length <= 6,
  'ordinary video titles should lead with the actual subject in a compact hook');

assert.equal(
  createDistinctRepostTitle('طرز تهیه خورشت بامیه با مرغ'),
  'پخت خورشت بامیه با مرغ',
  'a safe recipe-title rewrite should preserve the facts while making the title distinct'
);
assert.equal(
  createDistinctRepostTitle('پاک کردن انار به سبک یزدی ها'),
  'پاک کردن انار به سبک یزدی ها',
  'a clear source title should be retained when a rewrite does not materially improve it'
);
assert.equal(
  createDistinctRepostTitle('کلیپ بلوچی آهنگ بلوچی ورنهایه'),
  'ترانه بلوچی «ورنهایه»',
  'a music clip title should become a concise title anchored to the source song'
);
assert.equal(
  createDistinctRepostTitle('۱۳ آبان ماهی عزیز تولدت مبارک'),
  'تولد متولدین ۱۳ آبان',
  'a date-specific birthday title should retain the date and greeting'
);
assert.equal(
  createDistinctRepostTitle('آهنگ افشین آذری و وفا شریفوا آخشاملار هوالار قارالان کیمی'),
  'همخوانی افشین آذری و وفا شریفوا',
  'a compact music hook should keep the named artists without a long track-name suffix'
);
assert.equal(
  createDistinctRepostTitle('دانلود آهنگ جدید دومان به نام من همانم'),
  'آهنگ «من همانم» از دومان',
  'a download-style music title should become a clean title with artist and song'
);
assert.equal(
  createDistinctRepostTitle('طنر بازی کردن با غذا'),
  'طنر بازی کردن با غذا',
  'a complete 20-character source title should be retained rather than shortened below the platform-safe floor'
);
assert.equal(
  createDistinctRepostTitle('طنز بهترین رفیق ها'),
  '',
  'a short source title must not be submitted below the platform-safe floor without factual expansion'
);
assert.equal(
  createDistinctRepostTitle('طنز دیدار پاریس ژرمن و بارسلونا'),
  'شوخیِ بازی پاریس ژرمن و بارسلونا',
  'a humor-tagged sports title should retain both teams and the meeting context'
);
assert.equal(editorialTitleQualityReason('لایک فالو حمایت یادتون نره عزیزای دلم'),
  'title_promotional_or_call_to_action',
  'pure engagement prompts must never be used as video titles');
assert.equal(editorialTitleQualityReason('جذاب عاشقانه، احساسی و رمانتیک'),
  'title_generic_without_subject',
  'adjective-only titles without a real subject must be rejected');
assert.equal(editorialTitleQualityReason('این ویدیو رو دوست داشتین'), 'title_engagement_bait_without_subject',
  'a generic engagement question must never become a video title');
assert.equal(editorialTitleQualityReason('آهنگ های جدید و زیبا و قشنگ و دوست داشتنی'), 'title_generic_without_subject',
  'generic praise without a song, artist or identifiable subject must be rejected');
const catStoryTitle = createDistinctRepostTitle(
  'کارتون / داستان گربه/ هوش مصنوعی /پارت سی و ششم',
  'این ویدیو رو دوست داشتین',
  'CatStory01'
);
assert.ok(catStoryTitle.includes('گربه'));
assert.doesNotMatch(catStoryTitle, /دوست داشتین|ویدیو رو دوست/u,
  'a generic engagement description must not replace the source-supported cat/AI subject');
assert.equal(
  createDistinctRepostTitle(
    'انیمیشن باب اسفنجی شلوار مکعبی, باب اسفنجی دوبله فارسی؛ باب اسفنجی طولانی , باب اسفنجی',
    'این ویدیو رو دوست داشتین'
  ),
  'انیمیشن باب اسفنجی شلوار مکعبی',
  'repeated comma/semicolon metadata must reduce to the first complete factual subject phrase'
);
assert.equal(
  createDistinctRepostTitle('دوتار نوازی آهنگ داریوش، به من نگو دوست دارم'),
  'دوتار نوازی آهنگ داریوش، به من نگو دوست دارم',
  'a comma that separates the song/artist context from a complete phrase must not be stripped as duplicate metadata'
);
assert.equal(
  createDistinctRepostTitle('آهنگ های جدید زیبا', 'آهنگ های جدید و بسیار زیبا و قشنگ و دوست داشتنی'),
  '',
  'a string of generic music adjectives must not be presented as a specific song title'
);
assert.equal(editorialTitleQualityReason('لطفا تا انتهای ویدئو رو'),
  'title_promotional_or_call_to_action',
  'unfinished calls to watch must be rejected as promotional titles');
assert.equal(hasIncompleteEditorialTitle('هر وقت من پست میذارم شما'), true,
  'a dangling pronoun at the end of a title must be detected');
assert.equal(hasIncompleteEditorialTitle('طنز میکی کلافه - پس انداز کردن مامان برای من'), false,
  'a pronoun that completes a prepositional phrase must not make a natural video title look unfinished');
assert.equal(fitFiloTitleLength('پس انداز کردن مامان برای من'), 'پس انداز کردن مامان برای من',
  'a grammatically complete title ending in «برای من» must survive the final title fitter');
assert.equal(hasIncompleteEditorialTitle('پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده'), true,
  'an unfinished compound preposition at the end of a title must be detected');
assert.equal(fitFiloTitleLength('پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده'), '',
  'a title ending with an incomplete compound preposition must fail the final Filo title fitter');
assert.equal(hasIncompleteEditorialTitle('انیمیشن جزیره فراموش‌شده با دوبله فارسی'), false);
assert.equal(fitFiloTitleLength('یک عنوان خبری بلند که بدون نقطه یا مرز طبیعی از حد هشتاد نویسه عبور می‌کند و نباید در میانه جمله بریده شود'), '',
  'a title that exceeds the UI limit without a natural clause boundary must be rejected, not truncated');
assert.equal(createDistinctRepostTitle('روز دختر مبارک عضویت تو باعث انگیزه منه'),
  '',
  'a call-to-action source title must fail closed instead of becoming a publishable title');
assert.equal(
  createDistinctRepostTitle('کلیپ هوش مصنوعی / موسیقی/ آهنگ / آرامشبخش/موزیک ویدیو / ریمیکس / نوحه 101'),
  '',
  'slash-separated keyword lists must not be published as a stitched headline without a factual description'
);
assert.equal(editorialTitleQualityReason('خنده دار پارت ۳۲ طنز کمدی'), 'title_generic_episode_label',
  'a generic comedy episode label without a video subject must fail closed');
assert.equal(editorialTitleQualityReason('یک فیلم بسیار زیبا و رمانتیک که کار رو تموم میکنه'),
  'title_generic_praise_without_subject',
  'vague praise without an identifiable subject must be rejected');
assert.equal(editorialTitleQualityReason('شوخی با دیدار پاریس ژرمن و بارسلونا'), null,
  'grounded subject-specific titles remain eligible');
assert.equal(
  descriptionBasedTitleCandidate('لایک فالو حمایت یادتون نره عزیزای دلم. در این ویدئو، واکنش بامزه بهرام افشاری به اتفاق غیرمنتظره را ببینید.'),
  'واکنش بامزه بهرام افشاری به اتفاق غیرمنتظره',
  'a CTA-only opening sentence must be skipped in favor of the first factual sentence'
);
assert.equal(createDistinctRepostTitle('لایک فالو حمایت یادتون نره عزیزای دلم', '', 'Promo01'),
  '',
  'a promotional-only title must fail closed without attaching an unrelated internal source code');
assert.equal(createDistinctRepostTitle('خنده دار پارت ۳۲ 😂 طنز کمدی', '', 'Episode01'), '',
  'a genre-and-number-only episode title must not be fabricated into a subject');
assert.equal(
  createDistinctRepostTitle(
    'خنده دار پارت ۳۲ 😂 طنز کمدی',
    'در این ویدئو، شوخی با خرید لباس در فروشگاه را ببینید.',
    'EpisodeWithSubject'
  ),
  'شوخی با خرید لباس در فروشگاه',
  'a generic episode title may be replaced only by a factual, subject-bearing description'
);
const standardizedSourceCaption = cleanRepostDescription(
  'موضوع ویدئو: شوخی در خرید لباس. لایک فالو حمایت یادتون نره عزیزای دلم. برای کلیپ های بیشتر کانال ما را دنبال کنید.',
  'عنوان منبع',
  'شوخی در خرید لباس در فروشگاه'
);
assert.doesNotMatch(standardizedSourceCaption, /لایک فالو|فالو|حمایت|دنبال کنید|کلیپ های بیشتر/);
assert.ok(standardizedSourceCaption.endsWith('👍 خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن.'),
  'obsolete source CTAs must be removed and replaced with the single standard project CTA');

assert.doesNotThrow(() => createDistinctRepostTitle('کلیپ های طنز و خنده//بهرام افشاری', '', 'Channel01'),
  'a weak channel-style title must never become an eligibility rejection');
assert.equal(
  descriptionBasedTitleCandidate('در این ویدئو، واکنش بامزه بهرام افشاری به اتفاق غیرمنتظره را ببینید. برای ما لایک کنید.'),
  'واکنش بامزه بهرام افشاری به اتفاق غیرمنتظره',
  'description fallback must strip the generic video lead-in and use the first factual sentence only'
);
assert.equal(
  createDistinctRepostTitle(
    'کلیپ های طنز و خنده//بهرام افشاری',
    'در این ویدئو، واکنش بامزه بهرام افشاری به اتفاق غیرمنتظره را ببینید.'
  ),
  'واکنش بامزه بهرام افشاری',
  'a safe title can be derived from a factual source description when the title itself has no approved rewrite pattern'
);
assert.doesNotThrow(() => createDistinctRepostTitle(
  'کلیپ های طنز و خنده//بهرام افشاری',
  'کلیپ های طنز و خنده با بهرام افشاری',
  'Repeated01'
), 'when title and description provide no strong rewrite, use a safe fallback rather than rejecting the video');
assert.equal(removeRepeatedTrailingPhrase('لوبیا فرنگی پلو همراه مرغ لوبیا فرنگی'),
  'لوبیا فرنگی پلو همراه مرغ');
assert.equal(
  createDistinctRepostTitle('طرز تهیه لوبیا فرنگی پلو همراه مرغ لوبیا فرنگی'),
  'پخت لوبیا فرنگی پلو همراه مرغ',
  'repeated trailing phrase should be removed from final title'
);
const duplicateState = {
  posts: [{
    sourceCode: 'Bahram01',
    status: 'public_verified',
    repostTitle: 'لحظه طنز بهرام افشاری',
    submittedAt: '2026-11-04T12:00:00.000Z'
  }]
};
assert.equal(
  topicDuplicateMatch(duplicateState, 'ویدیوی تازه با حضور بهرام افشاری', Date.parse('2026-11-04T13:00:00.000Z')).duplicate,
  false,
  'sharing only a named person must not suppress a distinct video'
);
assert.equal(topicDuplicateMatch({
  posts:[{sourceCode:'SameEvent1',status:'public_verified',
    repostTitle:'درگیری لفظی بهرام افشاری در برنامه زنده تلویزیونی',
    submittedAt:'2026-11-04T12:00:00.000Z'}]
},'ماجرای درگیری لفظی بهرام افشاری در برنامه زنده تلویزیونی',
Date.parse('2026-11-04T13:00:00.000Z')).duplicate,true,
'a strongly overlapping story must still be suppressed within 48 hours');
assert.equal(topicDuplicateMatch({
  posts:[{sourceCode:'OldStory1',status:'public_verified',
    repostTitle:'روش پخت خورشت بامیه با مرغ',
    submittedAt:'2026-11-01T12:00:00.000Z'}]
},'یک غذای تازه با سبزیجات محلی',Date.parse('2026-11-04T13:00:00.000Z')).duplicate,false,
'an unrelated topic older than 48 hours must not be suppressed');
assert.equal(topicDuplicateMatch({
  posts:[{sourceCode:'OldStory2',status:'public_verified',
    repostTitle:'روش پخت خورشت بامیه با مرغ',
    submittedAt:'2026-11-01T12:00:00.000Z'}]
},'روش پخت خورشت بامیه با مرغ',Date.parse('2026-11-04T13:00:00.000Z')).reason,
'exact_title_already_used',
'exact titles must remain unique for the retained publication ledger, even after 48 hours');
const duplicateFeedLedger = { posts: [{
  sourceCode:'FoodOriginal01', status:'public_verified',
  sourceTitle:'روش پخت خورشت بامیه با مرغ',
  repostTitle:'روش پخت خورشت بامیه با مرغ',
  submittedAt:'2026-12-06T12:55:34.438Z'
}] };
assert.equal(feedCandidateEligible({
  video_code:'FoodDuplicateNewId01',
  title:'روش پخت خورشت بامیه با مرغ'
}, duplicateFeedLedger), false,
'a different source ID carrying an already-published exact title must be rejected before detail checks');
const sourceTitleDuplicateState = {
  posts: [{
    sourceCode: 'OriginalSource01',
    status: 'public_verified',
    sourceTitle: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
    repostTitle: 'پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده',
    submittedAt: '2026-12-06T12:55:34.438Z'
  }]
};
assert.equal(topicDuplicateMatch(
  sourceTitleDuplicateState,
  'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
  Date.parse('2026-12-06T15:18:34.770Z')
).reason, 'exact_title_already_used',
'exact source titles must be compared even when a different rewritten repost title is stored');
const detailDuplicateMatch = candidateDuplicateMatch(
  sourceTitleDuplicateState,
  'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
  'عنوان بازنویسی‌شده و متفاوت برای همان ویدئو',
  Date.parse('2026-12-06T15:18:34.770Z')
);
assert.equal(detailDuplicateMatch.reason, 'exact_title_already_used');
assert.equal(detailDuplicateMatch.checkedField, 'source_title',
  'the detail endpoint source title must be checked before an alternate editorial title');
const sameCrimeStoryState = {
  posts: [{ sourceCode: 'CrimeA01', status: 'public_verified',
    sourceTitle: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران + فیلم',
    repostTitle: 'اعتراف دختر ۲۷ ساله به قتل پدر با چاقوی آشپزخانه در تهران',
    submittedAt: '2026-12-06T12:55:34.438Z' }]
};
assert.equal(topicDuplicateMatch(
  sameCrimeStoryState,
  'پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده',
  Date.parse('2026-12-06T15:18:34.770Z')
).reason, 'recent_story_cluster_duplicate',
'rewritten headlines about the same city-level crime cluster must not bypass the 48-hour duplicate guard');
assert.equal(topicDuplicateMatch(
  sameCrimeStoryState,
  'پرونده قتل مردی در مشهد که همسرش ابتدا مسئولیت آن را برعهده',
  Date.parse('2026-12-06T15:18:34.770Z')
).duplicate, false,
'a crime item from a different city must not be collapsed into the same story cluster');
assert.equal(topicDuplicateMatch(
  sameCrimeStoryState,
  'پرونده قتل مردی در تهران که همسرش ابتدا مسئولیت آن را برعهده',
  Date.parse('2026-12-08T13:00:00.000Z')
).duplicate, false,
'the city-level crime cluster guard must expire after the 48-hour window');

assert.equal(
  topicDuplicateMatch(duplicateState, 'روش پخت خورشت بامیه با مرغ', Date.parse('2026-11-04T13:00:00.000Z')).duplicate,
  false,
  'unrelated topics must not be suppressed'
);
assert.equal(
  isCandidateLevelFiloRejection({
    status: 'rejected_by_filo',
    httpStatus: 200,
    responseDiagnostics: { bodyKeys: ['r'], r: 'طول عنوان ویدیو بسیار کم است!' }
  }),
  true,
  'Filo can explicitly reject a post inside HTTP 200 and it must be classified as candidate-level'
);
assert.equal(
  isCandidateLevelFiloRejection({
    status: 'retryable_filo_failure',
    httpStatus: 429,
    responseDiagnostics: { bodyKeys: ['r'], r: 'rate limited' }
  }),
  false,
  'transient API failures must not be consumed as candidate-level rejections'
);
const rejectionCacheState={posts:[]};
const cacheVideo={title:'عنوان غیرقابل بازنویسی',description:'توضیح ثابت'};
cacheCandidateRejection(rejectionCacheState,'Cache01',cacheVideo,
  'title_without_safe_editorial_rewrite',Date.parse('2026-11-04T12:00:00.000Z'));
assert.ok(getCachedCandidateRejection(rejectionCacheState,'Cache01',cacheVideo,
  Date.parse('2026-11-04T13:00:00.000Z')));
assert.equal(rejectionCacheState.candidateRejections.Cache01.titleRewritePolicyVersion, 20);
assert.equal(isTitleRewriteRejectionReason('title_without_safe_editorial_rewrite'), true);
assert.equal(isTitleRewriteRejectionReason('title_promotional_or_call_to_action'), true);
assert.equal(isTitleRewriteRejectionReason('title_generic_episode_label'), true);

assert.equal(isTitleRewriteRejectionReason('detail_gate:duration_out_of_short_form_range'), false);
const staleTitleCacheState = {candidateRejections:{Legacy:{...rejectionCacheState.candidateRejections.Cache01}}};
delete staleTitleCacheState.candidateRejections.Legacy.titleRewritePolicyVersion;
assert.equal(getCachedCandidateRejection(staleTitleCacheState, 'Legacy', cacheVideo,
  Date.parse('2026-11-04T13:00:00.000Z')), null,
  'a title rejection from an older rewrite policy must be retried immediately after the policy changes');
assert.equal(staleTitleCacheState.candidateRejections.Legacy, undefined);
assert.equal(detailFetchHttpDisposition(403), 'candidate_access_denied');
assert.equal(detailFetchHttpDisposition(401), 'session_expired');
assert.equal(detailFetchHttpDisposition(429), 'retryable');
assert.equal(detailFetchHttpDisposition(503), 'retryable');
assert.equal(detailFetchHttpDisposition(404), 'permanent');
assert.equal(categoryApiErrorHint({
  status: 403, contentType: 'application/json; charset=utf-8',
  body: JSON.stringify({ message: 'permission denied for this video' })
}), 'message:permission denied for this video',
'403 diagnostics should preserve a safe, useful API denial message');
assert.equal(categoryApiErrorHint({
  status: 403, contentType: 'application/json',
  body: JSON.stringify({ message: 'session token secret is invalid' })
}), 'body_keys:message',
'403 diagnostics must not expose authentication or session messages');
const forbiddenCacheState = {candidateRejections:{}};
cacheCandidateRejection(forbiddenCacheState,'Forbidden1',cacheVideo,
  'detail_fetch:forbidden_403',Date.parse('2026-11-05T10:00:00.000Z'),6*60*60*1000);
assert.ok(getCachedDetailAccessRejection(forbiddenCacheState,'Forbidden1',
  Date.parse('2026-11-05T11:00:00.000Z')),
  'a per-video 403 should be held in a six-hour candidate cooldown instead of retried every five minutes');
assert.equal(getCachedDetailAccessRejection(forbiddenCacheState,'Forbidden1',
  Date.parse('2026-11-05T16:00:00.000Z')), null,
  'the per-video 403 cooldown must expire so a later permission change can be rechecked');
const detailCacheState = {posts:[]};
cacheCandidateRejection(detailCacheState,'Detail01',cacheVideo,
  'detail_gate:duration_below_monetization_minimum',Date.parse('2026-11-04T12:00:00.000Z'));
assert.equal(detailCacheState.candidateRejections.Detail01.titleRewritePolicyVersion, null);
assert.ok(getCachedCandidateRejection(detailCacheState,'Detail01',cacheVideo,
  Date.parse('2026-11-04T13:00:00.000Z')),
  'below-minimum duration cooldowns must remain valid across title-only policy upgrades');
const oldLongDurationCache = {candidateRejections:{Long01:{
  fingerprint:candidateMetadataFingerprint(cacheVideo),
  reason:'detail_gate:duration_out_of_short_form_range',
  retryAfterAt:'2026-11-06T23:00:00.000Z'
}}};
assert.equal(getCachedCandidateRejection(oldLongDurationCache,'Long01',cacheVideo,
  Date.parse('2026-11-06T12:00:00.000Z')),null,
  'the obsolete local 180-second rejection must be invalidated immediately');
assert.equal(oldLongDurationCache.candidateRejections.Long01,undefined);
assert.equal(getCachedCandidateRejection(rejectionCacheState,'Cache01',
  {...cacheVideo,description:'توضیح تغییر کرده'},Date.parse('2026-11-04T13:00:00.000Z')),null,
  'changed source metadata must invalidate rejection cache immediately');
assert.equal(getCachedCandidateRejection(rejectionCacheState,'Cache01',cacheVideo,
  Date.parse('2026-11-04T19:00:01.000Z')),null,
  'static metadata rejection must be eligible for retry after six hours');

const cleanedTitle = cleanRepostCaptionTitle('کلیپ خنده‌دار از مسابقه فوتبال 😂 #فوتبال');
assert.ok(cleanedTitle.includes('مسابقه فوتبال'));
assert.doesNotMatch(cleanedTitle, /https?:\/\/|#/);
assert.equal(cleanRepostCaptionTitle(
  'کلیپ های طنز و خنده//بهرام افشاری برای کلیپ های بیشتر کانال ما را دنبال کنید'
), 'کلیپ های طنز و خنده بهرام افشاری',
  'repeated separators and trailing channel promotion must be removed while preserving the source subject');
const shortDescription = cleanRepostDescription('واکنش کوتاه خانواده در لحظه رسیدن مهمان.', 'عنوان منبع', cleanedTitle);
assert.ok(shortDescription.startsWith('واکنش کوتاه خانواده در لحظه رسیدن مهمان.'),
  'a factual source description above the safe minimum remains the body');
assert.ok(shortDescription.includes('خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن'));
const missingDescriptionFallback = cleanRepostDescription('', 'عنوان منبع', cleanedTitle);
assert.ok(missingDescriptionFallback.includes('این ویدئو دربارهٔ'));
assert.ok(missingDescriptionFallback.includes('عنوان منبع'));
assert.ok(!missingDescriptionFallback.includes(cleanedTitle),
  'description fallback must describe the original source title, not the generated repost title');
assert.ok(missingDescriptionFallback.length >= 30,
  'missing descriptions receive a neutral source-title-based description rather than filler');

const sourceDescription = 'در این ویدئو، هنگام برگزاری مولودی واکنش خانواده به تنها ماندن یکی از اعضا دیده می‌شود و رفتار او باعث خنده اطرافیان می‌شود.';
assert.equal(descriptionBasedTitleCandidate('واکنش کوتاه خانواده', 'طرز تهیه خورشت بامیه با مرغ'), null,
  'a short, generic description must not override a more specific source headline');
assert.throws(() => createRepostMetadata({
  ...valid,
  title: 'این ویدیو رو دوست داشتین',
  description: ''
}, 'EngagementTitle01'), /filo_title_policy:/,
'a generic engagement prompt must never pass the final shared title builder');
assert.throws(() => createRepostMetadata({
  ...valid,
  title: 'آهنگ های جدید و زیبا و قشنگ و دوست داشتنی',
  description: 'آهنگ های جدید و بسیار زیبا و قشنگ و دوست داشتنی'
}, 'GenericSongTitle01'), /filo_title_policy:/,
'generic music/category/praise wording without a song or artist must fail closed');
assert.throws(() => createRepostMetadata({
  ...valid,
  title: 'محتوای هوش مصنوعی داستان حیوانات طنز',
  description: ''
}, 'GenericAITitle01'), /filo_title_policy:/,
'broad AI/story/category words without a concrete topic must fail closed');
const groundedEngagementMetadata = createRepostMetadata({
  ...valid,
  title: 'این ویدیو رو دوست داشتین',
  description: 'در این ویدئو، واکنش ناگهانی گربه به صدای زنگ دیده می‌شود.'
}, 'GroundedEngagement01');
assert.match(groundedEngagementMetadata.title, /گربه/u,
'a factual source-description sentence may replace an unusable engagement-bait title');
assert.doesNotMatch(groundedEngagementMetadata.title, /دوست داشتین|ویدیو رو/u);
const namedGroupTitle = createRepostMetadata({
  ...valid,
  title: 'گروه موسیقی مجلس افروز اجرای مجالس عروسی عقد تولد و مهمانی ها',
  description: 'اجرای موسیقی مجلس افروز برای مراسم عروسی و جشن‌ها.'
}, 'NamedMusicGroup01');
assert.match(namedGroupTitle.title, /مجلس افروز/u);
assert.ok(namedGroupTitle.title.length <= 52,
'a verbose event-band title should be rewritten to its source-backed subject without keyword stuffing');
const specificSongMetadata = createRepostMetadata({
  ...valid,
  title: 'آهنگ یه روزی تنگ غروب آسمون از کیوان',
  description: ''
}, 'SpecificSong01');
assert.match(specificSongMetadata.title, /کیوان/u,
'identified song/artist titles must remain valid after generic music words are excluded');

const shortMetadata = createRepostMetadata({
  ...valid,
  title: 'طرز تهیه خورشت بامیه با مرغ',
  description: 'واکنش کوتاه خانواده'
}, 'AbC1234');
assert.equal(shortMetadata.title, 'طرز تهیه خورشت بامیه با مرغ',
  'a clear, concise source headline should be retained while Filo title emoji are omitted');
assert.match(shortMetadata.description, /این ویدئو دربارهٔ/);
assert.match(shortMetadata.description, /واکنش کوتاه خانواده/);
assert.match(shortMetadata.description, /طرز تهیه خورشت بامیه با مرغ/);
assert.doesNotMatch(shortMetadata.description, /روش پخت خورشت بامیه با مرغ/,
  'description fallback must refer to the original source wording rather than the editorial rewrite');
assert.ok(shortMetadata.description.length >= 30,
  'short captions must be expanded only with a neutral sentence grounded in the source title');
assert.ok(shortMetadata.title.length >= 20 && shortMetadata.title.length <= 80,
  'generated titles must remain within the current 80-character Filo field limit');
const shortTitle = createDistinctRepostTitle('طرز تهیه چای', '');
assert.equal(shortTitle, '',
  'a source title below the observed platform-safe floor must not be submitted without factual expansion');
assert.equal(createDistinctRepostTitle('چای', ''), '',
  'titles too short for the conservative local floor must fail closed, not be submitted as-is');
assert.equal(fitFiloTitleLength('خیلی کوتاه'), '',
  'the local title fitter must reject titles under the conservative 20-character floor');
assert.equal(fitFiloTitleLength('آموزش کامل آشپزی § و تهیه غذای خانگی').includes('§'), false,
  'unsupported symbols are stripped before the title is submitted');
const expandedShortSource = createRepostMetadata({
  ...valid,
  title: 'چای',
  description: 'طرز تهیه چای با هل و دارچین در خانه برای یک نوشیدنی گرم و خوش‌عطر.'
}, 'Tea001');
assert.ok(expandedShortSource.title.length >= 20 && expandedShortSource.title.length <= 80,
  'a short source title may be expanded only from factual details in its description');
assert.match(expandedShortSource.title, /چای/u,
  'the expanded title must preserve the source subject');
const sanitizedSourceMetadata = createRepostMetadata({
  ...valid,
  title: 'آموزش کامل آشپزی § و تهیه غذای خانگی',
  description: 'آموزش کامل آشپزی و تهیه غذای خانگی با چند مرحله ساده.'
}, 'SafeTitle01');
assert.doesNotMatch(sanitizedSourceMetadata.title, /§/u,
  'the final title selected from source metadata must pass through the unsupported-character sanitizer');
const fittedLongTitle = fitFiloTitleLength('ترانهٔ بسیار زیبا و شنیدنی از خوانندهٔ محبوب و پرطرفدار برای یک شب بارانی در شهر و کوچه‌های قدیمی با صدای گرم و دلنشین');
assert.equal(fittedLongTitle, '',
  'long titles without a natural sentence boundary must be rejected instead of being cut mid-sentence');
assert.equal(editorialTitleQualityReason('ترفند آشپزی'), 'title_generic_without_subject',
  'category labels alone are not a sufficiently informative editorial headline');
assert.equal(createRepostMetadata({
  ...valid,
  title: 'آموزش پخت کیک شکلاتی / آموزش آشپزی / اسمرفود',
  description: 'پخت کیک شکلاتی'
}, 'Cake001').title, 'آموزش پخت کیک شکلاتی',
'category suffixes should be removed and Filo title emoji omitted while retaining the source headline');
assert.throws(() => createRepostMetadata({
  ...valid,
  title: 'پیغام توهین آمیز به یک بازیکن',
  description: 'متن کوتاه'
}, 'AbC1236'), /filo_policy_text_risk:insult_or_defamation/);
assert.throws(() => createRepostMetadata({
  ...valid,
  title: 'لینک https://example.com ویدئو',
  description: 'توضیح کوتاه'
}, 'AbC1237'), /filo_title_policy:/,
'external links are stripped, but a title without a verifiable subject must still fail closed');

const promoCleaned = cleanRepostDescription(
  'ریمیکی جذاب از یکی از طرفداران گاد آف وار برای شما عزیزان. همراه ما باشید و لذت ببرید. 🔥',
  'ریمیک جدید گاد آف وار ۲ برای کنسول PS5',
  'ریمیک طرفداری از گاد آف وار ۲ برای PS5'
);
assert.match(promoCleaned, /طرفداران گاد آف وار/);
assert.doesNotMatch(promoCleaned, /برای شما عزیزان|همراه ما|لذت ببرید|🔥/);

const pngHeader = Buffer.alloc(24);
Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngHeader, 0);
pngHeader.writeUInt32BE(1600, 16);
pngHeader.writeUInt32BE(900, 20);
assert.deepEqual(imageDimensionsFromDataUrl('data:image/png;base64,' + pngHeader.toString('base64')), { width: 1600, height: 900 });
pngHeader.writeUInt32BE(1200, 16);
pngHeader.writeUInt32BE(900, 20);
const nonWideCover = imageDimensionsFromDataUrl('data:image/png;base64,' + pngHeader.toString('base64'));
assert.equal(Math.abs(nonWideCover.width / nonWideCover.height - 16 / 9) <= 0.02, false);
const safePublishContext={
  sourceCode:'Source01',republishFrom:'Source01',videoCode:'NewVid01',
  isMadeByMe:'false',canRepublish:'true',hasComment:'true',over18:'false',madeForKids:'false',canMakeMoney:'true',dontPublish:'0',metadataOk:true
};
assert.deepEqual(buildNativePublishGuardFailures(safePublishContext),[],
  'a valid source must pass native safety guards');
const urlEncodedPublishBody = parseFiloPublishRequestBody(
  'republishFrom=Source01&videoCode=NewVid01&canRepublish=true&canMakeMoney=true&isMadeByMe=false&dontPublish=0&title=New+title&hasComment=false',
  'application/x-www-form-urlencoded; charset=UTF-8'
);
assert.equal(urlEncodedPublishBody.format, 'urlencoded');
assert.equal(getPublishBodyParam(urlEncodedPublishBody.params, 'republish_from'), 'Source01');
assert.equal(getPublishBodyParam(urlEncodedPublishBody.params, 'video_code'), 'NewVid01');
urlEncodedPublishBody.params.set('over18', 'true');
assert.equal(setPublishBodyParam(urlEncodedPublishBody, 'over18', 'false'), true);
assert.equal(getPublishBodyParam(urlEncodedPublishBody.params, 'over18'), 'false');
assert.equal(setPublishBodyParam(urlEncodedPublishBody, 'hasComment', 'true'), true);
assert.equal(getPublishBodyParam(urlEncodedPublishBody.params, 'has_comment'), 'true');
assert.equal(serializeFiloPublishRequestBody(urlEncodedPublishBody),
  'republishFrom=Source01&videoCode=NewVid01&canRepublish=true&canMakeMoney=true&isMadeByMe=false&dontPublish=0&title=New+title&hasComment=true&over18=false');

const jsonPublishBody = parseFiloPublishRequestBody(
  JSON.stringify({ data: { republishFrom: 'Source02', videoCode: 'NewVid02', canRepublish: true, canMakeMoney: true } }),
  'application/json'
);
assert.equal(jsonPublishBody.format, 'json');
assert.equal(getPublishBodyParam(jsonPublishBody.params, 'republish_from'), 'Source02');
assert.equal(getPublishBodyParam(jsonPublishBody.params, 'video_code'), 'NewVid02');
setJsonPublishBodyField(jsonPublishBody.json, 'selectedFrame', 'data:image/png;base64,AAAA');
assert.equal(JSON.parse(serializeFiloPublishRequestBody(jsonPublishBody)).data.selectedFrame,
  'data:image/png;base64,AAAA');
assert.equal(setPublishBodyParam(jsonPublishBody, 'over18', 'false'), true);
assert.equal(setPublishBodyParam(jsonPublishBody, 'madeForKids', 'false'), true);
assert.equal(setPublishBodyParam(jsonPublishBody, 'hasComment', 'true'), true);
assert.equal(getPublishBodyParam(jsonPublishBody.params, 'over18'), 'false');
assert.equal(getPublishBodyParam(jsonPublishBody.params, 'madeForKids'), 'false');
assert.equal(getPublishBodyParam(jsonPublishBody.params, 'hasComment'), 'true');
const normalizedJsonPublishBody = JSON.parse(serializeFiloPublishRequestBody(jsonPublishBody));
assert.equal(normalizedJsonPublishBody.data.over18, 'false');
assert.equal(normalizedJsonPublishBody.data.madeForKids, 'false');
assert.equal(normalizedJsonPublishBody.data.hasComment, 'true');

const snakeCaseJsonPublishBody = parseFiloPublishRequestBody(
  JSON.stringify({ data: { over_18: 'true', made_for_kids: 'true', has_comment: 'false' } }),
  'application/json'
);
assert.equal(setPublishBodyParam(snakeCaseJsonPublishBody, 'over18', 'false'), true);
assert.equal(setPublishBodyParam(snakeCaseJsonPublishBody, 'madeForKids', 'false'), true);
assert.equal(setPublishBodyParam(snakeCaseJsonPublishBody, 'hasComment', 'true'), true);
const snakeCaseNormalized = JSON.parse(serializeFiloPublishRequestBody(snakeCaseJsonPublishBody));
assert.equal(snakeCaseNormalized.data.over_18, 'false');
assert.equal(snakeCaseNormalized.data.made_for_kids, 'false');
assert.equal(snakeCaseNormalized.data.has_comment, 'true');

const multipartBoundary = '----FiloBoundary123';
const multipartBody = [
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="republishFrom"',
  '',
  'Source03',
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="videoCode"',
  '',
  'NewVid03',
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="canRepublish"',
  '',
  'true',
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="canMakeMoney"',
  '',
  'true',
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="hasComment"',
  '',
  'true',
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="over18"',
  '',
  'false',
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="madeForKids"',
  '',
  'false',
  '--' + multipartBoundary + '--',
  ''
].join('\r\n');
const multipartPublishBody = parseFiloPublishRequestBody(
  multipartBody, 'multipart/form-data; boundary=' + multipartBoundary
);
assert.equal(multipartPublishBody.format, 'multipart');
assert.equal(getPublishBodyParam(multipartPublishBody.params, 'republish_from'), 'Source03');
assert.equal(getPublishBodyParam(multipartPublishBody.params, 'video_code'), 'NewVid03');
assert.deepEqual([...parseMultipartPublishBody(multipartBody, multipartBoundary).keys()],
  ['republishFrom', 'videoCode', 'canRepublish', 'canMakeMoney', 'hasComment', 'over18', 'madeForKids']);
assert.equal(setPublishBodyParam(multipartPublishBody, 'hasComment', 'true'), true);
assert.equal(setPublishBodyParam(multipartPublishBody, 'over18', 'false'), true);
assert.equal(getPublishBodyParam(multipartPublishBody.params, 'madeForKids'), 'false');
assert.equal(setPublishBodyParam(multipartPublishBody, 'madeForKids', 'false'), true);
assert.equal(setPublishBodyParam(multipartPublishBody, 'over18', 'true'), false);

const multipartKidsChecked = parseFiloPublishRequestBody([
  '--' + multipartBoundary,
  'Content-Disposition: form-data; name="madeForKids"',
  '',
  'true',
  '--' + multipartBoundary + '--',
  ''
].join('\r\n'), 'multipart/form-data; boundary=' + multipartBoundary);
assert.equal(getPublishBodyParam(multipartKidsChecked.params, 'madeForKids'), 'true');
assert.equal(setPublishBodyParam(multipartKidsChecked, 'madeForKids', 'false'), false,
  'a checked children-only flag in a multipart request must fail closed');

assert.ok(buildNativePublishGuardFailures({...safePublishContext,hasComment:'false'})
  .includes('comments_permission_not_enabled'),
  'general-audience reposts must never submit without comments enabled');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,hasComment:undefined})
  .includes('comments_permission_not_enabled'),
  'missing comments permission must fail closed');
assert.deepEqual(buildNativePublishGuardFailures({...safePublishContext,metadataOk:false}),
  ['metadata_policy_guard_failed'],
  'metadata policy must remain a hard publishing guard');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,canMakeMoney:'false'})
  .includes('monetization_permission_missing'),
  'missing monetization permission must remain a hard publishing guard');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,canRepublish:'false'})
  .includes('native_republish_permission_missing'),
  'missing native repost permission must remain a hard publishing guard');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,over18:undefined})
  .includes('age_restriction_not_disabled'),
  'missing age-restriction field must block native publication before submission');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,madeForKids:undefined})
  .includes('kids_only_flag_unexpected'),
  'missing made-for-children field must block native publication before submission');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,over18:'true'})
  .includes('age_restriction_not_disabled'),
  'general-audience reposts must never submit with the under-18 restriction checked');
assert.ok(buildNativePublishGuardFailures({...safePublishContext,madeForKids:'true'})
  .includes('kids_only_flag_unexpected'),
  'general-audience reposts must never be labelled as made exclusively for children');
assert.deepEqual(buildNativePublishGuardFailures({
  ...safePublishContext,selectedFramePresent:false,coverAspectOk:false
}),[],
  'a missing cover and non-16:9 video frame must not block the publish request');
assert.equal(buildNativePublishGuardFailures(safePublishContext).some(reason=>/cover|frame|thumbnail/i.test(reason)),false,
  'cover selection and aspect ratio must never block the publish request');
assert.equal(safeApiDiagnosticValue({r:'خطا\nتکرار',items:[1,2,3]}).r,'خطا تکرار',
  'Filo diagnostics must sanitize multiline response fields');

const unconfirmed=buildUnconfirmedSubmissionResult({
 sourceCode:'Source01',newVideoCode:'NewVid01',publishPayload:{sourceCode:'Source01',newVideoCode:'NewVid01'},
 repostTitle:'عنوان تازه',repostDescription:'توضیح کامل برای ثبت وضعیت ارسال نامشخص'
});
assert.equal(unconfirmed.status,'submitted_unconfirmed');
assert.equal(unconfirmed.sourceCode,'Source01');
assert.equal(unconfirmed.newVideoCode,'NewVid01',
 'unconfirmed submissions must retain the generated video code for later public reconciliation');
assert.equal(unconfirmed.repostMetadata.title,'عنوان تازه',
 'unconfirmed submissions must retain the expected title for later public verification');


assert.equal(detailGate({}, { ...valid }).eligible, false, 'global search must never bypass the native Filo permission gate');

assert.deepEqual(detailGate({ is_republish: 1, stop_upload: 0 }, {
  can_republish: 1, active: 1, status_id: 1, file_deleted: 0,
  only_in_filo: 0, has_audio: 1, can_make_money: 1, duration: 32
}), { eligible: true, reason: 'filo_native_republish_permitted' });
assert.deepEqual(detailGate({ is_republish: 1, stop_upload: 0 }, {
  can_republish: 1, active: 1, status_id: 1, file_deleted: 0,
  only_in_filo: 0, has_audio: 1, can_make_money: 1, duration: 32, over18: 1
}), { eligible: false, reason: 'source_age_restricted' });
assert.deepEqual(detailGate({ is_republish: 1, stop_upload: 0 }, {
  can_republish: 1, active: 1, status_id: 1, file_deleted: 0,
  only_in_filo: 0, has_audio: 1, can_make_money: 1, duration: 32, made_for_kids: 1
}), { eligible: false, reason: 'source_made_for_kids' });

assert.equal(detailGate({ is_republish: 1 }, { ...valid, can_republish: 0, duration: 32 }).eligible, false);
assert.equal(detailGate({ is_republish: 0 }, { ...valid, duration: 32 }).eligible, false);
assert.equal(detailGate({ is_republish: 1, stop_upload: 1 }, { ...valid, duration: 32 }).eligible, false);
assert.equal(detailGate({ is_republish: 1 }, { ...valid, only_in_filo: 1, duration: 32 }).eligible, false);
assert.equal(detailGate({ is_republish: 1 }, { ...valid, duration: 9 }).eligible, false,
  'videos under ten seconds remain ineligible for monetization');
assert.equal(detailGate({ is_republish: 1 }, { ...valid, duration: 181 }).eligible, true,
  'videos longer than 180 seconds must pass the local duration gate when all authoritative Filo flags pass');
assert.equal(detailGate({ is_republish: 1 }, { ...valid, duration: 900 }).eligible, true,
  'there is no local upper-duration cap for authorized, monetizable source videos');
assert.equal(feedGateHintScore({ ...valid, duration: 240 }), feedGateHintScore({ ...valid, duration: 30 }),
  'long videos must not receive a lower feed hint score solely because of duration');

const state = {
  posts: [
    { sourceCode: 'old', status: 'public_verified', submittedAt: '2026-11-02T00:00:00.000Z' },
    { sourceCode: 'pending', status: 'submitted_pending_approval', submittedAt: '2026-11-02T00:10:00.000Z' },
    { sourceCode: 'rejected', status: 'rejected_by_filo', attemptedAt: '2026-11-02T00:20:00.000Z' }
  ]
};
assert.equal(dailyCount(state, Date.parse('2026-11-02T12:00:00.000Z')), 3,
  'rejected Filo attempts must remain visible in the operation-count diagnostics');
assert.equal(dailyCount(state, Date.parse('2026-11-03T00:05:00.000Z')), 2,
  'the rolling 24-hour window includes pending and rejected operations across UTC midnight');
assert.equal(dailyCount(state, Date.parse('2026-11-03T00:10:00.000Z')), 1,
  'an operation older than 24 hours expires while the later rejected attempt remains counted');

const momentumState = { posts: [] };
const momentumStart = Date.parse('2026-11-04T00:00:00.000Z');
const baseline = [
  { video_code: 'Comedy01', title: 'طنز خنده دار تازه', create_date: '۲ ساعت پیش', visit_count: 100, plays: 10 },
  { video_code: 'Tutorial1', title: 'ترفند کاربردی تازه', create_date: '۲ ساعت پیش', visit_count: 100, plays: 10 },
  { video_code: 'Old001', title: 'ویدئوی قدیمی', create_date: '۷۳ ساعت پیش', visit_count: 100, plays: 10 },
  { video_code: 'ViewsOnly', title: 'ویدئوی بدون شمارنده پخش', create_date: '۲ ساعت پیش', visit_count: 100 }
];
const firstRank = rankCandidatesByMomentum(baseline, momentumState, momentumStart);
assert.equal(firstRank.length, 4,
  'older videos remain eligible for observation alongside new candidates; first sightings still use safe cumulative-count fallback');
assert.equal(firstRank[0].rankingMetric, 'freshness');
assert.equal(firstRank[0].selectionMode, 'awaiting_independent_acceleration');
assert.equal(firstRank.every(entry => entry.growthGatePassed === false), true,
  'cumulative play/view counts cannot qualify a new candidate without independent acceleration');
assert.equal(firstRank.every(entry => !entry.hasMeasuredGrowth), true);

const secondScan = [
  { ...baseline[0], visit_count: 200, plays: 30 },
  { ...baseline[1], visit_count: 250, plays: 20 },
  { ...baseline[2], visit_count: 400, plays: 30 },
  { ...baseline[3], visit_count: 250 }
];
const secondRank = rankCandidatesByMomentum(secondScan, momentumState, momentumStart + 10 * 60 * 1000);
assert.equal(secondRank.length, 4, 'older videos remain observable and views-only fallback remains available');
const comedyRank = secondRank.find(entry => entry.item.video_code === 'Comedy01');
assert.ok(comedyRank);
assert.equal(comedyRank.momentum.playsPerMinute, 2);
assert.equal(comedyRank.momentum.viewsPerMinute, 10);
assert.equal(comedyRank.rankingMetric, 'freshness',
  'two observations show velocity but not yet acceleration; candidate must await a third sample');
const tutorialRank = secondRank.find(entry => entry.item.video_code === 'Tutorial1');
assert.equal(tutorialRank.momentum.playsPerMinute, 1);
const viewsOnlyRank = secondRank.find(entry => entry.item.video_code === 'ViewsOnly');
assert.ok(viewsOnlyRank);
assert.equal(viewsOnlyRank.rankingMetric, 'freshness',
  'views velocity alone is not an acceleration fallback until a third independent sample arrives');
assert.equal(comedyRank.growthGatePassed, false);
assert.equal(viewsOnlyRank.growthGatePassed, false,
  'neither play nor view velocity alone can pass the acceleration gate');
const olderRank = secondRank.find(entry => entry.item.video_code === 'Old001');
assert.ok(olderRank, 'a 73-hour candidate remains in the discovery/ranking pool');
assert.equal(olderRank.hasPositivePlayGrowth, true);

const nativeCadenceState = { candidateMomentum:{} };
const nativeCadenceStart = Date.parse('2026-11-06T02:00:00.000Z');
const nativeCadenceItem = {
  video_code:'NativeCadence',
  title:'ویدئوی تازه با نمونه‌های مستقل',
  create_date:'۲ ساعت پیش',
  visit_count:100,
  plays:10
};
rankCandidatesByMomentum([nativeCadenceItem], nativeCadenceState, nativeCadenceStart);
rankCandidatesByMomentum([
  {...nativeCadenceItem, visit_count:140, plays:30}
], nativeCadenceState, nativeCadenceStart + 4 * 60 * 1000);
assert.equal(nativeCadenceState.candidateMomentum.NativeCadence.samples.length,2,
  'native feed observations four minutes apart must count as independent samples');

const hintPriorityState = {posts:[]};
const hintPriorityStart = Date.parse('2026-11-04T01:00:00.000Z');
const hintBaseline = [
  {video_code:'FastGrowth',title:'رشد سریع بازدید یک ویدئو',create_date:'۲ ساعت پیش',visit_count:100,plays:10,can_republish:0,has_audio:0,can_make_money:0,duration:30},
  {video_code:'SlowGrowth',title:'ویدئوی محبوب با رشد آرام',create_date:'۲ ساعت پیش',visit_count:100,plays:10,can_republish:1,has_audio:1,can_make_money:1,duration:30}
];
rankCandidatesByMomentum(hintBaseline,hintPriorityState,hintPriorityStart);
const hintSecondScan = [
  {...hintBaseline[0],visit_count:700,plays:210},
  {...hintBaseline[1],visit_count:150,plays:20}
];
rankCandidatesByMomentum(hintSecondScan,hintPriorityState,hintPriorityStart+5*60*1000);
const hintThirdScan = [
  {...hintBaseline[0],visit_count:1600,plays:1000},
  {...hintBaseline[1],visit_count:175,plays:25}
];
const hintRank = rankCandidatesByMomentum(hintThirdScan,hintPriorityState,hintPriorityStart+10*60*1000);
assert.equal(hintRank[0].item.video_code,'FastGrowth',
  'positive measured play acceleration across three independent observations must outrank feed hints');
assert.equal(hintRank.find(entry=>entry.item.video_code==='FastGrowth').growthGatePassed,true);
const slowGrowth = hintRank.find(entry=>entry.item.video_code==='SlowGrowth');
assert.equal(slowGrowth.growthGatePassed,true,
  'fresh content with three independent samples and positive measured velocity may pass without positive acceleration');
assert.ok(hintRank.find(entry=>entry.item.video_code==='FastGrowth').momentumScore > slowGrowth.momentumScore,
  'a slower fresh candidate must not outrank stronger measured momentum through feed hints');

const thirdScan = [
  { ...baseline[0], visit_count: 500, plays: 50 },
  { ...baseline[1], visit_count: 300, plays: 30 },
  { ...baseline[2], visit_count: 900, plays: 60 },
  { ...baseline[3], visit_count: 500 }
];
const thirdRank = rankCandidatesByMomentum(thirdScan, momentumState, momentumStart + 20 * 60 * 1000);
const thirdComedyRank = thirdRank.find(entry => entry.item.video_code === 'Comedy01');
assert.ok(thirdComedyRank);
assert.equal(thirdComedyRank.momentum.playsPerMinute, 2);
assert.equal(thirdComedyRank.momentum.playsAccelerationPerMinute, 0);
assert.equal(thirdComedyRank.momentum.viewsPerMinute, 20,
  'velocity is estimated across the recent independent-sample window, not only the last adjacent interval');
assert.ok(thirdRank.some(entry => entry.item.video_code === 'ViewsOnly'));


const rotatingMomentumState = { candidateMomentum:{} };
const rotatingMomentumStart = Date.parse('2026-11-06T00:00:00.000Z');
const rotatingCandidateBase = {
  video_code:'Rotating72',
  title:'ویدئوی دارای رشد در صفحات عمیق',
  create_date:'۵۰ ساعت پیش',
  visit_count:100,
  plays:10
};
rankCandidatesByMomentum([rotatingCandidateBase], rotatingMomentumState, rotatingMomentumStart);
rankCandidatesByMomentum([
  {...rotatingCandidateBase,visit_count:180,plays:20}
], rotatingMomentumState, rotatingMomentumStart + 45 * 60 * 1000);
const rotatingRank = rankCandidatesByMomentum([
  {...rotatingCandidateBase,visit_count:320,plays:35}
], rotatingMomentumState, rotatingMomentumStart + 90 * 60 * 1000);
const rotatingCandidate = rotatingRank.find(entry => entry.item.video_code === 'Rotating72');
assert.equal(rotatingCandidate.momentum.playsSampleCount,3,
  'a 72-hour candidate revisited on rotating category pages must retain three independent samples');
assert.equal(rotatingCandidate.growthGatePassed,true,
  'the 3-hour evidence history must allow a positive-velocity candidate sampled 45 minutes apart to qualify');

const accelerationState = { posts: [] };
const accelerationStart = Date.parse('2026-11-06T00:00:00.000Z');
const accelerationBaseline = [
  { video_code:'AccelPlay', title:'رشد شتاب‌دار پخش', create_date:'۲ ساعت پیش', visit_count:100, plays:100 },
  { video_code:'StablePlay', title:'رشد ثابت پخش', create_date:'۲ ساعت پیش', visit_count:100, plays:100 },
  { video_code:'AccelViews', title:'رشد شتاب‌دار بازدید', create_date:'۲ ساعت پیش', visit_count:100 },
  { video_code:'ZeroPlayView', title:'شمارندهٔ پخش صفر و رشد بازدید', create_date:'۲ ساعت پیش', visit_count:100, play_count:0 },
  { video_code:'FlatPlayView', title:'شمارندهٔ پخش غیرصفر و ثابت', create_date:'۲ ساعت پیش', visit_count:100, play_count:10 },
  { video_code:'StableView', title:'سرعت بازدید مثبت و پایدار', create_date:'۲ ساعت پیش', visit_count:100 }
];
const accelerationFirst = rankCandidatesByMomentum(
  accelerationBaseline, accelerationState, accelerationStart
);
assert.equal(accelerationFirst.filter(entry => entry.hasPositiveAcceleration).length, 0,
  'one observation cannot satisfy the acceleration gate');
const accelerationSecond = rankCandidatesByMomentum([
  { ...accelerationBaseline[0], visit_count:110, plays:110 },
  { ...accelerationBaseline[1], visit_count:110, plays:110 },
  { ...accelerationBaseline[2], visit_count:110 },
  { ...accelerationBaseline[3], visit_count:110, play_count:0 },
  { ...accelerationBaseline[4], visit_count:110, play_count:10 },
  { ...accelerationBaseline[5], visit_count:110 }
], accelerationState, accelerationStart + 5 * 60 * 1000);
assert.equal(accelerationSecond.filter(entry => entry.hasPositiveAcceleration).length, 0,
  'two observations establish velocity but not acceleration');
const accelerationThird = rankCandidatesByMomentum([
  { ...accelerationBaseline[0], visit_count:130, plays:130 },
  { ...accelerationBaseline[1], visit_count:120, plays:120 },
  { ...accelerationBaseline[2], visit_count:130 },
  { ...accelerationBaseline[3], visit_count:130, play_count:0 },
  { ...accelerationBaseline[4], visit_count:130, play_count:10 },
  { ...accelerationBaseline[5], visit_count:120 }
], accelerationState, accelerationStart + 10 * 60 * 1000);
const playAccelerator = accelerationThird.find(entry => entry.item.video_code === 'AccelPlay');
const stableVelocity = accelerationThird.find(entry => entry.item.video_code === 'StablePlay');
const viewAccelerator = accelerationThird.find(entry => entry.item.video_code === 'AccelViews');
const zeroPlayViewFallback = accelerationThird.find(entry => entry.item.video_code === 'ZeroPlayView');
const flatPlayView = accelerationThird.find(entry => entry.item.video_code === 'FlatPlayView');
const stableView = accelerationThird.find(entry => entry.item.video_code === 'StableView');
assert.equal(playAccelerator.accelerationEvidence.metric, 'plays');
assert.equal(playAccelerator.hasPositiveAcceleration, true,
  'a positive increase in play velocity across three observations must pass');
assert.equal(stableVelocity.hasPositiveAcceleration, false,
  'acceleration remains zero when positive play velocity is flat');
assert.equal(stableVelocity.growthGatePassed, true,
  'fresh content with three independent samples and positive measured play velocity qualifies without acceleration');
assert.equal(viewAccelerator.accelerationEvidence.metric, 'views');
assert.equal(viewAccelerator.hasPositiveAcceleration, true,
  'views acceleration is the fallback only when a play counter is unavailable');
assert.equal(zeroPlayViewFallback.playCounterZeroStalled, true,
  'a zero play counter must be proven static across at least three independent samples');
assert.equal(zeroPlayViewFallback.accelerationEvidence.metric, 'views');
assert.equal(zeroPlayViewFallback.hasPositiveAcceleration, true,
  'measured view acceleration can be used when the available play counter is demonstrably stuck at zero');
assert.equal(flatPlayView.playCounterZeroStalled, false);
assert.equal(flatPlayView.hasPositiveAcceleration, false,
  'a nonzero but flat play counter must not be bypassed by growing views');
assert.equal(flatPlayView.growthGatePassed, false);
assert.equal(stableView.growthGatePassed, true,
  'fresh content with three independent samples and positive measured views qualifies without acceleration');
assert.equal(stableView.hasPositiveAcceleration, false,
  'flat view velocity must not be mistaken for positive acceleration');

const flatPlayVelocityEvidence = candidateAccelerationEvidence({
  playMetric:{available:true,value:100},
  hasPositivePlayGrowth:true,
  momentum:{playsSampleCount:3,playsPerMinute:4,playsAccelerationAvailable:true,playsAccelerationPerMinute:0}
});
assert.equal(flatPlayVelocityEvidence.passed,true,
  'three independent samples with positive play velocity pass the base freshness subgate without acceleration');
assert.equal(candidateRecencyMomentumEvidence({
  ageHours:48, accelerationEvidence:flatPlayVelocityEvidence
}).passed,true,
  'positive measured play velocity remains sufficient after 24 hours; acceleration is only a ranking bonus');

const lowPlayVelocity = candidateAccelerationEvidence({
  playMetric:{available:true,value:10},
  hasPositivePlayGrowth:true,
  momentum:{playsSampleCount:3,playsPerMinute:0.04,playsAccelerationAvailable:true,playsAccelerationPerMinute:0.01}
});
assert.equal(lowPlayVelocity.passed,false, 'tiny positive play movement is not sufficient evidence of meaningful momentum');
assert.equal(lowPlayVelocity.reason,'play_velocity_below_minimum');
const lowViewVelocity = candidateAccelerationEvidence({
  playMetric:{available:false,value:null},
  hasPositiveViewGrowth:true,
  momentum:{viewsSampleCount:3,viewsPerMinute:0.02,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:0.01}
});
assert.equal(lowViewVelocity.passed,false, 'tiny positive view movement is not sufficient evidence of meaningful momentum');
assert.equal(lowViewVelocity.reason,'view_velocity_below_minimum');

assert.equal(candidateAccelerationEvidence({
  playMetric:{available:true,value:100},
  hasPositivePlayGrowth:false,
  hasPositiveViewGrowth:true,
  momentum:{playsSampleCount:3,playsPerMinute:0,playsAccelerationAvailable:true,playsAccelerationPerMinute:0,
    viewsSampleCount:3,viewsPerMinute:20,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:10}
}).passed,false,
  'view growth must not replace an available but non-growing play counter');
assert.equal(candidateAccelerationEvidence({
  playMetric:{available:false},
  hasPositivePlayGrowth:false,
  hasPositiveViewGrowth:true,
  momentum:{viewsSampleCount:3,viewsPerMinute:20,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:10}
}).passed,true,
  'view acceleration is allowed when no play counter is available');
assert.equal(candidateAccelerationEvidence({
  playMetric:{available:true,value:0},
  playCounterZeroStalled:true,
  hasPositivePlayGrowth:false,
  hasPositiveViewGrowth:true,
  momentum:{playsSampleCount:3,playsPerMinute:0,playsAccelerationAvailable:false,playsAccelerationPerMinute:0,
    viewsSampleCount:3,viewsPerMinute:20,viewsAccelerationAvailable:true,viewsAccelerationPerMinute:10}
}).passed,true,
  'view acceleration can replace a play counter only when it is independently proven stuck at zero');
assert.equal(candidateAccelerationEvidence({
  hasPositivePlayGrowth:true,
  momentum:{playsSampleCount:2,playsPerMinute:10,playsAccelerationAvailable:false,playsAccelerationPerMinute:3}
}).passed, false, 'acceleration requires at least three independent samples');

assert.equal(isInsufficientAccelerationSampleReason('insufficient_play_samples'), true,
  'the diagnostic counter must count candidates with insufficient play samples');
assert.equal(isInsufficientAccelerationSampleReason('insufficient_view_samples'), true,
  'the diagnostic counter must count candidates with insufficient view samples');
assert.equal(isInsufficientAccelerationSampleReason('no_positive_play_velocity'), false,
  'candidates with enough samples but no growth must not be counted as sample-deficient');

const plateauState = { posts: [] };
const plateauStart = Date.parse('2026-11-06T02:00:00.000Z');
const plateauBase = {
  video_code:'PlateauViews',
  title:'رشد بازدید ویدئوی طنز',
  create_date:'۲ ساعت پیش',
  visit_count:100
};
rankCandidatesByMomentum([plateauBase], plateauState, plateauStart);
rankCandidatesByMomentum([{...plateauBase, visit_count:120}], plateauState, plateauStart + 5 * 60000);
rankCandidatesByMomentum([{...plateauBase, visit_count:120}], plateauState, plateauStart + 10 * 60000);
const plateauRank = rankCandidatesByMomentum(
  [{...plateauBase, visit_count:120}], plateauState, plateauStart + 15 * 60000
);
const plateauCandidate = plateauRank.find(entry => entry.item.video_code === 'PlateauViews');
assert.equal(plateauCandidate.momentum.viewsSampleCount, 4);
assert.ok(plateauCandidate.momentum.viewsPerMinute > 0,
  'a flat final five-minute interval must not erase growth measured across the recent sample window');
assert.equal(plateauCandidate.growthGatePassed, true,
  'fresh content with positive trailing-window view velocity can pass without an acceleration bonus');
assert.equal(plateauCandidate.hasPositiveAcceleration, false,
  'a plateau in the latest interval must be treated as non-accelerating, not as momentum');

const audienceState = { posts: [] };
const audienceStart = Date.parse('2026-11-06T03:00:00.000Z');
const audienceBaseline = [
  {video_code:'AudienceComedy',title:'طنز و خنده در یک موقعیت عجیب',create_date:'۲ ساعت پیش',category_id:6,duration:30,visit_count:100,plays:100},
  {video_code:'AudienceGeneral',title:'یک ویدئوی معمولی با توضیح عمومی',create_date:'۲ ساعت پیش',category_id:6,duration:30,visit_count:100,plays:100}
];
rankCandidatesByMomentum(audienceBaseline,audienceState,audienceStart);
const audienceRank = rankCandidatesByMomentum([
  {...audienceBaseline[0],visit_count:200,plays:110},
  {...audienceBaseline[1],visit_count:200,plays:110}
],audienceState,audienceStart+5*60000);
assert.equal(audienceRank[0].item.video_code,'AudienceComedy',
  'when measured momentum and other evidence are equal, the stated entertainment audience fit should break the tie');

const catalogState = {};
const catalogStart = Date.parse('2026-11-06T00:00:00.000Z');
const catalogFirst = update24HourCandidateCatalog(catalogState, [{
  video_code:'Catalog1',
  title:'ویدئوی نمونه در بازهٔ اخیر',
  create_date:'۲ ساعت پیش',
  visit_count:200,
  play_count:100,
  feed_tag_label:'طنز'
}, {
  video_code:'TooOld1',
  title:'ویدئوی خارج از بازه',
  create_date:'دیروز',
  visit_count:900,
  play_count:800
}], catalogStart);
assert.equal(catalogFirst.uniqueVideos,1,
  'the 24-hour catalog must exclude videos whose reliable age is outside the window');
assert.equal(catalogFirst.observedThisCycle,1);
const catalogSecond = update24HourCandidateCatalog(catalogState, [{
  video_code:'Catalog1',
  title:'ویدئوی نمونه در بازهٔ اخیر',
  create_date:'۲ ساعت پیش',
  visit_count:350,
  play_count:160,
  feed_tag_label:'طنز'
}], catalogStart + 4 * 60 * 1000);
assert.equal(catalogSecond.uniqueVideos,1);
assert.equal(catalogSecond.observedThisCycle,1);
assert.equal(catalogSecond.withComparableBaseline,1,
  'a second fresh-video observation just over four minutes later must establish a comparable baseline');
assert.equal(catalogSecond.positiveObservedWindowPlayGrowth,1);
assert.equal(catalogSecond.positiveObservedWindowViewGrowth,1);
assert.equal(catalogSecond.topObservedGrowth[0].playsDelta,60);
assert.equal(catalogSecond.topObservedGrowth[0].viewsDelta,150);
const expiredCatalog = update24HourCandidateCatalog(catalogState, [],
  catalogStart + 26 * 60 * 60 * 1000);
assert.equal(expiredCatalog.uniqueVideos,0,
  'the rolling catalogue must evict entries after their observed publication age exceeds 24 hours');

assert.equal(candidateMetricSnapshot({ plays: 0 }, ['play_count', 'plays']).available, true,
  'an explicit zero is a real counter value, not a missing field');
assert.equal(candidateMetricSnapshot({}, ['play_count', 'plays']).available, false,
  'missing play metrics must remain distinguishable from a zero counter');
const checkSummary = summarizeCandidateChecks([
  {code:'A',gate:'creator_republish_permission_missing'},
  {code:'B',gate:'metadata_not_compliant',metadataError:'title_too_long'},
  {code:'C',gate:'republish_detail_fetch_failed',detailFetchError:'republish_detail_forbidden_403'}
]);
assert.equal(checkSummary.total,3);
assert.equal(checkSummary.reasonCounts.creator_republish_permission_missing,1);
assert.equal(checkSummary.reasonCounts.title_too_long,1);
assert.equal(checkSummary.detailFetchErrors.republish_detail_forbidden_403,1);
assert.equal(checkSummary.metadataFailures,1);

assert.equal(classifyAudienceFit({ title: 'طنز و خنده در یک موقعیت عجیب' }).label, 'comedy_entertainment');
assert.equal(classifyAudienceFit({ title: 'ترفند کاربردی برای تعمیر شیر آب' }).label, 'practical_tutorial');
assert.equal(classifyAudienceFit({ title: 'واکنش یک بازیگر معروف در برنامه زنده' }).label, 'celebrity_pop_culture');
assert.equal(classifyAudienceFit({ title: 'اعتراف دختر ۲۷ ساله به قتل پدر در تهران' }).label, 'crime_or_incident_news');
assert.equal(classifyAudienceFit({ title: 'خبر فوری؛ تحولات سیاسی و انتخابات' }).label, 'news_current_affairs');
assert.equal(classifyAudienceFit({ title: 'منظره‌ای از جنگل در شمال' }).score, 2);

assert.equal(classifyAudienceFit({ title: 'یک ویدئوی معمولی' }).score, 1);
assert.equal(classifyAudienceFit({ title: 'اعتراف دختر ۲۷ ساله به قتل پدر در تهران' }).score, 0,
  'crime/current-affairs headlines should be deprioritized against entertainment and useful short-form content');

assert.ok(durationPreferenceScore({ duration: 20 }) > durationPreferenceScore({ duration: 240 }),
  'short videos receive a soft preference over longer videos');
assert.ok(durationPreferenceScore({ duration: 240 }) > durationPreferenceScore({ duration: 1200 }),
  'very long videos are down-ranked softly, not rejected');
assert.equal(durationPreferenceScore({ duration: 1200 }) > 0, true,
  'there must be no local maximum-duration rejection');
assert.equal(durationPreferenceScore({}) , 50,
  'missing duration metadata must remain neutral rather than inventing a penalty');

const reserveNow = Date.parse('2026-12-06T12:00:00.000Z');
const reserveState = {};
const nativeReserveEntries = buildNativeCandidateReserve(reserveState, [{
  item: { video_code:'Reserve01', title:'چالش طنز فارسی و واکنش غیرمنتظره', feed_tag:'q-طنز', feed_tag_label:'طنز' },
  ageHours: 18,
  playMetric: { available:true, value:1200 },
  viewMetric: { available:true, value:3400 },
  shareMetric: { available:true, value:35 },
  likeMetric: { available:true, value:175 },
  accelerationEvidence: { passed:true, metric:'plays', velocityPerMinute:0.8, accelerationPerMinute:0, sampleCount:3 },
  recencyMomentumEvidence: { passed:true },
  momentum: { playsSampleCount:3, viewsSampleCount:3 },
  externalTopicKey:'persian_comedy',
  externalTopicTrendScore:70,
  topicDemandScore:40,
  rankingScore:88
}], reserveNow);
assert.equal(nativeReserveEntries.length, 1);
assert.equal(nativeReserveEntries[0].reserveStatus, 'measured_velocity_qualified');
assert.equal(nativeReserveEntries[0].requiresLiveDetailAndPermissionRecheck, true);
assert.equal(nativeReserveEntries[0].shareCount, 35);
assert.equal(nativeReserveEntries[0].likeCount, 175);
assert.equal(reserveState.candidateReserve.length, 1);
const retainedNativeReserve = buildNativeCandidateReserve(reserveState, [], reserveNow + 60 * 60 * 1000);
assert.equal(retainedNativeReserve.length, 1, 'a recently observed candidate must remain in the reserve across a missed scan');
assert.equal(retainedNativeReserve[0].observedThisCycle, false);
const sevenHourNativeReserve = buildNativeCandidateReserve(reserveState, [], reserveNow + 7 * 60 * 60 * 1000);
assert.equal(sevenHourNativeReserve.length, 1,
  'a candidate observed seven hours ago remains inside the new 24-hour native reserve window');
const expiredNativeReserve = buildNativeCandidateReserve(reserveState, [], reserveNow + 25 * 60 * 60 * 1000);
assert.equal(expiredNativeReserve.length, 0,
  'native reserve candidates must expire after 24 hours without a fresh observation');

const quotaMessage = 'سقف بازنشر شما تموم شده؛ ساعاتی بعد برای بازنشر مراجعه کن';
assert.equal(isAccountRepublishQuotaMessage(quotaMessage), true,
  'Filo account repost quota errors must be identified as a global account gate');
assert.equal(isAccountRepublishQuotaMessage('شما در روز بیشتر از 36 نمیتوانید بازنشر کنید!'), true,
  'Filo daily 36-repost message must be recognized as an account-wide quota');
assert.equal(isAccountRepublishQuotaMessage('شما در روز بیشتر از ۳۶ نمی‌توانید بازنشر کنید!'), true,
  'Persian digits and ZWNJ spelling variants of the daily quota must be recognized');
assert.equal(isAccountRepublishQuotaMessage('روزانه حداکثر ۳۶ بار امکان بازنشر ندارید'), true,
  'alternate Persian daily-limit wording must be recognized');
assert.equal(isAccountRepublishQuotaMessage('republish limit reached; try again later'), true,
  'English quota responses must also be recognized');
assert.equal(isAccountRepublishQuotaMessage('permission denied for this single video'), false,
  'ordinary candidate-specific 403 responses must not pause the whole account');

const quotaState = {};
const quotaStart = Date.parse('2026-11-06T09:00:00.000Z');
const quotaCooldown = setAccountRepublishQuotaCooldown(quotaState, quotaStart);
assert.equal(quotaCooldown.retryAfterAt, '2026-11-07T09:00:00.000Z');
assert.ok(getAccountRepublishQuotaCooldown(quotaState, quotaStart + 60 * 60 * 1000),
  'account cooldown must suppress repeated detail requests during the cooldown window');
assert.ok(getAccountRepublishQuotaCooldown(quotaState, quotaStart + 23 * 60 * 60 * 1000),
  'the daily quota guard must remain active through the first 23 hours');
assert.equal(getAccountRepublishQuotaCooldown(quotaState, quotaStart + 24 * 60 * 60 * 1000), null,
  'account cooldown must expire after 24 hours and allow a fresh authoritative recheck');

assert.equal(quotaState.accountRepublishQuotaCooldown, undefined);

const probeStart = Date.parse('2026-11-18T18:00:00.000Z');
const legacyQuotaState = {
  accountQuota403ProbeMigrationAt: '2026-11-06T10:08:35.695Z',
  candidateRejections: {
    BestCode1: { reason: 'detail_fetch:forbidden_403', retryAfterAt: '2026-11-19T14:00:00.000Z' },
    NextCode2: { reason: 'detail_fetch:forbidden_403', retryAfterAt: '2026-11-19T14:00:00.000Z' }
  }
};
const legacyProbe = releaseOneLegacy403CacheForAccountQuotaProbe(legacyQuotaState, [
  { item: { video_code: 'BestCode1' } },
  { item: { video_code: 'NextCode2' } }
], probeStart);
assert.equal(legacyProbe, 'BestCode1',
  'an old migration marker must not disable future throttled account-quota probes');
assert.equal(legacyQuotaState.candidateRejections.BestCode1, undefined);
assert.ok(legacyQuotaState.candidateRejections.NextCode2,
  'only the single highest-ranked cached 403 entry may be released');
assert.equal(legacyQuotaState.accountQuota403ProbeCode, 'BestCode1');
assert.equal(legacyQuotaState.accountQuota403ProbeAt, new Date(probeStart).toISOString());
assert.equal(releaseOneLegacy403CacheForAccountQuotaProbe(legacyQuotaState, [
  { item: { video_code: 'NextCode2' } }
], probeStart + 6 * 60 * 60 * 1000), null,
  'the account-level quota probe must not run again inside the 12-hour interval');
assert.equal(releaseOneLegacy403CacheForAccountQuotaProbe(legacyQuotaState, [
  { item: { video_code: 'NextCode2' } }
], probeStart + 12 * 60 * 60 * 1000), 'NextCode2',
  'one further cached candidate may be probed after 12 hours if no account quota was confirmed');
assert.equal(legacyQuotaState.candidateRejections.NextCode2, undefined);

const activeQuotaState = {
  accountRepublishQuotaCooldown: {
    retryAfterAt: '2026-11-06T11:00:00.000Z'
  },
  candidateRejections: {
    BestCode1: { reason: 'detail_fetch:forbidden_403', retryAfterAt: '2026-11-06T15:00:00.000Z' }
  }
};
assert.equal(releaseOneLegacy403CacheForAccountQuotaProbe(activeQuotaState, [
  { item: { video_code: 'BestCode1' } }
], quotaStart), null,
  'the migration must not probe while the account-level cooldown is active');
assert.equal(activeQuotaState.candidateRejections.BestCode1.reason, 'detail_fetch:forbidden_403');


const topicState = { posts: [] };
const topicStart = Date.parse('2026-11-06T00:00:00.000Z');
const topicBaseline = [
  { video_code:'HotA01', title:'موضوع داغ اول', feed_tag:'q-hot-topic', feed_tag_label:'موضوع داغ', create_date:'۱ ساعت پیش', duration:25, visit_count:100, plays:10 },
  { video_code:'HotB01', title:'موضوع داغ دوم', feed_tag:'q-hot-topic', feed_tag_label:'موضوع داغ', create_date:'۱ ساعت پیش', duration:45, visit_count:100, plays:10 },
  { video_code:'ColdA01', title:'موضوع مستقل', feed_tag:'q-cold-topic', feed_tag_label:'موضوع مستقل', create_date:'۱ ساعت پیش', duration:25, visit_count:100, plays:10 }
];
rankCandidatesByMomentum(topicBaseline, topicState, topicStart);
const topicSecondScan = [
  { ...topicBaseline[0], visit_count:120, plays:20 },
  { ...topicBaseline[1], visit_count:115, plays:15 },
  { ...topicBaseline[2], visit_count:120, plays:20 }
];
rankCandidatesByMomentum(topicSecondScan, topicState, topicStart + 5 * 60 * 1000);
const topicThirdScan = [
  { ...topicBaseline[0], visit_count:180, plays:50 },
  { ...topicBaseline[1], visit_count:140, plays:30 },
  { ...topicBaseline[2], visit_count:130, plays:25 }
];
const topicRank = rankCandidatesByMomentum(topicThirdScan, topicState, topicStart + 10 * 60 * 1000);
assert.equal(topicRank[0].item.video_code, 'HotA01',
  'two corroborating candidates with positive play acceleration may lift a hot topic above an isolated/decelerating topic');
assert.ok(topicRank[0].topicDemandScore > topicRank[2].topicDemandScore,
  'topic demand must be derived from multiple candidates showing measured growth');
assert.ok(topicRank[0].rankingScore > 0);
assert.ok(topicRank[0].durationPreferenceScore > topicRank[1].durationPreferenceScore,
  'duration preference must be present as a separate soft ranking feature');
const nonGrowingTopicDemand = summarizeTopicDemand([
  { topicKey:'broad-no-growth', hasPositivePlayGrowth:false, hasPositiveViewGrowth:false, momentum:{} },
  { topicKey:'broad-no-growth', hasPositivePlayGrowth:false, hasPositiveViewGrowth:false, momentum:{} },
  { topicKey:'broad-no-growth', hasPositivePlayGrowth:false, hasPositiveViewGrowth:false, momentum:{} }
]);
assert.equal(nonGrowingTopicDemand['broad-no-growth'].demandScore, 0,
  'a broad feed with no measured growth must not be presented as a hot topic');
const singleGrowingTopicDemand = summarizeTopicDemand([
  { topicKey:'weak-growth', hasPositivePlayGrowth:true, hasPositiveViewGrowth:false,
    momentum:{playsPerMinute:3,playsAccelerationPerMinute:1} },
  { topicKey:'weak-growth', hasPositivePlayGrowth:false, hasPositiveViewGrowth:false, momentum:{} }
]);
assert.equal(singleGrowingTopicDemand['weak-growth'].demandScore, 0,
  'topic-level demand needs at least two distinct growing candidates');
const corroboratedTopicDemand = summarizeTopicDemand([
  { topicKey:'corroborated', accelerationEvidence:{passed:true,metric:'plays'},
    momentum:{playsPerMinute:3,playsAccelerationPerMinute:1} },
  { topicKey:'corroborated', accelerationEvidence:{passed:true,metric:'views'},
    momentum:{viewsPerMinute:5,viewsAccelerationPerMinute:2} }
]);
assert.ok(corroboratedTopicDemand.corroborated.demandScore > 0,
  'two independently growing videos can establish in-Filo topic demand');
assert.equal(topicRank.some(entry => entry.item.video_code === 'HotB01'), true,
  'longer eligible content remains in the ranking rather than being hard-rejected');
const trendSignalNow = Date.parse('2026-11-06T12:00:00.000Z');
const trendSignalSnapshot = {
  schemaVersion: 3,
  updated_at: new Date(trendSignalNow).toISOString(),
  telegram: {
    comedyTelegram: {
      lane: 'comedy',
      last_seen_at: new Date(trendSignalNow).toISOString(),
      last_views: 1100,
      history: [
        { at: new Date(trendSignalNow - 60 * 60 * 1000).toISOString(), views: 100 },
        { at: new Date(trendSignalNow).toISOString(), views: 1100 }
      ]
    }
  },
  youtube_cc: {
    comedyYoutube: {
      lane: 'comedy',
      last_seen_at: new Date(trendSignalNow).toISOString(),
      last_views: 2200,
      history: [
        { at: new Date(trendSignalNow - 60 * 60 * 1000).toISOString(), views: 200 },
        { at: new Date(trendSignalNow).toISOString(), views: 2200 }
      ]
    }
  }
};
const freshTrendWeights = buildFreshPlatformTrendWeights(trendSignalSnapshot, trendSignalNow);
assert.equal(freshTrendWeights.persian_comedy, 10,
  'fresh cross-platform trend state must be converted through the shared topic taxonomy');
const staleTrendWeights = buildFreshPlatformTrendWeights({
  ...trendSignalSnapshot,
  updated_at: new Date(trendSignalNow - 49 * 60 * 60 * 1000).toISOString()
}, trendSignalNow);
assert.deepEqual(staleTrendWeights, {},
  'stale platform trend snapshots must not influence Filo candidate ranking');
assert.deepEqual(buildFreshPlatformTrendWeights(null, trendSignalNow), {},
  'a missing trend snapshot must safely disable only the external topic bonus');
assert.deepEqual(buildFreshPlatformTrendWeights([], trendSignalNow), {},
  'a malformed trend snapshot must safely disable only the external topic bonus');
assert.deepEqual(buildFreshPlatformTrendWeights({
  ...trendSignalSnapshot,
  updated_at: new Date(trendSignalNow + 6 * 60 * 1000).toISOString()
}, trendSignalNow), {},
  'a future-dated trend snapshot beyond clock tolerance must be ignored');
assert.equal(candidateExternalTopicKey({ title: 'دموی فناوری و ربات هوشمند' }), 'technology_demo');
assert.equal(candidateExternalTopicKey({ title: 'طنز ویدئوی بامزه و خنده دار' }), 'persian_comedy');
assert.equal(candidateExternalTopicKey({
  title: 'کلیپ بلوچی آهنگ بلوچی دوردو',
  feed_tag_label: 'آهنگ'
}), 'music_audio',
  'Filo music feed labels must map into the dedicated music topic lane');
assert.equal(candidateExternalTopicKey({
  title: 'ویدئوی کوتاه',
  feed_tag_label: 'هوش مصنوعی'
}), 'technology_demo',
  'Filo AI labels must map into the shared technology topic when the title itself is generic');

const crossPlatformState = { posts: [] };
const crossPlatformBaseline = [
  { video_code:'ComedyT1', title:'طنز ویدئوی بامزه و خنده دار', create_date:'۱ ساعت پیش', duration:30, visit_count:100, plays:10 },
  { video_code:'TechT01', title:'دموی فناوری و ربات هوشمند', create_date:'۱ ساعت پیش', duration:30, visit_count:100, plays:10 }
];
rankCandidatesByMomentum(crossPlatformBaseline, crossPlatformState, trendSignalNow);
const crossPlatformSecondScan = crossPlatformBaseline.map(item => ({ ...item, visit_count:120, plays:20 }));
const crossPlatformRank = rankCandidatesByMomentum(
  crossPlatformSecondScan,
  crossPlatformState,
  trendSignalNow + 5 * 60 * 1000,
  { persian_comedy: 0, technology_demo: 10 }
);
assert.equal(crossPlatformRank[0].item.video_code, 'TechT01',
  'a currently trending topic across platforms must lift an otherwise equally growing Filo candidate');
assert.equal(crossPlatformRank[0].externalTopicKey, 'technology_demo');
assert.equal(crossPlatformRank[0].externalTopicTrendScore, 100);
assert.equal(crossPlatformRank[1].externalTopicTrendScore, 0);
assert.ok(crossPlatformRank[0].rankingScore > crossPlatformRank[1].rankingScore);


const velocityFirstState = { posts: [] };
const velocityFirstNow = Date.parse('2026-11-06T13:00:00.000Z');
const velocityFirstItems = [
  { video_code:'FastRate01', title:'نمایش مهارتی غیرمنتظره در فوتبال', feed_tag:'q-skill', feed_tag_label:'مهارت', create_date:'۲ ساعت پیش', duration:24, visit_count:1000, plays:100 },
  { video_code:'FastAccel1', title:'حرکت سریع با نتیجه شگفت‌انگیز', feed_tag:'q-surprise', feed_tag_label:'غافلگیری', create_date:'۲ ساعت پیش', duration:24, visit_count:1000, plays:100 },
  { video_code:'SlowComedy', title:'طنز و خنده در یک موقعیت بامزه', feed_tag:'q-comedy', feed_tag_label:'طنز', create_date:'۲ ساعت پیش', duration:24, visit_count:1000, plays:100 }
];
const velocityFirstRates = {
  FastRate01: { playsAvailable:true, playCounterPresent:true, playsPerMinute:5, playsAccelerationPerMinute:0.1, playsAccelerationAvailable:true, playsSampleCount:3, viewsPerMinute:25, viewsAccelerationPerMinute:1, viewsAccelerationAvailable:true, viewsSampleCount:3, sampleCount:3 },
  FastAccel1: { playsAvailable:true, playCounterPresent:true, playsPerMinute:5, playsAccelerationPerMinute:0.5, playsAccelerationAvailable:true, playsSampleCount:3, viewsPerMinute:25, viewsAccelerationPerMinute:1, viewsAccelerationAvailable:true, viewsSampleCount:3, sampleCount:3 },
  SlowComedy: { playsAvailable:true, playCounterPresent:true, playsPerMinute:1, playsAccelerationPerMinute:8, playsAccelerationAvailable:true, playsSampleCount:3, viewsPerMinute:25, viewsAccelerationPerMinute:1, viewsAccelerationAvailable:true, viewsSampleCount:3, sampleCount:3 }
};
const velocityFirstRank = rankCandidatesByMomentum(
  velocityFirstItems, velocityFirstState, velocityFirstNow, { persian_comedy:10 }, velocityFirstRates
);
assert.deepEqual(velocityFirstRank.map(entry => entry.item.video_code),
  ['FastAccel1','FastRate01','SlowComedy'],
  'measured play velocity orders candidates before audience/topic score; acceleration breaks equal-velocity ties');
assert.ok(velocityFirstRank[0].momentum.playsPerMinute > velocityFirstRank[2].momentum.playsPerMinute);

const diversityNow = Date.parse('2026-12-14T18:00:00.000Z');
const diversityState = { posts: Array.from({ length: 8 }, (_, index) => ({
  status: 'public_verified',
  submittedAt: new Date(diversityNow - (index + 1) * 45 * 60 * 1000).toISOString(),
  sourceTitle: 'موزیک تازه از افشین',
  repostTitle: 'موزیک تازه از افشین',
  feedTagLabel: 'آهنگ',
  categoryId: 9,
  feedTag: index % 2 ? '46' : '6'
})) };
const diversityItems = [
  { video_code:'MusicRepeat01', title:'موزیک تازه از افشین', feed_tag:'46', feed_tag_label:'آهنگ', create_date:'۲ ساعت پیش', duration:25, visit_count:1000, play_count:100 },
  { video_code:'SportsFresh1', title:'مهارت فوتبالی شگفت‌انگیز', feed_tag:'q-sports', feed_tag_label:'ورزش', create_date:'۲ ساعت پیش', duration:25, visit_count:1000, play_count:100 }
];
const diversityRates = {
  MusicRepeat01: { playsAvailable:true, playCounterPresent:true, playsPerMinute:5, playsAccelerationPerMinute:0.1, playsAccelerationAvailable:true, playsSampleCount:3, viewsPerMinute:25, viewsAccelerationPerMinute:1, viewsAccelerationAvailable:true, viewsSampleCount:3, sampleCount:3 },
  SportsFresh1: { playsAvailable:true, playCounterPresent:true, playsPerMinute:4.7, playsAccelerationPerMinute:0.1, playsAccelerationAvailable:true, playsSampleCount:3, viewsPerMinute:25, viewsAccelerationPerMinute:1, viewsAccelerationAvailable:true, viewsSampleCount:3, sampleCount:3 }
};
const diversityRank = rankCandidatesByMomentum(
  diversityItems, diversityState, diversityNow, {}, diversityRates
);
assert.equal(diversityRank[0].item.video_code, 'SportsFresh1',
  'a less-repeated eligible topic must be tried before a topic dominating the latest twelve submissions');
assert.equal(diversityRank.find(entry => entry.item.video_code === 'MusicRepeat01').recentCategoryPenalty, 6);
assert.equal(diversityRank.find(entry => entry.item.video_code === 'MusicRepeat01').recentTopicCount, 8);
assert.equal(diversityRank.find(entry => entry.item.video_code === 'SportsFresh1').recentTopicCount, 0);
const strongMusicGrowthStillRotates = rankCandidatesByMomentum(
  diversityItems,
  diversityState,
  diversityNow,
  {},
  { ...diversityRates,
    MusicRepeat01: { ...diversityRates.MusicRepeat01, playsPerMinute:8 },
    SportsFresh1: { ...diversityRates.SportsFresh1, playsPerMinute:2 }
  }
);
assert.equal(strongMusicGrowthStillRotates[0].item.video_code, 'SportsFresh1',
  'topic rotation must not be overridden by stronger growth in an over-represented topic');

assert.equal(candidateExternalTopicKey({
  title:'نیما تکیدو و نیواد عشق محسن لرستانی', feed_tag:'6'
}), 'music_audio', 'known music feed IDs must classify artist-only titles as music');
assert.equal(candidateExternalTopicKey({
  title:'ویدیوی کوتاه', feed_tag:'46'
}), 'music_audio', 'the second observed music feed ID maps to the same semantic lane');
assert.equal(candidateExternalTopicKey({
  title:'ویدیوی کوتاه', feedTag:'44'
}), 'music_audio', 'camelCase persisted feedTag values must be recognized too');

const tagOnlyMusicState = { posts: Array.from({ length: 8 }, (_, index) => ({
  status:'public_verified',
  submittedAt:new Date(diversityNow - (index + 1) * 45 * 60 * 1000).toISOString(),
  sourceTitle:'نیما تکیدو و نیواد عشق محسن لرستانی',
  feedTag:index % 2 ? '46' : '6'
})) };
const artistOnlyMusic = {
  video_code:'ArtistOnlyMusic1', title:'نیما تکیدو و نیواد عشق محسن لرستانی',
  feed_tag:'6', create_date:'۲ ساعت پیش', duration:25, visit_count:1000, play_count:100
};
const artistOnlySports = {
  video_code:'FreshSports02', title:'مهارت فوتبالی شگفت‌انگیز',
  feed_tag:'q-sports', feed_tag_label:'ورزش',
  create_date:'۲ ساعت پیش', duration:25, visit_count:1000, play_count:100
};
const tagOnlyRank = rankCandidatesByMomentum(
  [artistOnlyMusic, artistOnlySports], tagOnlyMusicState, diversityNow, {},
  {
    ArtistOnlyMusic1:{ ...diversityRates.MusicRepeat01, playsPerMinute:8 },
    FreshSports02:{ ...diversityRates.SportsFresh1, playsPerMinute:4 }
  }
);
assert.equal(tagOnlyRank.find(entry => entry.item.video_code === 'ArtistOnlyMusic1').recentTopicCount, 8,
  'persisted feedTag IDs must count music even without music keywords or a feed label');
assert.equal(tagOnlyRank[0].item.video_code,'FreshSports02',
  'music-tag history must be counted before growth comparison, preventing repetitive music dominance');

const musicOnlyRank = rankCandidatesByMomentum(
  [artistOnlyMusic], tagOnlyMusicState, diversityNow, {},
  { ArtistOnlyMusic1:{ ...diversityRates.MusicRepeat01, playsPerMinute:8 } }
);
assert.equal(musicOnlyRank[0].item.video_code,'ArtistOnlyMusic1',
  'music must remain eligible when it is the only available candidate; diversity is not a blacklist');

const durationTieState = { posts: [] };
const durationTieBaseline = [
  { video_code:'Short01', title:'ویدئوی سرگرم کننده', feed_tag:'q-same-topic', create_date:'۱ ساعت پیش', duration:20, visit_count:100, plays:10 },
  { video_code:'Longer1', title:'ویدئوی سرگرم کننده', feed_tag:'q-same-topic', create_date:'۱ ساعت پیش', duration:240, visit_count:100, plays:10 }
];
rankCandidatesByMomentum(durationTieBaseline, durationTieState, trendSignalNow);
const durationTieRank = rankCandidatesByMomentum(
  durationTieBaseline.map(item => ({ ...item, visit_count:120, plays:20 })),
  durationTieState,
  trendSignalNow + 5 * 60 * 1000
);
assert.equal(durationTieRank[0].item.video_code, 'Short01',
  'short-form preference must decide an otherwise identical candidate comparison');
assert.equal(durationTieRank.some(entry => entry.item.video_code === 'Longer1'), true,
  'the soft duration preference must not remove eligible long videos');

const pacingNow = Date.parse('2026-11-06T12:00:00.000Z');
const oneRecentPublication = { posts: [
  { status:'public_verified', submittedAt:new Date(pacingNow - 10*60*1000).toISOString() }
] };
const immediatelyEligible = getPublicationPacingGate(oneRecentPublication, pacingNow);
assert.equal(immediatelyEligible.blocked, true);
assert.deepEqual(immediatelyEligible.reasons, ['minimum_gap_between_republish_operations']);
assert.equal(immediatelyEligible.minimumGapMs, 40 * 60 * 1000);
assert.equal(immediatelyEligible.nextEligibleAt, new Date(pacingNow + 30 * 60 * 1000).toISOString(),
  'native publishing waits until the next evenly spaced 40-minute slot');

const rollingHourState = { posts: [
  { status:'public_verified', submittedAt:new Date(pacingNow - 59*60*1000).toISOString() },
  { status:'public_verified', submittedAt:new Date(pacingNow - 55*60*1000).toISOString() },
  { status:'rejected_by_filo', attemptedAt:new Date(pacingNow - 48*60*1000).toISOString() },
  { status:'public_verified', submittedAt:new Date(pacingNow - 41*60*1000).toISOString() }
] };
const unblockedByHourlyVolume = getPublicationPacingGate(rollingHourState, pacingNow);
assert.equal(unblockedByHourlyVolume.blocked, false,
  'more than three operations in a rolling hour must not create a local publishing cap');
assert.equal(unblockedByHourlyVolume.rollingHourOperations, 4);
assert.equal(unblockedByHourlyVolume.internalHourlyCap, null);
assert.deepEqual(unblockedByHourlyVolume.reasons, []);

const dailyPacingState = { posts: Array.from({length:40},(_,index)=>({
  status:'public_verified',
  submittedAt:new Date(pacingNow - (23*60+index)*60*1000).toISOString()
})) };
const blockedByDailyVolume = getPublicationPacingGate(dailyPacingState, pacingNow);
assert.equal(blockedByDailyVolume.blocked, true,
  'the shared rolling 36-operation window must block the next publish attempt');
assert.equal(blockedByDailyVolume.rolling24hOperations,40);
assert.equal(blockedByDailyVolume.internalDailyCap,36);
assert.equal(blockedByDailyVolume.dailyLimitReached,true);
assert.deepEqual(blockedByDailyVolume.reasons,['rolling_24h_publication_cap_reached']);
assert.equal(blockedByDailyVolume.nextEligibleAt,
  new Date(pacingNow - (23*60+35)*60*1000 + 24*60*60*1000).toISOString(),
  'when over the cap, the fifth-oldest operation expiry releases the next slot');
assert.equal(dailyCount(dailyPacingState,pacingNow),40,
  'dailyCount remains diagnostic and includes every recorded publish operation');


const quotaBackoffState = {};
const quotaFirst = setAccountRepublishQuotaCooldown(quotaBackoffState,pacingNow);
assert.equal(quotaFirst.cooldownMs,24*60*60*1000);
const quotaSecond = setAccountRepublishQuotaCooldown(quotaBackoffState,pacingNow+60*60*1000);
assert.equal(quotaSecond.cooldownMs,24*60*60*1000,
  'a confirmed daily quota always uses a full 24-hour guard rather than a short guessed backoff');
assert.equal(quotaSecond.occurrenceCountIn24h,2);

async function testPublicationPacingWait() {
  const fourMinuteWindowMs = 4 * 60 * 1000;
  const waitingState = { posts: [
    { status:'public_verified', submittedAt:new Date(pacingNow - 15*60*1000).toISOString() }
  ] };
  let fakeNow = pacingNow;
  let recordedWait = 0;
  const waitedForExactWindow = await waitForPublicationWindow(waitingState, {
    nowFn: () => fakeNow,
    sleepFn: async ms => { recordedWait = ms; fakeNow += ms; },
    maxWaitMs: fourMinuteWindowMs
  });
  assert.equal(recordedWait,0,
    'a long wait must defer to the next scheduler poll');
  assert.equal(waitedForExactWindow.waitedMs,0);
  assert.equal(waitedForExactWindow.requiredWaitMs,25*60*1000);
  assert.equal(waitedForExactWindow.waitSkipped,true);
  assert.equal(waitedForExactWindow.gate.blocked,true);

  const imminentSlotState = { posts: [
    { status:'public_verified', submittedAt:new Date(
      pacingNow - (40*60*1000 - 31*1000)
    ).toISOString() }
  ] };
  let imminentNow = pacingNow;
  let imminentSleepMs = 0;
  const imminentSlot = await waitForPublicationWindow(imminentSlotState, {
    nowFn: () => imminentNow,
    sleepFn: async ms => { imminentSleepMs = ms; imminentNow += ms; }
  });
  assert.equal(imminentSlot.requiredWaitMs,31*1000);
  assert.equal(imminentSleepMs,31*1000,
    'a ready cycle should wait for an imminent 40-minute slot instead of wasting it');
  assert.equal(imminentSlot.waitedMs,31*1000);
  assert.equal(imminentSlot.waitSkipped,false);
  assert.equal(imminentSlot.gate.blocked,false);

  const justOutsideWindowState = { posts: [
    { status:'public_verified', submittedAt:new Date(
      pacingNow - (40*60*1000 - fourMinuteWindowMs - 1000)
    ).toISOString() }
  ] };
  const outsideWindow = await waitForPublicationWindow(justOutsideWindowState, {
    nowFn: () => pacingNow,
    sleepFn: async () => { throw new Error('waits longer than four minutes must defer'); }
  });
  assert.equal(outsideWindow.requiredWaitMs,fourMinuteWindowMs + 1000);
  assert.equal(outsideWindow.waitSkipped,true);
  assert.equal(outsideWindow.gate.blocked,true);

  const boundedWait = await waitForPublicationWindow(oneRecentPublication, {
    nowFn: () => pacingNow,
    sleepFn: async () => { throw new Error('a long wait must defer to the next scheduler poll'); },
    maxWaitMs: fourMinuteWindowMs
  });
  assert.equal(boundedWait.waitSkipped,true);
  assert.equal(boundedWait.requiredWaitMs,30 * 60 * 1000);
  assert.equal(boundedWait.gate.blocked,true);
}

async function testPortraitCoverComposition() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const source = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 600;
      const context = canvas.getContext('2d');
      context.fillStyle = '#244caa';
      context.fillRect(0, 0, 300, 600);
      context.fillStyle = '#f02020';
      context.fillRect(0, 0, 300, 28);
      context.fillStyle = '#20d060';
      context.fillRect(0, 572, 300, 28);
      return canvas.toDataURL('image/jpeg', 0.96);
    });
    const composed = await composeFiloCoverDataUrl(page, source, 'روش پخت کیک شکلاتی');
    assert.equal(composed.ok, true, 'portrait cover must compose into a valid landscape image');
    assert.deepEqual(composed.sourceDimensions, { width: 300, height: 600 });
    assert.deepEqual(composed.dimensions, { width: 640, height: 360 });
    assert.ok(composed.encodedLength <= 800000,
      'the complete URL-encoded selectedFrame field must stay below Filo’s request limit');
    assert.equal(composed.strategy, 'blurred_background_full_frame_contain_editorial_title_overlay_v2');
    assert.equal(composed.thumbnailTextOverlay, true,
      'the selected thumbnail should carry the final editorial headline when there is room');
    assert.equal(composed.dataUrl.startsWith('data:image/png;base64,'), true,
      'the composed cover must retain Filo native PNG data URL format');

    const preserved = await page.evaluate(async dataUrl => {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const top = context.getImageData(320, 5, 1, 1).data;
      const bottom = context.getImageData(18, 350, 1, 1).data;
      return { topRed: top[0], topGreen: top[1], bottomGreen: bottom[1], bottomRed: bottom[0] };
    }, composed.dataUrl);
    assert.ok(preserved.topRed > preserved.topGreen,
      'the top of a portrait frame must remain visible in the landscape cover');
    assert.ok(preserved.bottomGreen > preserved.bottomRed,
      'the bottom of a portrait frame must remain visible in the landscape cover');
  } finally {
    await browser.close();
  }
}

async function testNativeAudienceCheckboxes() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <button type="button" id="advanced">اطلاعات تکمیلی</button>
      <section id="advanced-panel" hidden>
        <label><input id="madeForKids" type="checkbox" checked> مخصوص کودکان</label>
        <label><input id="over18" type="checkbox" checked> محدودیت زیر ۱۸ سال</label>
      </section>
      <label><input id="allowComments" type="checkbox" checked> اجازه ثبت نظر</label>
      <label><input id="canRepublish" type="checkbox" checked> اجازه بازنشر این ویدئو توسط دیگران</label>
      <script>
        document.getElementById('advanced').addEventListener('click', () => {
          document.getElementById('advanced-panel').hidden = false;
        });
      </script>
    `);
    assert.equal(await page.locator('#madeForKids').isChecked(), true);
    assert.equal(await setAndVerifyFiloCheckbox(page, '#madeForKids', false), false);
    assert.equal(await setAndVerifyFiloCheckbox(page, '#over18', false), false);
    assert.equal(await page.locator('#madeForKids').isChecked(), false);
    assert.equal(await page.locator('#over18').isChecked(), false);
    assert.equal(await page.locator('#allowComments').isChecked(), true,
      'the comments permission must remain unchanged');
    assert.equal(await setAndVerifyFiloCheckbox(page, '#canRepublish', true), true,
      'external new uploads must keep the Filo can-republish permission enabled');
    assert.equal(await page.locator('#canRepublish').isChecked(), true,
      'permission for other users to republish must remain enabled in the form');
    assert.deepEqual(await inspectNativeAudienceControlAvailability(page),
      { madeForKids: true, over18: true },
      'the presence of standard Filo audience controls must be detected even after they are unchecked');

    // Regression: Filo may rename/remove the old ids while retaining accessible labels.
    const renamedPage = await browser.newPage();
    await renamedPage.setContent(`
      <button type="button" id="more">اطلاعات تکمیلی</button>
      <section hidden id="extra">
        <label for="audience-kids">محتوای مناسب برای کودکان</label>
        <input id="audience-kids" type="checkbox" checked>
        <label><input id="audience-age" type="checkbox" checked> مناسب افراد زیر ۱۸ سال</label>
      </section>
      <script>
        document.getElementById('more').addEventListener('click', () => {
          document.getElementById('extra').hidden = false;
        });
      </script>
    `);
    assert.equal(await setAndVerifyFiloCheckbox(renamedPage, '#madeForKids', false), false,
      'the kids flag must be found by its accessible label when its id changes');
    assert.equal(await setAndVerifyFiloCheckbox(renamedPage, '#over18', false), false,
      'the age flag must be found by its accessible label when its id changes');
    assert.equal(await renamedPage.locator('#audience-kids').isChecked(), false);
    assert.equal(await renamedPage.locator('#audience-age').isChecked(), false);
    await renamedPage.close();

    // Regression: the production form may visually hide the native input
    // while leaving its associated label as the only clickable control.
    const hiddenInputPage = await browser.newPage();
    await hiddenInputPage.setContent(`
      <label><input id="hiddenKids" type="checkbox" style="display:none" checked> این ویدیو اختصاصی برای بچه‌ها ساخته شده است</label>
      <label><input id="hiddenAge" type="checkbox" style="display:none" checked> این ویدیو برای افراد زیر ۱۸ سال مناسب است</label>
      <label><input id="comments" type="checkbox" checked> اجازه ثبت نظر</label>
    `);
    assert.equal(await setAndVerifyFiloCheckbox(hiddenInputPage, '#madeForKids', false), false,
      'a visually hidden native input must be toggled through its visible label');
    assert.equal(await setAndVerifyFiloCheckbox(hiddenInputPage, '#over18', false), false,
      'the age restriction must also be toggled through its visible label');
    assert.equal(await hiddenInputPage.locator('#hiddenKids').isChecked(), false);
    assert.equal(await hiddenInputPage.locator('#hiddenAge').isChecked(), false);
    assert.equal(await hiddenInputPage.locator('#comments').isChecked(), true,
      'unrelated settings must remain unchanged');
    assert.deepEqual(await inspectNativeAudienceControlAvailability(hiddenInputPage),
      { madeForKids: true, over18: true },
      'hidden checkboxes with Persian audience labels, including بچه‌ها, must count as available controls');
    await hiddenInputPage.close();

    const unlabelledHiddenPage = await browser.newPage();
    await unlabelledHiddenPage.setContent(`
      <input id="madeForKids" type="checkbox" style="display:none" checked>
      <input id="over18" type="checkbox" style="display:none" checked>
    `);
    assert.deepEqual(
      await inspectNativeAudienceControlAvailability(unlabelledHiddenPage),
      { madeForKids: false, over18: false },
      'hidden controls without a visible label or surface are inaccessible'
    );
    await unlabelledHiddenPage.close();

    // The live native repost route can omit audience controls entirely. In that
    // case the request-body guard, not a nonexistent UI checkbox, is authoritative.
    const repostPage = await browser.newPage();
    await repostPage.route('http://filo.test/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<label><input id="hasComment" type="checkbox" checked> اجازه ثبت نظر</label>'
    }));
    await repostPage.goto('http://filo.test/republish/test-code');
    assert.equal(await setAndVerifyFiloCheckbox(repostPage, '#madeForKids', false), false,
      'the native repost route may omit the kids control');
    assert.equal(await setAndVerifyFiloCheckbox(repostPage, '#over18', false), false,
      'the native repost route may omit the age control');
    assert.equal(await repostPage.locator('#hasComment').isChecked(), true,
      'the comments checkbox must remain untouched when audience controls are absent');
    assert.deepEqual(await inspectNativeAudienceControlAvailability(repostPage),
      { madeForKids: false, over18: false },
      'a repost form with only the comments checkbox must report audience controls as truly absent');
    await repostPage.close();
  } finally {
    await browser.close();
  }
}

async function runAsyncTests() {
  await testNativeAudienceCheckboxes();
  await testPublicationPacingWait();
  await testPortraitCoverComposition();
  console.log('FILO_NATIVE_REPUBLISH_TESTS_PASSED');
}
runAsyncTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
