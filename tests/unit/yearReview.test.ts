import { describe, expect, it } from "vitest";
import { availableShortcuts } from "@/lib/homeShortcuts";
import { BUSIEST_MIN, isYearSeason, reviewYear, yearBannerKey, yearEnded, yearLines, yearReview, type YearFormat, type YearInput } from "@/lib/yearReview";

const at = (month: number, day = 10) => new Date(2026, month, day, 12).getTime();
const now = at(10, 30);

const base: YearInput = { year: 2026, now, scans: [], parcels: [], spending: null, loansRepaidAt: null, appointments: [], vaccines: [], plants: [] };
const scan = (month: number, category = "food", isPaper = false) => ({ createdAt: at(month), category, isPaper });

// Keys echoed back with their parameters: enough to see what a sentence says.
const t = (key: string, params: Record<string, string | number> = {}) => `${key}|${Object.values(params).join(",")}`;
const format: YearFormat = { money: (amount) => `${amount} Ar`, month: (month) => `m${month}`, scanCategory: (category) => category, spendCategory: (category) => category };

describe("the year", () => {
  it("is the current year, and the one that just ended in January", () => {
    expect(isYearSeason(new Date(2026, 10, 30).getTime())).toBe(false);
    expect(isYearSeason(new Date(2026, 11, 1).getTime())).toBe(true);
    expect(isYearSeason(new Date(2027, 0, 31, 23).getTime())).toBe(true);
    expect(isYearSeason(new Date(2027, 1, 1).getTime())).toBe(false);
  });

  it("is over only in January, when the year reviewed is the one that ended", () => {
    expect(yearEnded(new Date(2026, 5, 1).getTime())).toBe(false);
    expect(yearEnded(new Date(2026, 11, 20).getTime())).toBe(false);
    expect(yearEnded(new Date(2027, 0, 5).getTime())).toBe(true);
    expect(yearEnded(new Date(2027, 1, 1).getTime())).toBe(false);
  });

  it("remembers the banner's closing per year reviewed", () => {
    expect(yearBannerKey(2026)).not.toBe(yearBannerKey(2027));
  });

  it("counts only what happened in that year", () => {
    
    expect(reviewYear(new Date(2026, 5, 1).getTime())).toBe(2026);
    expect(reviewYear(new Date(2026, 11, 31).getTime())).toBe(2026);
    expect(reviewYear(new Date(2027, 0, 5).getTime())).toBe(2026);
    const review = yearReview({ ...base, scans: [scan(2), { createdAt: new Date(2025, 11, 31).getTime(), category: "food", isPaper: false }, { createdAt: new Date(2027, 0, 1).getTime(), category: "food", isPaper: false }] });
    expect(review.scans?.total).toBe(1);
  });

  it("leaves out what has not happened yet", () => {
    const review = yearReview({ ...base, appointments: [{ at: at(11) }], vaccines: [{ at: at(5) }] });
    expect(review.appointments).toBe(0);
    expect(review.vaccines).toBe(1);
  });
});

describe("the parts", () => {
  it("is empty, with nothing to show, for a year with nothing", () => {
    const review = yearReview(base);
    expect(review.empty).toBe(true);
    expect(review.scans).toBeNull();
    expect(review.expenses).toBeNull();
    expect(review.busiestMonth).toBeNull();
    expect(yearLines(review, t, format, true)).toEqual([]);
  });

  it("hides every part the person does not use", () => {
    const review = yearReview({ ...base, scans: [scan(1), scan(2, "document", true)] });
    expect(review.empty).toBe(false);
    const ids = yearLines(review, t, format, true).map((line) => line.id);
    expect(ids).toEqual(["scans", "scansTop", "papers"]);
  });

  it("counts scans by type, papers, parcels received, loans repaid, appointments, vaccines and plants", () => {
    const review = yearReview({
      ...base,
      scans: [scan(0), scan(1), scan(1, "document", true), scan(3, "plant")],
      parcels: [{ receivedAt: at(2) }, {}],
      loansRepaidAt: [at(4), null, at(6)],
      appointments: [{ at: at(1) }, { at: at(2), deletedAt: 1 }],
      vaccines: [{ at: at(3) }],
      plants: [{ createdAt: at(5), checks: [{ at: at(6) }] }],
    });
    expect(review.scans).toEqual({ total: 4, byCategory: [{ category: "food", count: 2 }, { category: "document", count: 1 }, { category: "plant", count: 1 }] });
    expect(review.papers).toBe(1);
    expect(review.parcels).toBe(1);
    expect(review.loansRepaid).toBe(2);
    expect(review.appointments).toBe(1);
    expect(review.vaccines).toBe(1);
    expect(review.plants).toEqual({ added: 1, checks: 1 });
  });

  it("gives the spending only when it is given: total, three first items, priciest month", () => {
    expect(yearReview({ ...base, scans: [scan(1)] }).expenses).toBeNull();
    const review = yearReview({
      ...base,
      spending: [
        { at: at(0), amountMga: 10_000, category: "market" },
        { at: at(1), amountMga: 50_000, category: "rent" },
        { at: at(1), amountMga: 5_000, category: "phone" },
        { at: at(2), amountMga: 2_000, category: "leisure" },
        { at: at(2), amountMga: 99_999, category: "market", excluded: true },
        { at: new Date(2025, 5, 1).getTime(), amountMga: 1_000_000, category: "rent" },
      ],
    });
    expect(review.expenses?.totalMga).toBe(67_000);
    expect(review.expenses?.top).toEqual([
      { category: "rent", amountMga: 50_000 },
      { category: "market", amountMga: 10_000 },
      { category: "phone", amountMga: 5_000 },
    ]);
    expect(review.expenses?.priciestMonth).toEqual({ month: 1, amountMga: 55_000 });
  });
});

describe("the most active month", () => {
  it("is the month with the most going on, the earliest on a tie", () => {
    const review = yearReview({ ...base, scans: [scan(2), scan(2), scan(7), scan(7), scan(9)], parcels: [{ receivedAt: at(7) }] });
    expect(review.busiestMonth).toEqual({ month: 7, count: 3 });
    const tie = yearReview({ ...base, scans: [scan(4), scan(4), scan(8), scan(8), scan(1)] });
    expect(tie.busiestMonth?.month).toBe(4);
  });

  it("says nothing with too little to go on", () => {
    expect(BUSIEST_MIN).toBe(3);
    expect(yearReview({ ...base, scans: [scan(2), scan(3)] }).busiestMonth).toBeNull();
  });
});

describe("the picture", () => {
  const spent = yearReview({
    ...base,
    scans: [scan(1), scan(2)],
    spending: [
      { at: at(1), amountMga: 50_000, category: "rent" },
      { at: at(2), amountMga: 12_345, category: "market" },
    ],
  });

  it("has no amount by default", () => {
    const text = yearLines(spent, t, format, false).map((line) => line.text).join("\n");
    expect(text).not.toMatch(/\d+ Ar/);
    expect(text).not.toContain("50000");
    expect(text).not.toContain("12345");
    expect(yearLines(spent, t, format, false).map((line) => line.id)).toEqual(expect.arrayContaining(["spentHidden", "top", "peakHidden"]));
  });

  it("has the amounts when asked", () => {
    const lines = yearLines(spent, t, format, true);
    expect(lines.map((line) => line.id)).toEqual(expect.arrayContaining(["spent", "peak"]));
    expect(lines.find((line) => line.id === "spent")?.text).toContain("62345 Ar");
    expect(lines.find((line) => line.id === "top")?.text).toContain("rent (50000 Ar)");
  });

  it("uses the singular for one and the plural for several", () => {
    const one = yearLines(yearReview({ ...base, scans: [scan(1)] }), t, format, true);
    expect(one[0].text.startsWith("year.line.scans.one|")).toBe(true);
    const many = yearLines(yearReview({ ...base, scans: [scan(1), scan(2)] }), t, format, true);
    expect(many[0].text.startsWith("year.line.scans.other|")).toBe(true);
  });
});

describe("the home shortcut", () => {
  const context = { has: () => false, hasBills: false, inHousehold: false, keptExpenses: false, keptLoans: false };
  it("is offered only in the season, last", () => {
    expect(availableShortcuts(context)).not.toContain("year");
    const seasonal = availableShortcuts({ ...context, inSeason: true });
    expect(seasonal[seasonal.length - 1]).toBe("year");
  });
});
