import { expect, test, type Page } from "@playwright/test";
import { mockMeter } from "../../lib/ai/mock";
import { prepare } from "./helpers";

// "Mes compteurs" (Mes papiers → Compteurs), on a phone: a meter typed by
// hand with its readings, then a reading by photo (the demo meter served in
// place of the scan), the use, the estimate and, from Lite, the alert of a jump.

test.skip(({ isMobile }) => !isMobile, "Read on a phone, like at the meter.");

async function pretendPlan(page: Page, plan: string) {
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), plan, features: undefined } });
  });
}

/** The day `back` days ago, as a date input wants it. */
const daysAgo = (back: number) => {
  const date = new Date(Date.now() - back * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

async function addReading(page: Page, value: string, back: number, double = false) {
  const form = page.getByTestId("reading-form");
  await form.getByTestId("reading-value").fill(value);
  await form.getByTestId("reading-day").fill(daysAgo(back));
  // A double tap saves once.
  if (double) await form.getByTestId("reading-save").dblclick();
  else await form.getByTestId("reading-save").click();
  await expect(form).toBeHidden();
}

test("a meter read by hand then by photo: the use, the estimate and the alert of a jump (Lite)", async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  await prepare(page);
  await pretendPlan(page, "lite");
  await page.route("**/api/analyze", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), analysis: mockMeter("fr") } });
  });

  await page.goto("/papers?tab=meters");
  await expect(page.getByRole("heading", { name: "Suis ta consommation JIRAMA" })).toBeVisible();
  await page.getByTestId("meter-new").click();
  const form = page.getByTestId("meter-form");
  await form.getByTestId("meter-name").fill("Maison");
  await form.getByTestId("meter-price").fill("750");
  await form.getByTestId("meter-reminder").selectOption("5");
  await form.getByTestId("meter-save").click();

  // Straight on to its first reading, by hand: three months, 150 kWh each.
  await addReading(page, "11 880", 90);
  const card = page.getByTestId("meter-card");
  await expect(card).toContainText("Encore un relevé");
  await card.getByTestId("meter-read").click();
  await addReading(page, "12030", 60, true);
  await card.getByTestId("meter-read").click();
  await addReading(page, "12180", 30);
  await expect(card.getByTestId("meter-use")).toContainText("150 kWh en 30 jours");
  await expect(card.getByTestId("meter-use")).toContainText("5 kWh par jour");
  await expect(card.getByTestId("meter-estimate")).toHaveText(/^Facture estimée : environ 11\d\s\d{3} Ar par mois$/);
  await expect(card).toContainText("rappel le 5 du mois");
  await expect(card.getByTestId("meter-spike")).toHaveCount(0);

  // A photo of the meter: the index read, kept on that meter.
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("tests/e2e/fixtures/apple.jpg");
  await expect(page).toHaveURL(/\/result\?id=/, { timeout: 20_000 });
  const scan = page.getByTestId("meter-scan");
  await expect(scan).toContainText("12 480 kWh");
  await expect(scan.getByTestId("meter-scan-meter").locator("option:checked")).toHaveText("Maison");
  await expect(scan.getByTestId("meter-scan-value")).toHaveValue("12480");
  // A double tap keeps one reading (its id is drawn from the scan).
  await scan.getByTestId("meter-scan-save").dblclick();
  await expect(page.getByTestId("meter-scan-kept")).toBeVisible();

  // 300 kWh in a month instead of 150: the alert.
  await page.getByTestId("meter-scan-kept").getByRole("link", { name: "Voir" }).click();
  await expect(page).toHaveURL(/tab=meters/);
  await expect(card.getByTestId("meter-last")).toContainText("12 480 kWh");
  await expect(card.getByTestId("meter-spike")).toContainText(/% au-dessus de ta moyenne/);
  await expect(card.getByTestId("meter-chart")).toBeVisible();
  await card.locator("summary").click();
  await expect(card.getByTestId("meter-reading")).toHaveCount(4);
  await expect(card.getByTestId("meter-reading").first()).toContainText("Relevé en photo");
});

test("a reading that goes down is flagged; the alert and the reminder wait for Lite", async ({ page }) => {
  await prepare(page);
  await page.goto("/papers?tab=meters");
  await page.getByTestId("meter-new").click();
  const form = page.getByTestId("meter-form");
  await form.getByTestId("meter-utility").filter({ hasText: "Eau" }).click();
  await expect(form.getByTestId("meter-reminder")).toHaveCount(0);
  await expect(form).toContainText("à partir de Lite");
  await form.getByTestId("meter-save").click();

  await addReading(page, "331", 40);
  const card = page.getByTestId("meter-card");
  await expect(card).toContainText("Eau");
  await card.getByTestId("meter-read").click();
  await addReading(page, "313", 10);
  await card.getByTestId("meter-read").click();
  await addReading(page, "349", 0);
  // 18 m³ in 40 days: the misread skipped, no price so no estimate.
  await expect(card.getByTestId("meter-use")).toContainText("18 m³ en 40 jours");
  await expect(card).toContainText("Ajoute le prix du m³");
  await card.locator("summary").click();
  await expect(card.locator('[data-flag="backwards"]')).toContainText("L’index a baissé");
  await expect(page.getByTestId("meters")).toContainText("à partir de Lite");
});
