import type { ForwarderReading, ForwarderRow, ParcelStatus, ShippingMode } from "@/lib/ai/schema";
import { freightMode, isFreightFee, rememberedRate, withFreightFee, type ParcelFreight, type ParcelLot } from "@/lib/parcelLots";
import { eventTime, parcelsFor, parcelStep, shippingModeOf, type ParcelInfo } from "@/lib/parcels";
import type { Parcel, ParcelFee, ParcelTimelineEntry } from "@/services/parcelStore";

// "Mes colis": its three groups by status, and the update from a freight
// forwarder's tracking page (pages/api/parcels/forwarder.ts). A forwarder's
// page only ever matches a followed parcel by its tracking number, and never
// changes what the user typed (title, client, price, notes, own mode).

// ---- Groups -------------------------------------------------------------------------

/** "En cours", "À retirer", "Livrés": the list's three groups, in this order. */
export const parcelGroups = ["ongoing", "pickup", "delivered"] as const;
export type ParcelGroup = (typeof parcelGroups)[number];

type Groupable = Parameters<typeof shippingModeOf>[0] & { receivedAt?: number; forwarder?: unknown };

/** Whether the parcel goes through a forwarder: sea or air (chosen or guessed), or read on a forwarder's page. */
export const viaForwarder = (parcel: Groupable) => Boolean(parcel.forwarder) || shippingModeOf(parcel).mode !== null;

/**
 * Delivered once received by hand, to pick up when ready at the counter,
 * otherwise on its way (problems included: they keep their own mark on the
 * card). The carrier's "delivered" is delivered only without a forwarder:
 * with one, it usually means its warehouse abroad.
 */
export function parcelGroup(parcel: Groupable): ParcelGroup {
  if (parcel.receivedAt) return "delivered";
  if (parcel.info.status === "pickup_ready") return "pickup";
  if (parcel.info.status === "delivered" && !viaForwarder(parcel)) return "delivered";
  return "ongoing";
}

export type ParcelFilters = { group: ParcelGroup | "all"; mode: ShippingMode | "all" };

/** Whether a parcel passes both filters: its group and how it travels (they combine). */
export function passesFilters(parcel: Groupable, filters: ParcelFilters) {
  return (filters.group === "all" || parcelGroup(parcel) === filters.group) && (filters.mode === "all" || shippingModeOf(parcel).mode === filters.mode);
}

/** The parcels of each group, in the list's order (`compare`), empty groups included. */
export function groupParcels<T extends Groupable>(parcels: T[], compare: (a: T, b: T) => number): Record<ParcelGroup, T[]> {
  const groups: Record<ParcelGroup, T[]> = { ongoing: [], pickup: [], delivered: [] };
  for (const parcel of [...parcels].sort(compare)) groups[parcelGroup(parcel)].push(parcel);
  return groups;
}

// ---- A forwarder's page -------------------------------------------------------------

/** The timeline entries read on a forwarder's page (no scan kept to open). */
export const FORWARDER_SCAN_ID = "forwarder";
/** The fee that holds the forwarder's estimate, then its final amount. */
export const FORWARDER_FEE_ID = "forwarder-fee";

/** What the forwarder's page told about a parcel, kept apart from what the user typed. */
export type ParcelForwarder = {
  /** The forwarder's name (Importation Express…). */
  name?: string;
  /** The transport or container, "TC 10-10-26". */
  transport?: string;
  quantity?: number;
  weightKg?: number;
  volumeM3?: number;
  shippingMark?: string;
  route?: string;
  /** The last status read on the forwarder's page. */
  status?: ParcelStatus;
  /** The amount written in the fee FORWARDER_FEE_ID: another amount there was typed by the user, and stays. */
  feeMga?: number;
  /** That amount is the final one (not an estimate). */
  feeFinal?: boolean;
  /** When the page was last read. */
  readAt: number;
};

/** A tracking number as written anywhere: no spaces, dashes or dots, one case. */
export const trackingKey = (value: string) => value.replace(/[\s\-.]/g, "").toUpperCase();

/**
 * The parcels on the page, one per tracking number. Without the plan's
 * "several parcels at once", only the first (`truncated` says some were left).
 */
export function pageRows(reading: ForwarderReading, several: boolean): { rows: ForwarderRow[]; truncated: boolean } {
  const seen = new Set<string>();
  const rows = reading.parcels.filter((row) => {
    const key = trackingKey(row.trackingNumber);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return several || rows.length <= 1 ? { rows, truncated: false } : { rows: rows.slice(0, 1), truncated: true };
}

/** The followed parcels of each row (by tracking number only), and the numbers not followed yet. */
export function matchPage<T extends { info: ParcelInfo }>(followed: T[], rows: ForwarderRow[]) {
  const matches: Array<{ row: ForwarderRow; parcels: T[] }> = [];
  const unknown: ForwarderRow[] = [];
  for (const row of rows) {
    const found = parcelsFor(followed, { trackingNumber: row.trackingNumber, orderNumber: null });
    if (found) matches.push({ row, parcels: found.parcels });
    else unknown.push(row);
  }
  return { matches, unknown };
}

/** The amount in ariary, or null (another currency, nothing, nonsense). */
export function feeInAriary(row: Pick<ForwarderRow, "estimatedFee" | "currency">) {
  const amount = row.estimatedFee;
  if (amount === null || !Number.isFinite(amount) || amount <= 0) return null;
  const currency = (row.currency ?? "").trim();
  return !currency || /^(MGA|AR|ARIARY)$/i.test(currency) ? Math.round(amount) : null;
}

export type FeeLabels = { estimate: string; final: string };

/**
 * The fees with the forwarder's amount: its estimate, replaced by the final
 * amount once the page shows it. Never over an amount the user typed in that
 * fee, nor beside their own freight by the kilo (it would count twice), nor a
 * final amount replaced by a later estimate.
 */
export function withForwarderFee(fees: ParcelFee[], previous: ParcelForwarder | undefined, row: ForwarderRow, labels: FeeLabels) {
  const amount = feeInAriary(row);
  const kept = { fees, feeMga: previous?.feeMga, feeFinal: previous?.feeFinal };
  if (amount === null) return kept;
  const current = fees.find((fee) => fee.id === FORWARDER_FEE_ID);
  if (current && current.amountMga !== previous?.feeMga) return kept;
  if (!current && fees.some(isFreightFee)) return kept;
  const final = row.feeFinal === true;
  if (current && previous?.feeFinal && !final) return kept;
  const fee: ParcelFee = { id: FORWARDER_FEE_ID, label: final ? labels.final : labels.estimate, amountMga: amount };
  return { fees: current ? fees.map((item) => (item.id === FORWARDER_FEE_ID ? fee : item)) : [...fees, fee], feeMga: amount, feeFinal: final };
}

/** The page's last dated step, as an event ("Transit · 2026-10-10"), or null. */
export function lastStepEvent(row: ForwarderRow): ParcelInfo["lastEvent"] {
  const dated = row.steps.filter((step) => eventTime(step.at) !== null);
  const last = dated.at(-1);
  return last ? { description: last.label, location: null, at: last.at } : null;
}

/** Along the forwarder's journey: at the destination, then ready to pick up, then collected. */
const forwardRank = (status: ParcelStatus) => parcelStep(status) + (status === "pickup_ready" || status === "delivered" ? 1 : 0);

/**
 * Whether the page's status moves the parcel on: only forward, whatever the
 * dates (a problem can happen at any step). Never a status that only a step
 * to come shows (no date yet: "À venir", "Estimation à confirmer"). A
 * carrier's "delivered" not received yet is usually the forwarder's warehouse
 * abroad: the forwarder's first page goes on from there.
 */
export function statusAdvances(parcel: Pick<Parcel, "info" | "receivedAt" | "forwarder">, row: ForwarderRow) {
  const next = row.status;
  if (!next || next === "unknown" || next === parcel.info.status) return false;
  const steps = row.steps.filter((step) => step.status === next);
  if (steps.length > 0 && steps.every((step) => eventTime(step.at) === null)) return false;
  if (parcel.info.status === "delivered" && !parcel.receivedAt && !parcel.forwarder) return true;
  if (next === "exception" || next === "returned") return true;
  return forwardRank(next) > forwardRank(parcel.info.status);
}

/** A parcel followed from a forwarder's page: one id per number, so two devices reading the same page make one parcel. */
export const forwarderParcelId = (trackingNumber: string) => `forwarder-${trackingKey(trackingNumber)}`;

const cleaned = (value: string | null | undefined) => value?.trim() || undefined;
const positive = (value: number | null | undefined) => (value !== null && value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined);

/**
 * The parcel once the forwarder's page is applied: the status if it moves on,
 * the dated steps in the timeline, the mode, the forwarder's details and its
 * fee. Everything the user typed stays as it is.
 */
export function applyForwarderRow(parcel: Parcel, row: ForwarderRow, forwarderName: string | null, now: number, labels: FeeLabels): Parcel {
  const advances = statusAdvances(parcel, row);
  const event = lastStepEvent(row);
  const newerEvent = event && (eventTime(parcel.info.lastEvent?.at) ?? -Infinity) < (eventTime(event.at) ?? -Infinity);
  const info: ParcelInfo = {
    ...parcel.info,
    ...(advances && { status: row.status!, statusLabel: cleaned(row.statusLabel) ?? parcel.info.statusLabel }),
    ...(newerEvent && { lastEvent: event }),
    shippingMode: row.mode ?? parcel.info.shippingMode,
    carrier: parcel.info.carrier ?? cleaned(forwarderName) ?? null,
  };

  // The dated steps not in the timeline yet, then the new status when no step tells it.
  const timeline: ParcelTimelineEntry[] = [...parcel.timeline];
  const has = (status: ParcelStatus, at: string | null) => timeline.some((item) => item.status === status && (item.event?.at ?? null) === at);
  for (const step of row.steps) {
    const at = eventTime(step.at);
    if (at === null || has(step.status, step.at)) continue;
    timeline.push({ at, status: step.status, statusLabel: step.label, event: { description: step.label, location: null, at: step.at }, scanId: FORWARDER_SCAN_ID });
  }
  if (advances && !timeline.some((item) => item.scanId === FORWARDER_SCAN_ID && item.status === row.status)) {
    timeline.push({ at: now, status: row.status!, statusLabel: info.statusLabel, event: null, scanId: FORWARDER_SCAN_ID });
  }
  timeline.sort((a, b) => a.at - b.at);

  const previous = parcel.forwarder;
  const fee = withForwarderFee(parcel.fees ?? [], previous, row, labels);
  const forwarder: ParcelForwarder = {
    ...previous,
    name: cleaned(forwarderName) ?? previous?.name,
    transport: cleaned(row.transport) ?? previous?.transport,
    quantity: positive(row.quantity) ?? previous?.quantity,
    weightKg: positive(row.weightKg) ?? previous?.weightKg,
    volumeM3: positive(row.volumeM3) ?? previous?.volumeM3,
    shippingMark: cleaned(row.shippingMark) ?? previous?.shippingMark,
    route: cleaned(row.route) ?? previous?.route,
    status: row.status && row.status !== "unknown" ? row.status : previous?.status,
    feeMga: fee.feeMga,
    feeFinal: fee.feeFinal,
    readAt: now,
  };
  return { ...parcel, info, timeline, fees: fee.fees.length > 0 ? fee.fees : parcel.fees, forwarder };
}

/**
 * Pro: the weight read on the page fills the freight by the kilo when it has
 * no weight yet, at the rate known: the parcel's own, else the last one used
 * with this forwarder for this mode (rememberedRate). Never over a weight
 * typed by hand, nor beside the forwarder's final amount (it would count the
 * freight twice); the forwarder's own estimate, untouched, gives way to it.
 */
export function withPageWeight(parcel: Parcel, known: Parcel[], freightLabel: (weightKg: number, rateMga: number) => string): Parcel {
  const page = parcel.forwarder;
  const weightKg = page?.weightKg;
  if (!page || !weightKg || (parcel.freight?.weightKg ?? 0) > 0) return parcel;
  const fees = parcel.fees ?? [];
  const estimate = fees.find((fee) => fee.id === FORWARDER_FEE_ID);
  const ownEstimate = estimate && estimate.amountMga === page.feeMga && !page.feeFinal;
  if (estimate && !ownEstimate) return parcel;
  const mode = freightMode(parcel, shippingModeOf(parcel).mode);
  const forwarder = parcel.freight?.forwarder?.trim() || page.name;
  const rateMga = parcel.freight && parcel.freight.rateMga > 0 ? parcel.freight.rateMga : rememberedRate(known, forwarder, mode);
  if (!rateMga) return parcel;
  const freight: ParcelFreight = { ...parcel.freight, ...(forwarder && { forwarder }), weightKg, rateMga, ...(mode && { mode }) };
  const others = fees.filter((fee) => fee.id !== FORWARDER_FEE_ID);
  return {
    ...parcel,
    freight,
    fees: withFreightFee(others, freight, freightLabel(weightKg, rateMga)),
    forwarder: { ...page, feeMga: undefined, feeFinal: undefined },
  };
}

/** Whether applying the page changes anything (beside when it was read). */
export function forwarderChanged(before: Parcel, after: Parcel) {
  const strip = (parcel: Parcel) => JSON.stringify({ ...parcel, forwarder: parcel.forwarder && { ...parcel.forwarder, readAt: 0 } });
  return strip(before) !== strip(after);
}

/** A parcel to follow from a number on the page not followed yet. */
export function parcelFromRow(row: ForwarderRow, forwarderName: string | null, now: number, id: string, title: string, labels: FeeLabels): Parcel {
  const status = row.status ?? "unknown";
  const base: Parcel = {
    id,
    title,
    info: {
      platform: null,
      orderNumber: null,
      trackingNumber: row.trackingNumber.trim(),
      carrier: cleaned(forwarderName) ?? null,
      status,
      statusLabel: cleaned(row.statusLabel) ?? "",
      lastEvent: lastStepEvent(row),
      items: [],
      total: null,
      seller: null,
      orderedAt: null,
      shippedAt: null,
      estimatedDelivery: null,
      destinationCity: null,
      shippingMode: row.mode,
    },
    scanIds: [],
    timeline: [],
    createdAt: now,
    updatedAt: now,
  };
  const parcel = applyForwarderRow(base, row, forwarderName, now, labels);
  // Its first status, when no dated step told it.
  return parcel.timeline.length > 0
    ? parcel
    : { ...parcel, timeline: [{ at: now, status, statusLabel: parcel.info.statusLabel, event: null, scanId: FORWARDER_SCAN_ID }] };
}

/**
 * Pro: the shipment named after the transport ("TC 10-10-26"), one already
 * used by a parcel, else a new one. Null without a transport.
 */
export function lotForTransport(parcels: Array<Pick<Parcel, "lot">>, transport: string | undefined, mode: ShippingMode | null, newId: () => string): ParcelLot | null {
  const name = transport?.trim();
  if (!name) return null;
  const same = parcels.map((parcel) => parcel.lot).find((lot) => lot && lot.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase());
  return same ?? { id: newId(), name, ...(mode && { mode }) };
}
