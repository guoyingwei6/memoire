/**
 * Remove fields that belong only on a full note page.
 *
 * @param {{ html: string, sourcePath: string | null, wordCount: number, readingMinutes: number, locked: boolean, lockedPayload: unknown } & Record<string, unknown>} record
 */
export function toContentSummary(record) {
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

/**
 * Feed collections need the rendered note body; grid layouts keep cover images
 * and summaries; other layouts strip heavy fields and unused properties.
 *
 * @param {{ html: string, sourcePath: string | null, wordCount: number, readingMinutes: number, locked: boolean, lockedPayload: unknown, coverImage?: unknown, summary?: string, properties?: Record<string, string> } & Record<string, unknown>} record
 * @param {string} layout
 * @param {string[] | null} [previewProps]
 */
export function toListingEntry(record, layout, previewProps = null) {
  const base = { ...toContentSummary(record) };
  if (layout !== 'grid') {
    base.coverImage = null;
    base.summary = '';
  }
  if (Array.isArray(previewProps) && base.properties && typeof base.properties === 'object') {
    const source = /** @type {Record<string, unknown>} */ (base.properties);
    /** @type {Record<string, unknown>} */
    const filtered = {};
    for (const key of previewProps) {
      if (Object.hasOwn(source, key)) filtered[key] = source[key];
    }
    base.properties = filtered;
  }
  return layout === 'feed' ? { ...base, html: record.html } : base;
}

/**
 * Build the static client-side index from real, non-hidden source notes only.
 * Implicit folder records have no sourcePath and contain no searchable body.
 *
 * @param {Array<{ route: string, sourcePath: string | null, hidden: boolean, locked: boolean, title: string, summary: string, tags: string[], kind: string, created: string | null }>} records
 * @param {Map<string, string>} textByRoute
 * @param {(route: string) => string} hrefForRoute
 */
export function toSearchEntries(records, textByRoute, hrefForRoute) {
  return records
    .filter((record) => !record.hidden && !record.locked && record.sourcePath !== null)
    .map((record) => ({
      route: record.route,
      href: hrefForRoute(record.route),
      title: record.title,
      text: textByRoute.get(record.route) ?? '',
      summary: record.summary,
      tags: [...record.tags],
      kind: record.kind,
      created: record.created
    }));
}
