#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import convertHeic from 'heic-convert';
import sharp from 'sharp';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  if (!key.startsWith('--')) continue;
  const value = process.argv[index + 1] && !process.argv[index + 1].startsWith('--')
    ? process.argv[++index]
    : 'true';
  args.set(key.slice(2), value);
}

const CACHE_VERSION = 3;
const processAll = args.get('all') === 'true';
const contentDir = resolve(args.get('content') || 'content');
const mediaDir = resolve(contentDir, 'media');
const outputDir = resolve(contentDir, 'responsive-media');
const dimensionsPath = resolve(contentDir, '.moire-media-dimensions.json');
const cacheDir = resolve(
  args.get('cache')
  || process.env.MOIRE_MEDIA_CACHE_DIR
  || 'node_modules/.cache/imagetools/moire-responsive-media-v1'
);
const widths = [640, 960, 1280, 1920];
const supported = new Set(['.avif', '.heic', '.heif', '.jpg', '.jpeg', '.png', '.webp']);
const referenceable = new Set([...supported, '.gif']);
const report = {
  mediaDir,
  outputDir,
  cacheDir,
  generated: [],
  reused: [],
  restored: [],
  removed: [],
  skipped: [],
  failed: []
};

const referenced = findReferencedImages(contentDir);
const referencedImages = referenced.paths;
const dimensions = {};

if (!existsSync(mediaDir)) {
  for (const file of referencedImages) {
    report.failed.push({ file: relative(contentDir, file), reason: 'referenced image source does not exist' });
  }
  console.log(JSON.stringify({ ...report, skipped: [{ reason: 'media directory does not exist' }] }, null, 2));
  process.exit(report.failed.length ? 1 : 0);
}

mkdirSync(outputDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });
const expectedOutputs = new Set();

const entries = readdirSync(mediaDir, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .sort((left, right) => left.name.localeCompare(right.name));

const concurrency = Math.max(1, Math.min(availableParallelism?.() ?? 4, 4));
let cursor = 0;

async function worker() {
  while (cursor < entries.length) {
    const entry = entries[cursor];
    cursor += 1;
    await processMediaEntry(entry);
  }
}

await Promise.all(
  Array.from({ length: Math.min(concurrency, Math.max(entries.length, 1)) }, () => worker())
);

async function processMediaEntry(entry) {
  const file = entry.name;
  const extension = extname(file).toLowerCase();
  if (!referenceable.has(extension)) {
    report.skipped.push({ file, reason: 'unsupported media type' });
    return;
  }

  const input = join(mediaDir, file);
  const stem = basename(file, extension);
  const isReferenced = referencedImages.has(input) || referenced.basenames.has(file.toLowerCase());

  if (!processAll && referenced.markdownCount > 0 && !isReferenced) {
    report.skipped.push({ file, reason: 'unreferenced by content markdown' });
    return;
  }

  if (extension === '.gif') {
    try {
      const metadata = await sharp(input, { animated: true }).metadata();
      let originalWidth = metadata.width || 0;
      let originalHeight = metadata.pageHeight || metadata.height || 0;
      if ((metadata.orientation ?? 1) >= 5) {
        [originalWidth, originalHeight] = [originalHeight, originalWidth];
      }
      if (!originalWidth || !originalHeight) {
        const item = { file, reason: 'missing width/height metadata' };
        (isReferenced ? report.failed : report.skipped).push(item);
        return;
      }
      dimensions[stem] = { width: originalWidth, height: originalHeight };
      report.skipped.push({ file, reason: 'gif dimensions recorded without static WebP derivatives' });
    } catch (error) {
      const item = { file, reason: error instanceof Error ? error.message : 'gif metadata error' };
      (isReferenced ? report.failed : report.skipped).push(item);
    }
    return;
  }

  const sourceStat = statSync(input);
  const metaCachePath = join(cacheDir, `${stem}.meta.json`);
  const cachedMeta = readCachedMeta(metaCachePath, sourceStat, stem);
  const cacheValid = Boolean(cachedMeta && canFulfillFromCache(stem, cachedMeta.candidateWidths));

  if (cacheValid && cachedMeta) {
    dimensions[stem] = {
      width: cachedMeta.width,
      height: cachedMeta.height,
      widths: cachedMeta.outputWidths
    };
    for (const width of cachedMeta.candidateWidths) {
      const outputName = `${stem}-${width}.webp`;
      const output = join(outputDir, outputName);
      const cachedOutput = join(cacheDir, outputName);
      expectedOutputs.add(outputName);
      const outputDetails = {
        source: `media/${file}`,
        output: `responsive-media/${outputName}`,
        width
      };
      if (isNonEmptyFile(output)) {
        report.reused.push(outputDetails);
      } else {
        copyFileSync(cachedOutput, output);
        report.restored.push(outputDetails);
      }
    }
    return;
  }

  let resizeInput = input;
  let metadata;
  try {
    if (extension === '.heic' || extension === '.heif') {
      resizeInput = await heicToJpegBuffer(input);
    }
    metadata = await sharp(resizeInput).metadata();
  } catch (error) {
    const item = { file, reason: error instanceof Error ? error.message : 'metadata error' };
    (isReferenced ? report.failed : report.skipped).push(item);
    return;
  }

  let originalWidth = metadata.width || 0;
  let originalHeight = metadata.height || 0;
  if ((metadata.orientation ?? 1) >= 5) {
    [originalWidth, originalHeight] = [originalHeight, originalWidth];
  }
  if (!originalWidth || !originalHeight) {
    const item = { file, reason: 'missing width/height metadata' };
    (isReferenced ? report.failed : report.skipped).push(item);
    return;
  }

  const candidateWidths = widths.filter((candidate) => candidate <= originalWidth);
  if (!candidateWidths.length) {
    candidateWidths.push(originalWidth);
  }
  const outputWidths = candidateWidths.map((width) => Math.min(width, originalWidth));
  let produced = false;
  let rotated = null;
  try {
    for (const width of candidateWidths) {
      const outputName = `${stem}-${width}.webp`;
      const output = join(outputDir, outputName);
      const cachedOutput = join(cacheDir, outputName);
      expectedOutputs.add(outputName);
      const outputDetails = {
        source: `media/${file}`,
        output: `responsive-media/${outputName}`,
        width
      };
      if (cachedMeta && isNonEmptyFile(output)) {
        report.reused.push(outputDetails);
        produced = true;
        continue;
      }
      if (cachedMeta && isNonEmptyFile(cachedOutput)) {
        copyFileSync(cachedOutput, output);
        report.restored.push(outputDetails);
        produced = true;
        continue;
      }
      if (!rotated) {
        rotated = sharp(resizeInput).rotate();
      }
      await rotated
        .clone()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 82, effort: 4 })
        .toFile(cachedOutput);
      copyFileSync(cachedOutput, output);
      report.generated.push(outputDetails);
      produced = true;
    }
    dimensions[stem] = { width: originalWidth, height: originalHeight, widths: outputWidths };
    writeFileSync(
      metaCachePath,
      `${JSON.stringify({
        version: CACHE_VERSION,
        sourceSize: sourceStat.size,
        sourceMtimeMs: sourceStat.mtimeMs,
        width: originalWidth,
        height: originalHeight,
        candidateWidths,
        outputWidths
      })}\n`
    );
  } catch (error) {
    const item = { file, reason: error instanceof Error ? error.message : 'resize error' };
    (isReferenced ? report.failed : report.skipped).push(item);
    return;
  }
  if (isReferenced && !produced) {
    report.failed.push({ file, reason: 'no usable WebP derivative was produced' });
  }
}

for (const entry of readdirSync(outputDir, { withFileTypes: true })) {
  if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.webp' || expectedOutputs.has(entry.name)) continue;
  rmSync(join(outputDir, entry.name), { force: true });
  report.removed.push(`responsive-media/${entry.name}`);
}

mkdirSync(contentDir, { recursive: true });
writeFileSync(dimensionsPath, `${JSON.stringify(dimensions, null, 2)}\n`);

console.log(JSON.stringify(report, null, 2));
if (report.failed.length) process.exitCode = 1;

function isNonEmptyFile(filePath) {
  try {
    const info = statSync(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function readCachedMeta(metaPath, sourceStat, stem) {
  if (!isNonEmptyFile(metaPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8'));
    const isContentAddressed = /^[0-9a-f]{32}$/i.test(String(stem || ''));
    if (
      parsed
      && parsed.version === CACHE_VERSION
      && parsed.sourceSize === sourceStat.size
      && (isContentAddressed || parsed.sourceMtimeMs === sourceStat.mtimeMs)
      && Number.isFinite(parsed.width) && parsed.width > 0
      && Number.isFinite(parsed.height) && parsed.height > 0
      && Array.isArray(parsed.candidateWidths) && parsed.candidateWidths.length > 0
      && Array.isArray(parsed.outputWidths) && parsed.outputWidths.length === parsed.candidateWidths.length
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function canFulfillFromCache(stem, candidateWidths) {
  return candidateWidths.every((width) => {
    const outputName = `${stem}-${width}.webp`;
    return isNonEmptyFile(join(outputDir, outputName)) || isNonEmptyFile(join(cacheDir, outputName));
  });
}

function findReferencedImages(root) {
  const paths = new Set();
  const basenames = new Set();
  const markdownFiles = walkFiles(root, (path) => extname(path).toLowerCase() === '.md');
  for (const markdownPath of markdownFiles) {
    let markdown;
    try {
      markdown = readFileSync(markdownPath, 'utf8');
    } catch {
      continue;
    }
    const refs = [];
    for (const match of markdown.matchAll(/!\[(?:\\.|[^\]])*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g)) {
      refs.push(match[1] || match[2]);
    }
    for (const match of markdown.matchAll(/<img\b[^>]*\bsrc=(['"])(.*?)\1/gi)) {
      refs.push(match[2]);
    }
    for (const ref of refs) {
      const path = referencedAssetPath(ref, markdownPath, root);
      if (path && referenceable.has(extname(path).toLowerCase())) {
        paths.add(path);
        basenames.add(basename(path).toLowerCase());
      }
    }
  }
  return { paths, basenames, markdownCount: markdownFiles.length };
}

function referencedAssetPath(value, markdownPath, root) {
  let href = String(value || '').trim();
  if (!href || /^data:/i.test(href) || /^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith('/')) return '';
  href = href.split(/[?#]/, 1)[0];
  try {
    const path = resolve(dirname(markdownPath), decodeURIComponent(href));
    const relativePath = relative(root, path);
    if (relativePath.startsWith('..')) return '';
    return path;
  } catch {
    return '';
  }
}

function walkFiles(root, predicate) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const directory = stack.pop();
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) stack.push(path);
      else if (entry.isFile() && predicate(path)) files.push(path);
    }
  }
  return files;
}

async function heicToJpegBuffer(input) {
  const buffer = await readFile(input);
  const output = await convertHeic({
    buffer,
    format: 'JPEG',
    quality: 0.92
  });
  return Buffer.from(output);
}
