// "Tes données ne sont que sur ce téléphone": the home card that asks someone
// without an account to make a copy of their data now and then (pure rule;
// services/backupReminder.ts keeps the dates on the device).

export const BACKUP_REMINDER_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

/** What the device remembers, in milliseconds since 1970 (null: never). */
export type BackupReminderState = {
  /** When the last copy was made (the ZIP of Réglages, or of this card). */
  lastCopyAt: number | null;
  /** When the reminder first looked at this device: the clock starts there until a copy is made. */
  since: number | null;
  /** "Plus tard": hidden until then. */
  snoozedUntil: number | null;
};

export const emptyBackupState: BackupReminderState = { lastCopyAt: null, since: null, snoozedUntil: null };

const timeOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The stored text back to a state; anything unreadable is "nothing yet". */
export function parseBackupState(raw: string | null): BackupReminderState {
  if (!raw) return emptyBackupState;
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    return { lastCopyAt: timeOrNull(value?.lastCopyAt), since: timeOrNull(value?.since), snoozedUntil: timeOrNull(value?.snoozedUntil) };
  } catch {
    return emptyBackupState;
  }
}

/**
 * Whether 30 days went by without a copy (the clock starts at the last copy,
 * or at the first look when none was ever made, so nobody is nagged on day one),
 * and "Plus tard" is not running. The conditions about the person are apart.
 */
export function backupTimeDue(state: BackupReminderState, now: number) {
  if (state.snoozedUntil !== null && now < state.snoozedUntil) return false;
  const start = state.lastCopyAt ?? state.since;
  return start !== null && now - start >= BACKUP_REMINDER_DAYS * DAY_MS;
}

/**
 * The card shows only to someone without an account (`signedOut`), who is not
 * a newcomer (the first-run walkthrough done), whose device keeps data that
 * matters, and whose last copy is old enough.
 */
export function showBackupReminder(input: { signedOut: boolean; newcomer: boolean; hasData: boolean; state: BackupReminderState; now: number }) {
  return input.signedOut && !input.newcomer && input.hasData && backupTimeDue(input.state, input.now);
}

/** "Plus tard": the card comes back in 30 days. */
export const snoozedState = (state: BackupReminderState, now: number): BackupReminderState => ({ ...state, snoozedUntil: now + BACKUP_REMINDER_DAYS * DAY_MS });

/** A copy was just made: the clock restarts, and any "Plus tard" is void. */
export const copiedState = (state: BackupReminderState, now: number): BackupReminderState => ({ ...state, lastCopyAt: now, snoozedUntil: null });
