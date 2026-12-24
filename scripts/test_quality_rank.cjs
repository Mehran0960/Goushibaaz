'use strict';

const assert = require('node:assert/strict');
const { categoryFor, scoreCandidate, candidateGrowthEvidence, rankCandidates, buildTrendWeights } = require('./quality_rank.cjs');
const { validateSourceOrientation } = require('./media_format.cjs');

assert.equal(validateSourceOrientation({ width: 1080, height: 1920 }).orientation, 'portrait');
assert.equal(validateSourceOrientation({ width: 1920, height: 1080 }).orientation, 'landscape');
assert.equal(validateSourceOrientation({ width: 720, height: 720 }).orientation, 'square');
assert.throws(() => validateSourceOrientation({ width: 2200, height: 1000 }), /source_aspect_ratio_out_of_range/);
assert.throws(() => validateSourceOrientation({ width: 854, height: 480 }), /source_resolution_below_orientation_minimum/);

assert.equal(categoryFor('Persian hidden camera prank reaction'), 'persian_comedy');
assert.equal(categoryFor('نیما نوب سگ/قسمت جدید/از خفن ترین بانک سرقت کردیم(جی تی ای وی)/پایان فصل ۳'), 'video_games',
  'explicit gameplay evidence must outrank an incidental animal word in a show name');
assert.equal(categoryFor('Minecraft gameplay'), 'video_games');
assert.equal(categoryFor('سگ بامزه در حال بازی'), 'pets_animals',
  'real animal clips must remain in the animal topic lane');
assert.equal(categoryFor('football trick shot and basketball dunk'), 'sports_skill');
assert.equal(categoryFor('oddly satisfying restoration before and after'), 'satisfying_craft');
assert.equal(categoryFor('آشپزی و ترفندهای غذایی'), 'food_cooking');
assert.equal(categoryFor('unexpected final reveal and plot twist'), 'surprise_reveal');
assert.equal(categoryFor('ترفند کاربردی و راه حل ساده خانه'), 'life_hacks');
assert.equal(categoryFor({ content_lane: 'human_reaction_or_relatable', title: 'لحظه جالب' }), 'human_reaction');

const short = scoreCandidate({ fileTitle: 'funny cat', durationSeconds: 5 });
assert.equal(short.eligible, false, 'clips under 8 seconds must be excluded');

const strong = {
  fileTitle: 'Unexpected football trick shot',
  description: 'A surprising skill moment caught on camera',
  durationSeconds: 14,
  sourceAspectRatio: 0.5625,
  views: 120000,
  views_velocity_per_hour: 8000,
  age_hours: 2
};
const weak = {
  fileTitle: 'Animal video',
  description: 'A long general wildlife documentary clip',
  durationSeconds: 110,
  sourceAspectRatio: 1.777,
  views: 500
};
assert.ok(scoreCandidate(strong).reasons.some(reason => reason.startsWith('retention_arc:')),
  'curiosity plus payoff signals should improve watch-time retention potential');
assert.ok(scoreCandidate(strong).score > scoreCandidate(weak).score,
  'fresh, vertical, hook-rich and fast-growing clips should outrank long generic landscape clips');

const recentPets = [
  { title: 'funny cat moment', status: 'published' },
  { title: 'cute dog playing', status: 'published' },
];
const petCandidate = { fileTitle: 'Unexpected cat jumpscare caught on camera', description: 'A cat suddenly leaps in front of a doorbell camera.', durationSeconds: 15, sourceAspectRatio: 0.56 };
const diverseCandidate = { fileTitle: 'Unexpected wood restoration before and after reveal', description: 'A damaged chair is transformed into a polished design.', durationSeconds: 18, sourceAspectRatio: 0.56 };
assert.ok(
  scoreCandidate(diverseCandidate, { recentPosts: recentPets }).score >
  scoreCandidate(petCandidate, { recentPosts: recentPets }).score,
  'recent repetition should make a different eligible topic more competitive'
);

// Generated Persian captions must not manufacture "strong hook" points.
const genericCaption = {
  fileTitle: 'File:Cute Bird Drinking Water from Bottle Cap.webm',
  description: 'A bird drinks water from a bottle cap offered by a woman.',
  title: 'یه لحظه تماشایی از دنیای پرنده‌ها 🐦',
  durationSeconds: 12,
  sourceAspectRatio: 0.5625
};
const genericRanking = scoreCandidate(genericCaption);
assert.equal(genericRanking.eligible, false, 'topic-only footage without a source-backed hook must not publish');
assert.ok(genericRanking.reasons.includes('no_verifiable_source_hook'), 'generated captions cannot manufacture source hooks');

const sourceHook = {
  fileTitle: 'File:Unexpected cat reaction caught on camera.webm',
  description: 'An unexpected reaction when a toy suddenly appears.',
  title: 'یه لحظه بامزه از دنیای گربه‌ها 😹',
  durationSeconds: 12,
  sourceAspectRatio: 0.5625
};
assert.ok(
  scoreCandidate(sourceHook).reasons.some(reason => reason.startsWith('strong_hook:')),
  'specific source-title/description hook signals should still be rewarded'
);


const blandLandscapeRecipe = scoreCandidate({
  fileTitle: 'Redcurrant jam recipe 19',
  description: 'A person slowly stirs redcurrant jam in a saucepan.',
  durationSeconds: 35,
  sourceAspectRatio: 1.777,
  sourceWidth: 1920,
  sourceHeight: 1080
});
assert.equal(blandLandscapeRecipe.eligible, false, 'landscape format alone must not rescue ordinary footage without a source-backed hook');
assert.ok(blandLandscapeRecipe.reasons.includes('no_verifiable_source_hook'));

const strongLandscape = scoreCandidate({
  ...strong,
  sourceAspectRatio: 1.777,
  sourceWidth: 1920,
  sourceHeight: 1080
});
assert.equal(strongLandscape.eligible, true, 'a high-quality, source-hook-rich landscape clip may use the full-frame blurred-background treatment');
assert.ok(strongLandscape.score < scoreCandidate(strong).score,
  'native portrait should remain preferred over otherwise equivalent landscape footage');
assert.ok(strongLandscape.reasons.includes('source_format:-4'),
  'landscape format should retain an auditable ranking penalty');

const ultraWide = scoreCandidate({
  ...strong,
  sourceAspectRatio: 2.2,
  sourceWidth: 2200,
  sourceHeight: 1000
});
assert.equal(ultraWide.eligible, false, 'extreme panoramic video must remain outside the portrait adaptation range');
assert.ok(ultraWide.reasons.includes('source_aspect_ratio_out_of_range'));

const lowResolutionLandscape = scoreCandidate({
  ...strong,
  sourceAspectRatio: 1.777,
  sourceWidth: 854,
  sourceHeight: 480
});
assert.equal(lowResolutionLandscape.eligible, false, 'low-resolution landscape sources must remain excluded');
assert.ok(lowResolutionLandscape.reasons.includes('source_resolution_below_orientation_minimum'));

const vagueChallenge = scoreCandidate({
  fileTitle: 'Commons challenge',
  description: '',
  durationSeconds: 14,
  sourceAspectRatio: 0.5625
});
assert.equal(vagueChallenge.eligible, false, 'generic archive filenames must not pass as specific entertainment');

const nonHookRecipe = scoreCandidate({
  fileTitle: 'Redcurrant jam recipe',
  description: 'A recipe for making redcurrant jam at home.',
  durationSeconds: 34,
  sourceAspectRatio: 0.5625
});
assert.equal(nonHookRecipe.eligible, false, 'a topic label alone is not evidence of an engaging short-video hook');

const now = Date.now();
const trends = buildTrendWeights({
  updated_at: new Date(now).toISOString(),
  telegram: {
    a: {
      title: 'آرایشگاه زنونه در برابر آرایشگاه مردونه طنز',
      velocity_kind: 'observed',
      velocity_per_hour: 1800,
      acceleration_per_hour2: 250,
      last_seen_at: new Date(now).toISOString(),
      last_views: 10000,
      history: [
        { at: new Date(now - 5 * 3600000).toISOString(), views: 1000 },
        { at: new Date(now).toISOString(), views: 10000 },
      ],
    },
  },
}, now);
assert.ok(trends.persian_comedy > 0, 'fresh view growth should produce a topic trend hint');


const audienceComedy = {
  fileTitle: 'File:Persian hidden camera prank with a funny reaction.webm',
  description: 'A harmless single-event comedy clip with a clear payoff.',
  durationSeconds: 18,
  sourceAspectRatio: 0.5625,
  age_hours: 2,
  views_velocity_per_hour: 12000
};
const institutionalSpace = {
  fileTitle: 'NASA Mars rover footage',
  description: 'Space science and a long institutional research clip.',
  durationSeconds: 40,
  sourceAspectRatio: 1.777,
  age_hours: 2
};
assert.equal(scoreCandidate(institutionalSpace).reasons.includes('excluded:institutional_or_current_affairs'), false,
  'science and institutional footage are no longer topic-excluded');
assert.ok(scoreCandidate(audienceComedy).score > scoreCandidate(institutionalSpace).score,
  'specific hooks and metadata can still differentiate otherwise open topics');

const trendLaneMatch = scoreCandidate({
  fileTitle: 'Unexpected athletic trick shot with a surprising payoff',
  description: 'One continuous sports skill clip.',
  durationSeconds: 16,
  sourceAspectRatio: 0.5625,
  trendSearchTitle: 'Unexpected athletic skill trick shot',
  trendSearchLane: 'skill_or_spectacle'
});
assert.equal(trendLaneMatch.topic, 'sports_skill',
  'a closely matched observed trend lane should guide the licensed clip topic');
const acceleratingTrendMatch = scoreCandidate({
  fileTitle: 'Unexpected athletic trick shot with a surprising payoff',
  description: 'One continuous sports skill clip.',
  durationSeconds: 16,
  sourceAspectRatio: 0.5625,
  trendSearchTitle: 'Unexpected athletic skill trick shot',
  trendSearchLane: 'skill_or_spectacle',
  trendSearchVelocity: 250000,
  trendSearchAcceleration: 12000
});
assert.ok(acceleratingTrendMatch.score > trendLaneMatch.score,
  'a licensed clip matching an accelerating observed trend should receive an additional ranking bonus');
assert.ok(acceleratingTrendMatch.reasons.some(reason => reason.startsWith('observed_trend_acceleration:')),
  'the acceleration bonus should be auditable');
assert.ok(acceleratingTrendMatch.reasons.some(reason => reason.startsWith('observed_related_trend_velocity:')),
  'measured velocity of a closely matched trend should be auditable separately from the candidate own metrics');

const trendNow = Date.parse('2026-12-16T12:00:00.000Z');
const trendWeights = buildTrendWeights({
  social: {
    observedSocial: {
      title: 'مهارت ورزشی و حرکت نمایشی',
      content_lane: 'skill_or_spectacle',
      velocity_kind: 'observed',
      velocity_per_hour: 1200,
      acceleration_per_hour2: 90,
      last_views: 25000,
      last_seen_at: new Date(trendNow).toISOString(),
      history: [
        { at: new Date(trendNow - 3600000).toISOString(), views: 10000 },
        { at: new Date(trendNow).toISOString(), views: 25000 }
      ]
    },
    estimatedSocial: {
      title: 'دستگاه فناوری و ابزار هوشمند',
      content_lane: 'technology_demo',
      velocity_kind: 'estimated_from_lifetime_views',
      velocity_per_hour: 999999,
      acceleration_per_hour2: 999999,
      last_views: 999999999,
      last_seen_at: new Date(trendNow).toISOString(),
      history: [{ at: new Date(trendNow).toISOString(), views: 999999999 }]
    }
  },
  youtube_cc: {
    insufficient: {
      title: 'دستگاه فناوری و ابزار هوشمند',
      content_lane: 'technology_demo',
      velocity_kind: 'insufficient_trusted_samples',
      velocity_per_hour: 500000,
      acceleration_per_hour2: 500000,
      last_views: 500000000,
      last_seen_at: new Date(trendNow).toISOString(),
      history: [{ at: new Date(trendNow).toISOString(), views: 500000000 }]
    }
  }
}, trendNow);
assert.ok(trendWeights.sports_skill > 0,
  'observed social-platform trend velocity and acceleration must contribute to topic weights');
assert.equal(trendWeights.technology_demo, undefined,
  'estimated or insufficient-sample popularity must never inflate measured trend weights');

const currentAffairs = scoreCandidate({
  fileTitle: 'Election campaign and political rally footage',
  description: 'A reported public campaign event and political debate.',
  durationSeconds: 20, sourceAspectRatio: 0.5625
});
assert.equal(currentAffairs.eligible, true, 'political reporting remains eligible when metadata is specific');
assert.equal(currentAffairs.topic, 'news_current_affairs');
const marketReport = scoreCandidate({
  fileTitle: 'Unexpected market reaction after currency announcement',
  description: 'A report on economic policy and exchange-rate response.',
  durationSeconds: 22, sourceAspectRatio: 0.5625
});
assert.equal(marketReport.eligible, true, 'economic and finance reporting remains discoverable');

assert.equal(scoreCandidate({
  fileTitle: 'A sponsored product discount code and buy now promotion',
  description: 'Use my code to shop now.',
  durationSeconds: 20
}).eligible, false, 'promotional content must not enter the audience channel');

const roundup = scoreCandidate({
  fileTitle: 'Compilation of the best funny moments',
  description: 'Top 10 viral moments roundup.',
  durationSeconds: 30
});
assert.equal(roundup.eligible, false, 'compilations and roundups must be rejected rather than merely down-ranked');
assert.ok(roundup.reasons.includes('multi_clip_roundup_not_allowed'));

const ranked = rankCandidates([weak, strong]);
assert.equal(ranked[0].fileTitle, strong.fileTitle);
assert.ok(ranked[0].editorialScore > 0);
assert.equal(ranked[0].editorialTopic, 'sports_skill');


const localButSlower = {
  ...strong,
  fileTitle: 'Unexpected Persian hidden camera prank with a funny reaction',
  description: 'A single-event Persian comedy clip with a clear payoff.',
  views_velocity_per_hour: 100,
  views_velocity_kind: 'observed',
  content_locality_score: 4
};
const fastMeasured = {
  ...strong,
  fileTitle: 'Unexpected football trick shot caught on camera',
  description: 'A single continuous skill clip with a surprising payoff.',
  views_velocity_per_hour: 140,
  views_velocity_kind: 'observed',
  content_locality_score: 0
};
assert.equal(candidateGrowthEvidence(fastMeasured).tier, 4);
assert.equal(rankCandidates([localButSlower, fastMeasured])[0].fileTitle, fastMeasured.fileTitle,
  'measured view velocity must outrank stronger Persian/topic fit; editorial quality remains a hard eligibility floor');

const fastButFlat = {
  ...strong,
  fileTitle: 'Unexpected football trick shot caught on camera',
  description: 'A single continuous skill clip with a surprising payoff.',
  observed_views_per_hour: 0,
  views_per_hour_proxy: 50000
};
const highProxy = {
  ...localButSlower,
  views_velocity_per_hour: undefined,
  views_velocity_kind: undefined,
  observed_views_per_hour: undefined,
  views_per_hour_proxy: 50000
};
assert.equal(candidateGrowthEvidence(fastButFlat).tier, -3,
  'a measured flat counter must not be rescued by a cumulative popularity proxy');
assert.equal(candidateGrowthEvidence(highProxy).tier, 0,
  'proxy ranking is used only when direct candidate velocity is unavailable');

const measuredVsProxy = rankCandidates([highProxy, fastMeasured]);
assert.equal(measuredVsProxy[0].fileTitle, fastMeasured.fileTitle,
  'measured growth must outrank a larger views-per-age proxy');

const sameRateLowAcceleration = {
  ...fastMeasured,
  observed_views_per_hour: 100,
  views_velocity_per_hour: undefined,
  views_velocity_kind: undefined,
  views_acceleration_per_hour2: 1
};
const sameRateHighAcceleration = {
  ...sameRateLowAcceleration,
  fileTitle: 'Unexpected sports trick shot with a surprising final result',
  views_acceleration_per_hour2: 5
};
assert.equal(rankCandidates([sameRateLowAcceleration, sameRateHighAcceleration])[0].fileTitle,
  sameRateHighAcceleration.fileTitle,
  'measured acceleration breaks ties after the measured velocity rate');

const playGrowthCandidate = {
  ...strong,
  fileTitle: 'Unexpected football trick shot caught on camera',
  observed_plays_per_hour: 80,
  observed_views_per_hour: 5000,
  observed_shares_per_hour: 900
};
const viewGrowthCandidate = {
  ...strong,
  fileTitle: 'Unexpected cat reaction caught on camera',
  observed_plays_per_hour: undefined,
  observed_views_per_hour: 50,
  observed_shares_per_hour: 900
};
const shareGrowthCandidate = {
  ...strong,
  fileTitle: 'Unexpected dog trick with a surprising payoff',
  observed_plays_per_hour: undefined,
  observed_views_per_hour: undefined,
  observed_shares_per_hour: 5,
  views_per_hour_proxy: 100000
};
const proxyGrowthCandidate = {
  ...strong,
  fileTitle: 'Unexpected kitchen trick with a surprising result',
  observed_plays_per_hour: undefined,
  observed_views_per_hour: undefined,
  observed_shares_per_hour: undefined,
  views_per_hour_proxy: 100000
};
const likeGrowthCandidate = {
  ...strong,
  fileTitle: 'Unexpected puppy moment with a surprising payoff',
  observed_plays_per_hour: undefined,
  observed_views_per_hour: undefined,
  observed_shares_per_hour: undefined,
  observed_likes_per_hour: 12,
  views_per_hour_proxy: 100000
};
const socialEngagementCandidate = {
  ...strong,
  fileTitle: 'Unexpected funny reaction with strong audience response',
  observed_plays_per_hour: undefined,
  observed_views_per_hour: undefined,
  observed_shares_per_hour: undefined,
  observed_likes_per_hour: undefined,
  views: 10000,
  shares: 100,
  likes: 200,
  views_per_hour_proxy: 100000
};
assert.equal(candidateGrowthEvidence(likeGrowthCandidate).tier, 2);
assert.equal(candidateGrowthEvidence(socialEngagementCandidate).tier, 1);
const flatViewWithShares = {
  ...strong,
  fileTitle: 'Unexpected football trick shot caught on camera',
  observed_plays_per_hour: undefined,
  observed_views_per_hour: 0,
  observed_shares_per_hour: 500,
  views_per_hour_proxy: 1000000
};
assert.equal(candidateGrowthEvidence(playGrowthCandidate).tier, 5);
assert.equal(candidateGrowthEvidence(viewGrowthCandidate).tier, 4);
assert.equal(candidateGrowthEvidence(shareGrowthCandidate).tier, 3);
assert.equal(candidateGrowthEvidence(proxyGrowthCandidate).tier, 0);
assert.equal(candidateGrowthEvidence(flatViewWithShares).tier, -3,
  'a measured flat view counter must not be bypassed by shares or cumulative popularity');
assert.deepEqual(
  rankCandidates([
    proxyGrowthCandidate, socialEngagementCandidate, likeGrowthCandidate,
    shareGrowthCandidate, viewGrowthCandidate, playGrowthCandidate, flatViewWithShares
  ]).map(item => item.fileTitle),
  [
    playGrowthCandidate.fileTitle,
    viewGrowthCandidate.fileTitle,
    shareGrowthCandidate.fileTitle,
    likeGrowthCandidate.fileTitle,
    socialEngagementCandidate.fileTitle,
    proxyGrowthCandidate.fileTitle,
    flatViewWithShares.fileTitle
  ],
  'licensed-media ranking must use plays > views > shares > popularity proxy'
);

console.log('QUALITY_RANK_TESTS_PASSED');
