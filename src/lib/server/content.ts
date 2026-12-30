import { resolve } from '$app/paths';
import {
  tagSlug,
  type ArchiveGroup,
  type ContentListingEntry,
  type ContentLayout,
  type ContentOptions,
  type ContentRecord,
  type CoverImage,
  type SearchEntry,
  type ContentSort,
  type ContentSummary,
  type TagGroup
} from '#lib/content.ts';
import { archiveMonthKey, parseSiteDate } from '#lib/date.js';
import {
  normalizePropertyName,
  parseBooleanProperty,
  parseIndexNoteConfiguration,
  parseListProperty,
  parseNoteConfiguration
} from '#lib/config/index-note.js';
import {
  isDiscoverable,
  isMenuVisible,
  isReservedRoute,
  isUnderscoreDraft,
  nearestExistingParentRoute,
  publicTitle,
  routeFromContentSource
} from '#lib/server/content-policy.js';
import { buildAliasEntries } from '#lib/server/aliases.js';
import { toListingEntry, toSearchEntries } from '#lib/server/content-projection.js';
import { renderMarkdownDocument } from '#lib/server/markdown.js';
import { isFeedCollection, renderRssFeed, selectFeedPosts } from '#lib/server/rss-feed.js';
import { MOIRE_NOTES_PASSWORD } from '$app/env/private';
import { LOCK_PASSWORD_ENV, LOCKED_SUMMARY, encryptNoteHtml } from '#lib/note-lock.js';
import { config } from '../../../moire.config';

const markdownModules = import.meta.glob('/content/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>;

const assetModules = import.meta.glob([
  '/content/**/*.{aac,avif,bin,csv,doc,docx,gif,jpeg,jpg,key,m4a,m4v,mov,mp3,mp4,numbers,oga,ogg,pages,pdf,png,ppt,pptx,txt,wav,webm,webp,xls,xlsx,zip}',
  '!/content/media/*.{avif,heic,heif,jpeg,jpg,png,webp}',
  '!/content/responsive-media/**'
], {
  query: '?url',
  import: 'default',
  eager: true
}) as Record<string, string>;

const responsiveAssetModules = import.meta.glob('/content/responsive-media/*.webp', {
  query: '?url',
  import: 'default',
  eager: true
}) as Record<string, string>;

const mediaDimensionsModules = import.meta.glob('/content/.moire-media-dimensions.json', {
  import: 'default',
  eager: true
}) as Record<string, Record<string, { width: number; height: number; widths?: number[] }>>;

const mediaDimensions = mediaDimensionsModules['/content/.moire-media-dimensions.json'] ?? {};

const TITLE_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ARCHIVE_LABEL_FORMATTER = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });

type Frontmatter = Record<string, string>;

type DraftRecord = {
  sourcePath: string;
  route: string;
  kind: ContentRecord['kind'];
  title: string;
  body: string;
  created: string | null;
  updated: string | null;
  tags: string[];
  parentRoute: string | null;
  hidden: boolean;
  locked: boolean;
  password: string | null;
  localProperties: Record<string, string>;
};

function parseFrontmatter(raw: string): { metadata: Frontmatter; body: string } {
  const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match) return { metadata: {}, body: raw.trim() };

  const metadata: Frontmatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z][\w-]*):\s*(.*?)\s*$/);
    if (!field) continue;
    const key = field[1].toLowerCase();
    const rawValue = field[2];
    if (key === 'tags' || key === 'aliases') {
      metadata[key] = rawValue;
    } else {
      metadata[key] = rawValue.replace(/^(['"])([^,'"]*)\1$/, '$2');
    }
  }

  return { metadata, body: raw.slice(match[0].length).trim() };
}

function parseDate(value: string | undefined, sourcePath: string, field: string): string | null {
  if (!value) return null;
  const date = parseSiteDate(value);
  if (Number.isNaN(date.valueOf())) {
    throw new Error(`Invalid ${field} date in ${sourcePath}: ${value}`);
  }
  return date.toISOString();
}

function titleFromFilename(sourcePath: string): string {
  const filename = sourcePath.split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
  return filename
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function extractTitle(body: string, metadata: Frontmatter, sourcePath: string): { title: string; body: string } {
  const heading = body.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*(?:\r?\n|$)/);
  if (metadata.title) {
    const headingText = heading?.[2].trim();
    const isPageHeading = heading?.[1].length === 1
      || headingText?.localeCompare(metadata.title, undefined, { sensitivity: 'base' }) === 0;
    return {
      title: metadata.title,
      body: heading && isPageHeading ? body.slice(heading[0].length).trimStart() : body
    };
  }

  if (heading) {
    return { title: heading[2].trim(), body: body.slice(heading[0].length).trimStart() };
  }

  const bold = body.match(/^\s*\*\*(.+?)\*\*\s*(?:\r?\n|$)/);
  if (bold) {
    return { title: bold[1].trim(), body: body.slice(bold[0].length).trimStart() };
  }

  return { title: titleFromFilename(sourcePath), body };
}

function normalizeSegments(pathname: string): string {
  const stack: string[] = [];
  for (const segment of pathname.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (stack.length <= 1) throw new Error(`Content asset escapes the content folder: ${pathname}`);
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return `/${stack.join('/')}`;
}

function parentRouteFor(route: string, kind: ContentRecord['kind']): string | null {
  if (route === '/') return null;
  const segments = route.split('/').filter(Boolean);
  if (kind === 'post') segments.pop();
  else segments.splice(-1, 1);
  return segments.length ? `/${segments.join('/')}/` : '/';
}

function extractTags(body: string): { body: string; tags: string[] } {
  const tags = new Set<string>();
  let fence: { char: '`' | '~'; length: number } | null = null;
  const kept: string[] = [];

  for (const line of body.split(/\r?\n/)) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const char = fenceMatch[1][0] as '`' | '~';
      const length = fenceMatch[1].length;
      if (!fence) {
        fence = { char, length };
      } else if (
        fence.char === char
        && length >= fence.length
        && /^\s*$/.test(line.slice(fenceMatch[0].length))
      ) {
        fence = null;
      }
      kept.push(line);
      continue;
    }

    if (!fence) {
      const withoutInlineCode = line.replace(/`[^`]*`/g, '');
      for (const match of withoutInlineCode.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu)) {
        tags.add(match[1]);
      }
      if (/^\s*(?:#[\p{L}\p{N}_-]+\s*)+$/u.test(line)) continue;
    }

    kept.push(line);
  }

  return { body: kept.join('\n').trim(), tags: [...tags] };
}

function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/^::moire-gallery\s*$[\s\S]*?^::\s*$/gm, ' ')
    .replace(/^::moire-attachment\s*$[\s\S]*?^::\s*$/gm, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_~`|\[\]-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function summarizeFromPlain(plain: string): string {
  if (plain.length <= 160) return plain;
  return `${plain.slice(0, 157).trimEnd()}…`;
}

function countWordsFromPlain(plain: string): number {
  const latinWords = plain.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  const cjkCharacters = plain.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return latinWords + cjkCharacters;
}

const base = resolve('').slice(0, -1);

function hrefWithBase(href: string): string {
  if (!href.startsWith('/')) return href;
  return `${base}${href}` || '/';
}

function resolveAssetHref(href: string, sourcePath: string): string {
  if (/^https:/i.test(href)) return href;
  if (/^data:image\/(?:avif|gif|jpeg|png|webp);base64,/i.test(href)) return href;
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return '';
  if (href.startsWith('/')) return hrefWithBase(href);

  const cleanHref = href.split(/[?#]/, 1)[0];
  const sourceDirectory = sourcePath.slice(0, sourcePath.lastIndexOf('/'));
  const assetPath = normalizeSegments(`${sourceDirectory}/${decodeURIComponent(cleanHref)}`);
  const assetUrl = assetModules[assetPath];
  if (!assetUrl && /\.(?:heic|heif)$/i.test(assetPath)) return '';
  if (!assetUrl) throw new Error(`Missing local asset ${href} referenced by ${sourcePath}`);
  return assetUrl;
}

function imageAssetPath(href: string, sourcePath: string): string | null {
  if (/^https:/i.test(href) || /^data:/i.test(href) || /^[a-z][a-z\d+.-]*:/i.test(href)) return null;
  if (href.startsWith('/')) return null;
  const cleanHref = href.split(/[?#]/, 1)[0];
  const sourceDirectory = sourcePath.slice(0, sourcePath.lastIndexOf('/'));
  return normalizeSegments(`${sourceDirectory}/${decodeURIComponent(cleanHref)}`);
}

function findResponsiveCandidates(stem: string): { width: number; url: string }[] {
  const dimension = mediaDimensions[stem];
  const expectedWidths = dimension?.widths?.length ? dimension.widths : [640, 960, 1280, 1920];
  return expectedWidths
    .map((width) => {
      const url = responsiveAssetModules[`/content/responsive-media/${stem}-${width}.webp`];
      return url ? { width, url } : null;
    })
    .filter((candidate): candidate is { width: number; url: string } => candidate !== null);
}

function resolveImageSet(
  href: string,
  sourcePath: string,
  options?: { inGallery?: boolean }
): { href: string; src: string; srcset: string; sizes: string; width?: number; height?: number } | null {
  const assetPath = imageAssetPath(href, sourcePath);
  if (!assetPath) return null;
  const original = assetModules[assetPath] ?? '';
  const match = assetPath.match(/^\/content\/media\/(.+)\.(jpe?g|png|webp|heic|heif|avif)$/i);
  if (!match) return null;
  const stem = match[1];
  const candidates = findResponsiveCandidates(stem);
  if (!candidates.length) return null;
  const fallbackHref = candidates[candidates.length - 1].url || original;
  if (!fallbackHref) return null;
  const dimension = mediaDimensions[stem];
  return {
    href: fallbackHref,
    src: candidates[0].url,
    srcset: candidates.map((candidate) => `${candidate.url} ${candidate.width}w`).join(', '),
    sizes: options?.inGallery
      ? '(max-width: 639px) calc(100vw - 2rem), 312px'
      : '(max-width: 959px) calc(100vw - 2rem), 640px',
    width: dimension?.width,
    height: dimension?.height
  };
}

function extractPostMedia(
  markdown: string,
  sourcePath: string
): { coverImage: CoverImage | null; imageCount: number; ogImage: string | null } {
  const withoutCode = String(markdown || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '')
    .replace(/`[^`\r\n]*`/g, '');
  const matches = [...withoutCode.matchAll(/!\[((?:\\.|[^\]\r\n])*)\]\(([^\s)]+)(?:\s+"((?:\\.|[^"])*)")?\)/g)];
  if (!matches.length) return { coverImage: null, imageCount: 0, ogImage: null };
  let coverImage: CoverImage | null = null;
  let ogImage: string | null = null;
  for (const match of matches) {
    let assetPath: string | null = null;
    try {
      assetPath = imageAssetPath(match[2], sourcePath);
    } catch {
      continue;
    }
    if (!assetPath) continue;
    const stemMatch = assetPath.match(/^\/content\/media\/(.+)\.(jpe?g|png|webp|heic|heif|avif)$/i);
    if (!stemMatch) continue;
    const stem = stemMatch[1];
    const candidates = findResponsiveCandidates(stem);
    if (!candidates.length) continue;
    const coverCandidates = candidates.filter((candidate) => candidate.width <= 1280);
    const dimension = mediaDimensions[stem];
    coverImage = {
      src: candidates[0].url,
      srcset: (coverCandidates.length ? coverCandidates : [candidates[0]])
        .map((candidate) => `${candidate.url} ${candidate.width}w`)
        .join(', '),
      width: dimension?.width,
      height: dimension?.height,
      alt: (match[3] || match[1] || '').replace(/\\([\\\]"])/g, '$1').trim()
    };
    const ogCandidate = candidates.find((candidate) => candidate.width === 1280) ?? candidates[candidates.length - 1];
    if (ogCandidate.url.startsWith('/') || /^https?:\/\//i.test(ogCandidate.url)) {
      ogImage = new URL(ogCandidate.url, config.url).href;
    }
    break;
  }
  return { coverImage, imageCount: matches.length, ogImage };
}

const LOCK_PROPERTY_NAMES = ['password', '密码'];
const LOCKED_MARKER_NAMES = ['locked', '锁定', 'private'];

function noteLockState(
  properties: Record<string, string>,
  sourcePath: string
): { locked: boolean; password: string | null } {
  let sawTrue = false;
  let sawFalse = false;
  for (const name of LOCKED_MARKER_NAMES) {
    const value = properties[name];
    if (value === undefined) continue;
    const enabled = parseBooleanProperty(value);
    if (enabled === null) {
      throw new Error(`Invalid locked marker in ${sourcePath || 'note'}: ${value}`);
    }
    if (enabled) sawTrue = true;
    else sawFalse = true;
  }
  if (sawTrue && sawFalse) {
    throw new Error(`Conflicting lock markers in ${sourcePath || 'note'}`);
  }
  for (const name of LOCK_PROPERTY_NAMES) {
    const value = properties[name];
    if (value) return { locked: true, password: value };
  }
  if (sawTrue) {
    const unified = MOIRE_NOTES_PASSWORD?.trim() || '';
    if (!unified) {
      throw new Error(
        `Note ${sourcePath || 'note'} is locked without a password: set ${LOCK_PASSWORD_ENV} at build time or add a password row.`
      );
    }
    return { locked: true, password: unified };
  }
  return { locked: false, password: null };
}

function buildDrafts(): DraftRecord[] {
  return Object.entries(markdownModules).map(([sourcePath, raw]) => {
    const { metadata, body: rawBody } = parseFrontmatter(raw);
    const noteConfiguration = sourcePath === '/content/index.md'
      ? parseIndexNoteConfiguration(rawBody)
      : parseNoteConfiguration(rawBody);
    const titleMetadata = noteConfiguration.properties.title
      ? { ...metadata, title: noteConfiguration.properties.title }
      : metadata;
    const extracted = extractTitle(noteConfiguration.cleanedMarkdown, titleMetadata, sourcePath);
    const lockState = noteLockState(noteConfiguration.properties, sourcePath);
    const hidden = isUnderscoreDraft(sourcePath, extracted.title);
    const { body, tags: inlineTags } = extractTags(extracted.body);
    const tags = [...new Set([
      ...parseListProperty(metadata.tags),
      ...parseListProperty(noteConfiguration.properties.tags),
      ...inlineTags
    ])];
    const { route, kind } = routeFromContentSource(
      sourcePath,
      noteConfiguration.properties.slug || metadata.slug || undefined
    );
    const date = noteConfiguration.properties.date ?? metadata.date ?? metadata.created;

    const mergedAliases = [...new Set([
      ...parseListProperty(metadata.aliases),
      ...parseListProperty(noteConfiguration.properties.aliases)
    ])];
    const localProperties = {
      ...noteConfiguration.properties,
      ...(mergedAliases.length ? { aliases: mergedAliases.join(', ') } : {}),
      ...(noteConfiguration.properties.pinned === undefined && metadata.pinned
        ? { pinned: metadata.pinned }
        : {})
    };

    return {
      sourcePath,
      route,
      kind,
      title: publicTitle(extracted.title),
      body,
      created: parseDate(date, sourcePath, 'created'),
      updated: parseDate(metadata.updated ?? metadata.modified, sourcePath, 'updated'),
      tags,
      parentRoute: parentRouteFor(route, kind),
      hidden,
      locked: lockState.locked,
      password: lockState.password,
      localProperties
    };
  });
}

function implicitSections(drafts: DraftRecord[]): DraftRecord[] {
  const existing = new Set(drafts.map((draft) => draft.route));
  const sections = new Map<string, DraftRecord>();

  for (const draft of drafts) {
    if (draft.hidden) continue;
    const segments = draft.route.split('/').filter(Boolean);
    if (draft.kind === 'post') segments.pop();
    else if (draft.kind === 'section') segments.splice(-1, 1);

    for (let index = 1; index <= segments.length; index += 1) {
      const route = `/${segments.slice(0, index).join('/')}/`;
      if (existing.has(route) || sections.has(route)) continue;
      const title = segments[index - 1]
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (character) => character.toUpperCase());
      sections.set(route, {
        sourcePath: '',
        route,
        kind: 'section',
        title,
        body: '',
        created: null,
        updated: null,
        tags: [],
        parentRoute: parentRouteFor(route, 'section'),
        hidden: false,
        locked: false,
        password: null,
        localProperties: {}
      });
    }
  }

  return [...sections.values()];
}

const LOCAL_PROPERTIES = new Set([
  'aliases',
  'date',
  'layout',
  'locked',
  'password',
  'pinned',
  'previewprops',
  'private',
  '锁定',
  '密码',
  'showchildren',
  'showinfooter',
  'showinmenu',
  'shownestednotes',
  'slug',
  'sortby',
  'tags',
  'title'
]);

const SITE_SETTINGS_PROPERTIES = new Set([
  'author',
  'backgroundcolor',
  'description',
  'domain',
  'email',
  'emoji',
  'foldername',
  'github',
  'githubusername',
  'hidearchivelink',
  'hideqrcodelink',
  'hidetagslink',
  'instagram',
  'instagramusername',
  'linkcolor',
  'logoemoji',
  'mastodon',
  'mastodonlink',
  'metadata',
  'previousnext',
  'publicemail',
  'qrcode',
  'rtl',
  'secondarycolor',
  'secondarytextcolor',
  'showarchive',
  'showbreadcrumbs',
  'showfoldername',
  'showfoldernameonthenotespage',
  'showmetadata',
  'shownotefooter',
  'shownotemetadata',
  'shownotenavigation',
  'showpostnavigation',
  'showqrcode',
  'showtags',
  'sitedescription',
  'sitetitle',
  'siteurl',
  'tags',
  'textcolor',
  'twitter',
  'twitterusername',
  'youtube',
  'youtubelink'
]);

function inheritedProperties(
  parent: Record<string, string> | undefined,
  parentRoute: string | undefined
): Record<string, string> {
  if (!parent) return {};
  return Object.fromEntries(Object.entries(parent).filter(([name]) => (
    !LOCAL_PROPERTIES.has(name)
    && !(parentRoute === '/' && SITE_SETTINGS_PROPERTIES.has(name))
  )));
}

function booleanOption(
  properties: Record<string, string>,
  names: string[],
  fallback: boolean,
  sourcePath: string
): boolean {
  for (const name of names) {
    const raw = properties[name];
    if (raw === undefined) continue;
    const value = parseBooleanProperty(raw);
    if (value === null) throw new Error(`Invalid ${name} value in ${sourcePath || 'implicit folder'}: ${raw}`);
    return value;
  }
  return fallback;
}

function sortOption(properties: Record<string, string>, sourcePath: string): ContentSort {
  const raw = properties.sortby?.trim().toLocaleLowerCase();
  if (!raw || ['create', 'created', 'date'].includes(raw)) return 'create';
  if (['update', 'updated', 'modified'].includes(raw)) return 'update';
  if (raw === 'title') return 'title';
  throw new Error(`Invalid sortBy value in ${sourcePath || 'implicit folder'}: ${properties.sortby}`);
}

function layoutOption(properties: Record<string, string>, sourcePath: string, route = ''): ContentLayout {
  const raw = properties.layout?.trim().toLocaleLowerCase();
  if (!raw) return route === '/photo/' ? 'grid' : 'list';
  if (['list', 'timeline', 'feed', 'grid', 'table'].includes(raw)) return raw as ContentLayout;
  throw new Error(`Invalid layout value in ${sourcePath || 'implicit folder'}: ${properties.layout}`);
}

function contentOptions(
  draft: DraftRecord,
  effective: Record<string, string>
): ContentOptions {
  const local = draft.localProperties;
  return {
    pinned: booleanOption(local, ['pinned'], false, draft.sourcePath),
    showInMenu: booleanOption(local, ['showinmenu'], true, draft.sourcePath),
    showInFooter: booleanOption(local, ['showinfooter'], false, draft.sourcePath),
    showChildren: booleanOption(effective, ['showchildren'], draft.kind !== 'home', draft.sourcePath),
    showNestedNotes: booleanOption(effective, ['shownestednotes'], false, draft.sourcePath),
    showBreadcrumbs: booleanOption(effective, ['showbreadcrumbs'], config.features.folderName, draft.sourcePath),
    showNoteNavigation: booleanOption(
      effective,
      ['shownotenavigation', 'showpostnavigation'],
      config.features.previousNext,
      draft.sourcePath
    ),
    showNoteFooter: booleanOption(effective, ['shownotefooter'], config.features.footer, draft.sourcePath),
    showNoteMetadata: booleanOption(effective, ['shownotemetadata'], config.features.metadata, draft.sourcePath),
    sortBy: sortOption(effective, draft.sourcePath),
    layout: layoutOption(effective, draft.sourcePath, draft.route),
    previewProps: parseListProperty(effective.previewprops).map(normalizePropertyName).filter(Boolean)
  };
}

const searchTextByRoute = new Map<string, string>();
const aliasPropertyByRoute = new Map<string, string>();

function buildRecords(): ContentRecord[] {
  const drafts = buildDrafts();
  drafts.push(...implicitSections(drafts));
  searchTextByRoute.clear();
  aliasPropertyByRoute.clear();

  const routes = new Map<string, string>();
  for (const draft of drafts) {
    const normalizedRoute = draft.route.normalize('NFC').toLocaleLowerCase();
    const existing = routes.get(normalizedRoute);
    if (existing) throw new Error(`Duplicate content route ${draft.route}: ${existing} and ${draft.sourcePath}`);
    if (isReservedRoute(draft.route)) {
      throw new Error(`Content route is reserved: ${draft.route}`);
    }
    routes.set(normalizedRoute, draft.sourcePath || draft.route);
  }

  const draftsByRoute = new Map(drafts.map((draft) => [draft.route, draft]));
  const effectiveByRoute = new Map<string, Record<string, string>>();

  const effectiveFor = (draft: DraftRecord): Record<string, string> => {
    const existing = effectiveByRoute.get(draft.route);
    if (existing) return existing;
    const parentRoute = nearestExistingParentRoute(draft.parentRoute, draftsByRoute);
    const parent = parentRoute ? draftsByRoute.get(parentRoute) : undefined;
    const effective = {
      ...inheritedProperties(parent ? effectiveFor(parent) : undefined, parent?.route),
      ...draft.localProperties
    };
    effectiveByRoute.set(draft.route, effective);
    return effective;
  };

  return drafts.map((draft) => {
    const plain = draft.body ? stripMarkdown(draft.body) : '';
    const wordCount = countWordsFromPlain(plain);
    const readingMinutes = Math.max(1, Math.ceil(wordCount / 220));
    const properties = effectiveFor(draft);
    const showTableOfContents = Boolean(draft.sourcePath) && booleanOption(
      properties,
      ['showtableofcontents'],
      false,
      draft.sourcePath
    );
    searchTextByRoute.set(draft.route, draft.locked ? '' : plain);
    const renderedHtml = draft.sourcePath
      ? renderMarkdownDocument(draft.body, {
          sourcePath: draft.sourcePath,
          resolveImageHref: (href) => resolveAssetHref(href, draft.sourcePath),
          resolveImageSet: (href, options) => resolveImageSet(href, draft.sourcePath, options),
          resolveRootHref: hrefWithBase,
          showTableOfContents
        })
      : '';
    const postMedia = draft.sourcePath
      ? extractPostMedia(draft.body, draft.sourcePath)
      : { coverImage: null, imageCount: 0, ogImage: null };
    let html = renderedHtml;
    if (draft.locked) {
      if (!draft.password) {
        throw new Error(`Locked note has no password: ${draft.sourcePath || draft.route}`);
      }
      if (draft.kind !== 'post') {
        throw new Error(`Only ordinary notes can be locked: ${draft.sourcePath || draft.route}`);
      }
      lockedMaterialsByRoute.set(draft.route, {
        html: renderedHtml,
        password: draft.password,
        wordCount,
        readingMinutes,
        imageCount: postMedia.imageCount,
        tags: draft.tags
      });
      html = '';
    }
    const publicProperties = { ...properties };
    for (const name of [...LOCK_PROPERTY_NAMES, ...LOCKED_MARKER_NAMES]) {
      delete publicProperties[name];
    }
    if (publicProperties.aliases) {
      aliasPropertyByRoute.set(draft.route, publicProperties.aliases);
    }
    return {
      route: draft.route,
      kind: draft.kind,
      sourcePath: draft.sourcePath || null,
      title: draft.title,
      summary: draft.locked ? LOCKED_SUMMARY : summarizeFromPlain(plain),
      html,
      created: draft.created,
      updated: draft.updated,
      tags: draft.locked ? [] : draft.tags,
      parentRoute: draft.parentRoute,
      hidden: draft.hidden,
      locked: draft.locked,
      lockedPayload: null,
      coverImage: draft.locked ? null : postMedia.coverImage,
      imageCount: draft.locked ? 0 : postMedia.imageCount,
      ogImage: draft.locked ? null : postMedia.ogImage,
      properties: draft.locked ? {} : publicProperties,
      options: contentOptions(draft, properties),
      wordCount: draft.locked ? 0 : wordCount,
      readingMinutes: draft.locked ? 1 : readingMinutes
    };
  });
}

function asSummary(record: ContentRecord): ContentSummary {
  const {
    html: _html,
    sourcePath: _sourcePath,
    wordCount: _wordCount,
    readingMinutes: _readingMinutes,
    lockedPayload: _lockedPayload,
    ...summary
  } = record;
  return summary;
}

function compareContent(
  sortBy: ContentSort,
  left: ContentRecord | ContentSummary,
  right: ContentRecord | ContentSummary
): number {
  if (left.options.pinned !== right.options.pinned) return left.options.pinned ? -1 : 1;
  if (sortBy === 'title') {
    return TITLE_COLLATOR.compare(left.title, right.title) || TITLE_COLLATOR.compare(left.route, right.route);
  }
  const leftDate = (sortBy === 'update' ? left.updated : left.created) ?? '';
  const rightDate = (sortBy === 'update' ? right.updated : right.created) ?? '';
  if (rightDate !== leftDate) return rightDate < leftDate ? -1 : 1;
  return TITLE_COLLATOR.compare(left.title, right.title);
}

type LockedMaterial = {
  html: string;
  password: string;
  wordCount: number;
  readingMinutes: number;
  imageCount: number;
  tags: string[];
};

const lockedMaterialsByRoute = new Map<string, LockedMaterial>();

const records = buildRecords();
const recordsByRoute = new Map(records.map((record) => [record.route, record]));
const menuVisibleRecords = records.filter((record) => record.kind !== 'home' && isMenuVisible(record));
const visibleChildrenByParent = new Map<string, ContentRecord[]>();
for (const record of menuVisibleRecords) {
  if (!record.parentRoute) continue;
  const children = visibleChildrenByParent.get(record.parentRoute) ?? [];
  children.push(record);
  visibleChildrenByParent.set(record.parentRoute, children);
}
const aliasEntries = buildAliasEntries(
  records.map((record) => {
    const aliases = aliasPropertyByRoute.get(record.route);
    return aliases === undefined ? record : { ...record, properties: { ...record.properties, aliases } };
  })
);
const aliasesByRoute = new Map(aliasEntries.map((entry) => [
  entry.route.normalize('NFC').toLocaleLowerCase(),
  entry.target
]));

type PostNeighbors = {
  previous: ContentSummary | null;
  next: ContentSummary | null;
};

function buildPostNeighborsIndex(): Map<string, PostNeighbors> {
  const postsByParent = new Map<string, ContentRecord[]>();
  for (const record of records) {
    if (record.kind !== 'post' || !record.parentRoute || !isMenuVisible(record)) continue;
    const siblings = postsByParent.get(record.parentRoute) ?? [];
    siblings.push(record);
    postsByParent.set(record.parentRoute, siblings);
  }

  const result = new Map<string, PostNeighbors>();
  for (const [parentRoute, siblings] of postsByParent) {
    const parent = recordsByRoute.get(parentRoute);
    siblings.sort((left, right) => compareContent(parent?.options.sortBy ?? 'create', left, right));
    siblings.forEach((record, index) => {
      result.set(record.route, {
        previous: siblings[index + 1] ? asSummary(siblings[index + 1]) : null,
        next: index > 0 ? asSummary(siblings[index - 1]) : null
      });
    });
  }
  return result;
}

function buildTagGroupsIndex(posts: ContentRecord[]): TagGroup[] {
  const groups = new Map<string, { tag: string; slug: string; entries: ContentSummary[]; seen: Set<string> }>();
  for (const record of posts) {
    for (const tag of record.tags) {
      const slug = tagSlug(tag);
      const group = groups.get(slug) ?? { tag, slug, entries: [], seen: new Set<string>() };
      if (!group.seen.has(record.route)) {
        group.seen.add(record.route);
        group.entries.push(asSummary(record));
      }
      groups.set(slug, group);
    }
  }
  return [...groups.values()]
    .map(({ tag, slug, entries }) => ({ tag, slug, entries }))
    .sort((left, right) => right.entries.length - left.entries.length || TITLE_COLLATOR.compare(left.tag, right.tag));
}

function buildArchiveGroupsIndex(posts: ContentRecord[]): ArchiveGroup[] {
  const groups = new Map<string, ContentSummary[]>();
  for (const record of posts) {
    const key = archiveMonthKey(record.created);
    const entries = groups.get(key) ?? [];
    entries.push(asSummary(record));
    groups.set(key, entries);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => (right < left ? -1 : right > left ? 1 : 0))
    .map(([key, entries]) => ({
      key,
      label: key === 'undated'
        ? 'Undated'
        : ARCHIVE_LABEL_FORMATTER.format(new Date(`${key}-01T00:00:00Z`)),
      entries
    }));
}

const postNeighborsByRoute = buildPostNeighborsIndex();
const discoverablePosts = records
  .filter((record) => record.kind === 'post' && isDiscoverable(record) && !record.locked)
  .sort((left, right) => compareContent('create', left, right));
const tagGroups = buildTagGroupsIndex(discoverablePosts);
const tagGroupsBySlug = new Map(tagGroups.map((group) => [group.slug, group]));
const archiveGroups = buildArchiveGroupsIndex(discoverablePosts);
const footerEntries = records
  .filter((record) => record.route !== '/' && isDiscoverable(record) && record.options.showInFooter)
  .sort((left, right) => TITLE_COLLATOR.compare(left.title, right.title))
  .map(asSummary);
const rssFeedXmlCache = new Map<string, string>();
let cachedFeedCollections: string[] | null = null;

function findRecord(route: string): ContentRecord | null {
  const normalized = route === '/' ? '/' : `/${route.split('/').filter(Boolean).join('/')}/`;
  return recordsByRoute.get(normalized) ?? null;
}

export function getLockedMaterial(route: string): LockedMaterial | null {
  return lockedMaterialsByRoute.get(route) ?? null;
}

export function getHome(): ContentRecord {
  const home = findRecord('/');
  if (!home) throw new Error('Missing required content/index.md home page');
  return home;
}

export function getRecord(route: string): ContentRecord | null {
  return findRecord(route);
}

export function getAliasTarget(route: string): string | null {
  const normalized = route === '/' ? '/' : `/${route.split('/').filter(Boolean).join('/')}/`;
  return aliasesByRoute.get(normalized.normalize('NFC').toLocaleLowerCase()) ?? null;
}

export function getRecordSummary(route: string | null): ContentSummary | null {
  if (!route) return null;
  const record = getRecord(route);
  return record ? asSummary(record) : null;
}

export function getSectionEntries(
  route: string,
  layout: ContentLayout = 'list',
  previewProps: string[] | null = null
): ContentListingEntry[] {
  const normalizedRoute = route === '/' ? '/' : `/${route.split('/').filter(Boolean).join('/')}/`;
  const section = recordsByRoute.get(normalizedRoute) ?? null;
  const nested = section?.options.showNestedNotes ?? false;
  const candidates = nested
    ? menuVisibleRecords.filter((record) => record.route.startsWith(normalizedRoute) && record.route !== normalizedRoute)
    : [...(visibleChildrenByParent.get(normalizedRoute) ?? [])];
  return candidates
    .sort((left, right) => compareContent(section?.options.sortBy ?? 'create', left, right))
    .map((record) => toListingEntry(record, layout, previewProps) as ContentListingEntry);
}

export function getSearchEntries(): SearchEntry[] {
  return toSearchEntries(records, searchTextByRoute, hrefWithBase) as SearchEntry[];
}

export function getPostNeighbors(record: ContentRecord): PostNeighbors {
  if (record.kind !== 'post' || !record.parentRoute || record.hidden || !record.options.showNoteNavigation) {
    return { previous: null, next: null };
  }
  return postNeighborsByRoute.get(record.route) ?? { previous: null, next: null };
}

export function getCatchAllEntries(): { path: string }[] {
  return [
    ...records.filter((record) => record.route !== '/').map((record) => record.route),
    ...aliasEntries.map((entry) => entry.route)
  ].map((route) => ({ path: route.split('/').filter(Boolean).join('/') }));
}

export function getPosts(): ContentRecord[] {
  return discoverablePosts;
}

export function getFeedCollections(): string[] {
  if (cachedFeedCollections) return cachedFeedCollections;
  cachedFeedCollections = records
    .filter((record) => isFeedCollection(record))
    .sort((left, right) => TITLE_COLLATOR.compare(left.route, right.route))
    .map((collection) => {
      for (const endpoint of ['feed.xml', 'rss.xml']) {
        const collision = recordsByRoute.get(`${collection.route}${endpoint}/`);
        if (collision) {
          throw new Error(
            `Content route ${collision.route} conflicts with the generated Collection ${endpoint} endpoint`
          );
        }
      }
      return collection.route.split('/').filter(Boolean).join('/');
    });
  return cachedFeedCollections;
}

export function getRssFeedXml(collection = '/'): string {
  const normalized = !collection || collection === '/'
    ? '/'
    : `/${collection.split('/').filter(Boolean).join('/')}/`;
  const cached = rssFeedXmlCache.get(normalized);
  if (cached !== undefined) return cached;

  let xml: string;
  if (normalized === '/') {
    xml = renderRssFeed({
      siteUrl: config.url,
      channelTitle: config.title,
      channelRoute: '/',
      description: config.description,
      language: config.lang || 'en',
      posts: selectFeedPosts(discoverablePosts)
    });
  } else {
    const record = recordsByRoute.get(normalized);
    if (!record || !isFeedCollection(record)) {
      throw new Error(`Public Collection feed not found: ${normalized}`);
    }
    xml = renderRssFeed({
      siteUrl: config.url,
      channelTitle: `${record.title} — ${config.title}`,
      channelRoute: normalized,
      description: record.summary || config.description,
      language: config.lang || 'en',
      posts: selectFeedPosts(discoverablePosts, normalized, record.options.showNestedNotes)
    });
  }
  rssFeedXmlCache.set(normalized, xml);
  return xml;
}

export function getFooterEntries(): ContentSummary[] {
  return footerEntries;
}

export function getConfigurationRecords(): ContentSummary[] {
  return records
    .filter((record) => !record.hidden)
    .sort((left, right) => TITLE_COLLATOR.compare(left.route, right.route))
    .map(asSummary);
}

export function getTagGroups(): TagGroup[] {
  return tagGroups;
}

export function getTagGroup(slug: string): TagGroup | null {
  return tagGroupsBySlug.get(slug.normalize('NFC').toLocaleLowerCase()) ?? null;
}

export function getTagEntries(): { tag: string }[] {
  return tagGroups.map((group) => ({ tag: group.slug }));
}

export function getArchiveGroups(): ArchiveGroup[] {
  return archiveGroups;
}

export function getAllPublicRoutes(): string[] {
  return [
    ...records.filter((record) => isDiscoverable(record) && !record.locked).map((record) => record.route),
    ...(config.features.tags
      ? ['/tags/', ...tagGroups.map((group) => `/tags/${encodeURIComponent(group.slug)}/`)]
      : []),
    ...(config.features.archive ? ['/archive/'] : []),
    ...(config.features.qrCode ? ['/qr/'] : []),
    '/feed.xml',
    '/sitemap.xml'
  ];
}
