import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { z } from "zod";
import type { CreatedPin, EventInfo, PinRole, PinsResponse, PublicConfig, SessionInfo } from "../shared/types";
import { constantTimeEqual, generatePin, hashPin } from "./crypto";
import { toCsv } from "./csv";
import { buildExportTables, buildReport, toCsvRows, toXlsxSheets } from "./report";
import {
  createEvent,
  createItem,
  createPin,
  deleteItemImage,
  findActivePin,
  firstOpenEventId,
  getEvent,
  getItemImage,
  getSale,
  listAdminItems,
  listEvents,
  listMenu,
  listPins,
  listSales,
  PIN_IN_USE,
  recordSale,
  revokePin,
  setItemImage,
  updateEvent,
  updateItem,
  voidSale,
} from "./db";
import type { AppContext, Env } from "./env";
import { HttpError, jsonError } from "./http";
import { sniffImageType } from "./images";
import { clientIp, rateLimit } from "./rate-limit";
import {
  adminLoginSchema,
  cashierLoginSchema,
  eventCreateSchema,
  eventUpdateSchema,
  imageTypeSchema,
  itemCreateSchema,
  itemUpdateSchema,
  MAX_IMAGE_BYTES,
  pinCreateSchema,
  saleSchema,
} from "./schemas";
import {
  type CashierSession,
  COOKIE_NAMES,
  endSession,
  requireAnySession,
  requireSession,
  SESSION_TTL_MS,
  startSession,
  verifySession,
} from "./session";
import { buildXlsx } from "./xlsx";

const DEFAULT_TIMEZONE = "America/New_York";

async function parseJson<T extends z.ZodType>(c: Context<AppContext>, schema: T): Promise<z.infer<T>> {
  if (!c.req.header("Content-Type")?.startsWith("application/json")) {
    throw new HttpError(415, "Expected application/json");
  }
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new HttpError(
      400,
      "Invalid request",
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

function lowStockThreshold(env: Env): number {
  const n = Number(env.LOW_STOCK_THRESHOLD);
  return Number.isInteger(n) && n >= 0 ? n : 5;
}

function timeZone(env: Env): string {
  return env.EVENT_TIMEZONE || DEFAULT_TIMEZONE;
}

/** Per-device limiting once signed in (many devices can share one venue IP). */
async function apiLimitKey(c: Context<AppContext>): Promise<string> {
  for (const role of ["cashier", "admin"] as const) {
    const session = await verifySession(c.env.SESSION_SECRET, getCookie(c, COOKIE_NAMES[role]), role);
    if (session) return `device:${session.deviceId}`;
  }
  return `ip:${clientIp(c)}`;
}

function secretPin(env: Env, role: PinRole): string | undefined {
  return role === "admin" ? env.ADMIN_PIN : env.EVENT_PIN;
}

interface PinAuth {
  pinId: number | null;
  label: string | null;
  /** For event PINs: the event to sign in to. */
  eventId: number | null;
}

/**
 * Checks a PIN against the role's Worker secret, then against the PINs created
 * on the admin page. Returns who signed in, or null for a wrong PIN.
 */
async function authenticatePin(env: Env, role: PinRole, pin: string): Promise<PinAuth | null> {
  const secret = secretPin(env, role);
  if (secret && (await constantTimeEqual(env.SESSION_SECRET, pin, secret))) {
    if (role === "admin") return { pinId: null, label: null, eventId: null };
    // The EVENT_PIN secret predates events: it signs in to the oldest open one.
    const eventId = await firstOpenEventId(env.DB);
    if (eventId === null) throw new HttpError(409, "There's no open event to sign in to");
    return { pinId: null, label: null, eventId };
  }
  const row = await findActivePin(env.DB, role, await hashPin(env.SESSION_SECRET, pin));
  return row && { pinId: row.id, label: row.label, eventId: row.eventId };
}

/** The signed-in cashier's view of their session. */
async function cashierInfo(c: Context<AppContext>, session: CashierSession): Promise<SessionInfo> {
  const event = await getEvent(c.env.DB, session.eventId);
  return { role: "cashier", name: session.name, eventName: event!.name };
}

const cashierSession = (c: Context<AppContext>) => c.get("session") as CashierSession;

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Invalid id");
  return id;
}

/** Photo uploads are the one request body allowed to be bigger than JSON. */
const IMAGE_UPLOAD_PATH = /^\/api\/admin\/items\/[^/]+\/image$/;

/** "bar-tracker-holiday-show-2026-12-12.xlsx" */
function exportFilename(event: EventInfo, ext: string, now = new Date()): string {
  const slug = event.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `event-${event.id}`;
  return `bar-tracker-${slug}-${now.toISOString().slice(0, 10)}.${ext}`;
}

export function createApp() {
  const app = new Hono<AppContext>();
  const api = new Hono<AppContext>();

  api.use("*", secureHeaders());
  api.use("*", async (c, next) => {
    await next();
    // Only item photos set their own caching (their URLs change with each upload).
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  api.use("*", csrf());
  const tooLarge = (c: Context<AppContext>) => jsonError(c, 413, "Request too large");
  const jsonBodyLimit = bodyLimit({ maxSize: 16 * 1024, onError: tooLarge });
  const imageBodyLimit = bodyLimit({ maxSize: MAX_IMAGE_BYTES, onError: tooLarge });
  api.use("*", (c, next) =>
    (c.req.method === "PUT" && IMAGE_UPLOAD_PATH.test(c.req.path) ? imageBodyLimit : jsonBodyLimit)(c, next),
  );
  api.use("*", rateLimit("API_LIMITER", apiLimitKey));

  api.get("/health", (c) => c.json({ ok: true }));

  api.get("/config", (c) => {
    const config: PublicConfig = {
      eventName: c.env.EVENT_NAME || "Bar Tracker",
      venmoHandle: c.env.VENMO_HANDLE ?? "",
    };
    return c.json(config);
  });

  // ---- Cashier session -------------------------------------------------
  api.post("/session", rateLimit("LOGIN_LIMITER", clientIp), async (c) => {
    const { pin, name } = await parseJson(c, cashierLoginSchema);
    const auth = await authenticatePin(c.env, "cashier", pin);
    if (!auth) return jsonError(c, 401, "Incorrect event PIN");
    const exp = Date.now() + SESSION_TTL_MS;
    const session: CashierSession = {
      role: "cashier",
      name,
      deviceId: crypto.randomUUID(),
      exp,
      pinId: auth.pinId,
      eventId: auth.eventId!,
    };
    await startSession(c, session);
    return c.json(await cashierInfo(c, session));
  });

  api.get("/session", requireSession("cashier"), async (c) => c.json(await cashierInfo(c, cashierSession(c))));

  api.delete("/session", (c) => {
    endSession(c, "cashier");
    return c.json({ ok: true });
  });

  // ---- Cashier operations ----------------------------------------------
  api.get("/items", requireSession("cashier"), async (c) =>
    c.json({ items: await listMenu(c.env.DB, cashierSession(c).eventId, lowStockThreshold(c.env)) }),
  );

  // Item photos, for both the cashier screen and the admin page. The URL carries
  // the photo's version (?v=), so browsers can keep each version for good.
  api.get("/items/:id/image", requireAnySession, async (c) => {
    const image = await getItemImage(c.env.DB, parseId(c.req.param("id")));
    if (!image) return jsonError(c, 404, "No photo for this item");
    return c.body(image.data, 200, {
      "Content-Type": image.contentType,
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });

  api.post("/sales", requireSession("cashier"), async (c) => {
    const input = await parseJson(c, saleSchema);
    const { sale, duplicate } = await recordSale(c.env.DB, cashierSession(c), input);
    return c.json({ sale, duplicate }, duplicate ? 200 : 201);
  });

  api.get("/sales/recent", requireSession("cashier"), async (c) =>
    c.json({ sales: await listSales(c.env.DB, { deviceId: c.get("session").deviceId, limit: 10 }) }),
  );

  api.post("/sales/:id/void", requireSession("cashier"), async (c) =>
    c.json({ sale: await voidSale(c.env.DB, c.req.param("id"), c.get("session")) }),
  );

  // ---- Admin -----------------------------------------------------------
  api.post("/admin/session", rateLimit("LOGIN_LIMITER", clientIp), async (c) => {
    const { pin } = await parseJson(c, adminLoginSchema);
    const auth = await authenticatePin(c.env, "admin", pin);
    if (!auth) return jsonError(c, 401, "Incorrect admin PIN");
    // An admin PIN's label is the admin's name in the audit trail.
    const name = auth.label ?? "Admin";
    const exp = Date.now() + SESSION_TTL_MS;
    await startSession(c, { role: "admin", name, deviceId: crypto.randomUUID(), exp, pinId: auth.pinId });
    return c.json({ role: "admin", name } satisfies SessionInfo);
  });

  api.delete("/admin/session", (c) => {
    endSession(c, "admin");
    return c.json({ ok: true });
  });

  const admin = new Hono<AppContext>();
  admin.use("*", requireSession("admin"));

  admin.get("/session", (c) => c.json({ role: "admin", name: c.get("session").name } satisfies SessionInfo));

  // ---- Events (ADR-023) ----
  admin.get("/events", async (c) => c.json({ events: await listEvents(c.env.DB) }));
  admin.post("/events", async (c) => {
    const { name } = await parseJson(c, eventCreateSchema);
    return c.json({ event: await createEvent(c.env.DB, name) }, 201);
  });
  admin.patch("/events/:id", async (c) => {
    const id = parseId(c.req.param("id"));
    return c.json({ event: await updateEvent(c.env.DB, id, await parseJson(c, eventUpdateSchema)) });
  });

  // Everything scoped to one event lives under /events/:eventId.
  admin.use("/events/:eventId/*", async (c, next) => {
    const event = await getEvent(c.env.DB, parseId(c.req.param("eventId")!));
    if (!event) return jsonError(c, 404, "Event not found");
    c.set("event", event);
    await next();
  });
  const eventId = (c: Context<AppContext>) => c.get("event").id;

  admin.get("/events/:eventId/items", async (c) => c.json({ items: await listAdminItems(c.env.DB, eventId(c)) }));
  admin.post("/events/:eventId/items", async (c) =>
    c.json({ item: await createItem(c.env.DB, eventId(c), await parseJson(c, itemCreateSchema)) }, 201),
  );
  admin.get("/events/:eventId/sales", async (c) =>
    c.json({ sales: await listSales(c.env.DB, { eventId: eventId(c), limit: 50 }) }),
  );
  admin.get("/events/:eventId/report", async (c) => c.json(await buildReport(c.env.DB, eventId(c))));

  // Items, sales and PINs have ids of their own, so these need no event.
  admin.patch("/items/:id", async (c) => {
    const id = parseId(c.req.param("id"));
    return c.json({ item: await updateItem(c.env.DB, id, await parseJson(c, itemUpdateSchema)) });
  });
  // The body is the image itself (the browser has already shrunk it).
  admin.put("/items/:id/image", async (c) => {
    const id = parseId(c.req.param("id"));
    const type = imageTypeSchema.safeParse(c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase());
    if (!type.success) throw new HttpError(415, "Upload a JPEG, PNG or WebP image");
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (sniffImageType(data) !== type.data) throw new HttpError(400, "That file isn't a valid image");
    return c.json({ item: await setItemImage(c.env.DB, id, { contentType: type.data, data }) });
  });
  admin.delete("/items/:id/image", async (c) =>
    c.json({ item: await deleteItemImage(c.env.DB, parseId(c.req.param("id"))) }),
  );
  admin.get("/sales/:id", async (c) => {
    const sale = await getSale(c.env.DB, c.req.param("id"));
    return sale ? c.json({ sale }) : jsonError(c, 404, "Sale not found");
  });
  admin.post("/sales/:id/void", async (c) =>
    c.json({ sale: await voidSale(c.env.DB, c.req.param("id"), c.get("session")) }),
  );

  admin.get("/events/:eventId/pins", async (c) =>
    c.json({
      pins: await listPins(c.env.DB, eventId(c)),
      secrets: { event: Boolean(c.env.EVENT_PIN), admin: Boolean(c.env.ADMIN_PIN) },
      currentPinId: c.get("session").pinId ?? null,
    } satisfies PinsResponse),
  );
  // An event PIN signs in to this event; an admin PIN works for every event.
  admin.post("/events/:eventId/pins", async (c) => {
    const { pin: chosen, ...input } = await parseJson(c, pinCreateSchema);
    const pin = chosen ?? generatePin();
    // A PIN must identify exactly one role, so it can't match either secret.
    for (const role of ["cashier", "admin"] as const) {
      const secret = secretPin(c.env, role);
      if (secret && (await constantTimeEqual(c.env.SESSION_SECRET, pin, secret))) throw new HttpError(409, PIN_IN_USE);
    }
    const hash = await hashPin(c.env.SESSION_SECRET, pin);
    const created = await createPin(c.env.DB, input, hash, c.get("session").name, eventId(c));
    return c.json({ pin: created, plaintext: pin } satisfies CreatedPin, 201);
  });
  admin.post("/pins/:id/revoke", async (c) => {
    const id = parseId(c.req.param("id"));
    if (c.get("session").pinId === id) throw new HttpError(409, "You can't revoke the PIN you're signed in with");
    return c.json({ pin: await revokePin(c.env.DB, id, c.get("session").name) });
  });

  admin.get("/events/:eventId/export.xlsx", async (c) => {
    const tables = await buildExportTables(c.env.DB, timeZone(c.env), eventId(c));
    return c.body(buildXlsx(toXlsxSheets(tables)), 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${exportFilename(c.get("event"), "xlsx")}"`,
    });
  });

  admin.get("/events/:eventId/export/:table{(reconciliation|sales|lines)\\.csv}", async (c) => {
    const table = c.req.param("table").replace(".csv", "") as "reconciliation" | "sales" | "lines";
    const tables = await buildExportTables(c.env.DB, timeZone(c.env), eventId(c));
    return c.body(toCsv(toCsvRows(tables[table])), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFilename(c.get("event"), `${table}.csv`)}"`,
    });
  });

  api.route("/admin", admin);
  api.all("*", (c) => jsonError(c, 404, "Not found"));

  app.route("/api", api);
  app.onError((err, c) => {
    if (err instanceof HttpError) return jsonError(c, err.status, err.message, err.details);
    if (err instanceof HTTPException) return jsonError(c, err.status, "Request rejected");
    console.error(err);
    return jsonError(c, 500, "Something went wrong");
  });
  // Anything that isn't an API route is a static file.
  app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));
  return app;
}
