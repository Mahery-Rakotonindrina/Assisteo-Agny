import { parseDay } from "@/lib/papers";
import type { SavedList } from "@/services/listStore";
import type { HistoryEntry } from "@/types/history";

// "Historique des prix": what a product cost each time it was bought, from the
// lines of the till receipts scanned (receipt.items, with the shop and the day)
// and from the shopping lists' ticked lines. Worked out on the device, with no
// table of its own. Pure, so it can be tested; shown by pages/prix.tsx.

/** Mass and volume units, with what one of them is in kg or in litres; anything else (piece, kapoaka…) has no price per kg. */
const MASS: Record<string, number> = { kg: 1, kilo: 1, kilos: 1, g: 0.001, gr: 0.001 };
const VOLUME: Record<string, number> = { l: 1, litre: 1, litres: 1, cl: 0.01, ml: 0.001 };

export type BaseUnit = "kg" | "L";

/** The price of one kg or one litre. */
export type PerBase = { price: number; unit: BaseUnit };

/** One purchase of a product. */
export type PricePoint = {
  at: number;
  source: "receipt" | "list";
  /** The shop, when a receipt says it. */
  merchant?: string;
  /** The price of one unit as bought (one piece, one pack…), in ariary. */
  unitPrice: number;
  /** The price of the whole line. */
  total: number;
  quantity: number | null;
  unit: string | null;
  /** The price of a kg or a litre, when the quantity and the unit allow it. */
  perBase: PerBase | null;
  /** The scan it comes from (receipts). */
  scanId?: string;
};

// Lower case, no accents, and the ligatures written out ("œuf" and "oeuf" meet).
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae");

/** A plural word as its singular, for the words that are long enough not to lose their meaning ("oeufs" and "oeuf"). */
function singular(word: string) {
  if (word.length > 3 && (word.endsWith("s") || word.endsWith("x")) && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/**
 * What groups the same product: lower case, no accents, no punctuation, no
 * quantity ("5kg", "1,5 l"), singular words, in alphabetical order of words
 * ("huile de tournesol" and "Huile  Tournesol" meet). Empty when nothing is left.
 */
export function productKey(text: string): string {
  const words = fold(text)
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|kilos?|gr?|l|litres?|cl|ml)?\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((word) => word.length > 0 && !["de", "du", "des", "la", "le", "les", "d", "l", "of", "the"].includes(word))
    .map(singular);
  return [...new Set(words)].sort().join(" ");
}

/** A quantity written by hand ("2", "500 g", "1,5 kg", "3 kapoaka"): the amount and the unit; null when there is no number. */
export function parseQuantity(text: string | undefined | null): { amount: number; unit: string | null } | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*([\p{L}.]*)\s*$/u.exec(text ?? "");
  if (!match) return null;
  const amount = Number(match[1].replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2].replace(/\.$/, "");
  return { amount, unit: unit || null };
}

/** The price of a kg or a litre from a line's price, its quantity and its unit; null for a piece, or an unknown unit. */
export function perBaseOf(total: number, quantity: number | null, unit: string | null): PerBase | null {
  if (!quantity || quantity <= 0 || !unit || !(total > 0)) return null;
  const key = fold(unit).replace(/\.$/, "");
  if (key in MASS) return { price: total / (quantity * MASS[key]), unit: "kg" };
  if (key in VOLUME) return { price: total / (quantity * VOLUME[key]), unit: "L" };
  return null;
}

const positive = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** A point from a line's numbers: the total or the unit price may be missing, one gives the other. */
function point(base: Pick<PricePoint, "at" | "source" | "merchant" | "scanId">, line: { total?: number | null; unitPrice?: number | null; quantity?: number | null; unit?: string | null }): PricePoint | null {
  const quantity = positive(line.quantity) ? line.quantity : null;
  let total = positive(line.total) ? line.total : null;
  let unitPrice = positive(line.unitPrice) ? line.unitPrice : null;
  if (total === null && unitPrice !== null) total = unitPrice * (quantity ?? 1);
  if (unitPrice === null && total !== null) unitPrice = total / (quantity ?? 1);
  if (total === null || unitPrice === null) return null;
  const unit = line.unit?.trim() || null;
  return { ...base, unitPrice: Math.round(unitPrice), total: Math.round(total), quantity, unit, perBase: perBaseOf(total, quantity, unit) };
}

export type Purchase = { key: string; name: string; point: PricePoint };

/** The lines of the till receipts scanned (money paid, in ariary): an old receipt has no lines, and gives nothing. */
export function receiptPurchases(entries: Pick<HistoryEntry, "id" | "createdAt" | "analysis">[]): Purchase[] {
  const out: Purchase[] = [];
  for (const entry of entries) {
    const receipt = entry.analysis.document?.receipt;
    const items = receipt?.items;
    if (!receipt || !Array.isArray(items) || items.length === 0) continue;
    if (receipt.direction === "in" || receipt.direction === "own") continue;
    if (receipt.currency && receipt.currency.toUpperCase() !== "MGA") continue;
    const at = parseDay(receipt.date) ?? entry.createdAt;
    const merchant = receipt.merchant?.trim() || undefined;
    for (const item of items) {
      const name = (item.product ?? "").trim();
      const key = productKey(name);
      if (!key) continue;
      const built = point({ at, source: "receipt", merchant, scanId: entry.id }, item);
      if (built) out.push({ key, name, point: built });
    }
  }
  return out;
}

/** The ticked lines of the shopping lists that have a price (paid: unticked ones are only an estimate), dated by the list's last change. */
export function listPurchases(lists: Pick<SavedList, "kind" | "items" | "updatedAt" | "deletedAt">[]): Purchase[] {
  const out: Purchase[] = [];
  for (const list of lists) {
    if (list.kind !== "shopping" || list.deletedAt) continue;
    for (const item of list.items) {
      if (!item.done || !positive(item.priceMga)) continue;
      const key = productKey(item.text);
      if (!key) continue;
      const parsed = parseQuantity(item.quantity);
      const built = point({ at: list.updatedAt, source: "list" }, { total: item.priceMga, quantity: parsed?.amount ?? null, unit: parsed?.unit ?? null });
      if (built) out.push({ key, name: item.text.trim(), point: built });
    }
  }
  return out;
}

export type Evolution = { percent: number; months: number };

export type Product = {
  key: string;
  /** As the most recent purchase calls it. */
  name: string;
  /** Oldest first. */
  points: PricePoint[];
  last: PricePoint;
  /** What the series below is in: the price of a kg, of a litre, or of one unit as bought. */
  basis: BaseUnit | "unit";
  /** The purchases that can be compared with the last one (same basis), oldest first. */
  series: PricePoint[];
  lowest: number;
  highest: number;
  /** The last price per kg or per litre, when there is one. */
  perBase: PerBase | null;
  evolution: Evolution | null;
};

const DAY = 86_400_000;
/** Less than this between the first and the last purchase, a change says nothing. */
export const MIN_EVOLUTION_DAYS = 7;

/** The price a point is compared by, in its basis. */
export const comparable = (point: PricePoint, basis: BaseUnit | "unit") => (basis === "unit" ? point.unitPrice : point.perBase?.unit === basis ? point.perBase.price : null);

/** How the last price changed since the first one of the series: "+12 % in 3 months"; null with one price or less than a week. */
export function evolutionOf(series: { at: number; price: number }[]): Evolution | null {
  if (series.length < 2) return null;
  const first = series[0];
  const last = series[series.length - 1];
  if (last.at - first.at < MIN_EVOLUTION_DAYS * DAY || first.price <= 0) return null;
  return { percent: Math.round(((last.price - first.price) / first.price) * 100), months: Math.max(1, Math.round((last.at - first.at) / (30.4 * DAY))) };
}

/** The products bought, the one bought most recently first. */
export function buildProducts(purchases: Purchase[]): Product[] {
  const groups = new Map<string, Purchase[]>();
  for (const purchase of purchases) groups.set(purchase.key, [...(groups.get(purchase.key) ?? []), purchase]);
  const products: Product[] = [];
  for (const [key, group] of groups) {
    const ordered = [...group].sort((a, b) => a.point.at - b.point.at);
    const points = ordered.map((item) => item.point);
    const last = ordered[ordered.length - 1];
    // Per kg or per litre whenever the last purchase allows it: a 5 kg bag and a 1 kg one meet there.
    const basis: BaseUnit | "unit" = last.point.perBase?.unit ?? "unit";
    const series = points.filter((item) => comparable(item, basis) !== null);
    const prices = series.map((item) => comparable(item, basis)!);
    products.push({
      key,
      name: last.name.charAt(0).toLocaleUpperCase() + last.name.slice(1),
      points,
      last: last.point,
      basis,
      series,
      lowest: Math.min(...prices),
      highest: Math.max(...prices),
      perBase: last.point.perBase,
      evolution: evolutionOf(series.map((item) => ({ at: item.at, price: comparable(item, basis)! }))),
    });
  }
  return products.sort((a, b) => b.last.at - a.last.at || a.name.localeCompare(b.name));
}

/** Everything the device knows of prices: the receipts' lines and the lists' paid lines. */
export function productsFrom(entries: Pick<HistoryEntry, "id" | "createdAt" | "analysis">[], lists: Pick<SavedList, "kind" | "items" | "updatedAt" | "deletedAt">[]): Product[] {
  return buildProducts([...receiptPurchases(entries), ...listPurchases(lists)]);
}

/** The products whose name holds what was typed (no accents, any case, plural or not). Everything for an empty query. */
export function searchProducts(products: Product[], query: string): Product[] {
  const words = fold(query).split(/\s+/).filter(Boolean).map(singular);
  if (words.length === 0) return products;
  return products.filter((product) => {
    const name = fold(product.name);
    return words.every((word) => name.includes(word) || product.key.includes(word));
  });
}

export type ShopPrice = { merchant: string; price: number; at: number };

/** The last comparable price in each shop (receipts only: a list has no shop), the cheapest first. */
export function shopPrices(product: Product): ShopPrice[] {
  const latest = new Map<string, ShopPrice>();
  for (const item of product.series) {
    if (!item.merchant) continue;
    const key = fold(item.merchant).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const price = comparable(item, product.basis)!;
    const known = latest.get(key);
    if (!known || item.at >= known.at) latest.set(key, { merchant: item.merchant, price, at: item.at });
  }
  return [...latest.values()].sort((a, b) => a.price - b.price || a.merchant.localeCompare(b.merchant));
}

/** The cheapest shop, and by how much it is cheaper than the dearest one, when at least two shops are known. */
export function cheapestShop(prices: ShopPrice[]): { merchant: string; savePercent: number } | null {
  if (prices.length < 2) return null;
  const [cheapest, ...rest] = prices;
  const dearest = rest[rest.length - 1];
  return { merchant: cheapest.merchant, savePercent: Math.round(((dearest.price - cheapest.price) / dearest.price) * 100) };
}
