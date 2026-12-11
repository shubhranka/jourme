import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { startCoaching } from './coach';
import { invalidateEntryQueries } from './entries';
import { supabase } from './supabase';
import { alreadyStored, preparePage, type CapturedPage } from './upload';
import { errorKind, retryDelay, uploadItem, type QueuedEntry, type UploadApi } from './upload-core';
import { uploadStore } from './upload-store';

// The offline upload queue. Saving an entry first keeps its pages on the phone (upload-store),
// then uploads them (upload-core). Scan waits for that first try; if it fails, the pages stay
// queued and upload later: when the app starts or comes back to the front, after a backoff while
// it's open, or when the writer taps "Try now" on Today. Each entry uploads at most once at a
// time, whoever asks. Entries belong to the account that wrote them and only upload signed in as
// that account.

export type UploadProgress = { saved: number; total: number };
type Snapshot = { items: QueuedEntry[]; progress: Record<string, UploadProgress> };

let items: QueuedEntry[] | null = null;
let progress: Record<string, UploadProgress> = {};
let snapshot: Snapshot = { items: [], progress };
const listeners = new Set<() => void>();
const running = new Map<string, Promise<string>>();

function all(): QueuedEntry[] {
  if (items === null) {
    try {
      items = uploadStore.list();
    } catch {
      items = [];
    }
  }
  return items;
}

function emit() {
  snapshot = { items: [...all()], progress: { ...progress } };
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The first read loads the queue from the phone, without notifying anyone (it runs during render).
function getSnapshot(): Snapshot {
  if (items === null) snapshot = { items: [...all()], progress: { ...progress } };
  return snapshot;
}

function update(id: string, change: Partial<QueuedEntry>): QueuedEntry | undefined {
  const index = all().findIndex((i) => i.id === id);
  if (index < 0) return undefined;
  const next = { ...all()[index], ...change };
  items = all().map((i, n) => (n === index ? next : i));
  emit();
  return next;
}

const newLocalId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export class QueueError extends Error {
  constructor(readonly code: 'not_queued' | 'wrong_account') {
    super(code);
  }
}

const api: UploadApi = {
  async entryStatus(entryId) {
    const { data, error } = await supabase.from('entries').select('status').eq('id', entryId).maybeSingle();
    if (error) throw error;
    return data?.status ?? null;
  },
  async createEntry(item) {
    const { data, error } = await supabase
      .from('entries')
      .insert({ prompt_id: item.promptId, just_listen: item.justListen, written_at: item.writtenAt })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  },
  async uploadPhoto(path, page) {
    const { error } = await supabase.storage.from('pages').upload(path, page, { contentType: 'image/jpeg' });
    if (error && !alreadyStored(error)) throw error;
  },
  async addPage(entryId, index, path) {
    const { error } = await supabase
      .from('entry_pages')
      .upsert({ entry_id: entryId, page_index: index, storage_path: path }, { onConflict: 'entry_id,page_index', ignoreDuplicates: true });
    if (error) throw error;
  },
  async complete(entryId) {
    const { error } = await supabase.rpc('complete_entry_upload', { p_entry_id: entryId });
    if (error) throw error;
  },
};

// Prepares the pages (resized, metadata stripped) and keeps them on the phone. Nothing is uploaded
// yet. Throws if they couldn't be kept, in which case nothing was.
export async function enqueue(args: { userId: string; pages: CapturedPage[]; promptId: number | null; justListen: boolean }): Promise<QueuedEntry> {
  const item: QueuedEntry = {
    id: newLocalId(),
    userId: args.userId,
    writtenAt: new Date().toISOString(),
    promptId: args.promptId,
    justListen: args.justListen,
    pageCount: args.pages.length,
    entryId: null,
    attempts: 0,
    lastError: null,
  };
  const pages: ArrayBuffer[] = [];
  for (const page of args.pages) pages.push(await preparePage(page.uri));
  await uploadStore.add(item, pages);
  items = [...all(), item];
  emit();
  return item;
}

// Uploads one queued entry, then hands it to Coach (a failure there leaves "Get feedback" on the
// entry). Resolves with the server entry's id once the pages are uploaded and gone from the phone.
// A call while that entry is already uploading joins the running upload.
export function uploadQueued(id: string): Promise<string> {
  const existing = running.get(id);
  if (existing) return existing;
  const upload = (async () => {
    const item = all().find((i) => i.id === id);
    if (!item) throw new QueueError('not_queued');
    const { data } = await supabase.auth.getSession();
    if (data.session?.user.id !== item.userId) throw new QueueError('wrong_account');

    progress = { ...progress, [id]: { saved: 0, total: item.pageCount } };
    emit();
    try {
      const entryId = await uploadItem(item, {
        api,
        page: (index) => uploadStore.page(id, index),
        onEntryCreated: async (entryId) => {
          const next = update(id, { entryId });
          if (next) await uploadStore.save(next);
        },
        onProgress: (saved, total) => {
          progress = { ...progress, [id]: { saved, total } };
          emit();
        },
      });
      uploadStore.remove(id);
      items = all().filter((i) => i.id !== id);
      void invalidateEntryQueries(item.userId);
      await startCoaching(entryId).catch(() => undefined);
      return entryId;
    } catch (e) {
      const current = all().find((i) => i.id === id);
      if (current) {
        const next = update(id, { attempts: current.attempts + 1, lastError: errorKind(e) });
        if (next) await uploadStore.save(next).catch(() => undefined);
      }
      scheduleRetry();
      throw e;
    } finally {
      progress = { ...progress };
      delete progress[id];
      running.delete(id);
      emit();
    }
  })();
  running.set(id, upload);
  return upload;
}

let draining: Promise<boolean> | null = null;

// Uploads every queued entry of this account, oldest first. Stops at the first one that gets no
// answer: the rest wouldn't either. Resolves true when nothing is left.
function runQueue(userId: string): Promise<boolean> {
  if (draining) return draining;
  draining = (async () => {
    for (const item of all().filter((i) => i.userId === userId)) {
      try {
        await uploadQueued(item.id);
      } catch (e) {
        if (errorKind(e) === 'offline') break;
      }
    }
    return !all().some((i) => i.userId === userId);
  })().finally(() => {
    draining = null;
  });
  return draining;
}

// Retries while the app is open, for the signed-in account (set by useUploadQueueRunner).
let retry: { userId: string; failures: number; timer: ReturnType<typeof setTimeout> | null } | null = null;

function scheduleRetry() {
  if (!retry || retry.timer) return;
  if (!all().some((i) => i.userId === retry!.userId)) return;
  retry.timer = setTimeout(() => {
    if (!retry) return;
    retry.timer = null;
    void drain();
  }, retryDelay(retry.failures));
}

async function drain(): Promise<void> {
  if (!retry) return;
  const { userId } = retry;
  if (retry.timer) clearTimeout(retry.timer);
  retry.timer = null;
  const done = await runQueue(userId).catch(() => false);
  if (!retry || retry.userId !== userId) return;
  retry.failures = done ? 0 : retry.failures + 1;
  scheduleRetry();
}

// "Try now" on Today.
export function retryUploadsNow(): void {
  if (!retry) return;
  retry.failures = 0;
  void drain();
}

// After deleting the account: its queued pages go too.
export function forgetQueuedEntries(userId: string): void {
  for (const item of all().filter((i) => i.userId === userId)) uploadStore.remove(item.id);
  items = all().filter((i) => i.userId !== userId);
  emit();
}

// Mounted once, in the root layout, while signed in.
export function useUploadQueueRunner(userId: string | undefined): void {
  useEffect(() => {
    if (!userId) return;
    retry = { userId, failures: 0, timer: null };
    void drain();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') retryUploadsNow();
    });
    return () => {
      sub.remove();
      if (retry?.timer) clearTimeout(retry.timer);
      retry = null;
    };
  }, [userId]);
}

// This account's queued entries (oldest first) and the progress of those uploading now.
export function useUploadQueue(userId: string | undefined): Snapshot {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useMemo(() => ({ items: state.items.filter((i) => i.userId === userId), progress: state.progress }), [state, userId]);
}
