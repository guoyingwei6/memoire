import { error } from '@sveltejs/kit';
import type { EntryGenerator, RequestHandler } from './$types';
import { getFeedCollections, getRecord, getRssFeedXml } from '#lib/server/content.ts';
import { isFeedCollection } from '#lib/server/rss-feed.js';

export const prerender = true;

const collectionRoute = (value: string): string => {
  const path = value.split('/').filter(Boolean).join('/');
  return path ? `/${path}/` : '/';
};

export const entries: EntryGenerator = () => getFeedCollections().map((collection) => ({ collection }));

export const GET: RequestHandler = ({ params }) => {
  const route = collectionRoute(params.collection);
  const collection = getRecord(route);
  if (!collection || !isFeedCollection(collection)) {
    error(404, 'Public Collection feed not found');
  }

  return new Response(getRssFeedXml(route), {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' }
  });
};
