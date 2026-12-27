import type { PageServerLoad } from './$types';
import { getArchiveGroups } from '#lib/server/content.ts';

export const load: PageServerLoad = () => ({ groups: getArchiveGroups() });
