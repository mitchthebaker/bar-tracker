import type { Category } from "../../shared/categories";
import type { ItemIcon } from "../../shared/icons";
import { parseDollarsToCents } from "../../shared/money";
import type { AdminItem } from "../../shared/types";

/** What the server accepts for an item. */
export interface ItemFormValues {
  name: string;
  category: Category;
  priceCents: number;
  saleUnit: string;
  purchaseUnit: string;
  unitsPerPurchase: number;
  startingQty: number;
  endingCount: number | null;
  active: boolean;
  sortOrder: number;
  icon: ItemIcon | null;
}

/** What's typed in the item form: text fields stay strings until saved. */
export interface ItemFormFields {
  name: string;
  category: Category;
  price: string;
  saleUnit: string;
  purchaseUnit: string;
  unitsPerPurchase: string;
  startingQty: string;
  endingCount: string;
  active: boolean;
  sortOrder: string;
  /** "" = automatic (picked from the name and category). */
  icon: ItemIcon | "";
}

export const NEW_ITEM_FIELDS: ItemFormFields = {
  name: "",
  category: "bar",
  price: "0.00",
  saleUnit: "glass",
  purchaseUnit: "bottle",
  unitsPerPurchase: "1",
  startingQty: "0",
  endingCount: "",
  active: true,
  sortOrder: "100",
  icon: "",
};

export function fieldsFromItem(item: AdminItem): ItemFormFields {
  return {
    name: item.name,
    category: item.category,
    price: (item.priceCents / 100).toFixed(2),
    saleUnit: item.saleUnit,
    purchaseUnit: item.purchaseUnit,
    unitsPerPurchase: String(item.unitsPerPurchase),
    startingQty: String(item.startingQty),
    endingCount: item.endingCount === null ? "" : String(item.endingCount),
    active: item.active,
    sortOrder: String(item.sortOrder),
    icon: item.icon ?? "",
  };
}

/** Parses the form; returns an error message instead when a field is invalid. */
export function parseItemFields(fields: ItemFormFields): ItemFormValues | string {
  const price = parseDollarsToCents(fields.price.trim());
  if (price === null) return "Price must be a dollar amount like 8 or 8.50";
  const num = (value: string) => (value.trim() === "" ? NaN : Number(value));
  const ending = fields.endingCount.trim();
  const values: ItemFormValues = {
    name: fields.name.trim(),
    category: fields.category,
    priceCents: price,
    saleUnit: fields.saleUnit.trim(),
    purchaseUnit: fields.purchaseUnit.trim(),
    unitsPerPurchase: num(fields.unitsPerPurchase),
    startingQty: num(fields.startingQty),
    endingCount: ending === "" ? null : Number(ending),
    active: fields.active,
    sortOrder: num(fields.sortOrder),
    icon: fields.icon || null,
  };
  if (!values.name) return "Name is required";
  if (!values.saleUnit || !values.purchaseUnit) return "Sold per and Bought per are required";
  const numbers = [values.unitsPerPurchase, values.startingQty, values.sortOrder, values.endingCount ?? 0];
  if (numbers.some((n) => !Number.isFinite(n) || n < 0)) return "Quantities must be zero or more";
  return values;
}
