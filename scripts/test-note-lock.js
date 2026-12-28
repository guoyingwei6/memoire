import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNoteConfiguration } from '../src/lib/config/index-note.js';
import { decryptNote, encryptNoteHtml } from '../src/lib/note-lock.js';

const english = parseNoteConfiguration(`| name | value |
| --- | --- |
| password | s3cret |

Visible body.`);
assert.equal(english.properties.password, 's3cret');
assert.equal(english.cleanedMarkdown, 'Visible body.');

const chinese = parseNoteConfiguration(`| name | value |
| --- | --- |
| 密码 | 中文密码 |

正文`);
assert.equal(chinese.properties['密码'], '中文密码');

const lockedMarker = parseNoteConfiguration(`| name | value |
| --- | --- |
| locked | yes |

Body`);
assert.equal(lockedMarker.properties.locked, 'yes');

const formattedPassword = parseNoteConfiguration(`| name | value |
| --- | --- |
| password | **bold** \`code\` [link](x) &amp; more |

Body`);
assert.equal(formattedPassword.properties.password, '**bold** `code` [link](x) & more');

assert.throws(() => parseNoteConfiguration(`| name | value |
| --- | --- |
| password |   |
`), /empty password value/);

const payload = await encryptNoteHtml('<p>secret html</p>', 'correct horse battery staple');
assert.equal(payload.v, 1);
assert.equal(payload.alg, 'AES-256-GCM');
assert.equal(payload.kdf, 'PBKDF2-SHA256');
assert.equal(await decryptNote(payload, 'correct horse battery staple'), '<p>secret html</p>');
await assert.rejects(decryptNote(payload, 'wrong password'));

const contentSource = readFileSync(new URL('../src/lib/server/content.ts', import.meta.url), 'utf8');
assert.match(
  contentSource,
  /if \(publicProperties\.aliases\)\s*\{\s*aliasPropertyByRoute\.set\(draft\.route, publicProperties\.aliases\);/,
  'aliases must be captured before locked properties are stripped'
);
assert.match(
  contentSource,
  /buildAliasEntries\(\s*records\.map\(/,
  'alias generation must read captured aliases even when locked records expose empty properties'
);
assert.match(
  contentSource,
  /if \(sawTrue && sawFalse\)\s*\{\s*throw new Error\(`Conflicting lock markers[\s\S]*for \(const name of LOCK_PROPERTY_NAMES\)/,
  'conflicting lock markers must fail closed even when a password row is present'
);
assert.match(
  contentSource,
  /noteConfiguration\.properties\.slug \|\| metadata\.slug \|\| undefined/,
  'frontmatter slug fallback must preserve routes when build-content remaps filenames'
);

console.log('Note lock tests passed.');
