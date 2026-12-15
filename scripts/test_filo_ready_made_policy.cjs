'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publisher = fs.readFileSync(path.join(__dirname, 'filo_publish_cc0.cjs'), 'utf8');

assert.doesNotMatch(
  publisher,
  /original_puzzle_queue|original_puzzle_video|original_goushibaaz|original-puzzle-bank|FILO_ORIGINAL_CONTENT_READY|ORIGINAL_PUZZLE_FALLBACK_ENABLED/,
  'the external publisher must not load, build, or submit project-generated puzzle content'
);
assert.match(
  publisher,
  /const publicationCandidates = candidates\.slice\(0, 8\);/,
  'only ranked, discovered third-party candidates may enter the external publication queue'
);
assert.match(publisher, /ready_made_only: true/);
assert.match(publisher, /in_house_content_publication_enabled: false/);

console.log('FILO_READY_MADE_ONLY_POLICY_OK');
