import { clear, createStore, del, get, set, values } from "idb-keyval";
import type { ParcelStatus, ShippingMode } from "@/lib/ai/schema";
import { encodeImage } from "@/lib/image";
import { isFreightFee, latestLots, type ParcelFreight, type ParcelLot } from "@/lib/parcelLots";
import type { ParcelForwarder } from "@/lib/forwarder";
import type { ParcelAutoTrack } from "@/lib/parcelTracking";
import { parcelScanHasNews, parcelsFor, type ParcelInfo } from "@/lib/parcels";
import type { HistoryEntry } from "@/types/history";
import { createId } from "./historyStore";
import { removeRecords } from "./storeRemoval";

// "Mes colis": parcels the user chose to follow. Each keeps the latest known
// state plus a timeline of the statuses seen on successive screenshots.
// Local-first like the history; synced with the account (services/parcelSync.ts).

export type ParcelTimelineEntry = {
  /** When this status was recorded (scan time, or edit time). */
  at: number;
  status: ParcelStatus;
  statusLabel: string;
  event: ParcelInfo["lastEvent"];
  /** The scan that showed it; empty when the user set it by hand. */
  scanId: string;
};

/** A cost paid in ariary on top of the item: freight, customs, delivery… */
export type ParcelFee = { id: string; label: string; amountMga: number };

export type Parcel = {
  id: string;
  title: string;
  /** Who the parcel is for (a family member, a customer…). */
  client?: string;
  /** Resellers: the client's phone number, to send them the status on WhatsApp. */
  clientPhone?: string;
  /** Sea or air, chosen by the user; otherwise read on the scans or guessed (see shippingModeOf). */
  shippingMode?: ShippingMode;
  /**
   * A small copy of its first scan's photo (JPEG data URL), kept with the
   * parcel so it stays recognisable once the scans are deleted.
   */
  thumbnail?: string;
  info: ParcelInfo;
  /** Scans of this parcel, oldest first. */
  scanIds: string[];
  timeline: ParcelTimelineEntry[];
  createdAt: number;
  updatedAt: number;
  /**
   * Marked as received by hand, i.e. in the user's hands (in Madagascar).
   * Independent of the carrier's "delivered", which often means a
   * forwarding warehouse abroad.
   */
  receivedAt?: number;
  /** What the item cost, in ariary (entered by the user). */
  priceMga?: number;
  /** Extra costs in ariary: freight, customs, local delivery… */
  fees?: ParcelFee[];
  /** Resellers (Pro): what the client is charged, and what they have paid so far, in ariary. */
  salePriceMga?: number;
  paidMga?: number;
  /**
   * When the sale price was first set: the month the sale counts in the
   * incomes. Missing on parcels sold before (and from an older app): the day
   * the parcel was added stands for it, so the sale never changes month.
   */
  soldAt?: number;
  /**
   * Resellers: "for me" (false) or "to resell" (true), picked by hand.
   * Missing: a parcel with a client or a sale price is to resell (isForResale).
   * An older app keeps it as it is (it spreads the parcel when saving).
   */
  forResale?: boolean;
  /** Resellers: freight by the kilo, also counted as the fee FREIGHT_FEE_ID (lib/parcelLots.ts). */
  freight?: ParcelFreight;
  /** Resellers: the shipment (lot, container) it travels in. */
  lot?: ParcelLot;
  /**
   * Premium, signed in: written by the server's automatic tracking
   * (pages/api/cron/parcel-tracking.ts) with the status it found. Kept as is
   * by every save here (an older app too: it spreads the parcel).
   */
  autoTrack?: ParcelAutoTrack;
  /**
   * What the forwarder's tracking page said (transport, weight, shipping mark…),
   * read by the AI and kept apart from what the user typed (lib/forwarder.ts).
   * Kept as is by every save here (an older app too: it spreads the parcel).
   */
  forwarder?: ParcelForwarder;
  /** Sync bookkeeping, like the history. */
  deletedAt?: number;
  dirty?: boolean;
};

let store: ReturnType<typeof createStore> | null = null;
const db = () => (store ??= createStore("assisteo-parcels", "parcels"));

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

// Parcels the user removed here (not those removed by a sync): their shares with the household stop (AccountProvider).
const removalListeners = new Set<(ids: string[]) => void>();
const removed = (ids: string[]) => removalListeners.forEach((listener) => listener(ids));

// Signed in, deletions are kept until synced so they reach the other devices.
let keepTombstones = false;

const timelineEntry = (entry: HistoryEntry, info: ParcelInfo): ParcelTimelineEntry => ({
  at: entry.createdAt,
  status: info.status,
  statusLabel: info.statusLabel,
  event: info.lastEvent,
  scanId: entry.id,
});

/** Edge of a parcel's own photo: a list thumbnail, a few kilobytes. */
const MINIATURE_EDGE = 128;

/**
 * A parcel-sized copy of a scan's thumbnail. Only data URLs are kept (a
 * remote link would expire); without a canvas (tests) the thumbnail is kept as is.
 */
export async function parcelMiniature(thumbnail: string | undefined) {
  if (!thumbnail?.startsWith("data:")) return undefined;
  try {
    return (await encodeImage(thumbnail, MINIATURE_EDGE, 0.72)).dataUrl;
  } catch {
    return thumbnail;
  }
}

async function write(parcel: Parcel) {
  await set(parcel.id, { ...parcel, updatedAt: Date.now(), dirty: true }, db());
  notify();
}

export const parcelStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Followed parcels, most recently updated first. */
  async list(): Promise<Parcel[]> {
    return (await values<Parcel>(db())).filter((parcel) => !parcel.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt);
  },

  /** The followed parcels this scan is about, and why (see parcelsFor); null for a new parcel. */
  async matchFor(info: ParcelInfo | null | undefined) {
    return parcelsFor(await parcelStore.list(), info);
  },

  /** The followed parcel this scan belongs to, if any (the first of its shipment). */
  async findFor(info: ParcelInfo | null | undefined) {
    return (await parcelStore.matchFor(info))?.parcels[0];
  },

  /**
   * Starts following the parcel shown on this scan. `separate`: the user says
   * it is not the parcel it was taken for, so it is followed on its own.
   */
  async add(entry: HistoryEntry, { separate = false } = {}) {
    const info = entry.analysis.parcel;
    if (!info) throw new Error("This scan is not a parcel.");
    const existing = separate ? undefined : await parcelStore.findFor(info);
    if (existing) return existing;
    const now = Date.now();
    const parcel: Parcel = {
      id: createId(),
      title: entry.analysis.title,
      thumbnail: await parcelMiniature(entry.thumbnail),
      info,
      scanIds: [entry.id],
      timeline: [timelineEntry(entry, info)],
      createdAt: now,
      updatedAt: now,
    };
    await write(parcel);
    return parcel;
  },

  /** Records the status shown on a newer scan of a followed parcel. */
  async applyScan(parcel: Parcel, entry: HistoryEntry) {
    const info = entry.analysis.parcel;
    if (!info) return parcel;
    const next: Parcel = {
      ...parcel,
      thumbnail: parcel.thumbnail ?? (await parcelMiniature(entry.thumbnail)),
      // Fields missing on the new screenshot keep their earlier value.
      info: {
        ...parcel.info,
        ...Object.fromEntries(Object.entries(info).filter(([, value]) => value !== null && !(Array.isArray(value) && value.length === 0))),
      } as ParcelInfo,
      scanIds: parcel.scanIds.includes(entry.id) ? parcel.scanIds : [...parcel.scanIds, entry.id],
      timeline: parcel.timeline.some((item) => item.scanId === entry.id) ? parcel.timeline : [...parcel.timeline, timelineEntry(entry, info)],
    };
    await write(next);
    return next;
  },

  /** Saves parcels built from a forwarder's page (lib/forwarder.ts): updated or new. */
  async saveAll(parcels: Parcel[]) {
    for (const parcel of parcels) await set(parcel.id, { ...parcel, updatedAt: Date.now(), dirty: true }, db());
    if (parcels.length > 0) notify();
  },

  async markReceived(parcel: Parcel, received: boolean) {
    await write({ ...parcel, receivedAt: received ? Date.now() : undefined });
  },

  /**
   * Saves the user's corrections. A status changed by hand is added to the
   * timeline, like a scan would. `receivedAt`: a date corrects when the parcel
   * was picked up (and marks it received), null marks it not received,
   * absent keeps it. `shippingMode`: null goes back to automatic, absent keeps it.
   */
  async edit(id: string, changes: { title: string; client?: string; clientPhone?: string; info: ParcelInfo; receivedAt?: number | null; shippingMode?: ShippingMode | null }) {
    const current = await get<Parcel>(id, db());
    if (!current) return;
    const statusChanged = changes.info.status !== current.info.status;
    await write({
      ...current,
      title: changes.title.trim() || current.title,
      client: changes.client?.trim() || undefined,
      // Absent (an older caller): kept as it is.
      clientPhone: changes.clientPhone === undefined ? current.clientPhone : changes.clientPhone.trim() || undefined,
      info: changes.info,
      receivedAt: changes.receivedAt === undefined ? current.receivedAt : (changes.receivedAt ?? undefined),
      shippingMode: changes.shippingMode === undefined ? current.shippingMode : (changes.shippingMode ?? undefined),
      timeline: statusChanged
        ? [...current.timeline, { at: Date.now(), status: changes.info.status, statusLabel: changes.info.statusLabel, event: changes.info.lastEvent, scanId: "" }]
        : current.timeline,
    });
  },

  /** Gives a parcel its own photo (see keepParcelThumbnails). */
  async setThumbnail(id: string, thumbnail: string) {
    const current = await get<Parcel>(id, db());
    if (!current || current.thumbnail) return;
    await write({ ...current, thumbnail });
  },

  /** Saves what the client is charged and has paid (resellers), and when it was sold. */
  async setSale(id: string, sale: { salePriceMga?: number; paidMga?: number }) {
    const current = await get<Parcel>(id, db());
    if (!current) return;
    await write({ ...current, salePriceMga: sale.salePriceMga, paidMga: sale.paidMga, soldAt: saleDate(current, sale.salePriceMga) });
  },

  /** "For me" or "to resell", picked by hand (resellers). */
  async setForResale(id: string, forResale: boolean) {
    const current = await get<Parcel>(id, db());
    if (!current) return;
    await write({ ...current, forResale });
  },

  /**
   * Saves the price and fees in ariary. `freight`: the freight by the kilo,
   * its fee then being in `fees` (see withFreightFee); null removes it;
   * absent keeps it, and its fee too.
   */
  async setCosts(id: string, costs: { priceMga?: number; fees: ParcelFee[]; freight?: ParcelFreight | null }) {
    const current = await get<Parcel>(id, db());
    if (!current) return;
    const fees =
      costs.freight === undefined ? [...(current.fees ?? []).filter(isFreightFee), ...costs.fees.filter((fee) => !isFreightFee(fee))] : costs.fees;
    const freight = costs.freight === undefined ? current.freight : (costs.freight ?? undefined);
    await write({ ...current, priceMga: costs.priceMga, fees, freight });
  },

  /**
   * Puts these parcels in a shipment (null takes them out). A shipment with
   * a mode sets theirs too: a container by sea carries its parcels by sea.
   */
  async setLot(ids: string[], lot: ParcelLot | null) {
    for (const id of ids) {
      const current = await get<Parcel>(id, db());
      if (!current || current.deletedAt) continue;
      await write({ ...current, lot: lot ?? undefined, shippingMode: lot?.mode ?? current.shippingMode });
    }
  },

  /**
   * Renames a shipment, or changes its mode or day, on every one of its
   * parcels known here (stamped, see reconcileLots).
   */
  async updateLot(lot: ParcelLot) {
    const members = (await values<Parcel>(db())).filter((parcel) => !parcel.deletedAt && parcel.lot?.id === lot.id);
    await parcelStore.setLot(
      members.map((parcel) => parcel.id),
      { ...lot, updatedAt: lot.updatedAt ?? Date.now() },
    );
  },

  /**
   * One name per shipment on every device: a parcel changed on another device
   * after a rename here (or the other way round) may come back with the
   * shipment's older details. They take the latest ones (latestLots). Writes
   * only what differs, so it settles at once.
   */
  async reconcileLots() {
    const live = (await values<Parcel>(db())).filter((parcel) => !parcel.deletedAt);
    const latest = latestLots(live);
    for (const parcel of live) {
      const lot = parcel.lot && latest.get(parcel.lot.id);
      if (lot && JSON.stringify(lot) !== JSON.stringify(parcel.lot)) await write({ ...parcel, lot });
    }
  },

  /**
   * One status for every parcel of a shipment still on its way, added to their
   * timelines like a status set by hand. "received" marks them received.
   */
  async setLotStatus(lotId: string, status: ParcelStatus | "received", statusLabel: string) {
    const now = Date.now();
    const members = (await values<Parcel>(db())).filter((parcel) => !parcel.deletedAt && parcel.lot?.id === lotId && !parcel.receivedAt);
    // How many really changed: those already at that status are left as they are.
    let changed = 0;
    for (const parcel of members) {
      if (status === "received") {
        await write({ ...parcel, receivedAt: now });
        changed += 1;
        continue;
      }
      if (parcel.info.status === status) continue;
      await write({
        ...parcel,
        info: { ...parcel.info, status, statusLabel },
        timeline: [...parcel.timeline, { at: now, status, statusLabel, event: null, scanId: "" }],
      });
      changed += 1;
    }
    return changed;
  },

  /**
   * The client's WhatsApp number, corrected on one parcel: every other parcel
   * of that client that had a number takes the new one (the parcel's own
   * number wins over the one guessed from the others, see clientPhone).
   */
  async setClientPhone(client: string, phone: string, exceptId: string) {
    const name = client.trim().toLocaleLowerCase();
    const number = phone.trim();
    if (!name || !number) return;
    for (const parcel of await values<Parcel>(db())) {
      if (parcel.deletedAt || parcel.id === exceptId || !parcel.clientPhone || parcel.clientPhone.trim() === number) continue;
      if ((parcel.client ?? "").trim().toLocaleLowerCase() !== name) continue;
      await write({ ...parcel, clientPhone: number });
    }
  },

  async remove(id: string) {
    const current = await get<Parcel>(id, db());
    if (!current) return;
    if (keepTombstones) await write({ ...current, deletedAt: Date.now() });
    else {
      await del(id, db());
      notify();
    }
    removed([id]);
  },

  /** Calls back with the ids of the parcels the user removes on this device. */
  onRemoved(listener: (ids: string[]) => void) {
    removalListeners.add(listener);
    return () => {
      removalListeners.delete(listener);
    };
  },

  /** "Remettre à zéro": every parcel followed (synced like any removal; their scans stay). */
  async removeAll() {
    const live = (await values<Parcel>(db())).filter((parcel) => !parcel.deletedAt);
    await removeRecords(db(), live, keepTombstones);
    notify();
    removed(live.map((parcel) => parcel.id));
  },

  // ---- For the sync engine -----------------------------------------------------

  setKeepTombstones(value: boolean) {
    keepTombstones = value;
  },
  raw: () => values<Parcel>(db()),
  rawGet: (id: string) => get<Parcel>(id, db()),
  async rawPut(parcel: Parcel) {
    await set(parcel.id, parcel, db());
  },
  async rawDelete(id: string) {
    await del(id, db());
  },
  notify,
  /** Signing out or deleting the account. */
  async wipe() {
    await clear(db());
    notify();
  },
};

/**
 * Whether this scan brings the followed parcel something new (see
 * parcelScanHasNews). `scanId`: a scan already applied to it has nothing more.
 */
export function scanHasNews(parcel: Parcel, info: ParcelInfo | null | undefined, scanId?: string) {
  if (!info || (scanId && parcel.scanIds.includes(scanId))) return false;
  return parcelScanHasNews(parcel.info, info);
}

/**
 * The day a parcel counts as sold: set when a sale price appears, kept while
 * it stays, removed with it.
 */
export function saleDate(parcel: Pick<Parcel, "salePriceMga" | "soldAt">, salePriceMga: number | undefined, now = Date.now()) {
  if (!salePriceMga || salePriceMga <= 0) return undefined;
  return parcel.salePriceMga && parcel.salePriceMga > 0 ? parcel.soldAt : now;
}

/** Everything spent on a parcel, in ariary: price plus fees. */
export function parcelTotalMga(parcel: Pick<Parcel, "priceMga" | "fees">) {
  return (parcel.priceMga ?? 0) + (parcel.fees ?? []).reduce((total, fee) => total + (fee.amountMga || 0), 0);
}

/** What the client still owes, in ariary (0 without a sale price). */
export function parcelDueMga(parcel: Pick<Parcel, "salePriceMga" | "paidMga">) {
  return parcel.salePriceMga ? Math.max(0, parcel.salePriceMga - (parcel.paidMga ?? 0)) : 0;
}

/** The sale price minus everything spent, or null without a sale price. */
export function parcelProfitMga(parcel: Pick<Parcel, "salePriceMga" | "priceMga" | "fees">) {
  return parcel.salePriceMga ? parcel.salePriceMga - parcelTotalMga(parcel) : null;
}
