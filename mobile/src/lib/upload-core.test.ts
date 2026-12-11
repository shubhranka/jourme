// Runs under plain Node from the repo root (`npm test`), like the other src/lib tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorKind, queueSummary, retryDelay, uploadItem, type QueuedEntry, type UploadApi } from './upload-core.ts';

const item = (over: Partial<QueuedEntry> = {}): QueuedEntry => ({
  id: 'local-1',
  userId: 'u1',
  writtenAt: '2026-12-10T17:00:00.000Z',
  promptId: 7,
  justListen: false,
  pageCount: 2,
  entryId: null,
  attempts: 0,
  lastError: null,
  ...over,
});

// A fake server: entries by id with their status, stored photos and page rows. `fail` makes the
// named call throw once.
function fakeApi(entries: Record<string, string> = {}) {
  const calls: string[] = [];
  const photos = new Set<string>();
  const rows = new Set<string>();
  const fail = new Map<string, Error>();
  let next = 1;
  const maybeFail = (name: string) => {
    const e = fail.get(name);
    if (e) {
      fail.delete(name);
      throw e;
    }
  };
  const api: UploadApi = {
    async entryStatus(id) {
      calls.push(`status ${id}`);
      maybeFail('status');
      return entries[id] ?? null;
    },
    async createEntry(i) {
      maybeFail('create');
      const id = `e${next++}`;
      calls.push(`create ${id} written ${i.writtenAt} prompt ${i.promptId}`);
      entries[id] = 'uploading';
      return id;
    },
    async uploadPhoto(path, page) {
      calls.push(`photo ${path} (${page.byteLength} bytes)`);
      maybeFail(`photo ${path}`);
      photos.add(path);
    },
    async addPage(entryId, index, path) {
      calls.push(`row ${entryId} ${index}`);
      maybeFail(`row ${index}`);
      rows.add(`${entryId}/${index}=${path}`);
    },
    async complete(id) {
      calls.push(`complete ${id}`);
      maybeFail('complete');
      entries[id] = 'uploaded';
    },
  };
  return { api, calls, photos, rows, fail, entries };
}

const page = async (index: number) => new Uint8Array(index + 3).buffer;

test('a new entry: created with its written time, then each photo and row, then completed', async () => {
  const s = fakeApi();
  const created: string[] = [];
  const progress: string[] = [];
  const id = await uploadItem(item(), {
    api: s.api,
    page,
    onEntryCreated: (e) => {
      created.push(e);
    },
    onProgress: (saved, total) => progress.push(`${saved}/${total}`),
  });
  assert.equal(id, 'e1');
  assert.deepEqual(created, ['e1']);
  assert.deepEqual(s.calls, [
    'create e1 written 2026-12-10T17:00:00.000Z prompt 7',
    'photo u1/e1/0.jpg (3 bytes)',
    'row e1 0',
    'photo u1/e1/1.jpg (4 bytes)',
    'row e1 1',
    'complete e1',
  ]);
  assert.deepEqual(progress, ['0/2', '1/2', '2/2']);
  assert.equal(s.entries.e1, 'uploaded');
});

test('a retry continues the entry it created, repeating the steps safely', async () => {
  const s = fakeApi();
  let saved: string | null = null;
  s.fail.set('photo u1/e1/1.jpg', new TypeError('Network request failed'));
  await assert.rejects(uploadItem(item(), { api: s.api, page, onEntryCreated: (e) => void (saved = e) }));
  assert.equal(saved, 'e1', 'the entry id was handed over before the failure');

  s.calls.length = 0;
  const id = await uploadItem(item({ entryId: saved }), { api: s.api, page, onEntryCreated: () => assert.fail('no new entry') });
  assert.equal(id, 'e1');
  assert.deepEqual(s.calls, ['status e1', 'photo u1/e1/0.jpg (3 bytes)', 'row e1 0', 'photo u1/e1/1.jpg (4 bytes)', 'row e1 1', 'complete e1']);
});

test('an entry completed by a try whose answer was lost: nothing more to do', async () => {
  const s = fakeApi({ e9: 'uploaded' });
  const id = await uploadItem(item({ entryId: 'e9' }), { api: s.api, page, onEntryCreated: () => assert.fail('no new entry') });
  assert.equal(id, 'e9');
  assert.deepEqual(s.calls, ['status e9']);
});

test('an entry that already went on to the coach counts as done too', async () => {
  for (const status of ['processing', 'ready', 'failed']) {
    const s = fakeApi({ e9: status });
    assert.equal(await uploadItem(item({ entryId: 'e9' }), { api: s.api, page, onEntryCreated: () => {} }), 'e9');
    assert.deepEqual(s.calls, ['status e9']);
  }
});

test('an entry that disappeared while the pages waited: a new one', async () => {
  const s = fakeApi();
  const created: string[] = [];
  const id = await uploadItem(item({ entryId: 'gone' }), { api: s.api, page, onEntryCreated: (e) => void created.push(e) });
  assert.equal(id, 'e1');
  assert.deepEqual(created, ['e1']);
  assert.deepEqual(s.calls.slice(0, 2), ['status gone', 'create e1 written 2026-12-10T17:00:00.000Z prompt 7']);
  assert.ok(s.photos.has('u1/e1/0.jpg') && !s.photos.has('u1/gone/0.jpg'));
});

test('a failed status check fails the try without creating anything', async () => {
  const s = fakeApi({ e9: 'uploading' });
  s.fail.set('status', new TypeError('Failed to fetch'));
  await assert.rejects(uploadItem(item({ entryId: 'e9' }), { api: s.api, page, onEntryCreated: () => assert.fail('no new entry') }));
  assert.deepEqual(s.calls, ['status e9']);
});

test('a failed completion leaves the entry for the next try', async () => {
  const s = fakeApi();
  s.fail.set('complete', new Error('Entry not found, or its pages are missing'));
  await assert.rejects(uploadItem(item(), { api: s.api, page, onEntryCreated: () => {} }));
  assert.equal(s.entries.e1, 'uploading');
});

test('errorKind: no answer is offline, an answer is a server error', () => {
  assert.equal(errorKind(new TypeError('Network request failed')), 'offline');
  assert.equal(errorKind({ message: 'TypeError: Failed to fetch' }), 'offline');
  assert.equal(errorKind({ message: 'The request timed out.' }), 'offline');
  assert.equal(errorKind({ name: 'AbortError', message: 'Aborted' }), 'offline');
  assert.equal(errorKind({ message: 'new row violates row-level security policy', code: '42501' }), 'server');
  assert.equal(errorKind({ message: 'Entry not found, or its pages are missing', code: 'P0002' }), 'server');
  assert.equal(errorKind(null), 'server');
  assert.equal(errorKind('boom'), 'server');
});

test('retryDelay backs off to every 5 minutes', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 20].map(retryDelay), [15_000, 15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
});

test('queueSummary counts entries and pages, and says why it last failed', () => {
  assert.deepEqual(queueSummary([]), { entries: 0, pages: 0, lastError: null });
  assert.deepEqual(queueSummary([item(), item({ id: 'b', pageCount: 3, lastError: 'offline' })]), { entries: 2, pages: 5, lastError: 'offline' });
  assert.deepEqual(queueSummary([item({ lastError: 'offline' }), item({ lastError: 'server' })]).lastError, 'server');
});
