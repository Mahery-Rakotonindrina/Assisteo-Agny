import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./helpers";

// Garde-fou : un composant `motion.` hors `m.` casse LazyMotion strict.
function watch(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && /LazyMotion|motion component/i.test(msg.text())) errors.push(msg.text());
  });
  return errors;
}

async function pretendUnlimited(page: Page) {
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), plan: "unlimited", features: undefined } });
  });
}

test("key screens render without page or LazyMotion errors", async ({ page }) => {
  const errors = watch(page);
  for (const path of ["/", "/history", "/parcels", "/settings", "/agenda"]) {
    await page.goto(path);
    await page.waitForTimeout(1500);
  }
  expect(errors).toEqual([]);
});

test("expenses, health and admin render without LazyMotion errors", async ({ page }) => {
  const errors = watch(page);
  await prepare(page);
  await pretendUnlimited(page);
  for (const path of ["/expenses", "/sante", "/admin"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
  }
  expect(errors).toEqual([]);
});

// An `m.` rendered outside <LazyMotion> never gets the features and stays at its `initial`
// (opacity 0) while toBeVisible still passes: check the computed opacity.
test("a toast and a sheet finish their entry animation (opacity 1)", async ({ page }) => {
  const errors = watch(page);
  await prepare(page);
  await pretendUnlimited(page);
  await page.goto("/pockets");
  const setup = page.getByRole("form", { name: "Où est ton argent ?" });
  await setup.getByLabel(/^Espèces : combien/).fill("45000");
  await setup.getByRole("button", { name: "Enregistrer" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Tes poches sont prêtes" });
  await expect(toast).toHaveCSS("opacity", "1");

  await page.goto("/expenses");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Ajouter une dépense" }).click();
  await expect(page.getByRole("dialog")).toHaveCSS("opacity", "1");
  expect(errors).toEqual([]);
});

test.describe("scan result", () => {
  test.skip(({ isMobile }) => isMobile, "The desktop drop zone exposes a plain file input.");

  test("result tabs and history swipe work without errors", async ({ page }) => {
    const errors = watch(page);
    await prepare(page);
    await page.goto("/");
    await page.locator('input[type="file"]').setInputFiles("tests/e2e/fixtures/apple.jpg");
    await expect(page).toHaveURL(/\/result\?id=/, { timeout: 20_000 });
    for (const tab of await page.getByRole("tab").all()) {
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
    expect(errors).toEqual([]);
  });
});

test("history row: dragging left reveals the delete action, then deletes", async ({ page }) => {
  test.skip(!test.info().project.name.includes("mobile"), "rows are swipeable on mobile only (desktop shows tiles)");
  const errors = watch(page);
  await prepare(page);
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("tests/e2e/fixtures/apple.jpg");
  await expect(page).toHaveURL(/\/result\?id=/, { timeout: 20_000 });
  await page.goto("/history");
  await page.waitForLoadState("networkidle");
  const link = page.locator('a[href*="/result?id="]').first();
  await expect(link).toBeVisible();
  const box = (await link.boundingBox())!;
  const y = box.y + box.height / 2;
  const startX = box.x + box.width - 20;
  const reveal = page.locator('[aria-hidden="true"]').filter({ has: page.locator("svg.lucide-trash-2") }).first();
  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(startX - 40, y, { steps: 5 });
  await page.mouse.move(startX - 80, y, { steps: 5 });
  await expect(async () => {
    expect(Number(await reveal.evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.1);
  }).toPass();
  await page.mouse.move(startX - 200, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('a[href*="/result?id="]')).toHaveCount(0, { timeout: 5000 });
  expect(errors).toEqual([]);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("a sheet opens and closes fast and without errors", async ({ page }) => {
    const errors = watch(page);
    await prepare(page);
    await pretendUnlimited(page);
    await page.goto("/expenses");
    await page.waitForLoadState("networkidle");
    const started = Date.now();
    await page.getByRole("button", { name: "Ajouter une dépense" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible({ timeout: 3000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: process.env.TEMP + "/assisteo/sheet.png" });
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden({ timeout: 3000 });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(errors).toEqual([]);
  });
});

test("tab bar after a tab change (screenshot)", async ({ page, isMobile }) => {
  test.skip(!isMobile, "tab bar is mobile");
  await prepare(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link").nth(1).click();
  await page.waitForTimeout(1800);
  await page.screenshot({ path: process.env.TEMP + "/assisteo/tabbar.png" });
});
