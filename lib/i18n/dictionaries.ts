import fr from "@/locales/fr.json";
import type { Locale } from "@/i18n.config";

export type Dictionary = typeof fr;

// Only French (the default, and the static HTML) is in the app's first load:
// every other language (~230 KB each, ~60 KB over the network) is a separate
// chunk, fetched only when it is chosen. The French shows until it is there,
// and stays if it cannot be loaded.
const loaded: Partial<Record<Locale, Dictionary>> = { fr };
const loaders: Partial<Record<Locale, () => Promise<Dictionary>>> = {
  en: () => import("@/locales/en.json").then((module) => module.default),
  mg: () => import("@/locales/mg.json").then((module) => module.default),
};
const loading = new Set<Locale>();
const listeners = new Set<() => void>();

/** The dictionary of a language when it is loaded (French always is). */
export const loadedDictionary = (locale: Locale): Dictionary | undefined => loaded[locale];

export function subscribeDictionaries(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Starts loading a language's dictionary; the subscribers are told once it is there. A failure is retried on the next call. */
export function loadDictionary(locale: Locale) {
  const load = loaders[locale];
  if (!load || loaded[locale] || loading.has(locale)) return;
  loading.add(locale);
  load()
    .then((dictionary) => {
      loaded[locale] = dictionary;
      listeners.forEach((listener) => listener());
    })
    .catch(() => {
      // Offline or chunk missing: the French stays.
    })
    .finally(() => loading.delete(locale));
}
