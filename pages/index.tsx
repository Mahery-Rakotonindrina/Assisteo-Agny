import Link from "next/link";
import { useRouter } from "next/router";
import { AnimatePresence, m } from "framer-motion";
import { useEffect, useState } from "react";
import { Apple, ArrowRight, Box, Car, Check, CloudOff, FileText, Files, FlaskConical, ImageUp, Lightbulb, LogIn, Package, QrCode, RotateCcw, Search, Sparkles, X } from "lucide-react";
import { AccountSheet } from "@/components/AccountSheet";
import { Button } from "@/components/Button";
import { CaptureOrb } from "@/components/CaptureOrb";
import { CodeList } from "@/components/CodeList";
import { DropZone } from "@/components/DropZone";
import { HistoryItem } from "@/components/HistoryItem";
import { NextReminder } from "@/components/NextReminder";
import { PagesTray } from "@/components/PagesTray";
import { PendingScans } from "@/components/PendingScans";
import { Shortcuts } from "@/components/Shortcuts";
import { WeekCard } from "@/components/WeekCard";
import { BackupReminder } from "@/components/BackupReminder";
import { WhatsNewCard } from "@/components/WhatsNew";
import { YearBanner } from "@/components/YearBanner";
import { PlanBadge } from "@/components/PlanBadge";
import { PlanNotice } from "@/components/PlanWelcome";
import { ScanStage } from "@/components/ScanStage";
import { ScanWait } from "@/components/ScanWait";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Seo } from "@/components/Seo";
import { useToast } from "@/components/Toast";
import { PLANS_HREF, TrialOver, TrialPill } from "@/components/Trial";
import { useAiStatus } from "@/hooks/useAiStatus";
import { useHistory } from "@/hooks/useHistory";
import { useKeptExpenses } from "@/hooks/useExpenses";
import { useKeptLoans } from "@/hooks/useLoans";
import { useInHousehold } from "@/hooks/useHousehold";
import { useIsDesktop } from "@/hooks/useIsDesktop";
import { useNow } from "@/hooks/useNow";
import { usePlan } from "@/hooks/usePlan";
import { useScan, type ParcelBatchOutcome } from "@/hooks/useScan";
import { useTranslation } from "@/hooks/useTranslation";
import { useTrial } from "@/hooks/useTrial";
import type { ScanMode } from "@/lib/ai/schema";
import { useAccount } from "@/lib/account/AccountProvider";
import { config } from "@/lib/config";
import { exampleIds, exampleImage } from "@/lib/examples";
import { easeOut, rise, stagger } from "@/lib/motion";
import { appStructuredData } from "@/lib/seo";
import { incomingShare } from "@/services/incomingShare";
import { canSnooze } from "@/services/reminders";
import styles from "@/styles/Scan.module.scss";

const modeIcons = { auto: Sparkles, food: Apple, document: FileText, vehicle: Car, object: Box } as const;
/** A plan's scans are shown once this few are left in the month. */
const LOW_MONTH_SCANS = 10;
/** Errors the offers answer: no scans left, the AI busy, an own key without a plan. */
const planErrors = new Set(["trial_exhausted", "server_busy", "plan_limit", "plan_required"]);

function greetingKey() {
  const hour = new Date().getHours();
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

function isMode(value: unknown): value is ScanMode {
  return typeof value === "string" && value in modeIcons;
}

export default function ScanPage() {
  const { t, list } = useTranslation();
  const router = useRouter();
  const [mode, setMode] = useState<ScanMode>("auto");
  // "Retake the photo" from an uncertain result comes back with ?mode=…, and
  // "Choose the type" with ?pick=1 (the mode picker is highlighted until used).
  const queryMode = router.isReady && isMode(router.query.mode) ? router.query.mode : null;
  const [appliedQueryMode, setAppliedQueryMode] = useState<ScanMode | null>(null);
  if (queryMode && queryMode !== appliedQueryMode) {
    setAppliedQueryMode(queryMode);
    setMode(queryMode);
  }
  const [picked, setPicked] = useState(false);
  const picking = router.isReady && router.query.pick === "1" && !picked;
  const { state, start, startWithFile, startWithSrc, retry, reset, analyzeAnyway, canRetry, pages } = useScan(mode);
  const { has, planFor, name: planName } = usePlan();
  // Not signed in: the way in is here, not only deep in the settings.
  const account = useAccount();
  const signedOut = account.available && account.session === null;
  const [signingIn, setSigningIn] = useState(false);
  const inHousehold = useInHousehold();
  const keptExpenses = useKeptExpenses(!has("expenses"));
  const keptLoans = useKeptLoans(!has("loans"));
  const multiPage = has("multiPage");
  const toast = useToast();
  const { entries, isLoading: historyLoading } = useHistory();
  const aiStatus = useAiStatus();
  const isDesktop = useIsDesktop();
  const trial = useTrial();
  const recent = entries.slice(0, isDesktop ? 4 : 3);
  const busy = state.phase === "preparing" || state.phase === "analyzing";
  const ModeIcon = modeIcons[mode];
  const now = useNow(60_000);
  // Upcoming, or just come (NextReminder then offers "remind me later").
  const hasReminder = entries.some((entry) => (entry.reminderAt && entry.reminderAt > now) || canSnooze(entry, now));

  // One parcel per photo: what became of them, in one message.
  const reportParcels = (outcomes: ParcelBatchOutcome[]) => {
    const kinds: ParcelBatchOutcome[] = ["added", "updated", "unchanged", "limit", "notParcel", "queued", "failed", "skipped"];
    const details = kinds
      .map((kind) => ({ kind, count: outcomes.filter((outcome) => outcome === kind).length }))
      .filter(({ count }) => count > 0)
      .map(({ kind, count }) => t(`parcelBatch.${kind}`, { count }));
    const trouble = outcomes.some((outcome) => outcome === "limit" || outcome === "failed" || outcome === "skipped");
    toast(t("parcelBatch.done", { details: details.join(" · ") }), trouble ? "error" : "success");
  };

  // Photos shared from another app (Android): one is analysed right away;
  // several become the pages of one document (Premium), else the first one.
  const beginPages = pages.begin;
  const multiPageFrom = planFor("multiPage") ?? "premium";
  useEffect(() => {
    const take = () => {
      if (state.phase !== "idle") return;
      const images = incomingShare.take();
      if (!images) return;
      if (images.length > 1 && multiPage) {
        beginPages(images);
        return;
      }
      if (images.length > 1) toast(t("share.onlyFirst", { plan: planName(multiPageFrom) }));
      void startWithSrc(images[0]);
    };
    take();
    return incomingShare.subscribe(take);
  }, [beginPages, multiPage, multiPageFrom, startWithSrc, state.phase, t, toast]);

  // Pasting an image anywhere on the screen starts an analysis.
  useEffect(() => {
    if (state.phase !== "idle" || trial.exhausted) return;
    const onPaste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith("image/"));
      if (!file) return;
      event.preventDefault();
      void startWithFile(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [startWithFile, state.phase, trial.exhausted]);

  return (
    <>
      <Seo title={t("meta.homeTitle")} description={t("meta.description")} structuredData={appStructuredData(config.siteUrl, t("meta.description"))} />

      <AnimatePresence mode="wait" initial={false}>
        {state.phase === "idle" ? (
          <m.div
            key="idle"
            className={`${styles.idle} ${hasReminder ? styles.idleWithReminder : ""}`}
            variants={stagger}
            initial="hidden"
            animate="show"
            exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.2 } }}
          >
            <div className={styles.intro}>
              <m.header variants={rise} className={styles.header}>
                <div className={styles.greetingRow}>
                  <p className={styles.greeting} suppressHydrationWarning>
                    {t(`scan.greeting.${greetingKey()}`)}
                  </p>
                  {signedOut && (
                    <button type="button" className={styles.signIn} onClick={() => setSigningIn(true)}>
                      <LogIn size={15} aria-hidden /> {t("account.signIn")}
                    </button>
                  )}
                  {/* The sidebar has its own entry on a computer. */}
                  <Link href="/recherche" className={styles.searchLink} aria-label={t("search.open")}>
                    <Search size={18} aria-hidden />
                  </Link>
                </div>
                <h1 className={styles.headline}>
                  {t("scan.headline")} <em>{t("scan.headlineAccent")}</em>
                </h1>
                <p className={styles.lead}>{t("scan.webIntro")}</p>
                <Link href="/decouvrir" className={styles.discover}>
                  {t("scan.discover")} <ArrowRight size={14} />
                </Link>
                {(trial.plan !== "free" ||
                  (trial.limited && !trial.exhausted && trial.remaining !== null && trial.limit !== null)) && (
                  <div className={styles.trial}>
                    {trial.plan !== "free" && (
                      <Link href="/settings?section=plan" aria-label={t("plans.section")}>
                        <PlanBadge plan={trial.plan} size="md" />
                      </Link>
                    )}
                    {trial.limited &&
                      !trial.exhausted &&
                      trial.remaining !== null &&
                      trial.limit !== null &&
                      (trial.kind === "trial" || trial.remaining <= LOW_MONTH_SCANS) && (
                        <TrialPill remaining={trial.remaining} limit={trial.limit} kind={trial.kind} />
                      )}
                  </div>
                )}
                <PlanNotice />
              </m.header>

              {aiStatus.status === "demo" && (
                // One line: the details (for whoever runs the server) open on a tap.
                <m.div variants={rise} className={styles.demoBanner} role="note">
                  <FlaskConical size={16} />
                  <details>
                    <summary>{t("scan.demoTitle")}</summary>
                    <p>{t("scan.demoBody")}</p>
                  </details>
                </m.div>
              )}

              <m.div variants={rise} className={`${styles.modes} ${picking ? styles.modesPick : ""}`}>
                <SegmentedControl
                  size="lg"
                  ariaLabel="Mode"
                  value={mode}
                  onChange={(next) => {
                    setMode(next);
                    setPicked(true);
                  }}
                  options={(Object.keys(modeIcons) as ScanMode[]).map((value) => {
                    const Icon = modeIcons[value];
                    return { value, label: t(`scan.modes.${value}`), icon: <Icon /> };
                  })}
                />
                <AnimatePresence mode="wait" initial={false}>
                  <m.p
                    key={picking ? "pick" : mode}
                    className={`${styles.modeHint} ${picking ? styles.modeHintPick : ""}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.22, ease: easeOut }}
                  >
                    {picking ? t("scan.pickHint") : t(`scan.modeHints.${mode}`)}
                  </m.p>
                </AnimatePresence>
                {/* How to frame the photo for this mode, before taking it. */}
                <AnimatePresence mode="wait" initial={false}>
                  <m.p
                    key={`framing-${mode}`}
                    className={styles.framing}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2, ease: easeOut }}
                  >
                    <Lightbulb aria-hidden />
                    {t(`scan.framing.${mode}`)}
                  </m.p>
                </AnimatePresence>
              </m.div>

              <m.ol variants={rise} className={styles.how} aria-label={t("scan.how")}>
                {(["how1", "how2", "how3"] as const).map((key, index) => (
                  <li key={key}>
                    <span>{index + 1}</span>
                    {t(`scan.${key}`)}
                  </li>
                ))}
              </m.ol>
            </div>

            <m.div variants={rise} className={styles.capture}>
              {trial.exhausted && trial.limit !== null ? (
                <TrialOver limit={trial.limit} kind={trial.kind} plan={trial.plan} canUseOwnKey={trial.canUseOwnKey} />
              ) : (
                <>
                  <div className={styles.orb}>
                    <CaptureOrb label={t("scan.capture")} onPress={() => void start("camera")} />
                    <p className={styles.captureLabel}>{t("scan.capture")}</p>
                    <Button variant="ghost" icon={<ImageUp />} onClick={() => void start("gallery")}>
                      {t("scan.gallery")}
                    </Button>
                  </div>
                  <div className={styles.drop}>
                    <DropZone onFile={(file) => void startWithFile(file)} onWebcam={() => void start("camera")} />
                  </div>
                  {/* Several pages in one analysis: Premium and up; the others see the offer. */}
                  <div className={styles.multi}>
                    {multiPage ? (
                      <Button variant="secondary" icon={<Files />} onClick={() => pages.begin()}>
                        {t("pages.start")}
                      </Button>
                    ) : (
                      <Button variant="ghost" icon={<Files />} href="/plans">
                        {t("pages.start")} <PlanBadge plan="premium" />
                      </Button>
                    )}
                  </div>
                </>
              )}
            </m.div>

            <PendingScans />

            {hasReminder && (
              <m.div variants={rise} className={styles.reminderSlot}>
                <NextReminder entries={entries} />
              </m.div>
            )}

            {/* "Mes dépenses" and "Prêts" have no other way in on a phone: their shortcuts show even before the first scan. */}
            {(recent.length > 0 || has("expenses") || inHousehold || keptExpenses || has("loans") || keptLoans) && (
              <m.div variants={rise}>
                <Shortcuts entries={entries} />
              </m.div>
            )}

            {/* Sundays only, under the shortcuts: it never pushes the scan buttons down. */}
            <WeekCard />

            {/* The year review and the news show together; the reminder to copy the data only when alone (see .homeCards). */}
            <div className={styles.homeCards}>
              {/* 1 December to 31 January: the review of the year. */}
              <YearBanner />

              {/* What arrived since the last visit, once (never to a newcomer): under the year banner, both small. */}
              <WhatsNewCard ready={!historyLoading} hasData={entries.length > 0} />

              {/* No account, data on the phone, no copy for 30 days. */}
              <BackupReminder onSignIn={() => setSigningIn(true)} />
            </div>

            {!historyLoading && recent.length === 0 && (
              <m.section variants={rise} className={styles.recent}>
                <div className={styles.sectionHead}>
                  <h2>{t("examples.title")}</h2>
                </div>
                <p className={styles.examplesHint}>{t("examples.hint")}</p>
                <div className={styles.examples}>
                  {exampleIds.map((id) => (
                    <Link key={id} href={{ pathname: "/result", query: { example: id } }} className={styles.example}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- static example photo, works in the static export */}
                      <img src={exampleImage(id)} alt="" loading="lazy" />
                      <span>{t(`examples.labels.${id}`)}</span>
                    </Link>
                  ))}
                </div>
                <Link href="/decouvrir" className={styles.discoverMore}>
                  {t("scan.discover")} <ArrowRight size={14} />
                </Link>
              </m.section>
            )}

            {recent.length > 0 && (
              <m.section variants={rise} className={styles.recent}>
                <div className={styles.sectionHead}>
                  <h2>{t("scan.recent")}</h2>
                  <Link href="/history" className={styles.seeAll}>
                    {t("scan.seeAll")} <ArrowRight size={14} />
                  </Link>
                </div>
                <div className={styles.recentList}>
                  {recent.map((entry) => (
                    <HistoryItem key={entry.id} entry={entry} variant={isDesktop ? "tile" : "row"} />
                  ))}
                </div>
              </m.section>
            )}
          </m.div>
        ) : state.phase === "collecting" ? (
          <m.div key="pages" className={styles.working} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
            <PagesTray
              pages={pages.list}
              adding={pages.adding}
              onAdd={(source) => void pages.add(source)}
              onRemove={pages.remove}
              onMove={pages.move}
              onAnalyze={() => void pages.analyze()}
              onAnalyzeEach={() => void pages.analyzeEach().then((outcomes) => outcomes && reportParcels(outcomes))}
              onCancel={reset}
            />
          </m.div>
        ) : (
          <m.div
            key="stage"
            className={styles.working}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
          >
            {state.phase !== "error" || state.previewSrc ? (
              <ScanStage
                key={state.phase === "analyzing" ? state.startedAt : "static"}
                src={state.phase === "error" ? state.previewSrc! : state.previewSrc}
                steps={state.phase === "preparing" ? [t("scan.preparing")] : state.phase === "analyzing" ? list("scan.steps") : []}
                scanning={busy}
              />
            ) : null}

            {state.phase === "analyzing" && state.batch && (
              <p className={styles.pagesNote}>
                <Package size={15} /> {t("pages.parcelOf", { number: state.batch.index + 1, total: state.batch.total })}
              </p>
            )}

            {state.phase === "analyzing" && state.pageCount > 1 && (
              <p className={styles.pagesNote}>
                <Files size={15} /> {t("pages.analyzing", { count: state.pageCount })}
              </p>
            )}

            {state.phase === "analyzing" && (
              <ScanWait mode={mode} modeIcon={<ModeIcon />} startedAt={state.startedAt} />
            )}

            {state.phase === "codes" && (
              <m.div className={styles.codes} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: easeOut }}>
                <h2>
                  <QrCode size={18} /> {t("codes.found", { count: state.codes.length })}
                </h2>
                <p>{t("codes.free")}</p>
                <CodeList codes={state.codes} />
              </m.div>
            )}

            {state.phase === "queued" && (
              <m.div className={styles.queued} role="status" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: easeOut }}>
                <CloudOff size={22} />
                <h2>{t("queue.queuedTitle")}</h2>
                <p>{t("queue.queuedBody")}</p>
              </m.div>
            )}

            {state.phase === "error" && (
              <m.div
                className={styles.error}
                role="alert"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: easeOut }}
              >
                <h2>{t("errors.title")}</h2>
                <p>{t(`errors.${state.error}`)}</p>
              </m.div>
            )}

            <div className={styles.actions}>
              {state.phase === "codes" ? (
                <>
                  <Button size="lg" icon={<Check />} onClick={reset}>
                    {t("codes.done")}
                  </Button>
                  <Button size="lg" variant="secondary" icon={<Sparkles />} onClick={analyzeAnyway}>
                    {t("codes.analyze")}
                  </Button>
                </>
              ) : state.phase === "queued" ? (
                <Button size="lg" icon={<Check />} onClick={reset}>
                  {t("queue.ok")}
                </Button>
              ) : state.phase === "error" && planErrors.has(state.error) ? (
                <>
                  <Button size="lg" href={PLANS_HREF} icon={<Sparkles />}>
                    {t("trial.seeOffers")}
                  </Button>
                  <Button size="lg" variant="secondary" onClick={reset}>
                    {t("scan.cancel")}
                  </Button>
                </>
              ) : state.phase === "error" ? (
                <>
                  {canRetry && (
                    <Button size="lg" icon={<RotateCcw />} onClick={retry}>
                      {t("scan.retry")}
                    </Button>
                  )}
                  <Button size="lg" variant="secondary" onClick={reset}>
                    {t("scan.newPhoto")}
                  </Button>
                </>
              ) : (
                <Button variant="secondary" icon={<X />} onClick={reset}>
                  {t("scan.cancel")}
                </Button>
              )}
            </div>
          </m.div>
        )}
      </AnimatePresence>

      <AccountSheet open={signingIn} onClose={() => setSigningIn(false)} />
    </>
  );
}
