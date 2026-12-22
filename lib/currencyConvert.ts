import { parseNumber, type ForeignCurrency } from "@/lib/money";

// The currency converter: yuan, dollars, euros and ariary, both ways. The
// rates are "ariary for one unit" (what /api/fx gives); a conversion between
// two foreign currencies goes through the ariary. Pure, so it can be tested.

export type ConverterCurrency = ForeignCurrency | "MGA";
export const converterCurrencies: ConverterCurrency[] = ["MGA", "CNY", "USD", "EUR"];

export type StoredRate = { rate: number; updatedAt: string };
export type StoredRates = Partial<Record<ForeignCurrency, StoredRate>>;

/** After this many days, the rate is shown as old (the source updates once a day). */
export const STALE_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const foreign = ["CNY", "USD", "EUR"] as const;

/** What was stored on the device (maybe damaged, maybe by another version), as safe rates. */
export function normalizeStoredRates(value: unknown): StoredRates {
  const rates: StoredRates = {};
  if (!value || typeof value !== "object") return rates;
  for (const currency of foreign) {
    const item = (value as Record<string, unknown>)[currency];
    if (!item || typeof item !== "object") continue;
    const { rate, updatedAt } = item as Partial<StoredRate>;
    if (typeof rate === "number" && Number.isFinite(rate) && rate > 0 && typeof updatedAt === "string" && !Number.isNaN(Date.parse(updatedAt))) rates[currency] = { rate, updatedAt };
  }
  return rates;
}

/** Fresh rates over the stored ones: a currency that could not be fetched keeps its last known rate. */
export function mergeRates(stored: StoredRates, fresh: StoredRates): StoredRates {
  return { ...stored, ...fresh };
}

/** The ariary a unit of the currency is worth (1 for the ariary itself); null when unknown. */
function unitInAriary(currency: ConverterCurrency, rates: StoredRates): number | null {
  if (currency === "MGA") return 1;
  return rates[currency]?.rate ?? null;
}

/** Amount typed by the user ("12,5", "1 200", "1.234,50") as a number; null when empty or not positive. */
export function parseTypedAmount(text: string): number | null {
  const value = parseNumber(text);
  return value !== null && value > 0 ? value : null;
}

/** The ariary in whole numbers, the other currencies to the cent. */
export function roundFor(value: number, currency: ConverterCurrency): number {
  return currency === "MGA" ? Math.round(value) : Math.round(value * 100) / 100;
}

/** The amount in another currency, rounded for it; null when the amount is not usable or a rate is missing. */
export function convertAmount(amount: number | null, from: ConverterCurrency, to: ConverterCurrency, rates: StoredRates): number | null {
  if (amount === null || !Number.isFinite(amount) || amount < 0) return null;
  if (from === to) return roundFor(amount, to);
  const fromRate = unitInAriary(from, rates);
  const toRate = unitInAriary(to, rates);
  if (!fromRate || !toRate) return null;
  return roundFor((amount * fromRate) / toRate, to);
}

/** The rate behind a pair, as "1 unit of `from` = N units of `to`"; null when unknown. */
export function pairRate(from: ConverterCurrency, to: ConverterCurrency, rates: StoredRates): number | null {
  const fromRate = unitInAriary(from, rates);
  const toRate = unitInAriary(to, rates);
  if (!fromRate || !toRate || from === to) return from === to ? 1 : null;
  return fromRate / toRate;
}

/** When the oldest rate the pair relies on was published (ISO); null when the pair has none. */
export function pairUpdatedAt(from: ConverterCurrency, to: ConverterCurrency, rates: StoredRates): string | null {
  const dates = [from, to].flatMap((currency) => (currency === "MGA" ? [] : rates[currency] ? [rates[currency].updatedAt] : []));
  if (dates.length === 0) return null;
  return dates.reduce((oldest, date) => (Date.parse(date) < Date.parse(oldest) ? date : oldest));
}

/** Whether a rate published at `updatedAt` is too old to trust without saying so. */
export function isStaleRate(updatedAt: string | null, now: number): boolean {
  if (!updatedAt) return false;
  return now - Date.parse(updatedAt) > STALE_AFTER_DAYS * DAY_MS;
}

/** The rate of a pair the way people know it: "1 ¥ = 600 Ar", whichever way the conversion goes (the ariary is always on the right). */
export function readableRate(from: ConverterCurrency, to: ConverterCurrency, rates: StoredRates): { unit: ConverterCurrency; other: ConverterCurrency; rate: number } | null {
  const [unit, other] = from === "MGA" ? [to, from] : [from, to];
  const rate = pairRate(unit, other, rates);
  return rate === null ? null : { unit, other, rate };
}
