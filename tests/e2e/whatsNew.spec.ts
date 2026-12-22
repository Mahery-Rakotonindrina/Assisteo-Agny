import { expect, test, type Page } from "@playwright/test";
import { mockReceipt } from "../../lib/ai/mock";
import { WHATS_NEW_STORAGE_KEY } from "../../services/whatsNewSeen";
import { prepare } from "./helpers";

// "Nouveautés" on the home screen: shown once to someone who already used the
// app (three at most, "Tout voir" for the rest on /decouvrir), never to a
// newcomer, closed for good by "C'est vu" or by opening a line.

/** A scan already in the history: this person used the app before. */
async function seedScan(page: Page) {
  await page.evaluate(async (analysis) => {
    const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    const entry = { id: "old-scan", createdAt: Date.now(), mode: "auto", thumbnail: pixel, preview: pixel, analysis, meta: { model: "demo", demo: true, durationMs: 1 } };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pocket-assistant");
      request.onupgradeneeded = () => request.result.createObjectStore("history");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("history", "readwrite");
        tx.objectStore("history").put(entry, entry.id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, mockReceipt("fr"));
}

/** Forgets what was seen (prepare() marked it all seen, once per test): as after an update. */
async function forgetSeen(page: Page) {
  await page.evaluate((key) => localStorage.removeItem(key), WHATS_NEW_STORAGE_KEY);
}

/**
 * A returning user who has not seen the news yet, on the home screen.
 * The seen list is forgotten only once the page shows the scan: a page that still thinks the
 * history is empty re-reads the (just emptied) list on its next render, takes the person for a
 * newcomer and marks everything seen again, before the reload.
 */
async function returningUser(page: Page) {
  await page.goto("/");
  // The app has opened its database and read the (empty) history: seeding before that races with it on a slow machine.
  await expect(page.getByRole("heading", { name: "Exemples" })).toBeVisible();
  await seedScan(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Récents" })).toBeVisible();
  await forgetSeen(page);
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await prepare(page);
});

test("a returning user sees three news, and “C'est vu” closes them for good", async ({ page }) => {
  await returningUser(page);
  const card = page.getByTestId("whats-new");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Nouveautés" })).toBeVisible();
  await expect(card.getByTestId("whats-new-line")).toHaveCount(3);
  await expect(card.getByTestId("whats-new-all")).toBeVisible();

  await card.getByTestId("whats-new-seen").click();
  await expect(card).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Récents" })).toBeVisible();
  await expect(page.getByTestId("whats-new")).toBeHidden();
});

test("a line leads to its screen and marks everything seen", async ({ page }) => {
  await returningUser(page);
  const line = page.getByTestId("whats-new-line").first();
  const href = await line.getAttribute("href");
  expect(href).toMatch(/^\//);
  await line.click();
  await expect(page).toHaveURL(new RegExp(`${href!.replace(/[?]/g, "\\?")}$`));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Récents" })).toBeVisible();
  await expect(page.getByTestId("whats-new")).toBeHidden();
});

test("“Tout voir” leads to the news on the Discover page", async ({ page }) => {
  await returningUser(page);
  await page.getByTestId("whats-new-all").click();
  await expect(page).toHaveURL(/\/decouvrir#nouveautes$/);
  const list = page.getByTestId("whats-new-list");
  await expect(list).toBeVisible();
  expect(await list.getByTestId("whats-new-line").count()).toBeGreaterThan(3);
});

test("a newcomer never sees the card: everything is marked seen", async ({ page }) => {
  await page.goto("/");
  await forgetSeen(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Exemples" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), WHATS_NEW_STORAGE_KEY)).not.toBeNull();
  await expect(page.getByTestId("whats-new")).toBeHidden();

  // A first scan later on does not bring the news back.
  await seedScan(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Récents" })).toBeVisible();
  await expect(page.getByTestId("whats-new")).toBeHidden();
});

test("a feature switched off for everyone leaves the card; the others fill in", async ({ page }) => {
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, featureFrom: { ...json.featureFrom, expenses: null } } });
  });
  await returningUser(page);
  await expect(page.getByTestId("whats-new")).toBeVisible();
  const ids = await page.getByTestId("whats-new-line").evaluateAll((lines) => lines.map((line) => line.getAttribute("data-id")));
  // Whatever arrives next: still three lines, never the one switched off.
  expect(ids).toHaveLength(3);
  expect(ids).not.toContain("expenses-lite");
  // Not shown on "Tout voir" either.
  await page.getByTestId("whats-new-all").click();
  await expect(page.getByTestId("whats-new-list")).toBeVisible();
  await expect(page.getByTestId("whats-new-list").locator('[data-id="expenses-lite"]')).toHaveCount(0);
});

test("Expenses and Loans carry their plan label on a free account", async ({ page }) => {
  await returningUser(page);
  // On "Tout voir", which lists every entry: the card only keeps the 3 newest, and new ones keep arriving.
  await page.getByTestId("whats-new-all").click();
  const list = page.getByTestId("whats-new-list");
  await expect(list.locator('[data-id="expenses-lite"] [data-plan="lite"]')).toContainText("Lite");
  await expect(list.locator('[data-id="loans-premium"] [data-plan="premium"]')).toContainText("Premium");
  // The badge, not the words: the list entry names Lite in its text, without a badge.
  await expect(list.locator('[data-id="list-prices"] [data-plan]')).toHaveCount(0);
});
