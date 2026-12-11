import type { ItemCreateInput } from "./schemas";

/**
 * The menu every new event starts with (the same as seeds/menu.sql, which seeds
 * the first event). PRICES ARE PLACEHOLDERS and stock starts at 0: set both on
 * /admin before the event.
 */
export const DEFAULT_MENU: Pick<
  ItemCreateInput,
  "name" | "category" | "priceCents" | "saleUnit" | "purchaseUnit" | "unitsPerPurchase" | "sortOrder"
>[] = [
  { name: "Beer", category: "bar", priceCents: 600, saleUnit: "can", purchaseUnit: "can", unitsPerPurchase: 1, sortOrder: 10 },
  { name: "Wine", category: "bar", priceCents: 800, saleUnit: "glass", purchaseUnit: "bottle", unitsPerPurchase: 5, sortOrder: 20 },
  { name: "Champagne", category: "bar", priceCents: 900, saleUnit: "glass", purchaseUnit: "bottle", unitsPerPurchase: 6, sortOrder: 30 },
  { name: "Hot Chocolate", category: "hot", priceCents: 300, saleUnit: "cup", purchaseUnit: "cup", unitsPerPurchase: 1, sortOrder: 40 },
  { name: "Coffee", category: "hot", priceCents: 200, saleUnit: "cup", purchaseUnit: "cup", unitsPerPurchase: 1, sortOrder: 50 },
  { name: "Tea", category: "hot", priceCents: 200, saleUnit: "cup", purchaseUnit: "cup", unitsPerPurchase: 1, sortOrder: 60 },
  { name: "Apple Cider", category: "hot", priceCents: 300, saleUnit: "cup", purchaseUnit: "cup", unitsPerPurchase: 1, sortOrder: 70 },
  { name: "Chips", category: "snack", priceCents: 200, saleUnit: "bag", purchaseUnit: "bag", unitsPerPurchase: 1, sortOrder: 80 },
  { name: "Cookies", category: "snack", priceCents: 200, saleUnit: "each", purchaseUnit: "each", unitsPerPurchase: 1, sortOrder: 90 },
];
