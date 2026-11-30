import { useRef, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/Button";
import sheetStyles from "@/components/Expenses/Expenses.module.scss";
import formStyles from "@/components/EmergencyCard/EmergencyCard.module.scss";
import { PlanLock } from "@/components/PlanLock";
import { useToast } from "@/components/Toast";
import { Toggle } from "@/components/Toggle";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { toDateInput } from "@/lib/format";
import { METER_NAME_MAX, METER_NUMBER_MAX, READING_NOTE_MAX, readIndex, readPrice, spikeAfter, unitOf, utilities, type Meter, type MeterReading, type MeterRecord, type Utility } from "@/lib/meters";
import { haptics } from "@/services/device";
import { notifySpike } from "@/services/meterReminders";
import { meterStore } from "@/services/meterStore";
import styles from "./Meters.module.scss";

/** Read in the handlers only. */
const clock = () => Date.now();

const days = Array.from({ length: 31 }, (_, index) => index + 1);

/** A number as typed back in a field ("812,5" in French). */
const asText = (value: number | undefined, locale: string) => (value === undefined ? "" : locale === "en" ? String(value) : String(value).replace(".", ","));

/** "2026-11-12" to that day: now when it is today, else at noon (a day typed, the hour unknown). */
function dayToTime(day: string, now: number): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  if (day === toDateInput(now)) return now;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return Number.isNaN(date.getTime()) || date.getTime() > now ? null : date.getTime();
}

/** One save at a time: a double tap saves once (the ref, as the state is not updated yet), the button greyed meanwhile. */
function useOnce() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const once = async (run: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await run();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, once };
}

/** A meter, new or changed: its kind, name, number, unit price and the day of its reminder (Lite). New, it goes on to its first reading. */
export function MeterForm({ meter, alerts, onDone }: { meter: Meter | null; alerts: boolean; onDone: (created: Meter | null) => void }) {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const { plan, planFor, name: planName } = usePlan();
  const [utility, setUtility] = useState<Utility>(meter?.utility ?? "electricity");
  const [name, setName] = useState(meter?.name ?? "");
  const [number, setNumber] = useState(meter?.number ?? "");
  const [price, setPrice] = useState(asText(meter?.unitPrice, locale));
  const [day, setDay] = useState(meter?.reminderDay ? String(meter.reminderDay) : "");
  const [wrongPrice, setWrongPrice] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { busy, once } = useOnce();
  const lockPlan = planFor("meterAlerts");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const unitPrice = price.trim() ? readPrice(price) : undefined;
    if (unitPrice === null) {
      setWrongPrice(true);
      return;
    }
    await once(async () => {
      haptics.success();
      // Without the plan the day picked before stays kept (it rings again with the plan).
      const reminderDay = alerts ? (day ? Number(day) : undefined) : meter?.reminderDay;
      const saved = await meterStore.saveMeter({ utility, name, number, unitPrice, reminderDay }, t(`meters.utilities.${utility}`), meter?.id);
      toast(t(meter ? "meters.form.saved" : "meters.form.added"));
      onDone(meter ? null : saved);
    });
  };

  const remove = async () => {
    if (!meter) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    haptics.press();
    await meterStore.removeMeter(meter.id);
    toast(t("meters.form.removed"));
    onDone(null);
  };

  return (
    <form className={`${sheetStyles.form} ${formStyles.form}`} onSubmit={(event) => void submit(event)} noValidate data-testid="meter-form">
      {!meter && (
        <div className={styles.kinds} role="group" aria-label={t("meters.form.utility")}>
          {utilities.map((item) => (
            <button key={item} type="button" aria-pressed={utility === item} onClick={() => setUtility(item)} data-testid="meter-utility" data-utility={item}>
              {t(`meters.utilities.${item}`)}
            </button>
          ))}
        </div>
      )}
      <label>
        {t("meters.form.name")}
        <input value={name} maxLength={METER_NAME_MAX} placeholder={t("meters.form.namePlaceholder")} onChange={(event) => setName(event.target.value)} data-testid="meter-name" />
      </label>
      <label>
        {t("meters.form.number")}
        <input value={number} maxLength={METER_NUMBER_MAX} inputMode="numeric" onChange={(event) => setNumber(event.target.value)} data-testid="meter-number" />
      </label>
      <label>
        {t(`meters.form.price.${utility}`)}
        <input
          value={price}
          inputMode="decimal"
          placeholder={t("meters.form.pricePlaceholder")}
          onChange={(event) => {
            setPrice(event.target.value);
            setWrongPrice(false);
          }}
          aria-invalid={wrongPrice || undefined}
          data-testid="meter-price"
        />
      </label>
      <p className={styles.hint}>{t("meters.form.priceHint")}</p>
      {wrongPrice && (
        <p className={styles.error} role="alert">
          {t("meters.form.wrongPrice")}
        </p>
      )}
      {alerts ? (
        <label>
          {t("meters.form.reminder")}
          <select value={day} onChange={(event) => setDay(event.target.value)} data-testid="meter-reminder">
            <option value="">{t("meters.form.noReminder")}</option>
            {days.map((item) => (
              <option key={item} value={item}>
                {t("meters.form.reminderDay", { day: item })}
              </option>
            ))}
          </select>
        </label>
      ) : (
        plan !== null && <PlanLock plan={lockPlan} text={t("meters.locked", { plan: lockPlan ? planName(lockPlan) : "" })} />
      )}
      {meter && (
        <Button variant={confirm ? "danger" : "ghost"} icon={<Trash2 />} onClick={() => void remove()} data-testid="meter-remove">
          {t(confirm ? "meters.form.removeConfirm" : "meters.form.remove")}
        </Button>
      )}
      <div className={sheetStyles.row}>
        <Button type="submit" disabled={busy} data-testid="meter-save">
          {t(meter ? "meters.form.save" : "meters.form.next")}
        </Button>
        <Button variant="secondary" onClick={() => onDone(null)}>
          {t("meters.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** A reading typed by hand (free), or one changed: the index, the day, a new meter, a note. Saved, the alert of a jump (Lite). */
export function ReadingForm({
  meter,
  reading,
  at,
  records,
  alerts,
  onDone,
}: {
  meter: Meter;
  reading: MeterReading | null;
  at: number;
  records: MeterRecord[];
  alerts: boolean;
  onDone: () => void;
}) {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const [value, setValue] = useState(asText(reading?.value, locale));
  const [day, setDay] = useState(toDateInput(at));
  const [restart, setRestart] = useState(reading?.restart ?? false);
  const [note, setNote] = useState(reading?.note ?? "");
  const [wrong, setWrong] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const { busy, once } = useOnce();
  const unit = t(`meters.units.${unitOf[meter.utility]}`);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const index = readIndex(value);
    if (index === null) {
      setWrong("meters.reading.wrongValue");
      return;
    }
    const now = clock();
    // Unchanged, the day keeps its time; changed, see dayToTime.
    const when = reading && day === toDateInput(reading.at) ? reading.at : dayToTime(day, now);
    if (when === null) {
      setWrong("meters.reading.wrongDay");
      return;
    }
    await once(async () => {
      const saved = await meterStore.saveReading({ meterId: meter.id, value: index, at: when, restart, note, scanId: reading?.scanId }, reading?.id);
      if (!saved) {
        setWrong("meters.reading.wrongValue");
        return;
      }
      haptics.success();
      toast(t(reading ? "meters.reading.saved" : "meters.reading.added"));
      if (!reading) await alertOnSpike(meter, saved, records, alerts, t);
      onDone();
    });
  };

  const remove = async () => {
    if (!reading) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    haptics.press();
    await meterStore.removeReading(reading.id);
    toast(t("meters.reading.removed"));
    onDone();
  };

  return (
    <form className={`${sheetStyles.form} ${formStyles.form}`} onSubmit={(event) => void submit(event)} noValidate data-testid="reading-form">
      <p className={styles.hint}>{meter.name}</p>
      <label>
        {t("meters.reading.value", { unit })}
        <input
          value={value}
          inputMode="decimal"
          placeholder="12 480"
          onChange={(event) => {
            setValue(event.target.value);
            setWrong(null);
          }}
          aria-invalid={wrong === "meters.reading.wrongValue" || undefined}
          data-testid="reading-value"
        />
      </label>
      <p className={styles.hint}>{t(`meters.reading.howTo.${meter.utility}`)}</p>
      <label>
        {t("meters.reading.day")}
        <input type="date" value={day} onChange={(event) => setDay(event.target.value)} aria-invalid={wrong === "meters.reading.wrongDay" || undefined} data-testid="reading-day" />
      </label>
      <div className={styles.toggleRow}>
        <span>
          <strong>{t("meters.reading.restart")}</strong>
          <small>{t("meters.reading.restartHint")}</small>
        </span>
        <Toggle checked={restart} onChange={setRestart} label={t("meters.reading.restart")} />
      </div>
      <label>
        {t("meters.reading.note")}
        <input value={note} maxLength={READING_NOTE_MAX} onChange={(event) => setNote(event.target.value)} data-testid="reading-note" />
      </label>
      {wrong && (
        <p className={styles.error} role="alert">
          {t(wrong)}
        </p>
      )}
      {reading && (
        <Button variant={confirm ? "danger" : "ghost"} icon={<Trash2 />} onClick={() => void remove()} data-testid="reading-remove">
          {t(confirm ? "meters.reading.removeConfirm" : "meters.reading.remove")}
        </Button>
      )}
      <div className={sheetStyles.row}>
        <Button type="submit" disabled={busy} data-testid="reading-save">
          {t("meters.reading.save")}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t("meters.cancel")}
        </Button>
      </div>
    </form>
  );
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** A new reading that makes the use jump: a notification (Lite), besides the message on the card. */
export async function alertOnSpike(meter: Meter, saved: MeterReading, records: MeterRecord[], alerts: boolean, t: Translate) {
  if (!alerts) return;
  const spike = spikeAfter(meter, [...records.filter((record) => record.id !== saved.id), saved], saved.id);
  if (!spike) return;
  await notifySpike(meter, { title: t("meters.spike.title", { name: meter.name }), body: t(`meters.spike.body.${meter.utility}`, { percent: spike.percent }) });
}
