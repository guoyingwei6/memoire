#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  normalizePropertyName,
  parseBooleanProperty,
  parseIndexNoteConfiguration,
  parseNoteConfiguration
} from '../../src/lib/config/index-note.js';

const MAX_LOG_BYTES = 5 * 1024 * 1024;

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  if (!key.startsWith('--')) continue;
  const value = process.argv[index + 1] && !process.argv[index + 1].startsWith('--')
    ? process.argv[++index]
    : 'true';
  args.set(key.slice(2), value);
}

const snapshot = args.get('snapshot') || 'notes-export/public-notes.json';
const branch = args.get('branch') || 'main';
const remote = args.get('remote') || 'origin';
const push = args.get('push') === 'true';
const dryRun = args.get('dry-run') === 'true';
const skipExport = args.get('skip-export') === 'true';
const syncRemote = args.get('sync-remote') !== 'false';
const rootFolder = args.get('root') || process.env.MEMOIRE_NOTES_ROOT || 'Memoire';
const commitPrefix = args.get('commit-prefix') || 'Sync Apple Notes snapshot';

function rotateLogIfNeeded(filePath, maxBytes = MAX_LOG_BYTES) {
  try {
    const info = statSync(filePath);
    if (info.isFile() && info.size > maxBytes) {
      renameSync(filePath, `${filePath}.1`);
    }
  } catch {
    // Log file does not exist yet or cannot be rotated.
  }
}

function run(command, commandArgs, options = {}) {
  const printable = [command, ...commandArgs].join(' ');
  if (dryRun && options.mutates) {
    console.log(`[dry-run] ${printable}`);
    return { status: 0, stdout: '', stderr: '' };
  }
  const defaultTimeout = (command === 'git' || command === 'gh') ? 30_000 : 120_000;
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
    timeout: options.timeout ?? defaultTimeout,
    env: {
      ...process.env,
      ...(command === 'git' ? { GIT_TERMINAL_PROMPT: '0' } : {}),
      ...options.env
    }
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    if (options.capture && result.stderr) process.stderr.write(result.stderr);
    throw new Error(`Command failed (${result.status}): ${printable}`);
  }
  return result;
}

function output(command, commandArgs) {
  return run(command, commandArgs, { capture: true }).stdout.trim();
}

function porcelain(paths = []) {
  const result = run('git', ['status', '--porcelain', '--', ...paths], { capture: true });
  return result.stdout.trim();
}

function stagedFiles() {
  const result = run('git', ['diff', '--cached', '--name-only', '-z'], { capture: true });
  return result.stdout.split('\0').filter(Boolean);
}

function assertNoStagedFiles(stage) {
  const files = stagedFiles();
  if (files.length) {
    throw new Error(`Refusing to publish with staged files ${stage}: ${files.join(', ')}`);
  }
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Unable to read ${label} ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function allNotes(snapshotData) {
  return [
    ...(snapshotData?.root?.notes ?? []),
    ...(snapshotData?.sections ?? []).flatMap((section) => section.notes ?? [])
  ];
}

function snapshotMetrics(snapshotData) {
  const notes = allNotes(snapshotData);
  return {
    notes: notes.length,
    tags: notes.reduce((sum, note) => sum + (Array.isArray(note.tags) ? note.tags.length : 0), 0),
    attachments: notes.reduce((sum, note) => sum + (Array.isArray(note.attachments) ? note.attachments.length : 0), 0),
    images: notes.reduce((sum, note) => sum + (String(note.body || '').match(/<img\b/gi)?.length ?? 0), 0)
  };
}

function maxDropRatio() {
  const value = Number(args.get('max-drop-ratio') ?? process.env.MOIRE_NOTES_MAX_DROP_RATIO ?? '0.5');
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new Error(`Invalid max drop ratio "${value}". Use a number from 0 (no decrease) to less than 1.`);
  }
  return value;
}

function assertSnapshotHealth(previous, current) {
  const diagnostics = current?.exportDiagnostics;
  if (diagnostics && diagnostics.status !== 'ok') {
    throw new Error(`Notes export is degraded: ${(diagnostics.reasons ?? []).join('; ') || 'see logs/notes-export-last.json'}`);
  }

  const previousMetrics = previous ? snapshotMetrics(previous) : null;
  if (!previousMetrics) return { previous: null, current: snapshotMetrics(current), drops: [] };

  const currentMetrics = snapshotMetrics(current);
  const threshold = maxDropRatio();
  const drops = Object.entries(previousMetrics).flatMap(([kind, previousCount]) => {
    const currentCount = currentMetrics[kind];
    if (!previousCount || currentCount >= previousCount * (1 - threshold)) return [];
    return [{ kind, previous: previousCount, current: currentCount, ratio: 1 - currentCount / previousCount }];
  });
  if (drops.length) {
    throw new Error(`Notes export dropped more than ${(threshold * 100).toFixed(0)}%: ${drops.map((drop) => `${drop.kind} ${drop.previous} -> ${drop.current}`).join(', ')}`);
  }
  return { previous: previousMetrics, current: currentMetrics, drops };
}

function listMediaFiles(mediaDirectory) {
  const files = new Set();
  if (!existsSync(mediaDirectory)) return files;
  const stack = [mediaDirectory];
  while (stack.length) {
    const directory = stack.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const filePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        stack.push(filePath);
        continue;
      }
      if (entry.isFile()) files.add(resolve(filePath));
    }
  }
  return files;
}

function cleanupNewFiles(mediaDirectory, beforeFiles) {
  for (const filePath of listMediaFiles(mediaDirectory)) {
    if (!beforeFiles.has(filePath)) rmSync(filePath, { force: true });
  }
}

function pruneUnreferencedMedia(mediaDirectory, snapshotData) {
  if (!existsSync(mediaDirectory)) return 0;
  const referenced = new Set();
  for (const note of allNotes(snapshotData)) {
    for (const match of String(note.body || '').matchAll(/moire-media:\/\/media\/([A-Za-z0-9._-]+)/g)) {
      referenced.add(resolve(join(mediaDirectory, match[1])));
    }
    for (const attachment of note.attachments ?? []) {
      if (attachment?.mediaPath) {
        referenced.add(resolve(join(dirname(mediaDirectory), attachment.mediaPath)));
      }
    }
  }
  let removed = 0;
  for (const filePath of listMediaFiles(mediaDirectory)) {
    if (!referenced.has(filePath)) {
      rmSync(filePath, { force: true });
      removed += 1;
    }
  }
  return removed;
}

function assertOnlyExportCommitsAhead(exportPrefix) {
  const aheadResult = run('git', ['rev-list', '--count', `${remote}/${branch}..HEAD`], { capture: true });
  const ahead = Number(aheadResult.stdout.trim());
  if (!Number.isFinite(ahead) || ahead <= 0) return 0;
  const logResult = run('git', ['log', '--name-only', '--pretty=format:', `${remote}/${branch}..HEAD`], { capture: true });
  const touchedFiles = [...new Set(logResult.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
  const disallowed = touchedFiles.filter((file) => file !== exportPrefix && !file.startsWith(`${exportPrefix}/`));
  if (disallowed.length) {
    throw new Error(`Refusing to auto-push non-export commits ahead of ${remote}/${branch}: ${disallowed.join(', ')}`);
  }
  return ahead;
}

function readCommittedSnapshot(repoPath) {
  const result = run('git', ['show', `HEAD:${repoPath}`], { capture: true, allowFailure: true });
  if (result.status !== 0 || !result.stdout.trim()) return null;
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Unable to parse committed baseline snapshot HEAD:${repoPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const LOCK_KEYS = new Set(['password', '密码', 'locked', '锁定', 'private']);

function isDraftTitle(value) {
  return String(value || '').trim().startsWith('_');
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (match, code) => {
      const point = Number(code);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/&#x([\da-f]+);/gi, (match, code) => {
      const point = Number.parseInt(code, 16);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/&amp;/gi, '&');
}

function htmlToPlainLines(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:div|p|li|tr|h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );
}

function textHasLockConfig(text, isRoot) {
  if (!String(text || '').trim()) return false;
  let parsed;
  try {
    parsed = isRoot
      ? parseIndexNoteConfiguration(text)
      : parseNoteConfiguration(text);
  } catch (error) {
    if (error instanceof Error && /lock table/i.test(error.message)) return true;
    return false;
  }
  for (const [key, value] of Object.entries(parsed.properties)) {
    if (!LOCK_KEYS.has(key)) continue;
    if (key === 'password' || key === '密码' || parseBooleanProperty(value) !== false) {
      return true;
    }
  }
  return false;
}

function hasLockedNoteInSnapshot(snapshotData) {
  const candidates = [
    ...(snapshotData?.root?.notes ?? []).map((note) => ({ note, isRoot: true })),
    ...(snapshotData?.sections ?? []).flatMap((section) => (section.notes ?? [])
      .filter((note) => !isDraftTitle(note.name))
      .map((note) => ({ note, isRoot: false })))
  ];
  for (const { note, isRoot } of candidates) {
    for (const table of [...String(note.body || '').matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((match) => match[0])) {
      const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
        .map((row) => [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)]
          .map((cell) => decodeHtmlEntities(cell[1].replace(/<[^>]+>/g, '')).trim()))
        .filter((row) => row.length);
      if (!rows.length) continue;
      const header = rows[0].map((cell) => normalizePropertyName(cell));
      const nameIndex = header.indexOf('name');
      const valueIndex = header.indexOf('value');
      const isSettingsHeader = rows.length >= 2 && nameIndex !== -1 && valueIndex !== -1;
      for (const row of isSettingsHeader ? rows.slice(1) : rows) {
        if (isSettingsHeader) {
          if (row.length !== header.length && row.some((cell) => LOCK_KEYS.has(normalizePropertyName(cell)))) {
            return true;
          }
          const key = normalizePropertyName(row[nameIndex] ?? '');
          if (!LOCK_KEYS.has(key)) continue;
          if (key === 'password' || key === '密码' || parseBooleanProperty(row[valueIndex] ?? '') !== false) {
            return true;
          }
        } else if (LOCK_KEYS.has(normalizePropertyName(row[0] ?? ''))) {
          return true;
        }
      }
    }
    if (typeof note.markdown === 'string' && textHasLockConfig(note.markdown, isRoot)) {
      return true;
    }
    if (textHasLockConfig(htmlToPlainLines(note.body), isRoot)) {
      return true;
    }
  }
  return false;
}

function parseGitHubRepo(remoteUrl) {
  const match = String(remoteUrl || '').trim().match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return match ? { owner: match[1], repo: match[2] } : null;
}

async function assertNotPublicGitHubRepoIfLocked(snapshotData) {
  if (!push || dryRun || !hasLockedNoteInSnapshot(snapshotData)) return;
  const remoteRes = run('git', ['remote', 'get-url', remote], { capture: true, allowFailure: true });
  if (remoteRes.status !== 0) {
    throw new Error(`Unable to determine git remote "${remote}" while verifying visibility for locked notes.`);
  }
  const remoteUrl = remoteRes.stdout.trim();
  if (!/github\.com/i.test(remoteUrl)) return;
  const repoInfo = parseGitHubRepo(remoteUrl);
  if (!repoInfo) {
    throw new Error(`Unable to parse GitHub owner/repo from remote "${remoteUrl}" while verifying visibility for locked notes.`);
  }
  const ghRes = spawnSync('gh', ['api', `repos/${repoInfo.owner}/${repoInfo.repo}`, '--jq', '.private'], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 15_000
  });
  if (!ghRes.error && ghRes.status === 0) {
    const visibility = ghRes.stdout.trim();
    if (visibility === 'true') return;
    if (visibility === 'false') {
      throw new Error(
        `Refusing to commit or push locked notes to Public GitHub repository ${repoInfo.owner}/${repoInfo.repo}.`
      );
    }
  }
  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${repoInfo.owner}/${repoInfo.repo}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'memoire-macos-publish'
      },
      signal: AbortSignal.timeout(5000)
    });
  } catch (error) {
    throw new Error(
      `Unable to verify GitHub repository visibility for ${repoInfo.owner}/${repoInfo.repo} while publishing locked notes: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (response.status === 404) return;
  if (!response.ok) {
    throw new Error(
      `Unable to verify GitHub repository visibility for ${repoInfo.owner}/${repoInfo.repo} (HTTP ${response.status}) while publishing locked notes.`
    );
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(
      `Invalid JSON from GitHub API when verifying visibility for ${repoInfo.owner}/${repoInfo.repo} while publishing locked notes.`
    );
  }
  if (typeof payload?.private !== 'boolean') {
    throw new Error(
      `GitHub API did not return a boolean "private" field for ${repoInfo.owner}/${repoInfo.repo} while publishing locked notes.`
    );
  }
  if (payload.private === false) {
    throw new Error(
      `Refusing to commit or push locked notes to Public GitHub repository ${repoInfo.owner}/${repoInfo.repo}.`
    );
  }
}

const currentBranch = output('git', ['branch', '--show-current']);
if (currentBranch !== branch) {
  throw new Error(`Refusing to publish from branch "${currentBranch}". Expected "${branch}".`);
}

assertNoStagedFiles('before pull/export');

const repoRoot = resolve(output('git', ['rev-parse', '--show-toplevel']));
const snapshotPath = resolve(snapshot);
const snapshotDir = dirname(snapshotPath);
const mediaPath = resolve(join(snapshotDir, 'media'));
const routesPath = resolve(join(snapshotDir, 'note-routes.json'));
const snapshotRepoPath = relative(repoRoot, snapshotPath).split(sep).join('/');
const mediaRepoPath = relative(repoRoot, mediaPath).split(sep).join('/');
const routesRepoPath = relative(repoRoot, routesPath).split(sep).join('/');

for (const repoPath of [snapshotRepoPath, mediaRepoPath, routesRepoPath]) {
  if (!repoPath || repoPath.startsWith('../') || repoPath === '..') {
    throw new Error(`Publish path must be inside the repository: ${repoPath}`);
  }
}

const publishRepoPaths = [snapshotRepoPath, mediaRepoPath, routesRepoPath];
const exportPrefix = relative(repoRoot, snapshotDir).split(sep).join('/');
const logDir = resolve(repoRoot, 'logs');
rotateLogIfNeeded(resolve(logDir, 'launchd.out.log'));
rotateLogIfNeeded(resolve(logDir, 'launchd.err.log'));
rotateLogIfNeeded(resolve(logDir, 'notes-export-last.json'));
rotateLogIfNeeded(resolve(logDir, 'notes-publish-last.json'));

if (syncRemote && !dryRun) {
  run('git', ['fetch', remote, branch], {
    mutates: true,
    timeout: 30_000,
    env: { GIT_TERMINAL_PROMPT: '0' }
  });
}

function isInsideExportPrefix(filePath) {
  return filePath === exportPrefix || filePath.startsWith(`${exportPrefix}/`);
}

function hasDirtyTrackedOutsideExport() {
  const statusLines = run('git', ['status', '--porcelain', '--untracked-files=no'], { capture: true })
    .stdout.split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean);
  return statusLines.some((line) => {
    const filePath = line.slice(3).trim();
    return filePath && !isInsideExportPrefix(filePath);
  });
}

function pullRebaseWithConflictRecovery({ allowReset }) {
  const rebaseRes = run('git', ['pull', '--rebase', remote, branch], {
    mutates: true,
    allowFailure: true,
    capture: true,
    timeout: 30_000,
    env: { GIT_TERMINAL_PROMPT: '0' }
  });
  if (rebaseRes.status === 0) return { conflictRecovered: false };

  const conflictedFiles = run('git', ['diff', '--name-only', '--diff-filter=U'], {
    capture: true,
    allowFailure: true
  }).stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  const onlyExportConflicts = conflictedFiles.length > 0 && conflictedFiles.every(isInsideExportPrefix);
  run('git', ['rebase', '--abort'], { mutates: true, allowFailure: true, timeout: 30_000 });

  if (!allowReset || !onlyExportConflicts) {
    if (rebaseRes.stderr) process.stderr.write(rebaseRes.stderr);
    throw new Error(`git pull --rebase ${remote} ${branch} failed${conflictedFiles.length ? ` (conflicts: ${conflictedFiles.join(', ')})` : ''}`);
  }
  assertOnlyExportCommitsAhead(exportPrefix);
  if (hasDirtyTrackedOutsideExport()) {
    throw new Error('Refusing to reset export branch while unrelated tracked files have uncommitted changes.');
  }
  run('git', ['reset', '--keep', `${remote}/${branch}`], { mutates: true, timeout: 30_000 });
  run('git', ['checkout', `${remote}/${branch}`, '--', exportPrefix], { mutates: true, timeout: 30_000 });
  return { conflictRecovered: true };
}

function runExportAndApply({ forceExport = false } = {}) {
  const prevSnapshot = skipExport
    ? readCommittedSnapshot(snapshotRepoPath)
    : (existsSync(snapshotPath) ? readJson(snapshotPath, 'previous snapshot') : null);
  const candidatePath = resolve(logDir, 'public-notes.candidate.json');
  const candidateRoutesPath = resolve(logDir, 'note-routes.candidate.json');
  const statePath = resolve(logDir, 'notes-export-state.json');

  let nextSnapshot = prevSnapshot;
  let nextHealth = null;
  let nextPruned = 0;

  if (!skipExport) {
    mkdirSync(dirname(candidatePath), { recursive: true });
    const beforeMediaFiles = listMediaFiles(mediaPath);
    try {
      const exportArgs = [
        'scripts/notes/export-macos-notes.mjs',
        '--root',
        rootFolder,
        '--out',
        candidatePath,
        '--previous',
        snapshotPath,
        '--media-dir',
        mediaPath,
        '--routes-file',
        routesPath,
        '--routes-out',
        candidateRoutesPath,
        '--state-file',
        statePath,
        '--prune-media',
        'false'
      ];
      if (forceExport) {
        exportArgs.push('--force', 'true');
      }
      const exportRes = run('node', exportArgs, { capture: true, timeout: 120_000 });
      if (exportRes.stderr) process.stderr.write(exportRes.stderr);
      let exportReport = null;
      try {
        exportReport = exportRes.stdout.trim() ? JSON.parse(exportRes.stdout) : null;
      } catch {
        // Non-JSON output falls through to candidatePath check.
      }
      if (exportReport?.skipped === true) {
        return {
          skipped: true,
          targetSnapshot: prevSnapshot,
          health: { previous: prevSnapshot ? snapshotMetrics(prevSnapshot) : null, current: prevSnapshot ? snapshotMetrics(prevSnapshot) : null, drops: [] },
          prunedFiles: 0,
          dryRunExit: false
        };
      }
      if (exportRes.stdout) process.stdout.write(exportRes.stdout);

      if (!existsSync(candidatePath)) {
        throw new Error(`Candidate snapshot does not exist after export: ${candidatePath}`);
      }

      nextSnapshot = readJson(candidatePath, 'candidate snapshot');
      nextHealth = assertSnapshotHealth(prevSnapshot, nextSnapshot);
    } catch (error) {
      cleanupNewFiles(mediaPath, beforeMediaFiles);
      rmSync(candidatePath, { force: true });
      rmSync(candidateRoutesPath, { force: true });
      rmSync(statePath, { force: true });
      throw error;
    }

    const candidateRaw = readFileSync(candidatePath, 'utf8');
    const existingRaw = existsSync(snapshotPath) ? readFileSync(snapshotPath, 'utf8') : null;
    const candidateRoutesRaw = existsSync(candidateRoutesPath) ? readFileSync(candidateRoutesPath, 'utf8') : null;
    const existingRoutesRaw = existsSync(routesPath) ? readFileSync(routesPath, 'utf8') : null;
    const changedContent = candidateRaw !== existingRaw || candidateRoutesRaw !== existingRoutesRaw;

    if (dryRun) {
      cleanupNewFiles(mediaPath, beforeMediaFiles);
      rmSync(candidatePath, { force: true });
      rmSync(candidateRoutesPath, { force: true });
      console.log(JSON.stringify({
        changed: changedContent,
        snapshot,
        branch,
        push,
        dryRun: true,
        health: nextHealth
      }, null, 2));
      return { dryRunExit: true };
    }

    if (candidateRoutesRaw !== null && candidateRoutesRaw !== existingRoutesRaw) {
      mkdirSync(dirname(routesPath), { recursive: true });
      renameSync(candidateRoutesPath, routesPath);
    } else {
      rmSync(candidateRoutesPath, { force: true });
    }

    if (candidateRaw !== existingRaw) {
      mkdirSync(dirname(snapshotPath), { recursive: true });
      renameSync(candidatePath, snapshotPath);
    } else {
      rmSync(candidatePath, { force: true });
    }
    nextPruned = pruneUnreferencedMedia(mediaPath, nextSnapshot);
  } else {
    if (!existsSync(snapshotPath)) {
      throw new Error(`Snapshot does not exist: ${snapshot}`);
    }
    nextSnapshot = readJson(snapshotPath, 'snapshot');
    nextHealth = assertSnapshotHealth(prevSnapshot, nextSnapshot);
    if (!dryRun) {
      nextPruned = pruneUnreferencedMedia(mediaPath, nextSnapshot);
    }
  }

  return {
    skipped: false,
    targetSnapshot: nextSnapshot,
    health: nextHealth,
    prunedFiles: nextPruned,
    dryRunExit: false
  };
}

let exported = runExportAndApply();
if (exported.dryRunExit) process.exit(0);

let targetSnapshot = exported.targetSnapshot;
let health = exported.health;
let prunedFiles = exported.prunedFiles;

if (push && !dryRun) {
  await assertNotPublicGitHubRepoIfLocked(targetSnapshot);
}

let existingPublishPaths = publishRepoPaths.filter((repoPath) => existsSync(resolve(repoRoot, repoPath)));
let changed = porcelain(publishRepoPaths);
if (!changed) {
  const unpushed = assertOnlyExportCommitsAhead(exportPrefix);
  if (unpushed > 0 && push && !dryRun) {
    if (syncRemote) {
      const recovery = pullRebaseWithConflictRecovery({ allowReset: !skipExport });
      if (recovery.conflictRecovered) {
        exported = runExportAndApply({ forceExport: true });
        targetSnapshot = exported.targetSnapshot;
        health = exported.health;
        prunedFiles = exported.prunedFiles;
        await assertNotPublicGitHubRepoIfLocked(targetSnapshot);
        existingPublishPaths = publishRepoPaths.filter((repoPath) => existsSync(resolve(repoRoot, repoPath)));
        changed = porcelain(publishRepoPaths);
        if (!changed) {
          console.log(JSON.stringify({
            changed: false,
            snapshot,
            branch,
            pushed: false,
            conflictRecovered: true,
            prunedFiles,
            health
          }, null, 2));
          process.exit(0);
        }
      }
    }
    if (!changed) {
      assertOnlyExportCommitsAhead(exportPrefix);
      run('git', ['push', remote, `${branch}:${branch}`], { mutates: true, timeout: 30_000 });
      console.log(JSON.stringify({
        changed: false,
        snapshot,
        branch,
        pushed: true,
        retriedUnpushedCommits: unpushed,
        prunedFiles,
        health
      }, null, 2));
      process.exit(0);
    }
  } else {
    console.log(JSON.stringify({
      changed: false,
      skipped: exported.skipped,
      snapshot,
      branch,
      pushed: false,
      prunedFiles,
      health
    }, null, 2));
    process.exit(0);
  }
}

const message = `${commitPrefix}: ${new Date().toISOString().slice(0, 10)}`;
if (dryRun) {
  console.log(JSON.stringify({
    changed: true,
    snapshot,
    branch,
    commitMessage: message,
    push,
    dryRun: true,
    status: changed
  }, null, 2));
  process.exit(0);
}

if (push) {
  assertOnlyExportCommitsAhead(exportPrefix);
}

function commitExportPaths() {
  run('git', ['add', '-A', '--', ...existingPublishPaths], { mutates: true });
  const stagedAfterAdd = stagedFiles();
  const invalidStaged = stagedAfterAdd.filter((file) => (
    file !== exportPrefix && !file.startsWith(`${exportPrefix}/`)
  ));
  if (!stagedAfterAdd.length || invalidStaged.length) {
    throw new Error(`Refusing to commit unexpected staged files: ${invalidStaged.join(', ') || '(none)'}`);
  }
  run('git', ['commit', '-m', message, '--', ...stagedAfterAdd], { mutates: true });
  assertNoStagedFiles('after commit');
}

commitExportPaths();

let pushed = false;
let conflictRecovered = false;
if (push) {
  if (syncRemote) {
    const recovery = pullRebaseWithConflictRecovery({ allowReset: !skipExport });
    if (recovery.conflictRecovered) {
      conflictRecovered = true;
      exported = runExportAndApply({ forceExport: true });
      targetSnapshot = exported.targetSnapshot;
      health = exported.health;
      prunedFiles = exported.prunedFiles;
      await assertNotPublicGitHubRepoIfLocked(targetSnapshot);
      existingPublishPaths = publishRepoPaths.filter((repoPath) => existsSync(resolve(repoRoot, repoPath)));
      changed = porcelain(publishRepoPaths);
      if (changed) {
        commitExportPaths();
      }
    }
  }
  assertOnlyExportCommitsAhead(exportPrefix);
  if (conflictRecovered && !changed) {
    pushed = false;
  } else {
    run('git', ['push', remote, `${branch}:${branch}`], { mutates: true, timeout: 30_000 });
    pushed = true;
  }
}

mkdirSync(logDir, { recursive: true });
writeFileSync(resolve(logDir, 'notes-publish-last.json'), `${JSON.stringify({
  changed: true,
  snapshot,
  branch,
  prunedFiles,
  health,
  conflictRecovered,
  commit: output('git', ['rev-parse', 'HEAD']),
  pushed,
  at: new Date().toISOString()
}, null, 2)}\n`);
