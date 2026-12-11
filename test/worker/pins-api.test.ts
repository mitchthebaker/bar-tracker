import { beforeEach, describe, expect, it } from "vitest";
import { generatePin, hashPin } from "../../src/worker/crypto";
import { revokePin } from "../../src/worker/db";
import { call, cookieFrom, db, freshIp, json, loginAdmin, PINS, resetDb, testEnv } from "./helpers";

beforeEach(resetDb);

async function createPin(admin: string, body: Record<string, unknown>, env = testEnv()) {
  return call("/api/admin/events/1/pins", { body, cookie: admin, env });
}

async function signIn(path: "/api/session" | "/api/admin/session", pin: string, env = testEnv()) {
  const body = path === "/api/session" ? { name: "Sam", pin } : { pin };
  return call(path, { body, ip: freshIp(), env });
}

describe("PIN helpers", () => {
  it("hashes PINs with a key, so the same PIN hashes differently under another secret", async () => {
    const a = await hashPin("secret-a", "123456");
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await hashPin("secret-a", "123456")).toBe(a);
    expect(await hashPin("secret-b", "123456")).not.toBe(a);
  });

  it("generates 6-digit PINs, keeping leading zeros and skipping biased values", () => {
    expect(generatePin()).toMatch(/^\d{6}$/);
    const values = [4_294_967_295, 42];
    expect(generatePin(() => values.shift()!)).toBe("000042");
  });
});

describe("managing PINs", () => {
  it("creates an event PIN that signs cashiers in, and shows it only once", async () => {
    const admin = await loginAdmin();
    const res = await createPin(admin, { role: "cashier", label: "Volunteers", pin: "246810" });
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created.plaintext).toBe("246810");
    expect(created.pin).toMatchObject({ role: "cashier", label: "Volunteers", createdBy: "Admin", revokedAt: null });

    const list = await json(await call("/api/admin/events/1/pins", { cookie: admin }));
    expect(list).toEqual({ pins: [created.pin], secrets: { event: true, admin: true }, currentPinId: null });
    expect(JSON.stringify(list)).not.toContain("246810");
    const stored = await db().prepare("SELECT pin_hash FROM access_pins").first<{ pin_hash: string }>();
    expect(stored!.pin_hash).not.toContain("246810");

    const login = await signIn("/api/session", "246810");
    expect(login.status).toBe(200);
    // ...but not the admin page.
    expect((await signIn("/api/admin/session", "246810")).status).toBe(401);
  });

  it("generates a random PIN when none is given", async () => {
    const admin = await loginAdmin();
    const { plaintext } = await json(await createPin(admin, { role: "cashier", label: "Bar" }));
    expect(plaintext).toMatch(/^\d{6}$/);
    expect((await signIn("/api/session", plaintext)).status).toBe(200);
  });

  it("creates admin PINs whose label names the admin in the audit trail", async () => {
    const admin = await loginAdmin();
    await createPin(admin, { role: "admin", label: "Jamie", pin: "975310" });
    const res = await signIn("/api/admin/session", "975310");
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ role: "admin", name: "Jamie" });
    const jamie = cookieFrom(res);
    const list = await json(await call("/api/admin/events/1/pins", { cookie: jamie }));
    expect(list.currentPinId).toBe(list.pins[0].id);
    const second = await json(await createPin(jamie, { role: "cashier", label: "Door", pin: "111222" }));
    expect(second.pin.createdBy).toBe("Jamie");
  });

  it("rejects a PIN that's already in use, by either role or a secret", async () => {
    const admin = await loginAdmin();
    await createPin(admin, { role: "cashier", label: "One", pin: "555666" });
    for (const pin of ["555666", PINS.admin, "246800"]) {
      const env = testEnv({ EVENT_PIN: "246800" });
      const res = await createPin(admin, { role: "admin", label: "Two", pin }, env);
      expect(res.status, pin).toBe(409);
      expect(await json(res)).toEqual({ error: "That PIN is already in use. Choose a different one." });
    }
  });

  it("validates new PINs", async () => {
    const admin = await loginAdmin();
    for (const body of [
      { role: "cashier", label: "Short", pin: "12345" },
      { role: "cashier", label: "Letters", pin: "12ab56" },
      { role: "boss", label: "Role" },
      { role: "cashier", label: "<b>" },
    ]) {
      expect((await createPin(admin, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("revokes a PIN, which stops new sign-ins and ends sessions it started", async () => {
    const admin = await loginAdmin();
    const { pin } = await json(await createPin(admin, { role: "cashier", label: "Old", pin: "800800" }));
    const cashier = cookieFrom(await signIn("/api/session", "800800"));
    expect((await call("/api/items", { cookie: cashier })).status).toBe(200);

    const res = await call(`/api/admin/pins/${pin.id}/revoke`, { method: "POST", cookie: admin, body: {} });
    expect(res.status).toBe(200);
    expect((await json(res)).pin).toMatchObject({ id: pin.id, revokedBy: "Admin" });
    expect((await call("/api/items", { cookie: cashier })).status).toBe(401);
    expect((await signIn("/api/session", "800800")).status).toBe(401);

    // A revoked PIN can be reused for a new one.
    expect((await createPin(admin, { role: "cashier", label: "New", pin: "800800" })).status).toBe(201);
    const list = await json(await call("/api/admin/events/1/pins", { cookie: admin }));
    expect(list.pins.map((p: { label: string }) => p.label)).toEqual(["New", "Old"]);
  });

  it("ends admin sessions when their PIN is revoked, but won't revoke your own", async () => {
    const admin = await loginAdmin();
    const { pin } = await json(await createPin(admin, { role: "admin", label: "Temp", pin: "121212" }));
    const temp = cookieFrom(await signIn("/api/admin/session", "121212"));
    const own = await call(`/api/admin/pins/${pin.id}/revoke`, { method: "POST", cookie: temp, body: {} });
    expect(own.status).toBe(409);
    expect(await json(own)).toEqual({ error: "You can't revoke the PIN you're signed in with" });

    await call(`/api/admin/pins/${pin.id}/revoke`, { method: "POST", cookie: admin, body: {} });
    expect((await call("/api/admin/events/1/report", { cookie: temp })).status).toBe(401);
  });

  it("returns 404 for an unknown PIN and 400 for a bad id", async () => {
    const admin = await loginAdmin();
    expect((await call("/api/admin/pins/999/revoke", { method: "POST", cookie: admin, body: {} })).status).toBe(404);
    expect((await call("/api/admin/pins/abc/revoke", { method: "POST", cookie: admin, body: {} })).status).toBe(400);
  });

  it("keeps the first revocation time when revoked twice", async () => {
    const admin = await loginAdmin();
    const { pin } = await json(await createPin(admin, { role: "cashier", label: "Twice", pin: "343434" }));
    const first = await revokePin(db(), pin.id, "A", new Date("2026-01-01T00:00:00Z"));
    const second = await revokePin(db(), pin.id, "B", new Date("2026-02-01T00:00:00Z"));
    expect(second).toEqual(first);
    expect(second).toMatchObject({ revokedAt: "2026-01-01T00:00:00.000Z", revokedBy: "A" });
  });

  it("works without an EVENT_PIN secret", async () => {
    const env = testEnv({ EVENT_PIN: undefined });
    expect((await signIn("/api/session", PINS.event, env)).status).toBe(401);
    const admin = cookieFrom(await signIn("/api/admin/session", PINS.admin, env));
    const list = await json(await call("/api/admin/events/1/pins", { cookie: admin, env }));
    expect(list.secrets).toEqual({ event: false, admin: true });
    await createPin(admin, { role: "cashier", label: "Only", pin: "909090" }, env);
    expect((await signIn("/api/session", "909090", env)).status).toBe(200);
  });

  it("surfaces unexpected database errors", async () => {
    const admin = await loginAdmin();
    const broken = testEnv({
      DB: new Proxy(db(), {
        get(target, prop) {
          if (prop !== "prepare") return Reflect.get(target, prop);
          return (sql: string) => {
            if (sql.startsWith("INSERT INTO access_pins")) throw new Error("disk full");
            return target.prepare(sql);
          };
        },
      }),
    });
    expect((await createPin(admin, { role: "cashier", label: "X", pin: "717171" }, broken)).status).toBe(500);
  });

  it("requires an admin session", async () => {
    expect((await call("/api/admin/events/1/pins")).status).toBe(401);
    expect((await call("/api/admin/events/1/pins", { body: { role: "cashier", label: "X" } })).status).toBe(401);
  });
});
