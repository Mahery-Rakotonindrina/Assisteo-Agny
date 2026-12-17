import { expect, test, type Page } from "@playwright/test";
import { openYearBanner, prepare, setBackupReminder } from "./helpers";

// The home card for someone without an account: "Tes données ne sont que sur
// ce téléphone", after 30 days without a copy. The demo build has no accounts
// (the card is for a person who could create one): those tests skip there.

test.describe.configure({ timeout: 90_000 });

const NOW = new Date(2026, 5, 10, 12).getTime();
const DAY = 86_400_000;
const photo = `data:image/jpeg;base64,${"/9j/".padEnd(2000, "A")}`;
const scan = { id: "s1", createdAt: NOW - DAY, updatedAt: NOW - DAY, mode: "document", thumbnail: photo, preview: photo, analysis: { title: "Facture JIRAMA", summary: "" }, meta: { model: "demo", demo: true, durationMs: 1 } };

/** One scan on the device, written straight into the history store. */
async function seedScan(main: Page) {
  // Another page of the same context: the main page keeps its sessionStorage (the one-shot init scripts) for the home.
  const page = await main.context().newPage();
  await page.goto("/settings");
  await page.evaluate(
    (record) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("pocket-assistant");
        request.onupgradeneeded = () => request.result.createObjectStore("history");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("history", "readwrite");
          tx.objectStore("history").put(record, record.id);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    scan,
  );
  await page.close();
}

async function openHome(page: Page) {
  // Probed on another page, so the one-shot init scripts of this one are kept for the home.
  const probe = await page.context().newPage();
  await probe.goto("/settings");
  const accounts = await probe.getByText("Tu n’es pas connecté").waitFor({ timeout: 10_000 }).then(() => true).catch(() => false);
  await probe.close();
  test.skip(!accounts, "Accounts are not configured in this build.");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await prepare(page);
});

test("shows after 30 days without a copy, and \"Plus tard\" puts it off", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await setBackupReminder(page, { lastCopyAt: NOW - 40 * DAY });
  await seedScan(page);
  await openHome(page);
  const card = page.getByTestId("backup-reminder");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Tes données ne sont que sur ce téléphone");
  await expect(card.getByRole("button", { name: "Créer un compte" })).toBeVisible();

  await page.getByTestId("backup-reminder-later").click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("\"Créer un compte\" opens the sign-in", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await setBackupReminder(page, { lastCopyAt: NOW - 40 * DAY });
  await seedScan(page);
  await openHome(page);
  await page.getByTestId("backup-reminder-signup").click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the copy is the one of Réglages, and the card goes away after it", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await setBackupReminder(page, { lastCopyAt: NOW - 40 * DAY });
  await seedScan(page);
  await openHome(page);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("backup-reminder-download").click()]);
  expect(file.suggestedFilename()).toMatch(/^assisteo-mes-donnees-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(page.getByTestId("backup-reminder")).toHaveCount(0);
});

test("stays away with a recent copy", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await setBackupReminder(page, { lastCopyAt: NOW - 5 * DAY });
  await seedScan(page);
  await openHome(page);
  await expect(page.getByTestId("backup-reminder")).toHaveCount(0);
});

test("stays away when the device keeps nothing", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await setBackupReminder(page, { lastCopyAt: NOW - 40 * DAY });
  await openHome(page);
  await expect(page.getByTestId("backup-reminder")).toHaveCount(0);
});

test("alone only: the year banner is shown and the reminder is hidden", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 5, 12) });
  await openYearBanner(page, [2026, 2027]);
  await setBackupReminder(page, { lastCopyAt: new Date(2026, 5, 1).getTime() });
  await seedScan(page);
  await openHome(page);
  await expect(page.getByTestId("year-banner")).toBeVisible();
  await expect(page.getByTestId("backup-reminder")).toBeHidden();
});

test("Mon année and Nouveautés still show together", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 5, 12) });
  await openYearBanner(page, [2026, 2027]);
  // Nothing seen yet: the news shows.
  await page.addInitScript(() => localStorage.setItem("whatsNew.seen", "[]"));
  await seedScan(page);
  await openHome(page);
  await expect(page.getByTestId("year-banner")).toBeVisible();
  await expect(page.getByTestId("whats-new")).toBeVisible();
});

test("a copy made from Réglages makes the card go away", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { value: () => false }));
  await page.clock.install({ time: NOW });
  await setBackupReminder(page, { lastCopyAt: NOW - 40 * DAY });
  await seedScan(page);
  await openHome(page);
  await expect(page.getByTestId("backup-reminder")).toBeVisible();
  await page.goto("/settings");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("data-copy-start").click()]);
  expect(file.suggestedFilename()).toMatch(/\.zip$/);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByTestId("backup-reminder")).toHaveCount(0);
});
