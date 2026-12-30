import type { PageServerLoad } from './$types';
import { getTagGroups } from '#lib/server/content.ts';

export const load: PageServerLoad = () => ({
  groups: getTagGroups().map(({ tag, slug, entries }) => ({ tag, slug, count: entries.length }))
});
