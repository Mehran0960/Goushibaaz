'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const {
  ageHours,
  isWithinFiloLookback,
  isWithinFiloTrendBackfillWindow,
  editorialCandidatePrefilterReason,
  isNonPersianAudioAnime,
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
  thumbnailFrameQualityIsAcceptable,
  thumbnailFrameQualityScore,
  thumbnailFrameTargetTimes,
  createRepostMetadata,
  normalizeComparable,
  detailGate,
  buildNativePublishGuardFailures,
  candidateRetryGateForPublishError,
  parseFiloPublishRequestBody,
  parseMultipartPublishBody,
  rewriteMultipartPublishField,
  MAX_CONFIRMED_FILO_REJECTIONS_PER_CYCLE,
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
  capturePlayerPosterDataUrl,
  dailyCount,
  getPublicationOperationTimes,
  getPublicationPacingGate,
  waitForPublicationWindow,
  buildCategoryPageRequestPayload,
  buildVideoTagFeedPath,
  buildFiloGlobalSearchRequest,
  fetchFiloGlobalSearchPage,
  fetchCategoryPage,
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
  candidateViralOpportunity,
  candidateMomentumScore,
  candidateRecencyMomentumEvidence,
  isPermissionHintFallbackCandidate,
  absoluteEngagementSnapshot,
  qualifiedAbsoluteEngagementSnapshot,
  buildCandidateDetailCheckQueue,
  buildPermissionHintMetricProbeQueue,
  buildNoMetricsFallbackQueue,
  buildRecentFreshnessFallbackQueue,
  isRecentFreshnessFallbackDetailAllowed,
  topicDiversityMetricEvidence,
  isTopicDiversityFallbackCandidate,
  isTopicDiversityFallbackDetailAllowed,
  buildTopicDiversityFallbackQueue,
  buildPersistedReserveFallbackCandidates,
  isFreshNoMetricsCandidate,
  isNoMetricsFallbackDetailAllowed,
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

assert.equal(thumbnailFrameQualityIsAcceptable({
  sampleCount: 144,
  meanLuminance: 0.2,
  darkPixelRatio: 1,
  luminanceStdDev: 0.3
}), false, 'a completely black decoded player frame must never be accepted as a cover');
assert.equal(thumbnailFrameQualityIsAcceptable({
  sampleCount: 144,
  meanLuminance: 4.5,
  darkPixelRatio: 0.985,
  luminanceStdDev: 3.2
}), false, 'a nearly uniform black frame must be rejected even when image dimensions are valid');
assert.equal(thumbnailFrameQualityIsAcceptable({
  sampleCount: 144,
  meanLuminance: 1.56,
  darkPixelRatio: 0.986,
  luminanceStdDev: 12.73
}), false, 'near-black screenshots with a few bright UI pixels must be rejected even when variance exceeds the old threshold');
assert.equal(thumbnailFrameQualityIsAcceptable({
  sampleCount: 144,
  meanLuminance: 11,
  darkPixelRatio: 0.70,
  luminanceStdDev: 21
}), true, 'low-light footage with visible texture must remain eligible');
assert.equal(thumbnailFrameQualityIsAcceptable({
  sampleCount: 144,
  meanLuminance: 76,
  darkPixelRatio: 0.28,
  luminanceStdDev: 42
}), true, 'a normally exposed video frame must be eligible');
assert.equal(Number.isFinite(thumbnailFrameQualityScore({
  sampleCount: 144, meanLuminance: 76, darkPixelRatio: 0.28, luminanceStdDev: 42
})), true, 'visually usable frames receive a comparable quality score');
assert.equal(thumbnailFrameQualityScore({
  sampleCount: 144, meanLuminance: 0, darkPixelRatio: 1, luminanceStdDev: 0
}), Number.NEGATIVE_INFINITY, 'black frames cannot win thumbnail frame selection');
assert.deepEqual(thumbnailFrameTargetTimes(100), [8, 18, 32],
  'frame sampling must scan multiple meaningful positions instead of always selecting the first four seconds');
assert.deepEqual(thumbnailFrameTargetTimes(2), [0.16, 0.36, 0.64],
  'short videos receive distinct safe sample positions');
assert.deepEqual(thumbnailFrameTargetTimes(0), [],
  'unknown-duration videos cannot produce a blind frame seek');


assert.equal(classifyAudienceFit({
  title: 'نیما نوب سگ/قسمت جدید/از خفن ترین بانک سرقت کردیم(جی تی ای وی)/پایان فصل ۳'
}).label, 'video_games',
'explicit game evidence must outrank an incidental animal word in a program name');
assert.equal(classifyAudienceFit({ title: 'سگ بامزه در حال بازی' }).label, 'pets_animals',
'real animal content should keep its animal-interest classification');

assert.equal(MAX_CONFIRMED_FILO_REJECTIONS_PER_CYCLE, 1,
  'one workflow cycle must never make more than one confirmed publish attempt to Filo');

const multipartBoundary = 'goushibaaz-test-boundary-42';
const multipartImage = 'data:image/png;base64,' + 'A'.repeat(2048);
const binaryFixture = Buffer.from([0, 1, 2, 127, 128, 254, 255]);
const multipartFixture = Buffer.concat([
  Buffer.from('--' + multipartBoundary + '\r\nContent-Disposition: form-data; name="title"\r\n\r\nعنوان\r\n'),
  Buffer.from('--' + multipartBoundary + '\r\nContent-Disposition: form-data; name="selectedFrame"\r\n\r\nold-frame\r\n'),
  Buffer.from('--' + multipartBoundary + '\r\nContent-Disposition: form-data; name="media"; filename="source.bin"\r\nContent-Type: application/octet-stream\r\n\r\n'),
  binaryFixture,
  Buffer.from('\r\n--' + multipartBoundary + '--\r\n')
]);
const multipartRewrite = rewriteMultipartPublishField(multipartFixture, multipartBoundary, 'selectedFrame', multipartImage);
assert.equal(multipartRewrite.ok, true);
assert.equal(multipartRewrite.replacedExisting, true);
assert.equal(multipartRewrite.body.includes(binaryFixture), true,
  'multipart thumbnail replacement must preserve unrelated binary media bytes');
assert.equal(parseMultipartPublishBody(multipartRewrite.body.toString('utf8'), multipartBoundary).get('selectedFrame'), multipartImage);
assert.equal((multipartRewrite.body.toString('latin1').match(/name="selectedFrame"/g) || []).length, 1,
  'only one authoritative selectedFrame field may reach Filo');
const multipartWithoutCover = Buffer.from('--' + multipartBoundary + '\r\nContent-Disposition: form-data; name="title"\r\n\r\nعنوان\r\n' +
  '--' + multipartBoundary + '--\r\n');
const multipartAdded = rewriteMultipartPublishField(multipartWithoutCover, multipartBoundary, 'selectedFrame', multipartImage);
assert.equal(multipartAdded.ok, true);
assert.equal(multipartAdded.replacedExisting, false);
assert.equal(parseMultipartPublishBody(multipartAdded.body.toString('utf8'), multipartBoundary).get('selectedFrame'), multipartImage,
  'when the form omitted selectedFrame, the cover part must be added');

const cadenceNow = Date.parse('2026-12-16T12:00:00.000Z');
const externalOnlyOperations = Array.from({ length: 40 }, (_, index) => ({
  status: 'public_verified',
  submittedAt: new Date(cadenceNow - (index + 1) * 6 * 60 * 1000).toISOString()
}));
const externalOnlyGate = getPublicationPacingGate({ posts: [] }, cadenceNow, externalOnlyOperations);
assert.equal(externalOnlyGate.blocked, true);
assert.equal(externalOnlyGate.dailyLimitReached, true);
assert.equal(externalOnlyGate.rolling24hOperations, 40);
assert.equal(
  dailyCount({ posts: [] }, cadenceNow, externalOnlyOperations),
  40,
  'licensed external uploads must count toward the shared rolling 24-hour account allowance'
);
const externalRecentOperation = [{
  status: 'public_verified',
  submittedAt: new Date(cadenceNow - 20 * 60 * 1000).toISOString()
}];
const externalRecentGate = getPublicationPacingGate({ posts: [] }, cadenceNow, externalRecentOperation);
assert.equal(externalRecentGate.blocked, true);
assert.ok(externalRecentGate.reasons.includes('minimum_gap_since_last_successful_publication'));
assert.equal(
  externalRecentGate.nextEligibleAt,
  new Date(cadenceNow + 20 * 60 * 1000).toISOString(),
  'licensed successful publications must also enforce the shared account-wide 40-minute minimum'
);
const recentRejectedOperationGate = getPublicationPacingGate({
  posts: [{ status: 'rejected_by_filo', submissionStartedAt: new Date(cadenceNow - 20 * 60 * 1000).toISOString() }]
}, cadenceNow, []);
assert.equal(recentRejectedOperationGate.blocked, false,
  'a failed attempt does not start or reset the 40-minute timer');
assert.equal(recentRejectedOperationGate.rolling24hOperations, 1,
  'a failed submission still counts toward the rolling daily operation cap');
assert.equal(
  getPublicationPacingGate({
    posts: Array.from({ length: 36 }, (_, index) => ({
      status: 'public_verified',
      submittedAt: new Date(cadenceNow - (index + 1) * 60 * 1000).toISOString()
    }))
  }, cadenceNow, []).dailyLimitReached,
  true,
  'native reposts must retain the hard rolling 36-operation cap'
);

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
    ageHours: 2, playMetric: { available: true, value: 10 },
    rankingScore: 25, feedHintScore: 4, rankingTier: 0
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
    ageHours: 1, playMetric: { available: true, value: 10 },
    rankingScore: 100, feedHintScore: 10, rankingTier: 0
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
}).allowed, false, 'a new workflow run must not repeat the empty-slot exception inside the same 40-minute minimum slot');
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
const weakAbsoluteFallbackCandidate = {
  item: { video_code: 'WeakAbsolute96h01', can_republish: true,
    create_date: new Date(Date.parse('2026-12-07T10:00:00.000Z') - 96 * 3600000).toISOString() },
  ageHours: 96,
  playMetric: { available: true, value: 2 },
  viewMetric: { available: true, value: 10 },
  shareMetric: { available: true, value: 0 },
  likeMetric: { available: true, value: 0 }
};
assert.equal(qualifiedAbsoluteEngagementSnapshot(weakAbsoluteFallbackCandidate), null,
  'two plays and ten views on a four-day-old upload are not a meaningful fallback signal');
assert.equal(isPermissionHintFallbackCandidate(weakAbsoluteFallbackCandidate), false,
  'a weak positive counter must not reach the live detail queue');
const strongerViewFallback = {
  ...weakAbsoluteFallbackCandidate,
  viewMetric: { available: true, value: 6000 }
};
assert.deepEqual(qualifiedAbsoluteEngagementSnapshot(strongerViewFallback),
  { metric: 'views', value: 6000 },
  'a qualifying view count can serve as fallback when the available play count is too small');

const lastResortFallbackNow = Date.parse('2026-12-07T10:00:00.000Z');
const strongLastResortCandidate = {
  ...strongerViewFallback,
  item: { ...strongerViewFallback.item, video_code: 'StrongViews96h01' }
};
const lastResortQueue = buildLastResortNativeFallbackQueue(
  [weakAbsoluteFallbackCandidate, strongLastResortCandidate],
  lastResortFallbackNow,
  {},
  10
);
assert.deepEqual(lastResortQueue.map(entry => entry.item.video_code), ['StrongViews96h01'],
  'the emergency native path must keep the same minimum engagement floor and never fill with weak uploads');

const detailQueueResult = buildCandidateDetailCheckQueue(
  [measuredCandidate, hintedCandidateA, weakMeasuredCandidate, measuredRateWithoutAcceleration, lowTrendCandidate, tooOldCandidate, stalledHighViewsFallbackCandidate, highLikesFallbackCandidate, highSharesFallbackCandidate, weakAbsoluteFallbackCandidate, highAgeWeakPopularityCandidate],
  [measuredCandidate]
);
assert.deepEqual(
  detailQueueResult.candidatesForDetailCheck.map(entry => entry.item.video_code),
  ['Measured01', 'WeakMeasured01', 'StalledHighViews01', 'MeasuredRate01', 'LowTrend01', 'TooOld01', 'Hinted01', 'ShareFallback01', 'LikeFallback01'],
  'measured velocity stays first; otherwise rank by plays, views, shares, then likes using the strongest current counter'
);
assert.equal(detailQueueResult.permissionHintFallback.length, 8,
  'only counters clearing the age-adjusted popularity floor enter fallback, even when trend score is weak');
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
    sourceCode:'ReserveTinySignal01',
    sourceTitle:'ویدیوی چهار روزه با دو پخش و ده بازدید',
    ageHours:96,
    playCount:2,
    viewCount:10,
    measuredMetric:null,
    externalTopicTrendScore:90,
    rankingScore:99,
    reserveStatus:'absolute_engagement_fallback',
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
    viewCount:1800,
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
    viewCount:1800,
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
  ['ReserveMeasured01','ReserveWeakTrend01','ReserveRetainedWithin24h01','ReserveTrend01','ReserveShare01','ReserveLike01'],
  'the persisted reserve ranks measured velocity first, keeps observations inside 24 hours, then checks the strongest cumulative counters'
);
assert.equal(persistedReserveCandidates[0].accelerationEvidence.passed, true,
  'a persisted measured-velocity candidate retains its measured qualification for live detail recheck');
assert.equal(persistedReserveCandidates[1].item.can_republish, false,
  'persisted reserve metadata is not treated as authorization');
assert.deepEqual(persistedReserveCandidates[1].absoluteEngagement, { metric: 'views', value: 1800 });
assert.deepEqual(persistedReserveCandidates[2].absoluteEngagement, { metric: 'views', value: 1800 });
assert.deepEqual(persistedReserveCandidates[3].absoluteEngagement, { metric: 'views', value: 1600 },
  'a reserve candidate observed seven hours ago remains inside the new 24-hour retention window');
assert.equal(persistedReserveCandidates.some(entry => entry.item.video_code === 'ReserveExpired01'), false,
  'a candidate whose last observation is older than 24 hours is expired from the reserve');
assert.equal(persistedReserveCandidates[4].shareMetric.value, 55,
  'the persistent reserve preserves a high-share counter for live detail recheck');
assert.equal(persistedReserveCandidates[5].likeMetric.value, 320,
  'the persistent reserve preserves a high-like counter for live detail recheck');
assert.equal(persistedReserveCandidates.some(entry => entry.item.video_code === 'ReserveOldWeak01'), false,
  'a stale low-popularity candidate must not re-enter from the persistent reserve');
assert.equal(persistedReserveCandidates.some(entry => entry.item.video_code === 'ReserveTinySignal01'), false,
  'a persisted candidate with negligible play/view counts must not re-enter through the reserve');
assert.equal(persistedReserveCandidates[1].ageHours, 24 + (10 / 60),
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

const earlyViralOpportunity = candidateViralOpportunity({
  playMetric:{available:true,value:300},
  viewMetric:{available:false,value:null},
  recencyMomentumEvidence:{passed:true,metric:'plays'},
  momentum:{playsPerMinute:0.18,playsSampleCount:4,sampleCount:4,playsAccelerationAvailable:false}
});
assert.equal(earlyViralOpportunity.level,'early_signal',
  '0.18 observed plays per minute is a modest early signal, not a strong viral candidate');
assert.ok(earlyViralOpportunity.score > 0,
  'a measured positive velocity must receive a momentum score even before acceleration is measurable');
assert.equal(earlyViralOpportunity.accelerationAvailable,false);
const breakoutViralOpportunity = candidateViralOpportunity({
  playMetric:{available:true,value:300},
  viewMetric:{available:true,value:900},
  recencyMomentumEvidence:{passed:true,metric:'plays'},
  momentum:{
    playsPerMinute:0.18,playsSampleCount:4,
    viewsPerMinute:6,viewsSampleCount:4,sampleCount:4,
    playsAccelerationAvailable:false,viewsAccelerationAvailable:false
  }
});
assert.equal(breakoutViralOpportunity.level,'breakout');
assert.equal(breakoutViralOpportunity.metric,'views',
  'viral triage must consider the strongest measured reach metric, not only the primary eligibility metric');
assert.ok(candidateMomentumScore({
  accelerationEvidence:{passed:true,metric:'plays',accelerationAvailable:false},
  momentum:{playsPerMinute:0.18}
}) > 0,'positive measured velocity must not be assigned a zero momentum score when acceleration is unavailable');

const viralRankingNow = Date.parse('2026-12-16T18:00:00.000Z');
const viralRankingState = {
  candidateMomentum:{},
  posts:Array.from({length:4},(_,index)=>({
    sourceTitle:'یک کلیپ طنز و خنده',
    repostTitle:'یک کلیپ طنز و خنده',
    feedTagLabel:'طنز',
    status:'public_verified',
    submittedAt:new Date(viralRankingNow-(index+1)*60*60*1000).toISOString()
  }))
};
const measuredRate = velocity => ({
  playsPerMinute:velocity,
  viewsPerMinute:velocity,
  playsAccelerationPerMinute:0,
  viewsAccelerationPerMinute:0,
  playsAccelerationAvailable:false,
  viewsAccelerationAvailable:false,
  playsAvailable:true,
  viewsAvailable:true,
  playCounterPresent:true,
  playsSampleCount:6,
  viewsSampleCount:6,
  sampleCount:6
});
const viralPriorityRank = rankCandidatesByMomentum([
  {
    video_code:'HighMomentumComedy01',
    title:'کلیپ کوتاه طنز و خنده',
    feed_tag_label:'طنز',
    create_date:new Date(viralRankingNow-2*60*60*1000).toISOString(),
    play_count:100,
    visit_count:200,
    duration:25
  },
  {
    video_code:'LowMomentumFood01',
    title:'آموزش آشپزی کوتاه و ساده',
    feed_tag_label:'آشپزی',
    create_date:new Date(viralRankingNow-2*60*60*1000).toISOString(),
    play_count:100,
    visit_count:200,
    duration:25
  }
],viralRankingState,viralRankingNow,{},{
  HighMomentumComedy01:measuredRate(1.5),
  LowMomentumFood01:measuredRate(0.18)
});
assert.deepEqual(viralPriorityRank.map(entry=>entry.item.video_code),
  ['HighMomentumComedy01','LowMomentumFood01'],
  'a materially faster-growing clip must outrank a less-repeated topic; diversity must not hide a stronger viral signal');
assert.equal(viralPriorityRank[0].viralOpportunity.level,'emerging');
assert.equal(viralPriorityRank[1].viralOpportunity.level,'early_signal');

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

// Comments are the fifth/lowest-priority measured signal, after plays, views, shares and likes.
const commentMetricState = { candidateMomentum:{} };
const commentMetricBase = {
  video_code:'CommentRate01',
  title:'ویدئوی فارسی با رشد کامنت',
  create_date:'۲ ساعت پیش',
  comment_count:0
};
for (const [minute, comments] of [[0,0],[5,5],[10,20],[15,45]]) {
  updateCandidateMomentum(commentMetricState,[{...commentMetricBase,comment_count:comments}],shareMetricStart+minute*60000);
}
const commentRate = commentMetricState.candidateMomentum.CommentRate01?.lastRate;
assert.equal(commentRate.commentsAvailable,true);
assert.equal(commentRate.commentsSampleCount,4);
assert.ok(commentRate.commentsPerMinute > 1/60);
assert.equal(commentRate.playsPerMinute,null);
assert.equal(commentRate.viewsPerMinute,null);
assert.equal(commentRate.sharesPerMinute,null);
const commentFallbackRank = rankCandidatesByMomentum(
  [{...commentMetricBase,comment_count:45}],
  commentMetricState,
  shareMetricStart+15*60000
);
assert.equal(commentFallbackRank.length,1);
assert.equal(commentFallbackRank[0].accelerationEvidence.metric,'comments');
assert.equal(commentFallbackRank[0].growthGatePassed,true,
  'measured comment velocity may qualify only after higher-priority counters are unavailable');

const commentAccelerationFallback = candidateAccelerationEvidence({
  playMetric:{available:false,value:null},
  viewMetric:{available:false,value:null},
  shareMetric:{available:false,value:null},
  likeMetric:{available:false,value:null},
  commentMetric:{available:true,value:45},
  momentum:{commentsSampleCount:4,commentsPerMinute:0.1,commentsAccelerationAvailable:true,commentsAccelerationPerMinute:0.02}
});
assert.equal(commentAccelerationFallback.metric,'comments');
assert.equal(commentAccelerationFallback.passed,true);
assert.equal(candidateRecencyMomentumEvidence({
  ageHours:2,accelerationEvidence:commentAccelerationFallback
}).passed,true);

const commentsMustNotBypassShares = candidateAccelerationEvidence({
  playMetric:{available:false,value:null},
  viewMetric:{available:false,value:null},
  shareMetric:{available:true,value:45},
  likeMetric:{available:false,value:null},
  commentMetric:{available:true,value:45},
  momentum:{
    sharesSampleCount:3,sharesPerMinute:0.005,sharesAccelerationAvailable:true,sharesAccelerationPerMinute:0,
    commentsSampleCount:4,commentsPerMinute:1,commentsAccelerationAvailable:true,commentsAccelerationPerMinute:0.5
  }
});
assert.equal(commentsMustNotBypassShares.metric,'shares');
assert.equal(commentsMustNotBypassShares.passed,false,
  'a weak but live share counter must not be bypassed by faster comment growth');
assert.equal(absoluteEngagementSnapshot({
  commentMetric:{available:true,value:25}
}).metric,'comments');
assert.equal(qualifiedAbsoluteEngagementSnapshot({
  commentMetric:{available:true,value:10},ageHours:2
}).metric,'comments');

const commentTopicDemand = summarizeTopicDemand([{
  topicKey:'comment-topic',
  accelerationEvidence:commentAccelerationFallback,
  momentum:{commentsPerMinute:0.1,commentsAccelerationPerMinute:0.02}
}])['comment-topic'];
assert.equal(commentTopicDemand.averageVelocity,0.1);
assert.equal(commentTopicDemand.averageAcceleration,0.02);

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

const noMetricsFallbackNow = Date.parse('2026-12-15T10:00:00.000Z');
const freshNoMetricsEntry = {
  item: {
    video_code: 'NoStatsFresh01',
    title: 'ویدئوی تازه بدون شمارنده آماری',
    create_date: new Date(noMetricsFallbackNow - 3 * 60 * 60 * 1000).toISOString()
  },
  ageHours: 3,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 },
  externalTopicTrendScore: 92,
  topicDemandScore: 70,
  freshnessScore: 75,
  audienceFitRankScore: 85,
  durationPreferenceScore: 80,
  recentCategoryPenalty: 0,
  rankingScore: 48
};
const noMetricsFallbackQueue = buildNoMetricsFallbackQueue([
  freshNoMetricsEntry,
  {
    ...freshNoMetricsEntry,
    item: {
      ...freshNoMetricsEntry.item,
      video_code: 'NoStatsTooOld',
      create_date: new Date(noMetricsFallbackNow - 26 * 60 * 60 * 1000).toISOString()
    },
    ageHours: 26
  },
  {
    ...freshNoMetricsEntry,
    item: { ...freshNoMetricsEntry.item, video_code: 'NumericZeroIsNotMissing' },
    playMetric: { available: true, value: 0 }
  },
  {
    ...freshNoMetricsEntry,
    item: { ...freshNoMetricsEntry.item, video_code: 'NoStatsAlreadyQueued' }
  },
  {
    ...freshNoMetricsEntry,
    item: { ...freshNoMetricsEntry.item, video_code: 'NoStatsAlreadyAttempted' }
  }
], [
  { item: { video_code: 'NoStatsAlreadyQueued' } }
], {
  posts: [{ sourceCode: 'NoStatsAlreadyAttempted', status: 'public_verified' }]
}, noMetricsFallbackNow, 12);
assert.deepEqual(noMetricsFallbackQueue.map(entry => entry.item.video_code), ['NoStatsFresh01'],
  'a recent no-counter candidate can enter a bounded fallback, while numeric zero, old, queued and attempted items stay out');
assert.equal(noMetricsFallbackQueue[0].detailProbeOnly, true);
assert.equal(noMetricsFallbackQueue[0].noMetricsFallback, true);
assert.equal(noMetricsFallbackQueue[0].selectionMode, 'no_metrics_freshness_trend_fallback');
assert.equal(isFreshNoMetricsCandidate(freshNoMetricsEntry, noMetricsFallbackNow), true);
assert.equal(isFreshNoMetricsCandidate({
  ...freshNoMetricsEntry,
  playMetric: { available: true, value: 0 }
}, noMetricsFallbackNow), false,
  'a numeric zero is an observed counter, not a missing counter');
assert.equal(isNoMetricsFallbackDetailAllowed(freshNoMetricsEntry, {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), false, 'the detail endpoint must confirm the no-metrics lane flag before it is used');
assert.equal(isNoMetricsFallbackDetailAllowed({
  ...freshNoMetricsEntry,
  noMetricsFallback: true
}, {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), true, 'the fallback is allowed only when all live counters are absent and the item is recent');
assert.equal(isNoMetricsFallbackDetailAllowed({
  ...freshNoMetricsEntry,
  noMetricsFallback: true
}, {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: true, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), false, 'a zero counter returned by live detail is not treated as missing');
assert.equal(isNoMetricsFallbackDetailAllowed({
  ...freshNoMetricsEntry,
  ageHours: 25,
  noMetricsFallback: true
}, {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), false, 'no-metrics publication fallback is restricted to the newest 24 hours');


const recentFreshnessNow = Date.parse('2026-12-15T10:00:00.000Z');
const recentFreshnessBase = {
  item: {
    video_code: 'FreshnessFallback01',
    title: 'ویدئوی تازه بدون شتاب اندازه‌گیری‌شده',
    create_date: new Date(recentFreshnessNow - 3 * 60 * 60 * 1000).toISOString(),
    can_republish: 0,
    play_count: 0,
    visit_count: 4
  },
  ageHours: 3,
  playMetric: { available: true, value: 0 },
  viewMetric: { available: true, value: 4 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 },
  recencyMomentumEvidence: { passed: false, reason: 'insufficient_independent_samples' },
  externalTopicTrendScore: 0,
  topicDemandScore: 0,
  recentTopicCount: 0,
  freshnessScore: 75,
  feedHintScore: -2,
  audienceFitScore: 1,
  durationPreferenceScore: 80,
  rankingScore: 28
};
const recentFreshnessQueue = buildRecentFreshnessFallbackQueue([
  recentFreshnessBase,
  {
    ...recentFreshnessBase,
    item: {
      ...recentFreshnessBase.item,
      video_code: 'FreshnessFallbackOverused',
      create_date: new Date(recentFreshnessNow - 5 * 60 * 60 * 1000).toISOString()
    },
    ageHours: 5,
    recentTopicCount: 3,
    freshnessScore: 75
  },
  {
    ...recentFreshnessBase,
    item: {
      ...recentFreshnessBase.item,
      video_code: 'FreshnessFallbackOld',
      create_date: new Date(recentFreshnessNow - 169 * 60 * 60 * 1000).toISOString()
    },
    ageHours: 169
  },
  {
    ...recentFreshnessBase,
    item: { ...recentFreshnessBase.item, video_code: 'FreshnessFallbackAttempted' }
  },
  {
    ...recentFreshnessBase,
    item: { ...recentFreshnessBase.item, video_code: 'FreshnessFallbackAlreadyQueued' }
  },
  {
    ...recentFreshnessBase,
    item: { ...recentFreshnessBase.item, video_code: 'FreshnessFallbackMeasured' },
    recencyMomentumEvidence: { passed: true }
  },
  {
    ...recentFreshnessBase,
    item: { ...recentFreshnessBase.item, video_code: 'FreshnessFallbackPopular', visit_count: 6000 },
    viewMetric: { available: true, value: 6000 }
  }
], [
  { item: { video_code: 'FreshnessFallbackAlreadyQueued' } }
], {
  posts: [{ sourceCode: 'FreshnessFallbackAttempted', status: 'public_verified' }]
}, recentFreshnessNow, 12);
assert.deepEqual(recentFreshnessQueue.map(entry => entry.item.video_code), [
  'FreshnessFallback01', 'FreshnessFallbackOverused'
],
  'freshness fallback must prefer underused topics and exclude old, attempted, queued, measured, or already-popular candidates');
assert.equal(recentFreshnessQueue.length, 2);
assert.equal(recentFreshnessQueue[0].detailProbeOnly, true);
assert.equal(recentFreshnessQueue[0].recentFreshnessFallback, true);
assert.equal(recentFreshnessQueue[0].selectionMode, 'recent_freshness_permission_probe');
assert.equal(recentFreshnessQueue[0].item.can_republish, 0,
  'a feed permission hint is not authoritative; the candidate is only queued for live detail authorization');
assert.equal(isRecentFreshnessFallbackDetailAllowed(recentFreshnessQueue[0], recentFreshnessNow), true,
  'low or zero counters must not block a fresh candidate after the live permission gate');
assert.equal(isRecentFreshnessFallbackDetailAllowed({
  ...recentFreshnessQueue[0], ageHours: 169
}, recentFreshnessNow), false,
  'the recent-freshness lane is limited to the seven-day publication window');
assert.equal(isRecentFreshnessFallbackDetailAllowed({
  ...recentFreshnessQueue[0], recentFreshnessFallback: false
}, recentFreshnessNow), false,
  'only candidates explicitly tagged by the bounded fallback lane may use it');

const topicDiversityNow = Date.parse('2026-12-15T10:00:00.000Z');
const freshDiverseFoodCandidate = {
  item: {
    video_code: 'DiverseFood01',
    title: 'آموزش غذای تازه و ساده',
    create_date: new Date(topicDiversityNow - 3 * 60 * 60 * 1000).toISOString(),
    play_count: 0,
    visit_count: 145,
    share_count: null,
    favorite_count: null
  },
  ageHours: 3,
  playMetric: { available: true, value: 0 },
  viewMetric: { available: true, value: 145 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 },
  externalTopicKey: 'food_cooking',
  externalTopicTrendScore: 62,
  topicDemandScore: 48,
  recentTopicCount: 0,
  rankingScore: 52,
  recencyMomentumEvidence: { passed: false }
};
const topicDiversityQueue = buildTopicDiversityFallbackQueue([
  freshDiverseFoodCandidate,
  {
    ...freshDiverseFoodCandidate,
    item: { ...freshDiverseFoodCandidate.item, video_code: 'DiverseOverused01' },
    recentTopicCount: 3
  },
  {
    ...freshDiverseFoodCandidate,
    item: { ...freshDiverseFoodCandidate.item, video_code: 'DiverseWeakTrend01' },
    externalTopicTrendScore: 20,
    topicDemandScore: 10
  },
  {
    ...freshDiverseFoodCandidate,
    item: {
      ...freshDiverseFoodCandidate.item,
      video_code: 'DiverseOld01',
      create_date: new Date(topicDiversityNow - 169 * 60 * 60 * 1000).toISOString()
    },
    ageHours: 169
  },
  {
    ...freshDiverseFoodCandidate,
    item: {
      ...freshDiverseFoodCandidate.item,
      video_code: 'DiverseZeroCounters01',
      visit_count: 0
    },
    viewMetric: { available: true, value: 0 }
  },
  {
    ...freshDiverseFoodCandidate,
    item: { ...freshDiverseFoodCandidate.item, video_code: 'DiverseAlreadyAttempted01' }
  }
], [], {
  posts: [{ sourceCode: 'DiverseAlreadyAttempted01', status: 'public_verified' }]
}, topicDiversityNow, 24);
assert.deepEqual(topicDiversityQueue.map(entry => entry.item.video_code), ['DiverseFood01'],
  'the exploration lane must select a fresh, trending, underrepresented topic and reject overused, weak, old, zero-counter and attempted candidates');
assert.equal(topicDiversityQueue[0].detailProbeOnly, true);
assert.equal(topicDiversityQueue[0].topicDiversityFallback, true);
assert.equal(topicDiversityQueue[0].selectionMode, 'topic_diversity_trend_probe');
assert.equal(topicDiversityMetricEvidence(freshDiverseFoodCandidate).metric, 'views');
assert.equal(isTopicDiversityFallbackCandidate(freshDiverseFoodCandidate, topicDiversityNow), true);

const freshDiverseNoStats = {
  item: {
    video_code: 'DiverseNoStats01',
    title: 'ویدئوی تازه و ترند بدون شمارنده',
    create_date: new Date(topicDiversityNow - 48 * 60 * 60 * 1000).toISOString()
  },
  ageHours: 48,
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 },
  externalTopicKey: 'science_tech',
  externalTopicTrendScore: 55,
  topicDemandScore: 42,
  recentTopicCount: 0,
  recencyMomentumEvidence: { passed: false }
};
const noStatsDiversityQueue = buildTopicDiversityFallbackQueue(
  [freshDiverseNoStats], [], { posts: [] }, topicDiversityNow, 24
);
assert.equal(noStatsDiversityQueue.length, 1,
  'a strong trend from an underrepresented topic inside the seven-day window must remain eligible even when all four source counters are unavailable');
assert.equal(noStatsDiversityQueue[0].noMetricsFallback, true);
assert.equal(isTopicDiversityFallbackDetailAllowed(noStatsDiversityQueue[0], {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), true, 'missing live counters must not block a fresh, trending, underrepresented candidate after live permission is confirmed');
assert.equal(isTopicDiversityFallbackDetailAllowed(noStatsDiversityQueue[0], {
  playMetric: { available: true, value: 0 },
  viewMetric: { available: true, value: 0 },
  shareMetric: { available: true, value: 0 },
  likeMetric: { available: true, value: 0 }
}), false, 'observed zero counters are not treated as missing');
assert.equal(isTopicDiversityFallbackDetailAllowed({
  ...noStatsDiversityQueue[0],
  ageHours: 169
}, {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), false, 'topic-diversity fallback remains limited to the seven-day discovery window');
assert.equal(isTopicDiversityFallbackDetailAllowed({
  ...noStatsDiversityQueue[0],
  recentTopicCount: 2
}, {
  playMetric: { available: false, value: 0 },
  viewMetric: { available: false, value: 0 },
  shareMetric: { available: false, value: 0 },
  likeMetric: { available: false, value: 0 }
}), false, 'a topic already repeated in the latest twelve publications cannot use the exploration fallback');

const persistedNoMetricsFallback = buildPersistedReserveFallbackCandidates([{
  sourceCode: 'PersistNoStats01',
  sourceTitle: 'ویدئوی تازه بدون شمارنده آماری',
  ageHours: 3,
  playCount: null,
  viewCount: null,
  shareCount: null,
  likeCount: null,
  reserveStatus: 'no_metrics_freshness_trend_fallback',
  requiresLiveDetailAndPermissionRecheck: true,
  lastObservedAt: new Date(noMetricsFallbackNow).toISOString(),
  rankingScore: 48,
  externalTopicTrendScore: 92,
  topicDemandScore: 70
}], noMetricsFallbackNow, 8, { posts: [] });
assert.equal(persistedNoMetricsFallback.length, 1);
assert.equal(persistedNoMetricsFallback[0].noMetricsFallback, true);
assert.equal(persistedNoMetricsFallback[0].detailProbeOnly, true);
assert.equal(persistedNoMetricsFallback[0].selectionMode, 'persisted_no_metrics_freshness_trend_fallback');
assert.equal(buildPersistedReserveFallbackCandidates([{
  sourceCode: 'PersistNumericZero01',
  sourceTitle: 'شمارنده‌های صفر',
  ageHours: 3,
  playCount: 0,
  viewCount: 0,
  shareCount: null,
  likeCount: null,
  reserveStatus: 'awaiting_independent_samples',
  requiresLiveDetailAndPermissionRecheck: true,
  lastObservedAt: new Date(noMetricsFallbackNow).toISOString()
}], noMetricsFallbackNow, 8, { posts: [] }).length, 0,
  'persisted numeric-zero counters do not enter the no-metrics fallback');
assert.equal(buildPersistedReserveFallbackCandidates([{
  sourceCode: 'PersistNoStatsOld01',
  sourceTitle: 'ویدئوی بدون آمار قدیمی',
  ageHours: 25,
  playCount: null,
  viewCount: null,
  shareCount: null,
  likeCount: null,
  reserveStatus: 'no_metrics_freshness_trend_fallback',
  requiresLiveDetailAndPermissionRecheck: true,
  lastObservedAt: new Date(noMetricsFallbackNow).toISOString()
}], noMetricsFallbackNow, 8, { posts: [] }).length, 0,
  'persisted no-metrics candidates older than 24 hours stay out of automatic fallback');

const noMetricsLastResortQueue = buildLastResortNativeFallbackQueue(
  [freshNoMetricsEntry], noMetricsFallbackNow, { posts: [] }, 4
);
assert.equal(noMetricsLastResortQueue.length, 1);
assert.equal(noMetricsLastResortQueue[0].detailProbeOnly, true);
assert.equal(noMetricsLastResortQueue[0].noMetricsFallback, true);

const noMetricsReserveState = { candidateReserve: [] };
const noMetricsReserve = buildNativeCandidateReserve(
  noMetricsReserveState, [freshNoMetricsEntry], noMetricsFallbackNow
);
assert.equal(noMetricsReserve.length, 1);
assert.equal(noMetricsReserve[0].reserveStatus, 'no_metrics_freshness_trend_fallback');
assert.equal(noMetricsReserve[0].playCount, null);
assert.equal(noMetricsReserve[0].viewCount, null);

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
  favorite_count: 42,
  comment_count: 17
}], detailEnrichmentNow);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples.length, 1,
  'detail counters enrich the same cycle sample and must not manufacture a second observation');
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].shares, 18);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].sharesAvailable, true);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].likes, 42);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].likesAvailable, true);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].comments, 17);
assert.equal(detailEnrichmentState.candidateMomentum.DetailEnrich01.samples[0].commentsAvailable, true);
assert.equal(detailEnrichedRates.DetailEnrich01.commentsSampleCount, 1);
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
  Date.parse('2026-11-05T04:17:01.000Z')), true,
  'serialized retry/watchdog sessions must not be delayed by an internal start throttle');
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
assert.equal(isNonPersianAudioAnime({
  title:'انیمه قوی ترین جادوگر جهان Sekai Saikyou no Majo قسمت 12 آخر'
}), true, 'anime without a confirmed Persian voice track must be excluded');
assert.equal(isNonPersianAudioAnime({
  title:'انیمه قوی ترین جادوگر جهان قسمت 8 زیرنویس فارسی'
}), true, 'Persian subtitles do not qualify as Persian spoken audio');
assert.equal(isNonPersianAudioAnime({
  title:'انیمه دراگون بال سوپر قسمت 4 دوبله فارسی'
}), false, 'explicit Persian dubbing remains eligible for the language preference gate');
assert.equal(isNonPersianAudioAnime({
  title:'Anime episode 7 with Farsi dubbed audio'
}), false, 'explicit Farsi dubbing remains eligible');
assert.equal(isNonPersianAudioAnime({
  title:'انیمیشن باب اسفنجی قسمت جدید'
}), false, 'ordinary animation is not treated as Japanese-language anime');
assert.equal(editorialCandidatePrefilterReason({
  title:'انیمه قوی ترین جادوگر جهان Sekai Saikyou no Majo قسمت 12 آخر'
}), 'non_persian_audio_anime');
assert.equal(feedCandidateEligible({
  ...valid, video_code:'AnimeOriginal01',
  title:'انیمه قوی ترین جادوگر جهان Sekai Saikyou no Majo قسمت 12 آخر'
}, { posts:[] }), false,
  'non-Persian anime must be removed before ranking or candidate detail checks');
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

const nonPersianAnimeDetail = detailGate(
  { is_republish: 1 },
  {
    title:'انیمه قوی ترین جادوگر جهان Sekai Saikyou no Majo قسمت 12 آخر',
    description:'',
    can_republish:1, over18:0, made_for_kids:0, active:1, status_id:1,
    file_deleted:0, only_in_filo:0, has_audio:1, can_make_money:1, duration:1420
  }
);
assert.deepEqual(nonPersianAnimeDetail, {
  eligible:false, reason:'non_persian_audio_anime'
}, 'the authoritative detail gate must also block bypasses from saved/fallback queues');
const persianDubAnimeDetail = detailGate(
  { is_republish: 1 },
  {
    title:'انیمه دراگون بال سوپر قسمت 4 دوبله فارسی',
    description:'',
    can_republish:1, over18:0, made_for_kids:0, active:1, status_id:1,
    file_deleted:0, only_in_filo:0, has_audio:1, can_make_money:1, duration:1420
  }
);
assert.deepEqual(persianDubAnimeDetail, {
  eligible:true, reason:'filo_native_republish_permitted'
}, 'Persian-dubbed anime must pass this language-specific gate');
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
  'a public-verified source must not be republished again');

const sakuraKeywordDump = {
  title:'🌸🌟🌸ANIME SAKURA زن جذاب ژاپن انیمه دختر عاشق جدید ساز بازی زیبا موزیک موسیقی عشق بامزه هنر زندگی',
  description:'ANIME SAKURA زن ژاپن انیمه عاشق زیبا جذاب عشق موزیک دختر موسیقی بامزه هنر ساز زندگی جدید بازی'
};
const sakuraMetadata = createRepostMetadata(sakuraKeywordDump, 'SakuraTest1');
assert.equal(sakuraMetadata.title, 'ساکورا؛ اجرای ساز در دنیای انیمه',
  'keyword-stacked Sakura metadata must become a readable, factual Persian headline');
assert.ok(sakuraMetadata.title.length >= 20 && sakuraMetadata.title.length <= 80);
assert.ok(!/(?:ANIME|زن|ژاپن|عاشق|جدید|زیبا|موزیک|بامزه|هنر|زندگی)/iu.test(sakuraMetadata.title),
  'the final title must not retain the original keyword salad');
assert.match(sakuraMetadata.description, /ساکورا در این کلیپ ساز می‌نوازد/u);
assert.match(sakuraMetadata.description, /#انیمه #موسیقی #نوازندگی/u,
  'only directly relevant topic hashtags should appear in the description');
assert.ok(sakuraMetadata.description.includes('خوشت اومد؟ لایک کن و گوشی‌باز رو در فیلو دنبال کن'),
  'the standard Filo CTA remains present after editorial caption generation');
assert.ok(!/ANIME SAKURA زن ژاپن انیمه عاشق زیبا جذاب/u.test(sakuraMetadata.description),
  'a metadata dump must not leak into the final description');

const hindiMusicMetadata = createRepostMetadata({
  title: 'آهنگ قشنگ هندی عالی صددرصد',
  description: ''
}, 'HindiMusic01');
assert.equal(hindiMusicMetadata.title, 'ترانه زیبا به سبک هندی',
  'stacked generic praise must become a concise, source-grounded music headline');
assert.ok(hindiMusicMetadata.title.length >= 20 && hindiMusicMetadata.title.length <= 80,
  'the rewrite must respect Filo’s observed title-length floor');
assert.ok(hindiMusicMetadata.description.includes('ترانه زیبا به سبک هندی'),
  'the fallback description must use the cleaned title instead of repeating hype wording');
assert.ok(!/قشنگ هندی عالی صددرصد/u.test(hindiMusicMetadata.description),
  'unsupported praise must not leak into the final description');

const cookingCartoonMetadata = createRepostMetadata({
  title: 'کارتون کوتاه آشپزی کارتون کوتاه با هوش مصنوعی روزمرگی',
  description: ''
}, 'CookingCartoon01');
assert.equal(cookingCartoonMetadata.title, 'روزمرگی آشپزی در قالب یک کارتون کوتاه',
  'native publishing must not pass through a duplicated keyword-stack title');

const zwnjCakeMetadata = createRepostMetadata({
  title: 'درست کردن کیک از انیمیشن حس های درون',
  description: ''
}, 'CakeAnimationZwnj01');
assert.equal(zwnjCakeMetadata.title, 'کیک با الهام از انیمیشن «حس‌های درون»',
  'native title normalization must preserve Persian ZWNJ characters');

const cakeAnimationMetadata = createRepostMetadata({
  title: 'درست کردن کیک از انیمیشن حس های درون',
  description: ''
}, 'CakeAnimation01');
assert.equal(cakeAnimationMetadata.title, 'کیک با الهام از انیمیشن «حس‌های درون»',
  'native publishing must turn an awkward source phrase into a natural factual title');

const kyotoAnimeMetadata = createRepostMetadata({
  title: 'انیمه هولمز کیوتو/Holmes Of Kyoto فصل ۱ قسمت ۱ دوبله فارسی',
  description: ''
}, 'HolmesKyotoEpisode1');
assert.equal(kyotoAnimeMetadata.title, 'انیمه هولمز کیوتو؛ قسمت اول با دوبله فارسی',
  'native publishing must remove bilingual duplication and redundant season metadata while retaining episode/dub facts');

const babyBusRailSafetyMetadata = createRepostMetadata({
  title: 'کارتون بیبی باس - انیمیشن بی بی باس - قوانین ایمنی راه آهن',
  description: ''
}, 'BabyBusRailSafety01');
assert.equal(babyBusRailSafetyMetadata.title, 'قوانین ایمنی راه‌آهن در کارتون بیبی‌باس',
  'native publishing must retain the actual BabyBus subject without duplicated format labels');

const aiPehlavanMetadata = createRepostMetadata({
  title: 'کارتون پهلوانان در واقعیت کلیپ طنز وایرالی ساخته شده با هوش مصنوعی',
  description: ''
}, 'AIPehlavan01');
assert.equal(aiPehlavanMetadata.title, 'پهلوانان در دنیای واقعی؛ کلیپی طنز با هوش مصنوعی',
  'native publishing must remove viral keyword stuffing while preserving the AI-comedy subject');


// Real regressions found in public-verified Filo reposts: viewer-directed promotion
// and generic description tags must never be accepted as factual video titles.
const promotionalAudioPitch = 'حتماًاین آهنگ روگوش کنید عاشقش میشید عالی عالی';
const creatorSupportPitch = 'سلام ممنونم که همایتم میکنی یه سر به کانالم بزن';
assert.equal(editorialTitleQualityReason(promotionalAudioPitch), 'title_promotional_or_call_to_action');
assert.equal(editorialTitleQualityReason(creatorSupportPitch), 'title_promotional_or_call_to_action');
assert.equal(
  descriptionBasedTitleCandidate(promotionalAudioPitch, 'ویدیو کوتاه وقشنگ صددرصد هست خیلی خوب'),
  null,
  'a command to listen/watch followed by emotional praise must not become a title'
);
assert.equal(
  descriptionBasedTitleCandidate(creatorSupportPitch, 'موزیک ویدیو ناب'),
  null,
  'creator self-promotion and support requests must not become titles'
);
assert.equal(
  createDistinctRepostTitle('ویدیو کوتاه وقشنگ صددرصد هست خیلی خوب', promotionalAudioPitch, 'PromoAudio01'),
  '',
  'a promotional description cannot rescue a generic source title'
);
assert.equal(
  createDistinctRepostTitle('موزیک ویدیو ناب', creatorSupportPitch, 'CreatorPromo01'),
  '',
  'a creator-promotion caption cannot become a replacement for a weak source title'
);

const mrBeastSourceTitle = 'مستربیست(قسمت جدید)/دوبله فارسی/فصل ۳ مسابقات بیست گیمز؛قهرمانان جهان(قسمت ۳)';
const mrBeastGenericTags = 'مستربیسا/قسمت جدید/چالش/بازی/سرگرمی/مسابقه';
assert.equal(
  descriptionBasedTitleCandidate(mrBeastGenericTags, mrBeastSourceTitle),
  null,
  'generic entertainment tags must not override a named program and episode'
);
const mrBeastFallbackTitle = createDistinctRepostTitle(
  mrBeastSourceTitle,
  mrBeastGenericTags,
  'MrBeastEpisode03'
);
assert.ok(mrBeastFallbackTitle.includes('مستربیست'),
  'when the description is only generic tags, keep the specific source program title');
assert.ok(!/(?:چالش|سرگرمی|بازی)/u.test(mrBeastFallbackTitle),
  'generic description tags must not be stitched onto the specific source headline');

const mixedTopicKeywordStack = 'كليپ و داستان هوش مصنوعی/ دابسمش خفن و ترند /کلیپ کودکانه / آرایشگری / بازی ۴';
assert.equal(
  createDistinctRepostTitle(mixedTopicKeywordStack, mixedTopicKeywordStack, 'MixedTags01'),
  '',
  'unrelated category/topic tags must not be stitched into a fake headline'
);
assert.equal(
  editorialTitleQualityReason('موسیقی عشق اینستاگرام معشوق'),
  'title_generic_without_subject',
  'topic-tag lists without a concrete subject are not publishable headlines'
);

assert.equal(
  editorialTitleQualityReason('شوخی هوش مصنوعی با رپرها'),
  null,
  'a specific subject and action must remain valid even when they mention AI'
);
assert.equal(
  editorialTitleQualityReason('چالش بازی شطرنج'),
  null,
  'two concise topic words can still identify a specific activity and must not be over-filtered'
);

async function testCapturePosterFallbackWithoutVideoElement() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const usablePoster = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext('2d');
      const gradient = context.createLinearGradient(0, 0, 640, 360);
      gradient.addColorStop(0, '#155c91');
      gradient.addColorStop(0.5, '#d7a24a');
      gradient.addColorStop(1, '#1d784f');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 640, 360);
      context.fillStyle = 'rgba(255,255,255,0.65)';
      context.fillRect(40, 40, 180, 90);
      return canvas.toDataURL('image/jpeg', 0.9);
    });

    await page.setContent(
      '<div id="plr"><img alt="video poster" src="' + usablePoster + '"></div>'
    );
    const playerPoster = await capturePlayerPosterDataUrl(page);
    assert.ok(playerPoster && playerPoster.startsWith('data:image/'),
      'a usable player image must remain available even when #plr has no video element');
    const playerDimensions = imageDimensionsFromDataUrl(playerPoster);
    assert.equal(playerDimensions.width, 640);
    assert.equal(playerDimensions.height, 360);

    await page.setContent('<div id="plr"></div>');
    const metadataPoster = await capturePlayerPosterDataUrl(page, {
      video: { thumbnail: { url: usablePoster } }
    });
    assert.ok(metadataPoster && metadataPoster.startsWith('data:image/'),
      'a thumbnail URL explicitly attached to the same candidate metadata must be a fallback source');
    const metadataDimensions = imageDimensionsFromDataUrl(metadataPoster);
    assert.equal(metadataDimensions.width, 640);
    assert.equal(metadataDimensions.height, 360);

    const blackPoster = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext('2d');
      context.fillStyle = '#000000';
      context.fillRect(0, 0, 640, 360);
      return canvas.toDataURL('image/jpeg', 0.9);
    });
    const rejectedBlackPoster = await capturePlayerPosterDataUrl(page, {
      video: { poster_url: blackPoster }
    });
    assert.equal(rejectedBlackPoster, null,
      'candidate metadata must never bypass the near-black thumbnail quality gate');
  } finally {
    await browser.close();
  }
}

async function testCategoryFeedReadTimeoutRetriesOnce() {
  let feedCalls = 0;
  const page = {
    evaluate: async (_fn, arg) => {
      if (arg === undefined) return 1365;
      feedCalls += 1;
      if (feedCalls === 1) {
        throw new Error('page.evaluate: TimeoutError: signal timed out');
      }
      return {
        status: 200,
        body: JSON.stringify({ items: [] }),
        contentType: 'application/json'
      };
    }
  };
  const items = await fetchCategoryPage(page, 'q-طنز', 1);
  assert.deepEqual(items, []);
  assert.equal(feedCalls, 2,
    'a read-only category feed timeout should receive exactly one bounded retry');
}

async function testCategoryFeedPermissionResponseIsNotRetried() {
  let feedCalls = 0;
  const page = {
    evaluate: async (_fn, arg) => {
      if (arg === undefined) return 1365;
      feedCalls += 1;
      return {
        status: 403,
        body: JSON.stringify({ message: 'forbidden' }),
        contentType: 'application/json'
      };
    }
  };
  await assert.rejects(
    () => fetchCategoryPage(page, 'q-طنز', 1),
    /filo_tag_feed_http_403/,
    'permission/access responses must not be retried or bypassed'
  );
  assert.equal(feedCalls, 1,
    'a 403 response must stop after the first read attempt');
}

async function testPublicationWaitUsesTheActiveFortyMinuteSlot() {
  const twentyMinutesAgo = cadenceNow - 20 * 60 * 1000;
  let simulatedNow = cadenceNow;
  const sleepCalls = [];
  const waitingState = {
    posts: [{
      status: 'public_verified',
      submissionStartedAt: new Date(twentyMinutesAgo).toISOString(),
      publicVerifiedAt: new Date(twentyMinutesAgo).toISOString(),
      submittedAt: new Date(cadenceNow - 19 * 60 * 1000).toISOString()
    }]
  };
  const waitResult = await waitForPublicationWindow(waitingState, {
    nowFn: () => simulatedNow,
    sleepFn: async ms => {
      sleepCalls.push(ms);
      simulatedNow += ms;
    },
    externalPosts: []
  });
  assert.equal(waitResult.waitSkipped, false,
    'a publication blocked only by the 40-minute gap must wait in the active run');
  assert.equal(waitResult.requiredWaitMs, 20 * 60 * 1000,
    'the wait must target the exact 40-minute boundary from the prior confirmed-public publication');
  assert.deepEqual(sleepCalls, [20 * 60 * 1000]);
  assert.equal(waitResult.gate.blocked, false);
  assert.equal(simulatedNow, twentyMinutesAgo + 40 * 60 * 1000);

  // The hard rolling-day cap remains independent: when its release is beyond the
  // 40-minute runner wait budget, the publisher must still defer rather than bypass it.
  let capNow = cadenceNow;
  const cappedPosts = Array.from({ length: 36 }, (_, index) => ({
    status: 'public_verified',
    submissionStartedAt: new Date(
      cadenceNow - (23 * 60 * 60 * 1000) + index * 39 * 60 * 1000
    ).toISOString()
  }));
  const cappedWait = await waitForPublicationWindow({ posts: cappedPosts }, {
    nowFn: () => capNow,
    sleepFn: async ms => { capNow += ms; },
    externalPosts: []
  });
  assert.equal(cappedWait.gate.dailyLimitReached, true);
  assert.equal(cappedWait.waitSkipped, true,
    'a daily-cap cooldown longer than 40 minutes must not be mistaken for the minimum-gap wait');
}
testCategoryFeedReadTimeoutRetriesOnce()
  .then(() => testCategoryFeedPermissionResponseIsNotRetried())
  .then(() => testPublicationWaitUsesTheActiveFortyMinuteSlot())
  .then(() => testCapturePosterFallbackWithoutVideoElement())
  .then(() => console.log('FILO_NATIVE_REPUBLISH_TESTS_PASSED'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
