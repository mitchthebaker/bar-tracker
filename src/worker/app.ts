import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { z } from "zod";
import type { PublicConfig, SessionInfo } from "../shared/types";
import { constantTimeEqual } from "./crypto";
import { toCsv } from "./csv";
import { buildExportTables, buildReport, toCsvRows, toXlsxSheets } from "./report";
import { createItem, getSale, listAdminItems, listMenu, listSales, recordSale, updateItem, voidSale } from "./db";
import type { AppContext, Env } from "./env";
import { HttpError, jsonError } from "./http";
import { clientIp, rateLimit } from "./rate-limit";
import {
  adminLoginSchema,
  cashierLoginSchema,
  itemCreateSchema,
  itemUpdateSchema,
  saleSchema,
} from "./schemas";
import { COOKIE_NAMES, endSession, requireSession, SESSION_TTL_MS, startSession, verifySession } from "./session";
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

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "Invalid id");
  return id;
}

function exportFilename(ext: string, now = new Date()): string {
  return `gala-bar-export-${now.toISOString().slice(0, 10)}.${ext}`;
}

export function createApp() {
  const app = new Hono<AppContext>();
  const api = new Hono<AppContext>();

  api.use("*", secureHeaders());
  api.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  api.use("*", csrf());
  api.use("*", bodyLimit({ maxSize: 16 * 1024, onError: (c) => jsonError(c, 413, "Request too large") }));
  api.use("*", rateLimit("API_LIMITER", apiLimitKey));

  api.get("/health", (c) => c.json({ ok: true }));

  api.get("/config", (c) => {
    const config: PublicConfig = {
      eventName: c.env.EVENT_NAME || "Gala Bar",
      venmoHandle: c.env.VENMO_HANDLE ?? "",
    };
    return c.json(config);
  });

  // ---- Cashier session -------------------------------------------------
  api.post("/session", rateLimit("LOGIN_LIMITER", clientIp), async (c) => {
    const { pin, name } = await parseJson(c, cashierLoginSchema);
    if (!(await constantTimeEqual(c.env.SESSION_SECRET, pin, c.env.EVENT_PIN))) {
      return jsonError(c, 401, "Incorrect event PIN");
    }
    await startSession(c, { role: "cashier", name, deviceId: crypto.randomUUID(), exp: Date.now() + SESSION_TTL_MS });
    return c.json({ role: "cashier", name } satisfies SessionInfo);
  });

  api.get("/session", requireSession("cashier"), (c) =>
    c.json({ role: "cashier", name: c.get("session").name } satisfies SessionInfo),
  );

  api.delete("/session", (c) => {
    endSession(c, "cashier");
    return c.json({ ok: true });
  });

  // ---- Cashier operations ----------------------------------------------
  api.get("/items", requireSession("cashier"), async (c) =>
    c.json({ items: await listMenu(c.env.DB, lowStockThreshold(c.env)) }),
  );

  api.post("/sales", requireSession("cashier"), async (c) => {
    const input = await parseJson(c, saleSchema);
    const { sale, duplicate } = await recordSale(c.env.DB, c.get("session"), input);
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
    if (!(await constantTimeEqual(c.env.SESSION_SECRET, pin, c.env.ADMIN_PIN))) {
      return jsonError(c, 401, "Incorrect admin PIN");
    }
    await startSession(c, { role: "admin", name: "Admin", deviceId: crypto.randomUUID(), exp: Date.now() + SESSION_TTL_MS });
    return c.json({ role: "admin", name: "Admin" } satisfies SessionInfo);
  });

  api.delete("/admin/session", (c) => {
    endSession(c, "admin");
    return c.json({ ok: true });
  });

  const admin = new Hono<AppContext>();
  admin.use("*", requireSession("admin"));

  admin.get("/session", (c) => c.json({ role: "admin", name: c.get("session").name } satisfies SessionInfo));
  admin.get("/items", async (c) => c.json({ items: await listAdminItems(c.env.DB) }));
  admin.post("/items", async (c) => c.json({ item: await createItem(c.env.DB, await parseJson(c, itemCreateSchema)) }, 201));
  admin.patch("/items/:id", async (c) => {
    const id = parseId(c.req.param("id"));
    return c.json({ item: await updateItem(c.env.DB, id, await parseJson(c, itemUpdateSchema)) });
  });
  admin.get("/sales", async (c) => c.json({ sales: await listSales(c.env.DB, { limit: 50 }) }));
  admin.get("/sales/:id", async (c) => {
    const sale = await getSale(c.env.DB, c.req.param("id"));
    return sale ? c.json({ sale }) : jsonError(c, 404, "Sale not found");
  });
  admin.post("/sales/:id/void", async (c) =>
    c.json({ sale: await voidSale(c.env.DB, c.req.param("id"), c.get("session")) }),
  );
  admin.get("/report", async (c) => c.json(await buildReport(c.env.DB)));

  admin.get("/export.xlsx", async (c) => {
    const tables = await buildExportTables(c.env.DB, timeZone(c.env));
    return c.body(buildXlsx(toXlsxSheets(tables)), 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${exportFilename("xlsx")}"`,
    });
  });

  admin.get("/export/:table{(reconciliation|sales|lines)\\.csv}", async (c) => {
    const table = c.req.param("table").replace(".csv", "") as "reconciliation" | "sales" | "lines";
    const tables = await buildExportTables(c.env.DB, timeZone(c.env));
    return c.body(toCsv(toCsvRows(tables[table])), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFilename(`${table}.csv`)}"`,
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
