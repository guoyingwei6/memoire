const VIRTUAL_ROOTS = new Set([
  '404',
  'archive',
  'archives',
  'atom',
  'feed',
  'qr',
  'robots',
  'rss',
  'search',
  'sitemap',
  'tags'
]);
const VIRTUAL_FILES = new Set([
  '404.html',
  'atom.xml',
  'feed.xml',
  'robots.txt',
  'rss.xml',
  'sitemap.xml'
]);

/** @param {string} value */
export function normalizeFolderKey(value) {
  const key = value
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s_]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!key || key === '.' || key === '..' || /[/\\]/.test(key)) return '';
  return key;
}

/**
 * @param {{ label: string, href: string }} item
 * @returns {{ folderName: string, folderKey: string, targetDir: string, apiDir: string, mediaPrefix: string } | null}
 */
export function publicationTarget(item) {
  if (!item.href.startsWith('/')) return null;
  if (/\/{2,}/.test(item.href) || /[\\\s?#]/u.test(item.href)) {
    throw new Error(`Unsafe publication link: ${item.href}`);
  }

  const segments = item.href.split('/').filter(Boolean).map((segment) => {
    let decoded;
    try {
      decoded = decodeURIComponent(segment).normalize('NFC');
    } catch {
      throw new Error(`Invalid publication link escape: ${item.href}`);
    }
    if (!decoded || decoded === '.' || decoded === '..' || /[/\\\u0000-\u001f\u007f]/u.test(decoded)) {
      throw new Error(`Unsafe publication link segment in ${item.href}`);
    }
    return decoded;
  });
  if (!segments.length) return null;
  if (VIRTUAL_ROOTS.has(normalizeFolderKey(segments[0]))) return null;
  if (VIRTUAL_FILES.has(segments.at(-1)?.toLocaleLowerCase() ?? '')) return null;

  const folderKey = normalizeFolderKey(item.label);
  if (!folderKey) throw new Error(`Empty publication folder label for ${item.href}`);

  const matchingIndexes = segments
    .map((segment, index) => normalizeFolderKey(segment) === folderKey ? index : -1)
    .filter((index) => index !== -1);
  if (matchingIndexes.length !== 1) {
    throw new Error(
      `Publication menu label "${item.label}" must match exactly one link segment in ${item.href}; found ${matchingIndexes.length}`
    );
  }

  const targetSegments = segments.slice(0, matchingIndexes[0] + 1);
  const targetDir = targetSegments.join('/');
  return {
    folderName: item.label.normalize('NFC').trim(),
    folderKey,
    targetDir,
    apiDir: targetSegments.map(encodeURIComponent).join('/'),
    mediaPrefix: '../'.repeat(targetSegments.length) + 'media/'
  };
}

/**
 * @param {{ label: string, href: string }[]} menu
 */
export function publicationAllowlist(menu) {
  const targets = menu.map(publicationTarget).filter((target) => target !== null);
  const folderKeys = new Set();
  const targetDirs = new Set();
  for (const target of targets) {
    if (folderKeys.has(target.folderKey)) {
      throw new Error(`Duplicate publication folder label: ${target.folderName}`);
    }
    const targetKey = target.targetDir.normalize('NFC').toLocaleLowerCase();
    if (targetDirs.has(targetKey)) {
      throw new Error(`Duplicate publication target directory: ${target.targetDir}`);
    }
    folderKeys.add(target.folderKey);
    targetDirs.add(targetKey);
  }
  return targets;
}

export const RESERVED_SECTION_SLUGS = new Set([
  'archive',
  'feed-xml',
  'qr',
  'robots-txt',
  'rss-xml',
  'search',
  'search-json',
  'search.json',
  'settings',
  'sitemap-xml',
  'tags'
]);

/**
 * @param {string | undefined | null} rootContent
 * @param {Map<string, string> | Iterable<string>} availableSections
 * @param {{ markdown?: string | null }} [options]
 * @returns {{ hasMenuTable: boolean, allowed: Set<string> }}
 */
export function extractAllowedSectionSlugs(rootContent, availableSections, options = {}) {
  const allowed = new Set();
  let menuTableCount = 0;
  const availableKeys = availableSections instanceof Map
    ? new Set(availableSections.values())
    : new Set(availableSections);

  const html = String(rootContent || '');
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((match) => match[0]);
  for (const table of tables) {
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((row) => [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => cell[1]));
    if (rows.length < 2) continue;
    const header = rows[0].map((cell) => normalizeHeaderKey(stripTags(decodeEntities(cell))));
    const menuIndex = header.indexOf('menu');
    const urlIndex = header.findIndex((cell) => cell === 'url' || cell === 'link');
    if (menuIndex === -1 || urlIndex === -1) continue;
    menuTableCount += 1;
    for (const row of rows.slice(1)) {
      const rawCell = String(row[urlIndex] || '');
      const anchorHref = rawCell.match(/<a\b[^>]*\bhref=(["']?)([^"'\s>]+)\1/i)?.[2];
      const url = (anchorHref ? decodeEntities(anchorHref) : stripTags(decodeEntities(rawCell))).trim();
      addAllowedSectionUrl(url, availableKeys, allowed);
    }
  }

  if (menuTableCount === 0) {
    const markdownCandidate = typeof options.markdown === 'string' && options.markdown.trim()
      ? options.markdown
      : htmlToMarkdownCandidate(html);
    if (markdownCandidate && markdownCandidate.includes('|')) {
      menuTableCount += collectPipeTableAllowedSlugs(markdownCandidate, availableKeys, allowed);
    }
  }

  if (menuTableCount > 1) {
    throw new Error(`Expected exactly one menu table in root index, found ${menuTableCount}.`);
  }
  return { hasMenuTable: menuTableCount === 1, allowed };
}

/** @param {string} url @param {Set<string>} availableKeys @param {Set<string>} allowed */
function addAllowedSectionUrl(url, availableKeys, allowed) {
  if (!url.startsWith('/')) return;
  if (/\/{2,}/.test(url) || url.includes('\\') || /[\s?#]/.test(url)) return;
  const rawSegments = url.split('/').filter(Boolean);
  if (!rawSegments.length) return;
  const decodedSegments = [];
  for (const segment of rawSegments) {
    let decoded;
    try {
      decoded = decodeURIComponent(segment).normalize('NFC');
    } catch {
      return;
    }
    if (!decoded || decoded === '.' || decoded === '..' || /[/\\\u0000-\u001f\u007f]/u.test(decoded)) {
      return;
    }
    decodedSegments.push(decoded);
  }
  const firstKey = normalizeFolderKey(decodedSegments[0]);
  if (!firstKey || RESERVED_SECTION_SLUGS.has(firstKey)) return;
  if (availableKeys.has(firstKey)) {
    allowed.add(firstKey);
  }
}

/** @param {string} markdown @param {Set<string>} availableKeys @param {Set<string>} allowed */
function collectPipeTableAllowedSlugs(markdown, availableKeys, allowed) {
  let menuTableCount = 0;
  const lines = String(markdown || '').split(/\r?\n/);
  /** @type {{ marker: string, length: number } | null} */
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
    const header = headerCells.map((cell) => normalizeHeaderKey(cell));
    const menuIndex = header.indexOf('menu');
    const urlIndex = header.findIndex((cell) => cell === 'url' || cell === 'link');
    let end = index + 2;
    if (menuIndex !== -1 && urlIndex !== -1) {
      menuTableCount += 1;
      while (end < lines.length) {
        const cells = splitPipeTableRow(lines[end]);
        if (!cells || cells.length !== header.length) break;
        const rawCell = String(cells[urlIndex] || '').trim();
        const mdLinkHref = rawCell.match(/^\[(?:\\.|[^\]])*\]\(\s*([^)\s]+)(?:\s+"(?:\\.|[^"])*")?\s*\)$/)?.[1];
        const url = (mdLinkHref || rawCell).trim();
        addAllowedSectionUrl(url, availableKeys, allowed);
        end += 1;
      }
    } else {
      while (end < lines.length) {
        const cells = splitPipeTableRow(lines[end]);
        if (!cells || cells.length !== header.length) break;
        end += 1;
      }
    }
    index = end - 1;
  }
  return menuTableCount;
}

/** @param {string} line */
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

/** @param {string} html */
function htmlToMarkdownCandidate(html) {
  if (!html) return '';
  return decodeEntities(
    stripTags(
      html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:div|p|li|tr|h[1-6])\b[^>]*>/gi, '\n')
    )
  );
}

/** @param {string} value */
function normalizeHeaderKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z]/g, '');
}

/** @param {string} value */
function stripTags(value) {
  return String(value || '').replace(/<[^>]+>/g, '');
}

/** @param {string} value */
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

