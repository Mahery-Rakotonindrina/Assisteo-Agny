import { Preferences } from "@capacitor/preferences";
import { AnalysisSchema, normalizeStoredAnalysis, type ScanMode } from "@/lib/ai/schema";
import { pick } from "@/lib/account/pick";
import { mergeTaken } from "@/lib/medication";
import { getSupabase } from "@/lib/supabase";
import type { HistoryEntry } from "@/types/history";
import { isSavingData } from "./dataSaver";
import { historyStore } from "./historyStore";
import { storageQuota } from "./storageQuota";

// Two-way sync of the history between this device and the user's account.
//
// - Local-first: the app always reads and writes IndexedDB; sync runs after.
// - Pull, then push. Pull uses a cursor on server_updated_at (set by the
//   database, so device clocks don't matter for "what changed").
// - Conflicts (same entry edited on two devices): the newer updated_at wins.
// - Deletions travel as tombstones (deleted_at) and are purged once synced.
// - Photos go to the private "scans" bucket: <user id>/<entry id>/{preview,thumbnail}.jpg

export type SyncStatus = { state: "off" | "idle" | "syncing" | "error" | "offline"; lastSyncAt?: number };

type Row = {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  mode: string;
  analysis: unknown;
  meta: RowMeta;
  reminder_at: string | null;
  preview_path: string | null;
  thumbnail_path: string | null;
  chat: HistoryEntry["chat"] | null;
  server_updated_at: string;
};

/**
 * What the user adds to a scan (meals eaten, paper kind…) travels in the meta column with
 * the analysis's own meta: no schema change needed for each new field.
 */
const userFields = ["meals", "paper", "expiresOn", "expense", "favorite", "folder", "reminderRepeat", "ad", "medication", "profileId"] as const satisfies ReadonlyArray<keyof HistoryEntry>;
type UserFields = Pick<HistoryEntry, (typeof userFields)[number]>;
type RowMeta = HistoryEntry["meta"] & Partial<UserFields>;

const toRowMeta = (entry: HistoryEntry): RowMeta => ({ ...entry.meta, ...pick(entry, userFields) });

function fromRowMeta(meta: RowMeta): { meta: HistoryEntry["meta"] } & UserFields {
  const own = { ...meta };
  for (const key of userFields) delete own[key];
  return { meta: own, ...pick(meta, userFields) };
}

const PAGE = 100;
const BUCKET = "scans";

let userId: string | null = null;
let status: SyncStatus = { state: "off" };
let running: Promise<void> | null = null;
let again = false;
let debounce: ReturnType<typeof setTimeout> | undefined;
let unsubscribeHistory: (() => void) | null = null;
const listeners = new Set<() => void>();

function setStatus(next: SyncStatus) {
  status = next;
  listeners.forEach((listener) => listener());
}

const cursorKey = (uid: string) => `sync.cursor.${uid}`;
const time = (iso: string | null) => (iso ? new Date(iso).getTime() : undefined);

/** A data URL as a Blob, decoded here: on the web, the CSP keeps fetch() off data: URLs. */
async function dataUrlToBlob(dataUrl: string) {
  const comma = dataUrl.indexOf(",");
  const head = dataUrl.slice(0, comma);
  const type = /^data:([^;,]+)/.exec(head)?.[1] ?? "application/octet-stream";
  const data = dataUrl.slice(comma + 1);
  if (!head.includes(";base64")) return new Blob([decodeURIComponent(data)], { type });
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type });
}

async function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// ---- Pull ----------------------------------------------------------------------

async function download(paths: string[]) {
  const { data, error } = await (await getSupabase()).storage.from(BUCKET).createSignedUrls(paths, 120);
  if (error || !data) return null;
  return Promise.all(data.map(async (item) => (item.signedUrl ? blobToDataUrl(await (await fetch(item.signedUrl)).blob()) : null)));
}

/** With the data saver on, only the thumbnail (~8x lighter): the full photo comes later. */
async function downloadPhotos(row: Row) {
  if (!row.preview_path || !row.thumbnail_path) return null;
  if (isSavingData()) {
    const [thumbnail] = (await download([row.thumbnail_path])) ?? [];
    return thumbnail ? { preview: thumbnail, thumbnail, previewPending: true } : null;
  }
  const [preview, thumbnail] = (await download([row.preview_path, row.thumbnail_path])) ?? [];
  return preview && thumbnail ? { preview, thumbnail, previewPending: undefined } : null;
}

/** Back on a good connection: the full photos skipped by the data saver, a few at a time. */
async function fillPendingPreviews() {
  if (isSavingData()) return;
  const waiting = (await historyStore.raw()).filter((entry) => entry.previewPending && entry.remote && !entry.deletedAt).slice(0, 10);
  for (const entry of waiting) {
    const [preview] = (await download([entry.remote!.preview])) ?? [];
    const latest = await historyStore.rawGet(entry.id);
    if (!preview || !latest) continue;
    await historyStore.rawPut({ ...latest, preview, previewPending: undefined }, { silent: true });
  }
  if (waiting.length > 0) historyStore.notify();
}

async function applyRemote(row: Row) {
  const local = await historyStore.rawGet(row.id);
  const remoteUpdated = time(row.updated_at) ?? 0;
  const remote = fromRowMeta(row.meta);
  // A newer local edit wins: it will be pushed right after, with the doses
  // ticked on the other device too (the same plan: both kept).
  if (local?.dirty && (local.updatedAt ?? 0) > remoteUpdated) {
    const medication = mergeTaken(local.medication, remote.medication);
    if (medication !== local.medication) await historyStore.rawPut({ ...local, medication }, { silent: true });
    return;
  }

  if (row.deleted_at) {
    if (local) await historyStore.rawDelete(row.id, { silent: true });
    return;
  }

  const analysis = AnalysisSchema.safeParse(normalizeStoredAnalysis(row.analysis));
  if (!analysis.success) return;

  // Photos are immutable: only download them for entries this device lacks.
  const photos =
    local?.preview && local.thumbnail ? { preview: local.preview, thumbnail: local.thumbnail, previewPending: local.previewPending } : await downloadPhotos(row);
  if (!photos) return;

  // The other device's plan, with the doses ticked here that it lacks (then sent back).
  const medication = mergeTaken(remote.medication, local?.medication);
  const ticksToSend = medication !== remote.medication;

  await historyStore.rawPut(
    {
      id: row.id,
      createdAt: time(row.created_at) ?? Date.now(),
      mode: row.mode as ScanMode,
      analysis: analysis.data,
      ...remote,
      medication,
      reminderAt: time(row.reminder_at),
      chat: Array.isArray(row.chat) && row.chat.length > 0 ? row.chat : undefined,
      // Notifications are scheduled per device: keep this device's own one.
      reminderId: local?.reminderId,
      reminderScheduledAt: local?.reminderScheduledAt,
      reminderFiredAt: local?.reminderFiredAt,
      // The answer vote, the pages, the read text and the queue state stay on this device.
      feedback: local?.feedback,
      pages: local?.pages,
      transcript: local?.transcript,
      translations: local?.translations,
      ...photos,
      updatedAt: ticksToSend ? Date.now() : remoteUpdated,
      // A pending remote shrink (see photoStorage) must survive this pull; so must ticks only made here.
      dirty: Boolean(local?.compactRemote) || ticksToSend,
      compactRemote: local?.compactRemote,
      remote: { preview: row.preview_path!, thumbnail: row.thumbnail_path! },
    },
    { silent: true },
  );
}

async function pull(uid: string) {
  const stored = await Preferences.get({ key: cursorKey(uid) });
  let cursor = stored.value ?? "1970-01-01T00:00:00Z";
  for (;;) {
    const { data, error } = await (await getSupabase())
      .from("analyses")
      .select("*")
      .gt("server_updated_at", cursor)
      .order("server_updated_at", { ascending: true })
      .limit(PAGE);
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    for (const row of rows) await applyRemote(row);
    if (rows.length > 0) {
      cursor = rows[rows.length - 1].server_updated_at;
      await Preferences.set({ key: cursorKey(uid), value: cursor });
      historyStore.notify();
    }
    if (rows.length < PAGE) break;
  }
}

// ---- Push ----------------------------------------------------------------------

async function pushEntry(uid: string, entry: HistoryEntry) {
  const db = await getSupabase();

  if (entry.deletedAt) {
    const { error } = await db.from("analyses").upsert({
      user_id: uid,
      id: entry.id,
      created_at: new Date(entry.createdAt).toISOString(),
      updated_at: new Date(entry.updatedAt ?? Date.now()).toISOString(),
      deleted_at: new Date(entry.deletedAt).toISOString(),
      mode: entry.mode,
      analysis: entry.analysis,
      meta: toRowMeta(entry),
      preview_path: null,
      thumbnail_path: null,
    });
    if (error) throw error;
    if (entry.remote) await db.storage.from(BUCKET).remove([entry.remote.preview, entry.remote.thumbnail]);
    await historyStore.rawDelete(entry.id, { silent: true });
    return;
  }

  let remote = entry.remote;
  if (remote && entry.compactRemote) {
    // Old scan whose preview was reduced on this device: shrink the account's copy too.
    const { error } = await db.storage
      .from(BUCKET)
      .upload(remote.preview, await dataUrlToBlob(entry.thumbnail), { contentType: "image/jpeg", upsert: true });
    if (error) throw error;
    // A smaller photo frees space: uploads may be tried again.
    storageQuota.accepted();
  }
  // Storage refused a photo already (full): not sent again until the app is reopened or space is freed (a data cost for nothing).
  if (!remote && storageQuota.isFull()) return;
  if (!remote) {
    const folder = `${uid}/${entry.id}`;
    remote = { preview: `${folder}/preview.jpg`, thumbnail: `${folder}/thumbnail.jpg` };
    const uploads = await Promise.all([
      db.storage.from(BUCKET).upload(remote.preview, await dataUrlToBlob(entry.preview), { contentType: "image/jpeg", upsert: true }),
      db.storage.from(BUCKET).upload(remote.thumbnail, await dataUrlToBlob(entry.thumbnail), { contentType: "image/jpeg", upsert: true }),
    ]);
    const failed = uploads.find((upload) => upload.error);
    if (failed?.error) {
      // The account's storage is full (or the file too big): the scan stays on this device, still to send, and the others go on.
      if (storageQuota.refused(failed.error)) return;
      throw failed.error;
    }
    storageQuota.accepted();
  }

  const { error } = await db.from("analyses").upsert({
    user_id: uid,
    id: entry.id,
    created_at: new Date(entry.createdAt).toISOString(),
    updated_at: new Date(entry.updatedAt ?? entry.createdAt).toISOString(),
    deleted_at: null,
    mode: entry.mode,
    analysis: entry.analysis,
    meta: toRowMeta(entry),
    reminder_at: entry.reminderAt ? new Date(entry.reminderAt).toISOString() : null,
    chat: entry.chat ?? [],
    preview_path: remote.preview,
    thumbnail_path: remote.thumbnail,
  });
  if (error) throw error;

  // Only clear the flag if nothing changed locally while uploading.
  const latest = await historyStore.rawGet(entry.id);
  if (latest && (latest.updatedAt ?? 0) === (entry.updatedAt ?? 0)) {
    await historyStore.rawPut({ ...latest, dirty: false, remote, compactRemote: undefined }, { silent: true });
  } else if (latest) {
    await historyStore.rawPut({ ...latest, remote, compactRemote: undefined }, { silent: true });
  }
}

async function push(uid: string) {
  // Entries saved before accounts existed have no flag: they count as dirty,
  // which is how a first sign-in imports the device's history.
  const pending = (await historyStore.raw()).filter((entry) => entry.dirty !== false);
  for (const entry of pending) await pushEntry(uid, entry);
  if (pending.length > 0) historyStore.notify();
}

// ---- Orchestration ----------------------------------------------------------------

async function runOnce() {
  const uid = userId;
  if (!uid) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setStatus({ ...status, state: "offline" });
    return;
  }
  setStatus({ ...status, state: "syncing" });
  try {
    await pull(uid);
    await push(uid);
    await fillPendingPreviews();
    if (userId === uid) setStatus({ state: "idle", lastSyncAt: Date.now() });
  } catch (error) {
    console.warn("[sync]", error instanceof Error ? error.message : error);
    if (userId === uid) setStatus({ ...status, state: "error" });
  }
}

export const sync = {
  status: () => status,

  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Runs a sync now; concurrent calls are coalesced into one follow-up run. */
  async now() {
    if (!userId) return;
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await runOnce();
      } while (again && userId);
    })().finally(() => {
      running = null;
    });
    return running;
  },

  start(uid: string) {
    if (userId === uid) return;
    userId = uid;
    historyStore.setKeepTombstones(true);
    setStatus({ state: "idle" });
    // Local changes are pushed a moment later, batched.
    unsubscribeHistory = historyStore.subscribe(() => {
      clearTimeout(debounce);
      debounce = setTimeout(() => void sync.now(), 1500);
    });
    void sync.now();
  },

  /** Signing out: stop syncing and forget this account's data on the device. */
  async stop({ wipe }: { wipe: boolean }) {
    const uid = userId;
    userId = null;
    clearTimeout(debounce);
    unsubscribeHistory?.();
    unsubscribeHistory = null;
    await running?.catch(() => undefined);
    historyStore.setKeepTombstones(false);
    storageQuota.reset();
    if (wipe) {
      await historyStore.wipe();
      if (uid) await Preferences.remove({ key: cursorKey(uid) });
    }
    setStatus({ state: "off" });
  },
};
