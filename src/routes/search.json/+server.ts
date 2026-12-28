import type { RequestHandler } from './$types';
import { getSearchEntries } from '#lib/server/content.ts';

export const prerender = true;

export const GET: RequestHandler = () => Response.json(getSearchEntries());
