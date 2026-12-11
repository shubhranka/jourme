import type { QueuedEntry } from './upload-core';

// expo-file-system has no web version. The web build (used for development and the browser
// checks) keeps queued entries in memory, so they last until the tab is closed or reloaded.
const entries = new Map<string, { item: QueuedEntry; pages: ArrayBuffer[] }>();

export const uploadStore = {
  list(): QueuedEntry[] {
    return [...entries.values()].map((e) => e.item).sort((a, b) => a.writtenAt.localeCompare(b.writtenAt));
  },

  async add(item: QueuedEntry, pages: ArrayBuffer[]): Promise<void> {
    entries.set(item.id, { item, pages });
  },

  async save(item: QueuedEntry): Promise<void> {
    const entry = entries.get(item.id);
    if (entry) entry.item = item;
  },

  async page(id: string, index: number): Promise<ArrayBuffer> {
    const page = entries.get(id)?.pages[index];
    if (!page) throw new Error('Page not found');
    return page;
  },

  remove(id: string): void {
    entries.delete(id);
  },
};
