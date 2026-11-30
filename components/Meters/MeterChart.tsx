import { useTranslation } from "@/hooks/useTranslation";
import { formatMonth } from "@/lib/format";
import type { MonthUse } from "@/lib/meters";
import { useMeterFormat } from "./format";
import styles from "./Meters.module.scss";

/**
 * The use of the last 6 months, a bar each (the readings spread over their
 * days), its value above it; a month with no reading around it stays empty.
 * The list is the table view: each bar reads "nov. : 145 kWh".
 */
export function MeterChart({ months, unit }: { months: MonthUse[]; unit: string }) {
  const { t, locale } = useTranslation();
  const { amount } = useMeterFormat();
  const peak = Math.max(...months.map((month) => month.used ?? 0), 1e-9);
  return (
    <ul className={styles.chart} aria-label={t("meters.chart")} data-testid="meter-chart">
      {months.map(({ month, start, used }) => {
        const label = formatMonth(start, locale);
        const value = used === null ? t("meters.noData") : `${amount(used)} ${unit}`;
        return (
          <li key={month} aria-label={t("meters.chartBar", { month: label, value })}>
            <small className={styles.value} aria-hidden>
              {used === null ? "–" : amount(used)}
            </small>
            <span className={styles.column} aria-hidden>
              {used !== null && <span style={{ height: `${Math.max((used / peak) * 100, used > 0 ? 4 : 0)}%` }} />}
            </span>
            <small aria-hidden>{label}</small>
          </li>
        );
      })}
    </ul>
  );
}
