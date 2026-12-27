export const SITE_TIME_ZONE = 'Asia/Shanghai';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HAS_TIMEZONE_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/i;

/**
 * Parse timestamps consistently across build environments: date-only strings
 * stay on their calendar day, while naive date-time strings default to UTC+8.
 *
 * @param {string} value
 * @returns {Date}
 */
export function parseSiteDate(value) {
  const trimmed = String(value || '').trim();
  if (DATE_ONLY_PATTERN.test(trimmed)) return new Date(`${trimmed}T00:00:00Z`);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed) && !HAS_TIMEZONE_PATTERN.test(trimmed)) {
    return new Date(`${trimmed.replace(' ', 'T')}+08:00`);
  }
  return new Date(trimmed);
}

/**
 * Format a publication or update date without shifting date-only values
 * across calendar days, while rendering full timestamps in Asia/Shanghai.
 *
 * @param {string} value
 */
export function formatDisplayDate(value) {
  if (DATE_ONLY_PATTERN.test(value)) {
    return new Intl.DateTimeFormat('en', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(new Date(`${value}T00:00:00Z`));
  }
  const date = parseSiteDate(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: SITE_TIME_ZONE
  }).format(date);
}

/**
 * Compute the YYYY-MM archive bucket for a record timestamp in Asia/Shanghai.
 *
 * @param {string | null | undefined} value
 */
export function archiveMonthKey(value) {
  if (!value) return 'undated';
  if (DATE_ONLY_PATTERN.test(value)) return value.slice(0, 7);
  const date = parseSiteDate(value);
  if (Number.isNaN(date.valueOf())) return 'undated';
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: SITE_TIME_ZONE
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return year && month ? `${year}-${month}` : 'undated';
}
