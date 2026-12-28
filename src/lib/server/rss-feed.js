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

/**
 * @param {{
 *   siteUrl: string,
 *   channelTitle: string,
 *   channelRoute: string,
 *   description: string,
 *   posts: Array<{ route: string, title: string, summary: string, created: string | null, imageCount?: number }>
 * }} input
 */
export function renderRssFeed({ siteUrl, channelTitle, channelRoute, description, posts }) {
  const items = posts.map((post) => {
    const postUrl = escapeXml(absoluteFeedUrl(siteUrl, post.route));
    const timestamp = post.created ? new Date(post.created) : null;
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
<rss version="2.0">
  <channel>
    <title>${escapeXml(channelTitle)}</title>
    <link>${escapeXml(absoluteFeedUrl(siteUrl, channelRoute))}</link>
    <description>${escapeXml(description)}</description>${items}
  </channel>
</rss>`;
}
