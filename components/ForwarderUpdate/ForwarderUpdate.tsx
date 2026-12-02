import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Camera, FileImage, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/Button";
import { PlanBadge } from "@/components/PlanBadge";
import { useToast } from "@/components/Toast";
import { usePlan } from "@/hooks/usePlan";
import { useSheetKeyboard } from "@/hooks/useSheetKeyboard";
import { useTranslation } from "@/hooks/useTranslation";
import type { ForwarderRow } from "@/lib/ai/schema";
import { feeInAriary, trackingKey, type FeeLabels } from "@/lib/forwarder";
import { formatAriary, formatDecimal } from "@/lib/format";
import { spring } from "@/lib/motion";
import { CaptureCancelledError, capturePhoto, type PhotoSource } from "@/services/camera";
import { haptics } from "@/services/device";
import type { ForwarderOutcome, ForwarderPreview } from "@/services/forwarderUpdate";
import { ApiError } from "@/types/api";
import styles from "./ForwarderUpdate.module.scss";

type Props = {
  open: boolean;
  onClose: () => void;
  /** A photo already taken (a scan's result): read at once, no choice of photo. */
  src?: string;
};

const noSubscribe = () => () => {};

/**
 * "Mettre à jour depuis le site du transitaire": a screenshot of the
 * forwarder's tracking page (a list or one parcel's detail), read by the AI
 * (one scan), then what changes, to confirm. New numbers can be followed too.
 */
export function ForwarderUpdate({ open, onClose, src }: Props) {
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (!mounted) return null;
  return createPortal(<AnimatePresence>{open && <Sheet onClose={onClose} src={src} />}</AnimatePresence>, document.body);
}

type Step = { name: "choose" } | { name: "reading" } | { name: "preview"; preview: ForwarderPreview };

function Sheet({ onClose, src }: Omit<Props, "open">) {
  const backdrop = useSheetKeyboard();
  const { t, locale } = useTranslation();
  const toast = useToast();
  const { plan, has, planFor } = usePlan();
  const several = has("multiPage");
  const severalFrom = planFor("multiPage") ?? "premium";
  const reseller = has("reseller");
  const [step, setStep] = useState<Step>(src ? { name: "reading" } : { name: "choose" });
  // The new numbers to follow: all ticked to start with.
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const [lots, setLots] = useState(true);
  const [saving, setSaving] = useState(false);

  const labels: FeeLabels = { estimate: t("forwarder.feeEstimate"), final: t("forwarder.feeFinal") };

  const read = async (photo: string) => {
    setStep({ name: "reading" });
    try {
      const { readForwarderPhoto, previewForwarderPage } = await import("@/services/forwarderUpdate");
      const response = await readForwarderPhoto(photo, locale);
      const preview = await previewForwarderPage(response, several);
      setAdding(new Set(preview.unknown.map((row) => trackingKey(row.trackingNumber))));
      haptics.success();
      setStep({ name: "preview", preview });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "unknown";
      const key =
        code === "plan_limit" ? "limit" : code === "trial_exhausted" ? "trial" : code === "network" ? "offline" : code === "server_busy" || code === "rate_limited" ? "busy" : "failed";
      toast(t(`forwarder.errors.${key}`), "error");
      if (src) onClose();
      else setStep({ name: "choose" });
    }
  };

  // A photo given (a scan's result): read once, as soon as the sheet opens.
  const started = useRef(false);
  useEffect(() => {
    if (!src || started.current) return;
    started.current = true;
    void read(src);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [src]);

  const pick = async (source: PhotoSource) => {
    let photo: string;
    try {
      photo = await capturePhoto(source);
    } catch (captureError) {
      if (!(captureError instanceof CaptureCancelledError)) toast(t("forwarder.errors.failed"), "error");
      return;
    }
    await read(photo);
  };

  const confirm = async (preview: ForwarderPreview) => {
    if (saving) return;
    setSaving(true);
    try {
      const { applyForwarderPage } = await import("@/services/forwarderUpdate");
      const outcome = await applyForwarderPage(preview, {
        add: adding,
        lots: reseller && lots,
        freightLabel: reseller ? (weightKg, rateMga) => t("parcelLots.freightFee", { weight: formatDecimal(weightKg, locale), rate: formatAriary(rateMga, locale) }) : undefined,
        labels,
        titleFor: (row) => t("forwarder.newTitle", { number: row.trackingNumber.trim() }),
        limit: plan?.limits.parcels ?? 0,
      });
      haptics.success();
      toast(summary(outcome), outcome.limited > 0 ? "error" : "success");
      onClose();
    } catch {
      toast(t("forwarder.errors.save"), "error");
      setSaving(false);
    }
  };

  const summary = (outcome: ForwarderOutcome) => {
    const parts = (["updated", "added", "unchanged", "limited"] as const).filter((kind) => outcome[kind] > 0).map((kind) => t(`forwarder.done.${kind}`, { count: outcome[kind] }));
    return parts.length > 0 ? parts.join(", ") : t("forwarder.done.nothing");
  };

  const rowLine = (row: ForwarderRow) => {
    const fee = feeInAriary(row);
    return [row.statusLabel ?? (row.status ? t(`parcel.statuses.${row.status}`) : null), row.mode ? t(`parcel.shipping.${row.mode}`) : null, row.transport, fee ? formatAriary(fee, locale) : null]
      .filter(Boolean)
      .join(" · ");
  };

  const toggleAdd = (key: string) =>
    setAdding((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const preview = step.name === "preview" ? step.preview : null;
  const transports = preview ? [...preview.matches.map((match) => match.row), ...preview.unknown].some((row) => row.transport?.trim()) : false;
  const nothing = preview && preview.matches.length === 0 && preview.unknown.length === 0;
  const willDo = preview && (preview.matches.length > 0 || adding.size > 0);

  return (
    <motion.div ref={backdrop} className={styles.backdrop} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="forwarder-title"
        initial={{ y: 60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 60, opacity: 0 }}
        transition={spring}
        onClick={(event) => event.stopPropagation()}
        data-testid="forwarder-sheet"
      >
        <div className={styles.top}>
          <h2 id="forwarder-title">{t("forwarder.title")}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label={t("common.cancel")}>
            <X size={18} />
          </button>
        </div>

        {step.name === "choose" && (
          <>
            <p className={styles.intro}>{t("forwarder.intro")}</p>
            <p className={styles.cost}>{t("forwarder.cost")}</p>
            <div className={styles.choices}>
              <Button variant="secondary" icon={<Camera />} onClick={() => void pick("camera")}>
                {t("forwarder.camera")}
              </Button>
              <Button variant="secondary" icon={<FileImage />} onClick={() => void pick("gallery")}>
                {t("forwarder.gallery")}
              </Button>
            </div>
          </>
        )}

        {step.name === "reading" && (
          <p className={styles.intro} role="status">
            <RefreshCw size={16} className={styles.spin} /> {t("forwarder.reading")}
          </p>
        )}

        {preview && (
          <>
            {preview.forwarder && <p className={styles.cost}>{t("forwarder.from", { name: preview.forwarder })}</p>}
            {nothing && <p className={styles.intro}>{t("forwarder.none")}</p>}
            {preview.matches.length > 0 && (
              <section className={styles.group} data-testid="forwarder-updates">
                <h3>{t("forwarder.updates", { count: preview.matches.length })}</h3>
                <ul>
                  {preview.matches.map(({ row, parcels }) => (
                    <li key={trackingKey(row.trackingNumber)}>
                      <strong>{parcels.map((parcel) => parcel.title).join(", ")}</strong>
                      <small className={styles.mono}>{row.trackingNumber}</small>
                      <small>{rowLine(row)}</small>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {preview.unknown.length > 0 && (
              <section className={styles.group} data-testid="forwarder-new">
                <h3>{t("forwarder.addNew")}</h3>
                <ul>
                  {preview.unknown.map((row) => {
                    const key = trackingKey(row.trackingNumber);
                    return (
                      <li key={key}>
                        <label className={styles.check}>
                          <input type="checkbox" checked={adding.has(key)} onChange={() => toggleAdd(key)} />
                          <span>
                            <strong className={styles.mono}>{row.trackingNumber}</strong>
                            <small>{rowLine(row)}</small>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {preview.truncated && (
              <Link href="/plans" className={styles.locked} data-testid="forwarder-locked">
                {t("forwarder.onlyFirst")} <PlanBadge plan={severalFrom} />
              </Link>
            )}
            {reseller && transports && (
              <label className={styles.check}>
                <input type="checkbox" checked={lots} onChange={(event) => setLots(event.target.checked)} />
                <span>{t("forwarder.lots")}</span>
              </label>
            )}
            <p className={styles.cost}>{t("forwarder.keeps")}</p>
            <div className={styles.actions}>
              {willDo ? (
                <Button block icon={<RefreshCw />} onClick={() => void confirm(preview)} disabled={saving}>
                  {t("forwarder.confirm")}
                </Button>
              ) : (
                <Button block variant="secondary" onClick={onClose}>
                  {t("forwarder.close")}
                </Button>
              )}
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
