// The offline upload queue's rules, with every bit of I/O passed in. No runtime imports, so the
// root `npm test` runs upload-core.test.ts under plain Node. The queue itself (storage on the
// phone, retries, the hooks) is upload-queue.ts.

// An entry saved on the phone, waiting to reach the server. Stored as JSON next to its pages.
export type QueuedEntry = {
  id: string; // local id: the entry's folder on the phone
  userId: string;
  writtenAt: string; // ISO time the writer pressed Done; the server dates the entry from it
  promptId: number | null;
  justListen: boolean;
  pageCount: number;
  entryId: string | null; // the server's entry, once created; a retry continues it
  attempts: number; // failed tries so far
  lastError: UploadErrorKind | null;
};

// offline: the request never got an answer (no connection, timeout). server: it did, and failed.
export type UploadErrorKind = 'offline' | 'server';

export type UploadApi = {
  // null: there's no such entry (any more).
  entryStatus(entryId: string): Promise<string | null>;
  createEntry(item: QueuedEntry): Promise<string>;
  // A photo that's already stored counts as uploaded.
  uploadPhoto(path: string, page: ArrayBuffer): Promise<void>;
  // Adding a page row that already exists is a no-op.
  addPage(entryId: string, index: number, path: string): Promise<void>;
  complete(entryId: string): Promise<void>;
};

type UploadDeps = {
  api: UploadApi;
  page(index: number): Promise<ArrayBuffer>;
  // Called as soon as the server entry exists, so it can be saved before anything else happens.
  onEntryCreated(entryId: string): void | Promise<void>;
  onProgress?(saved: number, total: number): void;
};

// Uploads one queued entry and returns the server entry's id. Every step is safe to repeat, so a
// retry after any failure (or a lost answer) just carries on:
//   - no entry yet → create it (dated from writtenAt);
//   - the entry is gone (cleaned up while the pages waited) → create a new one;
//   - the entry is complete already (the last try's answer was lost) → nothing left to do;
//   - otherwise upload each photo and its page row, then complete the entry.
export async function uploadItem(item: QueuedEntry, { api, page, onEntryCreated, onProgress }: UploadDeps): Promise<string> {
  let entryId = item.entryId;
  if (entryId) {
    const status = await api.entryStatus(entryId);
    if (status === null) entryId = null;
    else if (status !== 'uploading') return entryId;
  }
  if (!entryId) {
    entryId = await api.createEntry(item);
    await onEntryCreated(entryId);
  }

  onProgress?.(0, item.pageCount);
  for (let index = 0; index < item.pageCount; index++) {
    const path = `${item.userId}/${entryId}/${index}.jpg`;
    await api.uploadPhoto(path, await page(index));
    await api.addPage(entryId, index, path);
    onProgress?.(index + 1, item.pageCount);
  }
  await api.complete(entryId);
  return entryId;
}

// supabase-js reports a request that got no answer as "Failed to fetch" (web) or "Network
// request failed" (React Native), sometimes prefixed with "TypeError: ".
export function errorKind(error: unknown): UploadErrorKind {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && /fetch|network|timed? ?out|abort/i.test(message) ? 'offline' : 'server';
}

// After the nth failed round in a row: 15 s, 30 s, 1 min, 2 min, then every 5 minutes.
export function retryDelay(failures: number): number {
  return Math.min(5 * 60_000, 15_000 * 2 ** Math.max(0, failures - 1));
}

// What Today's "waiting to upload" card says.
export function queueSummary(items: QueuedEntry[]): { entries: number; pages: number; lastError: UploadErrorKind | null } {
  const pages = items.reduce((n, i) => n + i.pageCount, 0);
  // One failed for a server reason: say so; otherwise assume the connection.
  const lastError = items.some((i) => i.lastError === 'server') ? 'server' : items.some((i) => i.lastError === 'offline') ? 'offline' : null;
  return { entries: items.length, pages, lastError };
}
