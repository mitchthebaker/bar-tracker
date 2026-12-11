import { expect, type Browser, type Page } from "@playwright/test";

export const PINS = { event: "2468", admin: "135790" };
export const AUTH = { cashier: ".auth/cashier.json", admin: ".auth/admin.json" };

export const itemButton = (page: Page, name: string) => page.locator(`button[data-item="${name}"]`);
export const chargeTotal = (page: Page) => page.getByTestId("charge-total");
export const recordButton = (page: Page) => page.getByTestId("record-sale");

/** Reads "46 cans left" off an item button. */
export async function remaining(page: Page, name: string): Promise<number> {
  const text = await itemButton(page, name).locator("[data-part=stock]").innerText();
  const match = text.match(/^(-?\d+)/);
  return match ? Number(match[1]) : 0;
}

export async function signInCashier(page: Page, name: string, pin = PINS.event): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Event PIN").fill(pin);
  await page.getByRole("button", { name: "Start selling" }).click();
  await expect(page.getByRole("banner")).toContainText(name);
}

export async function signInAdmin(page: Page, pin = PINS.admin): Promise<void> {
  await page.goto("/admin");
  await page.getByLabel("Admin PIN").fill(pin);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("stats")).toBeVisible();
}

export async function recordSale(page: Page, items: Record<string, number>): Promise<void> {
  for (const [name, qty] of Object.entries(items)) {
    for (let i = 0; i < qty; i++) await itemButton(page, name).click();
  }
  await recordButton(page).click();
  await expect(flash(page)).toContainText("Sale recorded");
}

/** The green confirmation banner. */
export const flash = (page: Page) => page.getByTestId("notice");

export const openTab = (page: Page, name: string) => page.getByRole("tab", { name }).click();

/** Opens the Inventory tab and expands an item ("new" for the add form); returns its panel. */
export async function openItem(page: Page, name: string) {
  const tab = page.getByRole("tab", { name: "Inventory" });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  const panel = page.locator(`[data-item="${name}"]`);
  const trigger = panel.locator("[data-slot=accordion-trigger]");
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  return panel;
}

/**
 * A fresh, signed-out device with its own client IP: its own share of the
 * per-device API limit and the per-IP PIN limit, apart from the rest of the suite.
 */
export async function newDevice(browser: Browser, ip: string) {
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { "CF-Connecting-IP": ip },
  });
  return { ctx, page: await ctx.newPage() };
}
