import assert from 'node:assert/strict';
import { renderMarkdownDocument, renderTableOfContents } from '../src/lib/server/markdown.js';

const render = (markdown, overrides = {}) => renderMarkdownDocument(markdown, {
  sourcePath: '/content/blog/markdown-test.md',
  resolveImageHref: (href) => `/assets/${href}`,
  resolveRootHref: (href) => `/moire${href}`,
  showTableOfContents: true,
  ...overrides
});

const headings = render(`
# Page title

## Hello *world*

### Hello [world](/ignored/)

## 你好，世界！

## !!!
`);
assert.match(headings, /<h1 id="page-title">Page title<\/h1>/, 'every Markdown heading needs a stable anchor');
assert.match(headings, /<h2 id="hello-world">Hello <em>world<\/em><\/h2>/);
assert.match(headings, /<h3 id="hello-world-2">Hello <a href="\/moire\/ignored\/">world<\/a><\/h3>/);
assert.match(headings, /<h2 id="你好-世界">你好，世界！<\/h2>/, 'Unicode headings should remain readable');
assert.match(headings, /<h2 id="section">!!!<\/h2>/, 'punctuation-only headings need a safe fallback');
assert.equal((headings.match(/class="table-of-contents"/g) ?? []).length, 1);
assert.match(headings, /aria-label="Table of contents"/, 'the TOC must expose an accessible navigation landmark');
assert.match(headings, /href="#hello-world"/);
assert.match(headings, /href="#hello-world-2"/);
assert.doesNotMatch(headings, /href="#page-title"/, 'the page H1 does not belong in the H2-H6 TOC');
assert.match(
  headings,
  /href="#hello-world"[^]*?<ol><li><a href="#hello-world-2"/,
  'subheadings should be represented as a nested list'
);

const withoutToc = render('## Kept anchor', { showTableOfContents: false });
assert.doesNotMatch(withoutToc, /table-of-contents/);
assert.match(withoutToc, /<h2 id="kept-anchor">/, 'disabling the TOC must not remove permanent heading anchors');
assert.doesNotMatch(render('# Only a page title'), /table-of-contents/, 'a document without H2-H6 headings needs no TOC');

const nestedList = render(`
- **Func key:**
  - System Preferences > Keyboard
`);
assert.match(
  nestedList,
  /<ul>\s*<li>(?:<p>)?<strong>Func key:<\/strong>(?:<\/p>)?<ul>/,
  'Apple Notes nested lists should remain nested'
);

const monoBlock = render(`
\`\`\`sh
defaults write -g NSWindowShouldDragOnGesture -bool true
\`\`\`
`);
assert.match(
  monoBlock,
  /<pre><code>defaults write <span class="code-flag">-g<\/span> NSWindowShouldDragOnGesture/,
  'Apple Notes mono blocks should render as highlighted fenced code blocks'
);

const footnotes = render(`
Text[^note], repeated[^note], and a missing[^missing].

Inline code stays literal: \`[^note]\`.

\`\`\`
[^code]: this is code
\`\`\`

[^note]: A **safe** note with [root](/guide/), [unsafe](javascript:alert(1)), and <script>alert(1)</script>.

    A continuation paragraph with ![alt](note.png).
`);
assert.match(footnotes, /id="moire:fnref:1:1"/);
assert.match(footnotes, /id="moire:fnref:1:2"/, 'repeated references need distinct return targets');
assert.match(footnotes, /id="moire:fn:1"/);
assert.match(footnotes, /href="#moire:fn:1" aria-label="Footnote 1"/);
assert.match(footnotes, /href="#moire:fnref:1:1"/);
assert.match(footnotes, /href="#moire:fnref:1:2"/);
assert.match(footnotes, /<strong>safe<\/strong>/, 'footnote definitions should support ordinary Markdown');
assert.match(footnotes, /href="\/moire\/guide\/"/, 'root-relative footnote links must respect the configured base path');
assert.match(footnotes, /<img loading="lazy" decoding="async" src="\/assets\/note\.png" alt="alt">/, 'footnote images must use the normal asset resolver');
assert.match(footnotes, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, 'raw HTML in footnotes must stay escaped');
assert.doesNotMatch(footnotes, /javascript:/, 'unsafe links in footnotes must not reach rendered HTML');
assert.match(footnotes, /missing\[\^missing\]/, 'undefined footnotes should stay visible rather than becoming broken links');
assert.match(footnotes, /<code>\[\^note\]<\/code>/, 'footnote syntax inside inline code must stay literal');
assert.match(footnotes, /<code>\[\^code\]: this is code/, 'footnote definitions inside fenced code must stay literal');
assert.doesNotMatch(footnotes, /\[\^note\]:/, 'a real definition must not render in the article body');

const collisionProof = render('## moire fn 1\n\nText[^a].\n\n[^a]: Footnote.');
assert.match(collisionProof, /<h2 id="moire-fn-1">/, 'heading anchors retain their readable slug');
assert.match(collisionProof, /id="moire:fn:1"/, 'footnotes use a namespace headings cannot produce');

const embeds = render('[https://embed.music.apple.com/cn/album/marry-you/576670451?i=576670463](https://embed.music.apple.com/cn/album/marry-you/576670451?i=576670463)');
assert.match(embeds, /class="link-embed link-embed-apple-music"/, 'bare Apple Music links should render as embeds');
assert.match(embeds, /<iframe src="https:\/\/embed\.music\.apple\.com\/cn\/album\/marry-you\/576670451\?i=576670463"/);
assert.doesNotMatch(embeds, /<p>\s*<div class="link-embed/, 'block embeds must not remain wrapped inside paragraphs');

const youtubeEmbed = render('[https://youtu.be/dQw4w9WgXcQ](https://youtu.be/dQw4w9WgXcQ)');
assert.match(youtubeEmbed, /https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/, 'bare YouTube links should use privacy-preserving embed URLs');

const appleMap = render('[https://maps.apple.com/?ll=40.025272,116.286638&q=%E5%9B%BD%E5%AE%B6%E5%86%9C%E4%B8%9A%E5%9B%BE%E4%B9%A6%E9%A6%86&t=m](https://maps.apple.com/?ll=40.025272,116.286638&q=%E5%9B%BD%E5%AE%B6%E5%86%9C%E4%B8%9A%E5%9B%BE%E4%B9%A6%E9%A6%86&t=m)');
assert.match(appleMap, /class="link-embed link-embed-card link-embed-map link-embed-apple-map"/, 'Apple Maps links should render as map cards');
assert.match(appleMap, /国家农业图书馆/, 'Apple Maps cards should decode q labels');
assert.match(appleMap, /40\.025272,116\.286638/, 'Apple Maps cards should show coordinates when available');
assert.match(appleMap, /<span class="link-card-body"><strong>国家农业图书馆<\/strong><small>Apple Maps · 40\.025272,116\.286638 · maps\.apple\.com<\/small><\/span>/);
assert.doesNotMatch(appleMap, /link-card-eyebrow/);

const googleMap = render('[https://www.google.com/maps/place/Beijing/@39.904211,116.407395,10z](https://www.google.com/maps/place/Beijing/@39.904211,116.407395,10z)');
assert.match(googleMap, /class="link-embed link-embed-card link-embed-map link-embed-google-map"/, 'Google Maps links should render as map cards');
assert.match(googleMap, /Beijing/, 'Google Maps cards should use the path place label');

const bilibili = render('[https://www.bilibili.com/video/BV1xx411c7mD](https://www.bilibili.com/video/BV1xx411c7mD)');
assert.match(bilibili, /class="link-embed link-embed-card link-embed-service link-embed-bilibili"/, 'Bilibili bare links should render as service cards');
assert.match(bilibili, /Bilibili video BV1xx411c7mD/);

const xiaohongshu = render('[https://www.xiaohongshu.com/explore/65abcdef](https://www.xiaohongshu.com/explore/65abcdef)');
assert.match(xiaohongshu, /class="link-embed link-embed-card link-embed-service link-embed-xiaohongshu"/, 'Xiaohongshu bare links should render as service cards');
assert.match(xiaohongshu, /Xiaohongshu note 65abcdef/);

const github = render('[https://github.com/guoyingwei6/memoire](https://github.com/guoyingwei6/memoire)');
assert.match(github, /class="link-embed link-embed-card link-embed-service link-embed-github"/, 'GitHub repository bare links should render as service cards');
assert.match(github, /guoyingwei6\/memoire/);
assert.match(github, /<span class="link-card-body"><strong>guoyingwei6\/memoire<\/strong><small>GitHub · github\.com<\/small><\/span>/);
assert.doesNotMatch(github, /link-card-eyebrow/);

const doi = render('[https://doi.org/10.1038/s41586-020-2649-2](https://doi.org/10.1038/s41586-020-2649-2)');
assert.match(doi, /class="link-embed link-embed-card link-embed-service link-embed-doi"/, 'DOI bare links should render as service cards');
assert.match(doi, /10.1038\/s41586-020-2649-2/);

const attachments = render(`
::moire-attachment
type: audio
title: New Recording
href: ../media/attachments/recording.m4a
mime: audio/mp4
size: 42000
duration: 4.7
::

::moire-attachment
type: pdf
title: Paper
href: ../media/attachments/paper.pdf
mime: application/pdf
size: 250000
::
`);
assert.match(attachments, /class="moire-attachment moire-attachment-audio"/, 'audio attachments should render as cards');
assert.match(attachments, /<audio controls preload="metadata" src="\/assets\/\.\.\/media\/attachments\/recording\.m4a"><\/audio>/);
assert.match(attachments, /New Recording/);
assert.match(attachments, /5s/);
assert.match(
  attachments,
  /moire-attachment-audio"><div class="attachment-main">[\s\S]*?<a class="attachment-open"[^>]*>Open<\/a><\/div><audio/,
  'audio Open links should stay in the card header beside the title'
);
assert.match(attachments, /class="moire-attachment moire-attachment-pdf"/, 'PDF attachments should render as inline previews');
assert.match(attachments, /<iframe src="\/assets\/\.\.\/media\/attachments\/paper\.pdf" title="Paper" loading="lazy"><\/iframe>/);
assert.match(
  attachments,
  /moire-attachment-pdf"><div class="attachment-main">[\s\S]*?<a class="attachment-open"[^>]*>Open<\/a><\/div><iframe/,
  'PDF Open links should stay in the same header position as audio attachments'
);

const fencedAttachment = render(`
\`\`\`md
::moire-attachment
type: pdf
title: Literal
href: ../media/attachments/literal.pdf
::
\`\`\`

~~~
::moire-attachment
type: pdf
title: Tilde
href: ../media/attachments/tilde.pdf
::
~~~
`);
assert.doesNotMatch(fencedAttachment, /class="moire-attachment/, 'attachments inside fenced code blocks must stay literal');

for (const unsafeHref of [
  '',
  'https://evil.example/a.pdf',
  '/etc/passwd',
  '../media/attachments/../secret.pdf',
  '../media/attachments/icon.svg',
  '../media/attachments/icon.%73vg',
  '../media/attachments/doc.pdf?x=1',
  '../media/attachments/doc.pdf#p=1',
  '..\\media\\attachments\\doc.pdf'
]) {
  const rendered = render(`::moire-attachment\ntype: file\ntitle: Bad\nhref: ${unsafeHref}\n::`);
  assert.doesNotMatch(rendered, /class="moire-attachment/, `unsafe attachment href must be rejected: ${unsafeHref}`);
}

const dollarTitle = render(`::moire-attachment\ntype: file\ntitle: Cost $& and $'\nhref: ../media/attachments/receipt.pdf\n::`);
assert.match(dollarTitle, /Cost \$&amp; and \$&#39;/, 'replacement patterns in attachment titles must not expand');

const labelledMusic = render('[listen](https://embed.music.apple.com/cn/album/marry-you/576670451?i=576670463)');
assert.doesNotMatch(labelledMusic, /link-embed-apple-music/, 'labelled media links should stay ordinary links');
const labelledMap = render('[open map](https://maps.apple.com/?ll=40.025272,116.286638&q=Place)');
assert.doesNotMatch(labelledMap, /link-embed-map/, 'labelled map links should stay ordinary links');
const labelledGithub = render('[repo](https://github.com/guoyingwei6/memoire)');
assert.doesNotMatch(labelledGithub, /link-embed-github/, 'labelled GitHub links should stay ordinary links');

assert.throws(
  () => render('Use[^a].\n\n[^a]: One\n[^A]: Two'),
  /Duplicate footnote definition/,
  'ambiguous case-insensitive definitions must fail the build'
);

const escapedToc = renderTableOfContents([{ depth: 2, id: 'safe" onclick="bad', text: '<unsafe>' }]);
assert.match(escapedToc, /href="#safe&quot; onclick=&quot;bad"/);
assert.match(escapedToc, /&lt;unsafe&gt;/);
assert.doesNotMatch(escapedToc, /<unsafe>/);

const shellTokens = render(`
\`\`\`sh
echo 'it is 42' && echo don't # comment with -flag and 99
\`\`\`
`);
assert.match(shellTokens, /<div class="code-block"><button class="code-copy" type="button" aria-label="Copy code">Copy<\/button><pre><code>/, 'code blocks should include copy wrapper');
assert.doesNotMatch(shellTokens, /&#<span class="code-number">39<\/span>;|&#39;<span/, 'HTML entity digits from single quotes must never be wrapped as code-number');
assert.match(shellTokens, /<span class="code-comment"># comment with -flag and 99<\/span>/, 'comments must not contain inner flag/number spans');

const responsiveImages = render(`
![Hero](hero.jpg)

::moire-gallery
![G1](g1.jpg)
![G2](g2.jpg)
![G3](g3.jpg)
::
`, {
  resolveImageSet: (href) => ({
    href: `/assets/${href}`,
    src: `/assets/${href}-640.webp`,
    srcset: `/assets/${href}-640.webp 640w`,
    sizes: '(max-width: 959px) calc(100vw - 2rem), 640px',
    width: 1200,
    height: 800
  })
});
assert.match(responsiveImages, /alt="Hero" width="1200" height="800" loading="eager" decoding="async" fetchpriority="high"/, 'primary responsive image must be eager with fetchpriority=high');
assert.equal((responsiveImages.match(/fetchpriority="high"/g) ?? []).length, 1, 'only the first eager image should have fetchpriority=high');
assert.match(responsiveImages, /alt="G1" width="1200" height="800" loading="eager" decoding="async"/);
assert.match(responsiveImages, /alt="G2" width="1200" height="800" loading="eager" decoding="async"/);
assert.match(responsiveImages, /alt="G3" width="1200" height="800" loading="lazy" decoding="async"/);

const galleryFirst = render(`
::moire-gallery
![G1](g1.jpg)
![G2](g2.jpg)
![G3](g3.jpg)
::
`, {
  resolveImageSet: (href) => ({
    href: `/assets/${href}`,
    src: `/assets/${href}-640.webp`,
    srcset: `/assets/${href}-640.webp 640w`,
    sizes: '(max-width: 639px) calc(100vw - 2rem), 312px',
    width: 800,
    height: 600
  })
});
assert.match(galleryFirst, /alt="G1" width="800" height="600" loading="eager" decoding="async" fetchpriority="high"/);
assert.match(galleryFirst, /alt="G2" width="800" height="600" loading="eager" decoding="async">/);
assert.match(galleryFirst, /alt="G3" width="800" height="600" loading="lazy" decoding="async">/);

const googleSearch = render('[https://www.google.com/search?q=memoire](https://www.google.com/search?q=memoire)');
assert.doesNotMatch(googleSearch, /link-embed-google-map/, 'non-Maps Google URLs must not render as map cards');
const gooGlNonMap = render('[https://goo.gl/abc123](https://goo.gl/abc123)');
assert.doesNotMatch(gooGlNonMap, /link-embed-google-map/, 'non-Maps goo.gl URLs must not render as map cards');
const mapsAppShort = render('[https://maps.app.goo.gl/abc123](https://maps.app.goo.gl/abc123)');
assert.match(mapsAppShort, /link-embed-google-map/, 'maps.app.goo.gl links must render as Google Maps cards');

const mixedEmbed = render('Before line\n[https://youtu.be/dQw4w9WgXcQ](https://youtu.be/dQw4w9WgXcQ)\nAfter line');
assert.doesNotMatch(mixedEmbed, /<p>(?:(?!<\/p>)[\s\S])*?<div class="link-embed/, 'mixed paragraphs must split embed divs out of <p>');
assert.match(mixedEmbed, /<p>Before line<\/p>\s*<div class="link-embed link-embed-youtube">[\s\S]*?<\/div>\s*<p>After line<\/p>/);

console.log('Markdown TOC and footnote tests passed.');
