import { meterReminders, METER_NOTIFICATION_PREFIX, type Meter, type MeterReminder } from "@/lib/meters";
import { deviceReminderDeps, reconcileScheduledReminders, type AppointmentReminderDeps } from "./appointmentReminders";
import { notify } from "./notifications";

// "Mes compteurs": the monthly reminder to read each meter (on the day picked,
// at 9 h) and the alert when the use jumps, local notifications, from Lite
// (the "meterAlerts" feature). Rescheduled when the app opens and at each
// change (MeterReminderKeeper). Nothing on the server.

export { METER_NOTIFICATION_PREFIX } from "@/lib/meters";

const STORAGE_KEY = "meter-reminders-scheduled.v1";

type Texts = { title: string; body: string };

/** Brings the scheduled reminders in line with the meters and the plan (all cancelled without it). */
export function reconcileMeterReminderState(meters: Meter[], texts: (reminder: MeterReminder) => Texts, deps: AppointmentReminderDeps, { enabled = true, now = Date.now(), language = "" }: { enabled?: boolean; now?: number; language?: string } = {}) {
  return reconcileScheduledReminders(meterReminders(meters, now, enabled), texts, deps, language);
}

/** Reconciles this device's meter reminders. */
export function reconcileMeterReminders(meters: Meter[], texts: (reminder: MeterReminder) => Texts, enabled: boolean, language: string) {
  return reconcileMeterReminderState(meters, texts, deviceReminderDeps(STORAGE_KEY), { enabled, language }).catch(() => undefined);
}

/** "Fuite ou appareil qui consomme trop ?": shown at once, when the permission was given (never asked here). */
export function notifySpike(meter: Meter, texts: Texts) {
  return notify({ ...texts, entryId: `${METER_NOTIFICATION_PREFIX}${meter.id}` }).catch(() => null);
}
