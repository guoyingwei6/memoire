import type { RequestHandler } from './$types';
import { config } from '../../../moire.config';
import { absoluteFeedUrl } from '#lib/feed-policy.js';
import { getAllPublicRoutes, getRecord } from '#lib/server/content.ts';

export const prerender = true;

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

const escapeXml = (value: string) => value
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&apos;');

export const GET: RequestHandler = () => {
  const urls = [...new Set(getAllPublicRoutes())]
    .filter((route) => !route.endsWith('.xml'))
    .map((route) => {
      const record = getRecord(route);
      const rawDate = record ? (record.updated || record.created) : null;
      const lastmod = rawDate && ISO_DATE_PREFIX.test(rawDate)
        ? `<lastmod>${rawDate.slice(0, 10)}</lastmod>`
        : '';
      return `<url><loc>${escapeXml(absoluteFeedUrl(config.url, route))}</loc>${lastmod}</url>`;
    })
    .join('');

  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' }
  });
};
