import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { call, db, json, loginAdmin, loginCashier, resetDb, seedItem, testEnv } from "./helpers";

let admin: string;

beforeEach(async () => {
  await resetDb();
  admin = await loginAdmin();
});

const newItem = {
  name: "Champagne",
  category: "bar",
  priceCents: 900,
  saleUnit: "glass",
  purchaseUnit: "bottle",
  unitsPerPurchase: 6,
};

describe("admin items", () => {
  it("creates an item with defaults", async () => {
    const res = await call("/api/admin/events/1/items", { cookie: admin, body: newItem });
    expect(res.status).toBe(201);
    expect((await json(res)).item).toMatchObject({
      ...newItem,
      startingQty: 0,
      endingCount: null,
      active: true,
      sortOrder: 0,
      soldUnits: 0,
      revenueCents: 0,
      remainingUnits: 0,
      expectedRemaining: 0,
      variance: null,
    });
  });

  it("rejects duplicate names on create and update", async () => {
    await call("/api/admin/events/1/items", { cookie: admin, body: newItem });
    const dup = await call("/api/admin/events/1/items", { cookie: admin, body: newItem });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: 'An item named "Champagne" already exists' });

    const other = (await json(await call("/api/admin/events/1/items", { cookie: admin, body: { ...newItem, name: "Wine" } }))).item;
    const res = await call(`/api/admin/items/${other.id}`, { cookie: admin, method: "PATCH", body: { name: "Champagne" } });
    expect(res.status).toBe(409);
  });

  it("updates fields partially, including stock counts and active flag", async () => {
    const { item } = await json(await call("/api/admin/events/1/items", { cookie: admin, body: newItem }));
    const res = await call(`/api/admin/items/${item.id}`, {
      cookie: admin,
      method: "PATCH",
      body: { startingQty: 6, endingCount: 1.5, active: false, priceCents: 1000 },
    });
    expect(res.status).toBe(200);
    expect((await json(res)).item).toMatchObject({
      startingQty: 6,
      endingCount: 1.5,
      active: false,
      priceCents: 1000,
      remainingUnits: 36,
      expectedRemaining: 6,
      variance: -4.5,
    });
    const untouched = await call(`/api/admin/items/${item.id}`, { cookie: admin, method: "PATCH", body: { name: "Bubbly" } });
    expect((await json(untouched)).item).toMatchObject({ name: "Bubbly", startingQty: 6, endingCount: 1.5, sortOrder: 0 });
    const cleared = await call(`/api/admin/items/${item.id}`, { cookie: admin, method: "PATCH", body: { endingCount: null, active: true } });
    expect((await json(cleared)).item).toMatchObject({ endingCount: null, variance: null, active: true });
  });

  it("validates updates", async () => {
    const { item } = await json(await call("/api/admin/events/1/items", { cookie: admin, body: newItem }));
    for (const body of [{}, { priceCents: -1 }, { unitsPerPurchase: 0 }, { category: "wine" }, { startingQty: 1.234 }]) {
      const res = await call(`/api/admin/items/${item.id}`, { cookie: admin, method: "PATCH", body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await call("/api/admin/items/abc", { cookie: admin, method: "PATCH", body: { name: "x" } })).status).toBe(400);
    expect((await call("/api/admin/items/0", { cookie: admin, method: "PATCH", body: { name: "x" } })).status).toBe(400);
    const missing = await call("/api/admin/items/999", { cookie: admin, method: "PATCH", body: { name: "x" } });
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "Item not found" });
  });

  it("lists every item, including inactive ones", async () => {
    await seedItem({ name: "Old", priceCents: 1, active: false, sortOrder: 2 });
    await seedItem({ name: "New", priceCents: 1, sortOrder: 1 });
    const { items } = await json(await call("/api/admin/events/1/items", { cookie: admin }));
    expect(items.map((i: { name: string; active: boolean }) => [i.name, i.active])).toEqual([
      ["New", true],
      ["Old", false],
    ]);
  });

  it("is not reachable with a cashier cookie", async () => {
    const res = await call("/api/admin/events/1/items", { cookie: await loginCashier(), body: newItem });
    expect(res.status).toBe(401);
  });
});

async function seedSales() {
  const wine = await seedItem({ name: "Wine", priceCents: 800, saleUnit: "glass", purchaseUnit: "bottle", unitsPerPurchase: 5, startingQty: 12, sortOrder: 1 });
  const beer = await seedItem({ name: "Beer", priceCents: 600, saleUnit: "can", purchaseUnit: "can", startingQty: 48, sortOrder: 2 });
  const sam = await loginCashier("Sam");
  const alex = await loginCashier("-Alex");
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await call("/api/sales", { cookie: sam, body: { id: ids[0], lines: [{ itemId: wine, qty: 3 }, { itemId: beer, qty: 1 }] } });
  await call("/api/sales", { cookie: alex, body: { id: ids[1], lines: [{ itemId: beer, qty: 2 }] } });
  await call("/api/sales", { cookie: alex, body: { id: ids[2], lines: [{ itemId: wine, qty: 10 }] } });
  await call(`/api/sales/${ids[2]}/void`, { cookie: alex, method: "POST", body: {} });
  await call(`/api/admin/items/${wine}`, { cookie: admin, method: "PATCH", body: { endingCount: 11 } });
  return { wine, beer, ids };
}

describe("admin report and sales", () => {
  it("summarises revenue, cashiers and reconciliation, excluding voids", async () => {
    await seedSales();
    const report = await json(await call("/api/admin/events/1/report", { cookie: admin }));
    expect(report.totals).toEqual({ salesCount: 2, voidedCount: 1, itemsSold: 6, revenueCents: 4200 });
    expect(report.byCashier).toEqual([
      { cashier: "Sam", salesCount: 1, revenueCents: 3000 },
      { cashier: "-Alex", salesCount: 1, revenueCents: 1200 },
    ]);
    expect(report.items[0]).toMatchObject({ name: "Wine", soldUnits: 3, revenueCents: 2400, expectedRemaining: 11.4, variance: -0.4 });
    expect(report.items[1]).toMatchObject({ name: "Beer", soldUnits: 3, revenueCents: 1800, expectedRemaining: 45 });
    expect(report.generatedAt).toEqual(expect.any(String));
  });

  it("reports zeros before any sales", async () => {
    const report = await json(await call("/api/admin/events/1/report", { cookie: admin }));
    expect(report.totals).toEqual({ salesCount: 0, voidedCount: 0, itemsSold: 0, revenueCents: 0 });
    expect(report.byCashier).toEqual([]);
  });

  it("lists latest sales across all devices and fetches one by id", async () => {
    const { ids } = await seedSales();
    const { sales } = await json(await call("/api/admin/events/1/sales", { cookie: admin }));
    expect(sales).toHaveLength(3);
    const one = await json(await call(`/api/admin/sales/${ids[1]}`, { cookie: admin }));
    expect(one.sale.cashier).toBe("-Alex");
    expect((await call("/api/admin/sales/nope", { cookie: admin })).status).toBe(404);
  });
});

describe("exports", () => {
  it("downloads an Excel workbook with reconciliation, sales and line items", async () => {
    await seedSales();
    const res = await call("/api/admin/events/1/export.xlsx", { cookie: admin });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers.get("Content-Disposition")).toMatch(/attachment; filename="bar-tracker-holiday-show-\d{4}-\d{2}-\d{2}\.xlsx"/);
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const workbook = strFromU8(files["xl/workbook.xml"]!);
    expect(workbook).toContain('name="Reconciliation"');
    expect(workbook).toContain('name="Sales"');
    expect(workbook).toContain('name="Line Items"');
    const reconciliation = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(reconciliation).toContain("Wine");
    expect(reconciliation).toContain("TOTAL");
    const salesSheet = strFromU8(files["xl/worksheets/sheet2.xml"]!);
    expect(salesSheet).toContain("VOIDED");
    expect(salesSheet).toContain("1 x Beer, 3 x Wine");
  });

  it("downloads each table as CSV with formula injection neutralised", async () => {
    await seedSales();
    const sales = await call("/api/admin/events/1/export/sales.csv", { cookie: admin });
    expect(sales.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(sales.headers.get("Content-Disposition")).toMatch(/sales\.csv"$/);
    const text = await sales.text();
    expect(text.split("\r\n")[0]).toBe(
      "Sale ID,Time (local),Time (UTC),Cashier,Items,Total,Status,Voided At (local),Voided By,Details",
    );
    expect(text).toContain(",'-Alex,");
    expect(text).not.toMatch(/,-Alex,/);

    const recon = await (await call("/api/admin/events/1/export/reconciliation.csv", { cookie: admin })).text();
    expect(recon).toContain("Wine,Bar,glass,bottle,5,8,12,3,0.6,11.4,11,-0.4,24");
    expect(recon).toContain("TOTAL,,,,,,,6,,,,,42");

    const lines = await (await call("/api/admin/events/1/export/lines.csv", { cookie: admin })).text();
    expect(lines.trim().split("\r\n")).toHaveLength(1 + 4);
  });

  it("formats local times in EVENT_TIMEZONE (defaulting to America/New_York)", async () => {
    await seedItem({ name: "Beer", priceCents: 600 });
    const id = crypto.randomUUID();
    await db().batch([
      db().prepare("INSERT INTO sales (id, event_id, cashier, device_id, total_cents, item_count, created_at) VALUES (?, 1, 'Sam', 'd', 600, 1, '2026-12-13T01:30:00.000Z')").bind(id),
      db().prepare("INSERT INTO sale_lines VALUES (?, 1, 'Beer', 1, 600, 600)").bind(id),
    ]);
    const chicago = await (await call("/api/admin/events/1/export/sales.csv", { cookie: admin, env: testEnv({ EVENT_TIMEZONE: "America/Chicago" }) })).text();
    expect(chicago).toContain("2026-12-12 19:30:00");
    const fallback = await (await call("/api/admin/events/1/export/sales.csv", { cookie: admin, env: testEnv({ EVENT_TIMEZONE: "" }) })).text();
    expect(fallback).toContain("2026-12-12 20:30:00");
  });

  it("rejects unknown export tables", async () => {
    expect((await call("/api/admin/events/1/export/secrets.csv", { cookie: admin })).status).toBe(404);
  });
});
