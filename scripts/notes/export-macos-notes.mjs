#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractAllowedSectionSlugs, normalizeFolderKey } from '../../src/lib/sync/index-allowlist.js';

const jxaPhase1 = String.raw`
function isDraftName(name) {
  return String(name || "").trim().indexOf("_") === 0;
}

function floorIsoSecond(value) {
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  if (!isFinite(ms)) return "";
  return new Date(Math.floor(ms / 1000) * 1000).toISOString();
}

function run(argv) {
  const rootName = argv[0];
  const includeDrafts = argv[1] === "true";
  const includeExportedAt = argv[2] === "true";
  const Notes = Application("Notes");
  const matches = Notes.folders.whose({ name: rootName })();
  if (matches.length !== 1) {
    throw new Error("Expected exactly one Apple Notes folder named " + rootName + ", found " + matches.length);
  }

  const root = matches[0];
  const rootIds = root.notes.id();
  const rootNames = root.notes.name();
  const rootCreated = root.notes.creationDate();
  const rootModified = root.notes.modificationDate();
  const rootIndexEntries = [];
  for (let i = 0; i < rootIds.length; i += 1) {
    const name = String(rootNames[i] || "").trim();
    if (name.toLowerCase() === "index") {
      rootIndexEntries.push({
        name: rootNames[i],
        id: rootIds[i],
        created: floorIsoSecond(rootCreated[i]),
        modified: floorIsoSecond(rootModified[i])
      });
    }
  }
  if (rootIndexEntries.length !== 1) {
    throw new Error("Expected exactly one root index note in " + rootName + ", found " + rootIndexEntries.length);
  }
  const rootMeta = rootIndexEntries[0];
  try {
    rootMeta.body = String(root.notes.byId(rootMeta.id).body());
  } catch (_error) {
    const rootMatches = root.notes.whose({ id: rootMeta.id })();
    if (rootMatches.length !== 1) {
      throw new Error("Expected exactly one Apple Note for root index id " + rootMeta.id + ", found " + rootMatches.length);
    }
    rootMeta.body = String(rootMatches[0].body());
  }

  const sections = root.folders().filter(function(folder) {
    return includeDrafts || !isDraftName(folder.name());
  }).map(function(folder) {
    const noteIds = folder.notes.id();
    const noteNames = folder.notes.name();
    const noteCreated = folder.notes.creationDate();
    const noteModified = folder.notes.modificationDate();
    const notes = [];
    for (let i = 0; i < noteIds.length; i += 1) {
      const name = noteNames[i];
      if (!includeDrafts && isDraftName(name)) continue;
      notes.push({
        name: name,
        id: noteIds[i],
        created: floorIsoSecond(noteCreated[i]),
        modified: floorIsoSecond(noteModified[i])
      });
    }
    return {
      name: folder.name(),
      id: folder.id(),
      notes: notes
    };
  });

  const snapshot = {
    exporter: "jxa-notes-app",
    includeDrafts: includeDrafts,
    root: {
      name: root.name(),
      id: root.id(),
      notes: [rootMeta]
    },
    sections: sections
  };
  if (includeExportedAt) {
    snapshot.exportedAt = floorIsoSecond(new Date());
  }
  return JSON.stringify(snapshot);
}
`;

const jxaPhase2 = String.raw`
function run(argv) {
  const targetIds = JSON.parse(argv[0]);
  const Notes = Application("Notes");
  const notesById = {};
  const bodies = {};
  for (let i = 0; i < targetIds.length; i += 1) {
    const id = targetIds[i];
    if (Object.prototype.hasOwnProperty.call(bodies, id)) continue;
    let noteRef = notesById[id];
    if (!noteRef) {
      try {
        noteRef = Notes.notes.byId(id);
        bodies[id] = String(noteRef.body());
        notesById[id] = noteRef;
        continue;
      } catch (_error) {
        const matches = Notes.notes.whose({ id: id })();
        if (matches.length !== 1) {
          throw new Error("Expected exactly one Apple Note for id " + id + ", found " + matches.length);
        }
        noteRef = matches[0];
        notesById[id] = noteRef;
      }
    }
    bodies[id] = String(noteRef.body());
  }
  return JSON.stringify(bodies);
}
`;

function parseArgs(argv) {
  const parsed = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) continue;
    const value = argv[index + 1] && !argv[index + 1].startsWith('--')
      ? argv[++index]
      : 'true';
    parsed.set(key.slice(2), value);
  }
  return parsed;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootFolder = args.get('root') || process.env.MEMOIRE_NOTES_ROOT || 'Memoire';
  const output = resolve(args.get('out') || 'notes-export/public-notes.json');
  const mediaDir = resolve(args.get('media-dir') || join(dirname(output), 'media'));
  const routesFile = resolve(args.get('routes-file') || join(dirname(output), 'note-routes.json'));
  const routesOutFile = resolve(args.get('routes-out') || routesFile);
  const previousPath = args.get('previous') ? resolve(args.get('previous')) : (existsSync(output) ? output : '');
  const pruneMedia = args.get('prune-media') !== 'false';
  const includeDrafts = args.get('include-drafts') === 'true';
  const includeExportedAt = args.get('include-exported-at') === 'true';
  const force = args.get('force') === 'true';
  const notesHome = resolve(args.get('notes-home') || `${homedir()}/Library/Group Containers/group.com.apple.notes`);
  const noteStore = resolve(args.get('note-store') || `${notesHome}/NoteStore.sqlite`);
  const diagnosticsOutput = resolve(args.get('diagnostics-out') || 'logs/notes-export-last.json');
  const stateFile = resolve(args.get('state-file') || 'logs/notes-export-state.json');

  const baselineOutput = previousPath ? resolve(previousPath) : output;
  const noteStoreSignature = readNoteStoreSignature(noteStore);
  if (!force && noteStoreSignature) {
    const previousState = existsSync(stateFile) ? safeReadJson(stateFile) : null;
    if (shouldSkipUnchangedExport(previousState, noteStoreSignature, {
      rootFolder,
      includeDrafts,
      output: baselineOutput,
      routesFile
    }) && existsSync(baselineOutput) && existsSync(routesFile)) {
      console.log(JSON.stringify({
        output,
        skipped: true,
        reason: 'NoteStore unchanged',
        wroteSnapshot: false
      }, null, 2));
      return;
    }
  }

  const phase1Result = spawnSync('osascript', ['-l', 'JavaScript', '-e', jxaPhase1, rootFolder, String(includeDrafts), String(includeExportedAt)], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000
  });

  if (phase1Result.error) throw phase1Result.error;
  if (phase1Result.status !== 0) {
    process.stderr.write(phase1Result.stderr || '');
    process.exit(phase1Result.status || 1);
  }

  const parsed = JSON.parse(phase1Result.stdout);
  for (const note of allNotes(parsed)) {
    note.created = floorTimestampToSecond(note.created);
    note.modified = floorTimestampToSecond(note.modified);
  }
  if (parsed.exportedAt) {
    parsed.exportedAt = floorTimestampToSecond(parsed.exportedAt);
  }

  const rootIndexNote = parsed.root.notes[0];
  const folderKeys = new Map();
  for (const section of parsed.sections) {
    const key = normalizeFolderKey(section.name);
    if (!key) throw new Error(`Invalid section folder name: "${section.name}"`);
    const existing = folderKeys.get(key);
    if (existing) {
      throw new Error(`Ambiguous section folders share normalized key "${key}": "${existing}" and "${section.name}"`);
    }
    folderKeys.set(key, section.name);
  }
  const allSectionSlugs = new Map(parsed.sections.map((section) => [section.name, normalizeFolderKey(section.name)]));
  const allowlistResult = extractAllowedSectionSlugs(rootIndexNote?.body, allSectionSlugs);

  const skippedSections = [];
  if (!allowlistResult.hasMenuTable || allowlistResult.allowed.size === 0) {
    throw new Error('Root index must contain exactly one valid menu table with at least one public section link.');
  }
  parsed.sections = parsed.sections.filter((section) => {
    const slug = allSectionSlugs.get(section.name);
    if (slug && allowlistResult.allowed.has(slug)) return true;
    skippedSections.push(section.name);
    return false;
  });

  const previousSnapshot = previousPath && existsSync(previousPath) ? safeReadJson(previousPath) : null;
  const previousNotesById = new Map(allNotes(previousSnapshot || {}).map((note) => [note.id, note]));

  const dirtyNoteIds = [];
  let reusedBodyCount = 0;
  for (const section of parsed.sections) {
    for (const note of section.notes) {
      const previous = previousNotesById.get(note.id);
      if (canReuseNoteBody(previous, note, mediaDir)) {
        note.body = previous.body;
        reusedBodyCount += 1;
      } else {
        dirtyNoteIds.push(note.id);
      }
    }
  }

  if (dirtyNoteIds.length > 0) {
    const phase2Result = spawnSync('osascript', ['-l', 'JavaScript', '-e', jxaPhase2, JSON.stringify(dirtyNoteIds)], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: 60_000
    });
    if (phase2Result.error) throw phase2Result.error;
    if (phase2Result.status !== 0) {
      process.stderr.write(phase2Result.stderr || '');
      process.exit(phase2Result.status || 1);
    }
    const bodiesById = JSON.parse(phase2Result.stdout);
    for (const section of parsed.sections) {
      for (const note of section.notes) {
        if (typeof note.body === 'string') continue;
        if (typeof bodiesById[note.id] !== 'string') {
          throw new Error(`Missing note body for ${note.name} (${note.id})`);
        }
        note.body = bodiesById[note.id];
      }
    }
  }

  const diagnostics = createDiagnostics(parsed, noteStore, notesHome);
  const runStats = {
    incremental: {
      reusedBodies: reusedBodyCount,
      fetchedBodies: dirtyNoteIds.length,
      skippedSections
    },
    media: {
      extractedImages: 0,
      reusedImages: 0,
      prunedFiles: 0
    }
  };

  attachNoteStoreMetadata(parsed, noteStore, notesHome, mediaDir, diagnostics);

  const referencedMediaPaths = new Set();
  for (const note of allNotes(parsed)) {
    note.body = externalizeInlineImages(note.body, mediaDir, referencedMediaPaths, runStats);
    for (const attachment of note.attachments ?? []) {
      if (attachment?.mediaPath) {
        referencedMediaPaths.add(resolve(dirname(mediaDir), attachment.mediaPath));
      }
    }
  }

  parsed.exportDiagnostics = diagnostics;
  if (diagnostics.status !== 'ok') {
    writeDiagnostics(diagnosticsOutput, output, parsed, noteStore, notesHome, runStats);
    console.log(JSON.stringify({
      output,
      root: parsed.root.name,
      status: diagnostics.status,
      diagnostics,
      runStats
    }, null, 2));
    process.exitCode = 1;
    return;
  }

  const routesUpdated = updateNoteRoutes(parsed, routesFile, routesOutFile);
  const serialized = JSON.stringify(parsed);
  mkdirSync(dirname(output), { recursive: true });
  const existingSerialized = existsSync(output) ? readFileSync(output, 'utf8') : null;
  const wroteSnapshot = existingSerialized !== serialized;
  if (wroteSnapshot) {
    atomicWriteFile(output, serialized);
  }
  if (pruneMedia) {
    runStats.media.prunedFiles = pruneUnreferencedMedia(mediaDir, referencedMediaPaths);
  }
  if (noteStoreSignature) {
    atomicWriteFile(stateFile, `${JSON.stringify({
      version: 1,
      rootFolder,
      includeDrafts,
      output: baselineOutput,
      routesFile,
      ...noteStoreSignature,
      at: new Date().toISOString()
    }, null, 2)}\n`);
  }
  writeDiagnostics(diagnosticsOutput, output, parsed, noteStore, notesHome, runStats);
  const noteCount = parsed.root.notes.length + parsed.sections.reduce((sum, section) => sum + section.notes.length, 0);
  console.log(JSON.stringify({
    output,
    root: parsed.root.name,
    sections: parsed.sections.map((section) => ({ name: section.name, notes: section.notes.length })),
    skippedSections,
    noteCount,
    nativeTags: countNativeTags(parsed),
    attachments: countNativeAttachments(parsed),
    reusedBodies: reusedBodyCount,
    fetchedBodies: dirtyNoteIds.length,
    extractedImages: runStats.media.extractedImages,
    reusedImages: runStats.media.reusedImages,
    prunedFiles: runStats.media.prunedFiles,
    routesUpdated,
    wroteSnapshot,
    bytes: Buffer.byteLength(serialized)
  }, null, 2));
}

export function floorTimestampToSecond(value) {
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value || ''));
  if (!Number.isFinite(ms)) return '';
  return new Date(Math.floor(ms / 1000) * 1000).toISOString();
}

export function normalizePinnedFlag(value) {
  return value === true || Number(value) === 1;
}

export function readNoteStoreSignature(databasePath) {
  try {
    const dbStat = statSync(databasePath);
    if (!dbStat.isFile()) return null;
    let walMtimeMs = 0;
    let walSize = 0;
    try {
      const walStat = statSync(`${databasePath}-wal`);
      if (walStat.isFile()) {
        walMtimeMs = walStat.mtimeMs;
        walSize = walStat.size;
      }
    } catch {
      // WAL file may not exist when database is checkpointed.
    }
    return {
      dbMtimeMs: dbStat.mtimeMs,
      dbSize: dbStat.size,
      walMtimeMs,
      walSize
    };
  } catch {
    return null;
  }
}

export function shouldSkipUnchangedExport(state, signature, context) {
  if (!state || !signature || !context) return false;
  return (
    state.version === 1
    && state.rootFolder === context.rootFolder
    && state.includeDrafts === context.includeDrafts
    && state.output === context.output
    && state.routesFile === context.routesFile
    && state.dbMtimeMs === signature.dbMtimeMs
    && state.dbSize === signature.dbSize
    && state.walMtimeMs === signature.walMtimeMs
    && state.walSize === signature.walSize
  );
}

function safeReadJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function canReuseNoteBody(previous, current, mediaDirectory) {
  if (!previous || typeof previous.body !== 'string') return false;
  if (
    floorTimestampToSecond(previous.modified) !== floorTimestampToSecond(current.modified)
    || previous.name !== current.name
  ) {
    return false;
  }
  if (/data:image\//i.test(previous.body)) return false;
  for (const match of previous.body.matchAll(/moire-media:\/\/media\/([A-Za-z0-9._-]+)/g)) {
    const filePath = join(mediaDirectory, match[1]);
    if (!isNonEmptyFile(filePath)) return false;
  }
  return true;
}

function isNonEmptyFile(filePath) {
  try {
    const info = statSync(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function atomicWriteFile(targetPath, data) {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, data);
  renameSync(tempPath, targetPath);
}

function externalizeInlineImages(html, mediaDirectory, referencedPaths, runStats) {
  mkdirSync(mediaDirectory, { recursive: true });
  const withExisting = String(html || '').replace(/moire-media:\/\/media\/([A-Za-z0-9._-]+)/g, (match, filename) => {
    const filePath = join(mediaDirectory, filename);
    if (isNonEmptyFile(filePath)) {
      referencedPaths.add(filePath);
      runStats.media.reusedImages += 1;
    }
    return match;
  });
  return withExisting.replace(
    /(<img\b[^>]*\bsrc=)(["'])(data:image\/([^;]+);base64,([\s\S]*?))\2([^>]*>)/gi,
    (_full, prefix, quote, _dataUrl, mime, base64, suffix) => {
      const normalizedBase64 = String(base64).replace(/\s+/g, '');
      const buffer = Buffer.from(normalizedBase64, 'base64');
      if (!buffer.length) return `${prefix}${quote}${quote}${suffix}`;
      const ext = extensionForImage(mime, buffer);
      const id = createHash('md5').update(buffer).digest('hex');
      const filename = `${id}.${ext}`;
      const targetPath = join(mediaDirectory, filename);
      if (isValidMediaFile(targetPath, buffer.length)) {
        runStats.media.reusedImages += 1;
      } else {
        atomicWriteFile(targetPath, buffer);
        runStats.media.extractedImages += 1;
      }
      referencedPaths.add(targetPath);
      return `${prefix}${quote}moire-media://media/${filename}${quote}${suffix}`;
    }
  );
}

function isValidMediaFile(filePath, expectedBytes) {
  try {
    const info = statSync(filePath);
    return info.isFile() && info.size === expectedBytes && info.size > 0;
  } catch {
    return false;
  }
}

function pruneUnreferencedMedia(mediaDirectory, referencedPaths) {
  if (!existsSync(mediaDirectory)) return 0;
  let removed = 0;
  const stack = [mediaDirectory];
  while (stack.length) {
    const directory = stack.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const filePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        stack.push(filePath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!referencedPaths.has(resolve(filePath))) {
        rmSync(filePath, { force: true });
        removed += 1;
      }
    }
  }
  return removed;
}

function isSafeSlug(value) {
  return Boolean(value && /^[\p{L}\p{N}._~-]+$/u.test(value) && value !== '.' && value !== '..');
}

function extractCustomSlugFromHtml(html) {
  const tables = [...String(html || '').matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((match) => match[0]);
  for (const table of tables) {
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((row) => [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => stripTags(decodeEntities(cell[1])).trim()));
    if (rows.length < 2) continue;
    const header = rows[0].map((cell) => normalizeHeaderKey(cell));
    const nameIndex = header.indexOf('name');
    const valueIndex = header.indexOf('value');
    if (nameIndex === -1 || valueIndex === -1) continue;
    for (const row of rows.slice(1)) {
      if (normalizeHeaderKey(row[nameIndex]) === 'slug') {
        const value = String(row[valueIndex] || '').trim();
        if (isSafeSlug(value)) return value;
      }
    }
  }
  return '';
}

function updateNoteRoutes(snapshot, readPath, writePath) {
  let existing = null;
  if (existsSync(readPath)) {
    try {
      existing = JSON.parse(readFileSync(readPath, 'utf8'));
    } catch (error) {
      throw new Error(`Corrupt note routes file ${readPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const table = existing && typeof existing === 'object' && existing.notes && typeof existing.notes === 'object'
    ? existing.notes
    : {};
  const nextNotes = { ...table };

  for (const section of snapshot.sections ?? []) {
    const sectionSlug = normalizeFolderKey(section.name);
    for (const note of section.notes ?? []) {
      if (String(note.name || '').trim().toLowerCase() === 'index') continue;
      const pk = notePrimaryKey(note.id);
      const key = note.uuid || (pk !== null ? `p${pk}` : slugify(note.name));
      const slug = extractCustomSlugFromHtml(note.body) || slugify(note.name);
      const currentRoute = `/${sectionSlug}/${slug}/`;
      const prev = nextNotes[key];
      const aliases = new Set(Array.isArray(prev?.aliases) ? prev.aliases : []);
      if (prev?.route && prev.route !== currentRoute) {
        aliases.add(prev.route);
      }
      aliases.delete(currentRoute);
      nextNotes[key] = {
        route: currentRoute,
        aliases: [...aliases].sort()
      };
    }
  }

  const nextPayload = `${JSON.stringify({ version: 1, notes: nextNotes }, null, 2)}\n`;
  const previousPayload = existsSync(readPath) ? readFileSync(readPath, 'utf8') : null;
  if (readPath === writePath && nextPayload === previousPayload) return false;
  atomicWriteFile(writePath, nextPayload);
  return nextPayload !== previousPayload;
}

function createDiagnostics(snapshot, databasePath, notesDirectory) {
  const diagnostics = {
    status: 'ok',
    reasons: [],
    database: {
      exists: existsSync(databasePath)
    },
    tags: {
      status: 'not-run',
      expectedNotes: allNotes(snapshot).length,
      queryRows: 0,
      taggedNotes: 0
    },
    attachments: {
      status: 'not-run',
      expectedRows: 0,
      queryRows: 0,
      attached: 0,
      skippedImages: 0,
      skippedNonFile: 0,
      missingFiles: 0,
      readErrors: 0
    },
    notesDirectory: {
      accountsExists: existsSync(join(notesDirectory, 'Accounts'))
    }
  };
  if (!diagnostics.database.exists) {
    degrade(diagnostics, 'NoteStore.sqlite does not exist; native tags and attachments could not be verified');
  }
  return diagnostics;
}

function degrade(diagnostics, reason) {
  diagnostics.status = 'degraded';
  if (!diagnostics.reasons.includes(reason)) diagnostics.reasons.push(reason);
}

function writeDiagnostics(path, output, snapshot, databasePath, notesDirectory, runStats = null) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({
    at: new Date().toISOString(),
    output,
    exporter: snapshot.exporter,
    databasePath,
    notesDirectory,
    diagnostics: snapshot.exportDiagnostics,
    runStats
  }, null, 2)}\n`);
}

export function buildNoteStoreMetadataQuery(ids) {
  const safeIds = ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!safeIds.length) return '';
  const idList = safeIds.join(',');
  return [
    `SELECT 'note' AS row_kind, Z_PK AS pk, 0 AS note_id, 0 AS media_id, '' AS uti, '' AS filename, '' AS title, COALESCE(ZIDENTIFIER, '') AS identifier, 0 AS file_size, 0 AS duration, 0 AS width, 0 AS height, 0 AS creation_date, COALESCE(ZISPINNED, 0) AS is_pinned, '' AS token_content`,
    'FROM ZICCLOUDSYNCINGOBJECT',
    `WHERE Z_PK IN (${idList})`,
    'UNION ALL',
    `SELECT 'tag' AS row_kind, 0 AS pk, ZNOTE1 AS note_id, 0 AS media_id, '' AS uti, '' AS filename, COALESCE(ZALTTEXT, ZDISPLAYTEXT, ZTOKENCONTENTIDENTIFIER, '') AS title, '' AS identifier, 0 AS file_size, 0 AS duration, 0 AS width, 0 AS height, 0 AS creation_date, 0 AS is_pinned, '' AS token_content`,
    'FROM ZICCLOUDSYNCINGOBJECT',
    "WHERE ZTYPEUTI1='com.apple.notes.inlinetextattachment.hashtag'",
    'AND COALESCE(ZMARKEDFORDELETION, 0)=0',
    `AND ZNOTE1 IN (${idList})`,
    'UNION ALL',
    `SELECT 'link' AS row_kind, 0 AS pk, ZNOTE1 AS note_id, 0 AS media_id, '' AS uti, '' AS filename, COALESCE(ZALTTEXT, ZDISPLAYTEXT, '') AS title, '' AS identifier, 0 AS file_size, 0 AS duration, 0 AS width, 0 AS height, 0 AS creation_date, 0 AS is_pinned, COALESCE(ZTOKENCONTENTIDENTIFIER, '') AS token_content`,
    'FROM ZICCLOUDSYNCINGOBJECT',
    "WHERE ZTYPEUTI1='com.apple.notes.inlinetextattachment.link'",
    'AND COALESCE(ZMARKEDFORDELETION, 0)=0',
    `AND ZNOTE1 IN (${idList})`,
    'UNION ALL',
    `SELECT 'attachment' AS row_kind, Z_PK AS pk, ZNOTE AS note_id, COALESCE(ZMEDIA, 0) AS media_id, COALESCE(ZTYPEUTI, ZTYPEUTI1, '') AS uti, COALESCE(ZFILENAME, '') AS filename, COALESCE(ZTITLE, ZTITLE1, ZUSERTITLE, ZDISPLAYTEXT, ZALTTEXT, '') AS title, COALESCE(ZIDENTIFIER, '') AS identifier, COALESCE(ZFILESIZE, 0) AS file_size, COALESCE(ZDURATION, 0) AS duration, COALESCE(ZWIDTH, 0) AS width, COALESCE(ZHEIGHT, 0) AS height, COALESCE(ZCREATIONDATE, 0) AS creation_date, 0 AS is_pinned, '' AS token_content`,
    'FROM ZICCLOUDSYNCINGOBJECT',
    'WHERE Z_ENT=5',
    'AND COALESCE(ZMARKEDFORDELETION, 0)=0',
    `AND ZNOTE IN (${idList})`,
    'AND COALESCE(ZPARENTATTACHMENT, 0)=0',
    'AND COALESCE(ZPARENTATTACHMENT1, 0)=0',
    'UNION ALL',
    `SELECT 'media' AS row_kind, Z_PK AS pk, 0 AS note_id, 0 AS media_id, COALESCE(ZTYPEUTI, ZTYPEUTI1, '') AS uti, COALESCE(ZFILENAME, '') AS filename, '' AS title, COALESCE(ZIDENTIFIER, '') AS identifier, COALESCE(ZFILESIZE, 0) AS file_size, 0 AS duration, 0 AS width, 0 AS height, 0 AS creation_date, 0 AS is_pinned, '' AS token_content`,
    'FROM ZICCLOUDSYNCINGOBJECT',
    'WHERE Z_PK IN (',
    '  SELECT COALESCE(ZMEDIA, 0)',
    '  FROM ZICCLOUDSYNCINGOBJECT',
    '  WHERE Z_ENT=5',
    '  AND COALESCE(ZMARKEDFORDELETION, 0)=0',
    `  AND ZNOTE IN (${idList})`,
    '  AND COALESCE(ZPARENTATTACHMENT, 0)=0',
    '  AND COALESCE(ZPARENTATTACHMENT1, 0)=0',
    '  AND COALESCE(ZMEDIA, 0) != 0',
    ');'
  ].join('\n');
}

function attachNoteStoreMetadata(snapshot, databasePath, notesDirectory, mediaDirectory, diagnostics) {
  const notes = allNotes(snapshot);
  diagnostics.tags.expectedNotes = notes.length;
  if (!notes.length) {
    diagnostics.tags.status = 'not-needed';
    diagnostics.attachments.status = 'not-needed';
    return;
  }
  if (!existsSync(databasePath)) {
    diagnostics.tags.status = 'degraded';
    diagnostics.attachments.status = 'degraded';
    return;
  }
  const ids = [...new Set(notes.map((note) => notePrimaryKey(note.id)).filter((id) => id !== null))];
  if (!ids.length) {
    diagnostics.tags.status = 'degraded';
    diagnostics.attachments.status = 'degraded';
    degrade(diagnostics, 'No Apple Notes primary keys were available for the NoteStore metadata query');
    return;
  }
  const query = buildNoteStoreMetadataQuery(ids);
  const result = spawnSync('sqlite3', ['-readonly', '-json', databasePath], {
    input: query,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 30_000
  });
  if (result.error || result.status !== 0) {
    diagnostics.tags.status = 'degraded';
    diagnostics.attachments.status = 'degraded';
    degrade(diagnostics, 'SQLite NoteStore metadata query failed');
    return;
  }
  let rows;
  try {
    const trimmed = String(result.stdout || '').trim();
    rows = trimmed ? JSON.parse(trimmed) : [];
    if (!Array.isArray(rows)) throw new Error('Expected JSON array from sqlite3');
  } catch {
    diagnostics.tags.status = 'degraded';
    diagnostics.attachments.status = 'degraded';
    degrade(diagnostics, 'SQLite NoteStore metadata JSON parse failed');
    return;
  }
  applyNoteStoreMetadataRows(snapshot, rows, notesDirectory, mediaDirectory, diagnostics);
}

export function applyNoteStoreMetadataRows(snapshot, rows, notesDirectory, mediaDirectory, diagnostics) {
  const notes = allNotes(snapshot);
  const notesByPrimaryKey = new Map(notes
    .map((note) => [notePrimaryKey(note.id), note])
    .filter(([id]) => id !== null));

  const tagRows = [];
  const linkRows = [];
  const attachmentRows = [];
  const mediaById = new Map();

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    switch (row.row_kind) {
      case 'note': {
        const note = notesByPrimaryKey.get(Number(row.pk));
        if (!note) break;
        const cleanId = String(row.identifier || '').trim().toLowerCase();
        if (cleanId) note.uuid = cleanId;
        if (normalizePinnedFlag(row.is_pinned)) {
          note.pinned = true;
        }
        break;
      }
      case 'tag':
        tagRows.push(row);
        break;
      case 'link':
        linkRows.push(row);
        break;
      case 'attachment':
        attachmentRows.push({
          pk: Number(row.pk),
          noteId: Number(row.note_id),
          mediaId: Number(row.media_id),
          uti: String(row.uti ?? ''),
          filename: String(row.filename ?? ''),
          title: String(row.title ?? ''),
          identifier: String(row.identifier ?? ''),
          size: Number(row.file_size) || 0,
          duration: Number(row.duration) || 0,
          width: Number(row.width) || 0,
          height: Number(row.height) || 0,
          creationDate: Number(row.creation_date) || 0
        });
        break;
      case 'media': {
        const pk = Number(row.pk);
        if (!pk) break;
        mediaById.set(pk, {
          pk,
          identifier: String(row.identifier ?? ''),
          filename: String(row.filename ?? ''),
          uti: String(row.uti ?? ''),
          size: Number(row.file_size) || 0
        });
        break;
      }
      default:
        break;
    }
  }

  const tagsByNote = new Map();
  for (const row of tagRows) {
    const id = String(Number(row.note_id));
    const tag = normalizeTag(row.title);
    if (!id || id === '0' || !tag) continue;
    const tags = tagsByNote.get(id) ?? [];
    if (!tags.includes(tag)) tags.push(tag);
    tagsByNote.set(id, tags);
  }
  diagnostics.tags.queryRows = [...tagsByNote.values()].reduce((sum, tags) => sum + tags.length, 0);
  diagnostics.tags.taggedNotes = tagsByNote.size;
  diagnostics.tags.status = 'ok';
  for (const note of notes) {
    const id = notePrimaryKey(note.id);
    note.tags = id === null ? [] : tagsByNote.get(String(id)) ?? [];
  }

  const publicUuids = new Set(notes.map((note) => note.uuid).filter(Boolean));
  const linksByNote = new Map();
  for (const row of linkRows) {
    const noteId = Number(row.note_id);
    const cleanText = String(row.title ?? '').trim();
    const targetIdentifier = String(row.token_content ?? '').trim().toLowerCase();
    if (!noteId || !cleanText || !targetIdentifier || !publicUuids.has(targetIdentifier)) continue;
    const key = String(noteId);
    const list = linksByNote.get(key) ?? [];
    list.push({ displayText: cleanText, targetIdentifier });
    linksByNote.set(key, list);
  }
  for (const note of notes) {
    const pk = notePrimaryKey(note.id);
    const noteLinks = pk === null ? [] : linksByNote.get(String(pk)) ?? [];
    if (noteLinks.length) note.noteLinks = noteLinks;
  }

  attachmentRows.sort((left, right) => left.noteId - right.noteId || left.pk - right.pk);
  diagnostics.attachments.queryRows = attachmentRows.length;
  diagnostics.attachments.expectedRows = attachmentRows.length;
  if (!attachmentRows.length) {
    diagnostics.attachments.status = 'ok';
    return;
  }

  const fileRows = [];
  for (const row of attachmentRows) {
    if (isImageUti(row.uti)) {
      diagnostics.attachments.skippedImages += 1;
      continue;
    }
    if (isNonFileAttachmentRow(row)) {
      diagnostics.attachments.skippedNonFile += 1;
      continue;
    }
    fileRows.push(row);
  }

  if (!fileRows.length) {
    diagnostics.attachments.status = 'ok';
    return;
  }

  const fileIndex = buildAttachmentFileIndex(join(notesDirectory, 'Accounts'));
  const attachmentsDir = join(mediaDirectory, 'attachments');
  mkdirSync(attachmentsDir, { recursive: true });

  for (const row of fileRows) {
    const media = mediaById.get(row.mediaId);
    const sourcePath = findAttachmentFile(fileIndex, row, media);
    if (!sourcePath) {
      diagnostics.attachments.missingFiles += 1;
      diagnostics.attachments.status = 'degraded';
      degrade(diagnostics, 'One or more native attachments could not be found on disk');
      continue;
    }
    let buffer;
    try {
      buffer = readFileSync(sourcePath);
    } catch {
      diagnostics.attachments.readErrors += 1;
      diagnostics.attachments.status = 'degraded';
      degrade(diagnostics, 'One or more native attachments could not be read');
      continue;
    }
    const extension = extensionForAttachment(buffer, row, media, sourcePath);
    if (extension === 'svg') {
      diagnostics.attachments.skippedImages += 1;
      continue;
    }
    const kind = attachmentKind(row.uti, extension);
    const title = row.title || row.filename || media?.filename || basename(sourcePath);
    const note = notesByPrimaryKey.get(row.noteId);
    if (!note) {
      diagnostics.attachments.status = 'degraded';
      degrade(diagnostics, 'A native attachment referenced an unknown note');
      continue;
    }
    const id = createHash('md5').update(buffer).digest('hex');
    const attachmentFilename = `${id}.${extension}`;
    const targetPath = join(attachmentsDir, attachmentFilename);
    if (!isValidMediaFile(targetPath, buffer.length)) {
      atomicWriteFile(targetPath, buffer);
    }
    const attachments = Array.isArray(note.attachments) ? note.attachments : [];
    attachments.push({
      id: String(row.pk),
      title,
      kind,
      uti: row.uti,
      mime: mimeForAttachment(kind, extension),
      filename: sanitizeFilename(row.filename || media?.filename || `${slugifyAttachmentTitle(title)}.${extension}`),
      extension,
      size: buffer.length,
      duration: row.duration,
      width: row.width,
      height: row.height,
      creationDate: row.creationDate,
      mediaPath: `media/attachments/${attachmentFilename}`
    });
    note.attachments = attachments;
    diagnostics.attachments.attached += 1;
  }
  if (diagnostics.attachments.status === 'not-run') diagnostics.attachments.status = 'ok';
}

function appendIndexEntry(map, key, value) {
  if (!key) return;
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function buildAttachmentFileIndex(accountsDirectory, maxDepth = 8) {
  const index = {
    byFallbackPdf: new Map(),
    byMedia: new Map(),
    byIdentifier: new Map()
  };
  if (!existsSync(accountsDirectory)) return index;
  const stack = [{ directory: accountsDirectory, depth: 0 }];
  while (stack.length) {
    const current = stack.pop();
    if (!current || current.depth > maxDepth) continue;
    let entries = [];
    try {
      entries = readdirSync(current.directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const filePath = join(current.directory, entry.name);
      if (entry.isDirectory()) {
        stack.push({ directory: filePath, depth: current.depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const info = statSync(filePath);
        if (info.size <= 0) continue;
      } catch {
        // A file can disappear while Notes is syncing; it will be reported as missing.
        continue;
      }
      const normalized = filePath.replaceAll('\\', '/');
      const parts = normalized.split('/');
      for (let i = 0; i < parts.length - 1; i += 1) {
        const segment = parts[i];
        const next = parts[i + 1];
        if (!next) continue;
        if (segment === 'FallbackPDFs' && i + 2 < parts.length && /\.pdf$/i.test(filePath)) {
          appendIndexEntry(index.byFallbackPdf, next, filePath);
        } else if (segment === 'Media' && i + 2 < parts.length) {
          appendIndexEntry(index.byMedia, next, filePath);
        }
        if (i < parts.length - 1) {
          appendIndexEntry(index.byIdentifier, segment, filePath);
        }
      }
    }
  }
  return index;
}

export function findAttachmentFile(fileIndex, row, media) {
  if (row?.identifier && isPdfUti(row.uti)) {
    const pdfCandidates = fileIndex.byFallbackPdf.get(row.identifier);
    if (pdfCandidates?.length) return pdfCandidates[0];
  }
  if (media?.identifier) {
    const mediaCandidates = fileIndex.byMedia.get(media.identifier);
    if (mediaCandidates?.length) {
      if (media.filename) {
        const exact = mediaCandidates.find((filePath) => basename(filePath) === media.filename);
        if (exact) return exact;
      }
      return mediaCandidates[0];
    }
  }
  if (row?.identifier) {
    const idCandidates = fileIndex.byIdentifier.get(row.identifier);
    if (idCandidates?.length) return idCandidates[0];
  }
  return '';
}

function allNotes(snapshot) {
  return [
    ...(snapshot?.root?.notes ?? []),
    ...(snapshot?.sections ?? []).flatMap((section) => section.notes ?? [])
  ];
}

function notePrimaryKey(id) {
  const match = String(id || '').match(/\/p(\d+)$/);
  return match ? Number(match[1]) : null;
}

function normalizeTag(value) {
  return String(value || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function countNativeTags(snapshot) {
  return allNotes(snapshot).reduce((sum, note) => sum + (note.tags?.length ?? 0), 0);
}

function countNativeAttachments(snapshot) {
  return allNotes(snapshot).reduce((sum, note) => sum + (note.attachments?.length ?? 0), 0);
}

function isNonFileAttachmentRow(row) {
  const uti = String(row.uti || '').trim().toLowerCase();
  if (uti === 'public.url' || uti === 'com.apple.notes.table') {
    return true;
  }
  return !uti && !row.mediaId && !row.filename;
}

function isImageUti(value) {
  return /(?:^|\.|-)image|public\.(?:jpeg|png|heic|heif|gif|tiff)|svg/i.test(String(value || ''));
}

function isPdfUti(value) {
  return /pdf/i.test(String(value || ''));
}

function attachmentKind(uti, extension) {
  const value = String(uti || '').toLowerCase();
  const ext = String(extension || '').toLowerCase();
  if (value.includes('pdf') || ext === 'pdf') return 'pdf';
  if (value.includes('audio') || ['m4a', 'mp3', 'aac', 'wav', 'ogg', 'oga'].includes(ext)) return 'audio';
  if (value.includes('movie') || value.includes('video') || ['mp4', 'm4v', 'mov', 'webm'].includes(ext)) return 'video';
  return 'file';
}

function extensionForAttachment(buffer, row, media, sourcePath) {
  const signature = extensionForAttachmentSignature(buffer, row, media, sourcePath);
  if (signature) return signature;
  const names = [row.filename, media?.filename, sourcePath].filter(Boolean);
  for (const name of names) {
    const ext = extname(String(name)).replace(/^\./, '').toLowerCase();
    if (ext) return ext === 'jpeg' ? 'jpg' : ext;
  }
  const uti = `${row.uti} ${media?.uti || ''}`.toLowerCase();
  if (uti.includes('pdf')) return 'pdf';
  if (uti.includes('m4a') || uti.includes('mpeg-4-audio')) return 'm4a';
  if (uti.includes('mp3')) return 'mp3';
  if (uti.includes('quicktime') || uti.includes('movie')) return 'mov';
  if (uti.includes('video')) return 'mp4';
  return 'bin';
}

function extensionForAttachmentSignature(buffer, row, media, sourcePath) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return '';
  if (buffer.subarray(0, 4).toString('ascii') === '%PDF') return 'pdf';
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brandText = buffer.subarray(8, Math.min(buffer.length, 64)).toString('ascii');
    const majorBrand = brandText.slice(0, 4);
    if (/^M4A\s$/i.test(majorBrand)) return 'm4a';
    if (/^qt\s\s$/i.test(majorBrand)) return 'mov';
    if (/mp41|mp42|isom|avc1/i.test(brandText)) {
      const uti = `${row?.uti || ''} ${media?.uti || ''}`.toLowerCase();
      if (uti.includes('audio') || uti.includes('m4a') || uti.includes('mpeg-4-audio')) return 'm4a';
      const names = [row?.filename, media?.filename, sourcePath].filter(Boolean);
      for (const name of names) {
        const ext = extname(String(name)).replace(/^\./, '').toLowerCase();
        if (['m4a', 'mp4', 'm4v', 'mov'].includes(ext)) return ext;
      }
      return 'mp4';
    }
    return 'mp4';
  }
  if (buffer.subarray(0, 4).toString('ascii') === 'OggS') return 'ogg';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') return 'wav';
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'mp3';
  return '';
}

function extensionForImage(mime, buffer) {
  if (Buffer.isBuffer(buffer) && buffer.length >= 12) {
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
    if (buffer.subarray(0, 6).toString('ascii').startsWith('GIF8')) return 'gif';
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
    if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brandText = buffer.subarray(8, Math.min(buffer.length, 64)).toString('ascii');
      if (/avif|avis/.test(brandText)) return 'avif';
      if (/heic|heix|hevc|hevx|mif1|msf1/.test(brandText)) return 'heic';
    }
  }
  const value = String(mime || '').toLowerCase();
  if (value.includes('avif')) return 'avif';
  if (value.includes('heic') || value.includes('heif')) return 'heic';
  if (value.includes('jpeg') || value.includes('jpg')) return 'jpg';
  if (value.includes('gif')) return 'gif';
  if (value.includes('webp')) return 'webp';
  if (value.includes('svg')) return 'svg';
  return 'png';
}

function mimeForAttachment(kind, extension) {
  const ext = String(extension || '').toLowerCase();
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'm4a') return 'audio/mp4';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'aac') return 'audio/aac';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'ogg' || ext === 'oga') return 'audio/ogg';
  if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'webm') return 'video/webm';
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'audio') return 'audio/mp4';
  if (kind === 'video') return 'video/mp4';
  return 'application/octet-stream';
}

function sanitizeFilename(value) {
  const name = String(value || '').normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim();
  return name || 'attachment';
}

function slugifyAttachmentTitle(value) {
  return String(value || 'attachment')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'attachment';
}

function slugify(value) {
  const normalized = String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/([\p{Ll}\p{Nd}])(\p{Lu}+)/gu, '$1-$2')
    .toLowerCase()
    .replace(/^_+/, '')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'untitled';
}

function normalizeHeaderKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z]/g, '');
}

function stripTags(value) {
  return String(value || '').replace(/<[^>]+>/g, '');
}

function decodeEntities(value) {
  return String(value || '').replace(
    /&(nbsp|amp|lt|gt|quot|apos|#39|#(\d+)|#x([\da-f]+));/gi,
    (match, name, dec, hex) => {
      const lower = String(name || '').toLowerCase();
      if (lower === 'nbsp') return ' ';
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos' || lower === '#39') return "'";
      if (dec !== undefined) {
        const point = Number(dec);
        return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
      }
      if (hex !== undefined) {
        const point = Number.parseInt(hex, 16);
        return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
      }
      return match;
    }
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
