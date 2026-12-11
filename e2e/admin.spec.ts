import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { AUTH, flash, itemButton, openItem, openTab, recordSale, remaining } from "./helpers";

test("rejects a wrong admin PIN", async ({ page }) => {
  await page.goto("/admin");
  await page.getByLabel("Admin PIN").fill("2468"); // the event PIN is not the admin PIN
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Incorrect admin PIN");
});

test("cashier cookies do not open the admin page", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: AUTH.cashier });
  const page = await ctx.newPage();
  await page.goto("/admin");
  await expect(page.getByLabel("Admin PIN")).toBeVisible();
  await ctx.close();
});

test.describe("organizer tools", () => {
  test.use({ storageState: AUTH.admin });

  test("sets starting stock and the end-of-night count, and shows the variance", async ({ page }) => {
    await page.goto("/admin");
    await openTab(page, "Inventory");
    // Items start collapsed.
    await expect(page.locator('[data-item="Champagne"]').getByLabel("Starting stock")).toBeHidden();
    const champagne = await openItem(page, "Champagne");
    await champagne.getByLabel("Starting stock").fill("10");
    await champagne.getByLabel("End-of-night count").fill("9.5");
    await champagne.getByRole("button", { name: "Save" }).click();
    await expect(flash(page)).toHaveText("Saved Champagne");
    // No champagne sold yet: expected 10 bottles left, counted 9.5.
    await expect(champagne.getByTestId("item-stats")).toContainText("Expected left10 bottles");
    await expect(champagne.getByTestId("item-stats")).toContainText("Variance-0.5");
    // The saved item stays open with the saved values.
    await expect(champagne.getByLabel("End-of-night count")).toHaveValue("9.5");
  });

  test("adds a new item that cashiers can sell immediately", async ({ page, browser }) => {
    await page.goto("/admin");
    const form = await openItem(page, "new");
    await form.getByLabel("Name").fill("Pretzels");
    await form.getByLabel("Category").selectOption("snack");
    await form.getByLabel("Price ($)").fill("3.50");
    await form.getByLabel("Sold per").fill("bag");
    await form.getByLabel("Bought per").fill("bag");
    await form.getByLabel("Starting stock").fill("40");
    await form.getByRole("button", { name: "Add item" }).click();
    await expect(flash(page)).toHaveText("Saved Pretzels");
    await expect(form.getByLabel("Name")).toHaveValue("");
    await expect(page.locator('[data-item="Pretzels"]')).toContainText("40 bags left");

    const ctx = await browser.newContext({ storageState: AUTH.cashier });
    const cashier = await ctx.newPage();
    await cashier.goto("/");
    await expect(itemButton(cashier, "Pretzels")).toContainText("$3.50 / bag");
    expect(await remaining(cashier, "Pretzels")).toBe(40);
    await ctx.close();
  });

  test("deactivated items disappear from the cashier screen", async ({ page, browser }) => {
    await page.goto("/admin");
    const pretzels = await openItem(page, "Pretzels");
    await pretzels.getByLabel("Active (shown to cashiers)").uncheck();
    await pretzels.getByRole("button", { name: "Save" }).click();
    await expect(flash(page)).toHaveText("Saved Pretzels");
    await expect(pretzels).toContainText("Hidden");

    const ctx = await browser.newContext({ storageState: AUTH.cashier });
    const cashier = await ctx.newPage();
    await cashier.goto("/");
    await expect(itemButton(cashier, "Beer")).toBeVisible();
    await expect(itemButton(cashier, "Pretzels")).toHaveCount(0);
    await ctx.close();
  });

  test("sees cashier sales in the summary and can void them", async ({ page, browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.cashier });
    const cashier = await ctx.newPage();
    await cashier.goto("/");
    await recordSale(cashier, { Champagne: 2 });
    await ctx.close();

    await page.goto("/admin");
    const revenue = page.locator('[data-stat="Revenue"] [data-part=value]');
    const revenueBefore = await revenue.innerText();
    await openTab(page, "Sales");
    const row = page.getByRole("row").filter({ hasText: "2 × Champagne" }).first();
    await expect(row).toContainText("Sam");
    await expect(row).toContainText("$18.00");
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Void" }).click();
    await expect(flash(page)).toHaveText("Sale voided");
    await expect(row).toContainText("Voided by Admin (admin)");
    await openTab(page, "Overview");
    const revenueAfter = await revenue.innerText();
    const dollars = (s: string) => Number(s.replace(/[$,]/g, ""));
    expect(dollars(revenueBefore) - dollars(revenueAfter)).toBe(18);
  });

  test("exports an Excel workbook and CSVs that reconcile purchases against sales", async ({ page, browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.cashier });
    const cashier = await ctx.newPage();
    await cashier.goto("/");
    await recordSale(cashier, { Wine: 5 });
    await ctx.close();

    await page.goto("/admin");
    const [xlsx] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Download Excel (.xlsx)" }).click(),
    ]);
    expect(xlsx.suggestedFilename()).toMatch(/^bar-tracker-holiday-show-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const files = unzipSync(new Uint8Array(await readFile((await xlsx.path())!)));
    const workbook = strFromU8(files["xl/workbook.xml"]!);
    expect(workbook).toContain('name="Reconciliation"');
    expect(workbook).toContain('name="Sales"');
    expect(workbook).toContain('name="Line Items"');

    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Reconciliation CSV" }).click(),
    ]);
    const text = await readFile((await csv.path())!, "utf8");
    const header = text.split("\r\n")[0]!;
    expect(header).toContain("Purchased (purchase units)");
    expect(header).toContain("Variance (counted - expected)");
    const wineRow = text.split("\r\n").find((l) => l.startsWith("Wine,"))!;
    // Wine: 12 bottles bought, 5 glasses per bottle.
    expect(wineRow).toMatch(/^Wine,Bar,glass,bottle,5,8,12,/);
  });

  test("the category dropdown fits inside its field", async ({ page }) => {
    await page.goto("/admin");
    const form = await openItem(page, "new");
    const select = form.getByLabel("Category");
    const field = form.locator("fieldset").first();
    const [s, f] = await Promise.all([select.boundingBox(), field.boundingBox()]);
    expect(s!.x + s!.width).toBeLessThanOrEqual(f!.x + f!.width + 0.5);
    const arrow = select.locator("xpath=..").locator("[data-slot=native-select-icon]");
    const a = await arrow.boundingBox();
    expect(a!.x + a!.width).toBeLessThanOrEqual(s!.x + s!.width);
  });

  test("every tab fits a narrow phone, with row actions on screen", async ({ page }) => {
    // By now there are sales (some voided) and PINs (some revoked) from earlier specs.
    await page.setViewportSize({ width: 352, height: 800 });
    await page.goto("/admin");
    for (const tab of ["Overview", "Inventory", "Sales", "Access"]) {
      await openTab(page, tab);
      const [scroll, client] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(scroll, `${tab} tab is wider than the screen`).toBeLessThanOrEqual(client);
    }
    for (const [tab, action] of [
      ["Sales", "Void"],
      ["Access", "Revoke"],
    ] as const) {
      await openTab(page, tab);
      const box = await page.getByRole("button", { name: action }).first().boundingBox();
      expect(box!.x + box!.width, `${action} button is off screen`).toBeLessThanOrEqual(352);
    }
  });

  test("uploads a photo that cashiers see on the item, and removes it again", async ({ page, browser }) => {
    // A 1x1 PNG; the browser shrinks it to a JPEG before uploading.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    await page.goto("/admin");
    const champagne = await openItem(page, "Champagne");
    // Champagne starts with its automatic icon.
    await expect(champagne.locator("[data-part=icon]").first()).toHaveAttribute("data-icon", "wine");
    await champagne.getByLabel("Upload photo").setInputFiles({ name: "champagne.png", mimeType: "image/png", buffer: png });
    await expect(flash(page)).toHaveText("Saved the photo for Champagne");
    await expect(champagne.getByText("Replace photo")).toBeVisible();

    const ctx = await browser.newContext({ storageState: AUTH.cashier });
    const cashier = await ctx.newPage();
    await cashier.goto("/");
    const photo = itemButton(cashier, "Champagne").locator("img[data-part=photo]");
    await expect(photo).toBeVisible();
    // The image really loaded (served as a JPEG to a signed-in cashier).
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1);
    const res = await cashier.request.get((await photo.getAttribute("src"))!);
    expect(res.headers()["content-type"]).toBe("image/jpeg");
    // Items without a photo show their icon.
    await expect(itemButton(cashier, "Beer").locator("[data-part=icon]")).toHaveAttribute("data-icon", "beer");

    page.once("dialog", (d) => d.accept());
    await champagne.getByRole("button", { name: "Remove photo" }).click();
    await expect(flash(page)).toHaveText("Removed the photo for Champagne");
    await cashier.reload();
    await expect(itemButton(cashier, "Champagne").locator("[data-part=icon]")).toHaveAttribute("data-icon", "wine");
    await ctx.close();
  });

  test("signs out", async ({ page }) => {
    await page.goto("/admin");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByLabel("Admin PIN")).toBeVisible();
  });
});
