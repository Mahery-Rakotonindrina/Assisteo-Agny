import { describe, expect, it } from "vitest";
import fr from "@/locales/fr.json";
import { defaultFeatureSettings, featureFromConfig, type PlanFeature } from "@/lib/plans";
import { allSeen, firstSeen, homeNews, isNewcomer, shownNews, unseenNews, whatsNew, WHATS_NEW_HOME, type WhatsNewEntry } from "@/lib/whatsNew";

const everything = () => true;
const entry = (id: string, feature?: PlanFeature): WhatsNewEntry => ({ id, date: "2026-12-01", text: `whatsNew.items.${id}`, href: "/", feature });

/** Shown by the offers' settings, as the app gets them (featureFrom: null while off or in test). */
function shownWith(modes: Partial<Record<PlanFeature, "on" | "test" | "off">>) {
  const featureStatus = { ...defaultFeatureSettings.featureStatus };
  for (const [feature, mode] of Object.entries(modes)) featureStatus[feature as PlanFeature] = { mode, testers: [] };
  const from = featureFromConfig({ ...defaultFeatureSettings, featureStatus });
  return (feature: PlanFeature) => from[feature] !== null;
}

describe("whatsNew", () => {
  it("has unique ids, newest first, a text for each and an app screen", () => {
    expect(new Set(whatsNew.map((item) => item.id)).size).toBe(whatsNew.length);
    const dates = whatsNew.map((item) => item.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    const texts = fr as unknown as Record<string, unknown>;
    for (const item of whatsNew) {
      expect(item.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(item.href.startsWith("/")).toBe(true);
      const node = item.text.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], texts) as Record<string, string> | undefined;
      expect(typeof node?.title, item.id).toBe("string");
      expect(typeof node?.body, item.id).toBe("string");
    }
  });

  it("keeps the ones not seen, in order", () => {
    const entries = [entry("a"), entry("b"), entry("c")];
    expect(unseenNews(entries, ["b"], everything).map((item) => item.id)).toEqual(["a", "c"]);
    expect(unseenNews(entries, ["a", "b", "c"], everything)).toEqual([]);
  });

  it("shows three at most on the home card, and says when there are more", () => {
    const entries = ["a", "b", "c", "d"].map((id) => entry(id));
    expect(WHATS_NEW_HOME).toBe(3);
    expect(homeNews(entries, [], everything)).toEqual({ items: entries.slice(0, 3), more: true });
    expect(homeNews(entries, ["a"], everything)).toEqual({ items: entries.slice(1), more: false });
    expect(homeNews(entries, ["a", "b", "c", "d"], everything)).toBeNull();
  });

  it("hides a feature that is off or in test, keeps one sold or without a feature", () => {
    const entries = [entry("loans", "loans"), entry("expenses", "expenses"), entry("search")];
    expect(shownNews(entries, shownWith({ loans: "off" })).map((item) => item.id)).toEqual(["expenses", "search"]);
    expect(shownNews(entries, shownWith({ expenses: "test" })).map((item) => item.id)).toEqual(["loans", "search"]);
    expect(shownNews(entries, shownWith({})).map((item) => item.id)).toEqual(["loans", "expenses", "search"]);
    // Hidden ones never fill the card.
    expect(homeNews([entry("loans", "loans")], [], shownWith({ loans: "off" }))).toBeNull();
  });

  it("marks everything seen for a newcomer, the first time only", () => {
    expect(isNewcomer({ hasData: false, onboardingDone: true, isDesktop: false })).toBe(true);
    expect(isNewcomer({ hasData: true, onboardingDone: false, isDesktop: false })).toBe(true);
    // A computer never shows the walkthrough: only the data counts.
    expect(isNewcomer({ hasData: true, onboardingDone: false, isDesktop: true })).toBe(false);
    expect(isNewcomer({ hasData: true, onboardingDone: true, isDesktop: false })).toBe(false);

    expect(firstSeen(null, true)).toEqual(whatsNew.map((item) => item.id));
    // Someone who used the app: everything is new.
    expect(firstSeen(null, false)).toBeNull();
    // Already decided on this device: what is stored stays.
    expect(firstSeen([], true)).toBeNull();
  });

  it("“C'est vu” marks every entry, hidden ones too, and keeps older ids", () => {
    const entries = [entry("a"), entry("b", "loans")];
    expect(allSeen(null, entries)).toEqual(["a", "b"]);
    expect(allSeen(["old", "a"], entries)).toEqual(["old", "a", "b"]);
  });
});
