import { beforeEach, describe, expect, it } from "vitest";
import seedSql from "../../seeds/menu.sql?raw";
import { DEFAULT_MENU } from "../../src/worker/default-menu";
import { signSession } from "../../src/worker/session";
import { call, cookieFrom, db, freshIp, json, loginAdmin, loginCashier, PINS, resetDb, seedItem, testEnv } from "./helpers";

let admin: string;

beforeEach(async () => {
  await resetDb();
  admin = await loginAdmin();
});

const createEvent = async (name: string) =>
  (await json(await call("/api/admin/events", { cookie: admin, body: { name } }))).event as { id: number; name: string };

const patchEvent = (id: number, body: unknown) => call(`/api/admin/events/${id}`, { cookie: admin, method: "PATCH", body });

async function eventPin(eventId: number, pin: string, label = "Volunteers") {
  const res = await call(`/api/admin/events/${eventId}/pins`, { cookie: admin, body: { role: "cashier", label, pin } });
  expect(res.status).toBe(201);
  return (await json(res)).pin as { id: number; eventId: number | null };
}

async function cashierWith(pin: string, env = testEnv()) {
  const res = await call("/api/session", { body: { name: "Sam", pin }, ip: freshIp(), env });
  return { res, cookie: cookieFrom(res) };
}

const sale = (itemId: number) => ({ id: crypto.randomUUID(), lines: [{ itemId, qty: 1 }] });

describe("events", () => {
  it("starts with the event the migration made from the existing data", async () => {
    const { events } = await json(await call("/api/admin/events", { cookie: admin }));
    expect(events).toEqual([{ id: 1, name: "Holiday Show", createdAt: expect.any(String), archivedAt: null }]);
  });

  it("creates an event with the default menu and no stock", async () => {
    const res = await call("/api/admin/events", { cookie: admin, body: { name: "  Test night " } });
    expect(res.status).toBe(201);
    const { event } = await json(res);
    expect(event).toMatchObject({ name: "Test night", archivedAt: null });

    const { items } = await json(await call(`/api/admin/events/${event.id}/items`, { cookie: admin }));
    expect(items.map((i: { name: string }) => i.name)).toEqual(DEFAULT_MENU.map((i) => i.name));
    expect(items[1]).toMatchObject({ ...DEFAULT_MENU[1], startingQty: 0, endingCount: null, active: true, icon: null, imageVersion: null });

    const list = await json(await call("/api/admin/events", { cookie: admin }));
    expect(list.events.map((e: { name: string }) => e.name)).toEqual(["Holiday Show", "Test night"]);
  });

  it("keeps the default menu in step with the first event's seed", () => {
    for (const item of DEFAULT_MENU) {
      const sqlName = item.name.replace(/'/g, "''");
      const row = new RegExp(
        `\\(1, '${sqlName}',\\s*'${item.category}',\\s*${item.priceCents}, '${item.saleUnit}',\\s*'${item.purchaseUnit}',\\s*${item.unitsPerPurchase}, ${item.sortOrder}\\)`,
      );
      expect(seedSql, item.name).toMatch(row);
    }
    expect(seedSql.match(/^\s*\(1, '/gm)).toHaveLength(DEFAULT_MENU.length);
  });

  it("rejects duplicate and invalid names", async () => {
    const dup = await call("/api/admin/events", { cookie: admin, body: { name: "Holiday Show" } });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: 'An event named "Holiday Show" already exists' });
    // Nothing half-made: no second set of default items.
    const count = await db().prepare("SELECT COUNT(*) AS n FROM items").first<{ n: number }>();
    expect(count!.n).toBe(0);
    expect((await call("/api/admin/events", { cookie: admin, body: { name: " " } })).status).toBe(400);
  });

  it("renames, archives and restores, keeping the first archive time", async () => {
    const test = await createEvent("Test");
    const renamed = await json(await patchEvent(test.id, { name: "Dress rehearsal" }));
    expect(renamed.event).toMatchObject({ name: "Dress rehearsal", archivedAt: null });

    const archived = (await json(await patchEvent(test.id, { archived: true }))).event;
    expect(archived.archivedAt).toEqual(expect.any(String));
    const again = (await json(await patchEvent(test.id, { archived: true, name: "Rehearsal" }))).event;
    expect(again).toMatchObject({ name: "Rehearsal", archivedAt: archived.archivedAt });

    // Open events list first.
    const { events } = await json(await call("/api/admin/events", { cookie: admin }));
    expect(events.map((e: { id: number }) => e.id)).toEqual([1, test.id]);
    await patchEvent(1, { archived: true });
    await patchEvent(test.id, { archived: false });
    const reordered = await json(await call("/api/admin/events", { cookie: admin }));
    expect(reordered.events.map((e: { id: number; archivedAt: string | null }) => [e.id, e.archivedAt === null])).toEqual([
      [test.id, true],
      [1, false],
    ]);
  });

  it("validates event updates", async () => {
    await createEvent("Test");
    expect((await patchEvent(1, {})).status).toBe(400);
    expect((await patchEvent(1, { archived: "yes" })).status).toBe(400);
    const dup = await patchEvent(1, { name: "Test" });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: 'An event named "Test" already exists' });
    const missing = await patchEvent(999, { name: "X" });
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "Event not found" });
  });

  it("returns 404 for event routes of unknown events and 400 for bad ids", async () => {
    const missing = await call("/api/admin/events/999/report", { cookie: admin });
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "Event not found" });
    expect((await call("/api/admin/events/abc/items", { cookie: admin })).status).toBe(400);
  });

  it("is admin-only", async () => {
    const cashier = await loginCashier();
    expect((await call("/api/admin/events", { cookie: cashier })).status).toBe(401);
    expect((await call("/api/admin/events", { cookie: cashier, body: { name: "X" } })).status).toBe(401);
  });
});

describe("each event has its own menu, stock and sales", () => {
  it("keeps items, sales, reports and exports apart, while names repeat across events", async () => {
    const realBeer = await seedItem({ name: "Beer", priceCents: 600, startingQty: 48 });
    const test = await createEvent("Test");
    const testItems = (await json(await call(`/api/admin/events/${test.id}/items`, { cookie: admin }))).items;
    const testBeer = testItems.find((i: { name: string }) => i.name === "Beer");
    expect(testBeer.id).not.toBe(realBeer);

    // Same name twice in one event is still refused; in another event it's fine.
    const dup = await call(`/api/admin/events/${test.id}/items`, {
      cookie: admin,
      body: { name: "Beer", category: "bar", priceCents: 1, saleUnit: "can", purchaseUnit: "can", unitsPerPurchase: 1 },
    });
    expect(dup.status).toBe(409);

    // Editing the test event's stock leaves the real event alone.
    await call(`/api/admin/items/${testBeer.id}`, { cookie: admin, method: "PATCH", body: { startingQty: 5 } });
    const realItems = (await json(await call("/api/admin/events/1/items", { cookie: admin }))).items;
    expect(realItems).toHaveLength(1);
    expect(realItems[0]).toMatchObject({ name: "Beer", startingQty: 48 });

    // A cashier on the test event sees and sells only the test menu.
    await eventPin(test.id, "111111");
    const { res, cookie } = await cashierWith("111111");
    expect(await json(res)).toEqual({ role: "cashier", name: "Sam", eventName: "Test" });
    expect(await json(await call("/api/session", { cookie }))).toEqual({ role: "cashier", name: "Sam", eventName: "Test" });
    const menu = (await json(await call("/api/items", { cookie }))).items;
    expect(menu.map((i: { id: number }) => i.id)).toContain(testBeer.id);
    expect(menu.map((i: { id: number }) => i.id)).not.toContain(realBeer);

    const wrongEvent = await call("/api/sales", { cookie, body: sale(realBeer) });
    expect(wrongEvent.status).toBe(400);
    expect(await json(wrongEvent)).toMatchObject({ error: "Some items are no longer available" });
    expect((await call("/api/sales", { cookie, body: sale(testBeer.id) })).status).toBe(201);

    const testReport = await json(await call(`/api/admin/events/${test.id}/report`, { cookie: admin }));
    expect(testReport.totals).toMatchObject({ salesCount: 1, revenueCents: 600 });
    expect(testReport.byCashier).toEqual([{ cashier: "Sam", salesCount: 1, revenueCents: 600 }]);
    const realReport = await json(await call("/api/admin/events/1/report", { cookie: admin }));
    expect(realReport.totals).toMatchObject({ salesCount: 0, revenueCents: 0 });
    expect(realReport.byCashier).toEqual([]);

    expect((await json(await call(`/api/admin/events/${test.id}/sales`, { cookie: admin }))).sales).toHaveLength(1);
    expect((await json(await call("/api/admin/events/1/sales", { cookie: admin }))).sales).toHaveLength(0);
    const testCsv = await (await call(`/api/admin/events/${test.id}/export/sales.csv`, { cookie: admin })).text();
    expect(testCsv.trim().split("\r\n")).toHaveLength(2);
    const realCsv = await call("/api/admin/events/1/export/sales.csv", { cookie: admin });
    expect((await realCsv.text()).trim().split("\r\n")).toHaveLength(1);
    expect(realCsv.headers.get("Content-Disposition")).toContain('filename="bar-tracker-holiday-show-');
  });

  it("names export files after the event, falling back to its id", async () => {
    const symbols = await createEvent("!!!");
    const res = await call(`/api/admin/events/${symbols.id}/export.xlsx`, { cookie: admin });
    expect(res.headers.get("Content-Disposition")).toMatch(new RegExp(`filename="bar-tracker-event-${symbols.id}-\\d{4}-`));
  });
});

describe("event PINs", () => {
  it("lists admin PINs everywhere and event PINs only under their own event", async () => {
    const test = await createEvent("Test");
    const realPin = await eventPin(1, "111111", "Real");
    const testPin = await eventPin(test.id, "222222", "Test crew");
    expect([realPin.eventId, testPin.eventId]).toEqual([1, test.id]);
    const adminPin = (await json(await call(`/api/admin/events/${test.id}/pins`, { cookie: admin, body: { role: "admin", label: "Jamie" } }))).pin;
    expect(adminPin.eventId).toBeNull();

    const labels = async (id: number) =>
      (await json(await call(`/api/admin/events/${id}/pins`, { cookie: admin }))).pins.map((p: { label: string }) => p.label).sort();
    expect(await labels(1)).toEqual(["Jamie", "Real"]);
    expect(await labels(test.id)).toEqual(["Jamie", "Test crew"]);

    expect(await json((await cashierWith("111111")).res)).toMatchObject({ eventName: "Holiday Show" });
    expect(await json((await cashierWith("222222")).res)).toMatchObject({ eventName: "Test" });
  });

  it("archiving an event ends its cashiers' sessions and stops its PINs; restoring brings them back", async () => {
    const test = await createEvent("Test");
    await eventPin(test.id, "222222");
    const { cookie } = await cashierWith("222222");
    expect((await call("/api/items", { cookie })).status).toBe(200);

    await patchEvent(test.id, { archived: true });
    expect((await call("/api/items", { cookie })).status).toBe(401);
    const blocked = await cashierWith("222222");
    expect(blocked.res.status).toBe(401);
    expect(await json(blocked.res)).toEqual({ error: "Incorrect event PIN" });
    // Admin PINs aren't tied to an event.
    const adminPin = (await json(await call("/api/admin/events/1/pins", { cookie: admin, body: { role: "admin", label: "Jamie", pin: "333333" } }))).pin;
    expect(adminPin.eventId).toBeNull();
    expect((await call("/api/admin/session", { body: { pin: "333333" }, ip: freshIp() })).status).toBe(200);

    await patchEvent(test.id, { archived: false });
    expect((await call("/api/items", { cookie })).status).toBe(200);
    expect((await cashierWith("222222")).res.status).toBe(200);
  });

  it("a revoked event PIN ends its sessions as before", async () => {
    const pin = await eventPin(1, "111111");
    const { cookie } = await cashierWith("111111");
    await call(`/api/admin/pins/${pin.id}/revoke`, { cookie: admin, body: {} });
    expect((await call("/api/items", { cookie })).status).toBe(401);
  });
});

describe("the EVENT_PIN secret", () => {
  it("signs in to the oldest open event, and ends with that event's archiving", async () => {
    const test = await createEvent("Test");
    const first = await cashierWith(PINS.event);
    expect(await json(first.res)).toMatchObject({ eventName: "Holiday Show" });

    await patchEvent(1, { archived: true });
    expect((await call("/api/items", { cookie: first.cookie })).status).toBe(401);
    const next = await cashierWith(PINS.event);
    expect(await json(next.res)).toMatchObject({ eventName: "Test" });

    await patchEvent(test.id, { archived: true });
    const none = await cashierWith(PINS.event);
    expect(none.res.status).toBe(409);
    expect(await json(none.res)).toEqual({ error: "There's no open event to sign in to" });
  });
});

describe("sessions from before events", () => {
  it("must sign in again (their cookie names no event)", async () => {
    const token = await signSession(testEnv().SESSION_SECRET, {
      role: "cashier",
      name: "Sam",
      deviceId: "old-phone",
      exp: Date.now() + 60_000,
    });
    const res = await call("/api/items", { cookie: `bt_cashier=${token}` });
    expect(res.status).toBe(401);
  });
});
