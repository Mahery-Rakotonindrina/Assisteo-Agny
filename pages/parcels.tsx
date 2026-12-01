import Link from "next/link";
import { useRouter } from "next/router";
import { AnimatePresence, motion } from "motion/react";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import {
  Boxes,
  CalendarClock,
  Check,
  ChevronDown,
  Container,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  MapPin,
  MessageCircle,
  Package,
  Pencil,
  Plane,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  Ship,
  Trash2,
  UserRound,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { ForwarderUpdate } from "@/components/ForwarderUpdate";
import { PlanBadge } from "@/components/PlanBadge";
import { ParcelClients } from "@/components/ParcelClients";
import { ParcelCosts } from "@/components/ParcelCosts";
import { ParcelEditSheet } from "@/components/ParcelEditSheet";
import { ParcelLots } from "@/components/ParcelLots";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Seo } from "@/components/Seo";
import { useToast } from "@/components/Toast";
import { useHistory } from "@/hooks/useHistory";
import { useNow } from "@/hooks/useNow";
import { useHousehold } from "@/hooks/useHousehold";
import { useParcels, useSharedParcels } from "@/hooks/useParcels";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { useAccount } from "@/lib/account/AccountProvider";
import { formatAriary, formatDate, formatDateTime, formatDecimal, formatMonthYear, formatNumber, toDateInput } from "@/lib/format";
import { FORWARDER_SCAN_ID, groupParcels, parcelGroup, parcelGroups, passesFilters, type ParcelGroup } from "@/lib/forwarder";
import { easeOut, rise, stagger } from "@/lib/motion";
import { deliveryState, formatDay } from "@/lib/parcelDelivery";
import { exportFileName, parcelsWorkbook, XLSX_TYPE } from "@/lib/parcelExport";
import { inPeriod, isForClient, isValidRange, parcelDate, type DayRange, type Period } from "@/lib/parcelReport";
import { whatsappLink } from "@/lib/loans";
import { clientPhone, parcelStatusMessage } from "@/lib/parcelMessage";
import { AUTO_TRACK_SCAN_ID, checkedAgo } from "@/lib/parcelTracking";
import { compareParcels, matchesSearch, parcelStep, parcelSteps, parcelTone, shippingModeOf, trackingUrl } from "@/lib/parcels";
import { shippingModes, type ShippingMode } from "@/lib/ai/schema";
import { haptics, openExternal, shareText } from "@/services/device";
import { shareParcel, unshareParcel } from "@/services/sharedParcels";
import { isOwnShare, type SharedParcelRecord } from "@/lib/householdShares";
import { shareFile } from "@/services/fileShare";
import { keepParcelThumbnails } from "@/services/parcelLinking";
import { exportClientStatement } from "@/services/parcelStatement";
import { parcelDueMga, parcelStore, parcelTotalMga, type Parcel } from "@/services/parcelStore";
import styles from "@/styles/Parcels.module.scss";

/**
 * "Mes colis": the parcels being followed. In progress first, problems then
 * along the journey (delivered last); then received, the last one first.
 */
/** From the 1st of this month to today, as date input values. */
const thisMonthSoFar = (): DayRange => {
  const today = toDateInput(Date.now());
  return { from: `${today.slice(0, 7)}-01`, to: today };
};

export default function ParcelsPage() {
  const { t, locale } = useTranslation();
  const { parcels, isLoading } = useParcels();
  const { entries, isLoading: historyLoading } = useHistory();
  // Parcels followed before they kept their own photo: copy it from their scans.
  useEffect(() => {
    void keepParcelThumbnails().catch(() => undefined);
  }, []);
  // One name per shipment on every device (a rename here, a parcel changed on another device).
  useEffect(() => {
    if (parcels.some((parcel) => parcel.lot)) void parcelStore.reconcileLots().catch(() => undefined);
  }, [parcels]);
  // A scan deleted from the history can no longer be opened from its parcel.
  const scanIds = new Set(entries.map((entry) => entry.id));
  const hasScan = (id: string) => historyLoading || scanIds.has(id);
  const thumbnails = new Map(entries.map((entry) => [entry.id, entry.thumbnail]));
  // Received = in the user's hands, set by hand: the carrier's "delivered"
  // often means a forwarding warehouse abroad, not Madagascar.
  const isReceived = (parcel: Parcel) => Boolean(parcel.receivedAt);
  const totalSpent = parcels.reduce((total, parcel) => total + parcelTotalMga(parcel), 0);
  const [query, setQuery] = useState("");
  // Sea or air, as the forwarders sort them.
  const [shipping, setShipping] = useState<ShippingMode | "all">("all");
  // En cours, À retirer, Livrés: combined with sea or air.
  const [group, setGroup] = useState<ParcelGroup | "all">("all");
  // "Mettre à jour depuis le site du transitaire".
  const [forwarderOpen, setForwarderOpen] = useState(false);
  const deferredQuery = useDeferredValue(query);
  // Pro: the parcels by client, over a period, and one client's parcels.
  const reseller = usePlan().has("reseller");
  // Shared with the household: one's own parcels (shared or not), and the others' copies, read only.
  const household = useHousehold();
  const me = household?.userId ?? null;
  const householdId = household?.household?.id ?? null;
  const sharedParcels = useSharedParcels();
  const sharedIds = new Set(sharedParcels.filter((share) => isOwnShare(share, me)).map((share) => share.sourceId));
  const fromHousehold = sharedParcels.filter((share) => !isOwnShare(share, me));
  const memberName = (userId: string | undefined) => household?.household?.members.find((member) => member.userId === userId)?.label ?? null;
  const shareFor = (parcel: Parcel): ShareControl | null =>
    householdId && me
      ? {
          shared: sharedIds.has(parcel.id),
          toggle: () => void (sharedIds.has(parcel.id) ? unshareParcel(parcel.id) : shareParcel(parcel, householdId, me)),
        }
      : null;
  const now = useNow(60_000);
  const [view, setView] = useState<"parcels" | "clients" | "lots">("parcels");
  const [period, setPeriod] = useState<Period>("month");
  // Chosen days: this month so far, to start with.
  const [range, setRange] = useState<DayRange>(thisMonthSoFar);
  const [exporting, setExporting] = useState(false);
  const [clientFilter, setClientFilter] = useState<{ name: string | null } | null>(null);
  // One parcel open at a time: opening one closes the other. A parcel opened
  // from a scan ("?open=…") stays open until the user picks another one.
  const router = useRouter();
  const opened = typeof router.query.open === "string" ? router.query.open : null;
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const openId = picked === undefined ? opened : picked;
  const toggle = (id: string) => setPicked(openId === id ? null : id);
  // Another parcel asked for (this page already shown, a search or a filter
  // on): the list goes back to every parcel, so that one is always in sight.
  // "?q=" (from the search screen) fills the search once.
  const askedQuery = router.isReady && typeof router.query.q === "string" ? router.query.q : null;
  const [queryFor, setQueryFor] = useState<string | null>(null);
  if (askedQuery !== queryFor) {
    setQueryFor(askedQuery);
    if (askedQuery) setQuery(askedQuery);
  }
  const [shownFor, setShownFor] = useState(opened);
  if (opened !== shownFor) {
    setShownFor(opened);
    setPicked(undefined);
    if (opened) {
      setQuery("");
      setClientFilter(null);
      setShipping("all");
      setGroup("all");
      setView("parcels");
    }
  }
  const showClients = reseller && view === "clients";
  // Pro: the shipments (lots, containers) and their parcels.
  const showLots = reseller && view === "lots";
  const showList = !showClients && !showLots;
  const toast = useToast();
  const periodParcels = parcels.filter((parcel) => inPeriod(parcel, period, now, range));

  // The chosen period, for a file name ("2026-10") and a heading ("octobre 2026").
  const periodName = () => {
    const month = (offset: number) => {
      const date = new Date(now);
      return toDateInput(new Date(date.getFullYear(), date.getMonth() - offset, 1).getTime()).slice(0, 7);
    };
    const day = (value: string) => {
      const [year, monthIndex, date] = value.split("-").map(Number);
      return new Date(year, monthIndex - 1, date).getTime();
    };
    const monthStart = (offset: number) => {
      const date = new Date(now);
      return new Date(date.getFullYear(), date.getMonth() - offset, 1).getTime();
    };
    return period === "custom"
      ? { suffix: `${range.from}_au_${range.to}`, label: t("parcels.export.range", { from: formatDate(day(range.from), locale), to: formatDate(day(range.to), locale) }) }
      : period === "all"
        ? { suffix: `tout-${toDateInput(now)}`, label: t("parcels.export.allParcels") }
        : { suffix: month(period === "month" ? 0 : 1), label: formatMonthYear(monthStart(period === "month" ? 0 : 1), locale) };
  };

  // The period's parcels as an Excel workbook, client by client, oldest first.
  const exportParcels = async () => {
    if (exporting) return;
    haptics.tap();
    setExporting(true);
    const sorted = [...periodParcels].sort(
      (a, b) =>
        Number(!a.client?.trim()) - Number(!b.client?.trim()) ||
        (a.client ?? "").localeCompare(b.client ?? "", locale) ||
        parcelDate(a) - parcelDate(b),
    );
    const { suffix, label } = periodName();
    try {
      const bytes = await parcelsWorkbook(sorted, t, locale, {
        title: `${t("parcels.export.title")} · ${label}`,
        subtitle: t("parcels.export.exportedOn", { date: formatDate(now, locale) }),
      });
      const result = await shareFile(exportFileName(suffix), bytes, XLSX_TYPE, t("parcels.export.title"));
      if (result === "downloaded") toast(t("parcels.export.downloaded"));
    } catch {
      toast(t("parcels.export.failed"), "error");
    } finally {
      setExporting(false);
    }
  };
  // One client's statement for the period, to send them (PDF).
  const exportStatement = async (client: string) => {
    if (exporting) return;
    haptics.tap();
    setExporting(true);
    try {
      const result = await exportClientStatement(
        client,
        periodParcels.filter((parcel) => isForClient(parcel, client)),
        period === "all" ? { ...periodName(), label: t("parcels.statement.allTime") } : periodName(),
        t,
        locale,
      );
      if (result === "downloaded") toast(t("pdf.downloaded"));
    } catch {
      toast(t("pdf.failed"), "error");
    } finally {
      setExporting(false);
    }
  };
  const phoneOf = (client: string) => clientPhone({ client, updatedAt: 0 }, parcels);
  const clients = [...new Set(parcels.map((parcel) => parcel.client?.trim()).filter((name): name is string => Boolean(name)))].sort((a, b) =>
    a.localeCompare(b, locale),
  );

  // "SEA", "Maritime", "NORMAL", "Aérien"… all find the parcels sent that way.
  const shippingTexts = (parcel: Parcel) => {
    const { mode } = shippingModeOf(parcel);
    return mode ? [t(`parcel.shipping.${mode}`), mode === "sea" ? "SEA" : "NORMAL AIR"] : [];
  };

  // Everything known about a parcel can be searched, in the user's language.
  const searchTexts = (parcel: Parcel) => {
    const { info } = parcel;
    const total = parcelTotalMga(parcel);
    return [
      parcel.title,
      parcel.client,
      t(`parcel.statuses.${info.status}`),
      info.statusLabel,
      isReceived(parcel) ? t("parcels.receivedLabel") : t("parcels.ongoing"),
      parcel.receivedAt ? formatDate(parcel.receivedAt, locale) : null,
      info.carrier,
      info.trackingNumber,
      info.orderNumber,
      info.platform,
      info.seller,
      info.orderedAt,
      info.shippedAt,
      info.estimatedDelivery,
      info.destinationCity,
      info.total,
      ...shippingTexts(parcel),
      info.lastEvent?.description,
      info.lastEvent?.location,
      info.lastEvent?.at,
      ...info.items.flatMap((item) => [item.name, item.variant, item.price]),
      ...parcel.timeline.flatMap((item) => [item.event?.description, item.event?.location, item.event?.at]),
      parcel.priceMga,
      ...(parcel.fees ?? []).flatMap((fee) => [fee.label, fee.amountMga]),
      parcel.lot?.name,
      parcel.freight?.forwarder,
      parcel.forwarder?.name,
      parcel.forwarder?.transport,
      parcel.forwarder?.shippingMark,
      parcel.forwarder?.route,
      parcel.salePriceMga,
      parcel.paidMga,
      total || null,
      total ? formatAriary(total, locale) : null,
    ];
  };
  const visible = parcels
    .filter(
      (parcel) =>
        matchesSearch(searchTexts(parcel), deferredQuery) &&
        (!clientFilter || isForClient(parcel, clientFilter.name)) &&
        passesFilters(parcel, { group, mode: shipping }),
    )
    .sort(compareParcels);
  const shippingCounts = Object.fromEntries(shippingModes.map((mode) => [mode, parcels.filter((parcel) => shippingModeOf(parcel).mode === mode).length]));
  const groupCounts = Object.fromEntries(parcelGroups.map((name) => [name, parcels.filter((parcel) => parcelGroup(parcel) === name).length])) as Record<ParcelGroup, number>;
  const grouped = groupParcels(visible, compareParcels);

  return (
    <>
      <Seo title={`${t("parcels.title")} · ${t("meta.title")}`} noindex />
      <motion.div className={styles.page} variants={stagger} initial="hidden" animate="show">
        <motion.header variants={rise} className={styles.header}>
          <h1>{t("parcels.title")}</h1>
          {parcels.length > 0 && <p>{t("parcels.groupCount", { ongoing: groupCounts.ongoing, pickup: groupCounts.pickup, delivered: groupCounts.delivered })}</p>}
          {totalSpent > 0 && <p className={styles.totalAll}>{t("parcels.totalAll", { amount: formatAriary(totalSpent, locale) })}</p>}
        </motion.header>

        {!isLoading && (
          <motion.div variants={rise} className={styles.forwarderLine}>
            <Button variant="secondary" icon={<Globe />} onClick={() => setForwarderOpen(true)} data-testid="forwarder-open">
              {t("forwarder.button")}
            </Button>
          </motion.div>
        )}
        <ForwarderUpdate open={forwarderOpen} onClose={() => setForwarderOpen(false)} />

        {!isLoading && parcels.length === 0 ? (
          <motion.div variants={rise}>
            <EmptyState
              title={t("parcels.emptyTitle")}
              body={t("parcels.emptyBody")}
              action={
                <Button href="/" icon={<ScanLine />}>
                  {t("parcels.emptyCta")}
                </Button>
              }
            />
          </motion.div>
        ) : (
          <>
            {reseller && parcels.length > 0 && (
              <motion.div variants={rise}>
                <SegmentedControl
                  ariaLabel={t("parcels.clients.view")}
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "parcels", label: t("parcels.clients.parcelsTab"), icon: <Package size={16} /> },
                    { value: "clients", label: t("parcels.clients.clientsTab"), icon: <Users size={16} /> },
                    { value: "lots", label: t("parcelLots.tab"), icon: <Boxes size={16} /> },
                  ]}
                />
              </motion.div>
            )}
            {showClients && (
              <motion.div variants={rise}>
                <ParcelClients
                  parcels={periodParcels}
                  period={period}
                  onPeriod={setPeriod}
                  range={range}
                  onRange={setRange}
                  today={toDateInput(now)}
                  actions={
                    periodParcels.length > 0 &&
                    (period !== "custom" || isValidRange(range)) && (
                      <Button variant="secondary" icon={<FileSpreadsheet />} onClick={() => void exportParcels()} disabled={exporting}>
                        {exporting ? t("parcels.export.working") : t("parcels.export.button")}
                      </Button>
                    )
                  }
                  onStatement={(client) => void exportStatement(client)}
                  statementBusy={exporting}
                  onPick={(name) => {
                    setClientFilter({ name });
                    setQuery("");
                    setView("parcels");
                  }}
                />
              </motion.div>
            )}
            {showLots && (
              <motion.div variants={rise}>
                <ParcelLots parcels={parcels} />
              </motion.div>
            )}
            {showList && clientFilter && (
              <motion.button variants={rise} type="button" className={styles.clientFilter} onClick={() => setClientFilter(null)}>
                <UserRound size={14} /> {clientFilter.name ? t("parcels.forClient", { name: clientFilter.name }) : t("parcels.clients.none")}
                <X size={14} aria-label={t("parcels.clearSearch")} />
              </motion.button>
            )}
            {showList && parcels.length > 0 && (
              <motion.label variants={rise} className={styles.search}>
                <Search size={18} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("parcels.search")}
                  aria-label={t("parcels.search")}
                />
                {query && (
                  <button type="button" onClick={() => setQuery("")} aria-label={t("parcels.clearSearch")}>
                    <X size={16} />
                  </button>
                )}
              </motion.label>
            )}
            {showList && shippingModes.some((mode) => shippingCounts[mode] > 0) && (
              <motion.div variants={rise} className={styles.shippingFilter} role="group" aria-label={t("parcel.shipping.label")}>
                <button type="button" aria-pressed={shipping === "all"} onClick={() => setShipping("all")}>
                  {t("parcel.shipping.all")}
                </button>
                {shippingModes.map((mode) => {
                  const Icon = mode === "sea" ? Ship : Plane;
                  return (
                    <button key={mode} type="button" aria-pressed={shipping === mode} data-mode={mode} onClick={() => setShipping(shipping === mode ? "all" : mode)}>
                      <Icon size={14} />
                      {t(`parcel.shipping.${mode}`)}
                      <span>{shippingCounts[mode]}</span>
                    </button>
                  );
                })}
              </motion.div>
            )}
            {showList && parcels.length > 0 && (
              <motion.div variants={rise} className={styles.shippingFilter} role="group" aria-label={t("parcels.groups.label")} data-testid="parcel-group-filter">
                <button type="button" aria-pressed={group === "all"} onClick={() => setGroup("all")}>
                  {t("parcels.groups.all")}
                </button>
                {parcelGroups.map((name) => (
                  <button key={name} type="button" aria-pressed={group === name} data-group={name} onClick={() => setGroup(group === name ? "all" : name)}>
                    {t(`parcels.groups.${name}`)}
                    <span>{groupCounts[name]}</span>
                  </button>
                ))}
              </motion.div>
            )}
            {showList && (deferredQuery || clientFilter || shipping !== "all" || group !== "all") && visible.length === 0 && <p className={styles.noMatch}>{t("parcels.noMatch")}</p>}
            {showList && deferredQuery && visible.length > 0 && <p className={styles.matchCount}>{t("parcels.matchCount", { count: visible.length })}</p>}
            {showList &&
              parcelGroups.map(
                (name) =>
                  grouped[name].length > 0 && (
                    <motion.section key={name} variants={rise} className={styles.group} data-testid={`parcel-group-${name}`}>
                      <h2>
                        {t(`parcels.groups.${name}`)} <span className={styles.groupCount}>{grouped[name].length}</span>
                      </h2>
                      {grouped[name].map((parcel) => (
                        <ParcelRow
                          key={parcel.id}
                          parcel={parcel}
                          thumbnail={parcel.thumbnail ?? thumbnails.get(parcel.scanIds[0])}
                          clients={clients}
                          phone={clientPhone(parcel, parcels)}
                          phoneOf={phoneOf}
                          hasScan={hasScan}
                          reseller={reseller}
                          share={shareFor(parcel)}
                          received={isReceived(parcel)}
                          now={now}
                          open={openId === parcel.id}
                          onToggle={() => toggle(parcel.id)}
                        />
                      ))}
                    </motion.section>
                  ),
              )}
          </>
        )}
        {fromHousehold.length > 0 && (
          <motion.section variants={rise} className={styles.group} data-testid="household-parcels">
            <h2>{t("householdShare.parcel.fromHousehold")}</h2>
            {fromHousehold.map((share) => (
              <SharedParcelCard key={share.id} share={share} by={memberName(share.userId)} />
            ))}
          </motion.section>
        )}
      </motion.div>
    </>
  );
}

/**
 * One discreet line under the tracking number: when the server last checked
 * the parcel (Premium, signed in), how to turn it on (signed out), or the
 * plan that has it. Nothing while the plan isn't known, nor before the first
 * check (the tracking may be off on the server: nothing looks broken).
 */
function AutoTrackLine({ parcel, now }: { parcel: Parcel; now: number }) {
  const { t, locale } = useTranslation();
  const { plan, has, planFor } = usePlan();
  const { email } = useAccount();
  if (plan === null) return null;
  if (!has("parcelAutoTrack")) {
    const from = planFor("parcelAutoTrack");
    if (!from) return null;
    return (
      <Link href="/plans" className={styles.autoTrack} data-testid="parcel-autotrack-locked">
        <RefreshCw size={12} /> {t("parcels.autoTrack.locked")} <PlanBadge plan={from} />
      </Link>
    );
  }
  // A number 17TRACK refused: not followed, so no line (the user would think it is).
  if (parcel.autoTrack?.refused) return null;
  if (parcel.autoTrack) {
    const ago = checkedAgo(parcel.autoTrack.checkedAt, now);
    return (
      <span className={styles.autoTrack} data-testid="parcel-autotrack">
        <RefreshCw size={12} /> {t(`parcels.autoTrack.checked.${ago.unit}`, { count: formatNumber(ago.count, locale) })}
      </span>
    );
  }
  if (!email) {
    return (
      <Link href="/settings?section=account" className={styles.autoTrack} data-testid="parcel-autotrack-signin">
        <RefreshCw size={12} /> {t("parcels.autoTrack.signIn")}
      </Link>
    );
  }
  return null;
}

type ParcelRowProps = {
  parcel: Parcel;
  thumbnail?: string;
  clients: string[];
  /** Pro: the client's phone number, its own or from another of their parcels. */
  phone?: string;
  /** Any client's number known from their parcels (the edit sheet, when the client changes). */
  phoneOf: (client: string) => string | undefined;
  /** Whether a scan still exists in the history (to open it). */
  hasScan: (id: string) => boolean;
  received?: boolean;
  /** Pro: show what the client still owes. */
  reseller: boolean;
  /** In a household: share this parcel with it (read only for the others), or stop. */
  share: ShareControl | null;
  /** To tell the expected delivery day against today. */
  now: number;
  /** Its details are shown; the list keeps one parcel open at a time. */
  open: boolean;
  onToggle: () => void;
};

type ShareControl = { shared: boolean; toggle: () => void };

/** Another member's parcel shared with the household: where it is, read only. */
function SharedParcelCard({ share, by }: { share: SharedParcelRecord; by: string | null }) {
  const { t, locale } = useTranslation();
  const status = share.info.status as Parcel["info"]["status"];
  const tracking = typeof share.info.trackingNumber === "string" ? share.info.trackingNumber : null;
  return (
    <article className={styles.card} data-tone={share.receivedAt ? "done" : parcelTone(status)} data-testid="household-parcel">
      <div className={styles.summary}>
        <span className={styles.thumb}>
          {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
          {share.thumbnail ? <img src={share.thumbnail} alt="" /> : <Package size={20} />}
        </span>
        <span className={styles.text}>
          <strong>{share.title}</strong>
          <span className={styles.status}>{share.receivedAt ? t("parcels.receivedOn", { date: formatDate(share.receivedAt, locale) }) : t(`parcel.statuses.${status}`)}</span>
          {tracking && <small>{[t("parcel.trackingNumber"), tracking].join(" · ")}</small>}
          <span className={styles.client}>
            <UsersRound size={12} /> {t("householdShare.parcel.sharedBy", { name: by ?? t("householdShare.someone") })}
          </span>
        </span>
      </div>
    </article>
  );
}

function ParcelRow({ parcel, thumbnail, clients, phone, phoneOf, hasScan, reseller, share, received = false, now, open, onToggle }: ParcelRowProps) {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const card = useRef<HTMLElement>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // The card closing above shrinks the page: bring this one back into view once it has.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => card.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 280);
    return () => clearTimeout(timer);
  }, [open]);
  const [editing, setEditing] = useState(false);
  const { info, forwarder } = parcel;
  const step = parcelStep(info.status);
  // What the forwarder's page said: "Transport TC 10-10-26 · 2,8 kg · 0,05 m³ · Qté 1".
  const forwarderDetails = forwarder
    ? [
        forwarder.transport && t("forwarder.details.transport", { value: forwarder.transport }),
        forwarder.weightKg && t("forwarder.details.weight", { value: formatDecimal(forwarder.weightKg, locale) }),
        forwarder.volumeM3 && t("forwarder.details.volume", { value: formatDecimal(forwarder.volumeM3, locale) }),
        forwarder.quantity && t("forwarder.details.quantity", { value: formatNumber(forwarder.quantity, locale) }),
        forwarder.shippingMark && t("forwarder.details.mark", { value: forwarder.shippingMark }),
        forwarder.route,
      ].filter((line): line is string => Boolean(line))
    : [];
  // The latest scan still in the history; deleted ones can't be opened.
  const lastScan = [...parcel.scanIds].reverse().find(hasScan);
  const total = parcelTotalMga(parcel);
  const shipping = shippingModeOf(parcel);
  const ShippingIcon = shipping.mode === "sea" ? Ship : Plane;
  const statusText = received
    ? parcel.receivedAt
      ? t("parcels.receivedOn", { date: formatDate(parcel.receivedAt, locale) })
      : t("parcels.receivedLabel")
    : info.status === "delivered"
      ? t("parcels.deliveredWaiting")
      : t(`parcel.statuses.${info.status}`);
  const delivery = received ? null : deliveryState(parcel, now);
  const deliveryText =
    delivery &&
    (delivery.when === "today"
      ? t("parcels.expectedToday")
      : delivery.when === "late"
        ? t("parcels.expectedLate", { date: formatDay(delivery.day, locale, { weekday: false }) })
        : t("parcels.expected", { date: formatDay(delivery.day, locale) }));

  // Pro: the status for the client, in their WhatsApp chat when their number is known, else shared.
  const sendStatus = async () => {
    haptics.tap();
    const message = parcelStatusMessage(parcel, t, locale);
    const link = whatsappLink(phone, message);
    if (link) {
      openExternal(link);
      return;
    }
    // Pasted as it is in the client's chat: no title above « Bonjour… ».
    const outcome = await shareText(t("parcelWhatsapp.shareTitle", { title: parcel.title }), message, { copyTitle: false });
    if (outcome === "copied") toast(t("parcelWhatsapp.copied"));
    else if (outcome === "unavailable") toast(t("parcelWhatsapp.failed"), "error");
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      haptics.tap();
      toast(t("parcel.copied"));
    } catch {
      toast(t("parcel.copyFailed"), "error");
    }
  };

  return (
    <article ref={card} className={styles.card} data-tone={received ? "done" : info.status === "delivered" ? "ok" : parcelTone(info.status)}>
      <button
        type="button"
        className={styles.summary}
        onClick={() => {
          setConfirmRemove(false);
          onToggle();
        }}
        aria-expanded={open}
      >
        <span className={styles.thumb}>
          {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
          {thumbnail ? <img src={thumbnail} alt="" /> : <Package size={20} />}
        </span>
        <span className={styles.text}>
          <strong>{parcel.title}</strong>
          {parcel.client && (
            <span className={styles.client}>
              <UserRound size={12} /> {t("parcels.forClient", { name: parcel.client })}
            </span>
          )}
          {reseller && parcel.lot && (
            <span className={styles.client}>
              <Boxes size={12} /> {t("parcelLots.badge", { name: parcel.lot.name })}
            </span>
          )}
          {forwarder?.transport && forwarder.transport !== parcel.lot?.name && (
            <span className={styles.client} data-testid="parcel-transport">
              <Container size={12} /> {forwarder.transport}
            </span>
          )}
          <span className={styles.status}>{statusText}</span>
          {delivery && (
            <span className={styles.expected} data-when={delivery.when}>
              <CalendarClock size={12} /> {deliveryText}
            </span>
          )}
          {shipping.mode && (
            <span className={styles.shipping} data-mode={shipping.mode} title={t(`parcel.shipping.source.${shipping.source}`)}>
              <ShippingIcon size={12} /> {t(`parcel.shipping.${shipping.mode}`)}
            </span>
          )}
          {info.lastEvent && <small>{[info.lastEvent.description, info.lastEvent.at].filter(Boolean).join(" · ")}</small>}
          {total > 0 && <span className={styles.cost}>{formatAriary(total, locale)}</span>}
          {reseller && parcelDueMga(parcel) > 0 && <span className={styles.due}>{t("parcels.sale.dueShort", { amount: formatAriary(parcelDueMga(parcel), locale) })}</span>}
        </span>
        <ChevronDown size={18} className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`} />
      </button>

      <div className={styles.bar} aria-hidden>
        {parcelSteps.map((name, index) => (
          <span key={name} className={received || index <= step ? styles.barDone : undefined} />
        ))}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className={styles.more}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: easeOut }}
          >
            <div className={styles.moreInner}>
              {info.trackingNumber && (
                <div className={styles.tracking}>
                  <button type="button" onClick={() => void copy(info.trackingNumber!)}>
                    <span>
                      <small>{[info.carrier, t("parcel.trackingNumber")].filter(Boolean).join(" · ")}</small>
                      <strong>{info.trackingNumber}</strong>
                    </span>
                    <Copy size={16} />
                  </button>
                  <a href={trackingUrl(info.trackingNumber, locale)} target="_blank" rel="noopener noreferrer">
                    {t("parcel.trackOnline")} <ExternalLink size={14} />
                  </a>
                  {!received && info.status !== "delivered" && info.status !== "returned" && <AutoTrackLine parcel={parcel} now={now} />}
                </div>
              )}

              {forwarder && forwarderDetails.length > 0 && (
                <section className={styles.block} data-testid="parcel-forwarder">
                  <h3>{forwarder.name ? t("forwarder.cardTitleNamed", { name: forwarder.name }) : t("forwarder.cardTitle")}</h3>
                  <p className={styles.forwarderDetails}>{forwarderDetails.join(" · ")}</p>
                  <small className={styles.manual}>{t("forwarder.readOn", { date: formatDateTime(forwarder.readAt, locale) })}</small>
                </section>
              )}

              <section className={styles.block}>
                <h3>{t("parcels.cost")}</h3>
                <ParcelCosts parcel={parcel} />
              </section>

              <ol className={styles.timeline} aria-label={t("parcels.timeline")}>
                {[...parcel.timeline].reverse().map((item) => (
                  <li key={`${item.scanId}-${item.at}`}>
                    <span className={styles.dot} />
                    <div>
                      <strong>{t(`parcel.statuses.${item.status}`)}</strong>
                      {item.event && (
                        <small>
                          <MapPin size={12} /> {[item.event.description, item.event.location, item.event.at].filter(Boolean).join(" · ")}
                        </small>
                      )}
                      {item.scanId && hasScan(item.scanId) ? (
                        <Link href={{ pathname: "/result", query: { id: item.scanId } }} className={styles.scanLink}>
                          {t("parcels.scannedOn", { date: formatDateTime(item.at, locale) })}
                        </Link>
                      ) : item.scanId === FORWARDER_SCAN_ID ? (
                        <span className={styles.manual}>{t("forwarder.timeline")}</span>
                      ) : item.scanId === AUTO_TRACK_SCAN_ID ? (
                        <span className={styles.manual}>{t("parcels.autoTrack.timeline", { date: formatDateTime(item.at, locale) })}</span>
                      ) : item.scanId ? (
                        <span className={styles.manual}>{t("parcels.scannedOn", { date: formatDateTime(item.at, locale) })}</span>
                      ) : (
                        <span className={styles.manual}>{t("parcels.editedOn", { date: formatDateTime(item.at, locale) })}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ol>

              <div className={styles.actions}>
                <Button variant="secondary" size="md" icon={<Pencil />} onClick={() => setEditing(true)}>
                  {t("parcels.edit")}
                </Button>
                {reseller && parcel.client?.trim() && (
                  <Button variant="secondary" size="md" icon={<MessageCircle />} onClick={() => void sendStatus()} data-testid="parcel-send-status">
                    {t("parcelWhatsapp.button")}
                  </Button>
                )}
                {share && (
                  <Button
                    variant="secondary"
                    size="md"
                    icon={<UsersRound />}
                    data-testid={share.shared ? "parcel-unshare" : "parcel-share-household"}
                    onClick={() => {
                      haptics.tap();
                      share.toggle();
                      toast(share.shared ? t("householdShare.parcel.stopped") : t("householdShare.parcel.shared"));
                    }}
                  >
                    {share.shared ? t("householdShare.parcel.stop") : t("householdShare.parcel.share")}
                  </Button>
                )}
                {lastScan && (
                  <Button href={`/result?id=${lastScan}`} variant="secondary" size="md">
                    {t("parcels.openScan")}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="md"
                  icon={received ? <RotateCcw /> : <Check />}
                  onClick={() => {
                    haptics.tap();
                    void parcelStore.markReceived(parcel, !received);
                  }}
                >
                  {received ? t("parcels.markOngoing") : t("parcels.markReceived")}
                </Button>
                <Button
                  variant={confirmRemove ? "danger" : "ghost"}
                  size="md"
                  icon={<Trash2 />}
                  onClick={() => {
                    if (!confirmRemove) {
                      setConfirmRemove(true);
                      return;
                    }
                    haptics.press();
                    void parcelStore.remove(parcel.id);
                    toast(t("parcels.removed"));
                  }}
                >
                  {confirmRemove ? t("parcels.confirmRemove") : t("parcels.remove")}
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <ParcelEditSheet parcel={parcel} open={editing} onClose={() => setEditing(false)} clients={clients} phoneOf={phoneOf} />
    </article>
  );
}
