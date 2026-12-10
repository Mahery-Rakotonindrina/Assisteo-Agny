import { describe, expect, it } from "vitest";
import { easterSunday, holidayOn, holidaysBetween, holidaysOfYear, withHolidayDays } from "@/lib/holidays";

// Dates in the device's own time zone, like the app: new Date(year, month - 1, day).
const day = (year: number, month: number, date: number) => new Date(year, month - 1, date).getTime();

describe("Easter", () => {
  it.each([
    [2025, 4, 20],
    [2026, 4, 5],
    [2027, 3, 28],
    [2028, 4, 16],
    [2024, 3, 31],
    [2038, 4, 25],
  ])("falls on %i-%i-%i", (year, month, date) => {
    expect(easterSunday(year)).toEqual({ month, day: date });
  });
});

describe("holidays of Madagascar", () => {
  it("lists the ten days of 2026, in order, with the moving ones from Easter (5 April)", () => {
    const list = holidaysOfYear(2026);
    expect(list.map((holiday) => holiday.key)).toEqual(["newYear", "march29", "easterMonday", "labourDay", "ascension", "whitMonday", "independence", "assumption", "allSaints", "christmas"]);
    const at = (key: string) => list.find((holiday) => holiday.key === key)?.day;
    expect(at("easterMonday")).toBe(day(2026, 4, 6));
    expect(at("ascension")).toBe(day(2026, 5, 14));
    expect(at("whitMonday")).toBe(day(2026, 5, 25));
    expect(at("independence")).toBe(day(2026, 6, 26));
    expect(at("christmas")).toBe(day(2026, 12, 25));
  });

  it("carries the moving days over the month end", () => {
    // Easter 2027 is 28 March: Monday 29 March (also the 29 March commemoration), Ascension 6 May, Whit Monday 17 May.
    const list = holidaysOfYear(2027);
    expect(list.find((holiday) => holiday.key === "easterMonday")?.day).toBe(day(2027, 3, 29));
    expect(list.find((holiday) => holiday.key === "ascension")?.day).toBe(day(2027, 5, 6));
    expect(list.find((holiday) => holiday.key === "whitMonday")?.day).toBe(day(2027, 5, 17));
    // Late Easter, 2038: Ascension in June.
    expect(holidaysOfYear(2038).find((holiday) => holiday.key === "ascension")?.day).toBe(day(2038, 6, 3));
  });

  it("finds the holidays of a window, across the new year", () => {
    const found = holidaysBetween(day(2026, 12, 20), day(2027, 1, 5));
    expect(found.map((holiday) => holiday.key)).toEqual(["christmas", "newYear"]);
    expect(holidaysBetween(day(2026, 6, 27), day(2026, 8, 15))).toEqual([]);
    // The end is excluded, the start included.
    expect(holidaysBetween(day(2026, 6, 26), day(2026, 6, 27)).map((holiday) => holiday.key)).toEqual(["independence"]);
    expect(holidaysBetween(day(2026, 6, 25), day(2026, 6, 26))).toEqual([]);
  });

  it("tells the holiday of a day, whatever the hour", () => {
    expect(holidayOn(new Date(2026, 5, 26, 18, 30).getTime())?.key).toBe("independence");
    expect(holidayOn(day(2026, 6, 27))).toBeNull();
  });
});

describe("holidays in the agenda", () => {
  it("adds a holiday without events as a day of its own, in order, and leaves the other days alone", () => {
    const groups = [
      { day: day(2026, 6, 26), items: ["a"] },
      { day: day(2026, 6, 30), items: ["b"] },
    ];
    const holidays = holidaysBetween(day(2026, 5, 20), day(2026, 7, 1));
    const result = withHolidayDays(groups, holidays, (at) => ({ day: at, items: [] }));
    expect(result.map((group) => group.day)).toEqual([day(2026, 5, 25), day(2026, 6, 26), day(2026, 6, 30)]);
    expect(result[1].items).toEqual(["a"]);
    expect(result[0].items).toEqual([]);
    // 29 March and Easter Monday fall together in 2027: one day, not two.
    const together = withHolidayDays([], holidaysBetween(day(2027, 3, 1), day(2027, 4, 1)), (at) => ({ day: at, items: [] }));
    expect(together.map((group) => group.day)).toEqual([day(2027, 3, 29)]);
  });
});
