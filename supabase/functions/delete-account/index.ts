// POST /functions/v1/delete-account
// Deletes the caller's account and everything in it, for good:
//   1. their page photos, through the Storage API (SQL may not delete storage objects);
//   2. the auth user, which cascades to every table holding their data (see the migration
//      20261211164511_delete_account.sql);
//   3. the photos once more, in case an upload landed between 1 and 2. Nothing can be added after
//      2: the storage policy needs the entry row, which is gone.
// Safe to repeat: a retry after a partial failure carries on, and a user who is already gone
// counts as deleted. Logs no ids or paths, only what failed.

import { withSupabase } from "npm:@supabase/server@1.9.2";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "pages";
const BATCH = 1000;
// 100,000 photos at most; a journal has a few per entry, and a retry picks up any rest.
const MAX_BATCHES = 100;

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
    const userId = ctx.userClaims!.id;
    const admin = ctx.supabaseAdmin;

    try {
      await removePhotos(admin, userId);
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error && error.status !== 404) throw new Error(`delete user: ${error.status} ${error.code ?? error.message}`);
      await removePhotos(admin, userId);
    } catch (e) {
      console.error("delete-account: failed", e instanceof Error ? e.message : e);
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    return Response.json({ deleted: true });
  }),
};

async function removePhotos(admin: SupabaseClient, userId: string): Promise<void> {
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data, error } = await admin.rpc("account_photo_paths", { p_user_id: userId, p_limit: BATCH });
    if (error) throw new Error(`list photos: ${error.code ?? error.message}`);
    const paths = (data ?? []) as string[];
    if (paths.length === 0) return;
    const removed = await admin.storage.from(BUCKET).remove(paths);
    if (removed.error) throw new Error(`remove photos: ${removed.error.message}`);
    // Nothing removed means something's wrong; stop rather than ask for the same batch forever.
    if ((removed.data ?? []).length === 0) throw new Error("remove photos: none removed");
  }
  throw new Error("remove photos: too many");
}
