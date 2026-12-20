/** CSV writer with spreadsheet-formula-injection protection (OWASP "CSV injection"). */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  // Cells starting with = + - @ TAB CR can run as formulas in Excel/Sheets: neutralise with a leading apostrophe.
  // (Plain negative numbers such as -500.00 are left alone: they are not formulas.)
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s))) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(headers: string[], rows: unknown[][]): string {
  return '﻿' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; // BOM so Excel reads UTF-8
}
