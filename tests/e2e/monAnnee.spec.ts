import { expect, test } from "@playwright/test";
import { openYearBanner, prepare } from "./helpers";

// "Mon année" (/mon-annee): the review of the year from what is on the device,
// the kind message of an empty year, the picture to share, and the home banner
// from 1 December to 31 January (closed once, closed for good).

test.beforeEach(async ({ page }) => {
  await prepare(page);
});

test("an empty year says so kindly and leads to a first scan", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 5, 10, 12) });
  await page.goto("/mon-annee");
  await expect(page.getByRole("heading", { level: 1, name: /Mon année/ })).toBeVisible();
  await expect(page.getByTestId("year-empty")).toContainText("commence ici");
  await page.getByRole("link", { name: "Faire mon premier scan" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("in January, an empty year just ended says so, and leads to the new year", async ({ page }) => {
  await page.clock.install({ time: new Date(2027, 0, 15, 12) });
  await page.goto("/mon-annee");
  await expect(page.getByTestId("year-empty")).toContainText("Rien de noté en 2026");
  await expect(page.getByTestId("year-empty")).not.toContainText("commence ici");
  await expect(page.getByRole("link", { name: "Commencer 2027" })).toBeVisible();
});

test("a scan shows in the review, and the picture can be made", async ({ page }) => {
  // The scan must fall in the year reviewed: a fixed day, whatever day the test runs.
  await page.clock.install({ time: new Date(2026, 5, 10, 12) });
  // No share sheet (a phone would open it): the picture is downloaded, as on a computer.
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { value: undefined }));
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("tests/e2e/fixtures/apple.jpg");
  await expect(page).toHaveURL(/\/result\?id=/, { timeout: 20_000 });

  await page.goto("/mon-annee");
  await expect(page.getByTestId("year-lines")).toContainText("Tu as scanné 1 chose.");
  // Without "Mes dépenses", no spending part and no switch for the amounts.
  await expect(page.getByTestId("year-lines")).not.toContainText("dépensé");
  await expect(page.getByRole("switch", { name: "Montrer les montants" })).toHaveCount(0);

  const download = page.waitForEvent("download");
  await page.getByTestId("year-share").click();
  expect((await download).suggestedFilename()).toMatch(/^Mon-annee-\d{4}\.png$/);
});

test("the home banner shows in December and closes for good", async ({ page }) => {
  await openYearBanner(page, [2026, 2027]);
  await page.clock.install({ time: new Date(2026, 11, 5, 12) });
  await page.goto("/");
  const banner = page.getByTestId("year-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Ton année 2026");
  await page.getByTestId("year-banner-close").click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test("the banner opens the review, and January still reviews the year just ended", async ({ page }) => {
  await openYearBanner(page, [2026, 2027]);
  await page.clock.install({ time: new Date(2027, 0, 15, 12) });
  await page.goto("/");
  await page.getByTestId("year-banner").getByRole("link").click();
  // The page's code is fetched on the first visit: a little longer than the default.
  await expect(page).toHaveURL(/\/mon-annee/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("2026");
});

test("no banner outside the season, and the side menu has the entry", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 5, 10, 12) });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Mon année" })).toBeVisible();
  await expect(page.getByTestId("year-banner")).toHaveCount(0);
});
