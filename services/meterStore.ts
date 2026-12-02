import { clear, createStore, del, get, set, values } from "idb-keyval";
import { cleanMeter, cleanReading, type Meter, type MeterFields, type MeterReading, type MeterRecord, type ReadingFields } from "@/lib/meters";
import { createId } from "./historyStore";
import { removeRecords } from "./storeRemoval";
import { forgetSyncCursor } from "./syncCursor";

// "Mes compteurs": the meters and their readings, one record each. Local-first
// like the shop; synced with the account (services/meterSync.ts, table
// "utility_meters"). The logic lives in lib/meters.ts.

export type { MeterRecord } from "@/lib/meters";

export const METER_TABLE = "utility_meters";

let store: ReturnType<typeof createStore> | null = null;
const db = () => (store ??= createStore("assisteo-meters", "meters"));

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

// Signed in, deletions are kept until synced so they reach the other devices.
let keepTombstones = false;

async function write(record: MeterRecord) {
  await set(record.id, { ...record, updatedAt: Date.now(), dirty: true }, db());
  notify();
}

async function live<T extends MeterRecord>(id: string | undefined, kind: T["kind"]): Promise<T | undefined> {
  if (!id) return undefined;
  const record = await get<MeterRecord>(id, db());
  return record && !record.deletedAt && record.kind === kind ? (record as T) : undefined;
}

async function removeOne(record: MeterRecord) {
  if (keepTombstones) await set(record.id, { ...record, deletedAt: Date.now(), updatedAt: Date.now(), dirty: true }, db());
  else await del(record.id, db());
}

export const meterStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  async list(): Promise<MeterRecord[]> {
    return (await values<MeterRecord>(db())).filter((record) => !record.deletedAt);
  },

  /** A meter, new (no id) or changed; `newId` names a new one (the meter of a scan, lib/meters.ts scanMeterId). */
  async saveMeter(fields: MeterFields, fallbackName: string, id?: string, newId?: string): Promise<Meter> {
    const now = Date.now();
    const existing = await live<Meter>(id ?? newId, "meter");
    const meter: Meter = { kind: "meter", id: existing?.id ?? newId ?? createId(), createdAt: existing?.createdAt ?? now, updatedAt: now, ...cleanMeter(fields, fallbackName) };
    await write(meter);
    return meter;
  },

  /** A reading, new (no id) or changed; null when its index or date is unusable. `newId` names a new one (the reading of a scan, scanReadingId). */
  async saveReading(fields: ReadingFields, id?: string, newId?: string): Promise<MeterReading | null> {
    const clean = cleanReading(fields);
    if (!clean) return null;
    const now = Date.now();
    const existing = await live<MeterReading>(id ?? newId, "reading");
    const reading: MeterReading = { kind: "reading", id: existing?.id ?? newId ?? createId(), createdAt: existing?.createdAt ?? now, updatedAt: now, ...clean };
    await write(reading);
    return reading;
  },

  async removeReading(id: string) {
    const record = await live<MeterReading>(id, "reading");
    if (!record) return;
    await removeOne(record);
    notify();
  },

  /** A meter and all its readings. */
  async removeMeter(id: string) {
    const all = await values<MeterRecord>(db());
    for (const record of all) {
      if (record.deletedAt) continue;
      if (record.id === id || (record.kind === "reading" && record.meterId === id)) await removeOne(record);
    }
    notify();
  },

  /** Every meter and reading (synced like any removal). */
  async removeAll() {
    await removeRecords(db(), (await values<MeterRecord>(db())).filter((record) => !record.deletedAt), keepTombstones);
    notify();
  },

  // ---- For the sync engine -----------------------------------------------------

  setKeepTombstones(value: boolean) {
    keepTombstones = value;
  },
  raw: () => values<MeterRecord>(db()),
  rawGet: (id: string) => get<MeterRecord>(id, db()),
  async rawPut(record: MeterRecord) {
    await set(record.id, record, db());
  },
  async rawDelete(id: string) {
    await del(id, db());
  },
  notify,
  /** Signing out or deleting the account. */
  async wipe() {
    await clear(db());
    // The next sync reads everything again.
    forgetSyncCursor(METER_TABLE);
    notify();
  },
};
