import { describe, expect, it } from "vitest";
import { computeInventory, round2, stockLevel } from "../../src/shared/inventory";

describe("computeInventory", () => {
  it("converts bottles to glasses for wine (5 per bottle)", () => {
    const inv = computeInventory({ startingQty: 12, unitsPerPurchase: 5, soldUnits: 47, endingCount: null });
    expect(inv).toEqual({
      startingUnits: 60,
      remainingUnits: 13,
      soldInPurchaseUnits: 9.4,
      expectedRemaining: 2.6,
      variance: null,
    });
  });

  it("computes variance against the physical count (negative = missing)", () => {
    const inv = computeInventory({ startingQty: 6, unitsPerPurchase: 6, soldUnits: 30, endingCount: 0.5 });
    expect(inv.expectedRemaining).toBe(1);
    expect(inv.variance).toBe(-0.5);
  });

  it("handles partial starting bottles and overselling", () => {
    const inv = computeInventory({ startingQty: 1.5, unitsPerPurchase: 5, soldUnits: 9, endingCount: 0 });
    expect(inv.startingUnits).toBe(7);
    expect(inv.remainingUnits).toBe(-2);
    expect(inv.expectedRemaining).toBe(-0.3);
    expect(inv.variance).toBe(0.3);
  });

  it("avoids floating point noise", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(computeInventory({ startingQty: 0.7, unitsPerPurchase: 10, soldUnits: 0, endingCount: null }).startingUnits).toBe(7);
  });
});

describe("stockLevel", () => {
  it("classifies remaining units", () => {
    expect(stockLevel(0, 5)).toBe("out");
    expect(stockLevel(-3, 5)).toBe("out");
    expect(stockLevel(5, 5)).toBe("low");
    expect(stockLevel(6, 5)).toBe("ok");
  });
});
