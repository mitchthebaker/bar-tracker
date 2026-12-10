import { describe, expect, it } from "vitest";
import { call, json, loginCashier, testEnv } from "./helpers";

describe("misc API", () => {
  it("reports health with security and no-store headers", async () => {
    const res = await call("/api/health");
    expect(await json(res)).toEqual({ ok: true });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("exposes public config", async () => {
    expect(await json(await call("/api/config"))).toEqual({ eventName: "Holiday Show", venmoHandle: "HolidayBar" });
    const env = testEnv({ EVENT_NAME: "", VENMO_HANDLE: undefined });
    expect(await json(await call("/api/config", { env }))).toEqual({ eventName: "Bar Tracker", venmoHandle: "" });
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const res = await call("/api/nope");
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: "Not found" });
  });

  it("serves static assets for non-API paths", async () => {
    const res = await call("/robots.txt");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Disallow");
  });

  it("requires JSON bodies", async () => {
    const res = await call("/api/session", { rawBody: "name=x", headers: { "Content-Type": "text/plain" } });
    expect(res.status).toBe(415);
    const noType = await call("/api/session", { rawBody: "{}", method: "POST" });
    expect(noType.status).toBe(415);
    expect(await json(noType)).toEqual({ error: "Expected application/json" });
  });

  it("rejects malformed JSON", async () => {
    const res = await call("/api/session", { rawBody: "{oops", headers: { "Content-Type": "application/json" } });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "Invalid JSON" });
  });

  it("blocks cross-site form posts (CSRF)", async () => {
    const res = await call("/api/session", {
      rawBody: "pin=1",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(await json(res)).toEqual({ error: "Request rejected" });
    const noOrigin = await call("/api/session", { method: "DELETE", headers: { Origin: "" } });
    expect(noOrigin.status).toBe(403);
  });

  it("rejects oversized bodies", async () => {
    const res = await call("/api/session", {
      rawBody: JSON.stringify({ name: "x".repeat(20_000), pin: "1" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(res.status).toBe(413);
    expect(await json(res)).toEqual({ error: "Request too large" });
  });

  it("hides unexpected errors behind a generic 500", async () => {
    const cookie = await loginCashier();
    const brokenDb = {
      prepare: () => {
        throw new Error("database exploded");
      },
    } as unknown as D1Database;
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (e: unknown) => errors.push(e);
    try {
      const res = await call("/api/items", { cookie, env: testEnv({ DB: brokenDb }) });
      expect(res.status).toBe(500);
      expect(await json(res)).toEqual({ error: "Something went wrong" });
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
  });
});
