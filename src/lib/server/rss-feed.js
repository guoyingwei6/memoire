import { absoluteFeedUrl, isFeedPost } from '../feed-policy.js';
export { absoluteFeedUrl, isFeedCollection, isFeedPost } from '../feed-policy.js';

/**
 * Small, framework-independent RSS helpers. Keeping XML construction here
 * makes the root and per-Collection endpoints use exactly the same escaping,
 * visibility and permanent-link rules.
 */

/** @param {string} value */
export function escapeXml(value) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * @template {{ route: string, parentRoute: string | null, kind: string, hidden: boolean, options?: { showInMenu?: boolean, showInFooter?: boolean } }} T
 * @param {T[]} posts
 * @param {string | null} [collectionRoute]
 * @param {boolean} [includeDescendants]
 * @returns {T[]}
 */
export function selectFeedPosts(posts, collectionRoute = null, includeDescendants = false) {
  return posts.filter((post) => {
    if (!isFeedPost(post)) return false;
    if (collectionRoute === null) return true;
    return includeDescendants
      ? post.route.startsWith(collectionRoute)
      : post.parentRoute === collectionRoute;
  });
}

const MAX_FEED_ITEMS = 50;

/**
 * @param {{
 *   siteUrl: string,
 *   channelTitle: string,
 *   channelRoute: string,
 *   description: string,
 *   language?: string,
 *   posts: Array<{ route: string, title: string, summary: string, created: string | null, imageCount?: number }>
 * }} input
 */
export function renderRssFeed({ siteUrl, channelTitle, channelRoute, description, language = 'en', posts }) {
  const orderedPosts = [...posts]
    .map((post, index) => {
      const timestamp = post.created ? new Date(post.created) : null;
      const ms = timestamp && !Number.isNaN(timestamp.valueOf()) ? timestamp.valueOf() : Number.NEGATIVE_INFINITY;
      return { post, timestamp, ms, index };
    })
    .sort((left, right) => right.ms - left.ms || left.index - right.index)
    .slice(0, MAX_FEED_ITEMS);

  let newestMs = Number.NEGATIVE_INFINITY;
  /** @type {Date | null} */
  let lastBuildDate = null;
  for (const entry of orderedPosts) {
    if (entry.timestamp && entry.ms > newestMs) {
      newestMs = entry.ms;
      lastBuildDate = entry.timestamp;
    }
  }

  const normalizedChannelRoute = channelRoute === '/'
    ? '/'
    : `/${channelRoute.split('/').filter(Boolean).join('/')}/`;
  const canonicalFeedUrl = absoluteFeedUrl(siteUrl, `${normalizedChannelRoute}feed.xml`);
  const lastBuildDateTag = lastBuildDate ? `\n    <lastBuildDate>${lastBuildDate.toUTCString()}</lastBuildDate>` : '';

  const items = orderedPosts.map(({ post, timestamp }) => {
    const postUrl = escapeXml(absoluteFeedUrl(siteUrl, post.route));
    const pubDate = timestamp && !Number.isNaN(timestamp.valueOf())
      ? `<pubDate>${timestamp.toUTCString()}</pubDate>`
      : '';
    const descriptionText = !post.summary && Number(post.imageCount) > 0
      ? `${post.imageCount} ${post.imageCount === 1 ? 'photo' : 'photos'}`
      : post.summary;

    return `
    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${postUrl}</link>
      <guid>${postUrl}</guid>
      ${pubDate}
      <description>${escapeXml(descriptionText)}</description>
    </item>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(channelTitle)}</title>
    <link>${escapeXml(absoluteFeedUrl(siteUrl, channelRoute))}</link>
    <atom:link href="${escapeXml(canonicalFeedUrl)}" rel="self" type="application/rss+xml"/>
    <description>${escapeXml(description)}</description>
    <language>${escapeXml(language || 'en')}</language>${lastBuildDateTag}${items}
  </channel>
</rss>`;
}
