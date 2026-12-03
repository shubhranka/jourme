// POST /functions/v1/process-entry { entry_id, transcript? }
// Claims the caller's uploaded entry (status → processing), answers 202 at once, then reads the
// pages with the AI model in the background and saves the coaching (→ ready) or the failure
// (→ failed). The app polls the entry until it's ready or failed.
// With `transcript`, the writer has fixed what the model misread in an entry it already read: the
// text is stored and the entry is coached again from it, without the photos. Later retries of
// that entry coach from the stored text too.

import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { withSupabase } from "npm:@supabase/server@1.9.2";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

import { AiError, type AiUsage, type ContentPart, generateJson, PROVIDER_SETTINGS, resolveAiConfig } from "../_shared/ai/index.ts";
import { coachPrompt, type LearnerContext, listenPrompt, textInstruction, userInstruction } from "../_shared/coach/prompt.ts";
import { coachResult, IncompleteReply, listenResult, type StoredCorrection, TOO_MANY_PAGES } from "../_shared/coach/result.ts";
import { COACH_SCHEMA, COACH_TEXT_SCHEMA, type CoachResult, LISTEN_SCHEMA } from "../_shared/coach/schema.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

// AI_PROVIDER picks openrouter (default), groq or gemini, each with a free default model
// (overridable with <PROVIDER>_MODEL). See _shared/ai/config.ts.
const AI = resolveAiConfig((name) => Deno.env.get(name));
if (AI.warning) console.warn(`process-entry: ${AI.warning}`);
const MODEL_LABEL = `${AI.provider}:${AI.model}`;
// The function's wall clock is 150 s on the free plan; leave room to save the result.
const AI_TIMEOUT_MS = 110_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Ten pages of handwriting fit easily; the app's text box has the same limit.
const MAX_TRANSCRIPT_CHARS = 20_000;

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });

    const body = await req.json().catch(() => null);
    const entryId: unknown = body?.entry_id;
    if (typeof entryId !== "string" || !UUID.test(entryId)) {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    let transcript: string | null = null;
    if (body.transcript !== undefined && body.transcript !== null) {
      if (typeof body.transcript !== "string") return Response.json({ error: "bad_request" }, { status: 400 });
      transcript = body.transcript.replace(/\r\n?/g, "\n").trim();
      if (!transcript || transcript.length > MAX_TRANSCRIPT_CHARS) return Response.json({ error: "bad_request" }, { status: 400 });
    }
    const userId = ctx.userClaims!.id;
    const apiKey = AI.apiKey;
    if (!apiKey) {
      console.error(`process-entry: AI_PROVIDER is ${AI.provider} but ${PROVIDER_SETTINGS[AI.provider].keyEnv} is not set`);
      return Response.json({ error: "not_configured" }, { status: 500 });
    }

    const admin = ctx.supabaseAdmin;
    const claim = await admin
      .rpc("coach_claim", { p_user_id: userId, p_entry_id: entryId, p_model: MODEL_LABEL, p_transcript: transcript })
      .single();
    if (claim.error) {
      if (claim.error.message === "daily_limit") return Response.json({ error: "daily_limit" }, { status: 429 });
      if (claim.error.message === "not_ready" || claim.error.message === "no_profile") {
        return Response.json({ error: "not_ready" }, { status: 409 });
      }
      console.error("process-entry: claim failed", claim.error);
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    const { run_id, just_listen, edited_transcript } = claim.data as { run_id: number; just_listen: boolean; edited_transcript: string | null };

    EdgeRuntime.waitUntil(coach(admin, { userId, entryId, runId: run_id, justListen: just_listen, writerText: edited_transcript, apiKey }));
    return Response.json({ status: "processing" }, { status: 202 });
  }),
};

// writerText: the writer's fixed transcript to coach from instead of the photos (never for Just Listen).
type Job = { userId: string; entryId: string; runId: number; justListen: boolean; writerText: string | null; apiKey: string };

async function coach(admin: SupabaseClient, job: Job) {
  try {
    const writerText = job.justListen ? null : job.writerText;
    const [context, parts] = await Promise.all([
      loadLearner(admin, job.userId, job.entryId),
      writerText !== null ? [{ type: "text" as const, text: textInstruction(writerText) }] : loadPageParts(admin, job.entryId),
    ]);
    const call = job.justListen
      ? { system: listenPrompt(context), schema: LISTEN_SCHEMA, schemaName: "just_listen" }
      : writerText !== null
        ? { system: coachPrompt(context, "text"), schema: COACH_TEXT_SCHEMA, schemaName: "coach" }
        : { system: coachPrompt(context, "photos"), schema: COACH_SCHEMA, schemaName: "coach" };

    // One more try if the model's reply comes back empty or incomplete.
    let result: Record<string, unknown> | undefined;
    let usage: AiUsage = {};
    let latencyMs = 0;
    for (let attempt = 1; !result; attempt++) {
      try {
        const res = await generateJson<CoachResult>({
          provider: AI.provider,
          apiKey: job.apiKey,
          model: AI.model,
          parts,
          maxOutputTokens: AI.maxOutputTokens,
          timeoutMs: AI_TIMEOUT_MS,
          ...call,
        });
        ({ usage, latencyMs } = res);
        const label = `${AI.provider}:${res.model ?? AI.model}`;
        result = job.justListen
          ? listenResult(res.data, context, label)
          : await withNoteTags(admin, job, coachResult(res.data, context, label, writerText ?? undefined));
      } catch (err) {
        if (!(err instanceof IncompleteReply) || attempt >= 2) throw err;
        console.warn("process-entry: incomplete reply, trying again", job.entryId, err.message);
      }
    }

    const saved = await admin.rpc("coach_save", {
      p_run_id: job.runId,
      p_entry_id: job.entryId,
      p_result: result,
      p_usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens, cost_usd: usage.costUsd, latency_ms: latencyMs },
    });
    if (saved.error) throw saved.error;
  } catch (err) {
    const reason = err instanceof AiError ? `${err.message} ${err.body ?? ""}` : err instanceof Error ? err.message : JSON.stringify(err);
    console.error("process-entry: coaching failed", job.entryId, reason);
    await admin.rpc("coach_fail", { p_run_id: job.runId, p_entry_id: job.entryId, p_error: reason.slice(0, 1000) });
  }
}

async function loadLearner(admin: SupabaseClient, userId: string, entryId: string): Promise<LearnerContext> {
  // Leaves out this entry's own earlier mistakes, in case it's being coached again.
  const { data, error } = await admin.rpc("coach_context", { p_user_id: userId, p_entry_id: entryId });
  if (error) throw error;
  return {
    name: data.name,
    nativeLanguage: data.native_language,
    learningGoal: data.learning_goal,
    persona: data.persona,
    recurring: data.recurring,
    crutchWords: data.crutch_words,
  };
}

async function loadPageParts(admin: SupabaseClient, entryId: string): Promise<ContentPart[]> {
  const { data, error } = await admin.from("entry_pages").select("storage_path").eq("entry_id", entryId).order("page_index");
  if (error) throw error;
  if (!data.length) throw new Error("The entry has no pages");
  // Some providers take few images per request (Groq: 3). The app explains this reason.
  if (data.length > AI.maxImages) throw new Error(`${TOO_MANY_PAGES}: ${AI.provider} reads at most ${AI.maxImages} pages`);
  const images = await Promise.all(
    data.map(async (p: { storage_path: string }) => {
      const file = await admin.storage.from("pages").download(p.storage_path);
      if (file.error) throw file.error;
      return { type: "image" as const, mimeType: "image/jpeg", data: encodeBase64(new Uint8Array(await file.data.arrayBuffer())) };
    }),
  );
  return [{ type: "text", text: userInstruction(images.length) }, ...images];
}

async function withNoteTags<R extends { corrections: StoredCorrection[] }>(admin: SupabaseClient, job: Job, result: R) {
  const tags = await noteTags(admin, job.userId, job.entryId, result.corrections);
  return { ...result, corrections: result.corrections.map((c, i) => ({ ...c, tag: tags[i] })) };
}

// "New" for a first-ever mistake type, "Seen N× this week" when it keeps coming back, "Seen
// before" otherwise; vocabulary notes go to the vault. Counts come from the database, not the
// model, and leave out this entry's own earlier run.
async function noteTags(admin: SupabaseClient, userId: string, entryId: string, corrections: StoredCorrection[]): Promise<string[]> {
  const slugs = [...new Set(corrections.filter((c) => c.kind === "grammar").map((c) => c.error_type))];
  const history = new Map<string, { total: number; this_week: number }>();
  if (slugs.length) {
    const { data, error } = await admin.rpc("coach_error_history", { p_user_id: userId, p_slugs: slugs, p_entry_id: entryId });
    if (error) throw error;
    for (const row of data) history.set(row.slug, row);
  }
  const inEntry = (slug: string) => corrections.filter((c) => c.kind === "grammar" && c.error_type === slug).length;
  return corrections.map((c) => {
    if (c.kind === "vocab") return "Vocab vault";
    const h = history.get(c.error_type) ?? { total: 0, this_week: 0 };
    if (h.total === 0) return "New";
    const week = h.this_week + inEntry(c.error_type);
    return week >= 2 ? `Seen ${week}× this week` : "Seen before";
  });
}
