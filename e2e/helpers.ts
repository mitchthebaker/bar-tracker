import { expect, type Page } from "@playwright/test";

export const PINS = { event: "2468", admin: "135790" };
export const AUTH = { cashier: ".auth/cashier.json", admin: ".auth/admin.json" };

export const itemButton = (page: Page, name: string) => page.locator(`.item-btn[data-item="${name}"]`);
export const chargeTotal = (page: Page) => page.getByTestId("charge-total");
export const recordButton = (page: Page) => page.locator(".cart-actions .btn-primary");

/** Reads "46 cans left" off an item button. */
export async function remaining(page: Page, name: string): Promise<number> {
  const text = await itemButton(page, name).locator(".item-stock").innerText();
  const match = text.match(/^(-?\d+)/);
  return match ? Number(match[1]) : 0;
}

export async function signInCashier(page: Page, name: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Event PIN").fill(PINS.event);
  await page.getByRole("button", { name: "Start selling" }).click();
  await expect(page.locator(".topbar")).toContainText(name);
}

export async function signInAdmin(page: Page): Promise<void> {
  await page.goto("/admin");
  await page.getByLabel("Admin PIN").fill(PINS.admin);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".stats")).toBeVisible();
}

export async function recordSale(page: Page, items: Record<string, number>): Promise<void> {
  for (const [name, qty] of Object.entries(items)) {
    for (let i = 0; i < qty; i++) await itemButton(page, name).click();
  }
  await recordButton(page).click();
  await expect(flash(page)).toContainText("Sale recorded");
}

/** The green confirmation banner. */
export const flash = (page: Page) => page.locator(".alert-success");
