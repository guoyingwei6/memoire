import assert from 'node:assert/strict';
import {
  buildSearchSnippet,
  filterSearchEntries,
  highlightSearchParts
} from '../src/lib/search.js';
import { toListingEntry, toSearchEntries } from '../src/lib/server/content-projection.js';

const options = {
  pinned: false,
  showInMenu: true,
  showInFooter: false,
  showChildren: true,
  showNestedNotes: false,
  showBreadcrumbs: true,
  showNoteNavigation: true,
  showNoteFooter: true,
  showNoteMetadata: true,
  sortBy: 'create',
  layout: 'list',
  previewProps: []
};

const record = (overrides = {}) => ({
  route: '/blog/public-note/',
  title: 'Public Note',
  summary: 'A short summary.',
  created: '2026-07-25T00:00:00.000Z',
  updated: null,
  tags: ['Svelte'],
  kind: 'post',
  parentRoute: '/blog/',
  hidden: false,
  locked: false,
  properties: {},
  options,
  sourcePath: '/content/blog/public-note.md',
  html: '<p>Complete <a href="/source/">HTML body</a>.</p>',
  wordCount: 4,
  readingMinutes: 1,
  ...overrides
});

const publicRecord = record();
const hiddenRecord = record({
  route: '/blog/hidden-note/',
  title: 'Hidden secret',
  hidden: true,
  sourcePath: '/content/blog/_hidden-note.md'
});
const implicitFolder = record({
  route: '/implicit/',
  title: 'Implicit',
  kind: 'section',
  sourcePath: null,
  html: ''
});
const texts = new Map([
  [publicRecord.route, 'Full body text with keyboard navigation.'],
  [hiddenRecord.route, 'Private draft terms must not leak.']
]);

const index = toSearchEntries(
  [publicRecord, hiddenRecord, implicitFolder],
  texts,
  (route) => `/moire${route}`
);
assert.deepEqual(index.map(({ route }) => route), ['/blog/public-note/']);
assert.equal(index[0].text, 'Full body text with keyboard navigation.');
assert.equal(index[0].href, '/moire/blog/public-note/');
assert.equal(JSON.stringify(index).includes('Hidden secret'), false, 'hidden notes must not enter the search index');
assert.equal(JSON.stringify(index).includes('Private draft terms'), false, 'hidden note text must not enter the search index');

const feedEntry = toListingEntry(publicRecord, 'feed');
assert.equal(feedEntry.html, publicRecord.html, 'feed entries must contain complete rendered HTML');
assert.equal(feedEntry.locked, false, 'listing summaries must preserve the lock state');
for (const layout of ['list', 'timeline', 'grid', 'table']) {
  assert.equal('html' in toListingEntry(publicRecord, layout), false, `${layout} entries must remain lightweight summaries`);
}

assert.deepEqual(filterSearchEntries(index, 'public'), index, 'title search must match');
assert.deepEqual(filterSearchEntries(index, 'public'), index, 'cached WeakMap haystack must preserve deepEqual');
assert.deepEqual(Object.keys(index[0]).includes('_haystack'), false, 'entry objects must not be mutated for caching');
assert.deepEqual(filterSearchEntries(index, 'keyboard'), index, 'full-text search must match');
assert.deepEqual(filterSearchEntries(index, '#svelte'), index, 'hash-prefixed tag search must match');
assert.deepEqual(filterSearchEntries(index, 'public keyboard'), index, 'every query term may match a different field');
assert.deepEqual(filterSearchEntries(index, ''), [], 'an empty query must not render every note');
assert.deepEqual(filterSearchEntries(index, 'missing'), [], 'a missing query must return no results');

// Multi-term snippet must only return summary when EVERY query term is in summary.
const multiTermEntry = {
  summary: 'Alpha overview only.',
  text: 'Intro words before alpha and omega details appear together inside the body text.'
};
assert.equal(
  buildSearchSnippet(multiTermEntry, 'alpha overview'),
  'Alpha overview only.',
  'summary should be returned when all query terms appear in summary'
);
assert.equal(
  buildSearchSnippet(multiTermEntry, 'alpha omega'),
  multiTermEntry.text,
  'body snippet must be used when summary misses one of the query terms'
);
const longMultiTermEntry = {
  summary: 'Alpha short summary.',
  text: `${'prefix '.repeat(12)}alpha intro and omega details${' suffix'.repeat(12)}`
};
const multiSnippet = buildSearchSnippet(longMultiTermEntry, 'alpha omega', 60);
assert.match(multiSnippet, /omega/, 'multi-term snippet must fall back to body containing missing term');
assert.notEqual(multiSnippet, longMultiTermEntry.summary, 'partial summary match must not hide body context');

// Surrogate-pair-safe slicing must never produce lone surrogates around emojis.
const emojiPrefix = 'a'.repeat(30) + '😀';
const emojiSuffix = '🚀' + 'b'.repeat(30);
const emojiEntry = {
  summary: '',
  text: `${emojiPrefix}${'x'.repeat(24)}TARGET${'y'.repeat(24)}${emojiSuffix}`
};
const emojiSnippet = buildSearchSnippet(emojiEntry, 'target', 56);
assert.equal(
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(emojiSnippet),
  false,
  'snippet slicing must not split UTF-16 surrogate pairs'
);
for (let offset = 0; offset < 6; offset += 1) {
  const padded = {
    summary: '',
    text: `${'p'.repeat(offset)}😀😀😀${'q'.repeat(22)}TARGET${'r'.repeat(22)}🚀🎉✨${'s'.repeat(offset)}`
  };
  const sliced = buildSearchSnippet(padded, 'target', 54);
  assert.equal(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(sliced),
    false,
    `emoji boundary offset ${offset} must not emit lone surrogates`
  );
  assert.equal(sliced.includes('\uFFFD'), false, `emoji boundary offset ${offset} must not emit replacement char`);
}

// highlightSearchParts escaping & matching.
assert.deepEqual(
  highlightSearchParts('Learn C++ (v2.0) with Svelte', 'c++ (v2.0)'),
  [
    { text: 'Learn ', match: false },
    { text: 'C++', match: true },
    { text: ' ', match: false },
    { text: '(v2.0)', match: true },
    { text: ' with Svelte', match: false }
  ],
  'highlightSearchParts must escape regex metacharacters and match case-insensitively'
);
assert.deepEqual(
  highlightSearchParts('Plain text', ''),
  [{ text: 'Plain text', match: false }],
  'highlightSearchParts must return unhighlighted text for empty query'
);
assert.deepEqual(
  highlightSearchParts('<script>alert(1)</script>', 'script'),
  [
    { text: '<', match: false },
    { text: 'script', match: true },
    { text: '>alert(1)</', match: false },
    { text: 'script', match: true },
    { text: '>', match: false }
  ],
  'highlightSearchParts must preserve raw characters for safe text rendering'
);
assert.deepEqual(highlightSearchParts('', 'query'), [], 'empty text returns empty segments');

console.log('Search-index and feed-projection tests passed.');
