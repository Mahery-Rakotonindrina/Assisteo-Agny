import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./helpers";

// Currency converter sheet, opened from the home shortcut. /api/fx is always mocked.

const rates = { CNY: 600, USD: 4500, EUR: 5000 } as const;

async function mockFx(page: Page, mode: "ok" | "down" = "ok", updatedAt = new Date().toISOString()) {
  await page.route("**/api/fx*", async (route) => {
    if (mode === "down") return route.abort("failed");
    const from = new URL(route.request().url()).searchParams.get("from") as keyof typeof rates;
    await route.fulfill({ json: { from, to: "MGA", rate: rates[from], updatedAt, source: "ExchangeRate-API" } });
  });
}

async function start(page: Page, locale = "fr", theme = "light") {
  await prepare(page);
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

async function open(page: Page) {
  await page.goto("/");
  const sheet = page.getByTestId("currency-converter");
  await expect(async () => {
    await page.getByTestId("shortcut-converter").click();
    await expect(sheet).toBeVisible({ timeout: 1500 });
  }).toPass();
  return sheet;
}

test("converts both ways, swaps, and keeps the rate in localStorage", async ({ page }) => {
  await start(page);
  await mockFx(page);
  const sheet = await open(page);
  await sheet.getByTestId("converter-amount").fill("100");
  // CNY -> MGA by default: 100 x 600.
  await expect(sheet.getByTestId("converter-result")).toContainText(/60\s?000\s?Ar/);
  await sheet.getByTestId("converter-swap").click();
  await expect(sheet.getByTestId("converter-from")).toHaveValue("MGA");
  await expect(sheet.getByTestId("converter-result")).toContainText(/0[.,]17/);
  // The rate stays "1 CNY = 600 Ar" after the swap.
  await expect(sheet).toContainText(/1 CNY = 600 Ar/);
  // Foreign to foreign goes through the ariary: 100 USD -> EUR = 90.
  await sheet.getByTestId("converter-from").selectOption("USD");
  await sheet.getByTestId("converter-to").selectOption("EUR");
  await expect(sheet.getByTestId("converter-result")).toContainText(/^.*= 90([.,]00)? EUR/);
  // Picking the currency of the other side swaps the pair.
  await sheet.getByTestId("converter-from").selectOption("EUR");
  await expect(sheet.getByTestId("converter-to")).toHaveValue("USD");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("fx.rates") ?? "null"));
  expect(stored.CNY.rate).toBe(600);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("offline with a kept rate: last known rate", async ({ page }) => {
  await start(page);
  await mockFx(page, "down");
  const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
  await page.addInitScript((u) => localStorage.setItem("fx.rates", JSON.stringify({ CNY: { rate: 650, updatedAt: u }, USD: { rate: 4500, updatedAt: u }, EUR: { rate: 5000, updatedAt: u } })), old);
  const sheet = await open(page);
  await sheet.getByTestId("converter-amount").fill("10");
  await expect(sheet.getByTestId("converter-result")).toContainText(/6\s?500\s?Ar/);
  await expect(sheet).toContainText("dernier taux connu");
  // Offline, the old rate says both: last known, and several days old.
  await expect(sheet).toContainText("plusieurs jours");
});

test("no rate at all: a clear message, no result", async ({ page }) => {
  await start(page);
  await mockFx(page, "down");
  const sheet = await open(page);
  await sheet.getByTestId("converter-amount").fill("10");
  await expect(sheet).toContainText("Aucun taux pour le moment");
  await expect(sheet.getByTestId("converter-result").locator("strong")).toHaveCount(0);
});

for (const locale of ["fr", "en", "mg"]) {
  test(`shows no raw key in ${locale}`, async ({ page }) => {
    await start(page, locale, "dark");
    await mockFx(page);
    const sheet = await open(page);
    await sheet.getByTestId("converter-amount").fill("12,5");
    await expect(sheet.getByTestId("converter-result")).toContainText(/7\D?500/);
    const text = await sheet.innerText();
    expect(text).not.toMatch(/\bconverter\.\w+|\{[a-zA-Z]+\}/);
    await page.screenshot({ path: `${process.env.TEMP}/assisteo/shots/conv-${locale}-${test.info().project.name}.png` });
  });
}

test("the home shortcut is a full-width button before 'year', and can be hidden", async ({ page }) => {
  await start(page);
  await mockFx(page);
  await page.goto("/");
  const button = page.getByTestId("shortcut-converter");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  const sibling = await page.getByRole("navigation", { name: "Raccourcis" }).locator("a").first().boundingBox();
  expect(Math.abs(box!.width - sibling!.width)).toBeLessThan(4);
  await expect(async () => {
    await page.getByRole("button", { name: "Modifier les raccourcis" }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1500 });
  }).toPass();
  await page.getByRole("dialog").getByRole("switch", { name: /Convertisseur/ }).click();
  await page.keyboard.press("Escape");
  await expect(button).toBeHidden();
});

test("a rate older than 3 days, answered by the network, carries the stale warning", async ({ page }) => {
  await start(page);
  await mockFx(page, "ok", new Date(Date.now() - 5 * 86_400_000).toISOString());
  const sheet = await open(page);
  await sheet.getByTestId("converter-amount").fill("10");
  await expect(sheet).toContainText("plusieurs jours");
});
