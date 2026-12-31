import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { deleteScan, listScans, loadPages, saveScan } from '../app/db.js';

const page = (id) => ({ id, jpeg: new Uint8Array([1, 2, 3]) });

it('speichert, sortiert um und löscht', async () => {
  const a = { id: 'a', name: 'A', updated: 1, pageIds: ['p1', 'p2'] };
  await saveScan(a, { put: [page('p1'), page('p2')] });
  await saveScan({ id: 'b', name: 'B', updated: 2, pageIds: ['p3'] }, { put: [page('p3')] });
  expect((await listScans()).map((s) => s.name)).toEqual(['B', 'A']);

  const moved = { ...a, updated: 3, pageIds: ['p2', 'p1'] };
  await saveScan(moved);
  expect((await listScans())[0].name).toBe('A');
  expect((await loadPages(moved)).map((p) => p.id)).toEqual(['p2', 'p1']);

  const shorter = { ...moved, pageIds: ['p2'] };
  await saveScan(shorter, { remove: ['p1'] });
  expect(await loadPages(moved)).toEqual([page('p2'), undefined]);

  await deleteScan(shorter);
  expect((await listScans()).map((s) => s.name)).toEqual(['B']);
  expect(await loadPages(shorter)).toEqual([undefined]);
});
