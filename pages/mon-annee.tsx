import Link from "next/link";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { BookOpen, CalendarDays, FolderLock, HandCoins, HeartPulse, Package, ScanLine, Share2, Sparkles, Sprout, Syringe, Wallet, type LucideIcon } from "lucide-react";
import { Button } from "@/components/Button";
import { Seo } from "@/components/Seo";
import { useToast } from "@/components/Toast";
import { Toggle } from "@/components/Toggle";
import { useExpenseLabels } from "@/hooks/useExpenseLabels";
import { useExpenses } from "@/hooks/useExpenses";
import { useNow } from "@/hooks/useNow";
import { useTranslation } from "@/hooks/useTranslation";
import { useYearReview } from "@/hooks/useYearReview";
import { config } from "@/lib/config";
import { formatAriary, formatTag } from "@/lib/format";
import { rise, stagger } from "@/lib/motion";
import { reviewYear, yearEnded, yearLines, type YearFormat, type YearLineId } from "@/lib/yearReview";
import { shareYearPicture } from "@/services/yearPicture";
import styles from "@/styles/MonAnnee.module.scss";

const icons: Record<YearLineId, LucideIcon> = {
  scans: ScanLine,
  scansTop: ScanLine,
  papers: FolderLock,
  parcels: Package,
  spent: Wallet,
  spentHidden: Wallet,
  top: Wallet,
  peak: Wallet,
  peakHidden: Wallet,
  loans: HandCoins,
  appointments: HeartPulse,
  vaccines: Syringe,
  plants: Sprout,
  busiest: CalendarDays,
};

/** The app's address as written on the picture ("assisteo.example", no "https://"); empty when the build has none. */
const appAddress = () => (config.siteUrl || config.apiBaseUrl).replace(/^https?:\/\//, "").replace(/\/$/, "");

/**
 * "Mon année": the review of the year from what is on this device, for
 * everyone (with or without an account). Only the parts the person uses and
 * their plan gives; a picture to share, without the amounts unless asked.
 */
export default function MonAnnee() {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const now = useNow(3_600_000);
  const year = reviewYear(now);
  // In January the year reviewed is over: an empty one is not "starting".
  const ended = yearEnded(now);
  const review = useYearReview(year, now);
  const { records } = useExpenses();
  const { categoryName } = useExpenseLabels(records);
  const [amounts, setAmounts] = useState(false);
  const [busy, setBusy] = useState(false);

  const format = useMemo<YearFormat>(
    () => ({
      money: (amountMga) => formatAriary(amountMga, locale),
      month: (month) => new Intl.DateTimeFormat(formatTag(locale), { month: "long" }).format(new Date(year, month, 15)),
      scanCategory: (category) => t(`categories.${category}`),
      spendCategory: categoryName,
    }),
    [locale, year, t, categoryName],
  );
  const lines = useMemo(() => (review ? yearLines(review, t, format, true) : []), [review, t, format]);

  async function share() {
    if (!review || busy) return;
    setBusy(true);
    try {
      const picture = yearLines(review, t, format, amounts);
      const result = await shareYearPicture({ appName: t("meta.title"), title: t("year.title"), year, lines: picture, address: appAddress() });
      if (result === "downloaded") toast(t("year.downloaded"));
    } catch {
      toast(t("year.shareError"), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Seo title={`${t("year.title")} ${year} · ${t("meta.title")}`} noindex />
      <motion.div className={styles.page} variants={stagger} initial="hidden" animate="show">
        <motion.header variants={rise} className={styles.header}>
          <h1>
            {t("year.title")} <span className={styles.year}>{year}</span>
          </h1>
          <p>{t("year.lead")}</p>
        </motion.header>

        {review === null ? (
          <p className={styles.muted} role="status">
            {t("year.loading")}
          </p>
        ) : review.empty ? (
          <motion.section variants={rise} className={styles.empty} data-testid="year-empty">
            <Sparkles size={22} aria-hidden />
            <p>{ended ? t("year.emptyEnded", { year, next: year + 1 }) : t("year.empty", { year })}</p>
            <Link href="/" className={styles.start}>
              {ended ? t("year.startNext", { next: year + 1 }) : t("year.start")}
            </Link>
          </motion.section>
        ) : (
          <>
            <motion.ul variants={rise} className={styles.list} data-testid="year-lines">
              {lines.map((line) => {
                const Icon = icons[line.id] ?? BookOpen;
                return (
                  <li key={line.id} data-line={line.id}>
                    <Icon size={18} aria-hidden />
                    <span>{line.text}</span>
                  </li>
                );
              })}
            </motion.ul>

            <motion.section variants={rise} className={styles.share} aria-labelledby="year-share">
              <h2 id="year-share">{t("year.shareTitle")}</h2>
              <p>{t("year.shareHint")}</p>
              {review.expenses && <Toggle checked={amounts} onChange={setAmounts} label={t("year.showAmounts")} />}
              <Button icon={<Share2 />} onClick={() => void share()} disabled={busy} data-testid="year-share">
                {t("year.share")}
              </Button>
            </motion.section>
          </>
        )}
      </motion.div>
    </>
  );
}
