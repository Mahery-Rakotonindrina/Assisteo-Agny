import { createStore, keys } from "idb-keyval";
import { copiedState, parseBackupState, snoozedState, type BackupReminderState } from "@/lib/backupReminder";
import { EXPORT_DATABASES, type CopyFile, type ExportDatabase } from "@/lib/dataExport";

// The dates behind the "copie de tes données" card of the home screen
// (lib/backupReminder.ts), kept in localStorage: read once mounted, shared
// between the card and the copy in Réglages.

export const BACKUP_REMINDER_STORAGE_KEY = "backup-reminder.v1";

const listeners = new Set<() => void>();
// Private mode (no storage): remembered until the app closes.
let memory: string | null = null;

export function readBackupRaw(): string | null {
  try {
    return localStorage.getItem(BACKUP_REMINDER_STORAGE_KEY) ?? memory;
  } catch {
    return memory;
  }
}

export const subscribeBackup = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function writeBackup(state: BackupReminderState) {
  const raw = JSON.stringify(state);
  memory = raw;
  try {
    localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, raw);
  } catch {
    // Kept in memory only.
  }
  listeners.forEach((listener) => listener());
}

const current = () => parseBackupState(readBackupRaw());

/** The ZIP was made (Réglages or the home card): the 30 days start again. */
export const markDataCopied = (now: number) => writeBackup(copiedState(current(), now));

/** "Plus tard": hidden for 30 days. */
export const snoozeBackupReminder = (now: number) => writeBackup(snoozedState(current(), now));

/** First look at this device: the clock starts now (only once). */
export function startBackupClock(now: number) {
  const state = current();
  if (state.since === null && state.lastCopyAt === null) writeBackup({ ...state, since: now });
}

/** Files of the copy that are not the person's data (settings, account, household bookkeeping). */
const notData: CopyFile[] = ["reglages", "compte", "foyer"];

/** Whether the device holds something worth a copy: any scan, parcel, list, expense… (keys only, no photo is read). */
export async function hasKeptData() {
  const stores = (Object.entries(EXPORT_DATABASES) as Array<[ExportDatabase, (typeof EXPORT_DATABASES)[ExportDatabase]]>).filter(
    ([, { file }]) => file !== null && !notData.includes(file),
  );
  for (const [name, { store }] of stores) {
    const found = await keys(createStore(name, store)).catch(() => []);
    if (found.length > 0) return true;
  }
  return false;
}
