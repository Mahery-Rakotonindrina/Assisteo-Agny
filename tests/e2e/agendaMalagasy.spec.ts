import { expect, test } from "@playwright/test";
import { prepare } from "./helpers";

// "À venir" in Malagasy: the day titles use Malagasy day and month names even
// when the browser does not know mg-MG (Edge desktop), never French ones.

test("agenda in Malagasy: day title in Malagasy, no French day or month", async ({ page }) => {
  await prepare(page);
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), plan: "unlimited", features: undefined } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("CapacitorStorage.settings.v1", JSON.stringify({ locale: "mg", theme: "dark", notifyOnResult: false, haptics: true, onboardingDone: true, updatedAt: 0 }));
  });
  await page.goto("/");
  await page.clock.setFixedTime(new Date(2026, 11, 9, 10, 0, 0)); // Wednesday 9 December 2026
  await page.locator('input[type="file"]').setInputFiles("tests/e2e/fixtures/apple.jpg");
  await expect(page).toHaveURL(/\/result\?id=/, { timeout: 20_000 });
  const id = new URL(page.url()).searchParams.get("id")!;
  await page.goto("/history");
  await expect(page.locator('a[href*="/result?id="]')).toHaveCount(1);
  await page.evaluate(
    (key) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open("pocket-assistant");
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction("history", "readwrite").objectStore("history");
          const get = store.get(key);
          get.onsuccess = () => store.put({ ...get.result, reminderAt: new Date(2026, 11, 11, 12, 0, 0).getTime() }, key);
          store.transaction.oncomplete = () => done();
        };
      }),
    id,
  );
  await page.goto("/agenda");
  const section = page.locator("section[aria-label]").first();
  await expect(section).toBeVisible();
  // Malagasy is a plan feature: the page is French until /api/plan has answered, so wait for the Malagasy title.
  await expect(section).toHaveAttribute("aria-label", /Zoma/);
  const title = (await section.getAttribute("aria-label")) ?? "";
  expect(title).toMatch(/Desambra/);
  expect(title).not.toMatch(/vendredi|décembre|friday|december/i);
});
