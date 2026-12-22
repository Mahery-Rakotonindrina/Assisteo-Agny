import { describe, expect, it } from "vitest";
import { convertAmount, isStaleRate, mergeRates, normalizeStoredRates, pairRate, pairUpdatedAt, parseTypedAmount, readableRate, roundFor, STALE_AFTER_DAYS, type StoredRates } from "@/lib/currencyConvert";

const rates: StoredRates = {
  CNY: { rate: 650, updatedAt: "2026-12-08T00:00:00.000Z" },
  USD: { rate: 4500, updatedAt: "2026-12-07T00:00:00.000Z" },
  EUR: { rate: 5000, updatedAt: "2026-12-08T00:00:00.000Z" },
};

describe("currency converter", () => {
  it("converts a foreign currency to ariary and back", () => {
    expect(convertAmount(100, "CNY", "MGA", rates)).toBe(65000);
    expect(convertAmount(65000, "MGA", "CNY", rates)).toBe(100);
    expect(convertAmount(10, "USD", "MGA", rates)).toBe(45000);
  });

  it("goes through the ariary between two foreign currencies", () => {
    expect(convertAmount(100, "EUR", "USD", rates)).toBe(111.11);
    expect(convertAmount(450, "USD", "EUR", rates)).toBe(405);
  });

  it("rounds the ariary to the unit and the others to the cent", () => {
    expect(roundFor(1234.5, "MGA")).toBe(1235);
    expect(roundFor(12.3456, "USD")).toBe(12.35);
    expect(convertAmount(1, "MGA", "EUR", rates)).toBe(0);
    expect(convertAmount(2.5, "CNY", "MGA", { CNY: { rate: 661.37, updatedAt: "2026-12-08T00:00:00.000Z" } })).toBe(1653);
  });

  it("gives nothing without an amount or without a rate", () => {
    expect(convertAmount(null, "CNY", "MGA", rates)).toBeNull();
    expect(convertAmount(Number.NaN, "CNY", "MGA", rates)).toBeNull();
    expect(convertAmount(-5, "CNY", "MGA", rates)).toBeNull();
    expect(convertAmount(10, "CNY", "MGA", {})).toBeNull();
    expect(convertAmount(10, "USD", "EUR", { USD: rates.USD })).toBeNull();
    expect(pairRate("CNY", "MGA", {})).toBeNull();
  });

  it("keeps the same currency as it is", () => {
    expect(convertAmount(12, "MGA", "MGA", {})).toBe(12);
    expect(pairRate("USD", "USD", rates)).toBe(1);
  });

  it("gives the rate of a pair, and the oldest date it relies on", () => {
    expect(pairRate("CNY", "MGA", rates)).toBe(650);
    expect(pairRate("MGA", "EUR", rates)).toBeCloseTo(1 / 5000);
    expect(pairUpdatedAt("CNY", "MGA", rates)).toBe("2026-12-08T00:00:00.000Z");
    expect(pairUpdatedAt("CNY", "USD", rates)).toBe("2026-12-07T00:00:00.000Z");
    expect(pairUpdatedAt("MGA", "MGA", rates)).toBeNull();
  });

  it("shows the rate with the foreign currency first, whichever way it converts", () => {
    expect(readableRate("CNY", "MGA", rates)).toEqual({ unit: "CNY", other: "MGA", rate: 650 });
    expect(readableRate("MGA", "CNY", rates)).toEqual({ unit: "CNY", other: "MGA", rate: 650 });
    expect(readableRate("USD", "EUR", rates)?.rate).toBeCloseTo(0.9);
    expect(readableRate("MGA", "USD", {})).toBeNull();
  });

  it("reads what the user types", () => {
    expect(parseTypedAmount("12,5")).toBe(12.5);
    expect(parseTypedAmount("1 200")).toBe(1200);
    expect(parseTypedAmount("1.234,50")).toBe(1234.5);
    expect(parseTypedAmount("")).toBeNull();
    expect(parseTypedAmount("0")).toBeNull();
  });

  it("says when a rate is old", () => {
    const published = "2026-12-01T00:00:00.000Z";
    const day = 24 * 60 * 60 * 1000;
    expect(isStaleRate(published, Date.parse(published) + (STALE_AFTER_DAYS - 1) * day)).toBe(false);
    expect(isStaleRate(published, Date.parse(published) + (STALE_AFTER_DAYS + 1) * day)).toBe(true);
    expect(isStaleRate(null, Date.now())).toBe(false);
  });

  it("keeps the last known rate of a currency that could not be fetched", () => {
    const merged = mergeRates(rates, { CNY: { rate: 700, updatedAt: "2026-12-09T00:00:00.000Z" } });
    expect(merged.CNY?.rate).toBe(700);
    expect(merged.USD).toEqual(rates.USD);
  });

  it("ignores what is damaged on the device", () => {
    expect(normalizeStoredRates(null)).toEqual({});
    expect(normalizeStoredRates("x")).toEqual({});
    expect(normalizeStoredRates({ CNY: { rate: -1, updatedAt: "2026-12-08" }, USD: { rate: 4500 }, EUR: { rate: 5000, updatedAt: "not a date" }, GBP: { rate: 1, updatedAt: "2026-12-08" } })).toEqual({});
    expect(normalizeStoredRates(rates)).toEqual(rates);
  });
});
