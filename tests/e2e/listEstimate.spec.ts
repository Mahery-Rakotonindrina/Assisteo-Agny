import { expect, test, type Page } from "@playwright/test";
import { mockTillReceipt } from "@/lib/ai/mock";
import { prepare } from "./helpers";

// "Combien va coûter ma liste": each open article of a shopping list shows an estimated price from the
// till receipts; a total line; the cheapest shop from Lite (a lock below).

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

async function seed(page: Page, records: object[]) {
  await page.evaluate(
    async (records) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("pocket-assistant");
        request.onupgradeneeded = () => request.result.createObjectStore("history");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("history", "readwrite");
          for (const record of records as Array<{ id: string }>) tx.objectStore("history").put(record, record.id);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    records,
  );
}

async function pretendPlan(page: Page, plan: string) {
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), plan, features: undefined } });
  });
}

async function openList(page: Page, plan: string) {
  await pretendPlan(page, plan);
  await page.goto("/");
  await seed(page, [
    receiptEntry("r1", "2026-05-10", "Jumbo", [line("riz", 5, "kg", 20_000), line("huile", 1, "L", 12_000)]),
    receiptEntry("r2", "2026-08-10", "Score", [line("riz", 5, "kg", 22_400), line("huile", 1, "L", 11_500)]),
  ]);
  await page.goto("/lists");
  await page.getByRole("button", { name: "Nouvelle liste" }).click();
  await page.getByRole("textbox", { name: "Nom de la liste" }).fill("Courses");
  await page.getByRole("group", { name: "Type de liste" }).getByRole("button", { name: "Courses" }).click();
  await page.getByRole("button", { name: "Créer" }).click();
  const card = page.locator("article").filter({ hasText: "Courses" });
  const summary = card.locator("button[aria-expanded]").first();
  if ((await summary.getAttribute("aria-expanded")) === "false") await summary.click();
  for (const [text, qty] of [["Riz", "2 kg"], ["Huile", "1 L"], ["Savon de Marseille", ""]]) {
    await card.getByRole("textbox", { name: "Ajouter un élément" }).fill(text);
    await card.getByRole("textbox", { name: "Quantité", exact: true }).first().fill(qty);
    await card.getByRole("button", { name: "Ajouter l’élément" }).click();
    await expect(card.getByText(text, { exact: true })).toBeVisible();
  }
  return card;
}

test.beforeEach(async ({ page }) => {
  await prepare(page);
});

test("estimate per article, total, checked article left out; Lite lock on the free plan", async ({ page }) => {
  const card = await openList(page, "free");
  await expect(card.getByTestId("item-estimate")).toHaveCount(2);
  await expect(card.locator("li", { hasText: "Riz" }).getByTestId("item-estimate")).toContainText("≈");
  await expect(card.locator("li", { hasText: "Savon" }).getByTestId("item-estimate")).toHaveCount(0);
  await expect(card.getByTestId("list-estimate")).toContainText("pour 2 articles sur 3");
  await expect(card.getByTestId("list-estimate")).toContainText("1 article(s) sans prix connu");
  await expect(card.getByTestId("list-cheapest-shop")).toHaveCount(0);
  await expect(card.getByTestId("list-estimate").getByText("Lite").first()).toBeVisible();
  // Checking the oil takes it out of the estimate.
  await card.getByRole("checkbox", { name: "Huile" }).click();
  await expect(card.getByTestId("item-estimate")).toHaveCount(1);
  await expect(card.getByTestId("list-estimate")).toContainText("pour 1 articles sur 2");
});

test("Lite: the cheapest shop line", async ({ page }) => {
  const card = await openList(page, "lite");
  await expect(card.getByTestId("list-cheapest-shop")).toContainText("Le moins cher : Jumbo");
});
