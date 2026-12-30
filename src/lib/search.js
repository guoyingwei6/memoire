/** @param {string} value */
export function normalizeSearchText(value) {
  return value.normalize('NFKC').toLocaleLowerCase().trim();
}

/** @type {WeakMap<object, { titleNorm: string, textNorm: string, tagsNorm: string[], haystack: string }>} */
const haystackCache = new WeakMap();

/**
 * @param {{ title: string, text: string, tags: string[] }} entry
 */
function getNormalizedEntry(entry) {
  const cached = haystackCache.get(entry);
  if (cached) return cached;

  const titleNorm = normalizeSearchText(entry.title);
  const textNorm = normalizeSearchText(entry.text);
  const tagsNorm = entry.tags.flatMap((tag) => {
    const normalized = normalizeSearchText(tag);
    return [normalized, `#${normalized}`];
  });
  const haystack = [titleNorm, textNorm, ...tagsNorm].join('\n');
  const next = { titleNorm, textNorm, tagsNorm, haystack };
  haystackCache.set(entry, next);
  return next;
}

/**
 * Move start index left when it lands on a trailing UTF-16 low surrogate.
 * @param {string} value
 * @param {number} index
 */
function adjustStartBoundary(value, index) {
  if (index <= 0 || index >= value.length) return index;
  const code = value.charCodeAt(index);
  const prev = value.charCodeAt(index - 1);
  if (code >= 0xdc00 && code <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) {
    return index - 1;
  }
  return index;
}

/**
 * Move end index right when it cuts between a UTF-16 surrogate pair.
 * @param {string} value
 * @param {number} index
 */
function adjustEndBoundary(value, index) {
  if (index <= 0 || index >= value.length) return index;
  const code = value.charCodeAt(index);
  const prev = value.charCodeAt(index - 1);
  if (code >= 0xdc00 && code <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) {
    return index + 1;
  }
  return index;
}

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Match every whitespace-delimited term against title, full plain text and
 * tags. Tags are indexed both with and without their leading hash. Results are
 * ranked so title matches precede tag matches and body-only matches.
 *
 * @template {{ title: string, text: string, tags: string[] }} T
 * @param {T[]} entries
 * @param {string} query
 * @returns {T[]}
 */
export function filterSearchEntries(entries, query) {
  const normalizedQuery = normalizeSearchText(query);
  const terms = normalizedQuery.split(/\s+/u).filter(Boolean);
  if (!terms.length) return [];

  /** @type {Array<{ entry: T, score: number, index: number }>} */
  const ranked = [];

  entries.forEach((entry, index) => {
    const { titleNorm, textNorm, tagsNorm, haystack } = getNormalizedEntry(entry);
    if (!terms.every((term) => haystack.includes(term))) return;

    let score = 0;
    if (titleNorm === normalizedQuery) score += 100;
    else if (titleNorm.startsWith(normalizedQuery)) score += 60;
    else if (titleNorm.includes(normalizedQuery)) score += 40;

    for (const term of terms) {
      if (titleNorm.includes(term)) score += 20;
      else if (tagsNorm.some((tag) => tag.includes(term))) score += 10;
      else if (textNorm.includes(term)) score += 2;
    }

    ranked.push({ entry, score, index });
  });

  ranked.sort((left, right) => right.score - left.score || left.index - right.index);
  return ranked.map(({ entry }) => entry);
}

/**
 * Return a short snippet centered around the first matching body term when the
 * regular note summary does not already contain every query term.
 *
 * @param {{ summary: string, text: string }} entry
 * @param {string} query
 * @param {number} [maxLength]
 * @returns {string}
 */
export function buildSearchSnippet(entry, query, maxLength = 150) {
  const terms = normalizeSearchText(query).split(/\s+/u).filter(Boolean);
  const summary = String(entry.summary || '');
  const text = String(entry.text || '');
  if (!terms.length || !text) return summary;

  const summaryNorm = normalizeSearchText(summary);
  if (summary && terms.every((term) => summaryNorm.includes(term))) return summary;

  const displayText = text.normalize('NFKC');
  const searchText = displayText.toLocaleLowerCase();
  let hitIndex = -1;
  let hitLength = 0;
  for (const term of terms) {
    const position = searchText.indexOf(term);
    if (position !== -1 && (hitIndex === -1 || position < hitIndex)) {
      hitIndex = position;
      hitLength = term.length;
    }
  }
  if (hitIndex === -1) return summary;

  const half = Math.max(24, Math.floor((maxLength - hitLength) / 2));
  const start = adjustStartBoundary(displayText, Math.max(0, hitIndex - half));
  const end = adjustEndBoundary(displayText, Math.min(displayText.length, hitIndex + hitLength + half));
  const prefix = start > 0 ? '…' : '';
  const suffix = end < displayText.length ? '…' : '';
  return `${prefix}${displayText.slice(start, end).trim()}${suffix}`;
}

/**
 * Split text into safe non-HTML segments indicating query term matches.
 *
 * @param {string} text
 * @param {string} query
 * @returns {Array<{ text: string, match: boolean }>}
 */
export function highlightSearchParts(text, query) {
  const value = String(text || '');
  if (!value) return [];
  const terms = [...new Set(normalizeSearchText(query).split(/\s+/u).filter(Boolean))]
    .sort((left, right) => right.length - left.length);
  if (!terms.length) return [{ text: value, match: false }];

  const display = value.normalize('NFKC');
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'giu');
  /** @type {Array<{ text: string, match: boolean }>} */
  const parts = [];
  let lastIndex = 0;

  for (const match of display.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      parts.push({ text: display.slice(lastIndex, index), match: false });
    }
    parts.push({ text: match[0], match: true });
    lastIndex = index + match[0].length;
  }

  if (lastIndex < display.length) {
    parts.push({ text: display.slice(lastIndex), match: false });
  }

  return parts.length ? parts : [{ text: display, match: false }];
}

/** @type {Map<string, Promise<any[]>>} */
const searchIndexPromises = new Map();

/**
 * Load and cache `/search.json` per base path using a module-level singleton
 * promise. Failed requests are evicted so subsequent retries re-fetch.
 *
 * @param {string} [base]
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<any[]>}
 */
export function loadCachedSearchIndex(base = '', { force = false } = {}) {
  const url = `${base}/search.json`;
  if (!force) {
    const existing = searchIndexPromises.get(url);
    if (existing) return existing;
  }

  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(10_000)
    : undefined;

  const promise = fetch(url, { credentials: 'same-origin', signal })
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      return Array.isArray(payload) ? payload : [];
    })
    .catch((error) => {
      if (searchIndexPromises.get(url) === promise) {
        searchIndexPromises.delete(url);
      }
      throw error;
    });

  searchIndexPromises.set(url, promise);
  return promise;
}

/**
 * Warm the search index cache without surfacing background errors.
 *
 * @param {string} [base]
 */
export function prefetchSearchIndex(base = '') {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  void loadCachedSearchIndex(base).catch(() => {});
}
