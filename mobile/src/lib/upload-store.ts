import { Directory, File, Paths } from 'expo-file-system';

import type { QueuedEntry } from './upload-core';

// Queued entries on the phone, in the app's documents folder (kept until the app is deleted):
//   uploads/<id>/0.jpg, 1.jpg…   the prepared pages (resized, metadata stripped)
//   uploads/<id>/item.json       the QueuedEntry, written last
// A folder without item.json is an add that never finished (the app was killed while saving);
// list() removes those, except the ones being written right now.
const root = () => new Directory(Paths.document, 'uploads');
const folder = (id: string) => new Directory(root(), id);
const meta = (id: string) => new File(folder(id), 'item.json');

const writing = new Set<string>();

export const uploadStore = {
  // Oldest first.
  list(): QueuedEntry[] {
    const dir = root();
    if (!dir.exists) return [];
    const items: QueuedEntry[] = [];
    for (const entry of dir.list()) {
      if (!(entry instanceof Directory)) continue;
      const file = new File(entry, 'item.json');
      if (!file.exists) {
        if (!writing.has(entry.name)) entry.delete();
        continue;
      }
      try {
        items.push(JSON.parse(file.textSync()) as QueuedEntry);
      } catch {
        // Unreadable: leave it rather than delete someone's pages.
      }
    }
    return items.sort((a, b) => a.writtenAt.localeCompare(b.writtenAt));
  },

  async add(item: QueuedEntry, pages: ArrayBuffer[]): Promise<void> {
    writing.add(item.id);
    try {
      const dir = folder(item.id);
      dir.create({ intermediates: true, idempotent: true });
      for (const [index, page] of pages.entries()) {
        const file = new File(dir, `${index}.jpg`);
        file.create({ overwrite: true });
        await file.write(new Uint8Array(page));
      }
      await writeMeta(item);
    } catch (e) {
      folder(item.id).delete();
      throw e;
    } finally {
      writing.delete(item.id);
    }
  },

  save: writeMeta,

  page(id: string, index: number): Promise<ArrayBuffer> {
    return new File(folder(id), `${index}.jpg`).arrayBuffer();
  },

  remove(id: string): void {
    const dir = folder(id);
    if (dir.exists) dir.delete();
  },
};

async function writeMeta(item: QueuedEntry): Promise<void> {
  const file = meta(item.id);
  file.create({ overwrite: true });
  await file.write(JSON.stringify(item));
}
