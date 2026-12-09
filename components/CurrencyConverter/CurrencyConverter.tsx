import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, X } from "lucide-react";
import { useNow } from "@/hooks/useNow";
import { useSheetKeyboard } from "@/hooks/useSheetKeyboard";
import { useTranslation } from "@/hooks/useTranslation";
import { convertAmount, converterCurrencies, isStaleRate, pairRate, pairUpdatedAt, parseTypedAmount, readableRate, type ConverterCurrency } from "@/lib/currencyConvert";
import { formatAriary, formatDate, formatDecimal, numberTag } from "@/lib/format";
import { spring } from "@/lib/motion";
import { haptics } from "@/services/device";
import { loadRates, storedRates } from "@/services/fx";
import type { Locale } from "@/i18n.config";
import styles from "./CurrencyConverter.module.scss";

type Props = { open: boolean; onClose: () => void; /** The currency to start from (yuan for a parcel bought in China). */ from?: ConverterCurrency };

const noSubscribe = () => () => {};

/** 12.5 USD, or 1 250 Ar. */
const money = (value: number, currency: ConverterCurrency, locale: Locale) => (currency === "MGA" ? formatAriary(value, locale) : `${formatDecimal(value, locale)} ${currency}`);

const unitName = (currency: ConverterCurrency) => (currency === "MGA" ? "Ar" : currency);

/** A small sheet to convert an amount between yuan, dollars, euros and ariary, with the day's rate (or the last one known, offline). */
export function CurrencyConverter({ open, onClose, from }: Props) {
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (!mounted) return null;
  return createPortal(<AnimatePresence>{open && <Sheet onClose={onClose} from={from} />}</AnimatePresence>, document.body);
}

function Sheet({ onClose, from: start }: Omit<Props, "open">) {
  const { t, locale } = useTranslation();
  const now = useNow(60_000);
  const backdrop = useSheetKeyboard();
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState<ConverterCurrency>(start ?? "CNY");
  const [to, setTo] = useState<ConverterCurrency>("MGA");
  const [rates, setRates] = useState(storedRates);
  // Undefined until the network has answered (or failed).
  const [live, setLive] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void loadRates().then((result) => {
      if (cancelled) return;
      setRates(result.rates);
      setLive(result.fresh);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const typed = parseTypedAmount(amount);
  const result = convertAmount(typed, from, to, rates);
  const rate = pairRate(from, to, rates);
  const shownRate = readableRate(from, to, rates);
  const updatedAt = pairUpdatedAt(from, to, rates);
  const noRate = rate === null;
  const stale = isStaleRate(updatedAt, now);

  const swap = () => {
    haptics.tap();
    setFrom(to);
    setTo(from);
  };

  // Picking the currency already on the other side swaps them, so the pair is never twice the same.
  const pick = (side: "from" | "to", value: ConverterCurrency) => {
    if (value === (side === "from" ? to : from)) return swap();
    if (side === "from") setFrom(value);
    else setTo(value);
  };

  return (
    <motion.div ref={backdrop} className={styles.backdrop} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="currency-converter-title"
        initial={{ y: 60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 60, opacity: 0 }}
        transition={spring}
        onClick={(event) => event.stopPropagation()}
        data-testid="currency-converter"
      >
        <div className={styles.top}>
          <h2 id="currency-converter-title">{t("converter.title")}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label={t("common.cancel")}>
            <X size={18} />
          </button>
        </div>

        <label className={styles.field}>
          <span>{t("converter.amount")}</span>
          <input inputMode="decimal" autoFocus value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^\d.,\s]/g, "").slice(0, 14))} placeholder="0" data-testid="converter-amount" />
        </label>

        <div className={styles.pair}>
          <label className={styles.field}>
            <span>{t("converter.from")}</span>
            <select value={from} onChange={(event) => pick("from", event.target.value as ConverterCurrency)} data-testid="converter-from">
              {converterCurrencies.map((currency) => (
                <option key={currency} value={currency}>
                  {t(`converter.currencies.${currency}`)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={styles.swap} onClick={swap} aria-label={t("converter.swap")} data-testid="converter-swap">
            <ArrowLeftRight size={18} />
          </button>
          <label className={styles.field}>
            <span>{t("converter.to")}</span>
            <select value={to} onChange={(event) => pick("to", event.target.value as ConverterCurrency)} data-testid="converter-to">
              {converterCurrencies.map((currency) => (
                <option key={currency} value={currency}>
                  {t(`converter.currencies.${currency}`)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className={styles.result} aria-live="polite" data-testid="converter-result">
          {noRate ? (
            <p className={styles.problem} role="status">
              {live === undefined ? t("converter.loading") : t("converter.noRate")}
            </p>
          ) : (
            <>
              <small>{typed !== null ? money(typed, from, locale) : t("converter.resultHint")}</small>
              <strong>{result !== null ? `= ${money(result, to, locale)}` : "…"}</strong>
            </>
          )}
        </div>

        {shownRate && updatedAt && (
          <div className={styles.foot}>
            <p>{t("converter.rate", { from: `1 ${unitName(shownRate.unit)}`, to: `${new Intl.NumberFormat(numberTag(locale), { maximumSignificantDigits: 4 }).format(shownRate.rate)} ${unitName(shownRate.other)}` })}</p>
            <p>{t("converter.asOf", { date: formatDate(Date.parse(updatedAt), locale) })} · {t("converter.source")}</p>
            {live === false && <p className={styles.problem}>{t("converter.offline")}</p>}
            {stale && <p className={styles.problem}>{t("converter.stale")}</p>}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
