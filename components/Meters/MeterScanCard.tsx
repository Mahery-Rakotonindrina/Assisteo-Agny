import Link from "next/link";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { CircleCheck, Gauge } from "lucide-react";
import { Button } from "@/components/Button";
import formStyles from "@/components/EmergencyCard/EmergencyCard.module.scss";
import { useToast } from "@/components/Toast";
import { useMeters } from "@/hooks/useMeters";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import type { Analysis } from "@/lib/ai/schema";
import { liveMeters, readIndex, scanMeterId, scanReadingId, utilityOf, type Meter } from "@/lib/meters";
import { haptics } from "@/services/device";
import { meterStore } from "@/services/meterStore";
import type { HistoryEntry } from "@/types/history";
import { alertOnSpike } from "./MeterForms";
import { useMeterFormat } from "./format";
import styles from "./Meters.module.scss";

const NEW = "new";

/** The meter the reading most likely belongs to: the same number, else the only one of its kind. */
function guessMeter(meters: Meter[], number: string | null): string {
  const plain = (text: string | undefined | null) => (text ?? "").replace(/\D/g, "");
  const same = number ? meters.find((meter) => plain(meter.number) !== "" && plain(meter.number) === plain(number)) : undefined;
  if (same) return same.id;
  return meters.length === 1 && !(number && meters[0].number) ? meters[0].id : NEW;
}

/**
 * On a scanned meter (the result's summary): the index the AI read, to check
 * and keep as a reading in "Mes compteurs", on a meter already there or a new
 * one (with the number read). The scan was the photo's cost; keeping it is free.
 */
export function MeterScanCard({ entry, meter: read }: { entry: HistoryEntry; meter: NonNullable<Analysis["meter"]> }) {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const { has } = usePlan();
  const { amount } = useMeterFormat();
  const { records, isLoading } = useMeters();
  const utility = utilityOf(read.unit);
  const meters = useMemo(() => liveMeters(records).filter((meter) => meter.utility === utility), [records, utility]);
  const kept = records.find((record) => record.kind === "reading" && record.scanId === entry.id);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [value, setValue] = useState(read.value === null ? "" : locale === "en" ? String(read.value) : String(read.value).replace(".", ","));
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  // A double tap: the second waits for nothing (the state is not updated yet).
  const saving = useRef(false);
  const target = picked ?? guessMeter(meters, read.number);
  const unit = t(`meters.units.${read.unit}`);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const index = readIndex(value);
    if (index === null) {
      setWrong(true);
      return;
    }
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      // Ids drawn from the scan: kept again (here or on another device), the same meter and reading are written over.
      const meter =
        meters.find((item) => item.id === target) ?? (await meterStore.saveMeter({ utility, name, number: read.number ?? undefined }, t(`meters.utilities.${utility}`), undefined, scanMeterId(entry.id)));
      const saved = await meterStore.saveReading({ meterId: meter.id, value: index, at: entry.createdAt, scanId: entry.id }, undefined, scanReadingId(entry.id));
      if (!saved) {
        setWrong(true);
        return;
      }
      haptics.success();
      toast(t("meters.reading.added"));
      await alertOnSpike(meter, saved, records, has("meterAlerts"), t);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  if (isLoading) return null;

  if (kept) {
    return (
      <p className={styles.kept} data-testid="meter-scan-kept">
        <CircleCheck size={18} aria-hidden />
        <span>
          {t("meters.scan.kept")} <Link href={{ pathname: "/papers", query: { tab: "meters", meter: kept.kind === "reading" ? kept.meterId : "" } }}>{t("meters.scan.see")}</Link>
        </span>
      </p>
    );
  }

  return (
    <form className={`${styles.scanCard} ${formStyles.form}`} onSubmit={(event) => void save(event)} noValidate data-testid="meter-scan">
      <p className={styles.last}>
        <strong>{read.value === null ? t("meters.scan.unread") : `${amount(read.value)} ${unit}`}</strong>
        <span>{[t(`meters.utilities.${utility}`), read.number && t("meters.numberShort", { number: read.number })].filter(Boolean).join(" · ")}</span>
      </p>
      {read.unreadable && <p className={styles.hint}>{read.unreadable}</p>}
      <label>
        {t("meters.reading.value", { unit })}
        <input
          value={value}
          inputMode="decimal"
          onChange={(event) => {
            setValue(event.target.value);
            setWrong(false);
          }}
          aria-invalid={wrong || undefined}
          data-testid="meter-scan-value"
        />
      </label>
      <label>
        {t("meters.scan.which")}
        <select value={target} onChange={(event) => setPicked(event.target.value)} data-testid="meter-scan-meter">
          {meters.map((meter) => (
            <option key={meter.id} value={meter.id}>
              {meter.number ? `${meter.name} (${meter.number})` : meter.name}
            </option>
          ))}
          <option value={NEW}>{t("meters.scan.newMeter")}</option>
        </select>
      </label>
      {target === NEW && (
        <label>
          {t("meters.form.name")}
          <input value={name} maxLength={40} placeholder={t(`meters.utilities.${utility}`)} onChange={(event) => setName(event.target.value)} data-testid="meter-scan-name" />
        </label>
      )}
      {wrong && (
        <p className={styles.error} role="alert">
          {t("meters.reading.wrongValue")}
        </p>
      )}
      <Button type="submit" icon={<Gauge />} disabled={busy} data-testid="meter-scan-save">
        {t("meters.scan.save")}
      </Button>
    </form>
  );
}
