import { expect, test, type Page } from "@playwright/test";
import { mockTillReceipt } from "@/lib/ai/mock";
import { prepare } from "./helpers";

// "Historique des prix" (/prix): the products bought, from the lines of the
// till receipts scanned; the last price, per kilo, the lowest and the highest,
// the change over time; the comparison between shops from Lite; the way in
// from the lists and from the search.

type Line = { product: string; quantity: number; unit: string; total: number };
const line = (product: string, quantity: number, unit: string, total: number): Line => ({ product, quantity, unit, total });

function receiptEntry(id: string, date: string, merchant: string, items: Line[]) {
  const analysis = mockTillReceipt("fr");
  return {
    id,
    createdAt: new Date(`${date}T10:00:00`).getTime(),
    mode: "auto",
    thumbnail: "data:image/jpeg;base64,/9j/4AAQ",
    preview: "",
    analysis: { ...analysis, document: { ...analysis.document!, receipt: { ...analysis.document!.receipt!, date, merchant, items } } },
  };
}

/** Writes records straight into a store of the app (IndexedDB, keyed by id). */
async function seed(page: Page, name: string, store: string, records: object[]) {
  await page.evaluate(
    async ({ name, store, records }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => request.result.createObjectStore(store);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction(store, "readwrite");
          for (const record of records as Array<{ id: string }>) tx.objectStore(store).put(record, record.id);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { name, store, records },
  );
}

async function pretendPlan(page: Page, plan: string) {
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), plan, features: undefined } });
  });
}

/** Rice at 4 000 Ar a kilo in May at Jumbo, 4 480 in August at Score; oil once. */
async function seedReceipts(page: Page) {
  await page.goto("/");
  await seed(page, "pocket-assistant", "history", [
    receiptEntry("r1", "2026-05-10", "Jumbo", [line("riz", 5, "kg", 20_000), line("huile", 1, "L", 12_000)]),
    receiptEntry("r2", "2026-08-10", "Score", [line("riz", 5, "kg", 22_400)]),
  ]);
}

test.beforeEach(async ({ page }) => {
  await prepare(page);
});

test("no receipt, no price yet, and a way to start", async ({ page }) => {
  await page.goto("/prix");
  await expect(page.getByRole("heading", { level: 1, name: "Historique des prix" })).toBeVisible();
  await expect(page.getByText("Pas encore de prix")).toBeVisible();
  await expect(page.getByRole("link", { name: "Mes listes" })).toBeVisible();
});

test("the products, a search, and one product's history", async ({ page }) => {
  await seedReceipts(page);
  await page.goto("/prix");
  const products = page.getByTestId("price-products");
  await expect(products.getByRole("link")).toHaveCount(2);
  await page.getByLabel("Chercher un produit").fill("HUILES");
  await expect(products.getByRole("link")).toHaveCount(1);
  await expect(products).toContainText("Huile");
  await page.getByLabel("Chercher un produit").fill("café");
  await expect(page.getByText("Aucun produit ne correspond.")).toBeVisible();
  await page.getByLabel("Chercher un produit").fill("riz");
  await products.getByRole("link", { name: /Riz/ }).click();

  await expect(page).toHaveURL(/\/prix\?product=/);
  await expect(page.getByTestId("price-last")).toHaveText(/4\s?480\sAr/);
  await expect(page.getByTestId("price-per-base")).toContainText("le kilo");
  await expect(page.getByTestId("price-evolution")).toHaveText(/\+12\s%\sen\s3\smois/);
  await expect(page.getByTestId("price-lowest")).toHaveText(/4\s?000\sAr/);
  await expect(page.getByTestId("price-highest")).toHaveText(/4\s?480\sAr/);
  await expect(page.getByTestId("price-curve")).toBeVisible();
  await page.getByRole("link", { name: "Tous les produits" }).click();
  await expect(products).toBeVisible();
});

test("the comparison between shops starts with Lite", async ({ page }) => {
  await seedReceipts(page);
  await page.goto("/prix?product=riz");
  // Free: the label of the plan that has it, leading to the offers.
  await expect(page.getByTestId("price-detail")).toBeVisible();
  await expect(page.getByRole("link", { name: /offres/i }).first()).toHaveAttribute("href", "/plans");
  await expect(page.getByTestId("price-cheapest")).toHaveCount(0);

  await pretendPlan(page, "lite");
  await page.reload();
  await expect(page.getByTestId("price-cheapest")).toContainText("Moins cher chez Jumbo");
});

test("the lists and the search lead to the history", async ({ page }) => {
  await seedReceipts(page);
  await page.goto("/lists");
  await page.getByTestId("prices-link").click();
  await expect(page).toHaveURL(/\/prix$/);

  await page.goto("/recherche");
  await page.getByRole("searchbox").fill("huile");
  await page.getByRole("link", { name: /Huile/ }).first().click();
  await expect(page).toHaveURL(/\/prix\?product=/);
  await expect(page.getByTestId("price-last")).toHaveText(/12\s?000\sAr/);
});
