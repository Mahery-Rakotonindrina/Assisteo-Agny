import { describe, expect, it } from "vitest";
import { mockAnalysis, mockTillReceipt } from "@/lib/ai/mock";
import { normalizeStoredAnalysis, type Analysis } from "@/lib/ai/schema";
import { priceItems, searchSources } from "@/lib/globalSearch";
import { buildProducts, cheapestShop, evolutionOf, listPurchases, parseQuantity, perBaseOf, productKey, productsFrom, receiptPurchases, searchProducts, shopPrices } from "@/lib/priceHistory";

const day = (month: number, date: number) => new Date(2026, month, date, 12).getTime();

type Item = { product: string; quantity: number | null; unit: string | null; total: number | null };
const item = (product: string, total: number, quantity: number | null = 1, unit: string | null = null): Item => ({ product, quantity, unit, total });

/** A till receipt scan with these lines, on a day, at a shop. */
function receipt(id: string, date: string, merchant: string | null, items: Item[] | null, extra: Record<string, unknown> = {}) {
  const analysis = normalizeStoredAnalysis({
    ...(mockAnalysis("document", "fr") as unknown as Record<string, unknown>),
  }) as Analysis;
  analysis.document = { ...analysis.document!, receipt: { total: 1, currency: "MGA", date, merchant, payment: "cash", operator: null, category: "market", reference: null, direction: "out", fees: null, ownKind: null, items, ...extra } };
  return { id, createdAt: new Date(`${date}T10:00:00`).getTime(), analysis };
}

describe("grouping the products", () => {
  it("ignores case, accents, plurals, punctuation, quantities and small words", () => {
    expect(productKey("Riz")).toBe(productKey("  RIZ "));
    expect(productKey("Œufs")).toBe(productKey("oeuf"));
    expect(productKey("Pâtes")).toBe(productKey("pates"));
    expect(productKey("Huile de tournesol")).toBe(productKey("tournesol, huile"));
    expect(productKey("Riz 5kg")).toBe(productKey("riz"));
    expect(productKey("Lait 1,5 L")).toBe(productKey("lait"));
    expect(productKey("L’huile")).toBe(productKey("huile"));
    expect(productKey("savon")).not.toBe(productKey("sucre"));
  });

  it("is empty for a line with no name", () => {
    expect(productKey("  .. ")).toBe("");
    expect(productKey("5 kg")).toBe("");
  });

  it("puts the same product from a receipt and from a list in one history", () => {
    const entries = [receipt("a", "2026-09-10", "Jumbo", [item("riz", 4000, 1, "kg")])];
    const lists = [{ kind: "shopping" as const, updatedAt: day(10, 5), items: [{ id: "1", text: "Riz", quantity: "1 kg", priceMga: 4400, done: true }] }];
    const products = productsFrom(entries, lists);
    expect(products).toHaveLength(1);
    expect(products[0].points).toHaveLength(2);
    expect(products[0].points.map((point) => point.source)).toEqual(["receipt", "list"]);
  });
});

describe("the unit price", () => {
  it("reads a quantity written by hand", () => {
    expect(parseQuantity("2")).toEqual({ amount: 2, unit: null });
    expect(parseQuantity("500 g")).toEqual({ amount: 500, unit: "g" });
    expect(parseQuantity("1,5 kg")).toEqual({ amount: 1.5, unit: "kg" });
    expect(parseQuantity("3 kapoaka")).toEqual({ amount: 3, unit: "kapoaka" });
    expect(parseQuantity("un peu")).toBeNull();
    expect(parseQuantity(undefined)).toBeNull();
  });

  it("gives the price of a kilo or a litre when the unit is a mass or a volume", () => {
    expect(perBaseOf(22_500, 5, "kg")).toEqual({ price: 4500, unit: "kg" });
    expect(perBaseOf(2000, 500, "g")).toEqual({ price: 4000, unit: "kg" });
    expect(perBaseOf(6000, 2, "L")).toEqual({ price: 3000, unit: "L" });
    expect(perBaseOf(1500, 50, "cl")).toEqual({ price: 3000, unit: "L" });
    expect(perBaseOf(6000, 1, "pièce")).toBeNull();
    expect(perBaseOf(6000, 3, "kapoaka")).toBeNull();
    expect(perBaseOf(6000, null, "kg")).toBeNull();
  });

  it("works the unit price out of the line's total and quantity", () => {
    const [rice] = receiptPurchases([receipt("a", "2026-09-10", "Jumbo", [item("riz", 22_500, 5, "kg")])]);
    expect(rice.point.unitPrice).toBe(4500);
    expect(rice.point.perBase).toEqual({ price: 4500, unit: "kg" });
    const [soap] = receiptPurchases([receipt("b", "2026-09-10", "Jumbo", [item("savon", 6000, null, null)])]);
    expect(soap.point.unitPrice).toBe(6000);
    expect(receiptPurchases([receipt("c", "2026-09-10", "Jumbo", [{ product: "?", quantity: null, unit: null, total: null }])])).toEqual([]);
  });

  it("compares a 5 kg bag and a 1 kg one by the kilo", () => {
    const products = buildProducts(
      receiptPurchases([receipt("a", "2026-08-01", "Jumbo", [item("riz", 22_500, 5, "kg")]), receipt("b", "2026-10-01", "Score", [item("riz", 4800, 1, "kg")])]),
    );
    expect(products[0].basis).toBe("kg");
    expect(products[0].lowest).toBe(4500);
    expect(products[0].highest).toBe(4800);
    expect(products[0].perBase).toEqual({ price: 4800, unit: "kg" });
  });
});

describe("the change over time", () => {
  it("is the share between the first and the last price, with the months between them", () => {
    expect(evolutionOf([{ at: day(5, 1), price: 4000 }, { at: day(7, 1), price: 4200 }, { at: day(8, 1), price: 4480 }])).toEqual({ percent: 12, months: 3 });
    expect(evolutionOf([{ at: day(5, 1), price: 5000 }, { at: day(6, 1), price: 4500 }])).toEqual({ percent: -10, months: 1 });
    expect(evolutionOf([{ at: day(5, 1), price: 5000 }, { at: day(8, 1), price: 5000 }])?.percent).toBe(0);
  });

  it("says nothing with one price, or within a week", () => {
    expect(evolutionOf([{ at: day(5, 1), price: 4000 }])).toBeNull();
    expect(evolutionOf([{ at: day(5, 1), price: 4000 }, { at: day(5, 4), price: 9000 }])).toBeNull();
    expect(evolutionOf([])).toBeNull();
  });

  it("is on the product, from its purchases in order", () => {
    const entries = [receipt("b", "2026-09-01", "Jumbo", [item("huile", 13_440, 1, "L")]), receipt("a", "2026-06-01", "Jumbo", [item("huile", 12_000, 1, "L")])];
    const [product] = productsFrom(entries, []);
    expect(product.points.map((point) => point.total)).toEqual([12_000, 13_440]);
    expect(product.evolution).toEqual({ percent: 12, months: 3 });
    expect(product.last.total).toBe(13_440);
  });
});

describe("the sources", () => {
  it("gives nothing for an old receipt without lines, and no failure", () => {
    const old = normalizeStoredAnalysis({ ...(mockAnalysis("document", "fr") as unknown as Record<string, unknown>), document: { ...mockAnalysis("document", "fr").document!, receipt: { total: 100, currency: "MGA", date: "2026-01-01", merchant: "X", payment: "cash", operator: null, category: "market", reference: null } } });
    expect((old as Analysis).document?.receipt?.items).toBeNull();
    expect(receiptPurchases([{ id: "old", createdAt: 1, analysis: old as Analysis }])).toEqual([]);
    expect(productsFrom([receipt("n", "2026-01-01", "X", null)], [])).toEqual([]);
  });

  it("leaves out money received, money moved, and foreign currencies", () => {
    const lines = [item("riz", 4000)];
    expect(receiptPurchases([receipt("a", "2026-09-01", "X", lines, { direction: "in" })])).toEqual([]);
    expect(receiptPurchases([receipt("b", "2026-09-01", "X", lines, { direction: "own" })])).toEqual([]);
    expect(receiptPurchases([receipt("c", "2026-09-01", "X", lines, { currency: "EUR" })])).toEqual([]);
    expect(receiptPurchases([receipt("d", "2026-09-01", "X", lines, { currency: null })])).toHaveLength(1);
  });

  it("reads the lines of the demo till receipt, in both languages", () => {
    for (const locale of ["fr", "en"] as const) {
      const products = productsFrom([{ id: "demo", createdAt: day(9, 18), analysis: mockTillReceipt(locale) }], []);
      expect(products).toHaveLength(4);
      const rice = products.find((product) => product.name === (locale === "fr" ? "Riz" : "Rice"))!;
      expect(rice.last.merchant).toBe("Supermarché Analakely");
      expect(rice.perBase).toEqual({ price: 4500, unit: "kg" });
      expect(rice.last.total).toBe(22_500);
    }
  });

  it("takes only the ticked, priced lines of the shopping lists", () => {
    const lists = [
      {
        kind: "shopping" as const,
        updatedAt: day(9, 1),
        items: [
          { id: "1", text: "Sucre", quantity: "2 kg", priceMga: 16_000, done: true },
          { id: "2", text: "Sel", priceMga: 500, done: false },
          { id: "3", text: "Pain", done: true },
        ],
      },
      { kind: "todo" as const, updatedAt: day(9, 1), items: [{ id: "4", text: "Appeler", priceMga: 1000, done: true }] },
      { kind: "shopping" as const, updatedAt: day(9, 1), deletedAt: 5, items: [{ id: "5", text: "Thé", priceMga: 1000, done: true }] },
    ];
    const purchases = listPurchases(lists);
    expect(purchases.map((purchase) => purchase.key)).toEqual([productKey("sucre")]);
    expect(purchases[0].point.perBase).toEqual({ price: 8000, unit: "kg" });
    expect(purchases[0].point.unitPrice).toBe(8000);
  });
});

describe("searching and comparing shops", () => {
  const entries = [
    receipt("a", "2026-08-01", "Jumbo Score", [item("riz", 4500, 1, "kg"), item("huile", 12_000, 1, "L")]),
    receipt("b", "2026-09-01", "Shoprite", [item("riz", 4000, 1, "kg")]),
    receipt("c", "2026-10-01", "JUMBO  score", [item("riz", 4800, 1, "kg")]),
  ];
  const products = productsFrom(entries, []);

  it("finds a product by part of its name, whatever the case, accents and plural", () => {
    expect(searchProducts(products, "RIZ")).toHaveLength(1);
    expect(searchProducts(products, "huiles")).toHaveLength(1);
    expect(searchProducts(products, "hui")).toHaveLength(1);
    expect(searchProducts(products, "")).toHaveLength(2);
    expect(searchProducts(products, "café")).toEqual([]);
  });

  it("gives the last price in each shop, the cheapest first, a shop counted once whatever its spelling", () => {
    const rice = products.find((product) => product.key === productKey("riz"))!;
    const shops = shopPrices(rice);
    expect(shops.map((shop) => [shop.merchant, shop.price])).toEqual([["Shoprite", 4000], ["JUMBO  score", 4800]]);
    expect(cheapestShop(shops)).toEqual({ merchant: "Shoprite", savePercent: 17 });
  });

  it("names no cheapest shop with fewer than two shops", () => {
    const oil = products.find((product) => product.key === productKey("huile"))!;
    expect(shopPrices(oil)).toHaveLength(1);
    expect(cheapestShop(shopPrices(oil))).toBeNull();
    expect(cheapestShop([])).toBeNull();
  });

  it("makes a product found by the global search open its history", () => {
    const items = priceItems(products, { date: () => "1 oct.", money: (amount) => `${amount} Ar` });
    const [result] = searchSources([{ domain: "prices", items }], "huile");
    expect(result.domain).toBe("prices");
    expect(result.hits[0].href).toBe(`/prix?product=${encodeURIComponent(productKey("huile"))}`);
  });
});
