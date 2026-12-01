import { useRouter } from "next/router";
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { BellRing, Camera, Droplet, Gauge, Plus, Settings2, TriangleAlert, Zap } from "lucide-react";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { ExpenseSheet } from "@/components/Expenses/ExpenseSheet";
import { PlanLock } from "@/components/PlanLock";
import { useMeters } from "@/hooks/useMeters";
import { useNow } from "@/hooks/useNow";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { formatAriary, formatDate } from "@/lib/format";
import { liveMeters, monthlyUse, summarize, type Meter, type MeterReading, type MeterSummary } from "@/lib/meters";
import { rise } from "@/lib/motion";
import { MeterChart } from "./MeterChart";
import { MeterForm, ReadingForm } from "./MeterForms";
import { useMeterFormat } from "./format";
import styles from "./Meters.module.scss";

/** When a form opens (read in the handlers only). */
const clock = () => Date.now();

type Sheet = null | { type: "meter"; meter: Meter | null } | { type: "reading"; meter: Meter; reading: MeterReading | null; at: number };

export const utilityIcon = { electricity: Zap, water: Droplet } as const;

/**
 * "Mes compteurs" (Mes papiers): the JIRAMA meters, their readings by photo
 * or by hand, the use between two readings (a day, a month), a 6-month chart
 * and the bill it makes at the unit price the user typed. From Lite, an
 * alert when the use jumps and a monthly reminder to read the meter.
 */
export function MetersPanel() {
  const { t } = useTranslation();
  const router = useRouter();
  const now = useNow(60_000);
  const { records, isLoading } = useMeters();
  const { plan, has, planFor, name } = usePlan();
  const alerts = has("meterAlerts");
  const meters = useMemo(() => liveMeters(records), [records]);
  const summaries = useMemo(() => meters.map((meter) => summarize(meter, records)), [meters, records]);
  const [sheet, setSheet] = useState<Sheet>(null);
  // Opened from a notification, the agenda or the search: that meter in sight.
  const focus = typeof router.query.meter === "string" ? router.query.meter : null;
  const lockPlan = planFor("meterAlerts");

  useEffect(() => {
    if (!focus || isLoading) return;
    document.getElementById(`meter-${focus}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [focus, isLoading]);

  const addReading = (meter: Meter) => setSheet({ type: "reading", meter, reading: null, at: clock() });

  if (!isLoading && meters.length === 0) {
    return (
      <>
        <motion.div variants={rise}>
          <EmptyState
            title={t("meters.emptyTitle")}
            body={t("meters.emptyBody")}
            action={
              <div className={styles.emptyActions}>
                <Button icon={<Plus />} onClick={() => setSheet({ type: "meter", meter: null })} data-testid="meter-new">
                  {t("meters.add")}
                </Button>
                <Button href="/" variant="secondary" icon={<Camera />}>
                  {t("meters.byPhoto")}
                </Button>
              </div>
            }
          />
        </motion.div>
        {renderSheet()}
      </>
    );
  }

  return (
    <>
      <motion.section variants={rise} className={styles.panel} data-testid="meters">
        <p className={styles.lead}>{t("meters.lead")}</p>
        <ul className={styles.list}>
          {summaries.map((summary) => (
            <MeterCard
              key={summary.meter.id}
              summary={summary}
              now={now}
              alerts={alerts}
              focused={summary.meter.id === focus}
              onRead={() => addReading(summary.meter)}
              onEdit={() => setSheet({ type: "meter", meter: summary.meter })}
              onOpenReading={(reading) => setSheet({ type: "reading", meter: summary.meter, reading, at: reading.at })}
            />
          ))}
        </ul>
        <div className={styles.actions}>
          <Button variant="secondary" icon={<Plus />} onClick={() => setSheet({ type: "meter", meter: null })} data-testid="meter-new">
            {t("meters.add")}
          </Button>
          <Button href="/" variant="secondary" icon={<Camera />}>
            {t("meters.byPhoto")}
          </Button>
        </div>
        {plan !== null && !alerts && <PlanLock plan={lockPlan} text={t("meters.locked", { plan: lockPlan ? name(lockPlan) : "" })} />}
        <p className={styles.note}>{t("meters.estimateNote")}</p>
      </motion.section>
      {renderSheet()}
    </>
  );

  function renderSheet() {
    const title = !sheet ? "" : sheet.type === "meter" ? t(sheet.meter ? "meters.form.edit" : "meters.form.new") : t(sheet.reading ? "meters.reading.edit" : "meters.reading.new");
    return (
      <ExpenseSheet open={sheet !== null} title={title} onClose={() => setSheet(null)}>
        {sheet?.type === "meter" && (
          <MeterForm
            key={sheet.meter?.id ?? "new"}
            meter={sheet.meter}
            alerts={alerts}
            onDone={(created) => setSheet(created ? { type: "reading", meter: created, reading: null, at: clock() } : null)}
          />
        )}
        {sheet?.type === "reading" && <ReadingForm key={sheet.reading?.id ?? "new"} meter={sheet.meter} reading={sheet.reading} at={sheet.at} records={records} alerts={alerts} onDone={() => setSheet(null)} />}
      </ExpenseSheet>
    );
  }
}

function MeterCard({
  summary,
  now,
  alerts,
  focused,
  onRead,
  onEdit,
  onOpenReading,
}: {
  summary: MeterSummary;
  now: number;
  alerts: boolean;
  focused: boolean;
  onRead: () => void;
  onEdit: () => void;
  onOpenReading: (reading: MeterReading) => void;
}) {
  const { t, locale } = useTranslation();
  const { amount, perDay, unit } = useMeterFormat();
  const { meter, readings, periods, flags, last, lastPeriod, spike, estimate } = summary;
  const Icon = utilityIcon[meter.utility];
  const u = unit(meter.utility);
  const months = useMemo(() => monthlyUse(periods, now), [periods, now]);
  const hasChart = months.some((month) => month.used !== null);

  return (
    <li id={`meter-${meter.id}`} className={styles.card} data-testid="meter-card" data-utility={meter.utility} data-focused={focused || undefined}>
      <div className={styles.head}>
        <h3>
          <Icon size={16} aria-hidden /> {meter.name}
        </h3>
        <Button variant="ghost" icon={<Settings2 />} onClick={onEdit} aria-label={t("meters.form.editOf", { name: meter.name })} data-testid="meter-edit" />
      </div>
      <p className={styles.sub}>
        {[t(`meters.utilities.${meter.utility}`), meter.number && t("meters.numberShort", { number: meter.number }), meter.reminderDay && alerts && t("meters.reminderOn", { day: meter.reminderDay })].filter(Boolean).join(" · ")}
      </p>

      {last ? (
        <p className={styles.last} data-testid="meter-last">
          <strong>
            {amount(last.value)} {u}
          </strong>
          <span>{t("meters.lastOn", { date: formatDate(last.at, locale) })}</span>
        </p>
      ) : (
        <p className={styles.muted}>{t("meters.noReading")}</p>
      )}

      {lastPeriod ? (
        <div className={styles.use} data-testid="meter-use">
          <p>{t("meters.use.between", { used: amount(lastPeriod.used), unit: u, days: Math.round(lastPeriod.days), from: formatDate(lastPeriod.from.at, locale) })}</p>
          <p>
            <strong>{t("meters.use.perDay", { value: perDay(lastPeriod.perDay), unit: u })}</strong> · {t("meters.use.perMonth", { value: amount(lastPeriod.perMonth), unit: u })}
          </p>
          {estimate !== null ? (
            <p className={styles.estimate} data-testid="meter-estimate">
              {t("meters.estimate", { amount: formatAriary(estimate, locale) })}
            </p>
          ) : (
            <p className={styles.muted}>{t(`meters.noPrice.${meter.utility}`)}</p>
          )}
        </div>
      ) : (
        last && <p className={styles.muted}>{t("meters.needTwo")}</p>
      )}

      {spike && alerts && (
        <p className={styles.spike} role="alert" data-testid="meter-spike">
          <TriangleAlert size={18} aria-hidden />
          <span>{t(`meters.spike.body.${meter.utility}`, { percent: spike.percent })}</span>
        </p>
      )}

      {hasChart && <MeterChart months={months} unit={u} />}

      <div className={styles.cardActions}>
        <Button icon={<Gauge />} onClick={onRead} data-testid="meter-read">
          {t("meters.read")}
        </Button>
        <Button href="/" variant="secondary" icon={<Camera />}>
          {t("meters.photo")}
        </Button>
      </div>

      {readings.length > 0 && (
        <details className={styles.readings}>
          <summary>{t("meters.readings", { count: readings.length })}</summary>
          <ul>
            {[...readings].reverse().map((reading) => {
              const flag = flags.get(reading.id);
              return (
                <li key={reading.id}>
                  <button type="button" onClick={() => onOpenReading(reading)} data-testid="meter-reading" data-flag={flag}>
                    <span>{formatDate(reading.at, locale)}</span>
                    <strong>
                      {amount(reading.value)} {u}
                    </strong>
                    {reading.scanId && <small>{t("meters.byScan")}</small>}
                    {flag && <small className={styles.flag}>{t(`meters.flags.${flag}`)}</small>}
                    {reading.note && <small>{reading.note}</small>}
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {alerts && !meter.reminderDay && (
        <button type="button" className={styles.reminderHint} onClick={onEdit}>
          <BellRing size={14} aria-hidden /> {t("meters.reminderHint")}
        </button>
      )}
    </li>
  );
}
