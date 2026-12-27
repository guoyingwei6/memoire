/** @param {string} value */
export function normalizeSearchText(value) {
  return value.normalize('NFKC').toLocaleLowerCase().trim();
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
    const titleNorm = normalizeSearchText(entry.title);
    const textNorm = normalizeSearchText(entry.text);
    const tagsNorm = entry.tags.flatMap((tag) => [normalizeSearchText(tag), `#${normalizeSearchText(tag)}`]);
    const haystack = [titleNorm, textNorm, ...tagsNorm].join('\n');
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
 * regular note summary does not already contain the query terms.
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
  if (summary && terms.some((term) => summaryNorm.includes(term))) return summary;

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
  const start = Math.max(0, hitIndex - half);
  const end = Math.min(displayText.length, hitIndex + hitLength + half);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < displayText.length ? '…' : '';
  return `${prefix}${displayText.slice(start, end).trim()}${suffix}`;
}
