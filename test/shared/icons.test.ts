import { describe, expect, it } from "vitest";
import { guessIcon, ICON_LABELS, ITEM_ICONS } from "../../src/shared/icons";

describe("guessIcon", () => {
  it.each([
    ["Beer", "bar", "beer"],
    ["Hard Seltzer", "bar", "beer"],
    ["Wine", "bar", "wine"],
    ["Champagne", "bar", "wine"],
    ["Rosé", "bar", "wine"],
    ["Holiday Punch", "bar", "cocktail"],
    ["Hot Chocolate", "hot", "hot-drink"],
    ["Coffee", "hot", "hot-drink"],
    ["Tea", "hot", "hot-drink"],
    ["Apple Cider", "hot", "hot-drink"],
    ["Bottled Water", "bar", "water"],
    ["Lemonade", "bar", "soda"],
    ["Chocolate Milk", "snack", "milk"],
    ["Cookies", "snack", "cookie"],
    ["Chips", "snack", "popcorn"],
    ["Pretzel", "snack", "popcorn"],
    ["Chocolate Bar", "snack", "candy"],
    ["Cupcake", "snack", "cake"],
    ["Donuts", "snack", "donut"],
    ["Ice Cream", "snack", "ice-cream"],
    ["Hot Dog", "snack", "sandwich"],
    ["Pizza Slice", "snack", "pizza"],
    ["Fruit Cup", "snack", "fruit"],
  ] as const)("%s (%s) -> %s", (name, category, icon) => {
    expect(guessIcon(name, category)).toBe(icon);
  });

  it("falls back to the category, matching whole words only", () => {
    expect(guessIcon("House Special", "bar")).toBe("cocktail");
    expect(guessIcon("Mystery Mug", "hot")).toBe("hot-drink");
    expect(guessIcon("Tealights", "snack")).toBe("food");
  });

  it("has a label for every icon", () => {
    expect(Object.keys(ICON_LABELS).sort()).toEqual([...ITEM_ICONS].sort());
  });
});
