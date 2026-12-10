import { beforeEach, describe, expect, it } from "vitest";
import { call, db, json, loginAdmin, loginCashier, resetDb, seedItem, testEnv } from "./helpers";

let beer: number;
let wine: number;
let chips: number;

beforeEach(async () => {
  await resetDb();
  beer = await seedItem({ name: "Beer", priceCents: 600, saleUnit: "can", purchaseUnit: "can", startingQty: 24, sortOrder: 1 });
  wine = await seedItem({
    name: "Wine",
    priceCents: 800,
    saleUnit: "glass",
    purchaseUnit: "bottle",
    unitsPerPurchase: 5,
    startingQty: 2,
    sortOrder: 2,
  });
  chips = await seedItem({ name: "Chips", category: "snack", priceCents: 200, saleUnit: "bag", startingQty: 0, sortOrder: 3 });
  await seedItem({ name: "Retired", priceCents: 100, active: false });
});

function sale(lines: { itemId: number; qty: number }[], id: string = crypto.randomUUID()) {
  return { id, lines };
}

describe("GET /api/items", () => {
  it("lists active items with remaining stock in sale units", async () => {
    const cookie = await loginCashier();
    const { items } = await json(await call("/api/items", { cookie }));
    expect(items.map((i: { name: string }) => i.name)).toEqual(["Beer", "Wine", "Chips"]);
    expect(items[1]).toEqual({
      id: wine,
      name: "Wine",
      category: "bar",
      priceCents: 800,
      saleUnit: "glass",
      icon: null,
      imageVersion: null,
      remainingUnits: 10,
      stock: "ok",
    });
    expect(items[2].stock).toBe("out");
  });

  it("flags low stock using LOW_STOCK_THRESHOLD (invalid values fall back to 5)", async () => {
    const cookie = await loginCashier();
    await call("/api/sales", { cookie, body: sale([{ itemId: wine, qty: 5 }]) });
    const low = await json(await call("/api/items", { cookie }));
    expect(low.items[1]).toMatchObject({ remainingUnits: 5, stock: "low" });
    const custom = await json(await call("/api/items", { cookie, env: testEnv({ LOW_STOCK_THRESHOLD: "2" }) }));
    expect(custom.items[1].stock).toBe("ok");
    const invalid = await json(await call("/api/items", { cookie, env: testEnv({ LOW_STOCK_THRESHOLD: "lots" }) }));
    expect(invalid.items[1].stock).toBe("low");
  });
});

describe("POST /api/sales", () => {
  it("records a sale using server-side prices and snapshots them", async () => {
    const cookie = await loginCashier("Sam");
    const res = await call("/api/sales", {
      cookie,
      body: { ...sale([{ itemId: beer, qty: 2 }, { itemId: wine, qty: 1 }]), totalCents: 1 },
    });
    expect(res.status).toBe(201);
    const { sale: recorded, duplicate } = await json(res);
    expect(duplicate).toBe(false);
    expect(recorded).toMatchObject({ cashier: "Sam", totalCents: 2000, itemCount: 3, voidedAt: null, voidedBy: null });
    expect(recorded.lines).toEqual([
      { itemId: beer, itemName: "Beer", qty: 2, unitPriceCents: 600, lineTotalCents: 1200 },
      { itemId: wine, itemName: "Wine", qty: 1, unitPriceCents: 800, lineTotalCents: 800 },
    ]);

    // Changing the price later doesn't rewrite history.
    await db().prepare("UPDATE items SET price_cents = 700 WHERE id = ?").bind(beer).run();
    const { sales } = await json(await call("/api/sales/recent", { cookie }));
    expect(sales[0].totalCents).toBe(2000);
  });

  it("is idempotent: re-sending the same sale id does not double count", async () => {
    const cookie = await loginCashier();
    const body = sale([{ itemId: beer, qty: 1 }]);
    expect((await call("/api/sales", { cookie, body })).status).toBe(201);
    const again = await call("/api/sales", { cookie, body });
    expect(again.status).toBe(200);
    expect((await json(again)).duplicate).toBe(true);
    const { items } = await json(await call("/api/items", { cookie }));
    expect(items[0].remainingUnits).toBe(23);
  });

  it("refuses to reuse a sale id from another device", async () => {
    const body = sale([{ itemId: beer, qty: 1 }]);
    await call("/api/sales", { cookie: await loginCashier("A"), body });
    const res = await call("/api/sales", { cookie: await loginCashier("B"), body });
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: "Sale id already used" });
  });

  it("allows selling past zero stock (physical stock is the source of truth)", async () => {
    const cookie = await loginCashier();
    const res = await call("/api/sales", { cookie, body: sale([{ itemId: chips, qty: 2 }]) });
    expect(res.status).toBe(201);
    const { items } = await json(await call("/api/items", { cookie }));
    expect(items[2]).toMatchObject({ remainingUnits: -2, stock: "out" });
  });

  it("rejects unknown or inactive items", async () => {
    const cookie = await loginCashier();
    const retired = (await db().prepare("SELECT id FROM items WHERE name = 'Retired'").first<{ id: number }>())!.id;
    const res = await call("/api/sales", { cookie, body: sale([{ itemId: beer, qty: 1 }, { itemId: retired, qty: 1 }, { itemId: 9999, qty: 1 }]) });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "Some items are no longer available", details: { itemIds: [retired, 9999] } });
    expect((await db().prepare("SELECT COUNT(*) AS n FROM sales").first<{ n: number }>())!.n).toBe(0);
  });

  it.each([
    ["no lines", { id: crypto.randomUUID(), lines: [] }],
    ["non-uuid id", { id: "abc", lines: [{ itemId: 1, qty: 1 }] }],
    ["zero qty", { id: crypto.randomUUID(), lines: [{ itemId: 1, qty: 0 }] }],
    ["huge qty", { id: crypto.randomUUID(), lines: [{ itemId: 1, qty: 100 }] }],
    ["fractional qty", { id: crypto.randomUUID(), lines: [{ itemId: 1, qty: 1.5 }] }],
    ["duplicate items", { id: crypto.randomUUID(), lines: [{ itemId: 1, qty: 1 }, { itemId: 1, qty: 2 }] }],
  ])("validates input: %s", async (_label, body) => {
    const res = await call("/api/sales", { cookie: await loginCashier(), body });
    expect(res.status).toBe(400);
    expect((await json(res)).error).toBe("Invalid request");
  });
});

describe("voiding", () => {
  it("lets a cashier void their own sale, excluding it from stock and totals", async () => {
    const cookie = await loginCashier("Sam");
    const body = sale([{ itemId: beer, qty: 3 }]);
    await call("/api/sales", { cookie, body });
    const res = await call(`/api/sales/${body.id}/void`, { cookie, method: "POST", body: {} });
    expect(res.status).toBe(200);
    const { sale: voided } = await json(res);
    expect(voided.voidedBy).toBe("Sam");
    expect(voided.voidedAt).toEqual(expect.any(String));

    const { items } = await json(await call("/api/items", { cookie }));
    expect(items[0].remainingUnits).toBe(24);

    // Voiding twice is harmless and keeps the original void details.
    const again = await json(await call(`/api/sales/${body.id}/void`, { cookie, method: "POST", body: {} }));
    expect(again.sale.voidedAt).toBe(voided.voidedAt);
  });

  it("does not let a cashier void another device's sale", async () => {
    const body = sale([{ itemId: beer, qty: 1 }]);
    await call("/api/sales", { cookie: await loginCashier("A"), body });
    const res = await call(`/api/sales/${body.id}/void`, { cookie: await loginCashier("B"), method: "POST", body: {} });
    expect(res.status).toBe(404);
    expect((await call(`/api/sales/missing/void`, { cookie: await loginCashier("B"), method: "POST", body: {} })).status).toBe(404);
  });

  it("lets an admin void any sale", async () => {
    const body = sale([{ itemId: beer, qty: 1 }]);
    await call("/api/sales", { cookie: await loginCashier("A"), body });
    const res = await call(`/api/admin/sales/${body.id}/void`, { cookie: await loginAdmin(), method: "POST", body: {} });
    expect((await json(res)).sale.voidedBy).toBe("Admin (admin)");
  });
});

describe("GET /api/sales/recent", () => {
  it("returns only this device's latest sales, newest first, capped at 10", async () => {
    const mine = await loginCashier("Sam");
    const theirs = await loginCashier("Alex");
    for (let i = 0; i < 12; i++) await call("/api/sales", { cookie: mine, body: sale([{ itemId: beer, qty: 1 }]) });
    await call("/api/sales", { cookie: theirs, body: sale([{ itemId: wine, qty: 1 }]) });
    const { sales } = await json(await call("/api/sales/recent", { cookie: mine }));
    expect(sales).toHaveLength(10);
    expect(sales.every((s: { cashier: string }) => s.cashier === "Sam")).toBe(true);
    expect(sales[0].createdAt >= sales[9].createdAt).toBe(true);

    const fresh = await loginCashier("Sam");
    expect((await json(await call("/api/sales/recent", { cookie: fresh }))).sales).toEqual([]);
  });
});
