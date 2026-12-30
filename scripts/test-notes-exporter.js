import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PUBLISH_MANIFEST_PATH } from '../src/lib/sync/publish-manifest.js';
import {
  applyNoteStoreMetadataRows,
  buildAttachmentFileIndex,
  buildNoteStoreMetadataQuery,
  findAttachmentFile,
  floorTimestampToSecond,
  normalizePinnedFlag,
  readNoteStoreSignature,
  shouldSkipUnchangedExport
} from './notes/export-macos-notes.mjs';

const exporter = readFileSync(new URL('./notes/export-macos-notes.mjs', import.meta.url), 'utf8');
const publisher = readFileSync(new URL('./notes/publish-macos-notes.mjs', import.meta.url), 'utf8');
const launchAgent = readFileSync(new URL('./notes/manage-launchagent.mjs', import.meta.url), 'utf8');
const setupSync = readFileSync(new URL('./notes/setup-macos-sync.mjs', import.meta.url), 'utf8');

assert.match(
  exporter,
  /ZTYPEUTI1='com\.apple\.notes\.inlinetextattachment\.hashtag'[\s\S]*?COALESCE\(ZMARKEDFORDELETION,\s*0\)=0[\s\S]*?ZNOTE1 IN/,
  'native hashtag export must ignore Apple Notes tombstone rows'
);
assert.match(exporter, /sqlite3', \['-readonly', '-json'/, 'exporter must query NoteStore.sqlite in single read-only JSON mode');
assert.match(exporter, /ZISPINNED/, 'exporter must read pinned state from NoteStore.sqlite');
assert.match(exporter, /folder\.notes\.id\(\)[\s\S]*?folder\.notes\.name\(\)[\s\S]*?folder\.notes\.creationDate\(\)[\s\S]*?folder\.notes\.modificationDate\(\)/, 'JXA phase 1 must batch folder note metadata');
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
assert.match(publisher, /GIT_TERMINAL_PROMPT:\s*'0'/, 'publisher must disable git terminal prompts');
assert.match(publisher, /'rebase', '--abort'/, 'publisher must abort conflicted rebases cleanly');
assert.match(publisher, /rotateLogIfNeeded/, 'publisher must rotate oversized logs');
assert.match(launchAgent, /escapeXml\(process\.execPath\)/, 'LaunchAgent plist must escape process.execPath');
assert.match(launchAgent, /escapeXml\(repoRoot\)/, 'LaunchAgent plist must escape repoRoot');
assert.match(launchAgent, /mkdirSync\(logsDir,\s*\{\s*recursive:\s*true\s*\}\)/, 'LaunchAgent installer must create logsDir before bootstrap');
assert.match(launchAgent, /timeout:/, 'LaunchAgent installer must bound subprocess calls');
assert.match(setupSync, /timeout:/, 'setup-macos-sync must bound subprocess calls');

const contentBuilder = readFileSync(new URL('./notes/build-content-from-export.mjs', import.meta.url), 'utf8');
assert.match(contentBuilder, /slug: !isIndex && fileStem !== slug \? slug : ''/, 'content builder must persist slug in frontmatter when remapping output filenames');
assert.match(contentBuilder, /applyNativeNoteLinks\(/, 'content builder must wire applyNativeNoteLinks during conversion');

// Whole-second timestamp flooring & pinned helper
assert.equal(floorTimestampToSecond('2026-01-02T03:04:05.987Z'), '2026-01-02T03:04:05.000Z');
assert.equal(floorTimestampToSecond(new Date('2026-01-02T03:04:05.001Z')), '2026-01-02T03:04:05.000Z');
assert.equal(floorTimestampToSecond('not-a-date'), '');
assert.equal(normalizePinnedFlag(1), true);
assert.equal(normalizePinnedFlag(true), true);
assert.equal(normalizePinnedFlag(0), false);
assert.equal(normalizePinnedFlag(null), false);

const tempRoot = mkdtempSync(join(tmpdir(), 'moire-notes-exporter-test-'));
try {
  // NoteStore WAL/DB mtime precheck
  const fakeDb = join(tempRoot, 'NoteStore.sqlite');
  const fakeWal = `${fakeDb}-wal`;
  writeFileSync(fakeDb, 'db-v1');
  const sig1 = readNoteStoreSignature(fakeDb);
  assert.ok(sig1 && sig1.walSize === 0);
  const ctx = {
    rootFolder: 'Memoire',
    includeDrafts: false,
    output: join(tempRoot, 'public-notes.json'),
    routesFile: join(tempRoot, 'note-routes.json')
  };
  const savedState = { version: 1, ...ctx, ...sig1 };
  assert.equal(shouldSkipUnchangedExport(savedState, sig1, ctx), true);
  writeFileSync(fakeWal, 'wal-update');
  const sig2 = readNoteStoreSignature(fakeDb);
  assert.equal(shouldSkipUnchangedExport(savedState, sig2, ctx), false, 'WAL change must invalidate skip precheck');

  // Single SQLite read-only JSON metadata query (if sqlite3 binary exists)
  const sqliteCheck = spawnSync('sqlite3', ['--version'], { encoding: 'utf8' });
  if (sqliteCheck.status === 0) {
    const dbPath = join(tempRoot, 'fixture.sqlite');
    const schema = `
      CREATE TABLE ZICCLOUDSYNCINGOBJECT (
        Z_PK INTEGER PRIMARY KEY,
        Z_ENT INTEGER,
        ZNOTE INTEGER,
        ZNOTE1 INTEGER,
        ZMEDIA INTEGER,
        ZTYPEUTI TEXT,
        ZTYPEUTI1 TEXT,
        ZFILENAME TEXT,
        ZTITLE TEXT,
        ZTITLE1 TEXT,
        ZUSERTITLE TEXT,
        ZDISPLAYTEXT TEXT,
        ZALTTEXT TEXT,
        ZIDENTIFIER TEXT,
        ZTOKENCONTENTIDENTIFIER TEXT,
        ZFILESIZE INTEGER,
        ZDURATION REAL,
        ZWIDTH REAL,
        ZHEIGHT REAL,
        ZCREATIONDATE REAL,
        ZMARKEDFORDELETION INTEGER,
        ZPARENTATTACHMENT INTEGER,
        ZPARENTATTACHMENT1 INTEGER,
        ZISPINNED INTEGER
      );
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZIDENTIFIER, ZISPINNED) VALUES (10, 'UUID-NOTE-10', 1);
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZIDENTIFIER, ZISPINNED) VALUES (20, 'UUID-NOTE-20', 0);
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZNOTE1, ZTYPEUTI1, ZALTTEXT, ZMARKEDFORDELETION) VALUES (30, 10, 'com.apple.notes.inlinetextattachment.hashtag', '#Release', 0);
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZNOTE1, ZTYPEUTI1, ZALTTEXT, ZMARKEDFORDELETION) VALUES (31, 10, 'com.apple.notes.inlinetextattachment.hashtag', '#Deleted', 1);
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZNOTE1, ZTYPEUTI1, ZALTTEXT, ZTOKENCONTENTIDENTIFIER, ZMARKEDFORDELETION) VALUES (32, 10, 'com.apple.notes.inlinetextattachment.link', 'Target Note', 'UUID-NOTE-20', 0);
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZNOTE, ZMEDIA, ZTYPEUTI, ZFILENAME, ZTITLE, ZIDENTIFIER, ZMARKEDFORDELETION, ZPARENTATTACHMENT, ZPARENTATTACHMENT1) VALUES (40, 5, 10, 50, 'com.adobe.pdf', 'guide.pdf', 'Guide PDF', 'ATT-40', 0, 0, 0);
      INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZIDENTIFIER, ZFILENAME, ZTYPEUTI, ZFILESIZE) VALUES (50, 'MED-50', 'guide.pdf', 'com.adobe.pdf', 12);
    `;
    execFileSync('sqlite3', [dbPath], { input: schema, encoding: 'utf8' });

    const notesHome = join(tempRoot, 'notes-home');
    const mediaFileDir = join(notesHome, 'Accounts', 'acc1', 'Media', 'MED-50');
    mkdirSync(mediaFileDir, { recursive: true });
    const pdfBytes = Buffer.from('%PDF-1.4\ntest');
    writeFileSync(join(mediaFileDir, 'guide.pdf'), pdfBytes);

    const fileIndex = buildAttachmentFileIndex(join(notesHome, 'Accounts'));
    assert.ok(fileIndex.byMedia instanceof Map, 'attachment index must use Map lookup');
    assert.equal(
      findAttachmentFile(fileIndex, { identifier: 'ATT-40', uti: 'com.adobe.pdf' }, { identifier: 'MED-50', filename: 'guide.pdf' }),
      join(mediaFileDir, 'guide.pdf')
    );

    const query = buildNoteStoreMetadataQuery([10, 20]);
    const rows = JSON.parse(execFileSync('sqlite3', ['-readonly', '-json', dbPath], { input: query, encoding: 'utf8' }));
    const snapshot = {
      root: { name: 'Memoire', notes: [] },
      sections: [{
        name: 'Notes',
        notes: [
          { id: 'x-coredata://abc/ICNote/p10', name: 'Pinned', body: '' },
          { id: 'x-coredata://abc/ICNote/p20', name: 'Target Note', body: '' }
        ]
      }]
    };
    const diagnostics = {
      status: 'ok',
      reasons: [],
      tags: { status: 'not-run', expectedNotes: 2, queryRows: 0, taggedNotes: 0 },
      attachments: { status: 'not-run', expectedRows: 0, queryRows: 0, attached: 0, skippedImages: 0, skippedNonFile: 0, missingFiles: 0, readErrors: 0 }
    };
    const outMedia = join(tempRoot, 'export-media');
    applyNoteStoreMetadataRows(snapshot, rows, notesHome, outMedia, diagnostics);

    const [note10, note20] = snapshot.sections[0].notes;
    assert.equal(note10.pinned, true, 'ZISPINNED=1 must set pinned: true');
    assert.equal(note20.pinned, undefined, 'ZISPINNED=0 must not set pinned');
    assert.equal(note10.uuid, 'uuid-note-10');
    assert.deepEqual(note10.tags, ['Release'], 'tombstoned hashtag must be excluded');
    assert.deepEqual(note10.noteLinks, [{ displayText: 'Target Note', targetIdentifier: 'uuid-note-20' }]);
    assert.equal(note10.attachments.length, 1);
    const expectedPdfMd5 = createHash('md5').update(pdfBytes).digest('hex');
    assert.equal(note10.attachments[0].mediaPath, `media/attachments/${expectedPdfMd5}.pdf`, 'exported attachments must use MD5 filenames');
  }

  // Build content end-to-end tests in isolated temp directories
  const exportDir = join(tempRoot, 'notes-export');
  const exportMediaDir = join(exportDir, 'media');
  const contentDir = join(tempRoot, 'content');
  mkdirSync(exportMediaDir, { recursive: true });
  mkdirSync(join(contentDir, 'media'), { recursive: true });

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  const pngMd5 = createHash('md5').update(pngBytes).digest('hex');
  const pngName = `${pngMd5}.png`;
  writeFileSync(join(exportMediaDir, pngName), pngBytes);
  writeFileSync(join(contentDir, 'media', 'stale-orphan.png'), 'stale');
  writeFileSync(join(contentDir, PUBLISH_MANIFEST_PATH), JSON.stringify({
    version: 1,
    root: 'f'.repeat(64),
    files: [{ path: 'blog/old.md', kind: 'markdown', digest: 'a'.repeat(64) }]
  }));

  const snapshotPath = join(exportDir, 'public-notes.json');
  const snapshotData = {
    root: {
      id: 'x-coredata://mac/ICFolder/p1',
      name: ' Memoire ',
      notes: [{
        id: 'x-coredata://mac/ICNote/p1',
        name: 'index',
        created: '2026-01-01T00:00:00.000Z',
        modified: '2026-01-01T00:00:00.000Z',
        body: '<table><tr><th>menu</th><th>url</th></tr><tr><td>笔记</td><td>/%E7%AC%94%E8%AE%B0/</td></tr></table>'
      }]
    },
    sections: [{
      name: '笔记',
      notes: [
        {
          id: 'x-coredata://mac/ICNote/p100',
          uuid: 'target-uuid-100',
          name: 'Target',
          created: '2026-01-01T00:00:00.000Z',
          modified: '2026-01-01T00:00:00.000Z',
          body: '<div>Hello Target</div>'
        },
        {
          id: 'x-coredata://mac/ICNote/p101',
          uuid: 'source-uuid-101',
          name: 'Code Sample',
          created: '2026-01-01T00:00:00.000Z',
          modified: '2026-01-01T00:00:00.000Z',
          pinned: true,
          noteLinks: [{ displayText: 'Target', targetIdentifier: 'target-uuid-100' }],
          body: [
            '<div>See Target and <tt>&lt;div&gt;</tt></div>',
            '<div><tt>type Box&lt;T&gt; = { value: T };</tt></div>',
            '<table><tr><th>Code</th><th>Desc</th></tr><tr><td><tt>Array&lt;T&gt;</tt></td><td>Target</td></tr></table>',
            `<div><img src="moire-media://media/${pngName}" alt="demo"></div>`
          ].join('')
        }
      ]
    }]
  };
  writeFileSync(snapshotPath, JSON.stringify(snapshotData));

  const builderScript = resolve('scripts/notes/build-content-from-export.mjs');
  execFileSync(process.execPath, [builderScript, '--in', snapshotPath, '--content', contentDir, '--clean', 'true'], { encoding: 'utf8' });

  const builtNote = readFileSync(join(contentDir, '笔记', 'code-sample.md'), 'utf8');
  assert.match(builtNote, /`<div>`/, 'inline code literal <div> must survive stripTags');
  assert.match(builtNote, /```\ntype Box<T> = \{ value: T \};\n```/, 'fenced code block literal <T> must survive stripTags');
  assert.match(builtNote, /`Array<T>`/, 'table cell inline code literal <T> must survive stripTags');
  assert.match(builtNote, /\[Target\]\(\/笔记\/target\/\)/, 'native noteLinks must resolve to internal route');
  assert.match(builtNote, /pinned: yes/, 'pinned: true must emit pinned: yes frontmatter');
  assert.equal(existsSync(join(contentDir, 'media', 'stale-orphan.png')), false, 'stale orphan media must be pruned');

  const manifest1 = JSON.parse(readFileSync(join(contentDir, PUBLISH_MANIFEST_PATH), 'utf8'));
  const expectedRoot = createHash('sha256').update('memoire').digest('hex');
  assert.equal(manifest1.root, expectedRoot, 'rootFingerprint must hash normalizeFolderKey(root.name)');

  const mediaDest = join(contentDir, 'media', pngName);
  const firstMtimeMs = statSync(mediaDest).mtimeMs;
  await new Promise((done) => setTimeout(done, 25));

  // Second clean run with different root.id & casing should reuse normalized rootFingerprint and keep media mtime intact
  snapshotData.root.id = 'iphone-shortcut-root-id';
  snapshotData.root.name = 'MEMOIRE';
  writeFileSync(snapshotPath, JSON.stringify(snapshotData));
  execFileSync(process.execPath, [builderScript, '--in', snapshotPath, '--content', contentDir, '--clean', 'true'], { encoding: 'utf8' });

  const secondMtimeMs = statSync(mediaDest).mtimeMs;
  assert.equal(secondMtimeMs, firstMtimeMs, 'unchanged media file must not be rewritten on incremental --clean build');
  const manifest2 = JSON.parse(readFileSync(join(contentDir, PUBLISH_MANIFEST_PATH), 'utf8'));
  assert.equal(manifest2.root, expectedRoot, 'normalized rootFingerprint must stay identical across Mac and iPhone snapshots');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}

console.log('Notes exporter regression tests passed.');
