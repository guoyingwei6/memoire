import { error } from '@sveltejs/kit';
import type { EntryGenerator, PageServerLoad } from './$types';
import { getTagEntries, getTagGroup } from '#lib/server/content.ts';
import { config } from '../../../../moire.config';

export const entries: EntryGenerator = () => (config.features.tags ? getTagEntries() : []);

export const load: PageServerLoad = ({ params }) => {
  if (!config.features.tags) error(404, 'Tags are disabled');
  const group = getTagGroup(params.tag);
  if (!group) error(404, 'Tag not found');
  return { group };
};
