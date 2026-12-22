import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Image as ImageIcon, LoaderCircle, X } from "lucide-react";
import { Button } from "@/components/Button";
import { Toggle } from "@/components/Toggle";
import { useDataCopyRun } from "@/hooks/useDataCopyRun";
import { useTranslation } from "@/hooks/useTranslation";
import { useAccount } from "@/lib/account/AccountProvider";
import { photosSize } from "@/lib/dataExport";
import { formatBytes } from "@/lib/format";
import { readDevice } from "@/services/dataExport";
import styles from "./DataCopy.module.scss";

/**
 * "Télécharger une copie de mes données" in Réglages: a ZIP of everything
 * (services/dataExport.ts), photos included unless unticked, with the
 * account's part when signed in. Open to every plan.
 */
export function DataCopy() {
  const { t, locale } = useTranslation();
  const { step, start, cancel } = useDataCopyRun();
  const { session } = useAccount();
  const [withPhotos, setWithPhotos] = useState(true);
  // The photos' weight: reading it loads every photo, so only when asked
  // ("Voir la taille", or the switch turned on), never on opening Réglages.
  const [size, setSize] = useState<number | "unknown" | "measuring">("unknown");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const measure = useCallback(() => {
    setSize("measuring");
    readDevice({})
      .then((data) => mounted.current && setSize(photosSize(data)))
      .catch(() => mounted.current && setSize("unknown"));
  }, []);

  const switchPhotos = (on: boolean) => {
    setWithPhotos(on);
    if (on && size === "unknown") measure();
  };

  const sizeText =
    size === "measuring" ? t("settings.dataCopy.measuring") : size === "unknown" ? null : size > 0 ? t("settings.dataCopy.photosSize", { size: formatBytes(size, locale) }) : t("settings.dataCopy.photosNone");

  return (
    <div className={styles.copy} data-testid="data-copy">
      <p className={styles.intro}>{t("settings.dataCopy.intro")}</p>
      <p className={styles.intro}>{t(session ? "settings.dataCopy.introAccount" : "settings.dataCopy.introDevice")}</p>
      <div className={styles.row}>
        <span className={styles.icon}>
          <ImageIcon aria-hidden />
        </span>
        <span className={styles.text}>
          <span>{t("settings.dataCopy.photos")}</span>
          {sizeText === null ? (
            <button type="button" className={styles.measure} onClick={measure} data-testid="data-copy-measure">
              {t("settings.dataCopy.photosSizeAsk")}
            </button>
          ) : (
            <small data-testid="data-copy-size">{sizeText}</small>
          )}
        </span>
        <Toggle checked={withPhotos} onChange={switchPhotos} label={t("settings.dataCopy.photos")} disabled={step !== null} />
      </div>
      <div className={styles.actions}>
        {step === null ? (
          <Button icon={<Download />} block onClick={() => void start(withPhotos)} data-testid="data-copy-start">
            {t("settings.dataCopy.download")}
          </Button>
        ) : (
          <>
            <p className={styles.progress} role="status" data-testid="data-copy-progress">
              <LoaderCircle className={styles.spin} aria-hidden />
              {t(`settings.dataCopy.steps.${step}`)}
            </p>
            <Button variant="secondary" icon={<X />} block onClick={cancel} disabled={step === "save"}>
              {t("settings.dataCopy.cancel")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
