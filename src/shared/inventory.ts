/**
 * Inventory math. Purchases and physical counts are in *purchase units*
 * (e.g. bottles); sales are in *sale units* (e.g. glasses).
 * `unitsPerPurchase` converts between them (a 750 ml wine bottle = 5 glasses).
 */

export interface InventoryInput {
  startingQty: number; // purchase units
  unitsPerPurchase: number;
  soldUnits: number; // sale units, voided sales excluded
  endingCount: number | null; // purchase units, null until counted
}

export interface InventoryFigures {
  startingUnits: number; // sale units available at start
  remainingUnits: number; // sale units expected to be left
  soldInPurchaseUnits: number;
  expectedRemaining: number; // purchase units
  variance: number | null; // counted - expected, purchase units (negative = missing)
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computeInventory(input: InventoryInput): InventoryFigures {
  const { startingQty, unitsPerPurchase, soldUnits, endingCount } = input;
  const startingUnits = Math.floor(round2(startingQty * unitsPerPurchase));
  const soldInPurchaseUnits = round2(soldUnits / unitsPerPurchase);
  const expectedRemaining = round2(startingQty - soldUnits / unitsPerPurchase);
  return {
    startingUnits,
    remainingUnits: startingUnits - soldUnits,
    soldInPurchaseUnits,
    expectedRemaining,
    variance: endingCount === null ? null : round2(endingCount - expectedRemaining),
  };
}

export type StockLevel = "ok" | "low" | "out";

export function stockLevel(remainingUnits: number, lowThreshold: number): StockLevel {
  if (remainingUnits <= 0) return "out";
  if (remainingUnits <= lowThreshold) return "low";
  return "ok";
}
