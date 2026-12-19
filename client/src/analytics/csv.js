/**
 * CSV export for dashboard tables. Cells that start with a spreadsheet formula
 * character are prefixed with an apostrophe so opening the file in Excel or
 * Sheets cannot run a product name or store name as a formula.
 */

export function csvCell(value) {
  if (value === null || value === undefined) return "";
  let s = typeof value === "number" || typeof value === "boolean" ? String(value) : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * @param {{key: string, header: string, csv?: (row:any)=>any}[]} columns
 * @param {any[]} rows
 */
export function toCsv(columns, rows) {
  const head = columns.map((c) => csvCell(c.header)).join(",");
  const body = rows.map((row) => columns.map((c) => csvCell(c.csv ? c.csv(row) : row[c.key])).join(","));
  return `${[head, ...body].join("\r\n")}\r\n`;
}

/** Trigger a browser download. A BOM keeps non-Latin product names intact in Excel. */
export function downloadCsv(filename, csv) {
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
