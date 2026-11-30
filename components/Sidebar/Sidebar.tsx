import Link from "next/link";
import { useRouter } from "next/router";
import { motion } from "motion/react";
import { BookOpen, CalendarDays, CalendarRange, Car, Download, HeartPulse, Sprout, FolderLock, HandCoins, History, House, Search, ListChecks, Package, ScanLine, Settings2, ShieldCheck, Smartphone, Store, UserRound, Wallet, WalletCards } from "lucide-react";
import { Logo } from "@/components/Logo";
import { useAiStatus } from "@/hooks/useAiStatus";
import { useAndroidDownload } from "@/hooks/useAndroidDownload";
import { useKeptExpenses } from "@/hooks/useExpenses";
import { useInHousehold } from "@/hooks/useHousehold";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { useKeptLoans } from "@/hooks/useLoans";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { useAccount } from "@/lib/account/AccountProvider";
import { spring } from "@/lib/motion";
import styles from "./Sidebar.module.scss";

const links = [
  { href: "/", key: "scan", Icon: ScanLine },
  { href: "/history", key: "history", Icon: History },
  { href: "/agenda", key: "agenda", Icon: CalendarDays },
  { href: "/recherche", key: "search", Icon: Search },
  { href: "/parcels", key: "parcels", Icon: Package },
  { href: "/lists", key: "lists", Icon: ListChecks },
  { href: "/papers", key: "papers", Icon: FolderLock },
  { href: "/garage", key: "garage", Icon: Car },
  { href: "/inventory", key: "inventory", Icon: House },
  { href: "/plants", key: "plants", Icon: Sprout },
  { href: "/food", key: "food", Icon: BookOpen },
  { href: "/mon-annee", key: "year", Icon: CalendarRange },
  { href: "/settings", key: "settings", Icon: Settings2 },
] as const;

/** "Ma santé", for everyone: the emergency card is there. */
const healthLink = { href: "/sante", key: "health", Icon: HeartPulse } as const;

/** "Mes dépenses", shown only with a plan that includes it (Admin while tested). */
const expensesLink = { href: "/expenses", key: "expenses", Icon: Wallet } as const;

/** "Mes poches", part of "Mes dépenses" (its plan only: the pockets are personal). */
const pocketsLink = { href: "/pockets", key: "pockets", Icon: WalletCards } as const;

/** "Ma boutique", shown only with the plan that includes it (Pro). */
const shopLink = { href: "/boutique", key: "shop", Icon: Store } as const;

/** "Prêts", shown only with a plan that includes it (Admin while tested), or to whoever kept loans (read only). */
const loansLink = { href: "/loans", key: "loans", Icon: HandCoins } as const;

/** Shown to administrators (full access) only; the page still asks for the token. */
const adminLink = { href: "/admin", key: "admin", Icon: ShieldCheck } as const;

/** Desktop navigation, replacing the mobile tab bar on wide screens. */
export function Sidebar() {
  const { pathname } = useRouter();
  const { isAdmin, has } = usePlan();
  const inHousehold = useInHousehold();
  // Without the feature, one's kept expenses stay reachable (read only).
  const keptExpenses = useKeptExpenses(!has("expenses"));
  const keptLoans = useKeptLoans(!has("loans"));
  // The plan is null on the server and at hydration: the extra links only appear once it is read.
  const shown = [...links.slice(0, 10), healthLink, ...(has("expenses") || inHousehold || keptExpenses ? [expensesLink] : []), ...(has("expenses") ? [pocketsLink] : []), ...(has("loans") || keptLoans ? [loansLink] : []), ...(has("shop") ? [shopLink] : []), ...links.slice(10), ...(isAdmin ? [adminLink] : [])];
  const android = useAndroidDownload();
  const { t } = useTranslation();
  const aiStatus = useAiStatus();
  const account = useAccount();
  const { canInstall, install } = useInstallPrompt();

  const statusLabel =
    aiStatus.status === "live"
      ? `${aiStatus.label ?? "IA"} · ${aiStatus.ownKey ? t("settings.aiOwnKey") : t("settings.aiLive")}`
      : aiStatus.status === "demo"
        ? t("settings.aiDemo")
        : aiStatus.status === "offline"
          ? t("settings.aiOffline")
          : "…";

  return (
    <aside className={styles.sidebar}>
      <Link href="/" className={styles.brand} aria-label="Assisteo Agny">
        <Logo size={36} />
      </Link>

      <nav className={styles.nav} aria-label="Main">
        {shown.map(({ href, key, Icon }) => {
          const active = pathname === href || (href === "/history" && pathname === "/result");
          return (
            <Link key={key} href={href} className={`${styles.link} ${active ? styles.active : ""}`} aria-current={active ? "page" : undefined}>
              {active && <motion.span layoutId="sidebar-pill" className={styles.pill} transition={spring} />}
              <Icon size={19} />
              <span>{t(`nav.${key}`)}</span>
            </Link>
          );
        })}
      </nav>

      <div className={styles.footer}>
        <div className={styles.install}>
          <strong>{t("sidebar.installTitle")}</strong>
          <p>{t("sidebar.installBody")}</p>
          {canInstall && (
            <button type="button" className={styles.installButton} onClick={() => void install()}>
              <Download size={16} />
              {t("sidebar.installCta")}
            </button>
          )}
          {android ? (
            <a className={`${styles.mobile} ${styles.mobileLink}`} href={android.url}>
              <Smartphone size={14} />
              {t("sidebar.androidDownload")}
            </a>
          ) : (
            <p className={styles.mobile}>
              <Smartphone size={14} />
              {t("sidebar.mobileApps")}
            </p>
          )}
        </div>

        {account.available && account.session !== undefined && (
          <Link href="/settings?section=account" className={styles.account}>
            <span className={account.email ? styles.avatar : styles.avatarEmpty}>
              {account.email ? account.email.charAt(0).toUpperCase() : <UserRound size={16} />}
            </span>
            <span className={styles.accountText}>{account.email ?? t("account.signIn")}</span>
          </Link>
        )}

        <Link href="/settings" className={styles.status} data-status={aiStatus.status}>
          <span className={styles.dot} />
          {statusLabel}
        </Link>
      </div>
    </aside>
  );
}
