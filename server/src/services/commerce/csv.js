/** Minimal RFC 4180 reader/writer (quotes, escaped quotes, CRLF, BOM). */
function parseCsv(text, { maxRows = 5001 } = {}) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const s = String(text).replace(/^\uFEFF/, "");
  const pushCell = () => {
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    if (row.length > 1 || row[0].trim() !== "") rows.push(row);
    row = [];
  };
  while (i < s.length) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
      } else cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === "") inQuotes = true;
    else if (ch === ",") pushCell();
    else if (ch === "\n") pushRow();
    else if (ch === "\r") {
      if (s[i + 1] === "\n") i += 1;
      pushRow();
    } else cell += ch;
    i += 1;
    if (rows.length > maxRows) throw new Error("too_many_rows");
  }
  if (inQuotes) throw new Error("unterminated_quote");
  if (cell !== "" || row.length) pushRow();
  return rows;
}

/** Quote when needed and neutralise spreadsheet formula injection in text cells. */
function csvCell(value, { numeric = false } = {}) {
  let s = value === null || value === undefined ? "" : String(value);
  if (!numeric && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(header, rows, numericColumns = []) {
  const lines = [header.join(",")];
  for (const r of rows) lines.push(header.map((h) => csvCell(r[h], { numeric: numericColumns.includes(h) })).join(","));
  return lines.join("\r\n") + "\r\n";
}

module.exports = { parseCsv, csvCell, toCsv };
