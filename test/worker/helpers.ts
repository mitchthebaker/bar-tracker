import { env } from "cloudflare:workers";
import { createApp } from "../../src/worker/app";
import type { Env } from "../../src/worker/env";

export const BASE = "https://bar.test";
export const PINS = { event: "2468", admin: "135790" };

let ipCounter = 0;
/** Each login gets its own client IP so the login rate limiter doesn't trip across tests. */
export function freshIp(): string {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

export function testEnv(overrides: Partial<Env> = {}): Env {
  return { ...(env as unknown as Env), ...overrides };
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  cookie?: string;
  headers?: Record<string, string>;
  env?: Env;
  ip?: string;
}

const app = createApp();

export async function call(path: string, opts: CallOptions = {}): Promise<Response> {
  // Browsers send Origin on same-origin POST/DELETE; the CSRF check relies on it.
  const headers: Record<string, string> = { "CF-Connecting-IP": opts.ip ?? "192.0.2.1", Origin: BASE, ...opts.headers };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] ??= "application/json";
    body = JSON.stringify(opts.body);
  } else if (opts.rawBody !== undefined) {
    body = opts.rawBody;
  }
  const request = new Request(`${BASE}${path}`, { method: opts.method ?? (body ? "POST" : "GET"), headers, body });
  return app.fetch(request, opts.env ?? testEnv());
}

/** Turns Set-Cookie response headers into a Cookie request header. */
export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

export async function loginCashier(name = "Sam"): Promise<string> {
  const res = await call("/api/session", { body: { name, pin: PINS.event }, ip: freshIp() });
  if (res.status !== 200) throw new Error(`cashier login failed: ${res.status}`);
  return cookieFrom(res);
}

export async function loginAdmin(): Promise<string> {
  const res = await call("/api/admin/session", { body: { pin: PINS.admin }, ip: freshIp() });
  if (res.status !== 200) throw new Error(`admin login failed: ${res.status}`);
  return cookieFrom(res);
}

export async function resetDb(): Promise<void> {
  const db = (env as unknown as Env).DB;
  await db.batch([
    db.prepare("DELETE FROM sale_lines"),
    db.prepare("DELETE FROM sales"),
    db.prepare("DELETE FROM item_images"),
    db.prepare("DELETE FROM items"),
    db.prepare("DELETE FROM access_pins"),
    db.prepare("DELETE FROM sqlite_sequence WHERE name = 'items'"),
    // Event 1 (from the migration) stays, open and with its original name.
    db.prepare("DELETE FROM events WHERE id <> 1"),
    db.prepare("UPDATE events SET name = 'Holiday Show', archived_at = NULL WHERE id = 1"),
    db.prepare("UPDATE sqlite_sequence SET seq = 1 WHERE name = 'events'"),
  ]);
}

export interface SeedItem {
  /** Defaults to event 1. */
  eventId?: number;
  name: string;
  category?: "bar" | "hot" | "snack";
  priceCents: number;
  saleUnit?: string;
  purchaseUnit?: string;
  unitsPerPurchase?: number;
  startingQty?: number;
  active?: boolean;
  sortOrder?: number;
}

export async function seedItem(item: SeedItem): Promise<number> {
  const db = (env as unknown as Env).DB;
  const row = await db
    .prepare(
      `INSERT INTO items (event_id, name, category, price_cents, sale_unit, purchase_unit, units_per_purchase, starting_qty, active, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(
      item.eventId ?? 1,
      item.name,
      item.category ?? "bar",
      item.priceCents,
      item.saleUnit ?? "each",
      item.purchaseUnit ?? "each",
      item.unitsPerPurchase ?? 1,
      item.startingQty ?? 0,
      item.active === false ? 0 : 1,
      item.sortOrder ?? 0,
    )
    .first<{ id: number }>();
  return row!.id;
}

export function db(): D1Database {
  return (env as unknown as Env).DB;
}

export async function json<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}
