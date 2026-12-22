import { parseQuantity, perBaseOf, productKey, shopPrices, type Product } from "@/lib/priceHistory";
import type { ListItem } from "@/services/listStore";

// "Combien va coûter ma liste": what a shopping list will cost, from the prices
// the device already knows (lib/priceHistory.ts). Pure and local, so it works
// offline and costs nothing; shown by pages/lists.tsx.

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** How many kg or litres a quantity is ("500 g" is 0.5 kg); null for a piece, or when the unit is not the product's. */
function baseAmount(product: Product, quantity: string | undefined): number | null {
  const parsed = parseQuantity(quantity);
  if (!parsed || (product.basis !== "kg" && product.basis !== "L")) return null;
  const one = perBaseOf(1, parsed.amount, parsed.unit);
  return one && one.unit === product.basis ? 1 / one.price : null;
}

/**
 * What to multiply a price in the product's basis by, for this quantity: the
 * kg or litres, or the number of pieces. Null when the quantity cannot say
 * (a piece asked for a product known per kg).
 */
function factorOf(product: Product, quantity: string | undefined): number | null {
  if (product.basis !== "unit") return baseAmount(product, quantity);
  const parsed = parseQuantity(quantity);
  if (!parsed) return 1;
  // Pieces ("3"), or the same unit as the last purchase ("3 kapoaka"); anything else says nothing: one unit.
  const same = parsed.unit === null ? product.last.unit === null : product.last.unit !== null && fold(parsed.unit) === fold(product.last.unit);
  return same ? parsed.amount : 1;
}

/** The price of one line from what is known of its product: per kg, litre or piece when the quantities allow it, otherwise the last price. */
export function estimateLine(product: Product, quantity: string | undefined): number {
  const factor = factorOf(product, quantity);
  if (factor !== null) return Math.round((product.basis === "unit" ? product.last.unitPrice : product.perBase!.price) * factor);
  return product.last.total;
}

export type CheapestShop = {
  merchant: string;
  /** What the compared articles cost there. */
  cost: number;
  /** How much less than in the dearest shop compared, on the same articles. */
  save: number;
  /** The articles compared, out of the articles of the list that have a known product. */
  items: number;
  of: number;
};

export type ListEstimate = {
  /** The estimated price of each line without a price of its own (by item id). */
  lines: Record<string, number>;
  /** The estimate of the whole list: own prices and estimated ones. Zero when nothing is priced. */
  total: number;
  /** The articles to buy that have a price (own or estimated), and all the articles to buy. */
  priced: number;
  open: number;
  shop: CheapestShop | null;
};

/**
 * The estimate of the articles not ticked yet. A line with a price typed by the
 * user keeps it; the others take the price of their product when it is known,
 * and nothing otherwise. The cheapest shop is only given when it is fair: at
 * least two shops each know half of the articles of known products (and at
 * least two), and they are compared on the articles all of them know.
 */
export function estimateList(items: Pick<ListItem, "id" | "text" | "quantity" | "priceMga" | "done">[], products: Product[]): ListEstimate {
  const byKey = new Map(products.map((product) => [product.key, product]));
  const lines: Record<string, number> = {};
  let total = 0;
  let priced = 0;
  let open = 0;
  // Per shop: the cost of each article it knows (by item id).
  const shops = new Map<string, { merchant: string; costs: Map<string, number> }>();
  let known = 0;
  for (const item of items) {
    if (item.done) continue;
    open += 1;
    const product = byKey.get(productKey(item.text));
    if (product) {
      known += 1;
      const factor = factorOf(product, item.quantity);
      if (factor !== null) {
        for (const shop of shopPrices(product)) {
          const key = fold(shop.merchant);
          const entry = shops.get(key) ?? { merchant: shop.merchant, costs: new Map<string, number>() };
          entry.costs.set(item.id, shop.price * factor);
          shops.set(key, entry);
        }
      }
    }
    if (item.priceMga && item.priceMga > 0) {
      total += item.priceMga;
      priced += 1;
    } else if (product) {
      const price = estimateLine(product, item.quantity);
      lines[item.id] = price;
      total += price;
      priced += 1;
    }
  }
  return { lines, total, priced, open, shop: cheapestForList([...shops.values()], known) };
}

/** The shop where the articles cost the least, on the articles every fair candidate knows; null when it would not be fair. */
function cheapestForList(shops: { merchant: string; costs: Map<string, number> }[], known: number): CheapestShop | null {
  const needed = Math.max(2, Math.ceil(known / 2));
  const candidates = shops.filter((shop) => shop.costs.size >= needed);
  if (candidates.length < 2) return null;
  const common = [...candidates[0].costs.keys()].filter((id) => candidates.every((shop) => shop.costs.has(id)));
  if (common.length < needed) return null;
  const costs = candidates
    .map((shop) => ({ merchant: shop.merchant, cost: Math.round(common.reduce((sum, id) => sum + shop.costs.get(id)!, 0)) }))
    .sort((a, b) => a.cost - b.cost || a.merchant.localeCompare(b.merchant));
  const save = costs[costs.length - 1].cost - costs[0].cost;
  if (save <= 0) return null;
  return { merchant: costs[0].merchant, cost: costs[0].cost, save, items: common.length, of: known };
}
