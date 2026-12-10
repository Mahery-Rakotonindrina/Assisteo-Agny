import type { ForeignCurrency } from "@/lib/money";
import type { FxResponse } from "@/pages/api/fx";
import { mergeRates, normalizeStoredRates, type StoredRates } from "@/lib/currencyConvert";
import { httpClient } from "./httpClient";

// Today's rate to the ariary (GET /api/fx), once per app session, and the
// rate the user prefers (their forwarder's), remembered on this device.

const foreignCurrencies: ForeignCurrency[] = ["CNY", "USD", "EUR"];
const requests = new Map<ForeignCurrency, Promise<FxResponse | null>>();

export function marketRate(currency: ForeignCurrency) {
  let request = requests.get(currency);
  if (!request) {
    request = httpClient.get<FxResponse>(`/api/fx?from=${currency}`).catch(() => {
      requests.delete(currency);
      return null;
    });
    requests.set(currency, request);
  }
  return request;
}

const key = (currency: ForeignCurrency) => `fx.own.${currency}`;

export function ownRate(currency: ForeignCurrency): number | null {
  try {
    const value = Number(localStorage.getItem(key(currency)));
    return value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function rememberOwnRate(currency: ForeignCurrency, rate: number | null) {
  try {
    if (rate && rate > 0) localStorage.setItem(key(currency), String(rate));
    else localStorage.removeItem(key(currency));
  } catch {
    // Private mode: not remembered.
  }
}

// The converter's rates, kept with their date so it still works offline.

const RATES_KEY = "fx.rates";

export function storedRates(): StoredRates {
  try {
    return normalizeStoredRates(JSON.parse(localStorage.getItem(RATES_KEY) ?? "null"));
  } catch {
    return {};
  }
}

/** Today's rates when the network answers, else the last known ones (kept on the device after each answer). */
export async function loadRates(): Promise<{ rates: StoredRates; fresh: boolean }> {
  const stored = storedRates();
  const answers = await Promise.all(foreignCurrencies.map((currency) => marketRate(currency)));
  const fresh: StoredRates = {};
  answers.forEach((answer, index) => {
    if (answer && answer.rate > 0) fresh[foreignCurrencies[index]] = { rate: answer.rate, updatedAt: answer.updatedAt };
  });
  const rates = mergeRates(stored, fresh);
  if (Object.keys(fresh).length > 0) {
    try {
      localStorage.setItem(RATES_KEY, JSON.stringify(rates));
    } catch {
      // Private mode: not remembered.
    }
  }
  return { rates, fresh: Object.keys(fresh).length === foreignCurrencies.length };
}
