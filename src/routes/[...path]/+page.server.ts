import { resolve } from '$app/paths';
import { error, redirect } from '@sveltejs/kit';
import type { EntryGenerator, PageServerLoad } from './$types';
import {
  getAliasTarget,
  getCatchAllEntries,
  getLockedMaterial,
  getPostNeighbors,
  getRecord,
  getRecordSummary,
  getSectionEntries
} from '#lib/server/content.ts';
import { encryptNoteHtml } from '#lib/note-lock.js';

export const entries: EntryGenerator = () => getCatchAllEntries();

export const load: PageServerLoad = async ({ params }) => {
  const route = `/${params.path.split('/').filter(Boolean).join('/')}/`;
  let record = getRecord(route);
  if (!record) {
    const aliasTarget = getAliasTarget(route);
    const base = resolve('').slice(0, -1);
    if (aliasTarget) redirect(308, `${base}${aliasTarget}` || '/');
    error(404, 'Note or folder not found');
  }

  if (record.locked) {
    const material = getLockedMaterial(record.route);
    if (!material) error(500, 'Locked note is missing encrypted content');
    const envelope = JSON.stringify({
      html: material.html,
      wordCount: material.wordCount,
      readingMinutes: material.readingMinutes,
      imageCount: material.imageCount,
      tags: material.tags
    });
    const lockedPayload = await encryptNoteHtml(envelope, material.password, {
      deterministicSeed: record.route
    });
    record = { ...record, html: '', lockedPayload };
  }

  const neighbors = getPostNeighbors(record);
  return {
    record: { ...record, sourcePath: null },
    entries: record.kind === 'section' && record.options.showChildren
      ? getSectionEntries(record.route, record.options.layout, record.options.previewProps)
      : [],
    folder: getRecordSummary(record.parentRoute),
    previous: neighbors.previous ? { route: neighbors.previous.route, title: neighbors.previous.title } : null,
    next: neighbors.next ? { route: neighbors.next.route, title: neighbors.next.title } : null
  };
};
