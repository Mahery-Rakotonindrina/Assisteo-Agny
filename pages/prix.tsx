import Link from "next/link";
import { useRouter } from "next/router";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, ListChecks, ScanLine, Search, Store, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { PlanLock } from "@/components/PlanLock";
import { Seo } from "@/components/Seo";
import { useHistory } from "@/hooks/useHistory";
import { useLists } from "@/hooks/useLists";
import { usePlan } from "@/hooks/usePlan";
import { useTranslation } from "@/hooks/useTranslation";
import { formatAriary, formatDate } from "@/lib/format";
import { rise, stagger } from "@/lib/motion";
import { cheapestShop, comparable, productsFrom, searchProducts, shopPrices, type Evolution, type Product } from "@/lib/priceHistory";
import styles from "@/styles/Prix.module.scss";

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** "+12 % in 3 months", "-5 % in 1 month", or "stable". */
function evolutionText(evolution: Evolution, t: Translate) {
  const key = evolution.percent > 0 ? "up" : evolution.percent < 0 ? "down" : "flat";
  return t(`prices.evolution.${key}.${evolution.months === 1 ? "one" : "other"}`, { percent: Math.abs(evolution.percent), months: evolution.months });
}

/** The unit a price is given per. */
const basisLabel = (basis: Product["basis"]) => (basis === "unit" ? "" : ` / ${basis}`);

/** A small curve of the prices, oldest to newest; nothing under two prices. */
function Curve({ product, label }: { product: Product; label: string }) {
  const prices = product.series.map((point) => comparable(point, product.basis)!);
  if (prices.length < 2) return null;
  const width = 240;
  const height = 64;
  const pad = 6;
  const low = Math.min(...prices);
  const range = Math.max(...prices) - low || 1;
  const coordinates = prices.map((price, index) => [pad + (index / (prices.length - 1)) * (width - 2 * pad), height - pad - ((price - low) / range) * (height - 2 * pad)] as const);
  return (
    <svg className={styles.curve} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} data-testid="price-curve">
      <polyline points={coordinates.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {coordinates.map(([x, y], index) => (
        <circle key={index} cx={x} cy={y} r={index === coordinates.length - 1 ? 4 : 2.5} fill="currentColor" />
      ))}
    </svg>
  );
}

/**
 * "Historique des prix": what each product cost each time it was bought, from
 * the till receipts scanned and the shopping lists' paid lines. For everyone;
 * the comparison between shops starts with Lite.
 */
export default function PricesPage() {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const { entries, isLoading: historyLoading } = useHistory();
  const { lists, isLoading: listsLoading } = useLists();
  const { plan, has, planFor, name: planName } = usePlan();
  const [query, setQuery] = useState("");
  const products = useMemo(() => productsFrom(entries, lists), [entries, lists]);
  const loading = historyLoading || listsLoading;

  const openKey = router.isReady && typeof router.query.product === "string" ? router.query.product : null;
  const open = openKey ? (products.find((product) => product.key === openKey) ?? null) : null;
  const shown = useMemo(() => searchProducts(products, query), [products, query]);
  const money = (amount: number) => formatAriary(amount, locale);

  return (
    <>
      <Seo title={`${t("prices.title")} · ${t("meta.title")}`} noindex />
      <motion.div className={styles.page} variants={stagger} initial="hidden" animate="show">
        <motion.header variants={rise} className={styles.header}>
          <h1>{t("prices.title")}</h1>
          <p>{t("prices.lead")}</p>
        </motion.header>

        {loading ? null : products.length === 0 ? (
          <EmptyState
            title={t("prices.emptyTitle")}
            body={t("prices.emptyBody")}
            action={
              <>
                <Button href="/" icon={<ScanLine />}>
                  {t("prices.scan")}
                </Button>
                <Button href="/lists" variant="secondary" icon={<ListChecks />}>
                  {t("prices.lists")}
                </Button>
              </>
            }
          />
        ) : open ? (
          <ProductDetail product={open} t={t} money={money} date={(at) => formatDate(at, locale)} canCompare={has("priceCompare")} known={plan !== null} lock={<PlanLock plan={planFor("priceCompare")} text={t("prices.compareLocked", { plan: planName(planFor("priceCompare") ?? "lite") })} />} />
        ) : (
          <>
            <motion.div variants={rise} className={styles.search}>
              <Search size={18} aria-hidden />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("prices.searchPlaceholder")} aria-label={t("prices.searchLabel")} maxLength={80} />
            </motion.div>
            {shown.length === 0 ? (
              <p className={styles.muted} role="status">
                {t("prices.noMatch")}
              </p>
            ) : (
              <motion.ul variants={rise} className={styles.list} data-testid="price-products">
                {shown.map((product) => (
                  <li key={product.key}>
                    <Link href={{ pathname: "/prix", query: { product: product.key } }} className={styles.row}>
                      <span className={styles.name}>
                        <strong>{product.name}</strong>
                        <small>{formatDate(product.last.at, locale)}</small>
                      </span>
                      <span className={styles.price}>
                        <b>{money(product.last.unitPrice)}</b>
                        {product.evolution && <em data-trend={Math.sign(product.evolution.percent)}>{`${product.evolution.percent > 0 ? "+" : product.evolution.percent < 0 ? "−" : ""}${Math.abs(product.evolution.percent)} %`}</em>}
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </Link>
                  </li>
                ))}
              </motion.ul>
            )}
          </>
        )}
      </motion.div>
    </>
  );
}

function ProductDetail({ product, t, money, date, canCompare, known, lock }: { product: Product; t: Translate; money: (amount: number) => string; date: (at: number) => string; canCompare: boolean; known: boolean; lock: React.ReactNode }) {
  const { last, evolution } = product;
  const shops = shopPrices(product);
  const cheapest = cheapestShop(shops);
  const Trend = !evolution || evolution.percent === 0 ? Minus : evolution.percent > 0 ? TrendingUp : TrendingDown;
  const bought = [last.quantity && last.unit ? `${last.quantity} ${last.unit}` : null, last.merchant, date(last.at)].filter(Boolean).join(" · ");
  return (
    <motion.div variants={rise} className={styles.detail} data-testid="price-detail">
      <Link href="/prix" className={styles.back}>
        <ArrowLeft size={16} aria-hidden /> {t("prices.back")}
      </Link>
      <h2>{product.name}</h2>

      <section className={styles.card} aria-label={t("prices.lastPrice")}>
        <small>{t("prices.lastPrice")}</small>
        <strong className={styles.big} data-testid="price-last">
          {money(last.unitPrice)}
        </strong>
        <small>{bought}</small>
        {product.perBase && (
          <p data-testid="price-per-base">{t(product.perBase.unit === "kg" ? "prices.perKg" : "prices.perLitre", { price: money(product.perBase.price) })}</p>
        )}
        {evolution && (
          <p className={styles.evolution} data-trend={Math.sign(evolution.percent)} data-testid="price-evolution">
            <Trend size={16} aria-hidden /> {evolutionText(evolution, t)}
          </p>
        )}
        <Curve product={product} label={t("prices.curve", { first: money(comparable(product.series[0], product.basis) ?? 0), last: money(comparable(product.series[product.series.length - 1], product.basis) ?? 0) })} />
        {product.series.length > 1 && (
          <dl className={styles.range}>
            <div>
              <dt>{t("prices.lowest")}</dt>
              <dd data-testid="price-lowest">{money(product.lowest) + basisLabel(product.basis)}</dd>
            </div>
            <div>
              <dt>{t("prices.highest")}</dt>
              <dd data-testid="price-highest">{money(product.highest) + basisLabel(product.basis)}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className={styles.card} aria-labelledby="price-shops">
        <h3 id="price-shops">
          <Store size={16} aria-hidden /> {t("prices.byShop")}
        </h3>
        {canCompare ? (
          shops.length === 0 ? (
            <p className={styles.muted}>{t("prices.noShop")}</p>
          ) : (
            <>
              {cheapest ? (
                <p className={styles.cheapest} data-testid="price-cheapest">
                  {t("prices.cheapest", { shop: cheapest.merchant, percent: cheapest.savePercent })}
                </p>
              ) : (
                <p className={styles.muted}>{t("prices.oneShop")}</p>
              )}
              <ul className={styles.shops}>
                {shops.map((shop) => (
                  <li key={shop.merchant}>
                    <span>
                      <strong>{shop.merchant}</strong>
                      <small>{date(shop.at)}</small>
                    </span>
                    <b>{money(shop.price) + basisLabel(product.basis)}</b>
                  </li>
                ))}
              </ul>
            </>
          )
        ) : (
          known && lock
        )}
      </section>
    </motion.div>
  );
}
