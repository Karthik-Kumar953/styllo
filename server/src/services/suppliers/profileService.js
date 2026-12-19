const { E } = require("../commerce/errors");
const { isId, tokenize } = require("../commerce/util");
const { hashPassword } = require("../auth/passwords");
const { parsePassword, parseEmail, userView } = require("../auth/authService");
const { SUPPLIER_TYPE_KEYS, SUPPLIER_TYPES, kindOfType } = require("./constants");
const V = require("./validators");

function parseProfileFields(b, { partial = false } = {}) {
  const out = {};
  const set = (k, v) => {
    if (v !== undefined) out[k] = v;
  };
  const type = V.oneOf(b.type, SUPPLIER_TYPE_KEYS, { name: "type", required: !partial });
  set("name", V.str(b.name !== undefined ? b.name : b.businessName, { name: "businessName", min: 2, max: 120, required: !partial }));
  if (type) {
    set("type", type);
    set("kind", kindOfType(type));
  }
  if (!partial || b.location !== undefined) set("location", V.location(b.location));
  set("capabilities", V.strArray(b.capabilities, { name: "capabilities", maxItems: 20, maxLen: 60 }) || (partial ? undefined : []));
  set("certifications", V.certifications(b.certifications) || (partial ? undefined : []));
  set("moq", V.int(b.moq, { name: "moq", min: 1, max: V.MAX_QTY }));
  set("leadTimeDays", V.int(b.leadTimeDays, { name: "leadTimeDays", min: 0, max: 365 }));
  set("description", V.str(b.description, { name: "description", max: 1000 }));
  set("contactEmail", V.str(b.contactEmail, { name: "contactEmail", max: 254, lower: true }));
  set("phone", V.str(b.phone, { name: "phone", max: 30 }));
  if (b.listed !== undefined) {
    if (typeof b.listed !== "boolean") throw E.badRequest("listed must be true or false.");
    out.listed = b.listed;
  }
  return out;
}

/** What other accounts (merchants) may see of a supplier. Never exposes the owning user id. */
function publicView(p) {
  const { userId, ...rest } = p;
  return { ...rest, typeLabel: (SUPPLIER_TYPES[p.type] || {}).label || p.type, canRespond: Boolean(userId) };
}

/** Self view for the supplier themself. */
function selfView(p) {
  return { ...publicView(p), userId: p.userId };
}

async function registerSupplier(sx, input) {
  const b = V.body(input);
  const name = V.str(b.contactName !== undefined ? b.contactName : b.name, { name: "name", max: 120, required: true });
  const email = parseEmail(b.email);
  const password = parsePassword(b.password);
  const fields = parseProfileFields({ ...b, name: b.businessName }, {});
  const { commerce } = sx;
  let user;
  try {
    user = await commerce.repo.createUser({ name, email, passwordHash: await hashPassword(password), role: "supplier" });
  } catch (err) {
    if (err.code === "duplicate") throw E.conflict("email_taken", "An account with this email already exists.");
    throw err;
  }
  let profile;
  try {
    profile = await sx.repo.insert("profiles", { userId: String(user._id), listed: true, active: true, demo: false, contactEmail: email, ...fields });
  } catch (err) {
    await commerce.repo.deleteUser(user._id);
    throw err;
  }
  return { user: userView(user), profile: selfView(profile) };
}

async function getOwnProfile(sx, userId) {
  const { items } = await sx.repo.find("profiles", { userId: String(userId) }, { limit: 1 });
  return items[0] || null;
}

async function updateOwnProfile(sx, profile, input) {
  const patch = parseProfileFields(V.body(input), { partial: true });
  if (patch.type && kindOfType(patch.type) !== profile.kind) {
    throw E.unprocessable("type_kind_locked", "A garment supplier cannot become a material supplier (the catalogs are separate). Create a new account instead.");
  }
  const updated = await sx.repo.update("profiles", profile._id, patch);
  return selfView(updated);
}

async function getPublicProfile(sx, id) {
  const p = isId(id) ? await sx.repo.get("profiles", id) : null;
  if (!p || p.active === false || p.listed === false) throw E.notFound("Supplier");
  return publicView(p);
}

/** Directory search for merchants. Text/capability matching is done in memory over listed suppliers. */
async function searchDirectory(sx, q = {}, { skip = 0, limit = 20 } = {}) {
  const filter = { active: true, listed: true };
  if (q.type) filter.type = V.oneOf(q.type, SUPPLIER_TYPE_KEYS, { name: "type" });
  if (q.kind) filter.kind = V.oneOf(q.kind, ["garment", "material"], { name: "kind" });
  const { items } = await sx.repo.find("profiles", filter, { sort: { name: 1 }, limit: 5000 });
  const tokens = tokenize(q.q);
  const city = q.city ? String(q.city).trim().toLowerCase() : "";
  const state = q.state ? String(q.state).trim().toLowerCase() : "";
  const cap = q.capability ? String(q.capability).trim().toLowerCase() : "";
  const cert = q.certification ? String(q.certification).trim().toLowerCase() : "";
  const maxMoq = V.int(q.maxMoq, { name: "maxMoq", min: 1 });
  const maxLead = V.int(q.maxLeadDays, { name: "maxLeadDays", min: 0 });
  const rows = items.filter((p) => {
    const loc = p.location || {};
    if (city && !String(loc.city || "").toLowerCase().includes(city)) return false;
    if (state && !String(loc.state || "").toLowerCase().includes(state)) return false;
    if (cap && !(p.capabilities || []).some((c) => c.toLowerCase().includes(cap))) return false;
    if (cert && !(p.certifications || []).some((c) => c.name.toLowerCase().includes(cert))) return false;
    if (maxMoq !== undefined && !(typeof p.moq === "number" && p.moq <= maxMoq)) return false;
    if (maxLead !== undefined && !(typeof p.leadTimeDays === "number" && p.leadTimeDays <= maxLead)) return false;
    if (q.respondingOnly === "1" || q.respondingOnly === "true") if (!p.userId) return false;
    if (tokens.length) {
      const hay = [p.name, p.description, loc.city, loc.state, ...(p.capabilities || [])].join(" ").toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  return { items: rows.slice(skip, skip + limit).map(publicView), total: rows.length };
}

module.exports = { registerSupplier, getOwnProfile, updateOwnProfile, getPublicProfile, searchDirectory, publicView, selfView };
