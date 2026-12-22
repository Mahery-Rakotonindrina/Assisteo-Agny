import { expect, type Page, type Request, type Route } from "@playwright/test";
import { BACKUP_REMINDER_STORAGE_KEY } from "@/services/backupReminder";
import { dismissedStorageKey } from "@/hooks/useDismissed";
import { whatsNew } from "@/lib/whatsNew";
import { yearBannerKey } from "@/lib/yearReview";
import { WHATS_NEW_STORAGE_KEY } from "@/services/whatsNewSeen";

/**
 * "Mes poches", the first time (a plan with "Mes dépenses"): cash with what
 * it holds, MVola too when given (cash stays the default one), then back to
 * "Mes dépenses".
 */
export async function setUpPockets(page: Page, { cash, mvola }: { cash: string; mvola?: string }) {
  await page.goto("/pockets");
  const setup = page.getByRole("form", { name: "Où est ton argent ?" });
  await setup.getByLabel(/^Espèces : combien/).fill(cash);
  if (mvola) {
    await setup.getByRole("checkbox", { name: "MVola" }).check();
    await setup.getByLabel(/^MVola : combien/).fill(mvola);
  }
  await setup.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByTestId("pockets-all")).toBeVisible();
  await page.goto("/expenses");
}

/** The pockets under "Il te reste", one line each ("Espèces 45 000 Ar"), in their order. */
export async function expectPockets(page: Page, rows: string[]) {
  await expect(page.getByTestId("pockets-row")).toHaveText(rows.map((row) => new RegExp(`^${row.replace(/ /g, "\\s")}$`)));
}

/** Puts the home card "Tes données ne sont que sur ce téléphone" in this state (once per test: a reload keeps what the person did since). */
export async function setBackupReminder(page: Page, state: { lastCopyAt?: number; since?: number; snoozedUntil?: number }) {
  await page.addInitScript(
    ({ key, value }) => {
      if (sessionStorage.getItem("backup-reminder-seeded")) return;
      sessionStorage.setItem("backup-reminder-seeded", "1");
      localStorage.setItem(key, JSON.stringify(value));
    },
    { key: BACKUP_REMINDER_STORAGE_KEY, value: state },
  );
}

/** The key the home banner "Mon année" is closed by (the one its close button writes). */
const yearBannerStorageKey = (year: number) => dismissedStorageKey(yearBannerKey(year));

/** Closes the "Mon année" banner for these years, before the page loads. */
export async function closeYearBanner(page: Page, years: number[]) {
  await page.addInitScript((keys) => keys.forEach((key) => localStorage.setItem(key, "1")), years.map(yearBannerStorageKey));
}

/** Shows the banner again for these years (once per test: a reload keeps what the person did since). */
export async function openYearBanner(page: Page, years: number[]) {
  await page.addInitScript((keys) => {
    if (sessionStorage.getItem("year-banner-opened")) return;
    sessionStorage.setItem("year-banner-opened", "1");
    keys.forEach((key) => localStorage.removeItem(key));
  }, years.map(yearBannerStorageKey));
}

/** Starts the app as a returning French user (onboarding done) unless told otherwise. */
export async function prepare(page: Page, { onboardingDone = true } = {}) {
  // The server rate-limits /api/analyze (12 a minute) per client IP, and every test
  // comes from localhost: the scans of parallel workers used up the limit and the
  // app answered "Beaucoup de demandes" (the scan stayed on the home page). One
  // fake IP per test keeps the limit out of the way (the tests are independent).
  const ip = `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": ip });

  // A mock that does `route.fetch()` then `response.json()` throws "Response has been
  // disposed" when the page navigates away meanwhile (the request is cancelled): that
  // is not a failure of the test, nor a request still on its way when the test ends
  // ("Test ended"): such errors are swallowed in every page.route.
  const route = page.route.bind(page) as unknown as (url: Parameters<Page["route"]>[0], handler: (r: Route, q: Request) => unknown, options?: { times?: number }) => Promise<unknown>;
  const unroute = page.unroute.bind(page) as unknown as (url: Parameters<Page["route"]>[0], handler?: unknown) => Promise<void>;
  const wrapped = new Map<unknown, (r: Route, q: Request) => Promise<void>>();
  page.route = ((url: Parameters<Page["route"]>[0], handler: (r: Route, q: Request) => unknown, options?: { times?: number }) => {
    const safe = async (r: Route, q: Request) => {
      try {
        await handler(r, q);
      } catch (error) {
        if (!/disposed|closed|Target page|aborted|already handled|Test ended/i.test(String(error))) throw error;
      }
    };
    wrapped.set(handler, safe);
    return route(url, safe, options);
  }) as unknown as Page["route"];
  // unroute() must be given the function that was registered.
  page.unroute = ((url: Parameters<Page["route"]>[0], handler?: unknown) =>
    unroute(url, handler ? (wrapped.get(handler) ?? handler) : handler)) as unknown as Page["unroute"];
  // The banner of the year review shows from 1 December: closed, so it never gets in the way of the other tests.
  const year = new Date().getFullYear();
  await closeYearBanner(page, [year - 1, year, year + 1]);
  // "Nouveautés" on the home screen: all seen, once per test (a test that removes it keeps it removed after a reload).
  await page.addInitScript(
    ({ key, ids }) => {
      if (sessionStorage.getItem("whats-new-seeded")) return;
      sessionStorage.setItem("whats-new-seeded", "1");
      localStorage.setItem(key, JSON.stringify(ids));
    },
    { key: WHATS_NEW_STORAGE_KEY, ids: whatsNew.map((entry) => entry.id) },
  );
  // The home card "copie de tes données": snoozed for good, like the two cards above, unless a test sets its own state.
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ snoozedUntil: 4_102_444_800_000 }));
  }, BACKUP_REMINDER_STORAGE_KEY);
  await page.addInitScript((done) => {
    if (!localStorage.getItem("CapacitorStorage.settings.v1")) {
      localStorage.setItem(
        "CapacitorStorage.settings.v1",
        JSON.stringify({ locale: "fr", theme: "dark", notifyOnResult: false, haptics: true, onboardingDone: done, updatedAt: 0 }),
      );
    }
  }, onboardingDone);
}
