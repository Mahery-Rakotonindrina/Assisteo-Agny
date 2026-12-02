import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./helpers";

// "Mes colis": three groups by status, and the update from a screenshot of the
// forwarder's tracking page (demo: the list of 4 parcels, then one's detail).

test.skip(({ isMobile }) => !isMobile, "The phone's layout.");

/** One parcel already followed: its number written with spaces, a client and a price typed by hand. */
async function followOne(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    const now = Date.now();
    const info = { platform: "Pinduoduo", orderNumber: null, trackingNumber: "7734 4529 4766 417", carrier: null, status: "in_transit", statusLabel: "En transit", lastEvent: null, items: [], total: null, seller: null, orderedAt: null, shippedAt: null, estimatedDelivery: null, destinationCity: null, shippingMode: null };
    const parcel = { id: "helmet", title: "Casque moto", client: "Rakoto", priceMga: 50000, info, scanIds: [], timeline: [], createdAt: now, updatedAt: now };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("assisteo-parcels");
      request.onupgradeneeded = () => request.result.createObjectStore("parcels");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("parcels", "readwrite");
        tx.objectStore("parcels").put(parcel, parcel.id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

/** Opens the forwarder sheet and gives it the test photo (the web camera plugin's file chooser). */
async function readPage(page: Page) {
  await page.getByTestId("forwarder-open").click();
  const sheet = page.getByTestId("forwarder-sheet");
  await expect(sheet.getByText("La lecture de la page compte 1 scan.")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await sheet.getByRole("button", { name: "Choisir une capture" }).click();
  await (await chooser).setFiles("tests/e2e/fixtures/apple.jpg");
  return sheet;
}

test("a forwarder's list then a parcel's detail update Mes colis, by status group", async ({ page }) => {
  await prepare(page);
  // Premium: several parcels at once, no limit of parcels (the demo answers free).
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, plan: "premium", features: undefined, limits: { ...json.limits, parcels: 0 } } });
  });
  await followOne(page);
  await page.goto("/parcels");
  await expect(page.getByTestId("parcel-group-ongoing")).toContainText("Casque moto");

  // The list: the parcel followed is found by its number, the 3 others offered as new.
  let sheet = await readPage(page);
  await expect(sheet.getByTestId("forwarder-updates")).toContainText("Casque moto");
  const fresh = sheet.getByTestId("forwarder-new").getByRole("checkbox");
  await expect(fresh).toHaveCount(3);
  await expect(fresh.first()).toBeChecked();
  await expect(sheet.getByTestId("forwarder-locked")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Mettre à jour mes colis" }).click();
  await expect(page.getByText("1 colis mis à jour, 3 nouveau(x)")).toBeVisible();
  await expect(sheet).toBeHidden();

  // Three groups: the air parcel is ready to pick up.
  await expect(page.getByTestId("parcel-group-pickup")).toContainText("Colis SF1477889900112");
  await expect(page.getByTestId("parcel-group-ongoing").locator("article")).toHaveCount(3);
  await expect(page.getByTestId("parcel-group-delivered")).toHaveCount(0);
  const helmet = page.locator("article").filter({ hasText: "Casque moto" });
  await expect(helmet.getByTestId("parcel-transport")).toHaveText("TC 10-10-26");

  // The status filter combines with sea or air.
  const groups = page.getByTestId("parcel-group-filter");
  await groups.getByRole("button", { name: /À retirer/ }).click();
  await expect(page.locator("article")).toHaveCount(1);
  await page.getByRole("group", { name: "Mode d’envoi" }).getByRole("button", { name: /Maritime/ }).click();
  await expect(page.getByText("Aucun colis ne correspond")).toBeVisible();
  await groups.getByRole("button", { name: /En cours/ }).click();
  await expect(page.locator("article")).toHaveCount(3);
  await groups.getByRole("button", { name: "Tous les statuts" }).click();

  // The detail: weight, volume, mark and dated steps, never over what was typed.
  sheet = await readPage(page);
  await expect(sheet.getByTestId("forwarder-updates")).toContainText("Casque moto");
  await expect(sheet.getByTestId("forwarder-new")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Mettre à jour mes colis" }).click();
  await expect(page.getByText("1 colis mis à jour")).toBeVisible();
  await helmet.getByRole("button", { name: /Casque moto/ }).click();
  await expect(helmet.getByTestId("parcel-forwarder")).toContainText("Transport TC 10-10-26 · 2,8 kg · 0,05 m³ · Qté 1 · Marque MAHERY · CHINA → MADAGASCAR");
  await expect(helmet).toContainText("Rakoto");
  // The estimate, in the costs, under its own name.
  await expect(helmet.getByRole("textbox", { name: "Nom du frais" })).toHaveValue("Estimation du transitaire");
  await expect(helmet).toContainText("50 000 Ar + 88 652 Ar de frais");
  await expect(helmet.getByText("D’après la page du transitaire")).toHaveCount(2);
});

test("free: only the first parcel of a forwarder's list, with the Premium label", async ({ page }) => {
  await prepare(page);
  await page.goto("/parcels");
  const sheet = await readPage(page);
  await expect(sheet.getByTestId("forwarder-new").getByRole("checkbox")).toHaveCount(1);
  await expect(sheet.getByTestId("forwarder-locked")).toHaveAttribute("href", "/plans");
  await expect(sheet.getByTestId("forwarder-locked")).toContainText("Premium");
  await sheet.getByRole("button", { name: "Mettre à jour mes colis" }).click();
  await expect(page.getByText("1 nouveau(x)")).toBeVisible();
  await expect(page.getByTestId("parcel-group-ongoing")).toContainText("Colis 773445294766417");
});
