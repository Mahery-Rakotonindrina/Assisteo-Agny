import type { Locale } from "@/i18n.config";

const wantedTags: Record<Locale, string> = { fr: "fr-FR", en: "en-GB", mg: "mg-MG" };

// The Android WebView does not always ship Malagasy data: then dates and
// numbers follow French (the language of the app's default), never an error.
const tagCache = new Map<Locale, string>();

/** The BCP 47 tag to format dates and numbers with: Malagasy when the engine knows it, else French. */
export function formatTag(locale: Locale) {
  let tag = tagCache.get(locale);
  if (!tag) {
    tag = wantedTags[locale];
    try {
      if (Intl.DateTimeFormat.supportedLocalesOf([tag]).length === 0 || Intl.NumberFormat.supportedLocalesOf([tag]).length === 0) tag = wantedTags.fr;
    } catch {
      tag = wantedTags.fr;
    }
    tagCache.set(locale, tag);
  }
  return tag;
}

/**
 * The tag for numbers and amounts. Malagasy dates have their own tag, but the
 * engine writes its numbers the English way ("245,000", "221.45"): there the
 * comma is read as a decimal. Madagascar writes them as the French do.
 */
export function numberTag(locale: Locale) {
  return locale === "mg" ? formatTag("fr") : formatTag(locale);
}

// CLDR names for Malagasy (as Node's ICU writes them for mg-MG), for engines
// without Malagasy data (Edge and Chrome on computers, some Android WebViews).
const mgMonths = {
  long: ["Janoary", "Febroary", "Martsa", "Aprily", "Mey", "Jona", "Jolay", "Aogositra", "Septambra", "Oktobra", "Novambra", "Desambra"],
  short: ["Jan", "Feb", "Mar", "Apr", "Mey", "Jon", "Jol", "Aog", "Sep", "Okt", "Nov", "Des"],
};
const mgWeekdays = {
  long: ["Alahady", "Alatsinainy", "Talata", "Alarobia", "Alakamisy", "Zoma", "Asabotsy"],
  short: ["Alah", "Alats", "Tal", "Alar", "Alak", "Zom", "Asab"],
};

/** A Malagasy name, long, short or narrow (its first letter). */
function mgName(names: { long: string[]; short: string[] }, index: number, width: string | undefined) {
  if (width === "narrow") return names.long[index].charAt(0);
  return width === "long" ? names.long[index] : names.short[index];
}

/** Month (0 to 11) and weekday (0 = Sunday) of a moment, in the time zone the format uses. */
function calendarOf(timestamp: number, timeZone: string | undefined) {
  if (!timeZone) {
    const date = new Date(timestamp);
    return { month: date.getMonth(), weekday: date.getDay() };
  }
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(timestamp);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const day = new Date(Date.UTC(value("year"), value("month") - 1, value("day")));
  return { month: day.getUTCMonth(), weekday: day.getUTCDay() };
}

/**
 * Formats a date in the user's language. Without Malagasy data in the engine,
 * the French format (same order) gets the Malagasy month and weekday names:
 * "Zoma 26 Jona", never "vendredi 26 juin".
 */
export function formatDateWith(timestamp: number | Date, locale: Locale, options: Intl.DateTimeFormatOptions) {
  const tag = formatTag(locale);
  const format = new Intl.DateTimeFormat(tag, options);
  if (locale !== "mg" || tag === wantedTags.mg) return format.format(timestamp);
  const time = typeof timestamp === "number" ? timestamp : timestamp.getTime();
  const { month, weekday } = calendarOf(time, options.timeZone);
  const parts = format.formatToParts(time);
  return parts
    .map((part, index) => {
      if (part.type === "month" && options.month && !/^(numeric|2-digit)$/.test(options.month)) return mgName(mgMonths, month, options.month);
      if (part.type === "weekday") return mgName(mgWeekdays, weekday, options.weekday);
      // French puts a comma before the time ("ven. 26 juin, 14:05"), Malagasy a space.
      if (part.type === "literal" && parts[index + 1]?.type === "hour" && part.value.trim() === ",") return " ";
      return part.value;
    })
    .join("");
}

export function formatTime(timestamp: number, locale: Locale) {
  return formatDateWith(timestamp, locale, { hour: "2-digit", minute: "2-digit" });
}

export function formatDateTime(timestamp: number, locale: Locale) {
  return formatDateWith(timestamp, locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDay(timestamp: number, locale: Locale) {
  return formatDateWith(timestamp, locale, { weekday: "long", day: "numeric", month: "long" });
}

/** A short date: "12 oct. 2026" / "12 Oct 2026". */
export function formatDate(timestamp: number, locale: Locale) {
  return formatDateWith(timestamp, locale, { day: "numeric", month: "short", year: "numeric" });
}

/** Local day of a timestamp, as a date input value: "2026-10-12". */
export function toDateInput(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function startOfDay(timestamp: number) {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** A size on the device: "24,3 Mo" or "512 Ko" in French, "24.3 MB" or "512 KB" in English. */
export function formatBytes(bytes: number, locale: Locale) {
  const [kb, mb] = locale === "en" ? ["KB", "MB"] : ["Ko", "Mo"];
  const megabytes = bytes / (1024 * 1024);
  return megabytes >= 1
    ? `${megabytes.toLocaleString(numberTag(locale), { maximumFractionDigits: 1 })} ${mb}`
    : `${Math.max(0, Math.round(bytes / 1024)).toLocaleString(numberTag(locale))} ${kb}`;
}

/** An amount in Malagasy ariary, e.g. "245 000 Ar" (no decimals). */
export function formatAriary(value: number, locale: Locale) {
  return `${new Intl.NumberFormat(numberTag(locale), { maximumFractionDigits: 0 }).format(Math.round(value))} Ar`;
}

export function formatNumber(value: number, locale: Locale) {
  return new Intl.NumberFormat(numberTag(locale), { maximumFractionDigits: 0 }).format(value);
}

/**
 * Short reminder time for lists: "14:30" today, "demain 09:00" / "tomorrow
 * 09:00", else "lun. 14 oct., 09:00".
 */
export function formatReminder(timestamp: number, now: number, locale: Locale) {
  const time = formatTime(timestamp, locale);
  const days = Math.round((startOfDay(timestamp) - startOfDay(now)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `${locale === "fr" ? "demain" : locale === "mg" ? "rahampitso" : "tomorrow"} ${time}`;
  return formatDateTime(timestamp, locale);
}

/** A month, short: "oct." / "Oct". */
export function formatMonth(timestamp: number, locale: Locale) {
  return formatDateWith(timestamp, locale, { month: "short" });
}

/** A big number in a few characters: "45 k", "1,2 M". */
export function formatCompact(value: number, locale: Locale) {
  return new Intl.NumberFormat(numberTag(locale), { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/** A month and its year: "octobre 2026" / "October 2026". */
export function formatMonthYear(timestamp: number, locale: Locale) {
  return formatDateWith(timestamp, locale, { month: "long", year: "numeric" });
}

/** A measure: at most so many decimals ("64,5", "1,05", "128"). */
export function formatMeasure(value: number, decimals: number, locale: Locale) {
  return new Intl.NumberFormat(numberTag(locale), { maximumFractionDigits: decimals }).format(value);
}

/** A number with up to two decimals: "221,45" / "221.45". */
export function formatDecimal(value: number, locale: Locale) {
  return new Intl.NumberFormat(numberTag(locale), { maximumFractionDigits: 2 }).format(value);
}
