'use strict';

const assert = require('node:assert/strict');
const {
  normalizeText,
  classifyPlaylist,
  parseRelativeCreateDate,
  extractPlaylists,
  hasMorePages,
  mergeCandidate,
  createInitialState,
  selectNextCandidate,
  isBlockingPublisherRun,
  isPublisherActiveError,
  isPublicationDueError,
  evaluatePlaylistPublicationWindow,
  ASSIGNMENTS_PER_RUN,
  PUBLICATION_DUE_LEAD_MS,
  STALE_QUEUED_PUBLISHER_RUN_MS
} = require('./filo_playlist_assigner.cjs');

assert.equal(normalizeText('كليپ يوتيوب ۱۲۳'), 'کلیپ یوتیوب 123');
assert.equal(STALE_QUEUED_PUBLISHER_RUN_MS, 2 * 60 * 60 * 1000);
assert.equal(ASSIGNMENTS_PER_RUN, 40, 'backfill processes a larger but still bounded batch per run');
assert.equal(PUBLICATION_DUE_LEAD_MS, 60 * 1000);
assert.equal(isPublisherActiveError(new Error('publisher_active')), true);
assert.equal(isPublisherActiveError(new Error('network_timeout')), false);
assert.equal(isPublicationDueError(new Error('publication_due_window')), true);
assert.equal(isPublicationDueError(new Error('publisher_active')), false);
const publicationPosts = [{ status: 'public_verified', submittedAt: '2026-12-23T20:00:00.000Z' }];
const farFromPublication = evaluatePlaylistPublicationWindow({ nativePosts: publicationPosts, now: Date.parse('2026-12-23T20:30:00.000Z') });
assert.equal(farFromPublication.pause, false, 'playlist work continues well before the next publication slot');
assert.equal(farFromPublication.nextAllowedAt, '2026-12-23T20:40:00.000Z');
const nearPublication = evaluatePlaylistPublicationWindow({ nativePosts: publicationPosts, now: Date.parse('2026-12-23T20:39:30.000Z') });
assert.equal(nearPublication.pause, true, 'playlist work pauses shortly before the next publication slot');
const afterPublication = evaluatePlaylistPublicationWindow({ nativePosts: publicationPosts, now: Date.parse('2026-12-23T20:41:00.000Z') });
assert.equal(afterPublication.pause, false, 'playlist work resumes after the publication window passes');
const publisherCheckAt = Date.parse('2026-12-23T20:00:00.000Z');
assert.equal(isBlockingPublisherRun({ status: 'queued', created_at: '2026-12-23T19:59:00.000Z' }, publisherCheckAt), true,
  'a newly queued native publisher must block playlist writes');
assert.equal(isBlockingPublisherRun({ status: 'queued', created_at: '2026-12-23T17:59:00.000Z' }, publisherCheckAt), false,
  'a queued run older than two hours must not freeze playlist assignment forever');
assert.equal(isBlockingPublisherRun({ status: 'queued', created_at: '2026-12-07T19:14:01.000Z' }, publisherCheckAt), false,
  'the observed stale December 7 queued run is ignored');
assert.equal(isBlockingPublisherRun({ status: 'queued' }, publisherCheckAt), true,
  'queued runs with missing timestamps fail closed');
assert.equal(isBlockingPublisherRun({ status: 'queued', created_at: '2026-12-23T21:00:00.000Z' }, publisherCheckAt), true,
  'future timestamps fail closed');
assert.equal(isBlockingPublisherRun({ status: 'in_progress', created_at: '2026-12-01T00:00:00.000Z' }, publisherCheckAt), true,
  'in-progress publisher jobs always block playlist writes');
assert.equal(isBlockingPublisherRun({ status: 'completed', created_at: '2026-12-23T19:59:00.000Z' }, publisherCheckAt), false);
assert.equal(classifyPlaylist('آهنگ شادمهر عقیلی و اجرای موسیقی'), 'موسیقی');
assert.equal(classifyPlaylist('ساکورا؛ اجرای ساز در دنیای انیمه'), 'موسیقی');
assert.equal(classifyPlaylist('سفر به دنیای نوستالژیک انیمیشن تابالوگا'), 'نوستالژی');
assert.equal(classifyPlaylist('دوربین مخفی و واکنش مردم'), 'دوربین مخفی');
assert.equal(classifyPlaylist('طنز جالب مراسم ازدواج'), 'طنز و سرگرمی');
assert.equal(classifyPlaylist('Freellow قسمت جدید چالش بازی سرگرمی مسابقه'), 'بازی بازی');
assert.equal(
  classifyPlaylist('نیما نوب سگ/قسمت جدید/از خفن ترین بانک سرقت کردیم(جی تی ای وی)/پایان فصل ۳'),
  'بازی بازی',
  'explicit GTA gameplay must outrank the word سگ embedded in a program name'
);
assert.equal(classifyPlaylist('سگ بامزه در حال بازی'), 'حیوانات',
  'ordinary animal content must not be reclassified just because it mentions play');
assert.equal(classifyPlaylist('سرت سلامت پدرم روز پدر مبارک باد'), 'مناسبتی');
assert.equal(classifyPlaylist('سریال زیبای حرمسرای شاه قسمت اول ورژن هوش مصنوعی'), 'فیلم و سریال');
assert.equal(classifyPlaylist('آموزش زمستونی؛ شیرینی آدم برفی درست کن'), 'آموزشی');
assert.equal(classifyPlaylist('کلیپ تبریک روز پدر'), 'مناسبتی');
assert.equal(classifyPlaylist('کنترل نامحسوس پلیس راهور'), 'کنترل نامحسوس');
assert.equal(classifyPlaylist('تعقیب و گریز خودرو در خیابان'), 'تعقیب و گریز');
assert.equal(classifyPlaylist('مسابقه کشتی آزاد'), 'کشتی - کشتی');
assert.equal(classifyPlaylist('گل زیبای فوتبال'), 'ورزشی');
assert.equal(classifyPlaylist('گربه بامزه و بازیگوش'), 'حیوانات');
assert.equal(classifyPlaylist('ترفند کاربردی برای خانه'), 'ترفندهای کاربردی');
assert.equal(classifyPlaylist('هوش مصنوعی و رباتیک'), 'علم و فناوری');
assert.equal(classifyPlaylist('قسمت جدید سریال ایرانی'), 'فیلم و سریال');
assert.equal(classifyPlaylist('کتاب صوتی؛ داستان کوتاه'), 'کتاب صوتی');
assert.equal(classifyPlaylist('مدیریت مالی و پس انداز'), 'مالی - مالی');
assert.equal(classifyPlaylist('قیمت دلار و تورم اقتصادی'), 'اقتصادی');
assert.equal(classifyPlaylist('خبر فوری امروز'), 'اخبار');
assert.equal(classifyPlaylist('دعای روز جمعه'), 'مذهبی');
assert.equal(classifyPlaylist('انتخابات و سیاست'), 'سیاسی');
assert.equal(classifyPlaylist('یک موضوع بی ارتباط و مبهم'), 'متفرقه');

const playlists = extractPlaylists([
  { i: 1733168091823348, t: 'موسیقی', c: 1727630006791571 },
  { i: 1735234440704120, t: 'متفرقه', c: 1727630006791571 }
]);
assert.deepEqual(playlists, [
  { id: '1733168091823348', name: 'موسیقی' },
  { id: '1735234440704120', name: 'متفرقه' }
]);
assert.equal(hasMorePages({ has_more_load: 1 }), true);
assert.equal(hasMorePages({ has_more_load: '0' }), false);

const now = Date.parse('2026-12-23T12:00:00.000Z');
assert.equal(parseRelativeCreateDate('نیم ساعت پیش', now), now - 30 * 60 * 1000);
assert.equal(parseRelativeCreateDate('دیروز', now), now - 24 * 60 * 60 * 1000);

const state = createInitialState(new Date(now).toISOString());
assert.equal(mergeCandidate(state, {
  code: 'AbCdE12',
  title: 'ویدئوی آزمایشی',
  submittedAt: '2026-12-22T11:00:00.000Z',
  source: 'native-ledger'
}), true);
assert.equal(mergeCandidate(state, {
  code: 'AbCdE12',
  description: 'توضیحات تکمیلی',
  source: 'filo-account'
}), false);
assert.equal(state.videos.length, 1);
assert.equal(state.videos[0].description, 'توضیحات تکمیلی');
assert.deepEqual(state.videos[0].sources, ['native-ledger', 'filo-account']);

const sourceReclassificationState = createInitialState(new Date(now).toISOString());
mergeCandidate(sourceReclassificationState, {
  code: 'NimaGTA01',
  title: 'نیما،نوب سگ قسمت جدید چالش بازی سرگرمی مسابقه',
  source: 'filo-account'
});
const assignedAnimal = sourceReclassificationState.videos[0];
assignedAnimal.status = 'assigned';
assignedAnimal.playlistName = 'حیوانات';
mergeCandidate(sourceReclassificationState, {
  code: 'NimaGTA01',
  sourceTitle: 'نیما نوب سگ/قسمت جدید/از خفن ترین بانک سرقت کردیم(جی تی ای وی)/پایان فصل ۳',
  sourceDescription: '',
  source: 'native-ledger'
});
assert.equal(assignedAnimal.sourceTitle.includes('جی تی ای وی'), true);
assert.equal(assignedAnimal.status, 'retry',
  'newly linked source evidence should requeue only a misclassified animal playlist entry');
assert.equal(assignedAnimal.lastError, 'source_metadata_topic_reclassification');
assert.equal(selectNextCandidate(state, now).code, 'AbCdE12');
state.videos[0].status = 'assigned';
assert.equal(selectNextCandidate(state, now), null);

console.log('FILO_PLAYLIST_ASSIGNER_TESTS_PASSED');
