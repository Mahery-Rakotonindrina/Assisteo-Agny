import { describe, expect, it } from "vitest";
import { discoverCards, discoverFeatures } from "@/lib/discoverFeatures";
import { defaultFeatureSettings, featureFromConfig, type FeatureSettings, type PlanFeature } from "@/lib/plans";

const shown = (cards: ReturnType<typeof discoverCards>) => cards.map((card) => card.feature);
const labelOf = (cards: ReturnType<typeof discoverCards>, feature: PlanFeature) => cards.find((card) => card.feature === feature)?.from;

/** The default settings, with a feature's mode changed. */
function withMode(feature: PlanFeature, mode: "on" | "test" | "off"): FeatureSettings {
  return { ...defaultFeatureSettings, featureStatus: { ...defaultFeatureSettings.featureStatus, [feature]: { mode, testers: ["a@b.mg"] } } };
}

/** The default settings, with a feature kept for the Admin. */
function adminOnly(feature: PlanFeature): FeatureSettings {
  const features = Object.fromEntries(Object.entries(defaultFeatureSettings.features).map(([plan, list]) => [plan, plan === "unlimited" ? list : list.filter((item) => item !== feature)])) as FeatureSettings["features"];
  return { ...defaultFeatureSettings, features };
}

/** The default settings, with a feature ticked from `plan` up. */
function openFrom(feature: PlanFeature, from: "lite" | "premium"): FeatureSettings {
  const ladder = ["lite", "premium", "pro", "unlimited"] as const;
  const features = { ...defaultFeatureSettings.features };
  for (const plan of ladder.slice(ladder.indexOf(from))) features[plan] = [...new Set([...features[plan], feature])];
  return { ...defaultFeatureSettings, features };
}

describe("discoverCards", () => {
  it("before the settings: the built-in ladder, unlabelled", () => {
    const cards = discoverCards(null);
    expect(cards.every((card) => card.from === null)).toBe(true);
    expect(shown(cards)).toContain("garage");
    expect(shown(cards)).toContain("expenses");
    expect(shown(cards)).toContain("loans");
  });

  it("with the default settings: the same cards, each with its lowest plan", () => {
    const cards = discoverCards(featureFromConfig(defaultFeatureSettings));
    expect(shown(cards)).toEqual(shown(discoverCards(null)));
    expect(labelOf(cards, "garage")).toBe("premium");
    expect(labelOf(cards, "reminders")).toBe("lite");
    expect(labelOf(cards, "reseller")).toBe("pro");
    expect(labelOf(cards, "plants")).toBe("lite");
    expect(labelOf(cards, "expenses")).toBe("lite");
    expect(labelOf(cards, "loans")).toBe("premium");
  });

  it("hides a feature switched off or in test", () => {
    expect(shown(discoverCards(featureFromConfig(withMode("garage", "off"))))).not.toContain("garage");
    expect(shown(discoverCards(featureFromConfig(withMode("pdfExport", "test"))))).not.toContain("pdfExport");
  });

  it("hides an Admin-only feature, and shows it once a sold plan has it", () => {
    expect(shown(discoverCards(featureFromConfig(adminOnly("loans"))))).not.toContain("loans");
    expect(labelOf(discoverCards(featureFromConfig(openFrom("loans", "lite"))), "loans")).toBe("lite");
  });

  it("keeps the page order, and the built-in plan for a feature an older server leaves out", () => {
    const cards = discoverCards({ garage: "lite" });
    expect(labelOf(cards, "garage")).toBe("lite");
    expect(labelOf(cards, "multiPage")).toBe("premium");
    const order = shown(cards).map((feature) => discoverFeatures.indexOf(feature));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
