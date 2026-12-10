import type { Session } from "@supabase/supabase-js";
import { accountsAvailable, forgetStoredSession, getSupabase, onSupabaseLoaded, supabaseIfSignedIn } from "@/lib/supabase";
import { httpClient } from "./httpClient";

// Passwordless sign-in: the user receives a one-time code by e-mail and types
// it in the app. Works the same on the web and in the Capacitor app (no
// redirect back into the app is needed, unlike magic links).

export type SignInError = "invalid_email" | "rate_limited" | "invalid_code" | "expired_code" | "network" | "unavailable";

function toError(message: string | undefined, status?: number): SignInError {
  const text = (message ?? "").toLowerCase();
  if (status === 429 || text.includes("rate limit") || text.includes("security purposes")) return "rate_limited";
  if (text.includes("expired")) return "expired_code";
  if (text.includes("token") || text.includes("otp") || text.includes("invalid")) return "invalid_code";
  if (text.includes("email")) return "invalid_email";
  if (text.includes("fetch") || text.includes("network")) return "network";
  return "unavailable";
}

/** `create: false`: only for an existing account (the code asked before deleting it). */
export async function sendSignInCode(email: string, { create = true }: { create?: boolean } = {}): Promise<SignInError | null> {
  if (!accountsAvailable) return "unavailable";
  // supabase-js could not be downloaded (offline on the site): the same answer as a failed request.
  const db = await getSupabase().catch(() => null);
  if (!db) return "network";
  const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: create } });
  return error ? toError(error.message, error.status) : null;
}

export async function verifySignInCode(email: string, code: string): Promise<SignInError | null> {
  if (!accountsAvailable) return "unavailable";
  const db = await getSupabase().catch(() => null);
  if (!db) return "network";
  const { error } = await db.auth.verifyOtp({ email, token: code, type: "email" });
  return error ? (toError(error.message, error.status) === "invalid_email" ? "invalid_code" : toError(error.message, error.status)) : null;
}

export async function getSession(): Promise<Session | null> {
  if (!accountsAvailable) return null;
  // No session kept on this device: answered without downloading supabase-js.
  const db = await supabaseIfSignedIn();
  if (!db) return null;
  const { data } = await db.auth.getSession();
  return data.session;
}

/** Calls back with the current session now and on every sign-in, refresh and sign-out. */
export function onSessionChange(listener: (session: Session | null) => void) {
  if (!accountsAvailable) {
    listener(null);
    return () => undefined;
  }
  let stopped = false;
  let unsubscribe = () => undefined as void;
  // A stored session loads the client right away (after the first paint: this runs in an effect); without one, the
  // client is only loaded by a sign-in that starts, and this listens from that moment on.
  const read = () =>
    void getSession().then(
      (session) => {
        if (!stopped) listener(session);
      },
      // supabase-js could not be downloaded (a new site version, offline): still "being read", tried again once online.
      () => {
        if (!stopped) window.addEventListener("online", read, { once: true });
      },
    );
  read();
  const stopWaiting = onSupabaseLoaded((db) => {
    if (stopped) return;
    const { data } = db.auth.onAuthStateChange((_event, session) => listener(session));
    unsubscribe = () => data.subscription.unsubscribe();
  });
  return () => {
    stopped = true;
    stopWaiting();
    unsubscribe();
    if (typeof window !== "undefined") window.removeEventListener("online", read);
  };
}

export async function signOutAccount() {
  if (!accountsAvailable) return;
  // "local" ends this device's session only, not the user's other devices.
  const db = await supabaseIfSignedIn().catch(() => null);
  // supabase-js could not be downloaded: forgetting the stored session is what a local sign-out does.
  if (db) await db.auth.signOut({ scope: "local" });
  else await forgetStoredSession();
}

/** Authorization header for our own API routes, or none when signed out. */
export async function authHeaders(): Promise<Record<string, string>> {
  const session = await getSession();
  return session ? { Authorization: `Bearer ${session.access_token}` } : {};
}

/** Deletes the account and everything it holds on the server. Irreversible. */
export async function deleteAccountOnServer() {
  await httpClient.delete<void>("/api/account", { headers: await authHeaders() });
}
