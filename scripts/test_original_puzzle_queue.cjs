'use strict';

const assert = require('node:assert/strict');
const {
  bank,
  validateOriginalPuzzleBank,
  isPermanentlyExcludedPuzzle,
  selectNextOriginalPuzzleCandidate,
  countAvailableOriginalPuzzles,
  buildFiloPublicationCandidates
} = require('./original_puzzle_queue.cjs');

const validation = validateOriginalPuzzleBank();
assert.equal(validation.ok, true, JSON.stringify(validation.errors));
assert.equal(validation.total, 48, 'The ready original content bank should contain 48 distinct items');
assert.equal(countAvailableOriginalPuzzles(), 47,
  'the inventory excludes the permanently disabled puzzle');
const usedPuzzles = bank.puzzles.filter(puzzle => !isPermanentlyExcludedPuzzle(puzzle)).slice(0, 7);
assert.equal(countAvailableOriginalPuzzles({
  state: { posts: [{ puzzleId: 'upside_six_24' }, ...usedPuzzles.map(puzzle => ({ puzzleId: puzzle.id }))] }
}), 40,
  'the reserve count reflects unique unused original items after the publication ledger');

const permanentlyBlockedPuzzle = bank.puzzles.find(puzzle => puzzle.id === 'upside_six_24');
assert.ok(permanentlyBlockedPuzzle);
assert.equal(permanentlyBlockedPuzzle.enabled, false);
assert.equal(isPermanentlyExcludedPuzzle(permanentlyBlockedPuzzle), true);
assert.equal(
  isPermanentlyExcludedPuzzle({
    id: 'paraphrased-number-flip',
    title: 'یک سؤال عددی',
    question: 'چه رقمی را اگر برعکس کنیم به عدد بزرگ‌تری تبدیل می‌شود؟',
    topic: 'معمای دیداری'
  }),
  true,
  'number-reversal variants must remain excluded even when the wording changes'
);
assert.equal(
  isPermanentlyExcludedPuzzle({
    id: 'ordinary-science-question',
    title: 'داغ‌ترین سیاره کدام است؟',
    question: 'کدام سیاره در منظومه شمسی داغ‌ترین است؟',
    topic: 'دانستنی علمی'
  }),
  false
);
assert.equal(
  selectNextOriginalPuzzleCandidate({ puzzles: [permanentlyBlockedPuzzle], state: {} }),
  null,
  'a permanently excluded puzzle must never enter the original fallback queue'
);

const first = selectNextOriginalPuzzleCandidate({
  state: {},
  now: Date.parse('2026-12-06T14:00:00Z')
});
assert.ok(first);
assert.equal(first.contentOrigin, 'original_goushibaaz');
assert.equal(first.sourceType, 'original_goushibaaz');
assert.equal(first.puzzleId, bank.puzzles[0].id);
assert.equal(first.options.length, 3);

const second = selectNextOriginalPuzzleCandidate({
  puzzles: bank.puzzles.slice(0, 2),
  state: {
    posts: [{
      puzzleId: first.puzzleId,
      sourcePage: first.sourcePage,
      topic: first.topic,
      status: 'published'
    }]
  },
  now: Date.parse('2026-12-06T14:05:00Z')
});
assert.ok(second);
assert.notEqual(second.puzzleId, first.puzzleId, 'A ledgered puzzle must never be selected again');

const pendingIsConsumed = selectNextOriginalPuzzleCandidate({
  state: {
    posts: [
      { puzzleId: first.puzzleId, sourcePage: first.sourcePage, topic: first.topic, status: 'submitted_pending_approval' },
      { puzzleId: second.puzzleId, sourcePage: second.sourcePage, topic: second.topic, status: 'submit_started' }
    ]
  }
});
assert.ok(pendingIsConsumed);
assert.notEqual(pendingIsConsumed.puzzleId, first.puzzleId);
assert.notEqual(pendingIsConsumed.puzzleId, second.puzzleId);

const exhausted = selectNextOriginalPuzzleCandidate({
  puzzles: bank.puzzles.slice(0, 2),
  state: { posts: [first, second] }
});
assert.equal(exhausted, null, 'The queue must report empty rather than rotate into duplicate content');


const external = Array.from({ length: 10 }, (_, index) => ({ id: 'external-' + index }));
const original = { contentOrigin: 'original_goushibaaz', puzzleId: 'backup-01' };

assert.deepEqual(
  buildFiloPublicationCandidates({ rankedCandidates: external, originalBackupCandidate: original }),
  external.slice(0, 8),
  'the original puzzle bank must stay out of the publication queue unless explicitly enabled'
);
assert.deepEqual(
  buildFiloPublicationCandidates({
    rankedCandidates: external,
    originalBackupCandidate: original,
    originalFallbackEnabled: false,
    originalContentOnly: true
  }),
  [],
  'ORIGINAL_CONTENT_ONLY must not bypass the explicit original fallback switch'
);
assert.deepEqual(
  buildFiloPublicationCandidates({
    rankedCandidates: external,
    originalBackupCandidate: original,
    originalFallbackEnabled: true
  }),
  [...external.slice(0, 8), original],
  'an explicitly enabled fallback is appended after the ranked external candidates'
);
assert.deepEqual(
  buildFiloPublicationCandidates({
    rankedCandidates: external,
    originalBackupCandidate: original,
    originalFallbackEnabled: true,
    originalContentOnly: true
  }),
  [original],
  'explicit original-only mode must select only the original item'
);
assert.deepEqual(
  buildFiloPublicationCandidates({
    rankedCandidates: external,
    originalBackupCandidate: null,
    originalFallbackEnabled: true
  }),
  external.slice(0, 8),
  'a missing original backup must not affect eligible external candidates'
);

console.log('ORIGINAL_PUZZLE_QUEUE_TESTS_OK', JSON.stringify({
  total: validation.total,
  first: first.puzzleId,
  second: second.puzzleId
}));
