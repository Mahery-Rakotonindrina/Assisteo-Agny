import type { Locale } from "@/i18n.config";
import type { ForwarderRow, ForwarderScanResponse } from "@/lib/ai/schema";
import {
  applyForwarderRow,
  forwarderParcelId,
  forwarderChanged,
  lotForTransport,
  withPageWeight,
  matchPage,
  pageRows,
  parcelFromRow,
  trackingKey,
  type FeeLabels,
} from "@/lib/forwarder";
import { prepareCapture } from "@/lib/image";
import { createId } from "./historyStore";
import { httpClient } from "./httpClient";
import { parcelStore, type Parcel } from "./parcelStore";
import { installIdHeaders } from "./trial";

// "Mes colis": a screenshot of a freight forwarder's tracking page, read by
// the AI (/api/parcels/forwarder, one scan), then applied to the parcels
// followed (lib/forwarder.ts) once the user has seen what will change.

/** Reads the page (one scan). The photo is sized like a scan; the server forgets it. */
export async function readForwarderPhoto(src: string, locale: Locale): Promise<ForwarderScanResponse> {
  const { upload } = await prepareCapture(src);
  return httpClient.post<ForwarderScanResponse>(
    "/api/parcels/forwarder",
    { image: upload.base64, mediaType: upload.mediaType, locale },
    { headers: await installIdHeaders() },
  );
}

export type ForwarderPreview = {
  forwarder: string | null;
  /** The followed parcels of each number on the page. */
  matches: Array<{ row: ForwarderRow; parcels: Parcel[] }>;
  /** The numbers not followed yet: offered as new parcels. */
  unknown: ForwarderRow[];
  /** Some parcels left aside: several at once is not in the plan. */
  truncated: boolean;
};

/** What the page would change, before the user confirms. `several`: the plan's "several parcels at once". */
export async function previewForwarderPage(response: ForwarderScanResponse, several: boolean): Promise<ForwarderPreview> {
  const { rows, truncated } = pageRows(response.reading, several);
  const { matches, unknown } = matchPage(await parcelStore.list(), rows);
  return { forwarder: response.reading.forwarder, matches, unknown, truncated: truncated || Boolean(response.truncated) };
}

export type ForwarderOutcome = { updated: number; unchanged: number; added: number; limited: number };

type ApplyOptions = {
  /** The new numbers the user kept ticked (trackingKey). */
  add: Set<string>;
  /** Pro: put the parcels in the shipment named after their transport (TC …). */
  lots: boolean;
  labels: FeeLabels;
  /** The title of a new parcel. */
  titleFor: (row: ForwarderRow) => string;
  /** Pro: the label of the freight by the kilo, to fill it from the weight read (absent: not filled). */
  freightLabel?: (weightKg: number, rateMga: number) => string;
  /** The plan's parcels in progress (0: no limit). */
  limit: number;
};

/** Applies the page: the parcels found updated, the new ones ticked followed (within the plan's limit). */
export async function applyForwarderPage(preview: ForwarderPreview, options: ApplyOptions): Promise<ForwarderOutcome> {
  const now = Date.now();
  const all = await parcelStore.list();
  const latest = new Map(all.map((parcel) => [parcel.id, parcel]));
  const outcome: ForwarderOutcome = { updated: 0, unchanged: 0, added: 0, limited: 0 };
  const known: Array<Pick<Parcel, "lot">> = [...all];
  // Pro: a parcel without a shipment joins the one of its transport.
  const withLot = (parcel: Parcel): Parcel => {
    if (!options.lots || parcel.lot) return parcel;
    const lot = lotForTransport(known, parcel.forwarder?.transport, parcel.info.shippingMode, createId);
    if (!lot) return parcel;
    const placed = { ...parcel, lot, shippingMode: lot.mode ?? parcel.shippingMode };
    known.push(placed);
    return placed;
  };
  // Pro: the weight read fills the freight by the kilo, at the rate known (after its shipment: its mode counts).
  const withWeight = (parcel: Parcel): Parcel => (options.freightLabel ? withPageWeight(parcel, all, options.freightLabel) : parcel);
  const saved: Parcel[] = [];

  for (const { row, parcels } of preview.matches) {
    for (const found of parcels) {
      // The parcel as it is now (it may have changed while the sheet was open).
      const current = latest.get(found.id);
      if (!current) continue;
      const next = withWeight(withLot(applyForwarderRow(current, row, preview.forwarder, now, options.labels)));
      if (forwarderChanged(current, next)) {
        saved.push(next);
        outcome.updated += 1;
      } else outcome.unchanged += 1;
    }
  }

  let slots = options.limit > 0 ? Math.max(0, options.limit - all.filter((parcel) => !parcel.receivedAt).length) : Infinity;
  for (const row of preview.unknown) {
    if (!options.add.has(trackingKey(row.trackingNumber))) continue;
    if (slots <= 0) {
      outcome.limited += 1;
      continue;
    }
    slots -= 1;
    saved.push(withWeight(withLot(parcelFromRow(row, preview.forwarder, now, forwarderParcelId(row.trackingNumber), options.titleFor(row), options.labels))));
    outcome.added += 1;
  }

  await parcelStore.saveAll(saved);
  return outcome;
}
