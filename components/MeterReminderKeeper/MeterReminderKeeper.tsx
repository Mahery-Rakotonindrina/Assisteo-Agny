import { useEffect, useMemo } from "react";
import { useMeters } from "@/hooks/useMeters";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { liveMeters, type MeterReminder } from "@/lib/meters";
import { reconcileMeterReminders } from "@/services/meterReminders";

/**
 * Keeps the monthly reminders to read the meters ("Mes compteurs") in line
 * with the meters and the plan (from Lite): the day picked, at 9 h. Without
 * the plan they are cancelled, and come back with it.
 */
export function MeterReminderKeeper() {
  const { t, locale } = useTranslation();
  const { plan, has } = usePlan();
  const { records, isLoading } = useMeters();
  // Unknown until the plan is read once (cache or server): nothing is cancelled meanwhile.
  const known = plan !== null;
  const enabled = has("meterAlerts");
  const meters = useMemo(() => liveMeters(records), [records]);
  // The meters' names are in the texts: a rename schedules them again (with the language).
  const variant = `${locale}|${meters.map((meter) => `${meter.id}=${meter.name}`).join(",")}`;

  const texts = useMemo(
    () => (reminder: MeterReminder) => ({
      title: t("meters.reminder.title", { name: reminder.meter.name }),
      body: t(`meters.reminder.body.${reminder.meter.utility}`),
    }),
    [t],
  );

  useEffect(() => {
    if (isLoading || !known) return;
    const timer = setTimeout(() => void reconcileMeterReminders(meters, texts, enabled, variant), 2100);
    return () => clearTimeout(timer);
  }, [isLoading, known, enabled, meters, texts, variant]);

  return null;
}
