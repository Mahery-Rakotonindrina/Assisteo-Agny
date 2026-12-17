import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, LoaderCircle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/Button";
import { useDataCopyRun } from "@/hooks/useDataCopyRun";
import { useIsDesktop } from "@/hooks/useIsDesktop";
import { useNow } from "@/hooks/useNow";
import { useTranslation } from "@/hooks/useTranslation";
import { useAccount } from "@/lib/account/AccountProvider";
import { backupTimeDue, parseBackupState, showBackupReminder } from "@/lib/backupReminder";
import { useSettings } from "@/lib/settings/SettingsProvider";
import { isNewcomer } from "@/lib/whatsNew";
import { hasKeptData, readBackupRaw, snoozeBackupReminder, startBackupClock, subscribeBackup } from "@/services/backupReminder";
import styles from "./BackupReminder.module.scss";

// Read once mounted: hidden on the server and at hydration.
const serverRaw = () => null;
// Date.now() only inside a handler, never while rendering.
const timestamp = () => Date.now();

/**
 * Home screen, for someone without an account: "your data is only on this
 * phone", with a copy to download (the one of Réglages) or an account to
 * create. Comes back 30 days after the last copy, or after "Plus tard".
 * Never to a newcomer, and only when the device keeps something. Plain CSS:
 * the home puts it after the year banner and "Nouveautés" and hides it
 * when either is there (it only shows alone).
 */
export function BackupReminder({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation();
  const raw = useSyncExternalStore(subscribeBackup, readBackupRaw, serverRaw);
  const { settings, ready } = useSettings();
  const account = useAccount();
  const isDesktop = useIsDesktop();
  const now = useNow(3_600_000);
  const { step, start, cancel } = useDataCopyRun();
  const [hasData, setHasData] = useState(false);

  const state = parseBackupState(raw);
  const signedOut = account.available && account.session === null;
  // The walkthrough done (a computer never shows it); the data is checked below.
  const newcomer = isNewcomer({ hasData: true, onboardingDone: settings.onboardingDone, isDesktop });
  const startClock = ready && signedOut && !newcomer && state.since === null && state.lastCopyAt === null;
  const timeDue = signedOut && !newcomer && ready && backupTimeDue(state, now);

  // The first look at this device starts the 30 days.
  useEffect(() => {
    if (startClock) startBackupClock(timestamp());
  }, [startClock]);

  // Whether the device keeps anything is read (keys only) once the dates say it is time.
  useEffect(() => {
    if (!timeDue) return;
    let live = true;
    hasKeptData().then((found) => live && setHasData(found));
    return () => {
      live = false;
    };
  }, [timeDue]);

  if (!ready || !showBackupReminder({ signedOut, newcomer, hasData, state, now })) return null;

  return (
    <section className={styles.card} aria-labelledby="backup-reminder" data-home-card="backup" data-testid="backup-reminder">
      <header className={styles.head}>
        <ShieldAlert size={18} aria-hidden />
        <div>
          <h2 id="backup-reminder">{t("backupReminder.title")}</h2>
          <p>{t("backupReminder.body")}</p>
        </div>
      </header>
      {step === null ? (
        <div className={styles.actions}>
          <Button size="md" icon={<Download />} onClick={() => void start(true)} data-testid="backup-reminder-download">
            {t("backupReminder.download")}
          </Button>
          <Button variant="secondary" onClick={onSignIn} data-testid="backup-reminder-signup">
            {t("backupReminder.signUp")}
          </Button>
          <Button variant="ghost" onClick={() => snoozeBackupReminder(timestamp())} data-testid="backup-reminder-later">
            {t("backupReminder.later")}
          </Button>
        </div>
      ) : (
        <div className={styles.actions}>
          <p className={styles.progress} role="status" data-testid="backup-reminder-progress">
            <LoaderCircle className={styles.spin} aria-hidden />
            {t(`settings.dataCopy.steps.${step}`)}
          </p>
          <Button variant="ghost" onClick={cancel} disabled={step === "save"}>
            {t("settings.dataCopy.cancel")}
          </Button>
        </div>
      )}
    </section>
  );
}
