import { reportError } from "./reportError";
import { usersWithFeature } from "./featureUsers";
import { pushLocaleOf, type PushLocale } from "./reminderPush";
import type { supabaseAdmin } from "./supabaseAdmin";

/**
 * The push language of each user, from the rows of their synced settings (`locale`: the language they
 * chose). The plan is only read when someone chose Malagasy; if it can't be read, they get French.
 */
export async function pushLocalesFor(db: ReturnType<typeof supabaseAdmin>, rows: Array<{ user_id: string; locale?: string | null }>, now: number) {
  const wantsMalagasy = rows.filter((row) => row.locale === "mg").map((row) => row.user_id);
  let allowed = new Set<string>();
  if (wantsMalagasy.length > 0) {
    try {
      allowed = await usersWithFeature(db, wantsMalagasy, now, "malagasy");
    } catch (error) {
      await reportError(error, { route: "push-locales" });
    }
  }
  return new Map<string, PushLocale>(rows.map((row) => [row.user_id, pushLocaleOf(row.locale, allowed.has(row.user_id))]));
}
