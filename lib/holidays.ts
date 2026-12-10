// Public holidays of Madagascar, worked out on the device (no network): the
// fixed ones, and the ones that follow Easter. Pure, so it can be tested.

export type HolidayKey = "newYear" | "march29" | "easterMonday" | "labourDay" | "ascension" | "whitMonday" | "independence" | "assumption" | "allSaints" | "christmas";
export type Holiday = {
  key: HolidayKey;
  /** Midnight of the local day. */
  day: number;
};

/** Easter Sunday of a year of the Gregorian calendar (Meeus/Jones/Butcher): month 1-12 and day of the month. */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

/** The holidays of one year, in date order. */
export function holidaysOfYear(year: number): Holiday[] {
  const easter = easterSunday(year);
  // Counted in calendar days from Easter Sunday (Date carries over months).
  const afterEaster = (days: number) => new Date(year, easter.month - 1, easter.day + days).getTime();
  const fixed = (month: number, day: number) => new Date(year, month - 1, day).getTime();
  const list: Holiday[] = [
    { key: "newYear", day: fixed(1, 1) },
    { key: "march29", day: fixed(3, 29) },
    { key: "easterMonday", day: afterEaster(1) },
    { key: "labourDay", day: fixed(5, 1) },
    { key: "ascension", day: afterEaster(39) },
    { key: "whitMonday", day: afterEaster(50) },
    { key: "independence", day: fixed(6, 26) },
    { key: "assumption", day: fixed(8, 15) },
    { key: "allSaints", day: fixed(11, 1) },
    { key: "christmas", day: fixed(12, 25) },
  ];
  return list.sort((a, b) => a.day - b.day);
}

/** The holidays from the local day `from` (included) to `to` (excluded), in date order. */
export function holidaysBetween(from: number, to: number): Holiday[] {
  const first = new Date(from).getFullYear();
  const last = new Date(to - 1).getFullYear();
  const found: Holiday[] = [];
  for (let year = first; year <= last; year++) found.push(...holidaysOfYear(year).filter((holiday) => holiday.day >= from && holiday.day < to));
  return found;
}

/** The holiday on this local day, if any. */
export function holidayOn(at: number): Holiday | null {
  const date = new Date(at);
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return holidaysOfYear(date.getFullYear()).find((holiday) => holiday.day === day) ?? null;
}

/** The agenda's days with the holidays that have no event added as days of their own (an empty day shows just its mention); the days stay in order. */
export function withHolidayDays<T extends { day: number; items: unknown[] }>(groups: T[], holidays: Holiday[], empty: (day: number) => T): T[] {
  // Two holidays can fall on the same day (29 March and Easter Monday in 2027): one day.
  const days = new Set(holidays.map((holiday) => holiday.day));
  for (const group of groups) days.delete(group.day);
  return [...groups, ...[...days].map((day) => empty(day))].sort((a, b) => a.day - b.day);
}
