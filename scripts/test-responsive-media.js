import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

const root = mkdtempSync(join(tmpdir(), 'moire-responsive-media-'));
const contentDir = join(root, 'content');
const mediaDir = join(contentDir, 'media');
const outputDir = join(contentDir, 'responsive-media');
const cacheDir = join(root, 'cache');
const generator = resolve('scripts/images/generate-responsive-media.mjs');
const generatorSource = readFileSync(generator, 'utf8');
assert.match(generatorSource, /findReferencedImages/, 'responsive-media generation must inspect Markdown image references');
assert.match(generatorSource, /no usable WebP derivative was produced/, 'referenced HEIC files must fail when no WebP is available');
assert.doesNotMatch(generatorSource, /unlimited:\s*true/, 'sharp must not disable pixel limits');

function runGenerator() {
  const output = execFileSync(process.execPath, [
    generator,
    '--content', contentDir,
    '--cache', cacheDir
  ], {
    encoding: 'utf8'
  });
  return JSON.parse(output);
}

try {
  mkdirSync(mediaDir, { recursive: true });
  const source = join(mediaDir, 'content-hash.png');
  await sharp({
    create: {
      width: 1400,
      height: 900,
      channels: 3,
      background: { r: 80, g: 140, b: 200 }
    }
  }).png().toFile(source);

  const first = runGenerator();
  assert.equal(first.generated.length, 3, 'the first run should generate every smaller responsive width');
  assert.equal(first.reused.length, 0, 'the first run should not report cached derivatives');
  assert.deepEqual(
    readdirSync(outputDir).sort(),
    ['content-hash-1280.webp', 'content-hash-640.webp', 'content-hash-960.webp'],
    'responsive output names should stay compatible with the Markdown image resolver'
  );

  const second = runGenerator();
  assert.equal(second.generated.length, 0, 'an unchanged content-addressed image should not be converted again');
  assert.equal(second.reused.length, 3, 'an unchanged content-addressed image should reuse all derivatives');

  rmSync(outputDir, { recursive: true, force: true });
  const third = runGenerator();
  assert.equal(third.generated.length, 0, 'a clean build should not reconvert an image in the persistent build cache');
  assert.equal(third.restored.length, 3, 'a clean build should restore every derivative from the persistent cache');
  assert.deepEqual(
    readdirSync(outputDir).sort(),
    ['content-hash-1280.webp', 'content-hash-640.webp', 'content-hash-960.webp'],
    'restored derivatives should use the public output names expected by the Markdown renderer'
  );

  rmSync(source);
  const fourth = runGenerator();
  assert.equal(fourth.removed.length, 3, 'derivatives whose source disappeared should be removed');
  assert.deepEqual(readdirSync(outputDir), [], 'stale responsive images must not survive source deletion');

  const hashedStem = '0123456789abcdef0123456789abcdef';
  const hashedSource = join(mediaDir, `${hashedStem}.png`);
  await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 20, g: 40, b: 60 } }
  }).png().toFile(hashedSource);
  assert.equal(runGenerator().generated.length, 1);
  const future = new Date(Date.now() + 60_000);
  utimesSync(hashedSource, future, future);
  const hashedReused = runGenerator();
  assert.equal(hashedReused.generated.length, 0, 'content-addressed stems should reuse cache despite mtime changes');
  assert.equal(hashedReused.reused.length, 1);

  // Test 1920px exact boundary, GIF metadata without WebP, and unreferenced skip when .md exists
  const isoRoot = mkdtempSync(join(tmpdir(), 'moire-responsive-media-ext-'));
  try {
    const isoContent = join(isoRoot, 'content');
    const isoMedia = join(isoContent, 'media');
    const isoOut = join(isoContent, 'responsive-media');
    const isoCache = join(isoRoot, 'cache');
    mkdirSync(isoMedia, { recursive: true });

    const photo1920 = join(isoMedia, 'exact-1920.jpg');
    await sharp({
      create: { width: 1920, height: 1080, channels: 3, background: { r: 120, g: 80, b: 40 } }
    }).jpeg().toFile(photo1920);

    const animGif = join(isoMedia, 'sample-anim.gif');
    await sharp({
      create: { width: 160, height: 90, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } }
    }).gif().toFile(animGif);

    const unreferencedPng = join(isoMedia, 'unused-photo.png');
    await sharp({
      create: { width: 1000, height: 600, channels: 3, background: { r: 10, g: 20, b: 30 } }
    }).png().toFile(unreferencedPng);

    writeFileSync(
      join(isoContent, 'index.md'),
      '![](media/exact-1920.jpg)\n\n![](media/sample-anim.gif)\n'
    );

    const extReport = JSON.parse(execFileSync(process.execPath, [
      generator,
      '--content', isoContent,
      '--cache', isoCache
    ], { encoding: 'utf8' }));

    assert.equal(extReport.failed.length, 0, '1920px jpg and gif test run should succeed');
    assert.deepEqual(
      readdirSync(isoOut).sort(),
      ['exact-1920-1280.webp', 'exact-1920-1920.webp', 'exact-1920-640.webp', 'exact-1920-960.webp'],
      '1920px photo must generate 1920w WebP and neither GIF nor unreferenced image should emit WebP derivatives'
    );
    const dims = JSON.parse(readFileSync(join(isoContent, '.moire-media-dimensions.json'), 'utf8'));
    assert.deepEqual(dims['exact-1920'], {
      width: 1920,
      height: 1080,
      widths: [640, 960, 1280, 1920]
    });
    assert.deepEqual(dims['sample-anim'], {
      width: 160,
      height: 90
    }, 'GIF width and height must be recorded into .moire-media-dimensions.json');
    assert.equal(dims['unused-photo'], undefined, 'unreferenced media must be skipped when markdown files exist');
    assert.ok(
      extReport.skipped.some((item) => item.file === 'unused-photo.png' && /unreferenced/.test(item.reason)),
      'report should explicitly mark unreferenced image as skipped'
    );
  } finally {
    rmSync(isoRoot, { recursive: true, force: true });
  }

  writeFileSync(join(contentDir, 'heic-note.md'), '![](media/referenced.heic)\n');
  writeFileSync(join(mediaDir, 'referenced.heic'), Buffer.from('not a real HEIC file'));
  const failed = await import('node:child_process').then(({ spawnSync }) => spawnSync(process.execPath, [
    generator,
    '--content', contentDir,
    '--cache', cacheDir
  ], { encoding: 'utf8' }));
  assert.notEqual(failed.status, 0, 'a referenced HEIC conversion failure must fail the build');
  const failedReport = JSON.parse(failed.stdout);
  assert.equal(failedReport.failed.length, 1, 'the failed HEIC should be reported explicitly');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('Responsive-media incremental-cache tests passed.');
