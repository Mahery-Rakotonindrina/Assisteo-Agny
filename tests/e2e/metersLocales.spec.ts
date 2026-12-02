import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./helpers";

// "Mes compteurs" in English and Malagasy, at the biggest text and 320 px:
// no raw key, no {placeholder}, nothing wider than the screen, and the Lite
// label of the reminder leads to /plans on the free plan.

test.skip(({ isMobile }) => !isMobile, "Read on a phone.");

const daysAgo = (back: number) => {
  const date = new Date(Date.now() - back * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

async function addReading(page: Page, value: string, back: number) {
  const form = page.getByTestId("reading-form");
  await form.getByTestId("reading-value").fill(value);
  await form.getByTestId("reading-day").fill(daysAgo(back));
  await form.getByTestId("reading-save").click();
  await expect(form).toBeHidden();
}

for (const locale of ["en", "mg"] as const) {
  test(`meters in ${locale}, biggest text, 320 px`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await prepare(page);
    if (locale === "mg") {
      await page.route("**/api/plan", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), plan: "unlimited", features: undefined } });
      });
    }
    await page.addInitScript((lang) => {
      localStorage.setItem("CapacitorStorage.settings.v1", JSON.stringify({ locale: lang, theme: "dark", notifyOnResult: false, haptics: true, onboardingDone: true, textSize: "xlarge", updatedAt: 0 }));
    }, locale);
    await page.goto("/papers?tab=meters");
    await page.getByTestId("meter-new").click();
    const form = page.getByTestId("meter-form");
    await form.getByTestId("meter-name").fill("Maison");
    await form.getByTestId("meter-price").fill("750");
    if (locale === "en") await expect(form.getByRole("link").first()).toHaveAttribute("href", /\/plans/);
    await form.getByTestId("meter-save").click();
    await addReading(page, "11880", 60);
    const card = page.getByTestId("meter-card");
    await card.getByTestId("meter-read").click();
    await addReading(page, "12030", 30);
    await card.getByTestId("meter-read").click();
    await addReading(page, "12000", 0);
    await card.locator("summary").click();
    const body = (await page.locator("main, body").first().innerText()).replace(/\s+/g, " ");
    expect(body).not.toMatch(/\{\w+\}/);
    expect(body).not.toMatch(/\b(meters|reading)\.[a-zA-Z.]+/);
    expect(body).not.toContain("undefined");
    expect(body).not.toContain("NaN");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide).toBeLessThanOrEqual(1);
    if (locale === "en") expect(body).toMatch(/kWh/);
    await page.screenshot({ path: `${process.env.TEMP}/assisteo/meters-${locale}.png` });
    console.log(locale, body.slice(0, 700));
  });
}
