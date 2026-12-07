export type CsvCell = string | number | null;

/**
 * Escapes a CSV cell (RFC 4180) and neutralises spreadsheet formula
 * injection: text starting with = + - @ (or tab/CR) is prefixed with a quote
 * so Excel/Sheets treat it as text, since cashier names are user-entered.
 */
export function csvCell(value: CsvCell): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: CsvCell[][]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
