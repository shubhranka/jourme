import type { SnippetPart } from '@/data/types';

// Same rule as the coach's metrics (supabase/functions/_shared/coach/metrics.ts), which fills
// entries.word_count: runs of letters or digits, so a dash or an emoji isn't a word.
const WORD = /[\p{L}\p{N}]+(?:[’'][\p{L}]+)*/gu;

export function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

// "9,860"
export function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

// Nudge under the average-sentence-length metric.
export function sentenceHint(avgWords: number): string {
  if (avgWords < 12) return 'Try one longer sentence';
  if (avgWords > 22) return 'Try splitting a long one';
  return 'Nicely varied';
}

// "21:30" -> "9:30 PM"
export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// search_entries() marks each match in a snippet with U+E000 … U+E001.
const MATCH_START = '\uE000';
const MATCH_END = '\uE001';

export function snippetParts(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  const push = (text: string, match: boolean) => text && parts.push({ text, match });
  snippet.split(MATCH_START).forEach((chunk, i) => {
    const end = chunk.indexOf(MATCH_END);
    if (i === 0 || end < 0) return push(chunk.replaceAll(MATCH_END, ''), false);
    push(chunk.slice(0, end), true);
    push(chunk.slice(end + 1).replaceAll(MATCH_END, ''), false);
  });
  return parts;
}
