import { afterEach, describe, expect, it, vi } from "vitest";

// Friday 26 June 2026, 14:05 local time.
const at = new Date(2026, 5, 26, 14, 5).getTime();
const original = Intl.DateTimeFormat.supportedLocalesOf;

/** lib/format as an engine without Malagasy data loads it (Edge, Chrome, some WebViews). */
async function withoutMalagasy() {
  Intl.DateTimeFormat.supportedLocalesOf = (tags) => [tags].flat().map(String).filter((tag) => !tag.startsWith("mg"));
  vi.resetModules();
  return import("@/lib/format");
}

async function withEngine() {
  Intl.DateTimeFormat.supportedLocalesOf = original;
  vi.resetModules();
  return import("@/lib/format");
}

afterEach(() => {
  Intl.DateTimeFormat.supportedLocalesOf = original;
});

describe("Malagasy dates on an engine without Malagasy data", () => {
  it("writes the Malagasy month and weekday names in the French order", async () => {
    const format = await withoutMalagasy();
    expect(format.formatTag("mg")).toBe("fr-FR");
    expect(format.formatDay(at, "mg")).toBe("Zoma 26 Jona");
    expect(format.formatDate(at, "mg")).toBe("26 Jon 2026");
    expect(format.formatMonthYear(at, "mg")).toBe("Jona 2026");
    expect(format.formatDateTime(at, "mg")).toBe("Zom 26 Jon 14:05");
    expect(format.formatMonth(at, "mg")).toBe("Jon");
    expect(format.formatTime(at, "mg")).toBe("14:05");
    expect(format.formatDateWith(at, "mg", { weekday: "narrow" })).toBe("Z");
    expect(format.formatDateWith(new Date(at), "mg", { day: "numeric", month: "long", year: "numeric" })).toBe("26 Jona 2026");
    expect(format.formatDateWith(at, "mg", { day: "2-digit", month: "2-digit", year: "numeric" })).toBe("26/06/2026");
  });

  it("takes the day in the format's time zone", async () => {
    const format = await withoutMalagasy();
    // 31 Dec 2026 23:30 UTC is already Friday 1 January 2027 in Antananarivo (UTC+3).
    const late = Date.UTC(2026, 11, 31, 23, 30);
    expect(format.formatDateWith(late, "mg", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })).toBe("Alakamisy 31 Desambra");
    expect(format.formatDateWith(late, "mg", { weekday: "long", day: "numeric", month: "long", timeZone: "Indian/Antananarivo" })).toBe("Zoma 1 Janoary");
  });

  it("leaves French and English as they were", async () => {
    const format = await withoutMalagasy();
    expect(format.formatDay(at, "fr")).toBe(new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(at));
    expect(format.formatDateTime(at, "fr")).toBe(new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at));
    expect(format.formatDate(at, "en")).toBe(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(at));
  });
});

describe("Malagasy dates on an engine with Malagasy data", () => {
  it("is exactly what Intl writes", async () => {
    const format = await withEngine();
    const cases: Intl.DateTimeFormatOptions[] = [
      { weekday: "long", day: "numeric", month: "long" },
      { day: "numeric", month: "short", year: "numeric" },
      { month: "long", year: "numeric" },
      { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
      { weekday: "narrow" },
    ];
    for (const options of cases) expect(format.formatDateWith(at, "mg", options)).toBe(new Intl.DateTimeFormat(format.formatTag("mg"), options).format(at));
  });

  it("matches the fallback when the engine knows mg-MG (as Node does)", async () => {
    const format = await withEngine();
    if (format.formatTag("mg") !== "mg-MG") return;
    const fallback = await withoutMalagasy();
    for (const fn of ["formatDay", "formatDate", "formatMonthYear", "formatDateTime", "formatMonth"] as const) {
      expect(fallback[fn](at, "mg")).toBe(format[fn](at, "mg"));
    }
  });
});
