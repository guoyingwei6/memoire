import { Marked, Renderer } from 'marked';
import { isSafeLinkHref } from './safe-link.js';

/**
 * @typedef {{ depth: number, id: string, text: string }} TableOfContentsEntry
 * @typedef {{ href: string, src: string, srcset: string, sizes: string, width?: number, height?: number }} ResponsiveImageSet
 * @typedef {{
 *   sourcePath: string,
 *   resolveImageHref: (href: string) => string,
 *   resolveImageSet?: (href: string, options?: { inGallery?: boolean }) => ResponsiveImageSet | null,
 *   resolveRootHref: (href: string) => string,
 *   showTableOfContents: boolean,
 *   eagerFirstImage?: boolean
 * }} RenderMarkdownOptions
 * @typedef {{ imageIndex: number, eagerFirstImage: boolean }} ImageRenderState
 */

/** @param {string} value */
function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Heading anchors deliberately contain only Unicode letters/numbers and `-`.
 * Keeping non-Latin scripts makes Chinese headings readable while excluding
 * characters that could escape an HTML attribute or be interpreted as a URL.
 *
 * @param {string} value
 */
function headingSlug(value) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Mark}+/gu, '')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'section';
}

/**
 * @param {unknown[]} tokens
 * @returns {string}
 */
function plainTextFromTokens(tokens) {
  return tokens.map((token) => {
    if (!token || typeof token !== 'object') return '';
    const candidate = /** @type {{ type?: string, text?: string, tokens?: unknown[] }} */ (token);
    if (candidate.type === 'br') return ' ';
    if (Array.isArray(candidate.tokens)) return plainTextFromTokens(candidate.tokens);
    return typeof candidate.text === 'string' ? candidate.text : '';
  }).join('');
}

/**
 * @param {string} label
 */
function normalizeFootnoteLabel(label) {
  return label.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Extract footnote definitions before Marked can interpret them as ordinary
 * reference links. Definitions in fenced code blocks remain untouched.
 * Continuation paragraphs follow the usual four-space/tab indentation rule.
 *
 * @param {string} markdown
 * @param {string} sourcePath
 */
function extractFootnoteDefinitions(markdown, sourcePath) {
  const lines = markdown.split(/\r?\n/);
  const removed = new Set();
  /** @type {Map<string, string>} */
  const definitions = new Map();
  let fence = /** @type {{ marker: string, length: number } | null} */ (null);

  for (let index = 0; index < lines.length; index += 1) {
    const fenceMatch = lines[index].match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence?.marker === marker && fenceMatch[1].length >= fence.length) fence = null;
      else if (!fence) fence = { marker, length: fenceMatch[1].length };
      continue;
    }
    if (fence) continue;

    const definition = lines[index].match(/^\s{0,3}\[\^([^\]\r\n]+)\]:[ \t]*(.*)$/);
    if (!definition) continue;
    const label = normalizeFootnoteLabel(definition[1]);
    if (!label) continue;
    if (definitions.has(label)) {
      throw new Error(`Duplicate footnote definition [^${definition[1]}] in ${sourcePath}`);
    }

    const body = [definition[2]];
    removed.add(index);
    let cursor = index + 1;
    while (cursor < lines.length) {
      const continuation = lines[cursor].match(/^(?: {4}|\t)(.*)$/);
      if (continuation) {
        body.push(continuation[1]);
        removed.add(cursor);
        cursor += 1;
        continue;
      }

      if (/^\s*$/.test(lines[cursor])) {
        const next = lines[cursor + 1];
        if (next !== undefined && /^(?: {4}|\t)/.test(next)) {
          body.push('');
          removed.add(cursor);
          cursor += 1;
          continue;
        }
      }
      break;
    }

    definitions.set(label, body.join('\n').trim());
    index = cursor - 1;
  }

  return {
    markdown: lines.filter((_, index) => !removed.has(index)).join('\n'),
    definitions
  };
}

/**
 * @param {RenderMarkdownOptions} options
 * @param {(text: string) => string} nextHeadingId
 * @param {TableOfContentsEntry[] | null} headings
 * @param {ImageRenderState} [imageState]
 */
function createRenderer(options, nextHeadingId, headings, imageState = { imageIndex: 0, eagerFirstImage: false }) {
  const renderer = new Renderer();
  const renderLink = renderer.link;
  const renderCode = renderer.code;

  renderer.image = function (token) {
    return renderImageHtml(token, options, imageState, false, -1);
  };

  renderer.link = function (token) {
    if (!isSafeLinkHref(token.href)) return this.parser.parseInline(token.tokens);
    const href = token.href.startsWith('/') ? options.resolveRootHref(token.href) : token.href;
    const embed = renderBareLinkEmbed(href, plainTextFromTokens(token.tokens));
    if (embed) return embed;
    return renderLink.call(this, { ...token, href });
  };

  renderer.heading = function (token) {
    const text = plainTextFromTokens(token.tokens);
    const id = nextHeadingId(text);
    if (headings && token.depth >= 2) headings.push({ depth: token.depth, id, text });
    return `<h${token.depth} id="${escapeHtml(id)}">${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
  };

  renderer.code = function (token) {
    const language = String(token.lang || '').trim().toLowerCase();
    let preHtml;
    if (!language || ['sh', 'shell', 'bash', 'zsh'].includes(language)) {
      preHtml = `<pre><code>${highlightShellCode(String(token.text || ''))}</code></pre>`;
    } else {
      preHtml = renderCode.call(this, token).trimEnd();
    }
    return `<div class="code-block"><button class="code-copy" type="button" aria-label="Copy code">Copy</button>${preHtml}</div>\n`;
  };

  renderer.html = (token) => escapeHtml(token.text);
  return renderer;
}

/**
 * @param {{ href: string, text?: string, title?: string | null }} token
 * @param {RenderMarkdownOptions} options
 * @param {ImageRenderState} [imageState]
 * @param {boolean} [inGallery]
 * @param {number} [galleryIndex]
 */
function renderImageHtml(
  token,
  options,
  imageState = { imageIndex: 0, eagerFirstImage: false },
  inGallery = false,
  galleryIndex = -1
) {
  const responsive = options.resolveImageSet?.(token.href, { inGallery }) ?? null;
  if (responsive) {
    const alt = escapeHtml(token.text || '');
    const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
    const caption = (token.title || token.text || '').trim();
    const captionAttr = caption ? ` data-caption="${escapeHtml(caption)}"` : '';
    const ariaLabelAttr = caption ? '' : ' aria-label="Open image"';
    const sizeAttrs = responsive.width && responsive.height
      ? ` width="${responsive.width}" height="${responsive.height}"`
      : '';
    imageState.imageIndex += 1;
    const isPrimary = imageState.eagerFirstImage && imageState.imageIndex === 1;
    const isEager = isPrimary || (imageState.eagerFirstImage && inGallery && galleryIndex >= 0 && galleryIndex < 2);
    const loading = isEager ? 'eager' : 'lazy';
    const fetchPriorityAttr = isPrimary ? ' fetchpriority="high"' : '';
    return `<a class="image-link" href="${escapeHtml(responsive.href)}" target="_blank" rel="noreferrer"${captionAttr}${ariaLabelAttr}><img src="${escapeHtml(responsive.src)}" srcset="${escapeHtml(responsive.srcset)}" sizes="${escapeHtml(responsive.sizes)}" alt="${alt}"${title}${sizeAttrs} loading="${loading}" decoding="async"${fetchPriorityAttr}></a>`;
  }
  const href = options.resolveImageHref(token.href);
  if (!href) return '';
  const alt = escapeHtml(token.text || '');
  const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
  return `<img loading="lazy" decoding="async" src="${escapeHtml(href)}" alt="${alt}"${title}>`;
}

/** @param {string} rawHref */
function isSafeAttachmentHref(rawHref) {
  const value = String(rawHref || '').trim();
  if (!value) return false;
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return false;
  if (value.startsWith('/') || value.includes('\\') || /[?#]/.test(value)) return false;
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return false;
  }
  if (decoded.startsWith('/') || decoded.includes('\\') || /[?#]/.test(decoded)) return false;
  if (/\.svg$/i.test(decoded)) return false;
  const segments = decoded.split('/');
  let seenNonParent = false;
  for (const segment of segments) {
    if (!segment || segment === '.') return false;
    if (segment === '..') {
      if (seenNonParent) return false;
      continue;
    }
    seenNonParent = true;
  }
  return /^(?:\.\.\/)*media\/attachments\/[^/\u0000-\u001f\u007f]+$/.test(decoded);
}

/** @param {Record<string, string>} fields @param {RenderMarkdownOptions} options */
function renderAttachmentHtml(fields, options) {
  const rawHref = String(fields.href || '').trim();
  if (!isSafeAttachmentHref(rawHref)) return '';
  const href = options.resolveImageHref(rawHref);
  if (!href) return '';
  const type = normalizeAttachmentType(fields.type);
  const title = fields.title || 'Attachment';
  const meta = attachmentMeta(fields);
  const safeHref = escapeHtml(href);
  const safeTitle = escapeHtml(title);
  const safeMeta = meta ? `<span>${escapeHtml(meta)}</span>` : '';
  const openLink = `<a class="attachment-open" href="${safeHref}" target="_blank" rel="noreferrer">Open</a>`;

  if (type === 'audio') {
    return `<div class="moire-attachment moire-attachment-audio"><div class="attachment-main"><span class="attachment-icon" aria-hidden="true">▶</span><div><strong>${safeTitle}</strong>${safeMeta}</div>${openLink}</div><audio controls preload="metadata" src="${safeHref}"></audio></div>\n`;
  }

  if (type === 'video') {
    return `<div class="moire-attachment moire-attachment-video"><div class="attachment-main"><span class="attachment-icon" aria-hidden="true">▶</span><div><strong>${safeTitle}</strong>${safeMeta}</div>${openLink}</div><video controls preload="metadata" src="${safeHref}"></video></div>\n`;
  }

  if (type === 'pdf') {
    return `<div class="moire-attachment moire-attachment-pdf"><div class="attachment-main"><span class="attachment-icon" aria-hidden="true">PDF</span><div><strong>${safeTitle}</strong>${safeMeta}</div>${openLink}</div><iframe src="${safeHref}" title="${safeTitle}" loading="lazy"></iframe></div>\n`;
  }

  return `<div class="moire-attachment moire-attachment-file"><div class="attachment-main"><span class="attachment-icon" aria-hidden="true">↗</span><div><strong>${safeTitle}</strong>${safeMeta}</div>${openLink}</div></div>\n`;
}

/** @param {string} value */
function normalizeAttachmentType(value) {
  const type = String(value || '').trim().toLowerCase();
  return ['audio', 'pdf', 'video', 'file'].includes(type) ? type : 'file';
}

/** @param {Record<string, string>} fields */
function attachmentMeta(fields) {
  const parts = [];
  if (fields.mime) parts.push(fields.mime);
  const size = Number(fields.size);
  if (Number.isFinite(size) && size > 0) parts.push(formatBytes(size));
  const duration = Number(fields.duration);
  if (Number.isFinite(duration) && duration > 0) parts.push(formatDuration(duration));
  return parts.join(' · ');
}

/** @param {number} bytes */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** @param {number} seconds */
function formatDuration(seconds) {
  const rounded = Math.max(1, Math.round(seconds));
  const minutes = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return minutes ? `${minutes}:${String(rest).padStart(2, '0')}` : `${rest}s`;
}

/** @param {string} body */
function parseAttachmentFields(body) {
  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z][\w-]*):\s*(.*?)\s*$/);
    if (!match) continue;
    fields[match[1].toLowerCase()] = match[2].trim();
  }
  return fields;
}

/**
 * Marked block extensions are fragile for adjacent custom blocks here: the
 * first attachment can render while the following block tail is parsed as a
 * paragraph. Preprocess these internal blocks into opaque placeholders, then
 * restore the rendered HTML after normal Markdown parsing.
 *
/**
 * @param {string} markdown
 * @param {RenderMarkdownOptions} options
 * @param {string} prefix
 */
function extractAttachmentBlocks(markdown, options, prefix) {
  const lines = String(markdown || '').split(/\r?\n/);
  /** @type {string[]} */
  const blocks = [];
  /** @type {string[]} */
  const output = [];
  /** @type {{ marker: '`' | '~', length: number } | null} */
  let fence = null;

  for (let index = 0; index < lines.length; index += 1) {
    const fenceMatch = lines[index].match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = /** @type {'`' | '~'} */ (fenceMatch[1][0]);
      const length = fenceMatch[1].length;
      if (!fence) {
        fence = { marker, length };
      } else if (
        fence.marker === marker
        && length >= fence.length
        && /^\s*$/.test(lines[index].slice(fenceMatch[0].length))
      ) {
        fence = null;
      }
      output.push(lines[index]);
      continue;
    }
    if (!fence && /^::moire-attachment[ \t]*$/.test(lines[index])) {
      let closeIndex = -1;
      for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
        if (/^::[ \t]*$/.test(lines[cursor])) {
          closeIndex = cursor;
          break;
        }
      }
      if (closeIndex !== -1) {
        const marker = `${prefix}${blocks.length}`;
        const fields = parseAttachmentFields(lines.slice(index + 1, closeIndex).join('\n'));
        blocks.push(renderAttachmentHtml(fields, options));
        output.push('', marker, '');
        index = closeIndex;
        continue;
      }
    }
    output.push(lines[index]);
  }
  return { body: output.join('\n'), blocks };
}

/**
 * @param {string} html
 * @param {string[]} blocks
 * @param {string} prefix
 */
function restoreAttachmentBlocks(html, blocks, prefix) {
  let output = html;
  blocks.forEach((block, index) => {
    const marker = `${prefix}${index}`;
    const pattern = new RegExp(`<p>\\s*${marker}\\s*<\\/p>|${marker}`, 'g');
    output = output.replace(pattern, () => block);
  });
  return output;
}

const SHELL_TOKEN_PATTERN = /(#[^\n]*)|('[^']*'|"[^"\\]*(?:\\.[^"\\]*)*")|(\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}\n]+\})|((?:^|(?<=\s))--?[A-Za-z0-9][\w-]*)|((?<![\w.-])\d+(?:\.\d+)?(?![\w.-]))|\b(true|false|TRUE|FALSE|Default)\b/gm;

/** @param {string} rawCode */
function highlightShellCode(rawCode) {
  let result = '';
  let lastIndex = 0;
  SHELL_TOKEN_PATTERN.lastIndex = 0;

  let match;
  while ((match = SHELL_TOKEN_PATTERN.exec(rawCode)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(rawCode.slice(lastIndex, match.index));
    }
    const [token, comment, quoted, envVar, flag, number, literal] = match;
    if (comment !== undefined) {
      result += `<span class="code-comment">${escapeHtml(comment)}</span>`;
    } else if (quoted !== undefined) {
      result += `<span class="code-string">${escapeHtml(quoted)}</span>`;
    } else if (envVar !== undefined) {
      result += `<span class="code-variable">${escapeHtml(envVar)}</span>`;
    } else if (flag !== undefined) {
      result += `<span class="code-flag">${escapeHtml(flag)}</span>`;
    } else if (number !== undefined) {
      result += `<span class="code-number">${escapeHtml(number)}</span>`;
    } else if (literal !== undefined) {
      result += `<span class="code-literal">${escapeHtml(literal)}</span>`;
    } else {
      result += escapeHtml(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < rawCode.length) {
    result += escapeHtml(rawCode.slice(lastIndex));
  }
  return result;
}

/**
 * Montaigne turns supported bare media links into rich embeds. Keep this narrow:
 * only auto-embed when the visible label is the URL itself, so ordinary labelled
 * links keep behaving like links.
 *
 * @param {string} href
 * @param {string} label
 */
function renderBareLinkEmbed(href, label) {
  const url = safeUrl(href);
  if (!url) return '';
  if (label.trim() && normalizeUrlLabel(label) !== normalizeUrlLabel(url.href)) return '';

  const youtube = youtubeEmbedUrl(url);
  if (youtube) {
    return `<div class="link-embed link-embed-youtube"><iframe src="${escapeHtml(youtube)}" title="YouTube video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`;
  }

  if (url.hostname === 'embed.music.apple.com' || url.hostname === 'music.apple.com') {
    const embedUrl = url.hostname === 'embed.music.apple.com'
      ? url.href
      : `https://embed.music.apple.com${url.pathname}${url.search}`;
    return `<div class="link-embed link-embed-apple-music"><iframe src="${escapeHtml(embedUrl)}" title="Apple Music" loading="lazy" allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write"></iframe></div>`;
  }

  if (url.hostname === 'open.spotify.com') {
    return `<div class="link-embed link-embed-spotify"><iframe src="${escapeHtml(url.href)}" title="Spotify" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe></div>`;
  }

  if (url.hostname === 'podcasts.apple.com' || url.hostname === 'embed.podcasts.apple.com') {
    const embedUrl = url.hostname === 'embed.podcasts.apple.com'
      ? url.href
      : `https://embed.podcasts.apple.com${url.pathname}${url.search}`;
    return `<div class="link-embed link-embed-apple-podcast"><iframe src="${escapeHtml(embedUrl)}" title="Apple Podcasts" loading="lazy" allow="autoplay *; encrypted-media *; fullscreen *"></iframe></div>`;
  }

  if (url.hostname === 'tv.apple.com' || url.hostname === 'embed.tv.apple.com') {
    const embedUrl = url.hostname === 'embed.tv.apple.com'
      ? url.href
      : `https://embed.tv.apple.com${url.pathname}${url.search}`;
    return `<div class="link-embed link-embed-apple-tv"><iframe src="${escapeHtml(embedUrl)}" title="Apple TV" loading="lazy" allow="autoplay *; encrypted-media *; fullscreen *"></iframe></div>`;
  }

  const mapCard = mapPreview(url);
  if (mapCard) return mapCard;

  const serviceCard = servicePreview(url);
  if (serviceCard) return serviceCard;

  return '';
}

/** @param {URL} url */
function mapPreview(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const isAppleMap = host === 'maps.apple.com';
  const isGoogleMapsHost = /^maps\.google\.(?:[a-z]{2,3}|(?:co|com)\.[a-z]{2})$/.test(host)
    || host === 'maps.app.goo.gl';
  const isGoogleHost = /^google\.(?:[a-z]{2,3}|(?:co|com)\.[a-z]{2})$/.test(host)
    || host === 'goo.gl';
  const isGoogleMap = isGoogleMapsHost || (isGoogleHost && /^\/maps(?:\/|$)/i.test(url.pathname));
  if (!isAppleMap && !isGoogleMap) return '';

  const label = mapLabel(url) || (isAppleMap ? 'Apple Maps location' : 'Google Maps location');
  const provider = isAppleMap ? 'Apple Maps' : 'Google Maps';
  const coordinates = mapCoordinates(url);
  const description = coordinates ? `${provider} · ${coordinates}` : provider;

  return cardEmbed({
    className: isAppleMap ? 'link-embed-map link-embed-apple-map' : 'link-embed-map link-embed-google-map',
    href: url.href,
    eyebrow: provider,
    title: label,
    description,
    domain: compactHost(url.hostname),
    map: true
  });
}

/** @param {URL} url */
function servicePreview(url) {
  const host = url.hostname.replace(/^www\./, '');

  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') {
    const bv = url.pathname.match(/\/video\/([^/?#]+)/i)?.[1] || '';
    return cardEmbed({
      className: 'link-embed-service link-embed-bilibili',
      href: url.href,
      eyebrow: 'Bilibili',
      title: bv ? `Bilibili video ${decodeUrlText(bv)}` : 'Bilibili video',
      description: 'Open video on Bilibili',
      domain: compactHost(url.hostname),
      icon: '▶'
    });
  }

  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com') {
    const noteId = url.pathname.match(/\/(?:explore|discovery\/item)\/([^/?#]+)/i)?.[1] || '';
    return cardEmbed({
      className: 'link-embed-service link-embed-xiaohongshu',
      href: url.href,
      eyebrow: 'Xiaohongshu',
      title: noteId ? `Xiaohongshu note ${decodeUrlText(noteId)}` : 'Xiaohongshu note',
      description: 'Open note on Xiaohongshu',
      domain: compactHost(url.hostname),
      icon: '小'
    });
  }

  if (host === 'github.com') {
    const [owner, repo] = url.pathname.split('/').filter(Boolean);
    if (!owner || !repo) return '';
    return cardEmbed({
      className: 'link-embed-service link-embed-github',
      href: url.href,
      eyebrow: 'GitHub',
      title: `${decodeUrlText(owner)}/${decodeUrlText(repo)}`,
      description: 'Repository on GitHub',
      domain: 'github.com',
      icon: '⌘'
    });
  }

  if (host === 'doi.org' || host === 'dx.doi.org') {
    const doi = url.pathname.replace(/^\/+/, '');
    if (!doi) return '';
    return cardEmbed({
      className: 'link-embed-service link-embed-doi',
      href: url.href,
      eyebrow: 'DOI',
      title: decodeUrlText(doi),
      description: 'Open publication record',
      domain: 'doi.org',
      icon: '↗'
    });
  }

  return '';
}

/**
 * @param {{
 *   className: string,
 *   href: string,
 *   eyebrow: string,
 *   title: string,
 *   description: string,
 *   domain: string,
 *   image?: string,
 *   imageAlt?: string,
 *   map?: boolean,
 *   icon?: string
 * }} options
 */
function cardEmbed(options) {
  const preview = options.image
    ? `<img src="${escapeHtml(options.image)}" alt="${escapeHtml(options.imageAlt || '')}" loading="lazy" decoding="async">`
    : `<span aria-hidden="true">${escapeHtml(options.icon || (options.map ? '🗺️' : '↗'))}</span>`;
  const metaText = options.map
    ? `${options.description} · ${options.domain}`
    : `${options.eyebrow} · ${options.domain}`;

  return `<div class="link-embed link-embed-card ${escapeHtml(options.className)}"><a class="link-card" href="${escapeHtml(options.href)}" target="_blank" rel="noreferrer"><span class="link-card-body"><strong>${escapeHtml(options.title)}</strong><small>${escapeHtml(metaText)}</small></span><span class="link-card-preview ${options.map ? 'link-card-map-preview' : ''}">${preview}</span></a></div>`;
}

/** @param {URL} url */
function mapLabel(url) {
  const q = url.searchParams.get('q') || url.searchParams.get('query') || url.searchParams.get('address');
  if (q) return decodeUrlText(q);

  const pathParts = url.pathname.split('/').filter(Boolean);
  const placeIndex = pathParts.findIndex((part) => part.toLowerCase() === 'place');
  if (placeIndex >= 0 && pathParts[placeIndex + 1]) return decodeUrlText(pathParts[placeIndex + 1]);
  return '';
}

/** @param {URL} url */
function mapCoordinates(url) {
  const ll = url.searchParams.get('ll') || url.searchParams.get('center');
  if (ll && /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(ll)) return ll;

  const atMatch = url.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) return `${atMatch[1]},${atMatch[2]}`;
  return '';
}

/** @param {string} value */
function decodeUrlText(value) {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' ')).trim();
  } catch {
    return value.trim();
  }
}

/** @param {string} value */
function compactHost(value) {
  return value.replace(/^www\./, '');
}

/** @param {string} value */
function safeUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url;
  } catch {
    return null;
  }
}

/** @param {string} value */
function normalizeUrlLabel(value) {
  return value.trim().replace(/\/$/, '');
}

/** @param {URL} url */
function youtubeEmbedUrl(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return id ? `https://www.youtube-nocookie.com/embed/${escapeURIComponent(id)}` : '';
  }
  if (host === 'youtube.com' || host === 'm.youtube.com') {
    const id = url.searchParams.get('v');
    if (id) return `https://www.youtube-nocookie.com/embed/${escapeURIComponent(id)}`;
    const shorts = url.pathname.match(/^\/shorts\/([^/?#]+)/);
    if (shorts) return `https://www.youtube-nocookie.com/embed/${escapeURIComponent(shorts[1])}`;
    const embed = url.pathname.match(/^\/embed\/([^/?#]+)/);
    if (embed) return `https://www.youtube-nocookie.com/embed/${escapeURIComponent(embed[1])}`;
  }
  return '';
}

/** @param {string} value */
function escapeURIComponent(value) {
  return encodeURIComponent(value).replace(/%2F/gi, '');
}

/**
 * @param {TableOfContentsEntry[]} entries
 */
export function renderTableOfContents(entries) {
  if (!entries.length) return '';

  /** @typedef {{ entry: TableOfContentsEntry | null, children: TocNode[] }} TocNode */
  /** @type {TocNode} */
  const root = { entry: null, children: [] };
  /** @type {{ depth: number, node: TocNode }[]} */
  const stack = [{ depth: 1, node: root }];

  for (const entry of entries) {
    while (stack.length > 1 && stack[stack.length - 1].depth >= entry.depth) stack.pop();
    const node = { entry, children: [] };
    stack[stack.length - 1].node.children.push(node);
    stack.push({ depth: entry.depth, node });
  }

  /**
   * @param {TocNode[]} nodes
   * @returns {string}
   */
  const renderNodes = (nodes) => `<ol>${nodes.map((node) => {
    if (!node.entry) return '';
    const children = /** @type {string} */ (node.children.length ? renderNodes(node.children) : '');
    return `<li><a href="#${escapeHtml(node.entry.id)}">${escapeHtml(node.entry.text)}</a>${children}</li>`;
  }).join('')}</ol>`;

  return `<nav class="table-of-contents" aria-label="Table of contents"><p class="table-of-contents-title">On this page</p>${renderNodes(root.children)}</nav>`;
}

/**
 * @param {Map<string, string>} definitions
 * @param {RenderMarkdownOptions} options
 * @param {(text: string) => string} nextHeadingId
 */
function createFootnoteState(definitions, options, nextHeadingId) {
  /** @type {string[]} */
  const labels = [];
  /** @type {Map<string, string[]>} */
  const referenceIds = new Map();

  return {
    /** @param {string} rawLabel */
    reference(rawLabel) {
      const label = normalizeFootnoteLabel(rawLabel);
      if (!definitions.has(label)) return null;
      let number = labels.indexOf(label) + 1;
      if (!number) {
        labels.push(label);
        number = labels.length;
      }
      const references = referenceIds.get(label) ?? [];
      const occurrence = references.length + 1;
      // Colons cannot be emitted by headingSlug(), so the two anchor
      // namespaces cannot collide even when a note is titled "fn 1".
      const referenceId = `moire:fnref:${number}:${occurrence}`;
      references.push(referenceId);
      referenceIds.set(label, references);
      return `<sup class="footnote-ref" id="${referenceId}"><a href="#moire:fn:${number}" aria-label="Footnote ${number}">${number}</a></sup>`;
    },

    render() {
      if (!labels.length) return '';
      const items = labels.map((label, labelIndex) => {
        const number = labelIndex + 1;
        const definition = definitions.get(label) ?? '';
        const definitionRenderer = createRenderer(options, nextHeadingId, null);
        const marked = new Marked({ breaks: true, gfm: true, renderer: definitionRenderer });
        const body = String(marked.parse(definition));
        const backlinks = (referenceIds.get(label) ?? []).map((referenceId, referenceIndex) => {
          const suffix = referenceIndex ? ` (${referenceIndex + 1})` : '';
          return `<a class="footnote-backref" href="#${referenceId}" aria-label="Back to footnote ${number} reference${suffix}">↩</a>`;
        }).join(' ');
        return `<li id="moire:fn:${number}">${body}<span class="footnote-backlinks">${backlinks}</span></li>`;
      }).join('');
      return `<section class="footnotes" aria-label="Footnotes"><hr><ol>${items}</ol></section>`;
    }
  };
}

/**
 * Render one complete content document while preserving Memoire's existing link,
 * image and raw-HTML safety boundaries.
 *
 * @param {string} markdown
 * @param {RenderMarkdownOptions} options
 */
export function renderMarkdownDocument(markdown, options) {
  const { markdown: body, definitions } = extractFootnoteDefinitions(markdown, options.sourcePath);
  const attachmentPrefix = `MOIRE_ATTACHMENT_BLOCK_${globalThis.crypto.randomUUID().replace(/-/g, '')}_`;
  const attachments = extractAttachmentBlocks(body, options, attachmentPrefix);
  /** @type {TableOfContentsEntry[]} */
  const headings = [];
  const headingCounts = new Map();
  /** @param {string} text */
  const nextHeadingId = (text) => {
    const slug = headingSlug(text);
    const count = (headingCounts.get(slug) ?? 0) + 1;
    headingCounts.set(slug, count);
    return count === 1 ? slug : `${slug}-${count}`;
  };

  const footnotes = createFootnoteState(definitions, options, nextHeadingId);
  /** @type {ImageRenderState} */
  const imageState = { imageIndex: 0, eagerFirstImage: options.eagerFirstImage !== false };
  const renderer = createRenderer(options, nextHeadingId, headings, imageState);
  const marked = new Marked({ breaks: true, gfm: true, renderer });
  marked.use({
    extensions: [
      {
        name: 'imageGallery',
        level: 'block',
        start(source) {
          const index = source.indexOf('::moire-gallery');
          return index === -1 ? undefined : index;
        },
        tokenizer(source) {
          const match = source.match(/^::moire-gallery[ \t]*\n((?:!\[(?:\\.|[^\]\r\n])*\]\((?:[^\s)]+)(?:\s+"(?:\\.|[^"])*")?\)[ \t]*\n?)+)::[ \t]*(?:\n|$)/);
          if (!match) return undefined;
          const images = [...match[1].matchAll(/^!\[((?:\\.|[^\]\r\n])*)\]\(([^\s)]+)(?:\s+"((?:\\.|[^"])*)")?\)[ \t]*$/gm)]
            .map((image) => ({
              text: image[1].replace(/\\([\\\]])/g, '$1'),
              href: image[2],
              title: image[3] ? image[3].replace(/\\([\\"])/g, '$1') : null
            }));
          if (images.length < 2) return undefined;
          return { type: 'imageGallery', raw: match[0], images };
        },
        renderer(token) {
          const images = /** @type {{ text: string, href: string, title: string | null }[]} */ (token.images);
          return `<div class="image-gallery">${images.map((image, idx) => renderImageHtml(image, options, imageState, true, idx)).join('')}</div>\n`;
        }
      },
      {
        name: 'footnoteReference',
        level: 'inline',
        start(source) {
          const index = source.indexOf('[^');
          return index === -1 ? undefined : index;
        },
        tokenizer(source) {
          const match = source.match(/^\[\^([^\]\r\n]+)\]/);
          if (!match || !definitions.has(normalizeFootnoteLabel(match[1]))) return undefined;
          return { type: 'footnoteReference', raw: match[0], label: match[1] };
        },
        renderer(token) {
          return footnotes.reference(String(token.label)) ?? escapeHtml(token.raw);
        }
      }
    ]
  });

  const html = restoreAttachmentBlocks(
    unwrapBlockEmbeds(String(marked.parse(attachments.body))),
    attachments.blocks,
    attachmentPrefix
  );
  const toc = options.showTableOfContents ? renderTableOfContents(headings) : '';
  return `${toc}${html}${footnotes.render()}`;
}

/** @param {string} html */
function unwrapBlockEmbeds(html) {
  return html.replace(/<p>([\s\S]*?)<\/p>/g, (full, inner) => {
    if (!inner.includes('<div class="link-embed ')) return full;
    const parts = inner.split(/(<div class="link-embed [\s\S]*?<\/div>)/g);
    /** @type {string[]} */
    const segments = [];
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('<div class="link-embed ')) {
        segments.push(part);
      } else {
        const trimmed = part
          .replace(/^(?:\s|<br\s*\/?>)+/gi, '')
          .replace(/(?:\s|<br\s*\/?>)+$/gi, '');
        if (trimmed) segments.push(`<p>${trimmed}</p>`);
      }
    }
    return segments.join('\n');
  });
}
