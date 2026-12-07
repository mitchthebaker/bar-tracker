import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { AUTH, flash, itemButton, recordSale, remaining } from "./helpers";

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

  const card = (page: Page, name: string) => page.locator(`form[data-item="${name}"]`);

  test("sets starting stock and the end-of-night count, and shows the variance", async ({ page }) => {
    await page.goto("/admin");
    const champagne = card(page, "Champagne");
    await champagne.getByLabel("Starting stock").fill("10");
    await champagne.getByLabel("End-of-night count").fill("9.5");
    await champagne.getByRole("button", { name: "Save" }).click();
    await expect(flash(page)).toHaveText("Saved Champagne");
    // No champagne sold yet: expected 10 bottles left, counted 9.5.
    await expect(card(page, "Champagne").locator(".item-stats")).toContainText("Expected left10 bottles");
    await expect(card(page, "Champagne").locator(".item-stats")).toContainText("Variance-0.5");
  });

  test("adds a new item that cashiers can sell immediately", async ({ page, browser }) => {
    await page.goto("/admin");
    const form = card(page, "new");
    await form.getByLabel("Name").fill("Pretzels");
    await form.getByLabel("Category").selectOption("snack");
    await form.getByLabel("Price ($)").fill("3.50");
    await form.getByLabel("Sold per").fill("bag");
    await form.getByLabel("Bought per").fill("bag");
    await form.getByLabel("Starting stock").fill("40");
    await form.getByRole("button", { name: "Add item" }).click();
    await expect(flash(page)).toHaveText("Saved Pretzels");

    const ctx = await browser.newContext({ storageState: AUTH.cashier });
    const cashier = await ctx.newPage();
    await cashier.goto("/");
    await expect(itemButton(cashier, "Pretzels")).toContainText("$3.50 / bag");
    expect(await remaining(cashier, "Pretzels")).toBe(40);
    await ctx.close();
  });

  test("deactivated items disappear from the cashier screen", async ({ page, browser }) => {
    await page.goto("/admin");
    await card(page, "Pretzels").getByLabel("Active (shown to cashiers)").uncheck();
    await card(page, "Pretzels").getByRole("button", { name: "Save" }).click();
    await expect(flash(page)).toHaveText("Saved Pretzels");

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
    const revenueBefore = await page.locator(".stat", { hasText: "Revenue" }).locator(".stat-value").innerText();
    const row = page.locator(".sales tbody tr", { hasText: "2 × Champagne" }).first();
    await expect(row).toContainText("Sam");
    await expect(row).toContainText("$18.00");
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Void" }).click();
    await expect(flash(page)).toHaveText("Sale voided");
    await expect(page.locator(".sales tbody tr", { hasText: "2 × Champagne" }).first()).toContainText("Voided by Admin (admin)");
    const revenueAfter = await page.locator(".stat", { hasText: "Revenue" }).locator(".stat-value").innerText();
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
    expect(xlsx.suggestedFilename()).toMatch(/^gala-bar-export-\d{4}-\d{2}-\d{2}\.xlsx$/);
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

  test("signs out", async ({ page }) => {
    await page.goto("/admin");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByLabel("Admin PIN")).toBeVisible();
  });
});
