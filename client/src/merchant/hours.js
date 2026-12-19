/** Opening hours helpers. Accepts an array or a day-keyed object from the API. */
export const DAYS = [
  { key: "mon", label: "Monday" },
  { key: "tue", label: "Tuesday" },
  { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" },
  { key: "fri", label: "Friday" },
  { key: "sat", label: "Saturday" },
  { key: "sun", label: "Sunday" },
];

export function defaultHours() {
  return DAYS.map((d) => ({ day: d.key, open: "10:00", close: "20:00", closed: d.key === "sun" }));
}

/** @returns {{day:string, open:string, close:string, closed:boolean}[]} always 7 rows. */
export function normalizeHours(raw) {
  if (!raw || (Array.isArray(raw) && !raw.length)) return defaultHours();
  const byDay = {};
  if (Array.isArray(raw)) {
    for (const r of raw) if (r && r.day) byDay[String(r.day).slice(0, 3).toLowerCase()] = r;
  } else if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) byDay[k.slice(0, 3).toLowerCase()] = v;
  }
  return DAYS.map((d) => {
    const r = byDay[d.key];
    if (!r) return { day: d.key, open: "10:00", close: "20:00", closed: true };
    return {
      day: d.key,
      open: r.open || "10:00",
      close: r.close || "20:00",
      closed: Boolean(r.closed) || r === null,
    };
  });
}

/** Validate rows; returns { [dayKey]: message }. */
export function validateHours(rows) {
  const errors = {};
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const r of rows) {
    if (r.closed) continue;
    if (!re.test(r.open) || !re.test(r.close)) errors[r.day] = "Use 24-hour times like 09:30.";
    else if (r.open >= r.close) errors[r.day] = "Closing time must be after opening time.";
  }
  return errors;
}

/** Keep the API's original shape (array vs object) when saving. */
export function serializeHours(rows, original) {
  if (original && !Array.isArray(original) && typeof original === "object") {
    return Object.fromEntries(rows.map((r) => [r.day, r.closed ? { closed: true } : { open: r.open, close: r.close }]));
  }
  return rows.map((r) => (r.closed ? { day: r.day, closed: true } : { day: r.day, open: r.open, close: r.close, closed: false }));
}
