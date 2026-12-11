// POST /functions/v1/send-nudges, called every 15 minutes by pg_cron (public.invoke_send_nudges)
// with a secret API key in the apikey header; the app never calls it.
//   1. Claims everyone due for tonight's nudge (nudge_claim), sends each their prompt through
//      Expo's push service, and records Expo's answer (nudge_record).
//   2. Reads the receipts of nudges sent 15+ minutes ago (nudge_record_receipts).
// Phones that no longer have the app (DeviceNotRegistered) lose their token in both steps.
//
// Optional secrets: EXPO_ACCESS_TOKEN (if the Expo project has enhanced push security on) and
// EXPO_PUSH_URL (local testing against a stand-in for Expo's service).

import { withSupabase } from "npm:@supabase/server@1.9.2";

import { cleanEnv } from "../_shared/env.ts";
import { fetchReceipts, nudgeMessage, type PushOptions, sendPush } from "../_shared/push/expo.ts";

const PUSH: PushOptions = {
  sendUrl: cleanEnv(Deno.env.get("EXPO_PUSH_URL")),
  accessToken: cleanEnv(Deno.env.get("EXPO_ACCESS_TOKEN")),
};

type Due = { user_id: string; local_date: string; token: string; prompt: string | null; expires_at: string };

export default {
  fetch: withSupabase({ auth: "secret:*" }, async (req, ctx) => {
    if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
    const admin = ctx.supabaseAdmin;

    // 1. Tonight's nudges ------------------------------------------------------------------
    const claim = await admin.rpc("nudge_claim");
    if (claim.error) {
      console.error("send-nudges: claim failed", claim.error);
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    const due = (claim.data ?? []) as Due[];
    const errors: Record<string, number> = {};
    let sent = 0;
    if (due.length > 0) {
      const results = await sendPush(
        due.map((d) => nudgeMessage({ token: d.token, prompt: d.prompt, expiresAt: d.expires_at })),
        PUSH,
      );
      for (const r of results) {
        if (r.ticketId) sent++;
        else errors[r.error] = (errors[r.error] ?? 0) + 1;
      }
      const record = await admin.rpc("nudge_record", {
        p_results: due.map((d, i) => ({
          user_id: d.user_id,
          local_date: d.local_date,
          ticket_id: results[i].ticketId ?? null,
          error: results[i].error ?? null,
        })),
      });
      // The rows stay "sending", so nobody gets a second nudge tonight.
      if (record.error) console.error("send-nudges: couldn't record results", record.error);
    }

    // 2. Receipts of earlier nudges ----------------------------------------------------------
    const receipts = { checked: 0, delivered: 0, failed: 0 };
    const pending = await admin.rpc("nudge_receipts_due");
    if (pending.error) {
      console.error("send-nudges: couldn't list receipts", pending.error);
    } else {
      const ids = ((pending.data ?? []) as { ticket_id: string }[]).map((r) => r.ticket_id);
      if (ids.length > 0) {
        const found = await fetchReceipts(ids, PUSH);
        for (const error of found.values()) {
          receipts.checked++;
          if (error === null) receipts.delivered++;
          else {
            receipts.failed++;
            errors[`receipt:${error}`] = (errors[`receipt:${error}`] ?? 0) + 1;
          }
        }
        if (found.size > 0) {
          const saved = await admin.rpc("nudge_record_receipts", {
            p_receipts: [...found].map(([ticket_id, error]) => ({ ticket_id, error })),
          });
          if (saved.error) console.error("send-nudges: couldn't record receipts", saved.error);
        }
      }
    }

    // Counts and error codes only: no tokens, prompts or user ids in the logs.
    const summary = { due: due.length, sent, failed: due.length - sent, receipts, errors };
    if (due.length > 0 || receipts.checked > 0) console.log("send-nudges", JSON.stringify(summary));
    return Response.json(summary);
  }),
};
