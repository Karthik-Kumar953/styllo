const { E } = require("./errors");

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function str(v, { name, min = 0, max = 200, required = false, pattern, lower = false, upper = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw E.badRequest(`${name} is required.`);
    return undefined;
  }
  if (typeof v !== "string") throw E.badRequest(`${name} must be a string.`);
  let s = v.trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  if (lower) s = s.toLowerCase();
  if (upper) s = s.toUpperCase();
  if (s.length < Math.max(min, required ? 1 : 0)) throw E.badRequest(`${name} must be at least ${Math.max(min, 1)} characters.`);
  if (s.length > max) throw E.badRequest(`${name} must be at most ${max} characters.`);
  if (pattern && !pattern.test(s)) throw E.badRequest(`${name} has an invalid format.`);
  return s;
}

function int(v, { name, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER, required = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw E.badRequest(`${name} is required.`);
    return undefined;
  }
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n)) throw E.badRequest(`${name} must be a whole number.`);
  if (n < min || n > max) throw E.badRequest(`${name} must be between ${min} and ${max}.`);
  return n;
}

function num(v, { name, min = -Infinity, max = Infinity, required = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw E.badRequest(`${name} is required.`);
    return undefined;
  }
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw E.badRequest(`${name} must be a number.`);
  if (n < min || n > max) throw E.badRequest(`${name} must be between ${min} and ${max}.`);
  return n;
}

function oneOf(v, allowed, { name, required = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw E.badRequest(`${name} is required.`);
    return undefined;
  }
  if (!allowed.includes(v)) throw E.badRequest(`${name} must be one of: ${allowed.join(", ")}.`);
  return v;
}

function strArray(v, { name, maxItems = 20, maxLen = 40, lower = true } = {}) {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw E.badRequest(`${name} must be an array of strings.`);
  if (v.length > maxItems) throw E.badRequest(`${name} can have at most ${maxItems} entries.`);
  const out = [];
  for (const item of v) {
    const s = str(item, { name: `${name} entry`, max: maxLen, lower });
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Rupee amount (number or numeric string, at most 2 decimals) -> integer paise. */
function rupeesToPaise(v, { name, min = 0.01, max = 10_000_000, required = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw E.badRequest(`${name} is required.`);
    return undefined;
  }
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw E.badRequest(`${name} must be an amount in rupees.`);
  const paise = Math.round(n * 100);
  if (Math.abs(n * 100 - paise) > 1e-6) throw E.badRequest(`${name} can have at most 2 decimal places.`);
  if (n < min || n > max) throw E.badRequest(`${name} must be between ${min} and ${max} rupees.`);
  return paise;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

module.exports = { rupeesToPaise, str, int, num, oneOf, strArray, isPlainObject, EMAIL_RE };
