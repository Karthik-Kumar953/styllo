const crypto = require("crypto");

const ID_RE = /^[a-f0-9]{24}$/;
const newId = () => crypto.randomBytes(12).toString("hex");
const isId = (v) => typeof v === "string" && ID_RE.test(v);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const clone = (o) => (o === undefined ? o : structuredClone(o));
const DAY_MS = 24 * 60 * 60 * 1000;

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const round1 = (n) => Math.round(n * 10) / 10;
const availableOf = (row) => (row ? Math.max(0, (row.onHand || 0) - (row.reserved || 0)) : 0);

/** Split a free-text query into at most 5 lowercase tokens. */
function tokenize(q) {
  return String(q || "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 5);
}

module.exports = { newId, isId, escapeRegex, clone, haversineKm, round1, availableOf, tokenize, DAY_MS };
