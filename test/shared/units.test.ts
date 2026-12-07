import { describe, expect, it } from "vitest";
import { pluralUnit } from "../../src/shared/units";

describe("pluralUnit", () => {
  it.each([
    [1, "glass", "glass"],
    [2, "glass", "glasses"],
    [0, "can", "cans"],
    [2.6, "bottle", "bottles"],
    [3, "each", "each"],
    [2, "box", "boxes"],
  ])("%d %s -> %s", (count, unit, expected) => {
    expect(pluralUnit(count, unit)).toBe(expected);
  });
});
