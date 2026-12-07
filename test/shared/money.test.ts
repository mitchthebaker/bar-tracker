import { describe, expect, it } from "vitest";
import { centsToDollars, formatCents, parseDollarsToCents } from "../../src/shared/money";

describe("formatCents", () => {
  it("formats integer cents as US dollars", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(850)).toBe("$8.50");
    expect(formatCents(123456)).toBe("$1,234.56");
  });
});

describe("parseDollarsToCents", () => {
  it.each([
    ["8", 800],
    ["8.5", 850],
    ["8.50", 850],
    ["$12.05", 1205],
    [" 0 ", 0],
  ])("parses %j", (input, cents) => {
    expect(parseDollarsToCents(input)).toBe(cents);
  });

  it.each(["", "abc", "-1", "1.234", "1,000", "$", "1."])("rejects %j", (input) => {
    expect(parseDollarsToCents(input)).toBeNull();
  });
});

describe("centsToDollars", () => {
  it("converts cents to a dollar number", () => {
    expect(centsToDollars(1250)).toBe(12.5);
  });
});
