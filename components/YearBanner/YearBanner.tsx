import Link from "next/link";
import { CalendarRange, X } from "lucide-react";
import { Button } from "@/components/Button";
import { useDismissed } from "@/hooks/useDismissed";
import { useNow } from "@/hooks/useNow";
import { useTranslation } from "@/hooks/useTranslation";
import { isYearSeason, reviewYear, yearBannerKey } from "@/lib/yearReview";
import styles from "./YearBanner.module.scss";

/**
 * "Mon année", on the home screen from 1 December to 31 January: a link to the
 * review of the year. Closed once, it stays closed (for that year's review).
 */
export function YearBanner() {
  const now = useNow(3_600_000);
  if (!isYearSeason(now)) return null;
  return <Banner year={reviewYear(now)} />;
}

function Banner({ year }: { year: number }) {
  const { t } = useTranslation();
  const [closed, close] = useDismissed(yearBannerKey(year));
  if (closed) return null;

  return (
    <section className={styles.banner} aria-labelledby="year-banner" data-testid="year-banner">
      <Link href="/mon-annee" className={styles.link}>
        <CalendarRange size={20} aria-hidden />
        <span>
          <strong id="year-banner">{t("year.banner.title", { year })}</strong>
          <small>{t("year.banner.body")}</small>
          <em>{t("year.banner.cta")}</em>
        </span>
      </Link>
      <Button variant="ghost" size="icon" icon={<X />} aria-label={t("year.banner.close")} onClick={close} data-testid="year-banner-close" />
    </section>
  );
}
