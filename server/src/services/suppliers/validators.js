const { E } = require("../commerce/errors");
const { str, int, num, oneOf, strArray, isPlainObject, rupeesToPaise } = require("../commerce/validate");

const MAX_QTY = 10_000_000;

function body(v) {
  if (!isPlainObject(v)) throw E.badRequest("Request body must be a JSON object.");
  return v;
}

/** ISO date / datetime -> Date. `future` rejects dates in the past (relative to `now`). */
function date(v, { name, required = false, future = false, now = new Date() } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw E.badRequest(`${name} is required.`);
    return undefined;
  }
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) throw E.badRequest(`${name} must be a date (YYYY-MM-DD).`);
  const d = new Date(v.length === 10 ? `${v}T23:59:59.999Z` : v);
  if (Number.isNaN(d.getTime())) throw E.badRequest(`${name} is not a valid date.`);
  if (future && d.getTime() < now.getTime()) throw E.badRequest(`${name} must not be in the past.`);
  return d;
}

function location(v) {
  if (v === undefined || v === null) return { city: "", state: "", country: "India" };
  if (!isPlainObject(v)) throw E.badRequest("location must be an object.");
  return {
    city: str(v.city, { name: "location.city", max: 80 }) || "",
    state: str(v.state, { name: "location.state", max: 80 }) || "",
    country: str(v.country, { name: "location.country", max: 80 }) || "India",
  };
}

/** Certifications are always stored as self-declared; nobody verifies them. */
function certifications(v) {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw E.badRequest("certifications must be an array.");
  if (v.length > 15) throw E.badRequest("certifications can have at most 15 entries.");
  const out = [];
  for (const c of v) {
    const raw = isPlainObject(c) ? c.name : c;
    const name = str(raw, { name: "certification", max: 80, required: true });
    if (!out.some((o) => o.name.toLowerCase() === name.toLowerCase())) out.push({ name, selfDeclared: true });
  }
  return out;
}

/** A positive integer quantity. */
const qty = (v, name = "qty", opts = {}) => int(v, { name, min: 1, max: MAX_QTY, ...opts });

module.exports = { body, date, location, certifications, qty, str, int, num, oneOf, strArray, isPlainObject, rupeesToPaise, MAX_QTY };
