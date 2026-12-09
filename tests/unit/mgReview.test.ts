import { describe, expect, it } from "vitest";
import { applyCorrections, texts } from "@/scripts/lib/localeParts.mjs";

const fr = { home: { title: "Bonjour {name}", pay: "Payer avec MVola" }, tips: ["Un", "Deux"] };
const mg = { home: { title: "Manao ahoana {name}", pay: "Mandoa amin'ny MVola" }, tips: ["Iray", "Roa"] };

describe("the Malagasy review", () => {
  it("lists every text once, an array's items one by one", () => {
    expect(texts(fr)).toEqual([
      ["home.title", "Bonjour {name}"],
      ["home.pay", "Payer avec MVola"],
      ["tips.0", "Un"],
      ["tips.1", "Deux"],
    ]);
  });

  it("applies a correction, an array item included, and keeps the rest", () => {
    const { dict, applied, refused } = applyCorrections(fr, mg, [
      ["home.title", "  Salama {name} \n"],
      ["tips.1", "Roa izy"],
    ]);
    expect(applied).toEqual(["home.title", "tips.1"]);
    expect(refused).toEqual([]);
    expect(dict).toEqual({ home: { title: "Salama {name}", pay: "Mandoa amin'ny MVola" }, tips: ["Iray", "Roa izy"] });
    // The translation given is never changed in place.
    expect(mg.home.title).toBe("Manao ahoana {name}");
  });

  it("skips a correction that changes nothing", () => {
    expect(applyCorrections(fr, mg, [["tips.0", "Iray"]])).toMatchObject({ applied: [], refused: [] });
  });

  it("refuses an unknown key, a lost placeholder or a lost protected name", () => {
    const { dict, applied, refused } = applyCorrections(fr, mg, [
      ["home.nope", "Tsy misy"],
      ["home", "Trano"],
      ["home.title", "Salama"],
      ["home.pay", "Mandoa amin'ny finday"],
    ]);
    expect(applied).toEqual([]);
    expect(refused.map(([key]) => key)).toEqual(["home.nope", "home", "home.title", "home.pay"]);
    expect(refused[2][1]).toMatch(/placeholders/);
    expect(refused[3][1]).toMatch(/MVola/);
    expect(dict).toEqual(mg);
  });
});
