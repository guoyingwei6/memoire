import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const plannerSource = readFileSync(new URL('../shortcuts/js/snapshot-planner.js', import.meta.url), 'utf8');
const processorSource = readFileSync(new URL('../shortcuts/js/note-processor.js', import.meta.url), 'utf8');
const b64 = (value) => Buffer.from(String(value), 'utf8').toString('base64');
const fromB64 = (value) => Buffer.from(String(value || ''), 'base64').toString('utf8');

function runPlanner(payload) {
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

// Minimal DOM implementation sufficient to run note-processor.js without external deps.
function decodeAttrValue(raw) {
  return String(raw || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeHtmlText(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlAttr(str) {
  return escapeHtmlText(str).replace(/"/g, '&quot;');
}

function createTextNode(value) {
  return {
    nodeType: 3,
    nodeValue: value,
    parentNode: null,
    get textContent() { return this.nodeValue; }
  };
}

function createElement(tagName) {
  const attrs = new Map();
  const children = [];
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    parentNode: null,
    childNodes: children,
    get attributes() {
      return Array.from(attrs.entries()).map(([name, value]) => ({ name, value }));
    },
    getAttribute(name) {
      const k = String(name).toLowerCase();
      return attrs.has(k) ? attrs.get(k) : null;
    },
    setAttribute(name, value) {
      attrs.set(String(name).toLowerCase(), String(value));
    },
    removeAttribute(name) {
      attrs.delete(String(name).toLowerCase());
    },
    hasAttribute(name) {
      return attrs.has(String(name).toLowerCase());
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    replaceChild(newChild, oldChild) {
      const idx = children.indexOf(oldChild);
      if (idx !== -1) {
        newChild.parentNode = el;
        oldChild.parentNode = null;
        children[idx] = newChild;
      }
      return oldChild;
    },
    get textContent() {
      return children.map((c) => c.textContent).join('');
    },
    get innerHTML() {
      return children.map((c) => serializeNode(c)).join('');
    },
    getElementsByTagName(target) {
      const upper = String(target).toUpperCase();
      const found = [];
      const walk = (node) => {
        for (const ch of node.childNodes || []) {
          if (ch.nodeType === 1) {
            if (ch.tagName === upper) found.push(ch);
            walk(ch);
          }
        }
      };
      walk(el);
      return found;
    },
    querySelectorAll(selector) {
      if (/^[a-z0-9]+$/i.test(selector)) return el.getElementsByTagName(selector);
      return [];
    }
  };
  return el;
}

function serializeNode(node) {
  if (node.nodeType === 3) return escapeHtmlText(node.nodeValue);
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toLowerCase();
  const attrStr = node.attributes
    .map((a) => ` ${a.name}="${escapeHtmlAttr(a.value)}"`)
    .join('');
  if (tag === 'img' || tag === 'br' || tag === 'hr' || tag === 'input') {
    return `<${tag}${attrStr}>`;
  }
  return `<${tag}${attrStr}>${node.innerHTML}</${tag}>`;
}

function parseMiniHtml(html) {
  const voidTags = new Set(['img', 'br', 'hr', 'meta', 'link', 'input']);
  const root = createElement('body');
  const stack = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(String(html || ''))) !== null) {
    if (m[1]) {
      const closeTag = m[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const el = createElement(m[2]);
      const rawAttrs = m[3] || '';
      const attrRe = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let am;
      while ((am = attrRe.exec(rawAttrs)) !== null) {
        el.setAttribute(am[1], decodeAttrValue(am[2] ?? am[3] ?? am[4] ?? ''));
      }
      stack[stack.length - 1].appendChild(el);
      const lower = m[2].toLowerCase();
      if (!voidTags.has(lower) && !/\/\s*$/.test(rawAttrs)) {
        stack.push(el);
      }
    } else if (m[4]) {
      stack[stack.length - 1].appendChild(createTextNode(decodeAttrValue(m[4])));
    }
  }
  return {
    body: root,
    createElement,
    getElementsByTagName: (tag) => root.getElementsByTagName(tag),
    querySelectorAll: (sel) => root.querySelectorAll(sel)
  };
}

function runProcessor(payload) {
  const outEl = { textContent: '' };
  let domParseCount = 0;
  class MockDOMParser {
    parseFromString(html) {
      domParseCount += 1;
      return parseMiniHtml(html);
    }
  }
  const context = {
    window: { IN: b64(JSON.stringify(payload)) },
    document: { getElementById: (id) => (id === 'out' ? outEl : null) },
    DOMParser: MockDOMParser,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    atob,
    btoa
  };
  vm.runInNewContext(processorSource, context, { filename: 'note-processor.js' });
  assert.ok(outEl.textContent, 'note-processor must write JSON output to #out');
  return { result: JSON.parse(outEl.textContent), domParseCount };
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

function compactMetaLine({ idx, name, folder, createdIso, modifiedIso, pinned, tags = '' }, useRawUs = false) {
  const rs = useRawUs ? '\u001e' : '\u241e';
  const us = useRawUs ? '\u001f' : '\u241f';
  return `${rs}${[idx, name, folder, createdIso, modifiedIso, pinned, tags].join(us)}`;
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

const makePayload = (allNotesMetaLines, html = rootMenuHtml, rootMetaRow = rootMeta) => ({
  mode: 'local_fingerprint',
  targetKeyB64: b64('https://api.github.com|example|memoire|main'),
  rootFolderNameB64: b64('Memoire'),
  rootIndexMetaB64: b64(rootMetaRow),
  rootIndexHtmlB64: b64(html),
  rootIndexNativeMdB64: b64('# Home'),
  allNotesMetaB64: b64(allNotesMetaLines.join('\n'))
});

// 1. Existing legacy precheck tests
const baseResult = runPlanner(makePayload([rootMeta, blogNote()]));
assert.equal(baseResult.okFlag, '1', 'valid root index + allowlisted note must succeed');
assert.ok(baseResult.fpMaterialB64.length > 0, 'fpMaterialB64 must be non-empty');

const withPrivateAndDraft = runPlanner(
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

const modifiedResult = runPlanner(
  makePayload([rootMeta, blogNote({ modifiedIso: '2026-01-05T12:00:00Z' })])
);
assert.equal(modifiedResult.okFlag, '1');
assert.notEqual(
  modifiedResult.fpMaterialB64,
  baseResult.fpMaterialB64,
  'modifying an allowlisted note timestamp must change the local fingerprint'
);

const pinnedChangedResult = runPlanner(
  makePayload([rootMeta, blogNote({ pinned: '是' })])
);
assert.equal(pinnedChangedResult.okFlag, '1');
assert.notEqual(
  pinnedChangedResult.fpMaterialB64,
  baseResult.fpMaterialB64,
  'changing an allowlisted note localized pinned flag must change the local fingerprint'
);

const emptyResult = runPlanner(makePayload([rootMeta], emptyMenuHtml));
assert.equal(emptyResult.okFlag, '0', 'empty publishable section list must fail safely');

// 2. Compact \u241e/\u241f and raw \u001e/\u001f metadata record parity (including multi-line tags)
const compactRoot = compactMetaLine({
  idx: 1,
  name: 'index',
  folder: 'Memoire',
  createdIso: '2026-01-01T00:00:00Z',
  modifiedIso: '2026-01-01T00:00:00Z',
  pinned: 'no'
});
const compactBlog = compactMetaLine({
  idx: 2,
  name: 'Hello World',
  folder: 'Blog',
  createdIso: '2026-01-02T00:00:00Z',
  modifiedIso: '2026-01-02T00:00:00Z',
  pinned: '否',
  tags: 'notes\nalpha'
});
const compactBase = runPlanner(
  makePayload(
    [
      rootMeta,
      blogNote({ tags: 'alpha,notes' })
    ]
  )
);
const compactRes = runPlanner(makePayload([compactRoot, compactBlog], rootMenuHtml, compactRoot));
assert.equal(compactRes.okFlag, '1', 'compact \u241e/\u241f metadata must succeed');
assert.equal(compactRes.fpMaterialB64, compactBase.fpMaterialB64, 'compact multi-line tags must match legacy base64 fingerprint');

const rawUsRoot = compactMetaLine({
  idx: 1,
  name: 'index',
  folder: 'Memoire',
  createdIso: '2026-01-01T00:00:00Z',
  modifiedIso: '2026-01-01T00:00:00Z',
  pinned: 'no'
}, true);
const rawUsBlog = compactMetaLine({
  idx: 2,
  name: 'Hello World',
  folder: 'Blog',
  createdIso: '2026-01-02T00:00:00Z',
  modifiedIso: '2026-01-02T00:00:00Z',
  pinned: '否',
  tags: 'alpha\nnotes'
}, true);
const rawUsRes = runPlanner(makePayload([rawUsRoot, rawUsBlog], rootMenuHtml, rawUsRoot));
assert.equal(rawUsRes.okFlag, '1', 'raw \u001e/\u001f metadata must succeed');
assert.equal(rawUsRes.fpMaterialB64, compactBase.fpMaterialB64, 'raw \u001e/\u001f metadata must match legacy base64 fingerprint');

// 3. Whole-second timestamp tolerance across Mac ms and iOS whole-second timestamps
const msBlog = blogNote({
  createdIso: '2026-01-02T00:00:00.789Z',
  modifiedIso: '2026-01-02T00:00:00.654Z'
});
const msFp = runPlanner(makePayload([rootMeta, msBlog]));
assert.equal(msFp.okFlag, '1');
assert.equal(msFp.fpMaterialB64, baseResult.fpMaterialB64, 'sub-second timestamp differences must produce the same local fingerprint');

// 4. CJK percent-encoded menu URLs + traversal rejection
const cjkMenuHtml = [
  '<table>',
  '<tr><th>menu</th><th>url</th><th>type</th></tr>',
  '<tr><td>Home</td><td>/</td><td>sidebar</td></tr>',
  '<tr><td>Blog</td><td>/%E5%8D%9A%E5%AE%A2</td><td>sidebar</td></tr>',
  '<tr><td>Bad</td><td>/%2e%2e/secret</td><td>sidebar</td></tr>',
  '</table>'
].join('');
const cjkNote = compactMetaLine({
  idx: 2,
  name: '你好世界',
  folder: '博客',
  createdIso: '2026-01-02T00:00:00Z',
  modifiedIso: '2026-01-02T00:00:00Z',
  pinned: '0',
  tags: ''
});
const cjkFp = runPlanner(makePayload([compactRoot, cjkNote], cjkMenuHtml, compactRoot));
assert.equal(cjkFp.okFlag, '1', 'percent-encoded CJK menu URL must match CJK folder name');
const cjkFpDecoded = JSON.parse(fromB64(cjkFp.fpMaterialB64));
assert.deepEqual(cjkFpDecoded.allowedList, ['博客'], 'encoded .. traversal must be dropped and CJK decoded cleanly');

// 5. Stripped data:image/ 1x1 GIF placeholder parity, single DOMParser, & batch mode in note-processor.js
const gifPlaceholder = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const multiPhotoHtml = [
  '<div>Title</div>',
  `<p><img src="${gifPlaceholder}"></p>`,
  '<p>Between &amp;lt;tag&amp;gt; &#99999999;</p>',
  `<div style="background:url(${gifPlaceholder})"><img src="${gifPlaceholder}"></div>`
].join('');
const singleRes = runProcessor({
  htmlB64: b64(multiPhotoHtml),
  nativeMdB64: '',
  nameB64: b64('Photo Note')
});
assert.equal(singleRes.result.okFlag, '1', 'single-note mode must succeed on 1x1 GIF placeholder and CSS url()');
assert.equal(singleRes.domParseCount, 1, 'note-processor must parse note HTML with exactly 1 DOMParser call');
assert.equal(singleRes.result.imgCount, 2, '1x1 GIF placeholder parity must preserve image count');
const cleanedHtml = fromB64(singleRes.result.cleanHtmlB64);
const cleanedMd = fromB64(singleRes.result.markdownB64);
assert.ok(!/data:image\//i.test(cleanedHtml), 'sanitized HTML must have zero residual data:image/ payloads');
assert.ok(cleanedHtml.includes('moire-media://media/{{MOIRE_IMG_1}}'));
assert.ok(cleanedHtml.includes('moire-media://media/{{MOIRE_IMG_2}}'));
assert.ok(cleanedMd.includes('![](moire-media://media/{{MOIRE_IMG_1}})'));
assert.ok(cleanedMd.includes('![](moire-media://media/{{MOIRE_IMG_2}})'));

// Single-pass entity decoding check (locked table cell with &amp;lt; must not double-decode)
const lockedHtml = [
  '<table>',
  '<tr><th>name</th><th>value</th></tr>',
  '<tr><td>password</td><td>&amp;lt;secret&amp;gt;</td></tr>',
  '</table>',
  '<p>Private body</p>'
].join('');
const batchItems = [
  {
    slotKeyB64: b64('blog:0'),
    idx: 1,
    nameB64: b64('Photo Note'),
    htmlB64: b64(multiPhotoHtml),
    nativeMdB64: ''
  },
  {
    slotKeyB64: b64('blog:1'),
    idx: 2,
    nameB64: b64('Locked Note'),
    htmlB64: b64(lockedHtml),
    nativeMdB64: ''
  }
];
const batchPublic = runProcessor({
  mode: 'batch',
  repoPrivate: '0',
  itemsB64: b64(JSON.stringify(batchItems))
});
assert.equal(batchPublic.result.okFlag, '1', 'batch mode must succeed');
assert.equal(batchPublic.domParseCount, 2, 'batch mode must invoke DOMParser once per note');
assert.equal(batchPublic.result.lockedPublicSlot, 'blog:1', 'public repo batch must flag lockedPublicSlot');
assert.equal(batchPublic.result.resultsBySlot['blog:0'].hasLockFlag, '0');
assert.equal(batchPublic.result.resultsBySlot['blog:1'].hasLockFlag, '1');

const batchPrivate = runProcessor({
  mode: 'batch',
  repoPrivate: '1',
  itemsB64: b64(JSON.stringify(batchItems))
});
assert.equal(batchPrivate.result.okFlag, '1');
assert.equal(batchPrivate.result.lockedPublicSlot, '', 'private repo batch must clear lockedPublicSlot');

// 6. plainCell ReDoS (<50ms) and decodeEntities single-pass safety in both planner and processor
const redosInput = `<table><tr><th>name</th><th>value</th></tr><tr><td>password</td><td>[label](${'a'.repeat(40)}</td></tr></table>`;
const t0 = Date.now();
const redosProc = runProcessor({ htmlB64: b64(redosInput), nativeMdB64: '', nameB64: b64('ReDoS') });
const procElapsed = Date.now() - t0;
assert.equal(redosProc.result.okFlag, '1');
assert.ok(procElapsed < 50, `note-processor plainCell ReDoS check took ${procElapsed}ms (expected <50ms)`);

const redosMenuHtml = `<table><tr><th>menu</th><th>url</th><th>type</th></tr><tr><td>[label](${'a'.repeat(40)}</td><td>/blog</td><td>sidebar</td></tr></table>`;
const t1 = Date.now();
const redosPlan = runPlanner(makePayload([rootMeta, blogNote()], redosMenuHtml));
const planElapsed = Date.now() - t1;
assert.equal(redosPlan.okFlag, '1');
assert.ok(planElapsed < 50, `snapshot-planner plainCell ReDoS check took ${planElapsed}ms (expected <50ms)`);

// Verify &amp;lt; is not double-decoded in snapshot-planner extractCustomSlugFromBody / decodeEntities
const entityTableHtml = [
  '<table>',
  '<tr><th>menu</th><th>url</th><th>type</th></tr>',
  '<tr><td>&amp;lt;Blog&amp;gt;</td><td>/blog</td><td>sidebar</td></tr>',
  '</table>'
].join('');
const entityPlan = runPlanner({
  mode: 'plan_sections',
  repoPrivate: '1',
  rootFolderNameB64: b64('Memoire'),
  rootIndexMetaB64: b64(compactRoot),
  rootIndexHtmlB64: b64(entityTableHtml),
  allNotesMetaB64: b64(compactRoot + '\n' + compactMetaLine({
    idx: 2,
    name: 'Hello World',
    folder: 'Blog',
    createdIso: '2026-01-02T00:00:00Z',
    modifiedIso: '2026-01-02T00:00:00Z',
    pinned: '0',
    tags: ''
  })),
  treeIndexB64: b64(JSON.stringify({ remoteMedia: {}, remoteAttachments: {} })),
  publicNotesSha: '',
  noteRoutesSha: '',
  publicNotesRespB64: '',
  noteRoutesRespB64: ''
});
assert.equal(entityPlan.okFlag, '1');

// Direct end-to-end check: &amp;lt; in menu url must decode once to &lt;, never double-decode to <
const ampUrlMenu = [
  '<table>',
  '<tr><th>menu</th><th>url</th><th>type</th></tr>',
  '<tr><td>Escaped</td><td>/&amp;lt;blog&amp;gt;</td><td>sidebar</td></tr>',
  '</table>'
].join('');
const ampFolderNote = compactMetaLine({
  idx: 2,
  name: 'Post',
  folder: '&lt;blog&gt;',
  createdIso: '2026-01-02T00:00:00Z',
  modifiedIso: '2026-01-02T00:00:00Z',
  pinned: '0',
  tags: ''
});
const ampUrlRes = runPlanner(makePayload([compactRoot, ampFolderNote], ampUrlMenu, compactRoot));
assert.equal(ampUrlRes.okFlag, '1', 'single-pass decodeEntities must keep &amp;lt;blog&amp;gt; as &lt;blog&gt;');
const ampUrlFp = JSON.parse(fromB64(ampUrlRes.fpMaterialB64));
assert.deepEqual(ampUrlFp.allowedList, ['&lt;blog&gt;']);

// 7. plan_sections whole-second reuse (no rollback error) + build_commit publicNotesJsonB64 & NFC slug
const prevSnapshot = {
  exporter: 'shortcuts-cherri',
  includeDrafts: false,
  root: {
    name: 'Memoire',
    notes: [
      {
        name: 'index',
        id: 'shortcuts:root-1',
        uuid: 'root-uuid-1',
        created: '2026-01-01T00:00:00.800Z',
        modified: '2026-01-01T00:00:00.800Z',
        tags: [],
        body: rootMenuHtml,
        markdown: '# Home'
      }
    ]
  },
  sections: [
    {
      name: 'Blog',
      notes: [
        {
          name: 'Hello World',
          id: 'shortcuts:note-1',
          uuid: 'note-uuid-1',
          created: '2026-01-02T00:00:00.900Z',
          modified: '2026-01-02T00:00:00.900Z',
          tags: ['notes'],
          body: '<p>Unchanged</p>',
          markdown: '# Hello World\n\nUnchanged'
        }
      ]
    }
  ]
};
const prevRoutes = { version: 1, notes: {} };
const pnSha = '1'.repeat(40);
const nrSha = '2'.repeat(40);
const baseTreeSha = 'a'.repeat(40);
const headCommitSha = 'b'.repeat(40);
const pnRespB64 = b64(JSON.stringify({ content: b64(JSON.stringify(prevSnapshot)) }));
const nrRespB64 = b64(JSON.stringify({ content: b64(JSON.stringify(prevRoutes)) }));

const reusePlan = runPlanner({
  mode: 'plan_sections',
  repoPrivate: '1',
  rootFolderNameB64: b64('Memoire'),
  rootIndexMetaB64: b64(rootMeta),
  rootIndexHtmlB64: b64(rootMenuHtml),
  allNotesMetaB64: b64([rootMeta, blogNote()].join('\n')),
  treeIndexB64: b64(JSON.stringify({ remoteMedia: {}, remoteAttachments: {} })),
  publicNotesSha: pnSha,
  noteRoutesSha: nrSha,
  publicNotesRespB64: pnRespB64,
  noteRoutesRespB64: nrRespB64
});
assert.equal(reusePlan.okFlag, '1', 'iOS whole-second timestamp must not trigger rollback error against Mac ms timestamp');
assert.equal(reusePlan.todoNotes.length, 0, 'whole-second matching notes must be reused without re-uploading');

const reuseBuild = runPlanner({
  mode: 'build_commit',
  repoPrivate: '1',
  baseTreeSha,
  headCommitSha,
  treeIndexB64: b64(JSON.stringify({ remoteMedia: {}, remoteAttachments: {} })),
  botNameB64: b64('bot'),
  botEmailB64: b64('bot@example.com'),
  stateB64: reusePlan.stateB64,
  publicNotesRespB64: pnRespB64,
  processedB64: '',
  uploadedMediaB64: ''
});
assert.equal(reuseBuild.okFlag, '1');
assert.equal(reuseBuild.noopFlag, '0', 'note-routes.json initial sync writes routes');
const reuseTree = JSON.parse(reuseBuild.treePayloadJson);
assert.equal(reuseBuild.publicNotesJsonB64, '', 'unchanged whole-second reused snapshot must not re-upload public-notes.json');
assert.ok(!reuseTree.tree.some((e) => e.path === 'notes-export/public-notes.json'));

// Dirty note with NFD slug + publicNotesJsonB64 blob placeholder check
const nfdSlugPlan = runPlanner({
  mode: 'plan_sections',
  repoPrivate: '1',
  rootFolderNameB64: b64('Memoire'),
  rootIndexMetaB64: b64(compactRoot),
  rootIndexHtmlB64: b64(rootMenuHtml),
  allNotesMetaB64: b64([
    compactRoot,
    compactMetaLine({
      idx: 2,
      name: 'Cafe Post',
      folder: 'Blog',
      createdIso: '2026-01-03T00:00:00Z',
      modifiedIso: '2026-01-03T00:00:00Z',
      pinned: '0',
      tags: ''
    })
  ].join('\n')),
  treeIndexB64: b64(JSON.stringify({ remoteMedia: {}, remoteAttachments: {} })),
  publicNotesSha: pnSha,
  noteRoutesSha: nrSha,
  publicNotesRespB64: pnRespB64,
  noteRoutesRespB64: nrRespB64
});
assert.equal(nfdSlugPlan.okFlag, '1');
const nfdSlugHtml = '<table><tr><th>name</th><th>value</th></tr><tr><td>slug</td><td>cafe\u0301</td></tr></table><p>&amp;lt;ok&amp;gt;</p>';
const processedRows = [
  [
    'all',
    2,
    'blog:0',
    b64('Cafe Post'),
    '2026-01-03T00:00:00.000Z',
    '2026-01-03T00:00:00.000Z',
    '0',
    b64(nfdSlugHtml),
    b64('# Cafe Post\n\n| name | value |\n| --- | --- |\n| slug | cafe\u0301 |'),
    '',
    'MOIRE_IMG',
    ''
  ].join('|')
];
const nfdBuild = runPlanner({
  mode: 'build_commit',
  repoPrivate: '1',
  baseTreeSha,
  headCommitSha,
  botNameB64: b64('bot'),
  botEmailB64: b64('bot@example.com'),
  stateB64: nfdSlugPlan.stateB64,
  publicNotesRespB64: pnRespB64,
  processedB64: b64(processedRows.join('\n')),
  uploadedMediaB64: ''
});
assert.equal(nfdBuild.okFlag, '1');
assert.equal(nfdBuild.noopFlag, '0');
assert.ok(nfdBuild.publicNotesJsonB64.length > 0, 'changed snapshot must emit publicNotesJsonB64');
const nfdTree = JSON.parse(nfdBuild.treePayloadJson);
const pnEntry = nfdTree.tree.find((e) => e.path === 'notes-export/public-notes.json');
assert.ok(pnEntry, 'tree must contain notes-export/public-notes.json');
assert.equal(pnEntry.sha, '__MOIRE_PUBLIC_NOTES_BLOB_SHA__', 'public-notes.json tree entry must use blob SHA placeholder');
assert.equal(pnEntry.content, undefined, 'public-notes.json tree entry must not inline multi-MB JSON content');
const nrEntry = nfdTree.tree.find((e) => e.path === 'notes-export/note-routes.json');
assert.ok(nrEntry && nrEntry.content.includes('/blog/caf\u00e9/'), 'NFD custom slug must be normalized to NFC');

// 8. Check decodeEntities &amp;lt; inside slug table does NOT double-decode '<'
const ampSlugHtml = '<table><tr><th>name</th><th>value</th></tr><tr><td>slug</td><td>&amp;lt;bad&amp;gt;</td></tr></table>';
const ampBuild = runPlanner({
  mode: 'build_commit',
  repoPrivate: '1',
  baseTreeSha,
  headCommitSha,
  botNameB64: b64('bot'),
  botEmailB64: b64('bot@example.com'),
  stateB64: nfdSlugPlan.stateB64,
  publicNotesRespB64: pnRespB64,
  processedB64: b64([
    [
      'all',
      2,
      'blog:0',
      b64('Cafe Post'),
      '2026-01-03T00:00:00.000Z',
      '2026-01-03T00:00:00.000Z',
      '0',
      b64(ampSlugHtml),
      b64('# Cafe Post'),
      '',
      'MOIRE_IMG',
      ''
    ].join('|')
  ].join('\n')),
  uploadedMediaB64: ''
});
assert.equal(ampBuild.okFlag, '1');
const ampSnap = JSON.parse(fromB64(ampBuild.publicNotesJsonB64));
assert.ok(ampSnap.sections[0].notes[0].body.includes('&amp;lt;bad&amp;gt;'));

// 9. Compile & validate shortcuts/memoire-sync.cherri when cherri binary is installed
const cherriBin = process.env.CHERRI_BIN || '/home/antigravity/.local/bin/cherri';
if (existsSync(cherriBin)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const distDir = path.join(repoRoot, 'shortcuts', 'dist');
  const hadDistBefore = existsSync(distDir);
  const out = execFileSync(
    process.execPath,
    [path.join(repoRoot, 'shortcuts', 'build.mjs'), '--verify-only'],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        MEMOIRE_SKIP_LOCAL_CONFIG: '1',
        CHERRI_BIN: cherriBin
      },
      encoding: 'utf8'
    }
  );
  assert.match(out, /Verified Memoire-Sync \(\d+ actions,/, 'shortcuts/build.mjs --verify-only must pass validateActions()');
  if (!hadDistBefore) {
    rmSync(distDir, { recursive: true, force: true });
  }
}

console.log('Shortcut precheck, batch processor, planner, and build verification tests passed.');
