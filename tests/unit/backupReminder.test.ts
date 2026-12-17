import { describe, expect, it } from "vitest";
import { backupTimeDue, copiedState, emptyBackupState, parseBackupState, showBackupReminder, snoozedState } from "@/lib/backupReminder";

const DAY = 86_400_000;
const now = Date.UTC(2026, 5, 10, 12);
const person = { signedOut: true, newcomer: false, hasData: true, state: { ...emptyBackupState, lastCopyAt: now - 31 * DAY }, now };

describe("backupTimeDue", () => {
  it("is due 30 days after the last copy, not before", () => {
    expect(backupTimeDue({ ...emptyBackupState, lastCopyAt: now - 29 * DAY }, now)).toBe(false);
    expect(backupTimeDue({ ...emptyBackupState, lastCopyAt: now - 30 * DAY }, now)).toBe(true);
  });

  it("starts the clock at the first look when no copy was ever made", () => {
    expect(backupTimeDue(emptyBackupState, now)).toBe(false);
    expect(backupTimeDue({ ...emptyBackupState, since: now - 10 * DAY }, now)).toBe(false);
    expect(backupTimeDue({ ...emptyBackupState, since: now - 45 * DAY }, now)).toBe(true);
    // A copy wins over the first look.
    expect(backupTimeDue({ ...emptyBackupState, since: now - 90 * DAY, lastCopyAt: now - 2 * DAY }, now)).toBe(false);
  });

  it("waits while \"Plus tard\" runs, then comes back", () => {
    const later = snoozedState({ ...emptyBackupState, lastCopyAt: now - 60 * DAY }, now);
    expect(later.snoozedUntil).toBe(now + 30 * DAY);
    expect(backupTimeDue(later, now + 29 * DAY)).toBe(false);
    expect(backupTimeDue(later, now + 30 * DAY)).toBe(true);
  });

  it("restarts after a copy, which also voids a \"Plus tard\"", () => {
    const copied = copiedState(snoozedState(emptyBackupState, now - DAY), now);
    expect(copied).toEqual({ lastCopyAt: now, since: null, snoozedUntil: null });
    expect(backupTimeDue(copied, now + 29 * DAY)).toBe(false);
    expect(backupTimeDue(copied, now + 30 * DAY)).toBe(true);
  });
});

describe("showBackupReminder", () => {
  it("shows to someone without an account, with data, and an old copy", () => {
    expect(showBackupReminder(person)).toBe(true);
  });

  it("never shows to a signed-in account, a newcomer, or an empty device", () => {
    expect(showBackupReminder({ ...person, signedOut: false })).toBe(false);
    expect(showBackupReminder({ ...person, newcomer: true })).toBe(false);
    expect(showBackupReminder({ ...person, hasData: false })).toBe(false);
  });

  it("stays away with a recent copy", () => {
    expect(showBackupReminder({ ...person, state: copiedState(person.state, now - DAY) })).toBe(false);
  });
});

describe("parseBackupState", () => {
  it("reads what was stored, and anything else as nothing yet", () => {
    expect(parseBackupState(JSON.stringify({ lastCopyAt: 5, since: 3, snoozedUntil: 9 }))).toEqual({ lastCopyAt: 5, since: 3, snoozedUntil: 9 });
    expect(parseBackupState(JSON.stringify({ lastCopyAt: "yesterday" }))).toEqual(emptyBackupState);
    expect(parseBackupState("{broken")).toEqual(emptyBackupState);
    expect(parseBackupState(null)).toEqual(emptyBackupState);
  });
});
