import { test as setup } from "@playwright/test";
import { AUTH, signInAdmin, signInCashier } from "./helpers";

setup("sign in a cashier", async ({ page }) => {
  await signInCashier(page, "Sam");
  await page.context().storageState({ path: AUTH.cashier });
});

setup("sign in an admin", async ({ page }) => {
  await signInAdmin(page);
  await page.context().storageState({ path: AUTH.admin });
});
