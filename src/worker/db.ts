import type { Category } from "../shared/categories";
import type { ItemIcon } from "../shared/icons";
import { computeInventory, stockLevel } from "../shared/inventory";
import type { AccessPin, AdminItem, CashierSummary, EventInfo, MenuItem, PinRole, Sale, SaleLine } from "../shared/types";
import { DEFAULT_MENU } from "./default-menu";
import { HttpError } from "./http";
import type { EventUpdateInput, ImageType, ItemCreateInput, ItemUpdateInput, PinCreateInput, SaleInput } from "./schemas";
import type { CashierSession, Session } from "./session";

// ---- Events ---------------------------------------------------------

interface EventRow {
  id: number;
  name: string;
  created_at: string;
  archived_at: string | null;
}

const toEvent = (row: EventRow): EventInfo => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
  archivedAt: row.archived_at,
});

/** Open events first (oldest first), then archived ones. */
export async function listEvents(db: D1Database): Promise<EventInfo[]> {
  const { results } = await db.prepare("SELECT * FROM events ORDER BY archived_at IS NOT NULL, id").all<EventRow>();
  return results.map(toEvent);
}

export async function getEvent(db: D1Database, id: number): Promise<EventInfo | null> {
  const row = await db.prepare("SELECT * FROM events WHERE id = ?").bind(id).first<EventRow>();
  return row && toEvent(row);
}

/** Where the EVENT_PIN secret signs cashiers in: the oldest open event. */
export async function firstOpenEventId(db: D1Database): Promise<number | null> {
  const row = await db.prepare("SELECT id FROM events WHERE archived_at IS NULL ORDER BY id LIMIT 1").first<{ id: number }>();
  return row?.id ?? null;
}

const eventNameTaken = (name: string) => new HttpError(409, `An event named "${name}" already exists`);

/** Creates an event that starts with the default menu (no stock), in one transaction. */
export async function createEvent(db: D1Database, name: string): Promise<EventInfo> {
  const keys = ["name", "category", "priceCents", "saleUnit", "purchaseUnit", "unitsPerPurchase", "sortOrder"] as const;
  const itemSql = `INSERT INTO items (event_id, ${keys.map((k) => ITEM_COLUMNS[k]).join(", ")})
                   VALUES ((SELECT id FROM events WHERE name = ?), ${keys.map(() => "?").join(", ")})`;
  try {
    await db.batch([
      db.prepare("INSERT INTO events (name) VALUES (?)").bind(name),
      ...DEFAULT_MENU.map((item) => db.prepare(itemSql).bind(name, ...keys.map((k) => item[k]))),
    ]);
  } catch (err) {
    if (isUniqueViolation(err)) throw eventNameTaken(name);
    throw err;
  }
  const row = await db.prepare("SELECT * FROM events WHERE name = ?").bind(name).first<EventRow>();
  return toEvent(row!);
}

/** Renames and/or archives (true) or restores (false) an event. */
export async function updateEvent(db: D1Database, id: number, input: EventUpdateInput, now = new Date()): Promise<EventInfo> {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (input.name !== undefined) {
    sets.push("name = ?");
    values.push(input.name);
  }
  if (input.archived !== undefined) {
    // Archiving again keeps the original time.
    sets.push(input.archived ? "archived_at = COALESCE(archived_at, ?)" : "archived_at = NULL");
    if (input.archived) values.push(now.toISOString());
  }
  try {
    const result = await db.prepare(`UPDATE events SET ${sets.join(", ")} WHERE id = ?`).bind(...values, id).run();
    if (result.meta.changes === 0) throw new HttpError(404, "Event not found");
  } catch (err) {
    if (isUniqueViolation(err)) throw eventNameTaken(input.name!);
    throw err;
  }
  return (await getEvent(db, id))!;
}

// ---- Items ------------------------------------------------------------

interface ItemRow {
  id: number;
  name: string;
  category: Category;
  price_cents: number;
  sale_unit: string;
  purchase_unit: string;
  units_per_purchase: number;
  starting_qty: number;
  ending_count: number | null;
  active: number;
  sort_order: number;
  icon: ItemIcon | null;
  image_updated_at: string | null;
  sold_units: number;
  revenue_cents: number;
}

interface SaleRow {
  id: string;
  cashier: string;
  device_id: string;
  total_cents: number;
  item_count: number;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
}

interface LineRow {
  sale_id: string;
  item_id: number;
  item_name: string;
  qty: number;
  unit_price_cents: number;
  line_total_cents: number;
}

const ITEM_WITH_SALES_SQL = `
  SELECT i.*,
         img.updated_at AS image_updated_at,
         COALESCE(SUM(CASE WHEN s.voided_at IS NULL THEN l.qty END), 0)              AS sold_units,
         COALESCE(SUM(CASE WHEN s.voided_at IS NULL THEN l.line_total_cents END), 0) AS revenue_cents
    FROM items i
    LEFT JOIN sale_lines l ON l.item_id = i.id
    LEFT JOIN sales s      ON s.id = l.sale_id
    LEFT JOIN item_images img ON img.item_id = i.id
`;
const ITEM_ORDER_SQL = "GROUP BY i.id ORDER BY i.sort_order, i.name";

function toAdminItem(row: ItemRow): AdminItem {
  const inv = computeInventory({
    startingQty: row.starting_qty,
    unitsPerPurchase: row.units_per_purchase,
    soldUnits: row.sold_units,
    endingCount: row.ending_count,
  });
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    priceCents: row.price_cents,
    saleUnit: row.sale_unit,
    purchaseUnit: row.purchase_unit,
    unitsPerPurchase: row.units_per_purchase,
    startingQty: row.starting_qty,
    endingCount: row.ending_count,
    active: row.active === 1,
    sortOrder: row.sort_order,
    icon: row.icon,
    imageVersion: row.image_updated_at,
    soldUnits: row.sold_units,
    revenueCents: row.revenue_cents,
    remainingUnits: inv.remainingUnits,
    expectedRemaining: inv.expectedRemaining,
    variance: inv.variance,
  };
}

export async function listAdminItems(db: D1Database, eventId: number): Promise<AdminItem[]> {
  const { results } = await db
    .prepare(`${ITEM_WITH_SALES_SQL} WHERE i.event_id = ? ${ITEM_ORDER_SQL}`)
    .bind(eventId)
    .all<ItemRow>();
  return results.map(toAdminItem);
}

export async function getAdminItem(db: D1Database, id: number): Promise<AdminItem | null> {
  const row = await db.prepare(`${ITEM_WITH_SALES_SQL} WHERE i.id = ? GROUP BY i.id`).bind(id).first<ItemRow>();
  return row ? toAdminItem(row) : null;
}

export async function listMenu(db: D1Database, eventId: number, lowThreshold: number): Promise<MenuItem[]> {
  const items = await listAdminItems(db, eventId);
  return items
    .filter((i) => i.active)
    .map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      priceCents: i.priceCents,
      saleUnit: i.saleUnit,
      icon: i.icon,
      imageVersion: i.imageVersion,
      remainingUnits: i.remainingUnits,
      stock: stockLevel(i.remainingUnits, lowThreshold),
    }));
}

const ITEM_COLUMNS: Record<keyof ItemCreateInput, string> = {
  name: "name",
  category: "category",
  priceCents: "price_cents",
  saleUnit: "sale_unit",
  purchaseUnit: "purchase_unit",
  unitsPerPurchase: "units_per_purchase",
  startingQty: "starting_qty",
  endingCount: "ending_count",
  active: "active",
  sortOrder: "sort_order",
  icon: "icon",
};

function toColumnValue(value: unknown): unknown {
  return typeof value === "boolean" ? (value ? 1 : 0) : value;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

export async function createItem(db: D1Database, eventId: number, input: ItemCreateInput): Promise<AdminItem> {
  const keys = Object.keys(ITEM_COLUMNS) as (keyof ItemCreateInput)[];
  const sql = `INSERT INTO items (event_id, ${keys.map((k) => ITEM_COLUMNS[k]).join(", ")})
               VALUES (?, ${keys.map(() => "?").join(", ")}) RETURNING id`;
  try {
    const row = await db
      .prepare(sql)
      .bind(eventId, ...keys.map((k) => toColumnValue(input[k])))
      .first<{ id: number }>();
    return (await getAdminItem(db, row!.id))!;
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, `An item named "${input.name}" already exists`);
    throw err;
  }
}

export async function updateItem(db: D1Database, id: number, input: ItemUpdateInput): Promise<AdminItem> {
  const keys = Object.keys(input) as (keyof ItemUpdateInput)[];
  const assignments = keys.map((k) => `${ITEM_COLUMNS[k]} = ?`).join(", ");
  try {
    const result = await db
      .prepare(`UPDATE items SET ${assignments}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`)
      .bind(...keys.map((k) => toColumnValue(input[k])), id)
      .run();
    if (result.meta.changes === 0) throw new HttpError(404, "Item not found");
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, `An item named "${input.name}" already exists`);
    throw err;
  }
  return (await getAdminItem(db, id))!;
}

export interface ItemImage {
  contentType: ImageType;
  data: Uint8Array<ArrayBuffer>;
}

export async function getItemImage(db: D1Database, itemId: number): Promise<ItemImage | null> {
  const row = await db
    .prepare("SELECT content_type, data FROM item_images WHERE item_id = ?")
    .bind(itemId)
    .first<{ content_type: ImageType; data: ArrayBuffer | number[] }>();
  // D1 returns BLOBs as arrays of byte values; Uint8Array accepts either form.
  return row && { contentType: row.content_type, data: new Uint8Array(row.data) };
}

async function requireItem(db: D1Database, id: number): Promise<void> {
  const row = await db.prepare("SELECT id FROM items WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "Item not found");
}

/** Adds or replaces an item's photo. */
export async function setItemImage(db: D1Database, itemId: number, image: ItemImage): Promise<AdminItem> {
  await requireItem(db, itemId);
  await db
    .prepare(
      `INSERT INTO item_images (item_id, content_type, data) VALUES (?, ?, ?)
       ON CONFLICT (item_id) DO UPDATE
          SET content_type = excluded.content_type, data = excluded.data,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .bind(itemId, image.contentType, image.data)
    .run();
  return (await getAdminItem(db, itemId))!;
}

/** Removes an item's photo (the item shows its icon again). */
export async function deleteItemImage(db: D1Database, itemId: number): Promise<AdminItem> {
  await requireItem(db, itemId);
  await db.prepare("DELETE FROM item_images WHERE item_id = ?").bind(itemId).run();
  return (await getAdminItem(db, itemId))!;
}

function toSale(row: SaleRow, lines: LineRow[]): Sale {
  return {
    id: row.id,
    cashier: row.cashier,
    totalCents: row.total_cents,
    itemCount: row.item_count,
    createdAt: row.created_at,
    voidedAt: row.voided_at,
    voidedBy: row.voided_by,
    lines: lines
      .filter((l) => l.sale_id === row.id)
      .map(
        (l): SaleLine => ({
          itemId: l.item_id,
          itemName: l.item_name,
          qty: l.qty,
          unitPriceCents: l.unit_price_cents,
          lineTotalCents: l.line_total_cents,
        }),
      ),
  };
}

async function hydrateSales(db: D1Database, rows: SaleRow[]): Promise<Sale[]> {
  if (rows.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT * FROM sale_lines WHERE sale_id IN (${rows.map(() => "?").join(", ")}) ORDER BY item_name`,
    )
    .bind(...rows.map((r) => r.id))
    .all<LineRow>();
  return rows.map((r) => toSale(r, results));
}

async function getSaleRow(db: D1Database, id: string): Promise<SaleRow | null> {
  return db.prepare("SELECT * FROM sales WHERE id = ?").bind(id).first<SaleRow>();
}

export async function getSale(db: D1Database, id: string): Promise<Sale | null> {
  const row = await getSaleRow(db, id);
  return row ? (await hydrateSales(db, [row]))[0]! : null;
}

export interface RecordSaleResult {
  sale: Sale;
  duplicate: boolean;
}

/**
 * Records a sale atomically. Prices come from the database, never the client.
 * The client-supplied id makes the call idempotent: re-sending the same sale
 * (double tap, retry after a timeout) returns the original instead of
 * counting it twice.
 */
export async function recordSale(
  db: D1Database,
  session: CashierSession,
  input: SaleInput,
  now = new Date(),
): Promise<RecordSaleResult> {
  const existing = await getSaleRow(db, input.id);
  if (existing) return resolveDuplicate(db, existing, session);

  const ids = input.lines.map((l) => l.itemId);
  const { results: items } = await db
    .prepare(
      `SELECT id, name, price_cents FROM items
        WHERE active = 1 AND event_id = ? AND id IN (${ids.map(() => "?").join(", ")})`,
    )
    .bind(session.eventId, ...ids)
    .all<{ id: number; name: string; price_cents: number }>();
  const byId = new Map(items.map((i) => [i.id, i]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) throw new HttpError(400, "Some items are no longer available", { itemIds: missing });

  const lines = input.lines.map((l) => {
    const item = byId.get(l.itemId)!;
    return { ...l, name: item.name, price: item.price_cents, total: item.price_cents * l.qty };
  });
  const totalCents = lines.reduce((sum, l) => sum + l.total, 0);
  const itemCount = lines.reduce((sum, l) => sum + l.qty, 0);

  const statements = [
    db
      .prepare(
        `INSERT INTO sales (id, event_id, cashier, device_id, total_cents, item_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(input.id, session.eventId, session.name, session.deviceId, totalCents, itemCount, now.toISOString()),
    ...lines.map((l) =>
      db
        .prepare(
          `INSERT INTO sale_lines (sale_id, item_id, item_name, qty, unit_price_cents, line_total_cents)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(input.id, l.itemId, l.name, l.qty, l.price, l.total),
    ),
  ];
  try {
    await db.batch(statements); // D1 batches run as a single transaction.
  } catch (err) {
    // Lost a race with a concurrent request carrying the same id.
    const winner = isUniqueViolation(err) ? await getSaleRow(db, input.id) : null;
    if (winner) return resolveDuplicate(db, winner, session);
    throw err;
  }
  return { sale: (await getSale(db, input.id))!, duplicate: false };
}

async function resolveDuplicate(db: D1Database, row: SaleRow, session: Session): Promise<RecordSaleResult> {
  if (row.device_id !== session.deviceId) throw new HttpError(409, "Sale id already used");
  return { sale: (await hydrateSales(db, [row]))[0]!, duplicate: true };
}

/**
 * Voids a sale (kept for the audit trail, excluded from all totals).
 * Cashiers may only void sales made on their own device; admins may void any.
 */
export async function voidSale(db: D1Database, id: string, session: Session, now = new Date()): Promise<Sale> {
  const row = await getSaleRow(db, id);
  if (!row || (session.role === "cashier" && row.device_id !== session.deviceId)) {
    throw new HttpError(404, "Sale not found");
  }
  if (!row.voided_at) {
    const by = session.role === "admin" ? `${session.name} (admin)` : session.name;
    await db
      .prepare("UPDATE sales SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL")
      .bind(now.toISOString(), by, id)
      .run();
  }
  return (await getSale(db, id))!;
}

/** A device's sales (each cashier sign-in is a new device, in one event), or an event's. */
export async function listSales(
  db: D1Database,
  opts: { deviceId: string; limit: number } | { eventId: number; limit: number },
): Promise<Sale[]> {
  const [column, value] = "deviceId" in opts ? ["device_id", opts.deviceId] : ["event_id", opts.eventId];
  const { results } = await db
    .prepare(`SELECT * FROM sales WHERE ${column} = ? ORDER BY created_at DESC LIMIT ?`)
    .bind(value, opts.limit)
    .all<SaleRow>();
  return hydrateSales(db, results);
}

export async function listAllSales(db: D1Database, eventId: number): Promise<Sale[]> {
  const { results } = await db
    .prepare("SELECT * FROM sales WHERE event_id = ? ORDER BY created_at")
    .bind(eventId)
    .all<SaleRow>();
  return hydrateSalesInChunks(db, results);
}

/** D1 caps bound parameters per query, so large exports are hydrated in chunks. */
async function hydrateSalesInChunks(db: D1Database, rows: SaleRow[], chunk = 90): Promise<Sale[]> {
  const out: Sale[] = [];
  for (let i = 0; i < rows.length; i += chunk) out.push(...(await hydrateSales(db, rows.slice(i, i + chunk))));
  return out;
}

export async function salesTotals(db: D1Database, eventId: number) {
  const row = await db
    .prepare(
      `SELECT COUNT(CASE WHEN voided_at IS NULL THEN 1 END)                 AS sales_count,
              COUNT(voided_at)                                              AS voided_count,
              COALESCE(SUM(CASE WHEN voided_at IS NULL THEN item_count END), 0)  AS items_sold,
              COALESCE(SUM(CASE WHEN voided_at IS NULL THEN total_cents END), 0) AS revenue_cents
         FROM sales WHERE event_id = ?`,
    )
    .bind(eventId)
    .first<{ sales_count: number; voided_count: number; items_sold: number; revenue_cents: number }>();
  return {
    salesCount: row!.sales_count,
    voidedCount: row!.voided_count,
    itemsSold: row!.items_sold,
    revenueCents: row!.revenue_cents,
  };
}

export async function salesByCashier(db: D1Database, eventId: number): Promise<CashierSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT cashier, COUNT(*) AS sales_count, SUM(total_cents) AS revenue_cents
         FROM sales WHERE voided_at IS NULL AND event_id = ?
        GROUP BY cashier ORDER BY revenue_cents DESC, cashier`,
    )
    .bind(eventId)
    .all<{ cashier: string; sales_count: number; revenue_cents: number }>();
  return results.map((r) => ({ cashier: r.cashier, salesCount: r.sales_count, revenueCents: r.revenue_cents }));
}

// ---- Access PINs ------------------------------------------------------

interface PinRow {
  id: number;
  role: PinRole;
  label: string;
  pin_hash: string;
  created_at: string;
  created_by: string;
  revoked_at: string | null;
  revoked_by: string | null;
  event_id: number | null;
}

function toAccessPin(row: PinRow): AccessPin {
  return {
    id: row.id,
    role: row.role,
    label: row.label,
    createdAt: row.created_at,
    createdBy: row.created_by,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    eventId: row.event_id,
  };
}

/**
 * Admin PINs and one event's event PINs. Active PINs first, newest first;
 * revoked ones stay listed as an audit trail.
 */
export async function listPins(db: D1Database, eventId: number): Promise<AccessPin[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM access_pins WHERE role = 'admin' OR event_id = ?
        ORDER BY revoked_at IS NOT NULL, created_at DESC, id DESC`,
    )
    .bind(eventId)
    .all<PinRow>();
  return results.map(toAccessPin);
}

/**
 * The active PIN with this hash for the role, or null. An event PIN of an
 * archived event doesn't count.
 */
export async function findActivePin(
  db: D1Database,
  role: PinRole,
  pinHash: string,
): Promise<{ id: number; label: string; eventId: number | null } | null> {
  return db
    .prepare(
      `SELECT p.id, p.label, p.event_id AS eventId FROM access_pins p
         LEFT JOIN events e ON e.id = p.event_id
        WHERE p.pin_hash = ? AND p.role = ? AND p.revoked_at IS NULL AND e.archived_at IS NULL`,
    )
    .bind(pinHash, role)
    .first<{ id: number; label: string; eventId: number | null }>();
}

export async function isPinActive(db: D1Database, id: number, role: PinRole): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS ok FROM access_pins WHERE id = ? AND role = ? AND revoked_at IS NULL")
    .bind(id, role)
    .first<{ ok: number }>();
  return row !== null;
}

/**
 * A cashier session works while its event is open and, if it started with a
 * stored PIN, while that PIN is active. One query per request.
 */
export async function isCashierSessionActive(db: D1Database, eventId: number, pinId: number | null): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM events e
        WHERE e.id = ?1 AND e.archived_at IS NULL
          AND (?2 IS NULL OR EXISTS (
                SELECT 1 FROM access_pins p
                 WHERE p.id = ?2 AND p.role = 'cashier' AND p.revoked_at IS NULL AND p.event_id = e.id))`,
    )
    .bind(eventId, pinId)
    .first<{ ok: number }>();
  return row !== null;
}

export const PIN_IN_USE = "That PIN is already in use. Choose a different one.";

/** Creates a PIN; an event PIN signs in to `eventId`, an admin PIN to every event. */
export async function createPin(
  db: D1Database,
  input: Omit<PinCreateInput, "pin">,
  pinHash: string,
  createdBy: string,
  eventId: number,
): Promise<AccessPin> {
  try {
    const row = await db
      .prepare(
        "INSERT INTO access_pins (role, label, pin_hash, created_by, event_id) VALUES (?, ?, ?, ?, ?) RETURNING *",
      )
      .bind(input.role, input.label, pinHash, createdBy, input.role === "cashier" ? eventId : null)
      .first<PinRow>();
    return toAccessPin(row!);
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, PIN_IN_USE);
    throw err;
  }
}

/** Revokes a PIN. Sessions started with it stop working on their next request. */
export async function revokePin(db: D1Database, id: number, revokedBy: string, now = new Date()): Promise<AccessPin> {
  await db
    .prepare("UPDATE access_pins SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(now.toISOString(), revokedBy, id)
    .run();
  const row = await db.prepare("SELECT * FROM access_pins WHERE id = ?").bind(id).first<PinRow>();
  if (!row) throw new HttpError(404, "PIN not found");
  return toAccessPin(row);
}
