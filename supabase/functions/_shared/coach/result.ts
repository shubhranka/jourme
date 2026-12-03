// Turns the model's reply into what coach_save stores. The model is asked for strict JSON, but
// free models drift (and Groq with images only promises JSON, not the schema's shape), so keep
// only what fits. Shared by process-entry and scripts/eval-coach.ts; runtime-agnostic.

import { type AlignedCorrection, alignCorrections } from "./align.ts";
import { computeMetrics, CRUTCH_WORDS } from "./metrics.ts";
import type { LearnerContext } from "./prompt.ts";
import type { CoachResult, ListenResult, ModelCorrection } from "./schema.ts";
import { nativeScore, SCORE_VERSION } from "./score.ts";
import { ERROR_TYPE_SLUGS, type ErrorType, MOODS } from "./taxonomy.ts";

// coach_error starts with one of these when the writer can act on the failure; the app explains them.
export const NO_HANDWRITING = "no_handwriting";
export const TOO_MANY_PAGES = "too_many_pages";

// A reply worth one more try (empty or incomplete), as opposed to a real answer like "no handwriting".
export class IncompleteReply extends Error {}

// Painful entries get a calm reply whatever the persona. The prompt says so, but models still
// cheer now and then ("…truly beautiful!"), so exclamation marks become full stops.
export function calmReply(reply: string): string {
  return reply.replace(/([?.])?!+/g, (_, before: string | undefined) => before ?? ".");
}

// Models sometimes run the rest of their answer into the reply ("…in just one day.
// corrections=[{original: …", seen with Qwen on Groq). Keep what comes before such a spill, and
// at most `maxSentences` sentences.
const SPILL = /\s*(?:[{[]|\b(?:corrections|original|replacement|note_title|note_body|native_version|error_type)\s*[=:])/i;
const SENTENCE = /[^.!?]+(?:[.!?]+["'”’)]*|$)/g;

export function replySentences(text: string): string[] {
  return (text.match(SENTENCE) ?? []).map((s) => s.trim()).filter(Boolean);
}

export function cleanReply(reply: string, maxSentences: number): string {
  const cut = reply.search(SPILL);
  const text = (cut >= 0 ? reply.slice(0, cut) : reply).trim();
  return (text.match(SENTENCE) ?? []).slice(0, maxSentences).join("").trim();
}

// The coach's reply is 2 sentences; Just Listen's 3 or 4.
export const REPLY_SENTENCES = { coach: 2, listen: 4 } as const;

// writerText: the writer typed out the page themselves (fixing what the model misread), so the
// model was given that text instead of the photos and returned no transcript of its own.
export function readingFields(data: Partial<ListenResult>, { writerText, maxSentences }: { writerText?: string; maxSentences: number }) {
  let transcript: string;
  let uncertain: string[];
  if (writerText !== undefined) {
    transcript = writerText;
    uncertain = [];
  } else {
    if (data?.handwritten === false) throw new Error(`${NO_HANDWRITING}: the model saw no handwriting`);
    if (typeof data?.transcript !== "string" || !data.transcript.trim()) {
      // Asked about handwriting and said yes (or didn't say), yet nothing transcribed: try again;
      // a second empty reply is treated as no handwriting.
      throw new IncompleteReply(`${NO_HANDWRITING}: the model returned no transcript`);
    }
    transcript = data.transcript.trim();
    uncertain = Array.isArray(data.uncertain_words) ? data.uncertain_words.filter((w) => typeof w === "string") : [];
  }
  const heavy = data.heavy === true;
  const safety = data.safety_flag === true;
  const reply = requireReply(typeof data.coach_reply === "string" ? cleanReply(data.coach_reply, maxSentences) : data.coach_reply);
  return {
    transcript,
    uncertain_words: uncertain,
    mood: data.mood && MOODS.includes(data.mood) ? data.mood : "calm",
    heavy,
    safety_flag: safety,
    coach_reply: heavy || safety ? calmReply(reply) : reply,
  };
}

function requireReply(reply: unknown): string {
  if (typeof reply !== "string" || !reply.trim()) throw new IncompleteReply("The model returned no reply");
  return reply.trim();
}

export function knownType(t: unknown): ErrorType {
  return typeof t === "string" && (ERROR_TYPE_SLUGS as string[]).includes(t) ? (t as ErrorType) : "other";
}

export function listenResult(data: ListenResult, learner: LearnerContext, coachModel: string) {
  const reading = readingFields(data, { maxSentences: REPLY_SENTENCES.listen });
  return {
    ...reading,
    coach_persona: learner.persona,
    word_count: computeMetrics(reading.transcript).wordCount,
    coach_model: coachModel,
  };
}

// A stored correction; process-entry adds its note tag from the writer's history.
export type StoredCorrection = AlignedCorrection;

export function coachResult(data: Partial<CoachResult>, learner: LearnerContext, coachModel: string, writerText?: string) {
  const reading = readingFields(data, { writerText, maxSentences: REPLY_SENTENCES.coach });
  const metrics = computeMetrics(reading.transcript);
  const corrections: ModelCorrection[] = (Array.isArray(data.corrections) ? data.corrections : [])
    .filter((c) => c && (c.kind === "grammar" || c.kind === "vocab") && typeof c.original === "string" && typeof c.replacement === "string")
    .map((c) => ({
      ...c,
      error_type: knownType(c.error_type),
      note_title: String(c.note_title ?? "").trim(),
      note_body: String(c.note_body ?? "").trim(),
    }));
  const { aligned } = alignCorrections(reading.transcript, corrections, reading.uncertain_words);
  const stored: StoredCorrection[] = aligned.map((c) => ({
    kind: c.kind,
    start: c.start,
    end: c.end,
    original: c.original,
    replacement: c.replacement.trim(),
    error_type: knownType(c.error_type),
    note_title: c.note_title.trim(),
    note_body: c.note_body.trim(),
  }));
  const grammar = stored.filter((c) => c.kind === "grammar");

  const vocabFor = (word: string) =>
    stored.filter((c) => c.kind === "vocab" && c.original.toLowerCase().includes(word)).map((c) => c.replacement);

  return {
    ...reading,
    coach_persona: learner.persona,
    native_version: typeof data.native_version === "string" ? data.native_version.trim() : null,
    corrections: stored,
    native_score: nativeScore(Number(data.fluency) || 0, grammar.length, metrics).total,
    score_version: SCORE_VERSION,
    avg_sentence_len: metrics.avgSentenceLength,
    word_count: metrics.wordCount,
    correct_patterns: (Array.isArray(data.correct_patterns) ? data.correct_patterns : []).filter((t) => ERROR_TYPE_SLUGS.includes(t)),
    coach_model: coachModel,
    mistakes: grammar.map((c) => ({ error_type: c.error_type, original: c.original, corrected: c.replacement })),
    crutch: metrics.crutch.map(({ word, count }) => ({
      word,
      count,
      alternatives: [...new Set([...vocabFor(word), ...CRUTCH_WORDS[word]])].slice(0, 3),
    })),
  };
}
