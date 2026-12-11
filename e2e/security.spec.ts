import { expect, test } from "@playwright/test";
import { newDevice, openItem, openTab, signInAdmin, signInCashier } from "./helpers";

test("API endpoints require a session", async ({ request }) => {
  for (const path of ["/api/items", "/api/items/1/image", "/api/sales/recent", "/api/admin/events/1/report", "/api/admin/events/1/export.xlsx"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(401);
  }
  const sale = await request.post("/api/sales", { data: { id: crypto.randomUUID(), lines: [{ itemId: 1, qty: 1 }] } });
  expect(sale.status()).toBe(401);
});

test("pages are served with a strict Content Security Policy", async ({ request }) => {
  const res = await request.get("/");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-security-policy"]).toContain("script-src 'self'");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  const admin = await request.get("/admin");
  expect(admin.status()).toBe(200);
  expect(await admin.text()).toContain("Bar Tracker · Admin");
});

test("cross-site form posts are rejected", async ({ request }) => {
  const res = await request.post("/api/session", {
    form: { name: "x", pin: "2468" },
    headers: { Origin: "https://evil.example" },
  });
  expect(res.status()).toBe(403);
});

test("the React UI runs under the CSP without violations", async ({ browser }) => {
  const violations: string[] = [];
  // Fresh devices, so the requests the other specs made don't count toward the API limit.
  for (const [path, ip] of [
    ["/", "203.0.113.50"],
    ["/admin", "203.0.113.51"],
  ] as const) {
    const { ctx, page } = await newDevice(browser, ip);
    page.on("console", (msg) => {
      if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) violations.push(msg.text());
    });
    if (path === "/admin") {
      await signInAdmin(page);
      // Exercise the Radix pieces: tabs, accordion and checkbox.
      const wine = await openItem(page, "Wine");
      await wine.getByLabel("Active (shown to cashiers)").click();
      await openTab(page, "Access");
      await expect(page.getByRole("button", { name: "Create PIN" })).toBeVisible();
    } else {
      await signInCashier(page, "Casey");
      await expect(page.getByTestId("charge-total")).toBeVisible();
    }
    await ctx.close();
  }
  expect(violations).toEqual([]);
});
