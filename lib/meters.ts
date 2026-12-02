// "Mes compteurs" (Mes papiers): the JIRAMA electricity (kWh) and water (m³)
// meters, their readings by photo or by hand, the use between two readings,
// a 6-month chart, a bill estimate from the unit price the user typed (never
// a JIRAMA tariff written here), an alert when the use jumps and a monthly
// reminder to read the meter. Kept on the device (services/meterStore.ts) and
// synced with the account (table utility_meters, migration 0027). Pure, so it
// can be tested.

export const utilities = ["electricity", "water"] as const;
export type Utility = (typeof utilities)[number];

/** What the AI reads on the photo: kWh for electricity, m³ for water. */
export const meterUnits = ["kWh", "m3"] as const;
export type MeterUnit = (typeof meterUnits)[number];

export const unitOf: Record<Utility, MeterUnit> = { electricity: "kWh", water: "m3" };
export const utilityOf = (unit: MeterUnit): Utility => (unit === "kWh" ? "electricity" : "water");

export const METER_NOTIFICATION_PREFIX = "meter:";
/** The reminder to read the meter rings at this hour, on the day picked. */
export const METER_REMINDER_HOUR = 9;
/** A use per day this much above the average is an alert (30 %). */
export const SPIKE_RATIO = 1.3;
/** Readings needed before the new one for an average worth comparing with. */
export const SPIKE_MIN_READINGS = 3;
/** The average is taken on at most this many periods before the last one (the recent habits). */
export const SPIKE_PERIODS = 6;
/** "Ramenée au mois": a use per day times this. */
export const DAYS_PER_MONTH = 30;
/** Two readings closer than this make no period of their own (a reading taken twice the same day). */
export const MIN_PERIOD_DAYS = 1;
/** The chart's months. */
export const CHART_MONTHS = 6;
export const METER_NAME_MAX = 40;
export const METER_NUMBER_MAX = 30;
export const READING_NOTE_MAX = 120;
/** The highest index typed or read (8 digits). */
export const INDEX_MAX = 99_999_999;
/** The highest unit price, in ariary (a slip, not a judgement). */
export const PRICE_MAX = 100_000;

const DAY_MS = 24 * 60 * 60 * 1000;

type Base = { id: string; createdAt: number; updatedAt: number; deletedAt?: number; dirty?: boolean };

export type Meter = Base & {
  kind: "meter";
  utility: Utility;
  /** "Maison", "Boutique"… */
  name: string;
  /** The number printed on the meter, as read or typed. */
  number?: string;
  /** Ariary per kWh or per m³, typed by the user: the estimate needs it. */
  unitPrice?: number;
  /** The day of the month the reminder rings (1 to 31, the last day of a shorter month). */
  reminderDay?: number;
};

export type MeterReading = Base & {
  kind: "reading";
  meterId: string;
  /** The index, in the meter's unit. */
  value: number;
  /** When it was read. */
  at: number;
  /** A new meter (changed by the JIRAMA): the use starts again from this reading. */
  restart?: boolean;
  /** The scan it was read from (by photo). */
  scanId?: string;
  note?: string;
};

export type MeterRecord = Meter | MeterReading;

export type MeterFields = Pick<Meter, "utility" | "name" | "number" | "unitPrice" | "reminderDay">;
export type ReadingFields = Pick<MeterReading, "meterId" | "value" | "at" | "restart" | "scanId" | "note">;

/**
 * The reading kept from a scan, and the meter created from it, have ids drawn
 * from the scan's: the same scan kept twice (a double tap, or on two devices)
 * writes the same records again instead of adding a second reading or meter.
 */
export const scanReadingId = (scanId: string) => `reading-scan:${scanId}`.slice(0, 64);
export const scanMeterId = (scanId: string) => `meter-scan:${scanId}`.slice(0, 64);

// ---- Reading what was typed -----------------------------------------------------

/** "12 345,6", "12345.6" or "12 345" to 12345.6; null when not a number in range. At most 3 decimals. */
export function readIndex(text: string | number | null | undefined): number | null {
  if (typeof text === "number") return Number.isFinite(text) && text >= 0 && text <= INDEX_MAX ? Math.round(text * 1000) / 1000 : null;
  const clean = (text ?? "").replace(/[\s  ]/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  return readIndex(Number(clean));
}

/** A unit price in ariary ("750", "812,5"); null when empty or out of range. */
export function readPrice(text: string | null | undefined): number | null {
  const clean = (text ?? "").replace(/[\s  ]/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const value = Math.round(Number(clean) * 100) / 100;
  return value > 0 && value <= PRICE_MAX ? value : null;
}

/** A reminder day kept between 1 and 31; undefined for none. */
export function cleanReminderDay(day: number | null | undefined): number | undefined {
  return typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 31 ? day : undefined;
}

const cleanText = (text: string | undefined, max: number) => text?.trim().slice(0, max) || undefined;

/** A meter as saved: its name required (the kind's name when empty), the rest trimmed and bounded. */
export function cleanMeter(fields: MeterFields, fallbackName: string): MeterFields {
  return {
    utility: fields.utility,
    name: cleanText(fields.name, METER_NAME_MAX) ?? fallbackName.slice(0, METER_NAME_MAX),
    number: cleanText(fields.number, METER_NUMBER_MAX),
    unitPrice: fields.unitPrice !== undefined && fields.unitPrice > 0 && fields.unitPrice <= PRICE_MAX ? fields.unitPrice : undefined,
    reminderDay: cleanReminderDay(fields.reminderDay),
  };
}

/** A reading as saved; null when its index or its date is unusable. */
export function cleanReading(fields: ReadingFields): ReadingFields | null {
  const value = readIndex(fields.value);
  if (value === null || !Number.isFinite(fields.at) || !fields.meterId) return null;
  return {
    meterId: fields.meterId,
    value,
    at: fields.at,
    ...(fields.restart ? { restart: true } : {}),
    ...(fields.scanId ? { scanId: fields.scanId } : {}),
    ...(cleanText(fields.note, READING_NOTE_MAX) ? { note: cleanText(fields.note, READING_NOTE_MAX) } : {}),
  };
}

// ---- Meters and readings --------------------------------------------------------------

/** The meters still there, the oldest first. */
export function liveMeters(records: MeterRecord[]): Meter[] {
  return records.filter((record): record is Meter => record.kind === "meter" && !record.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
}

/** A meter's readings still there, the oldest first. */
export function readingsOf(records: MeterRecord[], meterId: string): MeterReading[] {
  return records
    .filter((record): record is MeterReading => record.kind === "reading" && !record.deletedAt && record.meterId === meterId)
    .sort((a, b) => a.at - b.at || a.createdAt - b.createdAt);
}

/** The use between two readings. */
export type MeterPeriod = {
  from: MeterReading;
  to: MeterReading;
  /** In the meter's unit. */
  used: number;
  days: number;
  perDay: number;
  /** Per day times 30. */
  perMonth: number;
};

/**
 * Why a reading makes no period: "backwards" when its index is below the
 * last one (a misread, or a new meter not marked as such: it is skipped, the
 * next reading compares with the last good one), "restart" when it starts a
 * new meter.
 */
export type ReadingFlag = "backwards" | "restart";

/** The periods between the readings (oldest first), and the readings that make none. */
export function periodsOf(readings: MeterReading[]): { periods: MeterPeriod[]; flags: Map<string, ReadingFlag> } {
  const periods: MeterPeriod[] = [];
  const flags = new Map<string, ReadingFlag>();
  let last: MeterReading | null = null;
  for (const reading of readings) {
    if (!last) {
      last = reading;
      continue;
    }
    if (reading.restart) {
      flags.set(reading.id, "restart");
      last = reading;
      continue;
    }
    if (reading.value < last.value) {
      flags.set(reading.id, "backwards");
      continue;
    }
    const days = (reading.at - last.at) / DAY_MS;
    // The same day: the earlier reading stays the start of the next period.
    if (days < MIN_PERIOD_DAYS) continue;
    const used = round(reading.value - last.value, 3);
    const perDay = used / days;
    periods.push({ from: last, to: reading, used, days, perDay, perMonth: perDay * DAYS_PER_MONTH });
    last = reading;
  }
  return { periods, flags };
}

/** The use per day over periods: their total over their days (a long period weighs more). */
export function averagePerDay(periods: MeterPeriod[]): number | null {
  const days = periods.reduce((sum, period) => sum + period.days, 0);
  return days > 0 ? periods.reduce((sum, period) => sum + period.used, 0) / days : null;
}

export type MeterSpike = {
  /** The last period, the one that jumped. */
  period: MeterPeriod;
  /** The average per day before it. */
  average: number;
  /** "+45 %". */
  percent: number;
};

/**
 * The last period's use per day more than 30 % above the average of the
 * ones before (at least 3 readings before the last one, so 2 periods): a
 * leak, or an appliance that uses too much? Null otherwise.
 */
export function spikeOf(periods: MeterPeriod[]): MeterSpike | null {
  if (periods.length < SPIKE_MIN_READINGS) return null;
  const period = periods[periods.length - 1];
  const before = periods.slice(0, -1).slice(-SPIKE_PERIODS);
  const average = averagePerDay(before);
  if (average === null || average <= 0) return null;
  if (period.perDay <= average * SPIKE_RATIO) return null;
  return { period, average, percent: Math.round((period.perDay / average - 1) * 100) };
}

/** The estimate of a bill: a use times the unit price, in ariary; null without a price. */
export function estimateBill(used: number, unitPrice: number | undefined): number | null {
  return unitPrice !== undefined && unitPrice > 0 ? Math.round(used * unitPrice) : null;
}

export type MonthUse = {
  /** "2026-11". */
  month: string;
  /** The 1st of the month, local midnight. */
  start: number;
  /** The use counted in the month (periods spread evenly over their days); null when no period covers it. */
  used: number | null;
};

const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

/** The use of the last `months` months, the current one last: each period spread evenly over its days. */
export function monthlyUse(periods: MeterPeriod[], now: number, months = CHART_MONTHS): MonthUse[] {
  const today = new Date(now);
  const result: MonthUse[] = [];
  for (let back = months - 1; back >= 0; back--) {
    const start = new Date(today.getFullYear(), today.getMonth() - back, 1);
    const end = new Date(today.getFullYear(), today.getMonth() - back + 1, 1).getTime();
    let used: number | null = null;
    for (const period of periods) {
      const overlap = Math.min(end, period.to.at) - Math.max(start.getTime(), period.from.at);
      if (overlap <= 0) continue;
      used = (used ?? 0) + (period.used * overlap) / (period.to.at - period.from.at);
    }
    result.push({ month: monthKey(start), start: start.getTime(), used: used === null ? null : round(used, 3) });
  }
  return result;
}

/** What a meter's card shows. */
export type MeterSummary = {
  meter: Meter;
  readings: MeterReading[];
  periods: MeterPeriod[];
  flags: Map<string, ReadingFlag>;
  last: MeterReading | null;
  /** The last period (between the last two good readings). */
  lastPeriod: MeterPeriod | null;
  spike: MeterSpike | null;
  /** The last period's use per month, priced; null without a price or a period. */
  estimate: number | null;
};

export function summarize(meter: Meter, records: MeterRecord[]): MeterSummary {
  const readings = readingsOf(records, meter.id);
  const { periods, flags } = periodsOf(readings);
  const lastPeriod = periods[periods.length - 1] ?? null;
  return {
    meter,
    readings,
    periods,
    flags,
    last: readings[readings.length - 1] ?? null,
    lastPeriod,
    spike: spikeOf(periods),
    estimate: lastPeriod ? estimateBill(lastPeriod.perMonth, meter.unitPrice) : null,
  };
}

/** The spike the new reading `readingId` brought, if any (the alert after a save). */
export function spikeAfter(meter: Meter, records: MeterRecord[], readingId: string): MeterSpike | null {
  const { spike } = summarize(meter, records);
  return spike && spike.period.to.id === readingId ? spike : null;
}

// ---- The monthly reminder ----------------------------------------------------------------

/** The day `day` of a month at the reminder's hour (the last day of a shorter month). */
export function reminderOn(year: number, month: number, day: number) {
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(day, last), METER_REMINDER_HOUR).getTime();
}

/** The next `count` reminders of a meter after `now`. */
export function nextReminders(meter: Meter, now: number, count = 2): number[] {
  const day = cleanReminderDay(meter.reminderDay);
  if (day === undefined || meter.deletedAt) return [];
  const today = new Date(now);
  const found: number[] = [];
  for (let month = 0; found.length < count && month < count + 1; month++) {
    const at = reminderOn(today.getFullYear(), today.getMonth() + month, day);
    if (at > now) found.push(at);
  }
  return found;
}

export type MeterReminder = { key: string; at: number; meter: Meter; entryId: string };

/** The local notifications wanted: the next two of each meter with a day; none without the plan. */
export function meterReminders(meters: Meter[], now: number, enabled = true): MeterReminder[] {
  if (!enabled) return [];
  return meters
    .flatMap((meter) => nextReminders(meter, now).map((at) => ({ key: `${meter.id}:${at}:${meter.updatedAt}`, at, meter, entryId: `${METER_NOTIFICATION_PREFIX}${meter.id}` })))
    .sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

/** Every reminder of a meter between `from` and `to` (the agenda's window). */
export function remindersBetween(meter: Meter, from: number, to: number): number[] {
  const day = cleanReminderDay(meter.reminderDay);
  if (day === undefined || meter.deletedAt) return [];
  const start = new Date(from);
  const found: number[] = [];
  for (let month = 0; ; month++) {
    const at = reminderOn(start.getFullYear(), start.getMonth() + month, day);
    if (at >= to) break;
    if (at >= from) found.push(at);
  }
  return found;
}

function round(value: number, decimals: number) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
