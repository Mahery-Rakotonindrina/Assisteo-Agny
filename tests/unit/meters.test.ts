import { describe, expect, it } from "vitest";
import { addDays, localDay } from "@/lib/agenda/days";
import { metersSource } from "@/lib/agenda/sources/meters";
import type { AgendaData } from "@/lib/agenda/types";
import { mockAnalysis, mockMeter } from "@/lib/ai/mock";
import { AnalysisSchema, normalizeStoredAnalysis } from "@/lib/ai/schema";
import { meterItems } from "@/lib/globalSearch";
import {
  averagePerDay,
  cleanMeter,
  cleanReading,
  estimateBill,
  liveMeters,
  meterReminders,
  monthlyUse,
  nextReminders,
  periodsOf,
  readIndex,
  readingsOf,
  readPrice,
  remindersBetween,
  spikeAfter,
  spikeOf,
  summarize,
  type Meter,
  type MeterReading,
  type MeterRecord,
} from "@/lib/meters";
import { hasFeature, planFor } from "@/lib/plans";
import { tapTarget } from "@/services/notificationTap";

// Monday 16 November 2026, 10:00 (the device's own time zone, like the app).
const now = new Date(2026, 10, 16, 10).getTime();
const on = (month: number, date: number, hour = 12) => new Date(2026, month - 1, date, hour).getTime();

const meter = (extra: Partial<Meter> = {}): Meter => ({ kind: "meter", id: "m1", utility: "electricity", name: "Maison", createdAt: 1, updatedAt: 1, ...extra });
let n = 0;
const reading = (value: number, at: number, extra: Partial<MeterReading> = {}): MeterReading => ({ kind: "reading", id: `r${++n}`, meterId: "m1", value, at, createdAt: n, updatedAt: n, ...extra });

describe("meters: what is typed", () => {
  it("reads an index with spaces, a comma or a point", () => {
    expect(readIndex("12 480")).toBe(12480);
    expect(readIndex("12 480,5")).toBe(12480.5);
    expect(readIndex("0331.27")).toBe(331.27);
    expect(readIndex("12,3456")).toBe(12.346);
    expect(readIndex(12480)).toBe(12480);
    for (const wrong of ["", "abc", "-5", "12.4.5", "1e5", "100000000"]) expect(readIndex(wrong)).toBeNull();
    expect(readIndex(-1)).toBeNull();
    expect(readIndex(Number.NaN)).toBeNull();
  });

  it("reads a unit price in ariary, never 0", () => {
    expect(readPrice("750")).toBe(750);
    expect(readPrice("812,5")).toBe(812.5);
    expect(readPrice("0")).toBeNull();
    expect(readPrice("")).toBeNull();
    expect(readPrice("100001")).toBeNull();
  });

  it("cleans a meter: its kind's name when empty, a reminder day between 1 and 31", () => {
    expect(cleanMeter({ utility: "water", name: "  ", number: " 0452 ", unitPrice: 0, reminderDay: 32 }, "Eau")).toEqual({ utility: "water", name: "Eau", number: "0452", unitPrice: undefined, reminderDay: undefined });
    expect(cleanMeter({ utility: "electricity", name: "Boutique", unitPrice: 750, reminderDay: 31 }, "Électricité")).toMatchObject({ name: "Boutique", unitPrice: 750, reminderDay: 31 });
  });

  it("refuses a reading without an index or a date", () => {
    expect(cleanReading({ meterId: "m1", value: Number.NaN, at: now })).toBeNull();
    expect(cleanReading({ meterId: "m1", value: 10, at: Number.NaN })).toBeNull();
    expect(cleanReading({ meterId: "m1", value: 10, at: now, note: "  ", restart: false })).toEqual({ meterId: "m1", value: 10, at: now });
  });
});

describe("meters: the use between readings", () => {
  it("gives the use, per day and per month (30 days)", () => {
    const { periods, flags } = periodsOf([reading(1000, on(9, 1)), reading(1150, on(10, 1)), reading(1310, on(10, 31))]);
    expect(flags.size).toBe(0);
    expect(periods.map((period) => period.used)).toEqual([150, 160]);
    expect(periods[0].days).toBe(30);
    expect(periods[0].perDay).toBe(5);
    expect(periods[0].perMonth).toBe(150);
    expect(averagePerDay(periods)).toBeCloseTo(310 / 60);
  });

  it("skips an index that went down (a misread): the next reading compares with the last good one", () => {
    const misread = reading(1015, on(10, 1));
    const { periods, flags } = periodsOf([reading(1000, on(9, 1)), reading(1150, on(9, 21)), misread, reading(1300, on(10, 21))]);
    expect(flags.get(misread.id)).toBe("backwards");
    expect(periods.map((period) => [period.used, period.days])).toEqual([
      [150, 20],
      [150, 30],
    ]);
  });

  it("starts again from a new meter", () => {
    const fresh = reading(3, on(10, 1), { restart: true });
    const { periods, flags } = periodsOf([reading(98_000, on(9, 1)), fresh, reading(123, on(10, 31))]);
    expect(flags.get(fresh.id)).toBe("restart");
    expect(periods.map((period) => period.used)).toEqual([120]);
  });

  it("makes no period of two readings the same day", () => {
    const { periods } = periodsOf([reading(100, on(10, 1, 8)), reading(101, on(10, 1, 18)), reading(160, on(10, 31, 8))]);
    expect(periods).toHaveLength(1);
    expect(periods[0].used).toBe(60);
  });

  it("orders the readings by date, whatever the order typed", () => {
    const records: MeterRecord[] = [meter(), reading(1310, on(10, 31)), reading(1000, on(9, 1)), reading(5, on(9, 15), { meterId: "other" }), reading(1150, on(10, 1), { deletedAt: 5 })];
    expect(readingsOf(records, "m1").map((item) => item.value)).toEqual([1000, 1310]);
  });
});

describe("meters: the bill and the alert", () => {
  it("estimates a bill only with a unit price", () => {
    expect(estimateBill(145, 750)).toBe(108_750);
    expect(estimateBill(12.5, 812.5)).toBe(10_156);
    expect(estimateBill(145, undefined)).toBeNull();
  });

  it("alerts when the last use per day is more than 30 % above the average of 3 readings before", () => {
    const steady = [reading(1000, on(8, 1)), reading(1150, on(8, 31)), reading(1300, on(9, 30))];
    // 5 a day on average, then 7 a day: +40 %.
    const jump = periodsOf([...steady, reading(1510, on(10, 30))]).periods;
    expect(spikeOf(jump)).toMatchObject({ average: 5, percent: 40 });
    // +30 % exactly: no alert.
    expect(spikeOf(periodsOf([...steady, reading(1495, on(10, 30))]).periods)).toBeNull();
    // Only 2 readings before: too few for an average.
    expect(spikeOf(periodsOf([steady[1], steady[2], reading(1510, on(10, 30))]).periods)).toBeNull();
  });

  it("tells the alert of the reading just saved, and summarizes a meter", () => {
    const last = reading(1510, on(10, 30));
    const records: MeterRecord[] = [meter({ unitPrice: 750 }), reading(1000, on(8, 1)), reading(1150, on(8, 31)), reading(1300, on(9, 30)), last];
    expect(spikeAfter(meter(), records, last.id)?.percent).toBe(40);
    expect(spikeAfter(meter(), records, "another")).toBeNull();
    const summary = summarize(meter({ unitPrice: 750 }), records);
    expect(summary.last?.id).toBe(last.id);
    // 30 days (and the hour of the change to winter time).
    expect(summary.lastPeriod?.perMonth).toBeCloseTo(210, 0);
    expect(summary.estimate).toBeCloseTo(157_500, -3);
  });

  it("spreads the use over the months of the chart", () => {
    const { periods } = periodsOf([reading(1000, on(9, 1, 0)), reading(1300, on(11, 1, 0))]);
    const months = monthlyUse(periods, now);
    expect(months.map((month) => month.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(months.map((month) => month.used)).toEqual([null, null, null, expect.closeTo((300 * 30) / 61, 0), expect.closeTo((300 * 31) / 61, 0), null]);
  });
});

describe("meters: the monthly reminder", () => {
  it("rings on the day picked at 9 h, the last day of a shorter month", () => {
    expect(nextReminders(meter({ reminderDay: 20 }), now)).toEqual([new Date(2026, 10, 20, 9).getTime(), new Date(2026, 11, 20, 9).getTime()]);
    expect(nextReminders(meter({ reminderDay: 31 }), now)[0]).toBe(new Date(2026, 10, 30, 9).getTime());
    // Today 10 h, the 16th at 9 h is gone.
    expect(nextReminders(meter({ reminderDay: 16 }), now)[0]).toBe(new Date(2026, 11, 16, 9).getTime());
    expect(nextReminders(meter(), now)).toEqual([]);
  });

  it("schedules nothing without the plan, and opens the meter", () => {
    const meters = [meter({ reminderDay: 5 })];
    expect(meterReminders(meters, now, false)).toEqual([]);
    expect(meterReminders(meters, now).map((item) => item.entryId)).toEqual(["meter:m1", "meter:m1"]);
    expect(tapTarget("meter:m1")).toEqual({ pathname: "/papers", query: { tab: "meters", meter: "m1" } });
  });

  it("lists the reminders of a window, in the agenda from Lite", () => {
    const from = localDay(now);
    expect(remindersBetween(meter({ reminderDay: 5 }), from, addDays(from, 60))).toEqual([new Date(2026, 11, 5, 9).getTime(), new Date(2027, 0, 5, 9).getTime()]);
    const data = { meters: [meter({ reminderDay: 20 }), meter({ id: "m2", utility: "water", name: "Rano", reminderDay: 25, deletedAt: 3 })] } as unknown as AgendaData;
    const context = (features: string[]) => ({ now, from, to: addDays(from, 30), has: (feature: string) => features.includes(feature), data }) as Parameters<typeof metersSource.collect>[0];
    const items = metersSource.collect(context(["meterAlerts"]));
    expect(items.map((item) => [item.key, item.label.key, item.href])).toEqual([[`meter:m1:${new Date(2026, 10, 20, 9).getTime()}`, "agenda.items.meterElectricity", "/papers?tab=meters&meter=m1"]]);
    expect(metersSource.collect(context([]))).toEqual([]);
  });

  it("is a Lite feature", () => {
    expect(planFor("meterAlerts")).toBe("lite");
    expect(hasFeature("free", "meterAlerts")).toBe(false);
    expect(hasFeature("lite", "meterAlerts")).toBe(true);
  });
});

describe("meters: the AI and the search", () => {
  it("reads the demo meter, and an older scan or a provider without the block has none", () => {
    expect(AnalysisSchema.parse(mockMeter("fr")).meter).toEqual({ unit: "kWh", value: 12480, number: "04521877", unreadable: null });
    const { meter: _gone, ...older } = mockAnalysis("food", "fr");
    expect(AnalysisSchema.parse(older).meter).toBeNull();
    expect((normalizeStoredAnalysis(older) as { meter: unknown }).meter).toBeNull();
  });

  it("finds a meter by its name, its number or its kind", () => {
    const records: MeterRecord[] = [meter({ number: "04521877" }), reading(12480, on(11, 2)), meter({ id: "gone", name: "Ancien", deletedAt: 2 })];
    const items = meterItems(records, { date: () => "2 nov. 2026" }, (utility) => (utility === "electricity" ? "Électricité" : "Eau"));
    expect(items).toEqual([expect.objectContaining({ key: "m1", title: "Maison", sub: "Électricité · 04521877 · 2 nov. 2026", href: "/papers?tab=meters&meter=m1" })]);
    expect(liveMeters(records)).toHaveLength(1);
  });
});
