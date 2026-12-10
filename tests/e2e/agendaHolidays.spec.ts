import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./helpers";

// Madagascar's public holidays in "À venir": a mention under the day, a day of their own when nothing
// else is planned, hidden while a subject is filtered. The page's clock is fixed (no network, no real date).

async function start(page: Page, today: Date, { locale = "fr", theme = "light" } = {}) {
  await prepare(page);
  await page.clock.setFixedTime(today);
  await page.addInitScript(
    ([l, th]) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("CapacitorStorage.settings.v1", JSON.stringify({ locale: l, theme: th, onboardingDone: true, updatedAt: 0 }));
    },
    [locale, theme],
  );
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), plan: "unlimited", features: undefined } });
  });
}

async function addAppointment(page: Page, isoDay: string) {
  await page.goto("/sante");
  await page.getByTestId("appointment-add").click();
  const form = page.getByTestId("appointment-form");
  await form.getByTestId("appointment-day").fill(isoDay);
  await form.getByTestId("appointment-hour").fill("15:00");
  await form.getByTestId("appointment-who").fill("Dentiste");
  await form.getByTestId("appointment-save").click();
  // Saved once it is in the list: with the clock fixed, the sheet's exit animation can lag behind (CI).
  await expect(page.getByTestId("appointment").filter({ hasText: "Dentiste" })).toHaveCount(1);
}

/** Scans a photo (demo answer), then sets its reminder `offset` days from now at noon. */
async function scanWithReminder(page: Page, offset: number) {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("tests/e2e/fixtures/apple.jpg");
  await expect(page).toHaveURL(/\/result\?id=/, { timeout: 20_000 });
  const id = new URL(page.url()).searchParams.get("id")!;
  await page.goto("/history");
  await expect(page.locator('a[href*="/result?id="]')).toHaveCount(1);
  await page.evaluate(
    ([key, offsetDays]) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open("pocket-assistant");
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const store = db.transaction("history", "readwrite").objectStore("history");
          const get = store.get(key);
          get.onsuccess = () => {
            const at = new Date();
            at.setDate(at.getDate() + offsetDays);
            at.setHours(12, 0, 0, 0);
            store.put({ ...get.result, reminderAt: at.getTime() }, key);
          };
          store.transaction.oncomplete = () => done();
        };
      }),
    [id, offset] as const,
  );
  return id;
}

const chips = (page: Page) => page.getByTestId("agenda-holiday");

test("20 June 2026: the 26 June chip, a day of its own, no empty message", async ({ page }) => {
  await start(page, new Date(2026, 5, 20, 10));
  await page.goto("/agenda");
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page)).toHaveText("Férié · Fête de l’Indépendance");
  const day = page.locator("section[aria-label]");
  await expect(day).toHaveCount(1);
  await expect(day.locator("li")).toHaveCount(0);
  await expect(page.getByText("Rien de prévu dans les 30 prochains jours.")).toHaveCount(0);
});

test("20 December 2026: Christmas then New Year, in order", async ({ page }) => {
  await start(page, new Date(2026, 11, 20, 10), { theme: "dark" });
  await page.goto("/agenda");
  await expect(chips(page)).toHaveText(["Férié · Noël", "Férié · Nouvel An"]);
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${process.env.TEMP}/assisteo/shots/holiday-dec-${test.info().project.name}.png` });
});

test("a holiday with an event keeps both; a subject filter hides lone holidays only", async ({ page }) => {
  await start(page, new Date(2026, 5, 20, 10));
  await scanWithReminder(page, 1);
  await addAppointment(page, "2026-06-26");
  await page.goto("/agenda");
  const day = page.locator("section[aria-label]");
  await expect(day).toHaveCount(2);
  await expect(day.nth(1)).toContainText("Dentiste");
  await expect(chips(page)).toHaveCount(1);
  const filter = page.getByRole("group", { name: "Filtrer par sujet" });
  await filter.getByRole("button", { name: "Santé" }).click();
  await expect(chips(page)).toHaveCount(1);
  await expect(page.getByText("Dentiste")).toBeVisible();
});

test("a lone holiday disappears under a subject filter", async ({ page }) => {
  await start(page, new Date(2026, 5, 20, 10));
  await scanWithReminder(page, 1);
  await addAppointment(page, "2026-06-22");
  await page.goto("/agenda");
  await expect(chips(page)).toHaveCount(1);
  await expect(page.locator("section[aria-label]")).toHaveCount(3);
  const filter = page.getByRole("group", { name: "Filtrer par sujet" });
  await filter.getByRole("button", { name: "Santé" }).click();
  await expect(chips(page)).toHaveCount(0);
  await expect(page.locator("section[aria-label]")).toHaveCount(1);
  await filter.getByRole("button", { name: "Tout" }).click();
  await expect(chips(page)).toHaveCount(1);
});

test("2027: 29 March and Easter Monday fall together, one chip", async ({ page }) => {
  await start(page, new Date(2027, 2, 25, 10));
  await page.goto("/agenda");
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page)).toHaveText("Férié · Commémoration du 29 mars");
});

for (const [locale, expected] of [["en", "Public holiday · Independence Day"], ["mg", "Andro tsy iasana · "]] as const) {
  test(`in ${locale}`, async ({ page }) => {
    await start(page, new Date(2026, 5, 20, 10), { locale, theme: "dark" });
    await page.goto("/agenda");
    await expect(chips(page)).toHaveCount(1);
    await expect(chips(page)).toContainText(expected);
    expect(await chips(page).innerText()).not.toMatch(/agenda\.holiday|\{name\}/);
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${process.env.TEMP}/assisteo/shots/holiday-${locale}-${test.info().project.name}.png` });
  });
}
