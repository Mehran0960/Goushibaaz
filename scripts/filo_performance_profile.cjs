'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TOPICS = {
  comedy: ['طنز', 'خنده', 'کمدی', 'شوخی', 'پرنک', 'funny', 'comedy'],
  music: ['آهنگ', 'موزیک', 'خواننده', 'ترانه', 'موسیقی', 'ریمیکس', 'افشین', 'music', 'song'],
  animation: ['انیمیشن', 'کارتون', 'انیمه', 'باب اسفنجی', 'spongebob', 'anime', 'cartoon'],
  cooking: ['آشپزی', 'غذا', 'دستور پخت', 'آشپز', 'cooking', 'recipe'],
  animals: ['حیوان', 'گربه', 'سگ', 'پرنده', 'حیات وحش', 'cat', 'dog', 'animal'],
  sport: ['فوتبال', 'ورزش', 'کشتی', 'بسکتبال', 'والیبال', 'football', 'sport'],
  howto: ['آموزش', 'ترفند', 'چطور', 'روش', 'ساخت', 'نصب', 'آموزشی', 'tutorial', 'how to'],
  art: ['نقاشی', 'هنر', 'خطاطی', 'سنتور', 'دف', 'دست ساز', 'drawing', 'art']
};

function classifyTopic(title) {
  const text = String(title || '').normalize('NFKC').toLocaleLowerCase('fa-IR');
  const matches = Object.entries(TOPICS)
    .map(([topic, terms]) => ({ topic, hits: terms.filter(term => text.includes(term)).length }))
    .filter(item => item.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  return matches.length ? matches[0].topic : 'other';
}

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function videoEvidence(video) {
  const snapshots = Array.isArray(video.snapshots) ? video.snapshots : [];
  // JSON-LD WatchAction is a metadata fallback, not a verified public visit counter.
  // Never let it influence learned topic performance until the platform exposes a reliable counter.
  const usable = snapshots.filter(s => s && Number.isFinite(Date.parse(s.checkedAt)) &&
    validNumber(s.primaryCount) && s.counterSource === 'displayed_visit');
  if (usable.length < 2) return null;
  const latest = usable[usable.length - 1];
  let prior = null;
  for (let i = usable.length - 2; i >= 0; i--) {
    if (usable[i].counterSource === latest.counterSource) { prior = usable[i]; break; }
  }
  if (!prior) return null;
  const elapsedHours = (Date.parse(latest.checkedAt) - Date.parse(prior.checkedAt)) / 3600000;
  const delta = latest.primaryCount - prior.primaryCount;
  if (!(elapsedHours > 0) || delta < 0) return null;
  const viewsPerHour = delta / elapsedHours;
  const engagement = ['likes', 'comments', 'shares'].every(k =>
    validNumber(prior[k]) && validNumber(latest[k])) ? {
      likesPerThousand: Math.max(0, latest.likes - prior.likes) / Math.max(1, delta) * 1000,
      commentsPerThousand: Math.max(0, latest.comments - prior.comments) / Math.max(1, delta) * 1000,
      sharesPerThousand: Math.max(0, latest.shares - prior.shares) / Math.max(1, delta) * 1000
    } : null;
  return { viewsPerHour, elapsedHours, delta, engagement, counterSource: latest.counterSource };
}

function buildProfile(state, now = new Date()) {
  const videos = Array.isArray(state.trackedVideos) ? state.trackedVideos : [];
  const groups = {};
  let measuredVideos = 0;
  for (const video of videos) {
    const evidence = videoEvidence(video);
    if (!evidence) continue;
    measuredVideos++;
    const topic = classifyTopic(video.title);
    (groups[topic] ||= []).push({ videoCode: video.videoCode, ...evidence });
  }
  const topics = {};
  for (const [topic, samples] of Object.entries(groups)) {
    const rates = samples.map(x => x.viewsPerHour).sort((a, b) => a - b);
    const median = rates.length % 2 ? rates[(rates.length - 1) / 2]
      : (rates[rates.length / 2 - 1] + rates[rates.length / 2]) / 2;
    const engagementSamples = samples.filter(x => x.engagement);
    const average = key => engagementSamples.length
      ? engagementSamples.reduce((sum, x) => sum + x.engagement[key], 0) / engagementSamples.length : null;
    topics[topic] = {
      sampleCount: samples.length,
      medianViewsPerHour: Number(median.toFixed(3)),
      averageLikesPerThousand: average('likesPerThousand'),
      averageCommentsPerThousand: average('commentsPerThousand'),
      averageSharesPerThousand: average('sharesPerThousand'),
      confidence: samples.length >= 8 ? 'high' : samples.length >= 3 ? 'medium' : 'low',
      eligibleForRanking: samples.length >= 3
    };
  }
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    source: 'public Filo snapshots only; same-counter-source comparisons',
    summary: { trackedVideos: videos.length, measuredVideos, topicCount: Object.keys(topics).length },
    topics,
    safeguards: {
      minimumSamplesForRanking: 3,
      acceptedCounterSource: 'displayed_visit',
      structuredWatchActionExcluded: true,
      noMixedCounterSources: true,
      negativeCounterDeltasExcluded: true,
      lowSampleTopicsDoNotInfluenceRanking: true,
      metricsAreNotUniqueViewersOrWatchTime: true
    }
  };
}

function main() {
  const input = path.join(ROOT, 'state', 'filo-view-metrics.json');
  const output = path.join(ROOT, 'state', 'filo-performance-profile.json');
  const state = JSON.parse(fs.readFileSync(input, 'utf8'));
  const profile = buildProfile(state);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(profile, null, 2) + '\n', 'utf8');
  console.log('FILO_PERFORMANCE_PROFILE ' + JSON.stringify(profile.summary));
}

if (require.main === module) main();
module.exports = { TOPICS, classifyTopic, videoEvidence, buildProfile };
