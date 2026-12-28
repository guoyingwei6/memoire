import type { PageServerLoad } from './$types';
import { getHome, getSectionEntries } from '#lib/server/content.ts';

export const load: PageServerLoad = () => {
  const record = getHome();
  return {
    record: { ...record, sourcePath: null },
    entries: record.options.showChildren ? getSectionEntries('/', record.options.layout) : [],
    folder: null,
    previous: null,
    next: null
  };
};
