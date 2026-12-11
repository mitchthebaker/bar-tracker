import { beforeEach, describe, expect, it } from "vitest";
import { call, cookieFrom, freshIp, json, loginAdmin, loginCashier, PINS, resetDb, testEnv } from "./helpers";

beforeEach(resetDb);

describe("cashier session", () => {
  it("signs in with the event PIN and sets a hardened cookie", async () => {
    const res = await call("/api/session", { body: { name: "  Sam  ", pin: PINS.event }, ip: freshIp() });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ role: "cashier", name: "Sam", eventName: "Holiday Show" });
    const cookie = res.headers.getSetCookie()[0]!;
    expect(cookie).toMatch(/^bt_cashier=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);

    const me = await call("/api/session", { cookie: cookieFrom(res) });
    expect(await json(me)).toEqual({ role: "cashier", name: "Sam", eventName: "Holiday Show" });
  });

  it("rejects a wrong PIN", async () => {
    const res = await call("/api/session", { body: { name: "Sam", pin: "0000" }, ip: freshIp() });
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Incorrect event PIN" });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("validates the cashier name", async () => {
    const res = await call("/api/session", { body: { name: "<script>", pin: PINS.event }, ip: freshIp() });
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toBe("Invalid request");
    expect(body.details[0].path).toBe("name");
  });

  it("does not accept the admin PIN as a cashier session and vice versa", async () => {
    const cashier = await loginCashier();
    expect((await call("/api/admin/session", { cookie: cashier })).status).toBe(401);
    const admin = await loginAdmin();
    expect((await call("/api/session", { cookie: admin })).status).toBe(401);
  });

  it("requires a session for cashier endpoints", async () => {
    expect((await call("/api/session")).status).toBe(401);
    expect((await call("/api/items")).status).toBe(401);
    expect((await call("/api/sales/recent")).status).toBe(401);
    const res = await call("/api/sales", { body: { id: crypto.randomUUID(), lines: [] } });
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Sign-in required" });
  });

  it("rejects tampered cookies", async () => {
    const cookie = await loginCashier();
    const tampered = cookie.replace(/=(.)/, (_, ch: string) => `=${ch === "a" ? "b" : "a"}`);
    expect((await call("/api/session", { cookie: tampered })).status).toBe(401);
  });

  it("signs out by clearing the cookie", async () => {
    const res = await call("/api/session", { method: "DELETE", cookie: await loginCashier() });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()[0]).toMatch(/bt_cashier=;.*Max-Age=0/);
  });
});

describe("admin session", () => {
  it("signs in with the admin PIN", async () => {
    const res = await call("/api/admin/session", { body: { pin: PINS.admin }, ip: freshIp() });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ role: "admin", name: "Admin" });
    const me = await call("/api/admin/session", { cookie: cookieFrom(res) });
    expect(await json(me)).toEqual({ role: "admin", name: "Admin" });
  });

  it("rejects the event PIN", async () => {
    const res = await call("/api/admin/session", { body: { pin: PINS.event }, ip: freshIp() });
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Incorrect admin PIN" });
  });

  it("requires admin for every admin endpoint", async () => {
    for (const path of ["/api/admin/events/1/items", "/api/admin/events/1/report", "/api/admin/events/1/sales", "/api/admin/events/1/export.xlsx"]) {
      const res = await call(path);
      expect(res.status, path).toBe(401);
      expect(await json(res)).toEqual({ error: "Admin sign-in required" });
    }
  });

  it("signs out", async () => {
    const res = await call("/api/admin/session", { method: "DELETE", cookie: await loginAdmin() });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()[0]).toMatch(/bt_admin=;/);
  });
});

describe("rate limiting", () => {
  it("limits PIN attempts per IP", async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await call("/api/session", { body: { name: "Bot", pin: "0000" }, ip })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
    const limited = await call("/api/admin/session", { body: { pin: PINS.admin }, ip });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
  });

  it("limits API traffic per device, not per shared venue IP", async () => {
    const env = testEnv();
    const sharedIp = freshIp();
    const a = await loginCashier("A");
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await call("/api/session", { cookie: a, ip: sharedIp, env })).status;
    expect(last).toBe(429);
    // Another phone on the same Wi-Fi (same IP) is unaffected.
    const b = await loginCashier("B");
    expect((await call("/api/session", { cookie: b, ip: sharedIp, env })).status).toBe(200);
  });

  it("keys anonymous traffic by IP, and by device for admins", async () => {
    const ip = freshIp();
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await call("/api/health", { ip })).status;
    expect(last).toBe(429);
    const admin = await loginAdmin();
    expect((await call("/api/health", { ip, cookie: admin })).status).toBe(200);
  });

  it("falls back to an 'unknown' key without a client IP header and allows traffic when limiters are absent", async () => {
    const env = testEnv({ API_LIMITER: undefined, LOGIN_LIMITER: undefined });
    for (let i = 0; i < 15; i++) {
      const res = await call("/api/session", { body: { name: "X", pin: "bad" }, env, headers: { "CF-Connecting-IP": "" } });
      expect(res.status).toBe(401);
    }
    const res = await createAppFetchWithoutIp();
    expect(res.status).toBe(200);
  });
});

async function createAppFetchWithoutIp(): Promise<Response> {
  const { createApp } = await import("../../src/worker/app");
  return createApp().fetch(new Request("https://bar.test/api/health"), testEnv());
}
