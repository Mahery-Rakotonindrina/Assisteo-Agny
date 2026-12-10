import Link from "next/link";
import { useEffect } from "react";
import { ArrowRight, CalendarDays, ChevronRight, Gauge, HandCoins, HeartPulse, ListChecks, Package, Search, Sparkles, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import { Button } from "@/components/Button";
import { PlanBadge } from "@/components/PlanBadge";
import { useIsDesktop } from "@/hooks/useIsDesktop";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { formatDate } from "@/lib/format";
import type { PlanFeature } from "@/lib/plans";
import { useSettings } from "@/lib/settings/SettingsProvider";
import { allSeen, firstSeen, homeNews, isNewcomer, shownNews, whatsNew, WHATS_NEW_HREF, type WhatsNewEntry } from "@/lib/whatsNew";
import { useWhatsNewSeen } from "@/services/whatsNewSeen";
import styles from "./WhatsNew.module.scss";

const icons: Record<string, LucideIcon> = {
  "list-prices": ListChecks,
  "expenses-lite": Wallet,
  "loans-premium": HandCoins,
  "parcel-groups": Package,
  "price-history": TrendingUp,
  meters: Gauge,
  agenda: CalendarDays,
  search: Search,
  health: HeartPulse,
};

/** Whether an entry can be shown (its feature on), and the plan label when the account does not have it. */
function usePlanLabels() {
  const { has, planFor } = usePlan();
  return {
    shown: (feature: PlanFeature) => planFor(feature) !== null,
    label: (entry: WhatsNewEntry) => (entry.feature && !has(entry.feature) ? planFor(entry.feature) : null),
  };
}

function Line({ entry, onOpen, withDate }: { entry: WhatsNewEntry; onOpen?: () => void; withDate?: boolean }) {
  const { t, locale } = useTranslation();
  const { label } = usePlanLabels();
  const Icon = icons[entry.id] ?? Sparkles;
  const plan = label(entry);
  return (
    <Link href={entry.href} className={styles.line} onClick={onOpen} data-testid="whats-new-line" data-id={entry.id}>
      <span className={styles.icon}>
        <Icon size={18} aria-hidden />
      </span>
      <span className={styles.text}>
        <strong>
          {t(`${entry.text}.title`)} {plan && <PlanBadge plan={plan} />}
        </strong>
        <small>{t(`${entry.text}.body`)}</small>
        {withDate && <time dateTime={entry.date}>{formatDate(new Date(`${entry.date}T12:00:00`).getTime(), locale)}</time>}
      </span>
      <ChevronRight size={16} aria-hidden className={styles.chevron} />
    </Link>
  );
}

/**
 * "Nouveautés" on the home screen: up to three features that arrived since
 * the last visit, shown once. Never to a newcomer (everything is marked seen
 * the first time), never before the history is known.
 */
export function WhatsNewCard({ ready, hasData }: { ready: boolean; hasData: boolean }) {
  const { t } = useTranslation();
  const { settings, ready: settingsReady } = useSettings();
  const isDesktop = useIsDesktop();
  const { shown } = usePlanLabels();
  const [seen, save] = useWhatsNewSeen();
  const known = seen !== "unknown" && ready && settingsReady;
  const newcomer = isNewcomer({ hasData, onboardingDone: settings.onboardingDone, isDesktop });

  // The first time on this device: a newcomer has seen it all already.
  const toStore = known ? firstSeen(seen, newcomer) : null;
  useEffect(() => {
    if (toStore) save(toStore);
  }, [toStore, save]);

  if (!known || toStore) return null;
  const news = homeNews(whatsNew, seen ?? [], shown);
  if (!news) return null;
  const close = () => save(allSeen(seen));

  return (
    <section className={styles.card} aria-labelledby="whats-new" data-testid="whats-new">
      <header className={styles.head}>
        <Sparkles size={16} aria-hidden />
        <h2 id="whats-new">{t("whatsNew.title")}</h2>
        <Button variant="ghost" className={styles.seen} onClick={close} data-testid="whats-new-seen">
          {t("whatsNew.seen")}
        </Button>
      </header>
      <div className={styles.lines}>
        {news.items.map((entry) => (
          <Line key={entry.id} entry={entry} onOpen={close} />
        ))}
      </div>
      {news.more && (
        <Link href={WHATS_NEW_HREF} className={styles.all} onClick={close} data-testid="whats-new-all">
          {t("whatsNew.seeAll")} <ArrowRight size={14} aria-hidden />
        </Link>
      )}
    </section>
  );
}

/** Every entry that can be shown, with its date: the "Nouveautés" section of /decouvrir. */
export function WhatsNewList() {
  const { shown } = usePlanLabels();
  return (
    <div className={`${styles.lines} ${styles.list}`} data-testid="whats-new-list">
      {shownNews(whatsNew, shown).map((entry) => (
        <Line key={entry.id} entry={entry} withDate />
      ))}
    </div>
  );
}
