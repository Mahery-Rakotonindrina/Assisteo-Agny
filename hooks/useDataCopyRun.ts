import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useAccount } from "@/lib/account/AccountProvider";
import { formatDate } from "@/lib/format";
import { useSettings } from "@/lib/settings/SettingsProvider";
import { CopyCancelled, downloadDataCopy, type CopyStep } from "@/services/dataExport";
import { ApiError } from "@/types/api";

/**
 * Makes the ZIP copy of the person's data and says how it went (toasts): the
 * one path of Réglages ("Télécharger une copie de mes données") and of the
 * home card. `step` is null when idle; `cancel` stops it before the file is handed over.
 */
export function useDataCopyRun() {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const { settings } = useSettings();
  const { session, syncAll } = useAccount();
  const [step, setStep] = useState<CopyStep | null>(null);
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
    };
  }, []);

  const start = useCallback(
    async (withPhotos: boolean) => {
      const controller = new AbortController();
      abort.current = controller;
      setStep(session ? "sync" : "device");
      try {
        const now = Date.now();
        const { outcome, accountMissing } = await downloadDataCopy({
          withPhotos,
          settings: { ...settings },
          signedIn: Boolean(session),
          syncAll,
          texts: { t, date: formatDate(now, locale), title: t("settings.dataCopy.fileTitle") },
          onStep: (next) => mounted.current && setStep(next),
          signal: controller.signal,
          now,
        });
        if (outcome === "cancelled") toast(t("settings.dataCopy.cancelled"));
        else if (accountMissing) toast(t("settings.dataCopy.accountMissing"), "error");
        else toast(t("settings.dataCopy.done"));
      } catch (error) {
        if (error instanceof CopyCancelled || (error instanceof DOMException && error.name === "AbortError")) toast(t("settings.dataCopy.cancelled"));
        else toast(t(error instanceof ApiError && error.status === 0 ? "settings.dataCopy.offline" : "settings.dataCopy.failed"), "error");
      } finally {
        abort.current = null;
        if (mounted.current) setStep(null);
      }
    },
    [session, settings, syncAll, t, locale, toast],
  );

  const cancel = useCallback(() => abort.current?.abort(), []);
  return { step, start, cancel };
}
