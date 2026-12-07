import { expect, test } from "@playwright/test";

test("API endpoints require a session", async ({ request }) => {
  for (const path of ["/api/items", "/api/sales/recent", "/api/admin/report", "/api/admin/export.xlsx"]) {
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
  expect(await admin.text()).toContain("Gala Bar · Admin");
});

test("cross-site form posts are rejected", async ({ request }) => {
  const res = await request.post("/api/session", {
    form: { name: "x", pin: "2468" },
    headers: { Origin: "https://evil.example" },
  });
  expect(res.status()).toBe(403);
});
