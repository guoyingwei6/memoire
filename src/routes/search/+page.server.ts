import type { PageServerLoad } from './$types';
import { getSearchEntries } from '#lib/server/content.ts';

export const load: PageServerLoad = () => ({ entries: getSearchEntries() });
