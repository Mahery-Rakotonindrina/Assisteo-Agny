// "Nouveautés": what arrived in the app, shown once on the home screen to
// people who already used it (newcomers have the Discover page instead), and
// all of it on /decouvrir. Pure, so it can be tested; drawn by
// components/WhatsNew, what was seen is kept by services/whatsNewSeen.ts.

import type { PlanFeature } from "@/lib/plans";

export type WhatsNewEntry = {
  /** Stable: what the device remembers as seen. Never reuse one. */
  id: string;
  /** When it arrived (YYYY-MM-DD). */
  date: string;
  /** Text key: `${text}.title` and `${text}.body`. */
  text: string;
  /** The screen it is on. */
  href: string;
  /** The plan feature it is about: hidden while off or in test, labelled with its plan otherwise. */
  feature?: PlanFeature;
};

/** Newest first. Add new ones at the top. */
export const whatsNew: readonly WhatsNewEntry[] = [
  { id: "currency-converter", date: "2026-12-09", text: "whatsNew.items.converter", href: "/parcels" },
  { id: "holidays", date: "2026-12-09", text: "whatsNew.items.holidays", href: "/agenda" },
  { id: "list-prices", date: "2026-12-08", text: "whatsNew.items.listPrices", href: "/lists" },
  { id: "expenses-lite", date: "2026-12-07", text: "whatsNew.items.expenses", href: "/expenses", feature: "expenses" },
  { id: "loans-premium", date: "2026-12-07", text: "whatsNew.items.loans", href: "/loans", feature: "loans" },
  { id: "parcel-groups", date: "2026-12-01", text: "whatsNew.items.parcels", href: "/parcels" },
  { id: "price-history", date: "2026-12-01", text: "whatsNew.items.prices", href: "/prix" },
  { id: "meters", date: "2026-11-30", text: "whatsNew.items.meters", href: "/papers?tab=meters" },
  { id: "agenda", date: "2026-11-17", text: "whatsNew.items.agenda", href: "/agenda" },
  { id: "search", date: "2026-11-17", text: "whatsNew.items.search", href: "/recherche" },
  { id: "health", date: "2026-11-10", text: "whatsNew.items.health", href: "/sante" },
];

/** At most this many on the home card; "Tout voir" leads to the rest. */
export const WHATS_NEW_HOME = 3;

/** Where "Tout voir" leads: the section of the Discover page. */
export const WHATS_NEW_HREF = "/decouvrir#nouveautes";

/** Whether a feature can be shown now: false while it is off or in test (no plan offers it). */
export type FeatureShown = (feature: PlanFeature) => boolean;

/** The entries that can be shown now (feature on). */
export const shownNews = (entries: readonly WhatsNewEntry[], shown: FeatureShown) => entries.filter((entry) => !entry.feature || shown(entry.feature));

/** The entries not seen yet on this device, newest first. */
export const unseenNews = (entries: readonly WhatsNewEntry[], seen: readonly string[], shown: FeatureShown) => {
  const known = new Set(seen);
  return shownNews(entries, shown).filter((entry) => !known.has(entry.id));
};

/** The home card: the first few not seen, and whether there are more ("Tout voir"). Null: no card. */
export function homeNews(entries: readonly WhatsNewEntry[], seen: readonly string[], shown: FeatureShown) {
  const unseen = unseenNews(entries, seen, shown);
  if (unseen.length === 0) return null;
  return { items: unseen.slice(0, WHATS_NEW_HOME), more: unseen.length > WHATS_NEW_HOME };
}

/**
 * Someone who has just arrived: nothing in the app yet, or the first-run
 * walkthrough not done (phones only: a computer never shows it).
 */
export const isNewcomer = ({ hasData, onboardingDone, isDesktop }: { hasData: boolean; onboardingDone: boolean; isDesktop: boolean }) => !hasData || (!onboardingDone && !isDesktop);

/**
 * What to remember the first time the device decides (`seen` null: nothing
 * stored yet): a newcomer has seen everything; someone who already used the
 * app sees it all as new (nothing stored). Null: nothing to store.
 */
export function firstSeen(seen: readonly string[] | null, newcomer: boolean, entries: readonly WhatsNewEntry[] = whatsNew): string[] | null {
  if (seen !== null || !newcomer) return null;
  return entries.map((entry) => entry.id);
}

/** "C'est vu" (or a line opened): every entry is seen, the hidden ones too (they are not news any more when switched on). */
export const allSeen = (seen: readonly string[] | null, entries: readonly WhatsNewEntry[] = whatsNew) => [...new Set([...(seen ?? []), ...entries.map((entry) => entry.id)])];
