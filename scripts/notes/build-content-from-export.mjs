#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { extractAllowedSectionSlugs, normalizeFolderKey } from '../../src/lib/sync/index-allowlist.js';
import {
  normalizePropertyName,
  parseBooleanProperty,
  parseIndexNoteConfiguration,
  parseNoteConfiguration
} from '../../src/lib/config/index-note.js';
import {
  PUBLISH_MANIFEST_PATH,
  createPublishManifest,
  planPublishReconciliation
} from '../../src/lib/sync/publish-manifest.js';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  if (!key.startsWith('--')) continue;
  const value = process.argv[index + 1] && !process.argv[index + 1].startsWith('--')
    ? process.argv[++index]
    : 'true';
  args.set(key.slice(2), value);
}

const input = resolve(args.get('in') || 'notes-export/public-notes.json');
const inputDir = dirname(input);
const routesFile = resolve(args.get('routes-file') || resolve(inputDir, 'note-routes.json'));
const contentDir = resolve(args.get('content') || 'content');
const clean = args.get('clean') === 'true';
const ifExists = args.get('if-exists') === 'true';
const manifestPath = resolve(contentDir, PUBLISH_MANIFEST_PATH);
const reconcilePath = resolve(contentDir, '.moire-reconcile.json');
const contentMediaDir = resolve(contentDir, 'media');
if (!existsSync(input)) {
  if (ifExists) {
    console.log(JSON.stringify({ input, skipped: true, reason: 'input does not exist' }, null, 2));
    process.exit(0);
  }
  throw new Error(`Notes export snapshot not found: ${input}`);
}
const data = JSON.parse(readFileSync(input, 'utf8'));
const siteConfig = JSON.parse(readFileSync(resolve('site.config.json'), 'utf8'));
if (siteConfig?.site?.domain === 'https://example.com') {
  console.warn('Warning: site.config.json site.domain is still https://example.com. Set your real HTTPS domain before publishing.');
}
const noteRoutesTable = existsSync(routesFile) ? safeReadJson(routesFile)?.notes ?? {} : {};
const LOCK_KEYS = new Set(['password', '密码', 'locked', '锁定', 'private']);

const folderKeys = new Map();
for (const section of data.sections) {
  const key = normalizeFolderKey(section.name);
  if (!isSafeSectionSlug(key)) throw new Error(`Invalid section folder name: "${section.name}"`);
  if (folderKeys.has(key)) {
    throw new Error(`Ambiguous section folders share normalized key "${key}": "${folderKeys.get(key)}" and "${section.name}"`);
  }
  folderKeys.set(key, section.name);
}
const sectionSlugs = new Map(data.sections.map((section) => [section.name, normalizeFolderKey(section.name)]));
const rootIndexNote = (data.root?.notes ?? []).find((note) => normalizedTitle(note.name) === 'index');
if (!rootIndexNote) {
  throw new Error('Missing required root "index" note in Apple Notes snapshot.');
}
const publicSectionInfo = extractAllowedSectionSlugs(rootIndexNote.body, sectionSlugs, {
  markdown: rootIndexNote.markdown
});
if (!publicSectionInfo.hasMenuTable || publicSectionInfo.allowed.size === 0) {
  throw new Error('Root index must contain exactly one valid menu table with at least one public section link.');
}

const activeSections = data.sections.filter((section) => {
  const sectionSlug = sectionSlugs.get(section.name);
  return Boolean(sectionSlug && publicSectionInfo.allowed.has(sectionSlug));
});

if (process.env.MEMOIRE_REPO_PRIVATE === 'false') {
  assertNoLockedNotesOnPublicRepo(rootIndexNote, activeSections);
}

const publicRouteByUuid = new Map();
const publicRouteByPk = new Map();
const canonicalRoutes = new Set(['/']);
const noteSlugById = new Map();
for (const section of activeSections) {
  const sectionSlug = sectionSlugs.get(section.name);
  for (const note of section.notes ?? []) {
    if (isDraft(note.name)) continue;
    const isIndex = normalizedTitle(note.name) === 'index';
    const customSlug = isIndex ? '' : extractCustomSlugFromBody(note.body, note.markdown);
    const slug = isIndex ? 'index' : (customSlug || slugify(note.name));
    noteSlugById.set(note.id, slug);
    const route = isIndex ? `/${sectionSlug}/` : `/${sectionSlug}/${slug}/`;
    canonicalRoutes.add(route.normalize('NFC').toLocaleLowerCase());
    if (note.uuid) publicRouteByUuid.set(String(note.uuid).toLowerCase(), route);
    const pk = notePrimaryKey(note.id);
    if (pk !== null) publicRouteByPk.set(String(pk), route);
  }
}

const aliasOwnerByKey = new Map();
for (const section of activeSections) {
  const sectionSlug = sectionSlugs.get(section.name);
  for (const note of section.notes ?? []) {
    if (isDraft(note.name) || normalizedTitle(note.name) === 'index') continue;
    const slug = noteSlugById.get(note.id) || slugify(note.name);
    const route = `/${sectionSlug}/${slug}/`;
    const pk = notePrimaryKey(note.id);
    const key = note.uuid || (pk !== null ? `p${pk}` : slugify(note.name));
    const record = noteRoutesTable[key];
    if (!record || !Array.isArray(record.aliases)) continue;
    for (const rawAlias of record.aliases) {
      const alias = String(rawAlias || '').trim();
      if (!alias.startsWith('/')) continue;
      const aliasKey = alias.normalize('NFC').toLocaleLowerCase();
      if (canonicalRoutes.has(aliasKey)) continue;
      aliasOwnerByKey.set(aliasKey, { ownerKey: key, alias });
    }
  }
}

const existingManifest = existsSync(manifestPath) ? safeReadJson(manifestPath) : null;
const previousManifest = !clean ? existingManifest : null;
const generatedFiles = new Map();
const report = {
  input,
  contentDir,
  manifest: relative(process.cwd(), manifestPath),
  reconcile: relative(process.cwd(), reconcilePath),
  notes: [],
  media: [],
  attachments: [],
  skippedDrafts: [],
  skippedSections: []
};

if (clean && existsSync(contentDir)) {
  const resolvedRoot = resolve(process.cwd());
  if (contentDir === resolvedRoot || contentDir === resolve('/') || resolvedRoot.startsWith(`${contentDir}${sep}`)) {
    throw new Error(`Refusing to clean unsafe content directory: ${contentDir}`);
  }
  rmSync(resolve(contentDir, 'index.md'), { force: true });
  const managedSectionDirs = new Set([...sectionSlugs.values()].filter(Boolean));
  for (const entry of existingManifest?.files ?? []) {
    if (!entry || entry.kind !== 'markdown' || typeof entry.path !== 'string') continue;
    const fileTarget = resolve(contentDir, entry.path);
    if (fileTarget.startsWith(`${contentDir}${sep}`)) {
      rmSync(fileTarget, { force: true });
    }
    if (entry.path.includes('/')) {
      const [topSeg] = entry.path.split('/');
      if (topSeg && !topSeg.startsWith('.') && topSeg !== 'media' && topSeg !== 'responsive-media') {
        managedSectionDirs.add(topSeg);
      }
    }
  }
  for (const dirName of managedSectionDirs) {
    const target = resolve(contentDir, dirName);
    if (!target.startsWith(`${contentDir}${sep}`)) {
      throw new Error(`Refusing to clean unsafe section directory: ${dirName}`);
    }
    rmSync(target, { recursive: true, force: true });
  }
  const responsiveMediaDir = resolve(contentDir, 'responsive-media');
  if (existsSync(responsiveMediaDir)) {
    const sourceMediaDir = resolve(inputDir, 'media');
    const activeMediaStems = new Set(
      existsSync(sourceMediaDir)
        ? readdirSync(sourceMediaDir, { withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name.replace(/\.[^.]+$/, '').toLowerCase())
        : []
    );
    for (const entry of readdirSync(responsiveMediaDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const match = entry.name.match(/^([a-f0-9]{32})-\d+\.webp$/i);
      if (match && !activeMediaStems.has(match[1].toLowerCase())) {
        rmSync(resolve(responsiveMediaDir, entry.name), { force: true });
      }
    }
  }
}
mkdirSync(contentDir, { recursive: true });
mkdirSync(contentMediaDir, { recursive: true });

writeNote({
  note: rootIndexNote,
  sectionSlug: '',
  outputPath: resolve(contentDir, 'index.md'),
  isIndex: true,
  route: '/'
});

for (const section of data.sections) {
  const sectionSlug = sectionSlugs.get(section.name);
  if (!sectionSlug) continue;
  if (publicSectionInfo.hasMenuTable && !publicSectionInfo.allowed.has(sectionSlug)) {
    report.skippedSections.push({ section: section.name, slug: sectionSlug, reason: 'not listed in root index menu table' });
    continue;
  }
  mkdirSync(resolve(contentDir, sectionSlug), { recursive: true });
  const visibleNotes = section.notes.filter((note) => !isDraft(note.name));
  const sectionTargets = new Map();
  const sectionRoutes = new Set();
  for (const note of section.notes) {
    if (isDraft(note.name)) {
      report.skippedDrafts.push({ section: section.name, title: note.name, id: note.id });
      continue;
    }
    const isIndex = normalizedTitle(note.name) === 'index';
    const slug = isIndex ? 'index' : (noteSlugById.get(note.id) || slugify(note.name));
    const route = isIndex ? `/${sectionSlug}/` : `/${sectionSlug}/${slug}/`;
    const routeKey = route.normalize('NFC').toLocaleLowerCase();
    if (sectionRoutes.has(routeKey)) {
      throw new Error(`Duplicate canonical route in section "${section.name}": ${route} (note "${note.name}")`);
    }
    sectionRoutes.add(routeKey);
    let fileStem = slug;
    if (!isIndex && (slug.toLowerCase() === 'index' || slug.startsWith('_'))) {
      fileStem = `note-${createHash('md5').update(slug).digest('hex').slice(0, 12)}`;
    }
    let suffix = 1;
    let candidateStem = fileStem;
    while (sectionTargets.has(`${candidateStem}.md`.normalize('NFC').toLocaleLowerCase())) {
      suffix += 1;
      candidateStem = `${fileStem}-${suffix}`;
    }
    fileStem = candidateStem;
    const targetKey = `${fileStem}.md`.normalize('NFC').toLocaleLowerCase();
    sectionTargets.set(targetKey, note.name);
    writeNote({
      note,
      sectionSlug,
      outputPath: resolve(contentDir, sectionSlug, `${fileStem}.md`),
      isIndex,
      route,
      slug: !isIndex && fileStem !== slug ? slug : ''
    });
  }
  if (!visibleNotes.some((note) => normalizedTitle(note.name) === 'index')) {
    const title = section.name;
    writeManagedFile(
      resolve(contentDir, sectionSlug, 'index.md'),
      frontmatter({ title, created: '', updated: '' }),
      'markdown'
    );
  }
}

if (clean) {
  pruneStaleMediaFiles(contentMediaDir, generatedFiles);
}

const nextManifest = createPublishManifest(rootFingerprint(data.root), [...generatedFiles.values()]);
const reconciliation = planPublishReconciliation(previousManifest, nextManifest);
atomicWriteFile(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`);
atomicWriteFile(reconcilePath, `${JSON.stringify({
  version: 1,
  previousManifest: previousManifest ? relative(process.cwd(), manifestPath) : null,
  nextManifest: relative(process.cwd(), manifestPath),
  summary: {
    upsert: reconciliation.upsert.length,
    unchanged: reconciliation.unchanged.length,
    remove: reconciliation.remove.length,
    relocate: reconciliation.relocate.length
  },
  upsert: reconciliation.upsert,
  unchanged: reconciliation.unchanged,
  remove: reconciliation.remove,
  relocate: reconciliation.relocate,
  deletesApplied: false,
  note: 'Report only. The build script never deletes repository content as a publish cleanup action.'
}, null, 2)}\n`);
report.reconciliation = {
  upsert: reconciliation.upsert.length,
  unchanged: reconciliation.unchanged.length,
  remove: reconciliation.remove.length,
  relocate: reconciliation.relocate.length,
  deletesApplied: false
};

console.log(JSON.stringify(report, null, 2));

function writeNote({ note, sectionSlug, outputPath, isIndex, route, slug = '' }) {
  if (!note) return;
  const context = {
    noteId: stableId(note),
    sourcePath: outputPath
  };
  const sourceMarkdown = typeof note.markdown === 'string' && note.markdown.trim().length > 0
    ? resolveInternalNoteLinksInMarkdown(resolveMoireMediaInMarkdown(note.markdown, context))
    : htmlToMarkdown(note.body, context);
  const linkedMarkdown = Array.isArray(note.noteLinks) && note.noteLinks.length
    ? applyNativeNoteLinks(sourceMarkdown, note.noteLinks)
    : sourceMarkdown;
  const rawMarkdown = normalizeMarkdownBody(linkedMarkdown, note.name).trim();
  const attachmentMarkdown = attachmentsToMarkdown(note.attachments, context);
  const combinedMarkdown = [rawMarkdown, attachmentMarkdown].filter(Boolean).join('\n\n');
  const title = isIndex ? titleForIndex(sectionSlug, note.name) : note.name;
  const body = `${!sectionSlug && isIndex ? normalizeRootIndexMarkdown(combinedMarkdown) : combinedMarkdown}\n`;
  const aliases = isIndex ? [] : collectNoteAliases(note, route);
  writeManagedFile(
    outputPath,
    frontmatter({
      title,
      created: note.created,
      updated: note.modified,
      tags: note.tags,
      aliases,
      pinned: !isIndex && note.pinned === true,
      slug
    }) + body,
    'markdown'
  );
  report.notes.push({
    title: note.name,
    id: note.id,
    output: relative(process.cwd(), outputPath),
    bytes: Buffer.byteLength(body)
  });
}

function assertNoLockedNotesOnPublicRepo(rootNote, sections) {
  const candidates = [
    { note: rootNote, isRoot: true },
    ...sections.flatMap((section) => (section.notes ?? [])
      .filter((note) => !isDraft(note.name))
      .map((note) => ({ note, isRoot: false })))
  ];
  for (const { note, isRoot } of candidates) {
    for (const table of [...String(note.body || '').matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((match) => match[0])) {
      const rows = htmlTableRows(table, false);
      if (!rows.length) continue;
      const header = rows[0].map((cell) => normalizePropertyName(cell));
      const nameIndex = header.indexOf('name');
      const valueIndex = header.indexOf('value');
      const isSettingsHeader = rows.length >= 2 && nameIndex !== -1 && valueIndex !== -1;
      if (isSettingsHeader) {
        for (const row of rows.slice(1)) {
          const firstKey = normalizePropertyName(row[0] ?? '');
          if (row.length !== header.length && LOCK_KEYS.has(firstKey)) {
            throw new Error(`Refusing to publish locked note "${note.name}" (malformed "${firstKey}" row) on a Public repository.`);
          }
          const key = normalizePropertyName(row[nameIndex] ?? '');
          if (!LOCK_KEYS.has(key)) continue;
          const isPassword = key === 'password' || key === '密码';
          if (isPassword || parseBooleanProperty(row[valueIndex] ?? '') !== false) {
            throw new Error(`Refusing to publish locked note "${note.name}" (contains "${key}" row) on a Public repository.`);
          }
        }
      } else {
        for (const row of rows) {
          const key = normalizePropertyName(row[0] ?? '');
          if (LOCK_KEYS.has(key)) {
            throw new Error(`Refusing to publish locked note "${note.name}" (contains "${key}" row) on a Public repository.`);
          }
        }
      }
    }
    if (typeof note.markdown === 'string' && note.markdown.trim()) {
      const parsed = isRoot
        ? parseIndexNoteConfiguration(note.markdown)
        : parseNoteConfiguration(note.markdown);
      for (const [key, value] of Object.entries(parsed.properties)) {
        if (!LOCK_KEYS.has(key)) continue;
        const isPassword = key === 'password' || key === '密码';
        if (isPassword || parseBooleanProperty(value) !== false) {
          throw new Error(`Refusing to publish locked note "${note.name}" (contains "${key}" row) on a Public repository.`);
        }
      }
    }
  }
}

function isSafeSectionSlug(value) {
  return Boolean(value && value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\'));
}

function isSafeSlug(value) {
  return Boolean(value && /^[\p{L}\p{N}._~-]+$/u.test(value) && !value.startsWith('.'));
}

function splitPipeTableRow(line) {
  let value = String(line || '').trim();
  if (!value.includes('|')) return null;
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
  const cells = [];
  let cell = '';
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '\\' && value[index + 1] === '|') {
      cell += '|';
      index += 1;
    } else if (character === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function extractCustomSlugFromBody(html, markdown) {
  for (const table of [...String(html || '').matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((match) => match[0])) {
    const rows = htmlTableRows(table, false);
    if (rows.length < 2) continue;
    const header = rows[0].map((cell) => normalizeKey(cell));
    const nameIndex = header.indexOf('name');
    const valueIndex = header.indexOf('value');
    if (nameIndex === -1 || valueIndex === -1) continue;
    for (const row of rows.slice(1)) {
      if (normalizeKey(row[nameIndex]) === 'slug') {
        const value = String(row[valueIndex] || '').trim();
        if (isSafeSlug(value)) return value;
      }
    }
  }
  if (typeof markdown === 'string' && markdown.trim()) {
    const lines = markdown.split(/\r?\n/);
    let fence = null;
    for (let index = 0; index < lines.length; index += 1) {
      const fenceMatch = lines[index].match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        const length = fenceMatch[1].length;
        if (!fence) fence = { marker, length };
        else if (fence.marker === marker && length >= fence.length && /^\s*$/.test(lines[index].slice(fenceMatch[0].length))) {
          fence = null;
        }
        continue;
      }
      if (fence || index + 1 >= lines.length) continue;
      const headerCells = splitPipeTableRow(lines[index]);
      const delimiterCells = splitPipeTableRow(lines[index + 1]);
      if (
        !headerCells
        || !delimiterCells
        || headerCells.length !== delimiterCells.length
        || !delimiterCells.every((cell) => /^:?-{3,}:?$/.test(cell))
      ) {
        continue;
      }
      const header = headerCells.map((cell) => normalizeKey(cell));
      const nameIndex = header.indexOf('name');
      const valueIndex = header.indexOf('value');
      if (nameIndex === -1 || valueIndex === -1) continue;
      let end = index + 2;
      while (end < lines.length) {
        const cells = splitPipeTableRow(lines[end]);
        if (!cells || cells.length !== header.length) break;
        if (normalizeKey(cells[nameIndex]) === 'slug') {
          const value = String(cells[valueIndex] || '').trim();
          if (isSafeSlug(value)) return value;
        }
        end += 1;
      }
      index = end - 1;
    }
  }
  return '';
}

function collectNoteAliases(note, _currentRoute) {
  const pk = notePrimaryKey(note.id);
  const key = note.uuid || (pk !== null ? `p${pk}` : slugify(note.name));
  const owned = [];
  for (const entry of aliasOwnerByKey.values()) {
    if (entry.ownerKey === key) owned.push(entry.alias);
  }
  return owned.sort();
}

function replaceOutsideInlineCode(line, replacer) {
  let output = '';
  let plainStart = 0;
  let index = 0;
  while (index < line.length) {
    if (line[index] !== '`') {
      index += 1;
      continue;
    }
    let backslashes = 0;
    for (let cursor = index - 1; cursor >= 0 && line[cursor] === '\\'; cursor -= 1) backslashes += 1;
    if (backslashes % 2 === 1) {
      index += 1;
      continue;
    }
    let tickEnd = index;
    while (tickEnd < line.length && line[tickEnd] === '`') tickEnd += 1;
    const tickCount = tickEnd - index;
    let closeStart = tickEnd;
    let found = -1;
    while (closeStart < line.length) {
      if (line[closeStart] !== '`') {
        closeStart += 1;
        continue;
      }
      let closeEnd = closeStart;
      while (closeEnd < line.length && line[closeEnd] === '`') closeEnd += 1;
      if (closeEnd - closeStart === tickCount) {
        found = closeEnd;
        break;
      }
      closeStart = closeEnd;
    }
    if (found === -1) {
      index = tickEnd;
      continue;
    }
    output += replacer(line.slice(plainStart, index));
    output += line.slice(index, found);
    index = found;
    plainStart = found;
  }
  output += replacer(line.slice(plainStart));
  return output;
}

function resolveInternalNoteLinksInMarkdown(markdown) {
  const linkPattern = /(!?)\[((?:\\.|[^\]\r\n])*)\]\(([^)\s]+)(\s+"(?:\\.|[^"])*")?\)/g;
  let fence = null;
  return String(markdown || '')
    .split(/\r?\n/)
    .map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        const length = fenceMatch[1].length;
        if (!fence) fence = { marker, length };
        else if (fence.marker === marker && length >= fence.length && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
          fence = null;
        }
        return line;
      }
      if (fence) return line;
      return replaceOutsideInlineCode(line, (segment) => segment.replace(
        linkPattern,
        (full, bang, label, href, titlePart, offset) => {
          let backslashes = 0;
          for (let cursor = offset - 1; cursor >= 0 && segment[cursor] === '\\'; cursor -= 1) backslashes += 1;
          if (backslashes % 2 === 1 || bang === '!') return full;
          const internalRoute = resolveInternalNoteHref(href);
          if (!internalRoute) return full;
          return `[${label || internalRoute}](${internalRoute}${titlePart || ''})`;
        }
      ));
    })
    .join('\n');
}

function resolveInternalNoteHref(href) {
  const raw = String(href || '').trim();
  const appleNoteMatch = raw.match(/^applenotes:note\/([A-Za-z0-9-]+)/i);
  if (appleNoteMatch) {
    return publicRouteByUuid.get(appleNoteMatch[1].toLowerCase()) || '';
  }
  const coreDataMatch = raw.match(/^x-coredata:\/\/[^/]+\/ICNote\/p(\d+)/i);
  if (coreDataMatch) {
    return publicRouteByPk.get(coreDataMatch[1]) || '';
  }
  return '';
}

function protectCodeBlocksAndSpans(input, tokens) {
  const makeToken = (value) => {
    const token = `\u0000MOIRE_CODE_${tokens.length}\u0000`;
    tokens.push(value);
    return token;
  };

  // Protect fenced code blocks line-by-line (linear time, avoids regex backtracking)
  const lines = String(input || '').split('\n');
  const afterFences = [];
  let fence = null;
  let fenceBuffer = [];
  for (const line of lines) {
    const fenceMatch = line.match(/^[ \t]*(`{3,}|~{3,})/);
    if (!fence) {
      if (fenceMatch) {
        fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
        fenceBuffer = [line];
        continue;
      }
      afterFences.push(line);
      continue;
    }
    fenceBuffer.push(line);
    if (
      fenceMatch
      && fenceMatch[1][0] === fence.marker
      && fenceMatch[1].length >= fence.length
      && /^[ \t]*$/.test(line.slice(fenceMatch[0].length))
    ) {
      afterFences.push(makeToken(fenceBuffer.join('\n')));
      fence = null;
      fenceBuffer = [];
    }
  }
  if (fenceBuffer.length) {
    afterFences.push(makeToken(fenceBuffer.join('\n')));
  }

  // Protect inline code spans with equal-length backtick delimiters
  return afterFences
    .map((line) => replaceOutsideInlineCodeWithTokens(line, makeToken))
    .join('\n');
}

function replaceOutsideInlineCodeWithTokens(line, makeToken) {
  let output = '';
  let plainStart = 0;
  let index = 0;
  while (index < line.length) {
    if (line[index] !== '`') {
      index += 1;
      continue;
    }
    let backslashes = 0;
    for (let cursor = index - 1; cursor >= 0 && line[cursor] === '\\'; cursor -= 1) backslashes += 1;
    if (backslashes % 2 === 1) {
      index += 1;
      continue;
    }
    let tickEnd = index;
    while (tickEnd < line.length && line[tickEnd] === '`') tickEnd += 1;
    const tickCount = tickEnd - index;
    let closeStart = tickEnd;
    let found = -1;
    while (closeStart < line.length) {
      if (line[closeStart] !== '`') {
        closeStart += 1;
        continue;
      }
      let closeEnd = closeStart;
      while (closeEnd < line.length && line[closeEnd] === '`') closeEnd += 1;
      if (closeEnd - closeStart === tickCount) {
        found = closeEnd;
        break;
      }
      closeStart = closeEnd;
    }
    if (found === -1) {
      index = tickEnd;
      continue;
    }
    output += line.slice(plainStart, index);
    output += makeToken(line.slice(index, found));
    index = found;
    plainStart = found;
  }
  output += line.slice(plainStart);
  return output;
}

function restoreCodeBlocksAndSpans(text, tokens) {
  if (!tokens.length) return String(text || '');
  return String(text || '').replace(/\u0000MOIRE_CODE_(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? '');
}

function applyNativeNoteLinks(markdown, noteLinks) {
  const validLinks = [];
  for (const link of noteLinks) {
    const label = String(link?.displayText || '').trim();
    const targetId = String(link?.targetIdentifier || '').toLowerCase();
    if (!label || !targetId) continue;
    const targetRoute = publicRouteByUuid.get(targetId);
    if (!targetRoute) continue;
    validLinks.push({
      pattern: new RegExp(`(?<!\\[)${escapeRegExp(label)}(?!\\]|\\()`, 'u'),
      replacement: `[${label}](${targetRoute})`,
      applied: false
    });
  }
  if (!validLinks.length) return markdown;
  let fence = null;
  return String(markdown || '')
    .split(/\r?\n/)
    .map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        const length = fenceMatch[1].length;
        if (!fence) fence = { marker, length };
        else if (fence.marker === marker && length >= fence.length && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
          fence = null;
        }
        return line;
      }
      if (fence) return line;
      return replaceOutsideInlineCode(line, (segment) => {
        let next = segment;
        for (const item of validLinks) {
          if (item.applied) continue;
          const replaced = next.replace(item.pattern, item.replacement);
          if (replaced !== next) {
            next = replaced;
            item.applied = true;
          }
        }
        return next;
      });
    })
    .join('\n');
}

function htmlToMarkdown(html, context) {
  let text = String(html || '');
  text = convertImageOnlyDivs(text, context);
  text = text.replace(/<img\b[^>]*>/gi, (tag) => {
    const markdown = imageTagToMarkdown(tag, context);
    return markdown ? `\n\n${markdown}\n\n` : '\n\n';
  });

  text = text.replace(/<table\b[\s\S]*?<\/table>/gi, tableToMarkdown);
  text = convertMonoBlocks(text);
  text = convertInlineMono(text);
  const codeTokens = [];
  text = protectCodeBlocksAndSpans(text, codeTokens);
  text = text.replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, body) => {
    const level = Number(tag.slice(1));
    const heading = inlineText(body);
    return heading ? `\n\n${'#'.repeat(level)} ${heading}\n\n` : '\n\n';
  });
  text = text.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, body) => {
    const value = inlineFormattingText(body);
    if (value === ' ') return value;
    return value ? `**${value}**` : '';
  });
  text = text.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, body) => {
    const value = inlineFormattingText(body);
    if (value === ' ') return value;
    return value ? `*${value}*` : '';
  });
  text = convertAnchorTags(text);
  text = convertLists(text);
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/p\s*>/gi, '\n\n');
  text = text.replace(/<p\b[^>]*>/gi, '');
  text = text.replace(/<\/div\s*>/gi, '\n');
  text = text.replace(/<div\b[^>]*>/gi, '');
  text = stripTags(text);
  text = decodeEntities(text);
  text = text.replace(/[ \t]+\n/g, '\n');
  text = normalizeInlineMarkdownSyntax(text);
  text = text.replace(/\n{3,}/g, '\n\n');
  return restoreCodeBlocksAndSpans(text, codeTokens);
}

function convertAnchorTags(html) {
  return String(html || '').replace(/<a\b[^>]*\bhref=(["']?)([^"'\s>]+)\1[^>]*>([\s\S]*?)<\/a>/gi, (_, _quote, href, body) => {
    const label = escapeMarkdownLinkLabel(inlineText(body));
    const internalRoute = resolveInternalNoteHref(href);
    if (internalRoute) return `[${label || internalRoute}](${internalRoute})`;
    return safeHref(href) ? `[${label}](${href})` : inlineText(body);
  });
}

function escapeMarkdownLinkLabel(value) {
  return String(value || '').replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]');
}

function convertImageOnlyDivs(html, context) {
  return String(html || '').replace(/<div\b[^>]*>([\s\S]*?)<\/div>/gi, (full, inner) => {
    const imageTags = [...String(inner).matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
    if (!imageTags.length) return full;
    const nonImageContent = String(inner)
      .replace(/<img\b[^>]*>/gi, '')
      .replace(/<br\s*\/?>/gi, '')
      .replace(/&nbsp;?/gi, ' ')
      .replace(/\s+/g, '')
      .trim();
    if (nonImageContent) return full;
    const images = imageTags.map((tag) => imageTagToMarkdown(tag, context)).filter(Boolean);
    if (!images.length) return '\n\n';
    if (images.length === 1) return `\n\n${images[0]}\n\n`;
    return `\n\n::moire-gallery\n${images.join('\n')}\n::\n\n`;
  });
}

function extractHtmlAttr(tag, attrName) {
  const match = String(tag || '').match(new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i'));
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

function cleanImageCaption(value) {
  const text = String(value || '').replace(/[\r\n]+/g, ' ').trim();
  if (!text) return '';
  if (/^(?:img|dsc|pxl|photo|image|attachment|screenshot)[-_ ]?\d*\.(?:jpe?g|png|heic|heif|webp|gif|avif)$/i.test(text)) {
    return '';
  }
  if (/^[0-9a-f]{24,}\.(?:jpe?g|png|heic|heif|webp|gif|avif)$/i.test(text)) {
    return '';
  }
  return text;
}

function formatMarkdownImage(alt, href, title) {
  const safeAlt = alt.replaceAll('\\', '\\\\').replaceAll(']', '\\]');
  if (title) {
    const safeTitle = title.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return `![${safeAlt}](${href} "${safeTitle}")`;
  }
  return `![${safeAlt}](${href})`;
}

function resolveMoireMediaInMarkdown(markdown, context) {
  const mediaRoot = resolve(inputDir, 'media');
  const pattern = /!\[((?:\\.|[^\]\r\n])*)\]\(moire-media:\/\/media\/([A-Za-z0-9._-]+)(\s+"(?:\\.|[^"])*")?\)/gi;
  let fence = null;
  return String(markdown || '')
    .split(/\r?\n/)
    .map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        const length = fenceMatch[1].length;
        if (!fence) fence = { marker, length };
        else if (fence.marker === marker && length >= fence.length && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
          fence = null;
        }
        return line;
      }
      if (fence) return line;
      return line.replace(pattern, (_match, alt, filename, titlePart) => {
        const sourcePath = resolve(mediaRoot, filename);
        if (!sourcePath.startsWith(`${mediaRoot}${sep}`) || !existsSync(sourcePath)) {
          throw new Error(`Missing externalized image referenced by snapshot: ${sourcePath}`);
        }
        const targetPath = resolve(contentMediaDir, filename);
        const bytes = syncManagedMediaFile(sourcePath, targetPath);
        const href = relative(dirname(context.sourcePath), targetPath).replaceAll('\\', '/');
        report.media.push({ noteId: context.noteId, href, bytes });
        return `![${alt}](${href}${titlePart || ''})`;
      });
    })
    .join('\n');
}

function imageTagToMarkdown(tag, context) {
  const externalMatch = String(tag || '').match(/\bsrc=(["'])moire-media:\/\/media\/([A-Za-z0-9._-]+)\1/i);
  const alt = cleanImageCaption(extractHtmlAttr(tag, 'alt'));
  const title = cleanImageCaption(extractHtmlAttr(tag, 'title'));

  if (externalMatch) {
    const filename = externalMatch[2];
    const sourcePath = resolve(inputDir, 'media', filename);
    if (!existsSync(sourcePath)) {
      throw new Error(`Missing externalized image referenced by snapshot: ${sourcePath}`);
    }
    const targetPath = resolve(contentMediaDir, filename);
    const bytes = syncManagedMediaFile(sourcePath, targetPath);
    const href = relative(dirname(context.sourcePath), targetPath).replaceAll('\\', '/');
    report.media.push({ noteId: context.noteId, href, bytes });
    return formatMarkdownImage(alt, href, title);
  }

  const dataMatch = String(tag || '').match(/<img\b[^>]*\bsrc=(["'])(data:image\/([^;]+);base64,([\s\S]*?))\1[^>]*>/i);
  if (!dataMatch) return '';
  const mime = dataMatch[3];
  const base64 = dataMatch[4];
  const normalizedBase64 = String(base64).replace(/\s+/g, '');
  const buffer = Buffer.from(normalizedBase64, 'base64');
  const ext = extensionForImage(mime, buffer);
  const hash = createHash('md5').update(buffer).digest('hex');
  const filePath = resolve(contentMediaDir, `${hash}.${ext}`);
  writeManagedFile(filePath, buffer, 'media');
  const href = relative(dirname(context.sourcePath), filePath).replaceAll('\\', '/');
  report.media.push({ noteId: context.noteId, href, bytes: buffer.length });
  return formatMarkdownImage(alt, href, title);
}

function attachmentsToMarkdown(attachments, context) {
  if (!Array.isArray(attachments) || !attachments.length) return '';
  return orderAttachmentsByCreation(attachments)
    .map((attachment) => attachmentToMarkdown(attachment, context))
    .filter(Boolean)
    .join('\n\n');
}

function orderAttachmentsByCreation(attachments) {
  const indexed = attachments.map((attachment, index) => ({ attachment, index }));
  if (!indexed.every(({ attachment }) => Number(attachment?.creationDate) > 0)) {
    return attachments;
  }
  return indexed
    .sort((left, right) => (
      Number(left.attachment.creationDate) - Number(right.attachment.creationDate)
      || left.index - right.index
    ))
    .map(({ attachment }) => attachment);
}

function attachmentToMarkdown(attachment, context) {
  let sourcePath = '';
  let buffer = null;
  if (attachment?.mediaPath) {
    const rawMediaPath = String(attachment.mediaPath);
    if (!/^media\/attachments\/[0-9a-f]{32}\.[a-z0-9]+$/i.test(rawMediaPath)) {
      throw new Error(`Unsafe attachment mediaPath rejected: ${rawMediaPath}`);
    }
    const attachmentsRoot = resolve(inputDir, 'media', 'attachments');
    sourcePath = resolve(inputDir, rawMediaPath);
    if (!sourcePath.startsWith(`${attachmentsRoot}${sep}`) || !existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
      throw new Error(`Missing or invalid externalized attachment referenced by snapshot: ${rawMediaPath}`);
    }
    buffer = readFileSync(sourcePath);
  } else {
    const base64 = String(attachment?.dataBase64 || '').replace(/\s+/g, '');
    if (!base64) return '';
    buffer = Buffer.from(base64, 'base64');
  }
  if (!buffer.length) return '';
  const kind = normalizeAttachmentKind(attachment.kind);
  const extension = normalizeAttachmentExtension(attachment.extension, attachment.mime, kind);
  if (extension === 'svg') {
    throw new Error(`SVG attachments are not permitted for security reasons: ${String(attachment.title || attachment.filename || 'attachment')}`);
  }
  const hash = createHash('md5').update(buffer).digest('hex');
  const filePath = resolve(contentMediaDir, 'attachments', `${hash}.${extension}`);
  if (sourcePath) {
    syncManagedMediaFile(sourcePath, filePath, buffer);
  } else {
    writeManagedFile(filePath, buffer, 'media');
  }
  const href = relative(dirname(context.sourcePath), filePath).replaceAll('\\', '/');
  const title = String(attachment.title || attachment.filename || 'Attachment').trim();
  const lines = [
    '::moire-attachment',
    `type: ${kind}`,
    `title: ${escapeAttachmentValue(title)}`,
    `href: ${href}`,
    `mime: ${escapeAttachmentValue(String(attachment.mime || ''))}`,
    `size: ${Number(attachment.size) || buffer.length}`
  ];
  if (Number(attachment.duration) > 0) lines.push(`duration: ${Number(attachment.duration)}`);
  lines.push('::');
  report.attachments.push({
    noteId: context.noteId,
    title,
    type: kind,
    href,
    bytes: buffer.length
  });
  return lines.join('\n');
}

function normalizeAttachmentKind(value) {
  const kind = String(value || '').toLowerCase();
  return ['audio', 'pdf', 'video', 'file'].includes(kind) ? kind : 'file';
}

function normalizeAttachmentExtension(extension, mime, kind) {
  const ext = String(extension || '').toLowerCase().replace(/^\./, '').replace(/[^a-z0-9]+/g, '');
  if (ext) return ext === 'jpeg' ? 'jpg' : ext;
  const value = String(mime || '').toLowerCase();
  if (value.includes('pdf')) return 'pdf';
  if (value.includes('mpeg')) return kind === 'audio' ? 'mp3' : 'mp4';
  if (value.includes('mp4')) return kind === 'audio' ? 'm4a' : 'mp4';
  if (value.includes('quicktime')) return 'mov';
  if (value.includes('wav')) return 'wav';
  if (value.includes('ogg')) return 'ogg';
  return 'bin';
}

function escapeAttachmentValue(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function convertLists(html) {
  const source = String(html || '');
  const tokenPattern = /<(ul|ol)\b([^>]*)>|<\/(ul|ol)>|<li\b[^>]*>|<\/li>/gi;
  let output = '';
  let cursor = 0;
  const stack = [];
  let inItem = false;
  let itemBuffer = '';

  const currentIndent = () => stack.slice(0, -1).reduce((total, entry) => total + entry.indentWidth, 0);

  const flushItem = () => {
    if (!inItem) return;
    inItem = false;
    const body = listItemText(itemBuffer);
    itemBuffer = '';
    if (!body) return;
    const top = stack[stack.length - 1] ?? { ordered: false, count: 0, indentWidth: 2 };
    const marker = top.ordered ? `${top.count}.` : '-';
    top.count += 1;
    top.indentWidth = marker.length + 1;
    const indent = ' '.repeat(currentIndent());
    output += `\n${indent}${marker} ${body}`;
  };

  let match;
  while ((match = tokenPattern.exec(source)) !== null) {
    const chunk = source.slice(cursor, match.index);
    const token = match[0].toLowerCase();
    if (inItem) itemBuffer += chunk;
    else output += chunk;

    if (token.startsWith('<ul') || token.startsWith('<ol')) {
      flushItem();
      const ordered = token.startsWith('<ol');
      const startMatch = ordered ? String(match[2] || '').match(/\bstart\s*=\s*["']?(\d+)/i) : null;
      const start = startMatch ? Number(startMatch[1]) : 1;
      stack.push({ ordered, count: Number.isFinite(start) ? start : 1, indentWidth: ordered ? 3 : 2 });
    } else if (token.startsWith('</ul') || token.startsWith('</ol')) {
      flushItem();
      stack.pop();
      if (!stack.length) output += '\n';
    } else if (token.startsWith('<li')) {
      flushItem();
      inItem = true;
      itemBuffer = '';
    } else if (token.startsWith('</li')) {
      flushItem();
    }
    cursor = match.index + match[0].length;
  }

  flushItem();
  output += source.slice(cursor);
  return output;
}

function listItemText(html) {
  return normalizeInlineMarkdownSyntax(decodeEntities(stripTags(String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?div\b[^>]*>/gi, ' '))))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeInlineMarkdownSyntax(value) {
  return String(value || '')
    .replace(/\*\*([^*\n]+)\*\*\*\*([^*\n]+)\*\*/g, '**$1$2**')
    .replace(/\*\{4,}/g, '');
}

function convertMonoBlocks(html) {
  const lines = [];
  const divPattern = /<div\b[^>]*>([\s\S]*?)<\/div>/gi;
  let output = '';
  let cursor = 0;
  let match;
  while ((match = divPattern.exec(html)) !== null) {
    const before = html.slice(cursor, match.index);
    const divHtml = match[0];
    const inner = match[1];
    const monoLine = monoOnlyLine(inner);
    if (monoLine === null) {
      output += flushMonoLines(lines);
      output += before + divHtml;
    } else {
      if (hasBlockSeparator(before)) output += flushMonoLines(lines);
      output += before;
      lines.push(monoLine);
    }
    cursor = match.index + divHtml.length;
  }
  output += flushMonoLines(lines);
  output += html.slice(cursor);
  return output;
}

function hasBlockSeparator(html) {
  return /<(?:ul|ol|li|h[1-6]|table)\b/i.test(String(html || ''));
}

function flushMonoLines(lines) {
  if (!lines.length) return '';
  const code = lines.splice(0, lines.length).join('\n');
  return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
}

function monoOnlyLine(innerHtml) {
  const value = String(innerHtml || '');
  const isMono = /<tt\b|<font\b[^>]*face=(["'])?[^"'>]*Courier/i.test(value);
  if (!isMono) return null;
  const outsideMono = value
    .replace(/<font\b[^>]*face=(["'])?[^"'>]*Courier[^>]*>[\s\S]*?<\/font>/gi, '')
    .replace(/<tt\b[^>]*>[\s\S]*?<\/tt>/gi, '');
  if (inlineText(outsideMono)) return null;
  const withoutLineBreaks = value.replace(/<br\s*\/?>/gi, '');
  const text = decodeEntities(stripTags(withoutLineBreaks)).replace(/\u00a0/g, ' ');
  return text.trimEnd();
}

function convertInlineMono(html) {
  return String(html || '')
    .replace(/<tt\b[^>]*>([\s\S]*?)<\/tt>/gi, (_, body) => inlineCode(body))
    .replace(/<font\b[^>]*face=(["'])?[^"'>]*Courier[^>]*>([\s\S]*?)<\/font>/gi, (_, _quote, body) => inlineCode(body));
}

function inlineCode(html) {
  const code = decodeEntities(stripTags(String(html || ''))).replace(/\s+/g, ' ').trim();
  if (!code) return '';
  return `\`${code.replace(/`/g, '\\`')}\``;
}

function tableCellMarkdown(html) {
  const withInlineCode = convertInlineMono(String(html || '').replace(/<br\s*\/?>/gi, '\n'));
  const codeTokens = [];
  const protectedText = protectCodeBlocksAndSpans(withInlineCode, codeTokens);
  const converted = convertAnchorTags(protectedText);
  const cleaned = decodeEntities(stripTags(converted)).replace(/[ \t]+/g, ' ').trim();
  return restoreCodeBlocksAndSpans(cleaned, codeTokens);
}

function tableToMarkdown(tableHtml) {
  const rows = htmlTableRows(tableHtml, true);
  if (!rows.length || !rows[0].length) return '\n\n';
  const width = Math.max(...rows.map((row) => row.length));
  const normalized = rows.map((row) => [...row, ...Array(width - row.length).fill('')]);
  const header = normalized[0];
  const body = normalized.slice(1);
  return `\n\n| ${header.map(escapeTableCell).join(' | ')} |\n| ${header.map(() => '---').join(' | ')} |\n${body.map((row) => `| ${row.map(escapeTableCell).join(' | ')} |`).join('\n')}\n\n`;
}

function htmlTableRows(tableHtml, keepLinks = false) {
  return [...String(tableHtml || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((row) => [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => (
      keepLinks ? tableCellMarkdown(cell[1]) : inlineText(cell[1])
    )))
    .filter((row) => row.length);
}

function inlineText(html) {
  return decodeEntities(stripTags(String(html || ''))).replace(/\s+/g, ' ').trim();
}

function inlineFormattingText(html) {
  const source = String(html || '');
  const value = decodeEntities(stripTags(source)).replace(/\u00a0/g, ' ');
  if (!value.trim()) return /<br\b/i.test(source) ? '' : (value ? ' ' : '');
  return value.replace(/\s+/g, ' ').trim();
}

function stripTags(value) {
  return value.replace(/<[^>]+>/g, '');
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

function frontmatter({ title, created, updated, tags = [], aliases = [], pinned = false, slug = '' }) {
  const lines = ['---'];
  if (title) lines.push(`title: ${yamlString(title)}`);
  if (slug) lines.push(`slug: ${yamlString(slug)}`);
  if (created) lines.push(`created: ${isoTimestamp(created)}`);
  if (updated) lines.push(`updated: ${isoTimestamp(updated)}`);
  const normalizedTags = [...new Set((Array.isArray(tags) ? tags : [])
    .map((tag) => String(tag || '').trim().replace(/^#+/, ''))
    .filter(Boolean))];
  if (normalizedTags.length) lines.push(`tags: ${normalizedTags.map(yamlString).join(', ')}`);
  const normalizedAliases = [...new Set((Array.isArray(aliases) ? aliases : [])
    .map((alias) => String(alias || '').trim())
    .filter(Boolean))];
  if (normalizedAliases.length) lines.push(`aliases: ${normalizedAliases.map(yamlString).join(', ')}`);
  if (pinned === true) lines.push('pinned: yes');
  lines.push('---', '');
  return `${lines.join('\n')}\n`;
}

function isoTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : date.toISOString();
}

function titleForIndex(sectionSlug, fallback) {
  if (!sectionSlug) return siteConfig.site?.title || fallback;
  for (const [name, slug] of sectionSlugs.entries()) {
    if (slug === sectionSlug) return name;
  }
  return fallback;
}

function normalizeMarkdownBody(markdown, noteName) {
  let value = String(markdown || '').replace(/^\uFEFF/, '').trim();
  value = value
    .split(/\r?\n/)
    .map((line) => {
      const heading = line.match(/^\s*\*\*(#{1,6}\s+.*?)\*\*\s*$/);
      return heading ? heading[1] : line;
    })
    .join('\n');

  const escapedName = escapeRegExp(String(noteName || '').trim());
  if (escapedName) {
    const titlePatterns = [
      new RegExp(`^#{1,6}\\s+${escapedName}\\s*\\n+`, 'iu'),
      new RegExp(`^\\*\\*#{1,6}\\s+${escapedName}\\*\\*\\s*\\n+`, 'iu'),
      new RegExp(`^\\*\\*${escapedName}\\*\\*\\s*\\n+`, 'iu')
    ];
    let changed = true;
    while (changed) {
      changed = false;
      for (const pattern of titlePatterns) {
        if (pattern.test(value)) {
          value = value.replace(pattern, '').trimStart();
          changed = true;
        }
      }
    }
  }

  value = value.replace(/^(?:#\s*\n+)+/, '');
  value = value.replace(/\n{3,}/g, '\n\n');
  return value;
}

function normalizeRootIndexMarkdown(markdown) {
  return String(markdown || '');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

function stableId(note) {
  return String(note.id || note.name).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'note';
}

function notePrimaryKey(id) {
  const match = String(id || '').match(/\/p(\d+)$/);
  return match ? Number(match[1]) : null;
}

function safeReadJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function rootFingerprint(root) {
  const normalizedName = normalizeFolderKey(String(root?.name || ''));
  return createHash('sha256')
    .update(String(normalizedName || root?.id || 'moire-public-root'))
    .digest('hex');
}

function atomicWriteFile(targetPath, data) {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, data);
  renameSync(tempPath, targetPath);
}

function recordGeneratedFile(filePath, kind, buffer) {
  const path = relative(contentDir, filePath).replaceAll('\\', '/');
  const digest = createHash('sha256').update(buffer).digest('hex');
  const key = path.normalize('NFC').toLocaleLowerCase();
  const existing = generatedFiles.get(key);
  if (existing && (existing.kind !== kind || existing.digest !== digest || existing.path !== path)) {
    throw new Error(`Generated file collision: ${existing.path} and ${path}`);
  }
  generatedFiles.set(key, { path, kind, digest });
}

function syncManagedMediaFile(sourcePath, targetPath, preloadedBuffer = null) {
  const srcStat = statSync(sourcePath);
  let upToDate = false;
  try {
    const destStat = statSync(targetPath);
    upToDate = destStat.isFile()
      && destStat.size === srcStat.size
      && Math.floor(destStat.mtimeMs) === Math.floor(srcStat.mtimeMs);
  } catch {
    upToDate = false;
  }
  if (!upToDate) {
    mkdirSync(dirname(targetPath), { recursive: true });
    copyFileSync(sourcePath, targetPath);
    try {
      utimesSync(targetPath, srcStat.atime, srcStat.mtime);
    } catch {
      // Preserving source mtime is best-effort on filesystems without utimes support.
    }
  }
  const buffer = preloadedBuffer ?? readFileSync(sourcePath);
  recordGeneratedFile(targetPath, 'media', buffer);
  return srcStat.size;
}

function pruneStaleMediaFiles(mediaDirectory, filesMap) {
  if (!existsSync(mediaDirectory)) return;
  const directories = [];
  const stack = [mediaDirectory];
  while (stack.length) {
    const current = stack.pop();
    if (current !== mediaDirectory) directories.push(current);
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = resolve(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const relKey = relative(contentDir, fullPath).replaceAll('\\', '/').normalize('NFC').toLocaleLowerCase();
      if (!filesMap.has(relKey)) {
        rmSync(fullPath, { force: true });
      }
    }
  }
  for (const dir of directories.sort((left, right) => right.length - left.length)) {
    try {
      if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on already-removed directories.
    }
  }
}

function writeManagedFile(filePath, content, kind) {
  mkdirSync(dirname(filePath), { recursive: true });
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
  let unchanged = false;
  try {
    const info = statSync(filePath);
    if (info.isFile() && info.size === buffer.length) {
      unchanged = Buffer.compare(readFileSync(filePath), buffer) === 0;
    }
  } catch {
    unchanged = false;
  }
  if (!unchanged) {
    writeFileSync(filePath, buffer);
  }
  recordGeneratedFile(filePath, kind, buffer);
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

function normalizedTitle(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z]/g, '');
}

function isDraft(value) {
  return String(value || '').trim().startsWith('_');
}

function escapeTableCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\s*\n+\s*/g, ' ');
}

function safeHref(href) {
  return /^(https?:\/\/|mailto:|\/|\.\/|\.\.\/)/i.test(String(href || ''));
}

function extensionForImage(mime, buffer) {
  return extensionForSignature(buffer) || extensionForMime(mime);
}

function extensionForSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return '';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 6).toString('ascii').startsWith('GIF8')) return 'gif';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brandText = buffer.subarray(8, Math.min(buffer.length, 64)).toString('ascii');
    if (/avif|avis/.test(brandText)) return 'avif';
    if (/heic|heix|hevc|hevx|mif1|msf1/.test(brandText)) return 'heic';
  }
  return '';
}

function extensionForMime(mime) {
  const value = String(mime || '').toLowerCase();
  if (value.includes('avif')) return 'avif';
  if (value.includes('heic') || value.includes('heif')) return 'heic';
  if (value.includes('jpeg') || value.includes('jpg')) return 'jpg';
  if (value.includes('gif')) return 'gif';
  if (value.includes('webp')) return 'webp';
  if (value.includes('svg')) return 'svg';
  return 'png';
}
