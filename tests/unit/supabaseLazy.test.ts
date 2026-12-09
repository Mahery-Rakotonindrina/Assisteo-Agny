import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// lib/supabase.ts: supabase-js is only downloaded when it is needed, once.
const storage = new Map<string, string>();
const created: unknown[] = [];
const authListeners: Array<(event: string, session: unknown) => void> = [];
let session: unknown = null;

vi.mock("@aparajita/capacitor-secure-storage", () => ({
  SecureStorage: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value),
    removeItem: async (key: string) => void storage.delete(key),
  },
}));

const createClient = vi.fn((_url: string, _key: string, options: unknown) => {
  const client = {
    options,
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        authListeners.push(listener);
        return { data: { subscription: { unsubscribe: () => authListeners.splice(authListeners.indexOf(listener), 1) } } };
      },
      signOut: vi.fn(async () => ({ error: null })),
      signInWithOtp: async () => ({ error: null }),
    },
  };
  created.push(client);
  return client;
});
vi.mock("@supabase/supabase-js", () => ({ createClient }));

async function load() {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  return { lib: await import("@/lib/supabase"), account: await import("@/services/account") };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  storage.clear();
  created.length = 0;
  authListeners.length = 0;
  session = null;
  createClient.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("lazy Supabase client", () => {
  it("creates one client, even for simultaneous callers", async () => {
    const { lib } = await load();
    expect(lib.loadedSupabase()).toBeNull();
    const [a, b, c] = await Promise.all([lib.getSupabase(), lib.getSupabase(), lib.getSupabase()]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(await lib.getSupabase()).toBe(a);
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(lib.loadedSupabase()).toBe(a);
    // Same session key and PKCE as before.
    expect(created[0]).toMatchObject({ options: { auth: { storageKey: "assisteo-auth", flowType: "pkce", persistSession: true, autoRefreshToken: true } } });
  });

  it("never loads supabase-js for a visitor without a stored session", async () => {
    const { lib, account } = await load();
    expect(await lib.hasStoredSession()).toBe(false);
    expect(await lib.supabaseIfSignedIn()).toBeNull();
    expect(await account.getSession()).toBeNull();
    expect(await account.authHeaders()).toEqual({});
    await account.signOutAccount();
    const seen: unknown[] = [];
    const stop = account.onSessionChange((value) => seen.push(value));
    await flush();
    expect(seen).toEqual([null]);
    expect(createClient).not.toHaveBeenCalled();
    stop();
  });

  it("loads it for a stored session and reports that session", async () => {
    storage.set("assisteo-auth", "{}");
    session = { access_token: "token", user: { id: "u1" } };
    const { account } = await load();
    const seen: unknown[] = [];
    const stop = account.onSessionChange((value) => seen.push(value));
    await flush();
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(seen).toContainEqual(session);
    expect(authListeners).toHaveLength(1);
    expect(await account.authHeaders()).toEqual({ Authorization: "Bearer token" });
    stop();
    expect(authListeners).toHaveLength(0);
  });

  it("starts listening once a sign-in loads the client", async () => {
    const { account } = await load();
    const seen: unknown[] = [];
    const stop = account.onSessionChange((value) => seen.push(value));
    await flush();
    expect(createClient).not.toHaveBeenCalled();
    expect(await account.sendSignInCode("a@b.mg")).toBeNull();
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(authListeners).toHaveLength(1);
    // The code is verified: the client announces the new session.
    const signedIn = { access_token: "t", user: { id: "u2" } };
    authListeners[0]("SIGNED_IN", signedIn);
    expect(seen.at(-1)).toBe(signedIn);
    stop();
  });

  it("answers a network error when supabase-js cannot be downloaded", async () => {
    const { account } = await load();
    const fail = () => {
      throw new Error("Failed to fetch dynamically imported module");
    };
    // Send, verify, sign out: three downloads that fail.
    createClient.mockImplementationOnce(fail).mockImplementationOnce(fail).mockImplementationOnce(fail);
    await expect(account.sendSignInCode("a@b.mg")).resolves.toBe("network");
      await expect(account.verifySignInCode("a@b.mg", "123456")).resolves.toBe("network");
      // A sign-out still ends the session kept on this device.
      storage.set("assisteo-auth", "{}");
      await expect(account.signOutAccount()).resolves.toBeUndefined();
      expect(storage.has("assisteo-auth")).toBe(false);
    expect(createClient).toHaveBeenCalledTimes(3);
  });

  it("tries the download again after a failure", async () => {
    const { lib } = await load();
    createClient.mockImplementationOnce(() => {
      throw new Error("offline");
    });
    await expect(lib.getSupabase()).rejects.toThrow("offline");
    expect(lib.loadedSupabase()).toBeNull();
    await expect(lib.getSupabase()).resolves.toBeTruthy();
  });
});
