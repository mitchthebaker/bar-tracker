import { beforeEach, describe, expect, it } from "vitest";
import { createEvent, createItem, getAdminItem, listAllSales, recordSale, updateItem } from "../../src/worker/db";
import { HttpError } from "../../src/worker/http";
import type { CashierSession } from "../../src/worker/session";
import { db, resetDb, seedItem } from "./helpers";

const session: CashierSession = { role: "cashier", name: "Sam", deviceId: "dev-1", exp: Date.now() + 60_000, eventId: 1 };

beforeEach(resetDb);

/** Wraps D1 so selected calls can be faked to simulate races and failures. */
function wrapDb(overrides: { saleLookupMisses?: number; batchError?: Error; prepareError?: Error }): D1Database {
  const real = db();
  let misses = overrides.saleLookupMisses ?? 0;
  return {
    prepare(sql: string) {
      if (overrides.prepareError && /^\s*(INSERT|UPDATE) /.test(sql)) throw overrides.prepareError;
      if (sql === "SELECT * FROM sales WHERE id = ?" && misses > 0) {
        misses -= 1;
        return { bind: () => ({ first: async () => null }) } as unknown as D1PreparedStatement;
      }
      return real.prepare(sql);
    },
    batch(statements: D1PreparedStatement[]) {
      if (overrides.batchError) return Promise.reject(overrides.batchError);
      return real.batch(statements);
    },
  } as unknown as D1Database;
}

describe("recordSale concurrency", () => {
  it("returns the winning sale when a concurrent request with the same id commits first", async () => {
    const beer = await seedItem({ name: "Beer", priceCents: 600 });
    const input = { id: crypto.randomUUID(), lines: [{ itemId: beer, qty: 1 }] };
    await recordSale(db(), session, input);
    // Simulate: our existence check ran before the other request committed.
    const result = await recordSale(wrapDb({ saleLookupMisses: 1 }), session, input);
    expect(result.duplicate).toBe(true);
    expect(result.sale.id).toBe(input.id);
  });

  it("rethrows unexpected database errors", async () => {
    const beer = await seedItem({ name: "Beer", priceCents: 600 });
    const input = { id: crypto.randomUUID(), lines: [{ itemId: beer, qty: 1 }] };
    await expect(recordSale(wrapDb({ batchError: new Error("D1 is down") }), session, input)).rejects.toThrow("D1 is down");
    const unique = new Error("UNIQUE constraint failed: sales.id");
    // Unique error but no winning row found: still an error.
    await expect(recordSale(wrapDb({ batchError: unique, saleLookupMisses: 2 }), session, input)).rejects.toThrow(unique);
  });
});

describe("item writes", () => {
  it("returns null for a missing item", async () => {
    expect(await getAdminItem(db(), 999)).toBeNull();
  });

  it("rethrows non-constraint errors", async () => {
    const boom = new Error("disk full");
    const input = {
      name: "X",
      category: "bar" as const,
      priceCents: 1,
      saleUnit: "each",
      purchaseUnit: "each",
      unitsPerPurchase: 1,
      startingQty: 0,
      endingCount: null,
      active: true,
      sortOrder: 0,
      icon: null,
    };
    await expect(createItem(wrapDb({ prepareError: boom }), 1, input)).rejects.toThrow(boom);
    await expect(updateItem(wrapDb({ prepareError: boom }), 1, { name: "Y" })).rejects.toThrow(boom);
  });

  it("returns HttpError 409 on duplicate names", async () => {
    await seedItem({ name: "Dup", priceCents: 1 });
    const err = await createItem(db(), 1, {
      name: "Dup",
      category: "bar",
      priceCents: 1,
      saleUnit: "each",
      purchaseUnit: "each",
      unitsPerPurchase: 1,
      startingQty: 0,
      endingCount: null,
      active: true,
      sortOrder: 0,
      icon: null,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(409);
  });
});

describe("listAllSales", () => {
  it("hydrates large exports in chunks under D1's parameter limit", async () => {
    const beer = await seedItem({ name: "Beer", priceCents: 600 });
    for (let i = 0; i < 95; i++) {
      await recordSale(db(), session, { id: crypto.randomUUID(), lines: [{ itemId: beer, qty: 1 }] }, new Date(Date.UTC(2026, 11, 12, 20, 0, i)));
    }
    const sales = await listAllSales(db(), 1);
    expect(sales).toHaveLength(95);
    expect(sales.every((s) => s.lines.length === 1)).toBe(true);
    expect(sales[0]!.createdAt < sales[94]!.createdAt).toBe(true);
  });
});

describe("createEvent", () => {
  it("rethrows unexpected database errors", async () => {
    await expect(createEvent(wrapDb({ batchError: new Error("D1 is down") }), "Test")).rejects.toThrow("D1 is down");
  });
});
