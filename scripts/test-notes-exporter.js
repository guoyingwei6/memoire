import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const exporter = readFileSync(new URL('./notes/export-macos-notes.mjs', import.meta.url), 'utf8');
const publisher = readFileSync(new URL('./notes/publish-macos-notes.mjs', import.meta.url), 'utf8');

assert.match(
  exporter,
  /ZTYPEUTI1='com\.apple\.notes\.inlinetextattachment\.hashtag'[\s\S]*?COALESCE\(ZMARKEDFORDELETION,\s*0\)=0[\s\S]*?ZNOTE1 IN/,
  'native hashtag export must ignore Apple Notes tombstone rows'
);
assert.match(exporter, /exportDiagnostics/, 'native export must expose health diagnostics');
assert.match(exporter, /buildAttachmentFileIndex/, 'attachment lookup must build one filesystem index per export');
assert.doesNotMatch(exporter, /findFirstFile\(/, 'attachment lookup must not rescan Notes Accounts for every attachment');
assert.match(exporter, /includeDrafts \|\| !isDraftName\(folder\.name\(\)\)/, 'draft folders must be skipped unless includeDrafts is enabled');
assert.match(exporter, /extension === 'svg'/, 'SVG attachments must be excluded from export');
assert.match(publisher, /diff', '--cached', '--name-only'/, 'publisher must inspect the index before committing');
assert.match(publisher, /git', \['add', '-A', '--', \.\.\.existingPublishPaths\]/, 'publisher must stage only export paths');
assert.match(publisher, /max-drop-ratio|MOIRE_NOTES_MAX_DROP_RATIO/, 'publisher must compare snapshot health metrics');
assert.match(publisher, /textHasLockConfig\(htmlToPlainLines\(note\.body\)/, 'publisher must scan HTML-wrapped Markdown pipe lock tables');
assert.match(publisher, /response\.status === 404/, 'publisher must allow unauthenticated 404 for private repos while failing closed on other errors');
assert.match(publisher, /AbortSignal\.timeout\(5000\)/, 'publisher must bound GitHub visibility checks with a 5s timeout');
assert.match(publisher, /ghRes\.stdout\.trim\(\)/, 'publisher must check gh api visibility before unauthenticated fetch');

const contentBuilder = readFileSync(new URL('./notes/build-content-from-export.mjs', import.meta.url), 'utf8');
assert.match(contentBuilder, /slug: !isIndex && fileStem !== slug \? slug : ''/, 'content builder must persist slug in frontmatter when remapping output filenames');

console.log('Notes exporter regression tests passed.');
