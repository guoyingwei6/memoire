import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBooleanProperty, parseIndexNoteConfiguration, parseNoteConfiguration } from '../src/lib/config/index-note.js';
import { absoluteFeedUrl, isFeedCollection } from '../src/lib/feed-policy.js';

const buildDirectory = fileURLToPath(new URL('../build/', import.meta.url));
const contentDirectory = fileURLToPath(new URL('../content/', import.meta.url));
const expectedBase = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const MAX_CF_PAGES_FILE_BYTES = 25 * 1024 * 1024;
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeXml = (value) => String(value)
	.replaceAll('&', '&amp;')
	.replaceAll('<', '&lt;')
	.replaceAll('>', '&gt;')
	.replaceAll('"', '&quot;')
	.replaceAll("'", '&apos;');

const escapeHtmlPattern = (value) => escapeRegExp(
	String(value)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
)
	.replaceAll('"', '(?:"|&quot;)')
	.replaceAll("'", "(?:'|&#39;)");

function feedItems(xml) {
	return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
		title: item.match(/<title>([^<]+)<\/title>/)?.[1] ?? '',
		guid: item.match(/<guid>([^<]+)<\/guid>/)?.[1] ?? ''
	}));
}

function pagePathForGuid(guid) {
	const pathname = decodeURIComponent(new URL(guid).pathname);
	const baseSegment = expectedBase.replace(/^\/+|\/+$/g, '');
	let relativePath = pathname.replace(/^\/+|\/+$/g, '');
	if (baseSegment && (relativePath === baseSegment || relativePath.startsWith(`${baseSegment}/`))) {
		relativePath = relativePath.slice(baseSegment.length).replace(/^\/+/, '');
	}
	return path.join(buildDirectory, relativePath, 'index.html');
}

function clientRouteForGuid(guid) {
	const pathname = decodeURIComponent(new URL(guid).pathname);
	if (!expectedBase || pathname === expectedBase || pathname.startsWith(`${expectedBase}/`)) return pathname;
	return `${expectedBase}${pathname.startsWith('/') ? '' : '/'}${pathname}`;
}

async function findFiles(directory, predicate = () => true) {
	const entries = await readdir(directory, { withFileTypes: true });
	const files = await Promise.all(entries.map(async (entry) => {
		const absolutePath = path.join(directory, entry.name);
		if (entry.isDirectory()) return findFiles(absolutePath, predicate);
		return entry.isFile() && predicate(entry.name) ? [absolutePath] : [];
	}));
	return files.flat();
}

const allBuildFiles = await findFiles(buildDirectory);
const htmlFiles = allBuildFiles.filter((file) => file.endsWith('.html'));
assert(htmlFiles.length > 0, 'expected prerendered HTML files in build/');

const heicOutputs = allBuildFiles.filter((file) => /\.(?:heic|heif)$/i.test(file));
assert.equal(heicOutputs.length, 0, 'build/ must not ship raw HEIC/HEIF originals');

for (const file of allBuildFiles) {
	const fileStat = await stat(file);
	assert(
		fileStat.size <= MAX_CF_PAGES_FILE_BYTES,
		`Cloudflare Pages 25 MiB asset limit exceeded: ${path.relative(buildDirectory, file)} (${fileStat.size} bytes)`
	);
}

for (const endpoint of ['feed.xml', 'rss.xml', 'sitemap.xml', 'robots.txt', 'search.json', '_routes.json', '_headers']) {
	const endpointStat = await stat(path.join(buildDirectory, endpoint));
	assert(endpointStat.isFile(), `${endpoint} must be emitted as a static file`);
}

const routesConfig = JSON.parse(await readFile(path.join(buildDirectory, '_routes.json'), 'utf8'));
assert(Array.isArray(routesConfig.include) && routesConfig.include.includes('/api/settings*'), '_routes.json must route /api/settings* through the Worker');
const headersConfig = await readFile(path.join(buildDirectory, '_headers'), 'utf8');
assert.match(headersConfig, /X-Content-Type-Options:\s*nosniff/i, '_headers must set X-Content-Type-Options: nosniff');
assert.match(headersConfig, /X-Frame-Options:\s*DENY/i, '_headers must set X-Frame-Options: DENY');
assert.match(headersConfig, /Permissions-Policy:/i, '_headers must set Permissions-Policy');
assert.match(headersConfig, /Content-Security-Policy:/i, '_headers must set Content-Security-Policy');
assert.match(headersConfig, /^\s*!\s*Access-Control-Allow-Origin\s*$/m, '_headers must strip wildcard Access-Control-Allow-Origin by default');
assert.match(
	headersConfig,
	/^\/feed\.xml\r?\n(?:[ \t]+[^\r\n]+\r?\n)*?[ \t]+Access-Control-Allow-Origin:\s*\*/m,
	'_headers must allow CORS on /feed.xml'
);
assert.match(headersConfig, /\/_app\/immutable\/\*/, '_headers must match fingerprinted assets');
assert.match(headersConfig, /public,\s*max-age=31536000,\s*immutable/, '_headers must cache immutable assets for one year');

const forbiddenTemplateAssets = allBuildFiles.filter((file) =>
	['avatar.png', 'pixel-idle.png', 'pixel-run.png'].includes(path.basename(file))
);
assert.equal(
	forbiddenTemplateAssets.length,
	0,
	`build/ must not ship unused template assets: ${forbiddenTemplateAssets.map((file) => path.relative(buildDirectory, file)).join(', ')}`
);

const siteConfig = JSON.parse(await readFile(path.join(process.cwd(), 'site.config.json'), 'utf8'));
const expectedSiteTitle = siteConfig.site.title;
const expectedSiteTitleXml = escapeXml(expectedSiteTitle);
const expectedSiteTitleHtml = escapeHtmlPattern(expectedSiteTitle);
const expectedAuthor = siteConfig.site.author;
const expectedAuthorHtml = escapeHtmlPattern(expectedAuthor);
const expectedOrigin = `${siteConfig.site.domain.replace(/\/+$/, '')}/`;

const contentEntries = await readdir(contentDirectory, { withFileTypes: true });
const expectedSections = contentEntries
	.filter((entry) => entry.isDirectory() && !['media', 'responsive-media'].includes(entry.name) && !entry.name.startsWith('.'))
	.map((entry) => entry.name);
const expectedFeedSections = [];
for (const section of expectedSections) {
	let sectionProperties = {};
	try {
		const sectionIndexMarkdown = await readFile(path.join(contentDirectory, section, 'index.md'), 'utf8');
		sectionProperties = parseNoteConfiguration(
			sectionIndexMarkdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
		).properties;
	} catch (error) {
		if (error?.code !== 'ENOENT') throw error;
	}
	const showInMenu = parseBooleanProperty(sectionProperties.showinmenu ?? '') ?? true;
	const showInFooter = parseBooleanProperty(sectionProperties.showinfooter ?? '') ?? false;
	if (isFeedCollection({ kind: 'section', hidden: false, options: { showInMenu, showInFooter } })) {
		expectedFeedSections.push(section);
	}
}
for (const section of expectedFeedSections) {
	const feedPath = path.join(buildDirectory, section, 'feed.xml');
	const rssPath = path.join(buildDirectory, section, 'rss.xml');
	const [feedStat, rssStat, feedXml, rssXml] = await Promise.all([
		stat(feedPath),
		stat(rssPath),
		readFile(feedPath, 'utf8'),
		readFile(rssPath, 'utf8')
	]);
	assert(feedStat.isFile(), `${section}/feed.xml must be a static file endpoint`);
	assert(rssStat.isFile(), `${section}/rss.xml must be a static file endpoint`);
	assert.equal(rssXml, feedXml, `${section} feed.xml and rss.xml aliases must stay byte-identical`);
	assert.match(feedXml, new RegExp(`— ${escapeRegExp(expectedSiteTitleXml)}<\\/title>`));
}

const rootFeedXml = await readFile(path.join(buildDirectory, 'feed.xml'), 'utf8');
const rootRssXml = await readFile(path.join(buildDirectory, 'rss.xml'), 'utf8');
const sitemapXml = await readFile(path.join(buildDirectory, 'sitemap.xml'), 'utf8');
const exactLoc = (route) => `<loc>${escapeXml(absoluteFeedUrl(siteConfig.site.domain, route))}</loc>`;
const tagsLocPrefix = `<loc>${escapeXml(absoluteFeedUrl(siteConfig.site.domain, '/tags/').replace(/\/$/, ''))}/`;
assert(!sitemapXml.includes(exactLoc('/settings/')), 'noindex Settings must not be listed in the sitemap');
assert(!sitemapXml.includes(exactLoc('/search/')), 'noindex Search must not be listed in the sitemap');
if (!siteConfig.features.qrCode) {
	assert(!sitemapXml.includes(exactLoc('/qr/')), 'disabled QR pages must not be listed in the sitemap');
}
if (!siteConfig.features.tags) {
	assert(!sitemapXml.includes(tagsLocPrefix), 'disabled Tags pages must not be listed in the sitemap');
}
if (!siteConfig.features.archive) {
	assert(!sitemapXml.includes(exactLoc('/archive/')), 'disabled Archive pages must not be listed in the sitemap');
}
assert.equal(rootRssXml, rootFeedXml, 'root feed.xml and rss.xml aliases must stay byte-identical');
assert.match(
	rootFeedXml,
	new RegExp(`<title>${escapeRegExp(expectedSiteTitleXml)}<\\/title>`),
	'root feed must reflect site.config.json title'
);
const rootChannelLink = rootFeedXml.match(/<channel>[\s\S]*?<link>([^<]+)<\/link>/)?.[1];
assert.equal(rootChannelLink, expectedOrigin, 'site.config.json must control the canonical feed origin');

let inspectedFirstSectionItem = false;
for (const section of expectedFeedSections) {
	const sectionFeedXml = await readFile(path.join(buildDirectory, section, 'feed.xml'), 'utf8');
	const items = feedItems(sectionFeedXml);
	for (const item of items) {
		assert(item.title, `every ${section} feed item must expose its current note title`);
		assert(item.guid, `every ${section} feed item must expose a permanent URL`);
		const pageStat = await stat(pagePathForGuid(item.guid));
		assert(pageStat.isFile(), `the current ${section} feed item must have a prerendered page: ${item.guid}`);
	}
	if (!inspectedFirstSectionItem && items.length > 0) {
		inspectedFirstSectionItem = true;
		const firstItem = items[0];
		const firstItemHtml = await readFile(pagePathForGuid(firstItem.guid), 'utf8');
		const expectedSectionFeedUrl = absoluteFeedUrl(siteConfig.site.domain, `/${section}/feed.xml`);
		assert.match(
			firstItemHtml,
			new RegExp(`<link rel="canonical" href="${escapeRegExp(firstItem.guid)}"\\s*/?>`),
			'canonical metadata must use the current note permanent URL'
		);
		assert.match(
			firstItemHtml,
			new RegExp(`<link rel="alternate" type="application/rss\\+xml"[^>]*href="${escapeRegExp(expectedSectionFeedUrl)}"\\s*/?>`),
			'post metadata must advertise its parent section feed'
		);
		assert.doesNotMatch(firstItemHtml, /class="table-of-contents"/, 'posts should not show the automatic table of contents by default');
	}
}

const indexPath = path.join(buildDirectory, 'index.html');
const indexHtml = await readFile(indexPath, 'utf8');
assert.match(indexHtml, /<main\b/, 'expected the home page to contain prerendered content');
assert.doesNotMatch(indexHtml, /Loading\.\.\./, 'home page must not depend on a Loading shell');
assert.match(indexHtml, new RegExp(expectedSiteTitleHtml), 'expected site settings to control the site title');
assert.equal(
	(indexHtml.match(/<h1\b/gi) ?? []).length,
	1,
	'root title metadata and the Markdown H1 must render as one page heading'
);
assert.doesNotMatch(indexHtml, /<th>menu<\/th>/i, 'the root menu configuration table must not render as page content');
assert.doesNotMatch(indexHtml, /<th>name<\/th>\s*<th>value<\/th>/i, 'name/value configuration must not render as page content');
const indexMarkdown = await readFile(path.join(contentDirectory, 'index.md'), 'utf8');
const indexConfig = parseIndexNoteConfiguration(indexMarkdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ''));
for (const item of indexConfig.menu ?? []) {
	if (!item.href.startsWith('/') || item.href === '/') continue;
	if (!siteConfig.features.tags && item.href === '/tags/') continue;
	if (!siteConfig.features.archive && item.href === '/archive/') continue;
	const firstSegment = item.href.split('/').filter(Boolean)[0];
	if (!firstSegment || !expectedSections.includes(firstSegment)) continue;
	const routeSuffix = item.href.replace(/^\/+/, '');
	const hrefPrefix = `(?:\\./|${expectedBase ? `${escapeRegExp(expectedBase)}/` : '/'})`;
	const hrefPattern = `${hrefPrefix}${escapeRegExp(routeSuffix)}`;
	const labelPattern = escapeHtmlPattern(item.label);
	assert.match(
		indexHtml,
		new RegExp(`<a\\b[^>]*\\bhref=["']${hrefPattern}["'][^>]*>(?:(?!<\\/a>)[\\s\\S])*?${labelPattern}`),
		`root index menu item "${item.label}" (${item.href}) must be rendered on the home page`
	);
}
assert.match(indexHtml, /href="[^\"]*search\/"[^>]*>[\s\S]{0,120}?Search/i, 'Search must be exposed in navigation');

const searchPath = path.join(buildDirectory, 'search', 'index.html');
const searchHtml = await readFile(searchPath, 'utf8');
const searchJson = await readFile(path.join(buildDirectory, 'search.json'), 'utf8');
assert.match(searchHtml, new RegExp(`<h1>${expectedSiteTitleHtml} \\(search\\)<\\/h1>`), 'expected a prerendered Search page');
assert.match(searchHtml, /id="site-search"/, 'the Search page must contain its keyboard-accessible search input');
assert.match(searchHtml, /Type a word or tag to search public notes\./, 'the Search page must prerender its empty-query state');
const publicFeedItems = feedItems(rootFeedXml);
if (publicFeedItems.length > 0) {
	assert.match(
		searchJson,
		new RegExp(escapeRegExp(clientRouteForGuid(publicFeedItems[0].guid))),
		'prerendered search.json must contain a base-path-safe URL for a current public note'
	);
}

const settingsPath = path.join(buildDirectory, 'settings', 'index.html');
const settingsHtml = await readFile(settingsPath, 'utf8');
const workerPath = path.join(buildDirectory, '_worker.js');
const workerJs = await readFile(workerPath, 'utf8');
assert.match(settingsHtml, /<h1>Settings<\/h1>/, 'expected a prerendered Settings page');
assert.match(settingsHtml, /class="settings-(?:login|checking)"/, 'Settings page must initially expose only the sign-in or checking view');
if (settingsHtml.includes('class="settings-login"')) {
	assert.match(settingsHtml, /name="settingsPassword"/, 'Settings sign-in must require an admin password');
}
assert.doesNotMatch(settingsHtml, /<form class="settings-form"/, 'Settings form must stay hidden until the browser session is authenticated');
assert.doesNotMatch(settingsHtml, /Effective site config/, 'Effective settings must stay hidden until authentication');
assert.doesNotMatch(settingsHtml, /General Settings/, 'Editable settings must stay hidden until authentication');
assert.doesNotMatch(settingsHtml, /Navigation from root index/, 'Navigation inspection must stay hidden until authentication');
assert.doesNotMatch(settingsHtml, /Page metadata and effective options/, 'Settings page should stay concise and not list every page');
assert.match(settingsHtml, /name="robots" content="noindex"/, 'Settings page should be public but not indexed');
if (siteConfig.features.footer) {
	assert.match(
		indexHtml,
		new RegExp(`class="site-footer-author"[^>]+settings\\/"[^>]*>${expectedAuthorHtml}<\\/a>`),
		'the footer author must link to Settings'
	);
	assert.match(
		indexHtml,
		/<a class="site-footer-credit" href="https:\/\/github\.com\/guoyingwei6\/memoire"[^>]*>Memoire<\/a>/,
		'the footer credit must link to the Memoire template repository'
	);
}
assert.match(workerJs, /\/api\/settings\/login/, 'Cloudflare Pages worker must expose the settings login route');
assert.match(workerJs, /\/api\/settings\/session/, 'Cloudflare Pages worker must expose the settings session route');
assert.match(workerJs, /SETTINGS_PASSWORD/, 'Settings API must require the Cloudflare SETTINGS_PASSWORD secret');
assert.match(workerJs, /memoire_settings_session/, 'Worker must use the memoire_settings_session cookie name');
assert.match(workerJs, /GITHUB_REPOSITORY/, 'Worker must read GITHUB_REPOSITORY from env');
assert.doesNotMatch(workerJs, /guoyingwei/i, 'Worker must not contain hardcoded personal references');
assert.match(workerJs, /HttpOnly;\s*Secure;\s*SameSite=Strict/, 'Settings session cookie must be HttpOnly, Secure, and SameSite=Strict');
assert.match(
	workerJs,
	/public, max-age=31536000, immutable/,
	'fingerprinted SvelteKit assets must use a one-year immutable browser cache'
);

for (const file of htmlFiles) {
	const html = await readFile(file, 'utf8');
	for (const match of html.matchAll(/<meta\s+property=["']og:image["']\s+content=["']([^"']*)["']/gi)) {
		const ogUrl = match[1];
		assert.match(ogUrl, /^https:\/\/.+/, `${path.relative(buildDirectory, file)} has invalid og:image URL: ${ogUrl}`);
		if (expectedBase) {
			assert(
				!ogUrl.includes(`${expectedBase}${expectedBase}/`),
				`${path.relative(buildDirectory, file)} has duplicated BASE_PATH in og:image: ${ogUrl}`
			);
		}
	}
}

if (expectedBase) {
	for (const file of htmlFiles) {
		const html = await readFile(file, 'utf8');
		for (const match of html.matchAll(/\b(?:href|src)=["'](\/[^"']*)["']/g)) {
			const reference = match[1];
			assert(
				reference === expectedBase || reference.startsWith(`${expectedBase}/`),
				`${path.relative(buildDirectory, file)} contains a root-absolute URL outside ${expectedBase}: ${reference}`
			);
		}
	}
}

console.log(`Build output tests passed${expectedBase ? ` for ${expectedBase}` : ''}.`);
