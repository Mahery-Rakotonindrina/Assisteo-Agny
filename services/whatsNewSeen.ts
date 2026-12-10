import { useCallback, useSyncExternalStore } from "react";

// The "Nouveautés" already seen on this device (ids of lib/whatsNew.ts), kept
// like the closed tips (hooks/useDismissed.ts): in localStorage, in memory in
// private mode. Not synced: each device shows the news once.

export const WHATS_NEW_STORAGE_KEY = "whatsNew.seen";

const listeners = new Set<() => void>();
// Private mode (no storage): remembered until the app closes.
let memory: string[] | null = null;
// The last value read, so the snapshot stays the same array while nothing changed.
let cache: { raw: string | null; ids: string[] | null } = { raw: null, ids: null };

/** The ids seen, null when nothing was ever stored on this device. */
function read(): string[] | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(WHATS_NEW_STORAGE_KEY);
  } catch {
    return memory;
  }
  if (raw === null) return memory;
  if (raw === cache.raw) return cache.ids;
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) ids = parsed.filter((id): id is string => typeof id === "string");
  } catch {
    // A broken value: as if everything was seen would hide new ones; nothing seen instead.
  }
  cache = { raw, ids };
  return ids;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Unknown on the server and at hydration (the card waits). */
const UNKNOWN = "unknown" as const;

/** The ids seen ("unknown" until read, null when nothing stored yet), and how to store them. */
export function useWhatsNewSeen() {
  const seen = useSyncExternalStore<string[] | null | typeof UNKNOWN>(subscribe, read, () => UNKNOWN);
  const save = useCallback((ids: string[]) => {
    memory = ids;
    try {
      localStorage.setItem(WHATS_NEW_STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // Kept in memory only.
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [seen, save] as const;
}
