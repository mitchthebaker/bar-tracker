import { expect, test } from "@playwright/test";
import { AUTH, chargeTotal, flash, itemButton, PINS, recordButton, recordSale, remaining } from "./helpers";

test.describe("cashier sign-in", () => {
  test("rejects a wrong PIN and accepts the right one", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "E2E Show" })).toBeVisible();
    await page.getByLabel("Your name").fill("Jordan");
    await page.getByLabel("Event PIN").fill("0000");
    await page.getByRole("button", { name: "Start selling" }).click();
    await expect(page.getByRole("alert")).toHaveText("Incorrect event PIN");

    await page.getByLabel("Event PIN").fill(PINS.event);
    await page.getByRole("button", { name: "Start selling" }).click();
    await expect(page.getByRole("banner")).toContainText("Jordan");
  });
});

test.describe("ringing up sales", () => {
  test.use({ storageState: AUTH.cashier });

  test("stays signed in across reloads and shows the menu by category", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("banner")).toContainText("Sam");
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Bar", "Hot Drinks", "Snacks"]);
    await expect(itemButton(page, "Wine")).toContainText("$8.00 / glass");
    await expect(itemButton(page, "Champagne")).toContainText("$9.00 / glass");
    await expect(page.getByText("Charge via Venmo @HolidayBar")).toBeVisible();
  });

  test("tallies taps into a total, then records the sale and updates stock", async ({ page }) => {
    await page.goto("/");
    const beerBefore = await remaining(page, "Beer");
    const wineBefore = await remaining(page, "Wine");

    await itemButton(page, "Beer").click();
    await itemButton(page, "Beer").click();
    await itemButton(page, "Wine").click();
    await itemButton(page, "Chips").click();
    await expect(chargeTotal(page)).toHaveText("$22.00");
    await expect(itemButton(page, "Beer").locator("[data-part=qty]")).toHaveText("2");

    // Three different items collapse to a summary so the menu stays visible; Edit opens the lines.
    const summary = page.getByRole("button", { name: /^4 items/ });
    await expect(summary).toContainText("Beer, Wine, Chips");
    await expect(page.getByRole("button", { name: "Remove one Chips" })).toBeHidden();
    await summary.click();
    await page.getByRole("button", { name: "Remove one Chips" }).click();
    await expect(chargeTotal(page)).toHaveText("$20.00");
    // Back to two lines: they show without the summary.
    await expect(summary).toBeHidden();
    await expect(page.getByRole("button", { name: "Remove one Beer" })).toBeVisible();

    await recordButton(page).click();
    await expect(flash(page)).toHaveText("Sale recorded: $20.00");
    await expect(chargeTotal(page)).toHaveText("$0.00");
    expect(await remaining(page, "Beer")).toBe(beerBefore - 2);
    expect(await remaining(page, "Wine")).toBe(wineBefore - 1);
  });

  test("a long sale stays a one-line summary that fits a narrow phone", async ({ page }) => {
    await page.setViewportSize({ width: 352, height: 740 });
    await page.goto("/");
    for (const name of ["Beer", "Wine", "Champagne", "Hot Chocolate", "Coffee", "Tea"]) await itemButton(page, name).click();
    await expect(page.getByRole("button", { name: /^6 items/ })).toBeVisible();
    const [scroll, client] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(scroll).toBeLessThanOrEqual(client);
    const record = (await recordButton(page).boundingBox())!;
    expect(record.x + record.width).toBeLessThanOrEqual(352);
    await page.getByRole("button", { name: "Clear", exact: true }).click();
  });

  test("clear empties the current sale without recording it", async ({ page }) => {
    await page.goto("/");
    await itemButton(page, "Coffee").click();
    await expect(chargeTotal(page)).toHaveText("$2.00");
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(chargeTotal(page)).toHaveText("$0.00");
    await expect(recordButton(page)).toBeDisabled();
  });

  test("a frantic double tap on Record only records one sale", async ({ page }) => {
    await page.goto("/");
    const before = await remaining(page, "Tea");
    await itemButton(page, "Tea").click();
    await recordButton(page).dblclick({ force: true });
    await expect(flash(page)).toContainText("Sale recorded");
    await page.reload();
    expect(await remaining(page, "Tea")).toBe(before - 1);
  });

  test("warns when an item runs low, and shows wine stock in glasses", async ({ page }) => {
    await page.goto("/");
    // Fixture: 3 cookies in stock, low-stock threshold is 5.
    await expect(itemButton(page, "Cookies")).toHaveAttribute("data-stock", /^(low|out)$/);
    // Fixture: 12 bottles of wine at 5 glasses each.
    expect(await remaining(page, "Wine")).toBeLessThanOrEqual(60);
  });

  test("voiding a sale puts the stock back", async ({ page }) => {
    await page.goto("/");
    const before = await remaining(page, "Apple Cider");
    await recordSale(page, { "Apple Cider": 3 });
    expect(await remaining(page, "Apple Cider")).toBe(before - 3);

    await page.getByRole("button", { name: "Show my recent sales" }).click();
    const latest = page.getByTestId("recent-sale").first();
    await expect(latest).toContainText("3 × Apple Cider");
    page.once("dialog", (d) => d.accept());
    await latest.getByRole("button", { name: "Void" }).click();
    await expect(flash(page)).toHaveText("Sale voided: $9.00");
    await expect(page.getByTestId("recent-sale").first()).toContainText("Voided");
    expect(await remaining(page, "Apple Cider")).toBe(before);
  });
});

test("two cashiers on separate phones sell at the same time", async ({ browser }) => {
  const phones = await Promise.all([browser.newContext(), browser.newContext()]);
  const [a, b] = await Promise.all(phones.map((ctx) => ctx.newPage()));
  for (const [page, name] of [
    [a!, "Avery"],
    [b!, "Blake"],
  ] as const) {
    await page.goto("/");
    await page.getByLabel("Your name").fill(name);
    await page.getByLabel("Event PIN").fill(PINS.event);
    await page.getByRole("button", { name: "Start selling" }).click();
    await expect(page.getByRole("banner")).toContainText(name);
  }
  const before = await remaining(a!, "Hot Chocolate");
  await Promise.all([recordSale(a!, { "Hot Chocolate": 2 }), recordSale(b!, { "Hot Chocolate": 1 })]);
  await a!.reload();
  expect(await remaining(a!, "Hot Chocolate")).toBe(before - 3);

  // Each phone only sees (and can void) its own sales.
  await b!.getByRole("button", { name: "Show my recent sales" }).click();
  await expect(b!.getByTestId("recent-sale")).toHaveCount(1);
  await Promise.all(phones.map((ctx) => ctx.close()));
});

test.describe("sign out", () => {
  test("returns to the sign-in screen", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Your name").fill("Casey");
    await page.getByLabel("Event PIN").fill(PINS.event);
    await page.getByRole("button", { name: "Start selling" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByLabel("Event PIN")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Event PIN")).toBeVisible();
  });
});
