/** All money is handled as integer cents to avoid floating point drift. */

const formatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export function formatCents(cents: number): string {
  return formatter.format(cents / 100);
}

/**
 * Parses a user-entered dollar amount ("8", "8.5", "$8.50") into cents.
 * Returns null when the input is not a valid non-negative amount with at most 2 decimals.
 */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Dollars as a plain number (for spreadsheet cells), e.g. 1250 -> 12.5 */
export function centsToDollars(cents: number): number {
  return cents / 100;
}
