import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNoteConfiguration } from '../src/lib/config/index-note.js';
import { decryptNote, decryptNoteEnvelope, encryptNoteHtml } from '../src/lib/note-lock.js';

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
assert.deepEqual(
  await decryptNoteEnvelope(payload, 'correct horse battery staple'),
  { html: '<p>secret html</p>' },
  'legacy raw HTML payloads should decrypt cleanly via decryptNoteEnvelope'
);
await assert.rejects(decryptNote(payload, 'wrong password'));

const randomPayload2 = await encryptNoteHtml('<p>secret html</p>', 'correct horse battery staple');
assert.notEqual(randomPayload2.salt, payload.salt, 'default encryption must use random salt');
assert.notEqual(randomPayload2.iv, payload.iv, 'default encryption must use random IV');

const envelopeInput = JSON.stringify({
  html: '<p>envelope</p>',
  wordCount: 42,
  readingMinutes: 2,
  imageCount: 3,
  tags: ['notes', 'private']
});
const det1 = await encryptNoteHtml(envelopeInput, 'pw-test', { deterministicSeed: '/blog/secret/' });
const det2 = await encryptNoteHtml(envelopeInput, 'pw-test', { deterministicSeed: '/blog/secret/' });
assert.deepEqual(det1, det2, 'deterministicSeed encryption must produce identical payloads');
assert.notEqual(det1, det2, 'cached payload must return a fresh copy');
assert.equal(await decryptNote(det1, 'pw-test'), '<p>envelope</p>');
assert.deepEqual(await decryptNoteEnvelope(det1, 'pw-test'), {
  html: '<p>envelope</p>',
  wordCount: 42,
  readingMinutes: 2,
  imageCount: 3,
  tags: ['notes', 'private']
});

for (const badIter of [0, 99_999, 2_000_001, 100_000.5, '310000']) {
  await assert.rejects(
    decryptNoteEnvelope({ ...payload, iter: badIter }, 'correct horse battery staple'),
    /Invalid PBKDF2 iteration count/,
    `invalid iter ${badIter} must be rejected`
  );
}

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
