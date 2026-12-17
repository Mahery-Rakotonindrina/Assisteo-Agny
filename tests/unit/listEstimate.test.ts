import { describe, expect, it } from "vitest";
import { estimateLine, estimateList } from "@/lib/listEstimate";
import { buildProducts, perBaseOf, productKey, type Purchase } from "@/lib/priceHistory";

const day = (month: number, date: number) => new Date(2026, month, date, 12).getTime();

/** A purchase of a product: the line's total, with its quantity and unit, in a shop. */
function buy(name: string, total: number, at: number, merchant?: string, quantity: number | null = 1, unit: string | null = null): Purchase {
  return { key: productKey(name), name, point: { at, source: "receipt", merchant, unitPrice: Math.round(total / (quantity ?? 1)), total, quantity, unit, perBase: perBaseOf(total, quantity, unit) } };
}

const item = (id: string, text: string, quantity?: string, extra: { done?: boolean; priceMga?: number } = {}) => ({ id, text, quantity, done: false, ...extra });

describe("the price of one line", () => {
  const rice = buildProducts([buy("Riz", 4000, day(0, 1), "A", 2, "kg"), buy("Riz", 5000, day(1, 1), "A", 2, "kg")]);

  it("uses the price per kg when the list's quantity has a mass unit", () => {
    expect(estimateLine(rice[0], "1 kg")).toBe(2500);
    expect(estimateLine(rice[0], "500 g")).toBe(1250);
    expect(estimateLine(rice[0], "1,5 kg")).toBe(3750);
  });

  it("takes the last total when the quantity cannot be compared", () => {
    expect(estimateLine(rice[0], undefined)).toBe(5000);
    expect(estimateLine(rice[0], "3")).toBe(5000);
    expect(estimateLine(rice[0], "1 L")).toBe(5000);
  });

  it("uses the price per piece, or per unit of the last purchase", () => {
    const eggs = buildProducts([buy("Oeufs", 1200, day(0, 1), "A", 6, null)]);
    expect(estimateLine(eggs[0], "12")).toBe(2400);
    expect(estimateLine(eggs[0], undefined)).toBe(200);
    const kapoaka = buildProducts([buy("Haricots", 900, day(0, 1), "A", 3, "kapoaka")]);
    expect(estimateLine(kapoaka[0], "2 Kapoaka")).toBe(600);
    expect(estimateLine(kapoaka[0], "2 kg")).toBe(300);
  });
});

describe("the estimate of a list", () => {
  const products = buildProducts([buy("Riz", 5000, day(1, 1), "A", 2, "kg"), buy("Huile", 4500, day(1, 1), "A"), buy("Oeufs", 1200, day(1, 1), "A", 6)]);

  it("matches names with accents, case and plurals, and says how many are priced", () => {
    const result = estimateList([item("1", "RIZ", "2 kg"), item("2", "huile"), item("3", "œuf", "6"), item("4", "Savon")], products);
    expect(result.lines).toEqual({ "1": 5000, "2": 4500, "3": 1200 });
    expect(result.total).toBe(10700);
    expect(result.priced).toBe(3);
    expect(result.open).toBe(4);
  });

  it("leaves out the ticked articles", () => {
    const result = estimateList([item("1", "Riz", "1 kg", { done: true }), item("2", "Huile")], products);
    expect(result.lines).toEqual({ "2": 4500 });
    expect(result.open).toBe(1);
    expect(result.total).toBe(4500);
  });

  it("gives nothing for an unknown product, and a zero total when nothing is priced", () => {
    const result = estimateList([item("1", "Savon"), item("2", "Sel")], products);
    expect(result.lines).toEqual({});
    expect(result.total).toBe(0);
    expect(result.priced).toBe(0);
    expect(estimateList([], products).open).toBe(0);
  });

  it("keeps a price typed by the user, counted but not estimated again", () => {
    const result = estimateList([item("1", "Huile", undefined, { priceMga: 3000 }), item("2", "Savon")], products);
    expect(result.lines).toEqual({});
    expect(result.total).toBe(3000);
    expect(result.priced).toBe(1);
  });
});

describe("the cheapest shop", () => {
  // Rice and oil in A and B (B cheaper), sugar in A only.
  const products = buildProducts([
    buy("Riz", 5000, day(1, 1), "A", 1, "kg"),
    buy("Riz", 4000, day(1, 2), "B", 1, "kg"),
    buy("Huile", 6000, day(1, 1), "A"),
    buy("Huile", 5500, day(1, 2), "B"),
    buy("Sucre", 3000, day(1, 1), "A", 1, "kg"),
  ]);

  it("names the shop that costs less on the same articles, with the saving", () => {
    const result = estimateList([item("1", "Riz", "2 kg"), item("2", "Huile")], products);
    expect(result.shop).toMatchObject({ merchant: "B", cost: 13500, save: 2500, items: 2, of: 2 });
  });

  it("compares on the articles every shop knows, not on a shop's extra ones", () => {
    const result = estimateList([item("1", "Riz", "1 kg"), item("2", "Huile"), item("3", "Sucre", "1 kg")], products);
    // Sugar is only in A: left out, so A is not penalised for knowing more.
    expect(result.shop).toMatchObject({ merchant: "B", items: 2, of: 3, save: 1500 });
  });

  it("says nothing when the shops know too few of the articles", () => {
    // Three articles of known products, B knows two of them: half is enough.
    expect(estimateList([item("1", "Riz", "1 kg"), item("2", "Sucre", "1 kg"), item("3", "Sel"), item("4", "Huile")], products).shop?.items).toBe(2);
    // Five known articles, B knows two: under half, so no comparison.
    const many = [item("1", "Riz", "1 kg"), item("2", "Huile"), item("3", "Sucre", "1 kg"), item("4", "Sucre", "2 kg"), item("5", "Sucre", "3 kg")];
    expect(estimateList(many, products).shop).toBeNull();
  });

  it("says nothing with one shop, with no shop name, or with the same cost", () => {
    const one = buildProducts([buy("Riz", 5000, day(1, 1), "A", 1, "kg"), buy("Huile", 6000, day(1, 1), "A")]);
    expect(estimateList([item("1", "Riz", "1 kg"), item("2", "Huile")], one).shop).toBeNull();
    const noShop = buildProducts([buy("Riz", 5000, day(1, 1), undefined, 1, "kg"), buy("Huile", 6000, day(1, 1))]);
    expect(estimateList([item("1", "Riz", "1 kg"), item("2", "Huile")], noShop).shop).toBeNull();
    const same = buildProducts([buy("Riz", 5000, day(1, 1), "A", 1, "kg"), buy("Riz", 5000, day(1, 2), "B", 1, "kg"), buy("Huile", 6000, day(1, 1), "A"), buy("Huile", 6000, day(1, 2), "B")]);
    expect(estimateList([item("1", "Riz", "1 kg"), item("2", "Huile")], same).shop).toBeNull();
  });

  it("ignores the ticked articles and merges the spellings of a shop", () => {
    const spelled = buildProducts([buy("Riz", 5000, day(1, 1), "Jumbo", 1, "kg"), buy("Riz", 4000, day(1, 2), "Shoprite", 1, "kg"), buy("Huile", 6000, day(1, 1), "JUMBO"), buy("Huile", 5000, day(1, 2), "Shoprite")]);
    expect(estimateList([item("1", "Riz", "1 kg"), item("2", "Huile")], spelled).shop).toMatchObject({ merchant: "Shoprite", save: 2000 });
    expect(estimateList([item("1", "Riz", "1 kg", { done: true }), item("2", "Huile")], spelled).shop).toBeNull();
  });
});
