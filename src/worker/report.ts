import { CATEGORY_LABELS } from "../shared/categories";
import { centsToDollars } from "../shared/money";
import type { AdminItem, Report, Sale } from "../shared/types";
import type { CsvCell } from "./csv";
import { listAdminItems, listAllSales, salesByCashier, salesTotals } from "./db";
import type { XlsxCell, XlsxSheet } from "./xlsx";

export async function buildReport(db: D1Database, eventId: number, now = new Date()): Promise<Report> {
  const [totals, byCashier, items] = await Promise.all([
    salesTotals(db, eventId),
    salesByCashier(db, eventId),
    listAdminItems(db, eventId),
  ]);
  return { generatedAt: now.toISOString(), totals, byCashier, items };
}

/** Formats an ISO timestamp as "YYYY-MM-DD HH:mm:ss" in the event's time zone. */
export function formatLocalTime(iso: string, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

const money = (cents: number): XlsxCell => ({ value: centsToDollars(cents), style: "currency" });
const decimal = (n: number | null): XlsxCell => (n === null ? null : { value: n, style: "decimal" });

export interface ExportTables {
  reconciliation: XlsxCell[][];
  sales: XlsxCell[][];
  lines: XlsxCell[][];
}

export function reconciliationRows(items: AdminItem[]): XlsxCell[][] {
  return [
    [
      "Item",
      "Category",
      "Sale Unit",
      "Purchase Unit",
      "Sale Units per Purchase Unit",
      "Price",
      "Purchased (purchase units)",
      "Sold (sale units)",
      "Sold (purchase units)",
      "Expected Remaining (purchase units)",
      "Counted Remaining (purchase units)",
      "Variance (counted - expected)",
      "Revenue",
    ],
    ...items.map((i) => [
      i.name,
      CATEGORY_LABELS[i.category],
      i.saleUnit,
      i.purchaseUnit,
      i.unitsPerPurchase,
      money(i.priceCents),
      decimal(i.startingQty),
      i.soldUnits,
      decimal(Math.round((i.soldUnits / i.unitsPerPurchase) * 100) / 100),
      decimal(i.expectedRemaining),
      decimal(i.endingCount),
      decimal(i.variance),
      money(i.revenueCents),
    ]),
    [
      "TOTAL",
      null,
      null,
      null,
      null,
      null,
      null,
      items.reduce((s, i) => s + i.soldUnits, 0),
      null,
      null,
      null,
      null,
      money(items.reduce((s, i) => s + i.revenueCents, 0)),
    ],
  ];
}

const status = (s: Sale) => (s.voidedAt ? "VOIDED" : "Completed");

export function salesRows(sales: Sale[], timeZone: string): XlsxCell[][] {
  return [
    ["Sale ID", "Time (local)", "Time (UTC)", "Cashier", "Items", "Total", "Status", "Voided At (local)", "Voided By", "Details"],
    ...sales.map((s) => [
      s.id,
      formatLocalTime(s.createdAt, timeZone),
      s.createdAt,
      s.cashier,
      s.itemCount,
      money(s.totalCents),
      status(s),
      s.voidedAt ? formatLocalTime(s.voidedAt, timeZone) : null,
      s.voidedBy,
      s.lines.map((l) => `${l.qty} x ${l.itemName}`).join(", "),
    ]),
  ];
}

export function lineRows(sales: Sale[], timeZone: string): XlsxCell[][] {
  return [
    ["Sale ID", "Time (local)", "Cashier", "Item", "Qty", "Unit Price", "Line Total", "Status"],
    ...sales.flatMap((s) =>
      s.lines.map((l) => [
        s.id,
        formatLocalTime(s.createdAt, timeZone),
        s.cashier,
        l.itemName,
        l.qty,
        money(l.unitPriceCents),
        money(l.lineTotalCents),
        status(s),
      ]),
    ),
  ];
}

export async function buildExportTables(db: D1Database, timeZone: string, eventId: number): Promise<ExportTables> {
  const [items, sales] = await Promise.all([listAdminItems(db, eventId), listAllSales(db, eventId)]);
  return {
    reconciliation: reconciliationRows(items),
    sales: salesRows(sales, timeZone),
    lines: lineRows(sales, timeZone),
  };
}

export function toXlsxSheets(tables: ExportTables): XlsxSheet[] {
  return [
    { name: "Reconciliation", rows: tables.reconciliation },
    { name: "Sales", rows: tables.sales },
    { name: "Line Items", rows: tables.lines },
  ];
}

/** Flattens styled cells to plain values for CSV output. */
export function toCsvRows(rows: XlsxCell[][]): CsvCell[][] {
  return rows.map((row) => row.map((cell) => (cell !== null && typeof cell === "object" ? cell.value : cell)));
}
