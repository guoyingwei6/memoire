import type { RequestHandler } from './$types';
import { getRssFeedXml } from '#lib/server/content.ts';

export const prerender = true;

export const GET: RequestHandler = () => (
  new Response(getRssFeedXml('/'), {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' }
  })
);
