/**
 * Minimal RFC 4180 CSV parsing + a preview validator for product import.
 * The server is the authority; this only lets the merchant see obvious
 * per-row problems before sending.
 */

/** Parse CSV text into rows of strings. Handles quotes, escaped quotes, CRLF. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  const result = rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
  // unterminated quote: surfaced as a parse problem via a sentinel property
  if (inQuotes) result.unterminatedQuote = true;
  return result;
}

export const REQUIRED_COLUMNS = ["name", "sku", "price"];
export const KNOWN_COLUMNS = [
  "name", "brand", "category", "colors", "pattern", "fabric", "description", "tags", "images", "status",
  "sku", "size", "color", "price",
];

/**
 * @returns {{ headers: string[], rows: {line:number, values:Object, errors:string[]}[],
 *            fileErrors: string[], validCount: number, errorCount: number, unknownColumns: string[] }}
 */
export function previewCsvImport(text, { maxRows = 5000 } = {}) {
  const parsed = parseCsv(text);
  const fileErrors = [];
  if (parsed.unterminatedQuote) fileErrors.push("A quoted value is never closed. Check for a missing closing quote.");
  if (!parsed.length) {
    return { headers: [], rows: [], fileErrors: [...fileErrors, "The file is empty."], validCount: 0, errorCount: 0, unknownColumns: [] };
  }
  const headers = parsed[0].map((h) => h.trim().toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length) fileErrors.push(`Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);
  const dupHeaders = headers.filter((h, i) => h && headers.indexOf(h) !== i);
  if (dupHeaders.length) fileErrors.push(`Duplicate column: ${[...new Set(dupHeaders)].join(", ")}.`);
  const unknownColumns = headers.filter((h) => h && !KNOWN_COLUMNS.includes(h));

  const body = parsed.slice(1);
  if (body.length > maxRows) fileErrors.push(`Too many rows (${body.length}). Import at most ${maxRows} at a time.`);
  if (!body.length) fileErrors.push("The file has a header but no product rows.");

  const seenSku = new Map();
  const rows = body.slice(0, maxRows).map((cells, idx) => {
    const line = idx + 2;
    const values = {};
    headers.forEach((h, c) => {
      if (h) values[h] = (cells[c] ?? "").trim();
    });
    const errors = [];
    if (cells.length > headers.length && cells.slice(headers.length).some((c) => c.trim())) {
      errors.push("More values than columns.");
    }
    if (!values.name) errors.push("Name is required.");
    if (!values.sku) errors.push("SKU is required.");
    else if (seenSku.has(values.sku)) errors.push(`Duplicate SKU (also on line ${seenSku.get(values.sku)}).`);
    else seenSku.set(values.sku, line);
    if (values.price === "" || values.price === undefined) errors.push("Price is required.");
    else if (!/^\d+(\.\d{1,2})?$/.test(values.price)) errors.push("Price must be a number like 1299 or 1299.50.");
    if (values.status && !["draft", "published"].includes(values.status.toLowerCase())) {
      errors.push('Status must be "draft" or "published".');
    }
    return { line, values, errors };
  });
  const errorCount = rows.filter((r) => r.errors.length).length;
  return { headers, rows, fileErrors, validCount: rows.length - errorCount, errorCount, unknownColumns };
}

/** Header-only template the merchant can download. */
export const CSV_TEMPLATE =
  "name,brand,category,colors,pattern,fabric,description,tags,images,status,sku,size,color,price\n" +
  'Linen shirt,Example Brand,shirt,"blue;white",solid,linen,Relaxed fit,"summer;casual",,draft,LS-001-M,M,blue,1499\n';
