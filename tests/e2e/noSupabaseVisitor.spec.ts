import { expect, test } from "@playwright/test";
import { prepare } from "./helpers";

// A visitor without an account never downloads supabase-js (a lazy chunk) nor
// calls Supabase Auth: a regression would weigh on every first opening.

test.describe.configure({ timeout: 120_000 });

for (const path of ["/", "/history", "/lists", "/settings"]) {
  test(`visitor on ${path}: no supabase-js chunk, no /auth/v1 call`, async ({ page }) => {
    await prepare(page);
    const seen: string[] = [];
    const chunks: Promise<void>[] = [];
    page.on("request", (request) => seen.push(request.url()));
    page.on("response", (response) => {
      if (!/\/_next\/static\/.*\.js/.test(response.url())) return;
      chunks.push(
        response.text().then(
          (body) => {
            if (body.includes("GoTrueClient")) seen.push(`CHUNK WITH GoTrueClient: ${response.url()}`);
          },
          () => undefined,
        ),
      );
    });
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    await Promise.all(chunks);
    expect(seen.filter((url) => /\/auth\/v1|GoTrueClient|supabase\.co/.test(url))).toEqual([]);
  });
}

test("a visitor offline: « Recevoir un code » says there is no connection, and the button comes back", async ({ page, isMobile }) => {
  test.skip(!isMobile, "On a computer, the sidebar has the account.");
  await prepare(page);
  // The lazy supabase-js chunk can't come, as on a phone offline that never signed in.
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes("GoTrueClient")) return route.abort("internetdisconnected");
    return route.fulfill({ response, body });
  });
  await page.goto("/settings");
  const signedOut = await page
    .getByText("Tu n’es pas connecté")
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!signedOut, "Accounts are not configured in this build.");
  await page.goto("/");
  await page.getByRole("button", { name: "Se connecter" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByPlaceholder(/@/).fill("anna@example.com");
  const send = sheet.getByRole("button", { name: "Recevoir un code" });
  await send.click();
  await expect(sheet.getByText("Pas de connexion. Vérifie ton réseau.")).toBeVisible();
  await expect(send).toBeEnabled();
});
