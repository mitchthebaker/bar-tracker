import { expect, test } from "@playwright/test";
import { chargeTotal, flash, itemButton, newDevice, openItem, openTab, recordSale, remaining, signInAdmin, signInCashier } from "./helpers";

test("a test event has its own menu, stock and sales, and archiving it signs its cashiers out", async ({ browser }) => {
  // Real event: note Beer's stock as the cashiers see it.
  const { ctx: real, page: realPhone } = await newDevice(browser, "203.0.113.41");
  await signInCashier(realPhone, "Rae");
  const realBeer = await remaining(realPhone, "Beer");

  // Create the test event: it starts with the default menu and no stock.
  const { ctx: adminCtx, page } = await newDevice(browser, "203.0.113.42");
  await signInAdmin(page);
  await page.getByLabel("Event name").fill("Test event");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(flash(page)).toHaveText("Created Test event with the default menu");
  await expect(page.getByLabel("Event", { exact: true })).toHaveValue(/\d+/);
  await expect(page.getByRole("banner")).toContainText("Test event");

  // Give the test Beer some stock; the real Beer is untouched.
  const beer = await openItem(page, "Beer");
  await expect(beer.getByLabel("Starting stock")).toHaveValue("0");
  await beer.getByLabel("Starting stock").fill("10");
  await beer.getByRole("button", { name: "Save" }).click();
  await expect(flash(page)).toHaveText("Saved Beer");

  // An event PIN for the test event.
  await openTab(page, "Access");
  await expect(page.getByText("Event PINs sign cashiers in to Test event")).toBeVisible();
  await page.getByLabel("Label").fill("Testers");
  await page.getByLabel("PIN (optional)").fill("777777");
  await page.getByRole("button", { name: "Create PIN" }).click();
  await expect(page.getByTestId("new-pin")).toHaveText("777777");

  // A phone signed in with it sells from the test menu.
  const { ctx: testCtx, page: testPhone } = await newDevice(browser, "203.0.113.40");
  await signInCashier(testPhone, "Tess", "777777");
  await expect(testPhone.getByRole("banner")).toContainText("Test event");
  expect(await remaining(testPhone, "Beer")).toBe(10);
  await recordSale(testPhone, { Beer: 2 });
  expect(await remaining(testPhone, "Beer")).toBe(8);
  await expect(chargeTotal(testPhone)).toHaveText("$0.00");

  // The real event's stock and sales are unaffected.
  await realPhone.reload();
  expect(await remaining(realPhone, "Beer")).toBe(realBeer);
  await page.reload();
  await openTab(page, "Sales");
  await expect(page.getByRole("row").filter({ hasText: "2 × Beer" })).toHaveCount(1);
  await page.getByLabel("Event", { exact: true }).selectOption({ label: "Holiday Show" });
  await expect(page.getByRole("banner")).toContainText("Holiday Show");
  await expect(page.getByRole("row").filter({ hasText: "Tess" })).toHaveCount(0);

  // Archiving the test event signs its phone out; the real event carries on.
  await page.getByLabel("Event", { exact: true }).selectOption({ label: "Test event" });
  await openTab(page, "Overview");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Archive event" }).click();
  await expect(flash(page)).toHaveText("Archived Test event");
  await expect(page.getByTestId("archived-note")).toBeVisible();
  await testPhone.reload();
  await expect(testPhone.getByLabel("Event PIN")).toBeVisible();
  await realPhone.reload();
  await expect(itemButton(realPhone, "Beer")).toBeVisible();

  await testCtx.close();
  await real.close();
  await adminCtx.close();
});
