import { liveMeters, METER_REMINDER_HOUR, remindersBetween } from "@/lib/meters";
import { inWindow, plain, type AgendaItem, type AgendaSource } from "../types";

/** "Relever le compteur": the monthly reminder of each meter with a day, at 9 h. Follows the reminder's plan (Lite). */
export const metersSource: AgendaSource = {
  id: "meters",
  domain: "meters",
  collect(context) {
    if (!context.has("meterAlerts")) return [];
    const items: AgendaItem[] = [];
    for (const meter of liveMeters(context.data.meters ?? [])) {
      for (const at of remindersBetween(meter, context.from, context.to)) {
        if (!inWindow(at, context)) continue;
        items.push({
          key: `meter:${meter.id}:${at}`,
          domain: "meters",
          at,
          timed: new Date(at).getHours() === METER_REMINDER_HOUR,
          label: { key: meter.utility === "electricity" ? "agenda.items.meterElectricity" : "agenda.items.meterWater" },
          detail: plain(meter.name),
          href: `/papers?tab=meters&meter=${encodeURIComponent(meter.id)}`,
        });
      }
    }
    return items;
  },
};
