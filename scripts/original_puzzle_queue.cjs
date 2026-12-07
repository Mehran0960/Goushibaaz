'use strict';

const bank = require('../content/original-puzzle-bank.json');
const { validateFiloTitleForSubmit } = require('./editorial_content.cjs');

const ORIGINAL_SOURCE_ROOT =
  'https://github.com/Mehran0960/Goushibaaz/blob/main/content/original-puzzle-bank.json#';

const PERMANENTLY_EXCLUDED_PUZZLE_IDS = new Set(
  (Array.isArray(bank.permanently_excluded_puzzle_ids)
    ? bank.permanently_excluded_puzzle_ids
    : [])
    .map(value => String(value || '').trim())
    .filter(Boolean)
);

const PERMANENTLY_EXCLUDED_PUZZLE_PATTERNS = [
  /(?:عدد|رقم)[\s\S]{0,80}(?:وارونه|برعکس|معکوس|چرخش|بچرخان|سر\s*و\s*ته)|(?:وارونه|برعکس|معکوس|چرخش|بچرخان|سر\s*و\s*ته)[\s\S]{0,80}(?:عدد|رقم)/u,
  /(?:number|digit)[\s\S]{0,80}(?:reverse|invert|rotate)|(?:reverse|invert|rotate)[\s\S]{0,80}(?:number|digit)/iu
];

function isPermanentlyExcludedPuzzle(puzzle) {
  if (!puzzle || typeof puzzle !== 'object') return false;
  const id = String(puzzle.id || '').trim();
  if (puzzle.enabled === false || PERMANENTLY_EXCLUDED_PUZZLE_IDS.has(id)) return true;
  const searchableText = [puzzle.title, puzzle.question, puzzle.topic]
    .map(value => String(value || ''))
    .join(' ')
    .normalize('NFKC')
    .replace(/[\u200c\u200e\u200f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase('fa');
  return PERMANENTLY_EXCLUDED_PUZZLE_PATTERNS.some(pattern => pattern.test(searchableText));
}

function validateOriginalPuzzle(puzzle) {
  if (!puzzle || typeof puzzle !== 'object') return { ok: false, reason: 'puzzle_not_object' };
  const id = String(puzzle.id || '').trim();
  const title = String(puzzle.title || '').trim();
  const question = String(puzzle.question || '').trim();
  const explanation = String(puzzle.explanation || '').trim();
  const options = Array.isArray(puzzle.options) ? puzzle.options.map(x => String(x || '').trim()) : [];
  if (!id) return { ok: false, reason: 'puzzle_id_missing' };
  const titleValidation = validateFiloTitleForSubmit(title);
  if (!titleValidation.ok) return { ok: false, reason: 'puzzle_title_' + titleValidation.reason };
  if (question.length < 12 || question.length > 240) return { ok: false, reason: 'puzzle_question_length_invalid' };
  if (explanation.length < 20 || explanation.length > 500) return { ok: false, reason: 'puzzle_explanation_length_invalid' };
  if (options.length !== 3 || options.some(option => !option) || new Set(options).size !== 3) {
    return { ok: false, reason: 'puzzle_options_invalid' };
  }
  if (!Number.isInteger(puzzle.answerIndex) || puzzle.answerIndex < 0 || puzzle.answerIndex >= options.length) {
    return { ok: false, reason: 'puzzle_answer_index_invalid' };
  }
  if (!String(puzzle.topic || '').trim()) return { ok: false, reason: 'puzzle_topic_missing' };
  return { ok: true, reason: null, title: titleValidation.title };
}

function validateOriginalPuzzleBank(puzzles = bank.puzzles) {
  const list = Array.isArray(puzzles) ? puzzles : [];
  const ids = new Set();
  const questions = new Set();
  const errors = [];
  for (const puzzle of list) {
    const validation = validateOriginalPuzzle(puzzle);
    const id = String(puzzle && puzzle.id || '');
    const question = String(puzzle && puzzle.question || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('fa');
    if (!validation.ok) errors.push({ id, reason: validation.reason });
    if (ids.has(id)) errors.push({ id, reason: 'puzzle_id_duplicate' });
    if (question && questions.has(question)) errors.push({ id, reason: 'puzzle_question_duplicate' });
    ids.add(id);
    if (question) questions.add(question);
  }
  return {
    ok: errors.length === 0 && list.length > 0,
    total: list.length,
    valid: Math.max(0, list.length - errors.length),
    errors
  };
}

function availableOriginalPuzzles({ state = {}, puzzles = bank.puzzles } = {}) {
  const validation = validateOriginalPuzzleBank(puzzles);
  if (!validation.ok) {
    throw new Error('original_puzzle_bank_invalid:' + JSON.stringify(validation.errors.slice(0, 8)));
  }

  const posts = Array.isArray(state.posts) ? state.posts : [];
  const usedIds = new Set(posts.map(post => String(post && post.puzzleId || '')).filter(Boolean));
  const usedSources = new Set(posts.map(post => String(post && post.sourcePage || '')).filter(Boolean));
  const usedTopicCounts = new Map();
  for (const post of posts) {
    if (!post || !post.puzzleId) continue;
    const topic = String(post.topic || '').trim();
    if (topic) usedTopicCounts.set(topic, (usedTopicCounts.get(topic) || 0) + 1);
  }

  return puzzles
    .filter(puzzle => {
      const sourcePage = ORIGINAL_SOURCE_ROOT + encodeURIComponent(puzzle.id);
      return !isPermanentlyExcludedPuzzle(puzzle) &&
        !usedIds.has(puzzle.id) &&
        !usedSources.has(sourcePage);
    })
    .slice()
    .sort((a, b) =>
      (usedTopicCounts.get(a.topic) || 0) - (usedTopicCounts.get(b.topic) || 0)
    );
}

function countAvailableOriginalPuzzles({ state = {}, puzzles = bank.puzzles } = {}) {
  return availableOriginalPuzzles({ state, puzzles }).length;
}

function selectNextOriginalPuzzleCandidate({ state = {}, puzzles = bank.puzzles, now = Date.now() } = {}) {
  const selected = availableOriginalPuzzles({ state, puzzles })[0];
  if (!selected) return null;

  const checkedAt = new Date(Number.isFinite(Number(now)) ? Number(now) : Date.now()).toISOString();
  const sourcePage = ORIGINAL_SOURCE_ROOT + encodeURIComponent(selected.id);
  return {
    sourceType: 'original_goushibaaz',
    contentOrigin: 'original_goushibaaz',
    sourcePage,
    fileUrl: 'original://' + encodeURIComponent(selected.id),
    mime: 'video/webm',
    size: null,
    durationSeconds: null,
    publishedAt: checkedAt,
    fileTitle: selected.title,
    sourceTitle: selected.title,
    title: selected.title,
    description: selected.explanation,
    descriptionText: '',
    author: 'Goushibaaz editorial team',
    authorUrl: 'https://github.com/Mehran0960/Goushibaaz',
    licenseName: 'Original Goushibaaz — in-house content',
    licenseUrl: 'https://github.com/Mehran0960/Goushibaaz',
    licenseType: 'original_goushibaaz',
    sourceVerticalScore: 3,
    contentLocaleScore: 100,
    editorialTopic: selected.topic,
    editorialScore: 100,
    topic: selected.topic,
    options: selected.options.slice(),
    answerIndex: selected.answerIndex,
    explanation: selected.explanation,
    puzzleId: selected.id,
    puzzle: selected,
    coverSeekSeconds: 3
  };
}

function buildFiloPublicationCandidates({
  rankedCandidates = [],
  originalBackupCandidate = null,
  originalFallbackEnabled = false,
  originalContentOnly = false
} = {}) {
  const externalCandidates = Array.isArray(rankedCandidates)
    ? rankedCandidates.slice(0, 8)
    : [];
  if (!originalFallbackEnabled) return originalContentOnly ? [] : externalCandidates;
  if (originalContentOnly) return originalBackupCandidate ? [originalBackupCandidate] : [];
  return originalBackupCandidate
    ? [...externalCandidates, originalBackupCandidate]
    : externalCandidates;
}

module.exports = {
  bank,
  ORIGINAL_SOURCE_ROOT,
  validateOriginalPuzzle,
  validateOriginalPuzzleBank,
  isPermanentlyExcludedPuzzle,
  PERMANENTLY_EXCLUDED_PUZZLE_IDS,
  availableOriginalPuzzles,
  countAvailableOriginalPuzzles,
  selectNextOriginalPuzzleCandidate,
  buildFiloPublicationCandidates
};
