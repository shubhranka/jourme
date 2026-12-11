import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

// entry_pages.page_index allows 0–9.
export const MAX_PAGES = 10;
const LONG_EDGE = 2048;

export type CapturedPage = { key: string; uri: string };

// Long edge at most 2048 px, JPEG at 0.8. Re-encoding also drops the photo's metadata (EXIF,
// including any location).
export async function preparePage(uri: string): Promise<ArrayBuffer> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const scale = Math.min(1, LONG_EDGE / Math.max(original.width, original.height));
  const context = ImageManipulator.manipulate(original);
  if (scale < 1) {
    if (original.width >= original.height) context.resize({ width: Math.round(original.width * scale) });
    else context.resize({ height: Math.round(original.height * scale) });
  }
  const image = await context.renderAsync();
  try {
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
    if (!saved.base64) throw new Error('The photo could not be encoded');
    return base64ToArrayBuffer(saved.base64);
  } finally {
    image.release();
    original.release();
  }
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// A retried upload finds the photo it already stored.
export function alreadyStored(error: unknown): boolean {
  const e = error as { statusCode?: string | number; status?: number; message?: string };
  return String(e.statusCode ?? e.status ?? '') === '409' || /already exists/i.test(e.message ?? '');
}

// Saving the pages on the phone failed (before any upload); nothing was kept.
export function uploadErrorMessage(): string {
  return 'Couldn’t save your pages. Please try again.';
}
