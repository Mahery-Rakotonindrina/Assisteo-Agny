// "Mon année": the review of a year, from what is on this device. Only the
// parts the person really uses (a part with nothing in it is left out), and
// the spending only with "Mes dépenses". Computed on the device, never sent
// anywhere. Pure, so it can be tested; shown by pages/mon-annee.tsx, drawn as
// a picture to share by services/yearPicture.ts.

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** The home banner shows from 1 December to 31 January. */
export function isYearSeason(now: number) {
  const month = new Date(now).getMonth();
  return month === 11 || month === 0;
}

/** The year to review: the current one, and in January the one that has just ended. */
export function reviewYear(now: number) {
  const date = new Date(now);
  return date.getMonth() === 0 ? date.getFullYear() - 1 : date.getFullYear();
}

/** Whether the year reviewed is over (it is January): its empty message cannot say that it "starts here". */
export const yearEnded = (now: number) => reviewYear(now) < new Date(now).getFullYear();

/** What the home banner's closing is remembered by, one per year reviewed (useDismissed adds its own prefix). */
export const yearBannerKey = (year: number) => `year.${year}`;

const inYear = (time: number | undefined, year: number): time is number => time !== undefined && Number.isFinite(time) && new Date(time).getFullYear() === year;

type Dated = { at: number; deletedAt?: number };
type Spending = { at: number; amountMga: number; category: string; excluded?: boolean };

export type YearInput = {
  year: number;
  now: number;
  /** Scans (history), with the paper kind the user's "Mes papiers" gives them (null: not a paper). */
  scans: { createdAt: number; category: string; isPaper: boolean }[];
  parcels: { receivedAt?: number }[];
  /** Null without "Mes dépenses". */
  spending: Spending[] | null;
  /** Null without "Prêts". Only what was repaid matters: the day the last payment came, null while something is left. */
  loansRepaidAt: (number | null)[] | null;
  appointments: Dated[];
  vaccines: Dated[];
  plants: { createdAt: number; checks: { at: number }[] }[];
};

export type YearReview = {
  year: number;
  scans: { total: number; byCategory: { category: string; count: number }[] } | null;
  papers: number;
  parcels: number;
  expenses: { totalMga: number; top: { category: string; amountMga: number }[]; priciestMonth: { month: number; amountMga: number } } | null;
  loansRepaid: number;
  appointments: number;
  vaccines: number;
  plants: { added: number; checks: number } | null;
  /** The month (0-11) with the most going on; null when there is too little to say. */
  busiestMonth: { month: number; count: number } | null;
  /** Nothing at all to show: a kind message instead. */
  empty: boolean;
};

/** Fewer events than this and "the most active month" says nothing. */
export const BUSIEST_MIN = 3;

/** The year's review. A part is null (or 0) when the person has nothing in it, which hides it. */
export function yearReview(input: YearInput): YearReview {
  const { year, now } = input;
  // Only what already happened: a future appointment is not part of the year yet.
  const done = (time: number | undefined): time is number => inYear(time, year) && time <= now;

  const scans = input.scans.filter((scan) => done(scan.createdAt));
  const counts = new Map<string, number>();
  for (const scan of scans) counts.set(scan.category, (counts.get(scan.category) ?? 0) + 1);
  const byCategory = [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
  const papers = scans.filter((scan) => scan.isPaper).length;

  const received = input.parcels.filter((parcel) => done(parcel.receivedAt));
  const loansRepaid = (input.loansRepaidAt ?? []).filter((at) => done(at ?? undefined)).length;
  const appointments = input.appointments.filter((item) => !item.deletedAt && done(item.at));
  const vaccines = input.vaccines.filter((item) => !item.deletedAt && done(item.at));
  const addedPlants = input.plants.filter((plant) => done(plant.createdAt));
  const checks = input.plants.reduce((sum, plant) => sum + plant.checks.filter((check) => done(check.at)).length, 0);

  let expenses: YearReview["expenses"] = null;
  const spent = (input.spending ?? []).filter((item) => !item.excluded && done(item.at) && item.amountMga > 0);
  if (spent.length > 0) {
    const perCategory = new Map<string, number>();
    const perMonth = new Array<number>(12).fill(0);
    for (const item of spent) {
      perCategory.set(item.category, (perCategory.get(item.category) ?? 0) + item.amountMga);
      perMonth[new Date(item.at).getMonth()] += item.amountMga;
    }
    const top = [...perCategory].map(([category, amountMga]) => ({ category, amountMga })).sort((a, b) => b.amountMga - a.amountMga || a.category.localeCompare(b.category)).slice(0, 3);
    const priciest = perMonth.reduce((best, amountMga, month) => (amountMga > best.amountMga ? { month, amountMga } : best), { month: 0, amountMga: 0 });
    expenses = { totalMga: spent.reduce((sum, item) => sum + item.amountMga, 0), top, priciestMonth: priciest };
  }

  // Everything that has a day counts once for its month.
  const events = [...scans.map((scan) => scan.createdAt), ...received.map((parcel) => parcel.receivedAt!), ...appointments.map((item) => item.at), ...vaccines.map((item) => item.at), ...addedPlants.map((plant) => plant.createdAt)];
  const perMonth = new Array<number>(12).fill(0);
  for (const time of events) perMonth[new Date(time).getMonth()] += 1;
  const busiest = perMonth.reduce((best, count, month) => (count > best.count ? { month, count } : best), { month: 0, count: 0 });

  const review: YearReview = {
    year,
    scans: scans.length > 0 ? { total: scans.length, byCategory } : null,
    papers,
    parcels: received.length,
    expenses,
    loansRepaid,
    appointments: appointments.length,
    vaccines: vaccines.length,
    plants: addedPlants.length + checks > 0 ? { added: addedPlants.length, checks } : null,
    busiestMonth: events.length >= BUSIEST_MIN ? busiest : null,
    empty: false,
  };
  review.empty = !hasContent(review);
  return review;
}

function hasContent(review: YearReview) {
  return Boolean(review.scans || review.papers || review.parcels || review.expenses || review.loansRepaid || review.appointments || review.vaccines || review.plants);
}

export type YearLineId = "scans" | "scansTop" | "papers" | "parcels" | "spent" | "spentHidden" | "top" | "peak" | "peakHidden" | "loans" | "appointments" | "vaccines" | "plants" | "busiest";

export type YearLine = { id: YearLineId; text: string };

export type YearFormat = {
  /** An amount in ariary. */
  money: (amountMga: number) => string;
  /** A month (0-11) by its name. */
  month: (month: number) => string;
  /** A scan's category by its name. */
  scanCategory: (category: string) => string;
  /** A spending category by its name. */
  spendCategory: (category: string) => string;
};

/**
 * The review in short sentences, one per part. `amounts` false leaves every
 * amount out (the picture to share): the sentences then say what was done
 * without the money.
 */
export function yearLines(review: YearReview, t: Translate, format: YearFormat, amounts: boolean): YearLine[] {
  const lines: YearLine[] = [];
  const plural = (key: string, count: number, params: Record<string, string | number> = {}) => t(`${key}.${count === 1 ? "one" : "other"}`, { count, ...params });
  const add = (id: YearLineId, text: string) => lines.push({ id, text });

  if (review.scans) {
    add("scans", plural("year.line.scans", review.scans.total));
    const top = review.scans.byCategory.slice(0, 2);
    if (top.length > 1) add("scansTop", t("year.line.scansTop", { types: top.map((item) => `${format.scanCategory(item.category)} (${item.count})`).join(", ") }));
  }
  if (review.papers > 0) add("papers", plural("year.line.papers", review.papers));
  if (review.parcels > 0) add("parcels", plural("year.line.parcels", review.parcels));
  if (review.expenses) {
    const { totalMga, top, priciestMonth } = review.expenses;
    if (amounts) add("spent", t("year.line.spent", { amount: format.money(totalMga), year: review.year }));
    else add("spentHidden", t("year.line.spentHidden", { year: review.year }));
    const named = top.map((item) => (amounts ? `${format.spendCategory(item.category)} (${format.money(item.amountMga)})` : format.spendCategory(item.category)));
    add("top", t("year.line.top", { list: named.join(", ") }));
    if (amounts) add("peak", t("year.line.peak", { month: format.month(priciestMonth.month), amount: format.money(priciestMonth.amountMga) }));
    else add("peakHidden", t("year.line.peakHidden", { month: format.month(priciestMonth.month) }));
  }
  if (review.loansRepaid > 0) add("loans", plural("year.line.loans", review.loansRepaid));
  if (review.appointments > 0) add("appointments", plural("year.line.appointments", review.appointments));
  if (review.vaccines > 0) add("vaccines", plural("year.line.vaccines", review.vaccines));
  if (review.plants) {
    if (review.plants.added > 0) add("plants", plural("year.line.plants", review.plants.added));
    else add("plants", plural("year.line.plantChecks", review.plants.checks));
  }
  if (review.busiestMonth) add("busiest", t("year.line.busiest", { month: format.month(review.busiestMonth.month) }));
  return lines;
}

/** A file name for the picture: "Mon-annee-2026.png". */
export const yearPictureName = (year: number) => `Mon-annee-${year}.png`;
