import { SecureStorage } from "@aparajita/capacitor-secure-storage";
import type { SupabaseClient } from "@supabase/supabase-js";

// Browser/app-side Supabase client. The session (refresh token included) is
// kept in the phone's secure storage; on the web it falls back to localStorage.
// supabase-js is a big download: it is only fetched when it is needed (a
// stored session, a sign-in that starts, a sync), never for a visitor who has
// no account on this device.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/** False until the Supabase integration is configured for this build. */
export const accountsAvailable = Boolean(url && anonKey);

/** Where supabase-js keeps the session (the same key since the first version of accounts). */
export const AUTH_STORAGE_KEY = "assisteo-auth";

const secureStorage = {
  getItem: (key: string) => SecureStorage.getItem(key).catch(() => null),
  setItem: (key: string, value: string) => SecureStorage.setItem(key, value).catch(() => undefined),
  removeItem: (key: string) => SecureStorage.removeItem(key).catch(() => undefined),
};

let client: SupabaseClient | null = null;
let loading: Promise<SupabaseClient> | null = null;
const loadedListeners = new Set<(client: SupabaseClient) => void>();
// Read once: without a stored session, only this client can create one (it is then loaded).
let storedSession: Promise<boolean> | null = null;

/** The one Supabase client, loaded on first use (concurrent callers share it). */
export function getSupabase(): Promise<SupabaseClient> {
  if (!url || !anonKey) return Promise.reject(new Error("Accounts are not configured for this build."));
  if (client) return Promise.resolve(client);
  loading ??= import("@supabase/supabase-js")
    .then(({ createClient }) => {
      client ??= createClient(url, anonKey, {
        auth: {
          storage: secureStorage,
          storageKey: AUTH_STORAGE_KEY,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          // "Continuer avec Google" comes back with a code to exchange (services/googleSignIn.ts); the e-mail codes are unchanged.
          flowType: "pkce",
        },
      });
      for (const listener of loadedListeners) listener(client);
      return client;
    })
    .catch((error: unknown) => {
      // A failed download (offline) is tried again on the next call.
      loading = null;
      throw error;
    });
  return loading;
}

/** The client if it is already loaded; never loads it. */
export function loadedSupabase() {
  return client;
}

/** Called once the client exists (now if it already does). Returns the unsubscribe. */
export function onSupabaseLoaded(listener: (client: SupabaseClient) => void) {
  if (client) {
    listener(client);
    return () => undefined;
  }
  loadedListeners.add(listener);
  return () => void loadedListeners.delete(listener);
}

/** Whether this device keeps (or, client loaded, may keep) a session, read from the storage without loading supabase-js. */
export function hasStoredSession(): Promise<boolean> {
  if (!accountsAvailable) return Promise.resolve(false);
  if (client) return Promise.resolve(true);
  storedSession ??= secureStorage.getItem(AUTH_STORAGE_KEY).then((value) => Boolean(value));
  return storedSession;
}

/** Removes the stored session without supabase-js (a sign-out while it cannot be downloaded). */
export async function forgetStoredSession() {
  await secureStorage.removeItem(AUTH_STORAGE_KEY);
  storedSession = null;
}

/** The client when this device has (or may have) a session; null for a visitor without one, who never downloads it. */
export async function supabaseIfSignedIn(): Promise<SupabaseClient | null> {
  if (client) return client;
  return (await hasStoredSession()) ? getSupabase() : null;
}
