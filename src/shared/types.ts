import type { Category } from "./categories";
import type { ItemIcon } from "./icons";
import type { StockLevel } from "./inventory";

/** What it takes to draw an item's picture. */
export interface ItemPicture {
  id: number;
  name: string;
  category: Category;
  /** The chosen icon; null picks one from the name and category (guessIcon). */
  icon: ItemIcon | null;
  /** Set when the item has an uploaded photo; changes on every upload. */
  imageVersion: string | null;
}

/** Item as shown on the cashier screen. */
export interface MenuItem extends ItemPicture {
  priceCents: number;
  saleUnit: string;
  remainingUnits: number;
  stock: StockLevel;
}

/** Item as managed on the admin page. */
export interface AdminItem extends ItemPicture {
  priceCents: number;
  saleUnit: string;
  purchaseUnit: string;
  unitsPerPurchase: number;
  startingQty: number;
  endingCount: number | null;
  active: boolean;
  sortOrder: number;
  soldUnits: number;
  revenueCents: number;
  remainingUnits: number;
  expectedRemaining: number;
  variance: number | null;
}

export interface SaleLine {
  itemId: number;
  itemName: string;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface Sale {
  id: string;
  cashier: string;
  totalCents: number;
  itemCount: number;
  createdAt: string;
  voidedAt: string | null;
  voidedBy: string | null;
  lines: SaleLine[];
}

export interface SessionInfo {
  role: "cashier" | "admin";
  name: string;
  /** Cashiers only: the event their PIN signed them in to. */
  eventName?: string;
}

/** An event: its own menu, stock, sales and event PINs (ADR-023). */
export interface EventInfo {
  id: number;
  name: string;
  createdAt: string;
  /** Archived events are hidden from the picker and can't be signed in to. */
  archivedAt: string | null;
}

export interface PublicConfig {
  eventName: string;
  venmoHandle: string;
}

export interface CashierSummary {
  cashier: string;
  salesCount: number;
  revenueCents: number;
}

export interface Report {
  generatedAt: string;
  totals: { salesCount: number; voidedCount: number; itemsSold: number; revenueCents: number };
  byCashier: CashierSummary[];
  items: AdminItem[];
}

export type PinRole = "cashier" | "admin";

/** A PIN created on the admin page. The PIN itself is never returned after creation. */
export interface AccessPin {
  id: number;
  role: PinRole;
  label: string;
  createdAt: string;
  createdBy: string;
  revokedAt: string | null;
  revokedBy: string | null;
  /** The event an event PIN signs in to; null for admin PINs (every event). */
  eventId: number | null;
}

export interface PinsResponse {
  /** Admin PINs, and the event PINs of the selected event. */
  pins: AccessPin[];
  /** Which PINs are also set as Worker secrets (EVENT_PIN, ADMIN_PIN). */
  secrets: { event: boolean; admin: boolean };
  /** The PIN this admin signed in with, or null for the ADMIN_PIN secret. */
  currentPinId: number | null;
}

export interface CreatedPin {
  pin: AccessPin;
  /** Shown once, right after creation. */
  plaintext: string;
}
