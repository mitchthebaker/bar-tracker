import { expect, test, type Browser } from "@playwright/test";
import { AUTH, flash, openTab, signInAdmin, signInCashier } from "./helpers";

/**
 * A fresh, signed-out phone with its own client IP, so these sign-ins don't
 * share the per-IP PIN rate limit with the rest of the suite.
 */
async function newPhone(browser: Browser, ip: string) {
  const ctx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { "CF-Connecting-IP": ip },
  });
  return { ctx, page: await ctx.newPage() };
}

test.describe("managing PINs from the admin page", () => {
  test.use({ storageState: AUTH.admin });

  test("an event PIN signs cashiers in until it's revoked", async ({ page, browser }) => {
    await page.goto("/admin");
    await openTab(page, "Access");
    await page.getByLabel("Label").fill("Bar crew");
    await page.getByRole("button", { name: "Create PIN" }).click();
    const pin = await page.getByTestId("new-pin").innerText();
    expect(pin).toMatch(/^\d{6}$/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("new-pin")).toHaveCount(0);

    const { ctx, page: phone } = await newPhone(browser, "203.0.113.10");
    await signInCashier(phone, "Robin", pin);

    const row = page.locator('tr[data-pin="Bar crew"]');
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Revoke" }).click();
    await expect(flash(page)).toHaveText("Revoked Bar crew");
    await expect(row).toContainText("Revoked by Admin");

    // The phone that used it is signed out, and the PIN no longer works.
    await phone.reload();
    await expect(phone.getByLabel("Event PIN")).toBeVisible();
    await phone.getByLabel("Your name").fill("Robin");
    await phone.getByLabel("Event PIN").fill(pin);
    await phone.getByRole("button", { name: "Start selling" }).click();
    await expect(phone.getByRole("alert")).toHaveText("Incorrect event PIN");
    await ctx.close();
  });

  test("an admin PIN opens the admin page under the organizer's name", async ({ page, browser }) => {
    await page.goto("/admin");
    await openTab(page, "Access");
    await page.getByLabel("Type").selectOption("admin");
    await page.getByLabel("Organizer's name").fill("Riley");
    await page.getByLabel("PIN (optional)").fill("864200");
    await page.getByRole("button", { name: "Create PIN" }).click();
    await expect(page.getByTestId("new-pin")).toHaveText("864200");

    // A PIN already in use (here, the recovery ADMIN_PIN) is refused.
    await page.getByLabel("Organizer's name").fill("Copycat");
    await page.getByLabel("PIN (optional)").fill("135790");
    await page.getByRole("button", { name: "Create PIN" }).click();
    await expect(page.getByRole("alert")).toHaveText("That PIN is already in use. Choose a different one.");

    const { ctx, page: laptop } = await newPhone(browser, "203.0.113.11");
    await signInAdmin(laptop, "864200");
    await expect(laptop.getByRole("banner")).toContainText("Admin · Riley");
    await openTab(laptop, "Access");
    const own = laptop.locator('tr[data-pin="Riley"]');
    await expect(own).toContainText("You");
    await expect(own.getByRole("button", { name: "Revoke" })).toBeDisabled();
    await ctx.close();
  });
});
