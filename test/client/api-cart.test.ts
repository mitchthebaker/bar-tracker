import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "../../src/client/api";
import { Cart, MAX_QTY } from "../../src/client/cart";
import type { MenuItem } from "../../src/shared/types";

describe("ApiClient", () => {
  it("sends JSON and parses responses", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    const api = new ApiClient(fetchImpl);
    expect(await api.post("/x", { a: 1 })).toEqual({ ok: 1 });
    expect(fetchImpl).toHaveBeenCalledWith("/api/x", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: '{"a":1}',
    });
    await api.get("/y");
    await api.delete("/z");
    await api.patch("/w", { b: 2 });
    await api.post("/empty");
    expect(fetchImpl.mock.calls.map((c) => [c[1]!.method, c[0], c[1]!.body])).toEqual([
      ["POST", "/api/x", '{"a":1}'],
      ["GET", "/api/y", undefined],
      ["DELETE", "/api/z", undefined],
      ["PATCH", "/api/w", '{"b":2}'],
      ["POST", "/api/empty", "{}"],
    ]);
  });

  it("raises ApiError with the server's message", async () => {
    const api = new ApiClient(async () => new Response(JSON.stringify({ error: "Nope" }), { status: 401 }));
    const err = await api.get("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, message: "Nope" });
  });

  it("handles non-JSON error bodies and network failures", async () => {
    const html = new ApiClient(async () => new Response("<html>", { status: 502 }));
    await expect(html.get("/x")).rejects.toMatchObject({ status: 502, message: "Request failed (502)" });
    const offline = new ApiClient(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(offline.get("/x")).rejects.toMatchObject({ status: 0, message: expect.stringContaining("Can't reach") });
  });

  it("uses global fetch by default", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await new ApiClient().get("/health");
    expect(spy).toHaveBeenCalledWith("/api/health", expect.objectContaining({ method: "GET" }));
    spy.mockRestore();
  });
});

const item = (id: number, priceCents: number, name = `Item ${id}`): MenuItem => ({
  id,
  name,
  category: "bar",
  priceCents,
  saleUnit: "each",
  icon: null,
  imageVersion: null,
  remainingUnits: 10,
  stock: "ok",
});

describe("Cart", () => {
  it("adds, removes and totals lines", () => {
    const cart = new Cart();
    expect(cart.isEmpty).toBe(true);
    cart.add(item(1, 600));
    cart.add(item(1, 600));
    cart.add(item(2, 250));
    expect(cart.count).toBe(3);
    expect(cart.totalCents).toBe(1450);
    expect(cart.qtyOf(1)).toBe(2);
    expect(cart.qtyOf(3)).toBe(0);
    expect(cart.toPayload()).toEqual([
      { itemId: 1, qty: 2 },
      { itemId: 2, qty: 1 },
    ]);
    cart.remove(1);
    expect(cart.qtyOf(1)).toBe(1);
    cart.remove(1);
    expect(cart.qtyOf(1)).toBe(0);
    cart.remove(42);
    expect(cart.items).toHaveLength(1);
    cart.clear();
    expect(cart.isEmpty).toBe(true);
  });

  it("caps quantity per line", () => {
    const cart = new Cart();
    for (let i = 0; i < MAX_QTY + 5; i++) cart.add(item(1, 100));
    expect(cart.qtyOf(1)).toBe(MAX_QTY);
  });

  it("syncs with fresh menu data", () => {
    const cart = new Cart();
    cart.add(item(1, 600));
    cart.add(item(2, 200));
    cart.sync([item(1, 700, "Renamed")]);
    expect(cart.items.map((l) => [l.item.name, l.item.priceCents])).toEqual([["Renamed", 700]]);
  });
});
