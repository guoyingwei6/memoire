import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const plannerSource = readFileSync(new URL('../shortcuts/js/snapshot-planner.js', import.meta.url), 'utf8');
const b64 = (value) => Buffer.from(String(value), 'utf8').toString('base64');

function runPrecheck(payload) {
  const outEl = { textContent: '' };
  const context = {
    window: { IN: b64(JSON.stringify(payload)) },
    document: { getElementById: (id) => (id === 'out' ? outEl : null) },
    TextEncoder,
    TextDecoder,
    Uint32Array,
    Uint8Array,
    atob,
    btoa
  };
  vm.runInNewContext(plannerSource, context, { filename: 'snapshot-planner.js' });
  assert.ok(outEl.textContent, 'snapshot-planner must write JSON output to #out');
  return JSON.parse(outEl.textContent);
}

function metaLine({ idx, name, folder, createdIso, modifiedIso, pinned, tags = '' }) {
  return [
    idx,
    b64(name),
    b64(folder),
    b64(createdIso),
    b64(modifiedIso),
    b64(pinned),
    b64(tags)
  ].join('|');
}

const rootMenuHtml = [
  '<table>',
  '<tr><th>menu</th><th>url</th><th>type</th></tr>',
  '<tr><td>Home</td><td>/</td><td>sidebar</td></tr>',
  '<tr><td>Blog</td><td>/blog</td><td>sidebar</td></tr>',
  '</table>'
].join('');

const emptyMenuHtml = [
  '<table>',
  '<tr><th>menu</th><th>url</th><th>type</th></tr>',
  '<tr><td>Home</td><td>/</td><td>sidebar</td></tr>',
  '</table>'
].join('');

const rootMeta = metaLine({
  idx: 1,
  name: 'index',
  folder: 'Memoire',
  createdIso: '2026-01-01T00:00:00Z',
  modifiedIso: '2026-01-01T00:00:00Z',
  pinned: 'no'
});

const blogNote = (overrides = {}) =>
  metaLine({
    idx: 2,
    name: 'Hello World',
    folder: 'Blog',
    createdIso: '2026-01-02T00:00:00Z',
    modifiedIso: '2026-01-02T00:00:00Z',
    pinned: '否',
    tags: 'notes',
    ...overrides
  });

const makePayload = (allNotesMetaLines, html = rootMenuHtml) => ({
  mode: 'local_fingerprint',
  targetKeyB64: b64('https://api.github.com|example|memoire|main'),
  rootFolderNameB64: b64('Memoire'),
  rootIndexMetaB64: b64(rootMeta),
  rootIndexHtmlB64: b64(html),
  rootIndexNativeMdB64: b64('# Home'),
  allNotesMetaB64: b64(allNotesMetaLines.join('\n'))
});

const baseResult = runPrecheck(makePayload([rootMeta, blogNote()]));
assert.equal(baseResult.okFlag, '1', 'valid root index + allowlisted note must succeed');
assert.ok(baseResult.fpMaterialB64.length > 0, 'fpMaterialB64 must be non-empty');

const withPrivateAndDraft = runPrecheck(
  makePayload([
    rootMeta,
    blogNote(),
    metaLine({
      idx: 3,
      name: 'Secret Diary',
      folder: 'Private',
      createdIso: '2026-01-03T00:00:00Z',
      modifiedIso: '2026-12-30T10:00:00Z',
      pinned: 'yes',
      tags: 'personal'
    }),
    metaLine({
      idx: 4,
      name: '_draft post',
      folder: 'Blog',
      createdIso: '2026-01-04T00:00:00Z',
      modifiedIso: '2026-12-30T11:00:00Z',
      pinned: 'no'
    })
  ])
);
assert.equal(withPrivateAndDraft.okFlag, '1');
assert.equal(
  withPrivateAndDraft.fpMaterialB64,
  baseResult.fpMaterialB64,
  'private folder notes and _draft notes must not change the local fingerprint'
);

const modifiedResult = runPrecheck(
  makePayload([rootMeta, blogNote({ modifiedIso: '2026-01-05T12:00:00Z' })])
);
assert.equal(modifiedResult.okFlag, '1');
assert.notEqual(
  modifiedResult.fpMaterialB64,
  baseResult.fpMaterialB64,
  'modifying an allowlisted note timestamp must change the local fingerprint'
);

const pinnedChangedResult = runPrecheck(
  makePayload([rootMeta, blogNote({ pinned: '是' })])
);
assert.equal(pinnedChangedResult.okFlag, '1');
assert.notEqual(
  pinnedChangedResult.fpMaterialB64,
  baseResult.fpMaterialB64,
  'changing an allowlisted note localized pinned flag must change the local fingerprint'
);

const emptyResult = runPrecheck(makePayload([rootMeta], emptyMenuHtml));
assert.equal(emptyResult.okFlag, '0', 'empty publishable section list must fail safely');

console.log('Shortcut local precheck tests passed.');
