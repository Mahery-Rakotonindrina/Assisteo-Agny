import "fake-indexeddb/auto";
import type { NextApiRequest, NextApiResponse } from "next";
import { describe, expect, it, vi } from "vitest";
import { mockForwarderDetail, mockForwarderList } from "@/lib/ai/mock";
import { ForwarderReadingSchema, type ForwarderRow, type ParcelStatus } from "@/lib/ai/schema";
import {
  applyForwarderRow,
  FORWARDER_FEE_ID,
  FORWARDER_SCAN_ID,
  forwarderChanged,
  forwarderParcelId,
  groupParcels,
  lotForTransport,
  matchPage,
  pageRows,
  parcelFromRow,
  parcelGroup,
  passesFilters,
  statusAdvances,
  withForwarderFee,
  withPageWeight,
} from "@/lib/forwarder";
import { FREIGHT_FEE_ID } from "@/lib/parcelLots";
import { compareParcels, type ParcelInfo } from "@/lib/parcels";
import { applyForwarderPage, previewForwarderPage } from "@/services/forwarderUpdate";
import { parcelStore, type Parcel } from "@/services/parcelStore";

// The route's dependencies: an AI engine that reads two parcels, and the account's plan.
const state = vi.hoisted(() => ({ plan: "free" as string, account: false as boolean, calls: 0 }));
vi.mock("@/lib/server/redis", () => ({ redis: null }));
vi.mock("@/lib/ai/provider", () => ({
  get activeProvider() {
    return "gemini";
  },
  readForwarderPage: async () => {
    state.calls += 1;
    const { mockForwarderList: list } = await import("@/lib/ai/mock");
    return { reading: list("fr"), model: "gemini-flash-latest", usage: { inputTokens: 900, outputTokens: 300 } };
  },
}));
vi.mock("@/lib/server/plan", () => ({
  resolvePlan: async () => {
    const { defaultPlansConfig, effectiveFeatures } = await import("@/lib/plans");
    type PlanId = Parameters<typeof effectiveFeatures>[0]["plan"];
    return {
      account: state.account ? { id: "user-1", email: "a@example.com" } : null,
      current: { plan: state.plan, endsAt: null },
      features: effectiveFeatures({ plan: state.plan as PlanId, email: "a@example.com", config: defaultPlansConfig }),
      onTrial: false,
    };
  },
  limitsFor: async () => ({ scans: 60 }),
}));

const { default: forwarderRoute } = await import("@/pages/api/parcels/forwarder");

const labels = { estimate: "Estimation du transitaire", final: "Frais du transitaire" };
const NOW = new Date(2026, 10, 20, 9).getTime();

const info = (fields: Partial<ParcelInfo> = {}): ParcelInfo => ({
  platform: "Pinduoduo",
  orderNumber: null,
  trackingNumber: "773445294766417",
  carrier: "STO Express",
  status: "in_transit",
  statusLabel: "En transit",
  lastEvent: null,
  items: [{ name: "Casque", variant: null, quantity: 1, price: "¥215" }],
  total: "¥221",
  seller: null,
  orderedAt: null,
  shippedAt: null,
  estimatedDelivery: null,
  destinationCity: null,
  shippingMode: null,
  ...fields,
});

const parcel = (id: string, fields: Partial<Parcel> = {}, infoFields: Partial<ParcelInfo> = {}): Parcel => ({
  id,
  title: `Colis ${id}`,
  info: info(infoFields),
  scanIds: ["scan-1"],
  timeline: [{ at: new Date(2026, 9, 7).getTime(), status: "in_transit", statusLabel: "En transit", event: null, scanId: "scan-1" }],
  createdAt: 1,
  updatedAt: 1,
  ...fields,
});

const row = (fields: Partial<ForwarderRow> = {}): ForwarderRow => ({
  trackingNumber: "773445294766417",
  status: "in_transit",
  statusLabel: "En transit",
  mode: "sea",
  transport: "TC 10-10-26",
  quantity: 1,
  weightKg: null,
  volumeM3: null,
  estimatedFee: 88652,
  currency: "MGA",
  feeFinal: false,
  shippingMark: null,
  route: null,
  steps: [],
  ...fields,
});

describe("the groups of Mes colis", () => {
  it("puts each status in En cours, À retirer or Livrés", () => {
    const groupOf = (status: ParcelStatus, receivedAt?: number) => parcelGroup(parcel("a", { receivedAt }, { status }));
    for (const status of ["ordered", "shipped", "in_transit", "out_for_delivery", "unknown", "exception", "returned"] as const) expect(groupOf(status)).toBe("ongoing");
    expect(groupOf("pickup_ready")).toBe("pickup");
    // No forwarder: the carrier's delivered is delivered.
    expect(groupOf("delivered")).toBe("delivered");
    // Received by hand: delivered, whatever the carrier says.
    expect(groupOf("in_transit", 5)).toBe("delivered");
    expect(groupOf("pickup_ready", 5)).toBe("delivered");
  });

  it("keeps a parcel through a forwarder in progress after the carrier's delivered, until ready or received", () => {
    // Sea or air chosen, read on a scan, guessed, or a forwarder's page read: delivered = its warehouse abroad.
    expect(parcelGroup(parcel("a", { shippingMode: "sea" }, { status: "delivered" }))).toBe("ongoing");
    expect(parcelGroup(parcel("b", {}, { status: "delivered", shippingMode: "air" }))).toBe("ongoing");
    expect(parcelGroup(parcel("c", {}, { status: "delivered", trackingNumber: "SEA-YT2412345678" }))).toBe("ongoing");
    expect(parcelGroup(parcel("d", { forwarder: { readAt: 1 } }, { status: "delivered" }))).toBe("ongoing");
    expect(parcelGroup(parcel("e", { shippingMode: "sea" }, { status: "pickup_ready" }))).toBe("pickup");
    expect(parcelGroup(parcel("f", { shippingMode: "sea", receivedAt: 5 }, { status: "delivered" }))).toBe("delivered");
  });

  it("combines the status filter with sea or air", () => {
    const sea = parcel("a", {}, { shippingMode: "sea" });
    const air = parcel("b", { shippingMode: "air" });
    const seaReady = parcel("c", {}, { shippingMode: "sea", status: "pickup_ready" });
    const all = [sea, air, seaReady];
    const pick = (group: "all" | "ongoing" | "pickup" | "delivered", mode: "all" | "sea" | "air") => all.filter((item) => passesFilters(item, { group, mode })).map((item) => item.id);
    expect(pick("all", "all")).toEqual(["a", "b", "c"]);
    expect(pick("ongoing", "all")).toEqual(["a", "b"]);
    expect(pick("ongoing", "sea")).toEqual(["a"]);
    expect(pick("pickup", "sea")).toEqual(["c"]);
    expect(pick("pickup", "air")).toEqual([]);
    expect(pick("all", "air")).toEqual(["b"]);
  });

  it("keeps the list's order inside each group", () => {
    const problem = parcel("p", {}, { status: "exception" });
    const shipped = parcel("s", {}, { status: "shipped" });
    const out = parcel("o", {}, { status: "out_for_delivery" });
    const ready = parcel("r", {}, { status: "pickup_ready" });
    const received = parcel("x", { receivedAt: 10 });
    const delivered = parcel("d", {}, { status: "delivered" });
    const warehouse = parcel("w", { shippingMode: "sea" }, { status: "delivered" });
    const groups = groupParcels([received, out, ready, shipped, delivered, warehouse, problem], compareParcels);
    expect(groups.ongoing.map((item) => item.id)).toEqual(["p", "s", "o", "w"]);
    expect(groups.pickup.map((item) => item.id)).toEqual(["r"]);
    // Not received first, then the received ones.
    expect(groups.delivered.map((item) => item.id)).toEqual(["d", "x"]);
  });
});

describe("a forwarder's page", () => {
  it("validates the demo list and detail, never with a phone number", () => {
    for (const locale of ["fr", "en"] as const) {
      const list = ForwarderReadingSchema.parse(mockForwarderList(locale));
      const detail = ForwarderReadingSchema.parse(mockForwarderDetail(locale));
      expect(list.parcels).toHaveLength(4);
      expect(detail.parcels).toHaveLength(1);
      expect(detail.parcels[0]).toMatchObject({ weightKg: 2.8, volumeM3: 0.05, shippingMark: "MAHERY", transport: "TC 10-10-26" });
      expect(JSON.stringify([list, detail])).not.toMatch(/034|\*\*\*\*/);
    }
  });

  it("keeps the first parcel only without several at once, one per number", () => {
    const reading = { forwarder: "Importation Express", parcels: [row(), row({ trackingNumber: "7734 4529 4766 417" }), row({ trackingNumber: "JT5539788263753" })] };
    expect(pageRows(reading, true)).toEqual({ rows: [reading.parcels[0], reading.parcels[2]], truncated: false });
    expect(pageRows(reading, false)).toEqual({ rows: [reading.parcels[0]], truncated: true });
    expect(pageRows({ forwarder: null, parcels: [row()] }, false).truncated).toBe(false);
  });

  it("matches by tracking number only, spaces and case aside, and tells the new numbers", () => {
    const spaced = parcel("a", {}, { trackingNumber: "7734 4529 4766 417", orderNumber: "ORDER-1" });
    const lower = parcel("b", {}, { trackingNumber: "jt5539788263753" });
    const other = parcel("c", {}, { trackingNumber: "999" });
    const { matches, unknown } = matchPage([spaced, lower, other], [row(), row({ trackingNumber: "JT5539788263753" }), row({ trackingNumber: "SF1477889900112" })]);
    expect(matches.map((match) => match.parcels.map((item) => item.id))).toEqual([["a"], ["b"]]);
    expect(unknown.map((item) => item.trackingNumber)).toEqual(["SF1477889900112"]);
  });

  it("updates what the page tells, never what the user typed", () => {
    const typed = parcel("a", {
      title: "Casque de Rakoto",
      client: "Rakoto",
      priceMga: 50000,
      shippingMode: "air",
      fees: [{ id: "customs", label: "Douane", amountMga: 12000 }],
      salePriceMga: 90000,
    });
    const detail = mockForwarderDetail("fr").parcels[0];
    const next = applyForwarderRow(typed, detail, "Importation Express", NOW, labels);
    expect(next).toMatchObject({ title: "Casque de Rakoto", client: "Rakoto", priceMga: 50000, shippingMode: "air", salePriceMga: 90000 });
    expect(next.info).toMatchObject({ items: typed.info.items, carrier: "STO Express", shippingMode: "sea", lastEvent: { description: "Transit", location: null, at: "2026-10-10" } });
    expect(next.forwarder).toMatchObject({ name: "Importation Express", transport: "TC 10-10-26", weightKg: 2.8, volumeM3: 0.05, quantity: 1, shippingMark: "MAHERY", route: "CHINA → MADAGASCAR", readAt: NOW });
    expect(next.fees).toEqual([{ id: "customs", label: "Douane", amountMga: 12000 }, { id: FORWARDER_FEE_ID, label: labels.estimate, amountMga: 88652 }]);
    // The dated steps join the timeline in order; those to come do not.
    expect(next.timeline.map((item) => [item.status, item.event?.at ?? null, item.scanId])).toEqual([
      ["in_transit", null, "scan-1"],
      ["shipped", "2026-10-09", FORWARDER_SCAN_ID],
      ["in_transit", "2026-10-10", FORWARDER_SCAN_ID],
    ]);
    // Read again: nothing more.
    expect(forwarderChanged(next, applyForwarderRow(next, detail, "Importation Express", NOW + 1000, labels))).toBe(false);
  });

  it("moves the status on only forward", () => {
    const ready = parcel("a", {}, { status: "pickup_ready", statusLabel: "À retirer" });
    expect(statusAdvances(ready, row())).toBe(false);
    expect(applyForwarderRow(ready, row(), null, NOW, labels).info.status).toBe("pickup_ready");
    const moving = parcel("b");
    const next = applyForwarderRow(moving, row({ status: "pickup_ready", statusLabel: "À retirer" }), null, NOW, labels);
    expect(next.info).toMatchObject({ status: "pickup_ready", statusLabel: "À retirer" });
    expect(next.timeline.at(-1)).toMatchObject({ at: NOW, status: "pickup_ready", scanId: FORWARDER_SCAN_ID });
    // Nothing said, or unknown: the status stays.
    expect(applyForwarderRow(moving, row({ status: null }), null, NOW, labels).info.status).toBe("in_transit");
    expect(applyForwarderRow(moving, row({ status: "unknown" }), null, NOW, labels).info.status).toBe("in_transit");
  });

  it("never takes a step to come for the current status (the detail page: in transit, pick-up to come)", () => {
    const detail = mockForwarderDetail("fr").parcels[0];
    // The AI copied the last step, "Retrait · À venir", as the status.
    const misread = { ...detail, status: "pickup_ready" as const, statusLabel: "À venir" };
    const followed = parcel("a");
    expect(statusAdvances(followed, misread)).toBe(false);
    const next = applyForwarderRow(followed, misread, "Importation Express", NOW, labels);
    expect(next.info.status).toBe("in_transit");
    expect(parcelGroup(next)).toBe("ongoing");
    // Dated, the pick-up step is real.
    const ready = { ...misread, steps: misread.steps.map((step) => (step.status === "pickup_ready" ? { ...step, at: "2026-11-28" } : step)) };
    expect(statusAdvances(followed, ready)).toBe(true);
  });

  it("never moves the status back, even with a later date", () => {
    const ready = parcel("a", {}, { status: "pickup_ready", statusLabel: "À retirer", lastEvent: { description: "Arrivé", location: null, at: "2026-11-01 10:00" } });
    const later = row({ status: "in_transit", steps: [{ label: "Transit", status: "in_transit", at: "2026-11-20" }] });
    expect(statusAdvances(ready, later)).toBe(false);
    expect(applyForwarderRow(ready, later, null, NOW, labels).info.status).toBe("pickup_ready");
    // From the destination, ready to pick up moves on.
    expect(statusAdvances(parcel("b", {}, { status: "out_for_delivery" }), row({ status: "pickup_ready" }))).toBe(true);
  });

  it("goes on after a carrier's delivered abroad, not after the forwarder's own", () => {
    const warehouse = parcel("a", {}, { status: "delivered" });
    expect(statusAdvances(warehouse, row())).toBe(true);
    const next = applyForwarderRow(warehouse, row(), null, NOW, labels);
    expect(next.info.status).toBe("in_transit");
    expect(statusAdvances(applyForwarderRow(next, row({ status: "delivered" }), null, NOW, labels), row())).toBe(false);
    // Received by hand: never back on its way.
    expect(statusAdvances(parcel("b", { receivedAt: 5 }, { status: "delivered" }), row())).toBe(false);
  });

  it("writes the estimate, then the final amount, never over the user's", () => {
    const first = applyForwarderRow(parcel("a"), row(), null, NOW, labels);
    expect(first.fees).toEqual([{ id: FORWARDER_FEE_ID, label: labels.estimate, amountMga: 88652 }]);
    const final = applyForwarderRow(first, row({ estimatedFee: 91000, feeFinal: true }), null, NOW, labels);
    expect(final.fees).toEqual([{ id: FORWARDER_FEE_ID, label: labels.final, amountMga: 91000 }]);
    expect(final.forwarder).toMatchObject({ feeMga: 91000, feeFinal: true });
    // A later estimate never replaces the final amount.
    expect(applyForwarderRow(final, row({ estimatedFee: 80000 }), null, NOW, labels).fees).toEqual(final.fees);
    // An amount the user changed stays.
    const typed = { ...first, fees: [{ id: FORWARDER_FEE_ID, label: labels.estimate, amountMga: 85000 }] };
    expect(applyForwarderRow(typed, row({ estimatedFee: 91000, feeFinal: true }), null, NOW, labels).fees).toEqual(typed.fees);
    // Beside the user's freight by the kilo, it would count twice.
    const freight = parcel("b", { fees: [{ id: FREIGHT_FEE_ID, label: "Fret", amountMga: 60000 }] });
    expect(withForwarderFee(freight.fees!, undefined, row(), labels).fees).toEqual(freight.fees);
    // Another currency, or no amount: nothing written.
    expect(applyForwarderRow(parcel("c"), row({ currency: "USD" }), null, NOW, labels).fees).toBeUndefined();
    expect(applyForwarderRow(parcel("c"), row({ estimatedFee: null, currency: null }), null, NOW, labels).fees).toBeUndefined();
    expect(withForwarderFee([], undefined, row({ currency: "Ar" }), labels).feeMga).toBe(88652);
  });

  it("follows a new number as a parcel of its own", () => {
    const created = parcelFromRow(row({ trackingNumber: " SF1477889900112 ", status: "pickup_ready", statusLabel: "À retirer", mode: "air" }), "Importation Express", NOW, "new-1", "Colis SF1477889900112", labels);
    expect(created).toMatchObject({ id: "new-1", title: "Colis SF1477889900112", scanIds: [], createdAt: NOW });
    expect(created.info).toMatchObject({ trackingNumber: "SF1477889900112", carrier: "Importation Express", status: "pickup_ready", shippingMode: "air", orderNumber: null, items: [] });
    expect(created.timeline).toEqual([{ at: NOW, status: "pickup_ready", statusLabel: "À retirer", event: null, scanId: FORWARDER_SCAN_ID }]);
    expect(created.fees).toEqual([{ id: FORWARDER_FEE_ID, label: labels.estimate, amountMga: 88652 }]);
    const detailed = parcelFromRow(mockForwarderDetail("fr").parcels[0], null, NOW, "new-2", "Colis", labels);
    expect(detailed.timeline.map((item) => item.status)).toEqual(["shipped", "in_transit"]);
  });

  it("fills the freight by the kilo with the weight read, at the rate known, never over a typed weight (Pro)", () => {
    const label = (weightKg: number, rateMga: number) => `Fret ${weightKg} kg × ${rateMga}`;
    const read = (base: Parcel) => applyForwarderRow(base, mockForwarderDetail("fr").parcels[0], "Importation Express", NOW, labels);
    // The rate last used with this forwarder by sea.
    const earlier = parcel("old", { updatedAt: 5, freight: { forwarder: "importation express", weightKg: 4, rateMga: 30000, mode: "sea" } });
    const filled = withPageWeight(read(parcel("a", { priceMga: 50000 })), [earlier], label);
    expect(filled.freight).toEqual({ forwarder: "Importation Express", weightKg: 2.8, rateMga: 30000, mode: "sea" });
    // The freight's fee replaces the forwarder's own estimate (the same cost, counted once).
    expect(filled.fees).toEqual([{ id: FREIGHT_FEE_ID, label: "Fret 2.8 kg × 30000", amountMga: 84000 }]);
    expect(filled.priceMga).toBe(50000);
    // The parcel's own rate, typed without a weight.
    const ownRate = withPageWeight(read(parcel("b", { freight: { forwarder: "Chez Rabe", weightKg: 0, rateMga: 25000 } })), [earlier], label);
    expect(ownRate.freight).toMatchObject({ forwarder: "Chez Rabe", weightKg: 2.8, rateMga: 25000 });
    // A weight typed by hand stays.
    const typed = read(parcel("c", { freight: { forwarder: "Importation Express", weightKg: 3, rateMga: 30000 }, fees: [{ id: FREIGHT_FEE_ID, label: "Fret", amountMga: 90000 }] }));
    expect(withPageWeight(typed, [earlier], label)).toBe(typed);
    // No rate known for this forwarder and mode: nothing.
    const unknownRate = read(parcel("d"));
    expect(withPageWeight(unknownRate, [parcel("e", { freight: { forwarder: "Autre", weightKg: 1, rateMga: 9000, mode: "sea" } })], label)).toBe(unknownRate);
    expect(withPageWeight(unknownRate, [parcel("f", { freight: { forwarder: "Importation Express", weightKg: 1, rateMga: 9000, mode: "air" } })], label)).toBe(unknownRate);
    // The forwarder's final amount: the freight would count twice.
    const final = applyForwarderRow(parcel("g"), { ...mockForwarderDetail("fr").parcels[0], feeFinal: true }, "Importation Express", NOW, labels);
    expect(withPageWeight(final, [earlier], label)).toBe(final);
  });

  it("puts a parcel in the shipment of its transport (Pro)", () => {
    const lot = { id: "lot-1", name: "TC 10-10-26", mode: "sea" as const };
    expect(lotForTransport([{ lot }], " tc 10-10-26 ", "sea", () => "new")).toBe(lot);
    expect(lotForTransport([{ lot }], "TC 02-11-26", "air", () => "new")).toEqual({ id: "new", name: "TC 02-11-26", mode: "air" });
    expect(lotForTransport([{ lot }], undefined, "sea", () => "new")).toBeNull();
  });
});

describe("new parcels from a page", () => {
  it("make one parcel per number, even from two readings made before the sync", async () => {
    expect(forwarderParcelId("7734 4529 4766 417")).toBe(forwarderParcelId("773445294766417"));
    const response = { reading: mockForwarderList("fr"), model: "demo", demo: true };
    // Two devices: both see the numbers as new before either saves.
    const first = await previewForwarderPage(response, true);
    const second = await previewForwarderPage(response, true);
    const options = { add: new Set(["SF1477889900112"]), lots: false, labels, titleFor: () => "Colis", limit: 0 };
    expect((await applyForwarderPage(first, options)).added).toBe(1);
    await applyForwarderPage(second, options);
    const followed = (await parcelStore.list()).filter((item) => item.info.trackingNumber === "SF1477889900112");
    expect(followed.map((item) => item.id)).toEqual([forwarderParcelId("SF1477889900112")]);
  });
});

describe("the forwarder route", () => {
  async function call(payload: unknown) {
    const req = {
      method: "POST",
      headers: { "x-install-id": "install-0123456789abcdef" },
      body: payload,
      socket: { remoteAddress: `10.2.0.${Math.floor(Math.random() * 250)}` },
    } as unknown as NextApiRequest;
    const res = {
      statusCode: 200,
      body: undefined as unknown,
      writableEnded: false,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(value: unknown) {
        this.body = value;
        this.writableEnded = true;
        return this;
      },
      setHeader() {},
      end() {},
      on() {},
    };
    await forwarderRoute(req, res as unknown as NextApiResponse);
    return res as { statusCode: number; body: { error?: { code: string }; reading?: { parcels: unknown[] }; truncated?: boolean; quota?: { used: number } } };
  }
  const body = { image: "aGVsbG8=", mediaType: "image/jpeg", locale: "fr" };

  it("keeps the first parcel only below Premium, all of them from Premium", async () => {
    state.plan = "free";
    state.account = false;
    const free = await call(body);
    expect(free.statusCode).toBe(200);
    expect(free.body.reading?.parcels).toHaveLength(1);
    expect(free.body.truncated).toBe(true);
    expect(free.body.quota?.used).toBe(1);

    state.plan = "lite";
    state.account = true;
    expect((await call(body)).body).toMatchObject({ truncated: true });

    state.plan = "premium";
    const premium = await call(body);
    expect(premium.body.reading?.parcels).toHaveLength(4);
    expect(premium.body.truncated).toBeUndefined();
    expect(state.calls).toBe(3);
  });

  it("refuses a request without a photo", async () => {
    const before = state.calls;
    expect((await call({ locale: "fr" })).body.error?.code).toBe("invalid_request");
    expect(state.calls).toBe(before);
  });
});
