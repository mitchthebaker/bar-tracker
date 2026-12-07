/** "glass" -> "glasses", "can" -> "cans"; "each" and a count of exactly 1 stay as-is. */
export function pluralUnit(count: number, unit: string): string {
  if (count === 1 || /^each$/i.test(unit)) return unit;
  return /(s|x|z|ch|sh)$/i.test(unit) ? `${unit}es` : `${unit}s`;
}
