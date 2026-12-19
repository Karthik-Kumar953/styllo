const { E } = require("./errors");
const { str, num, int, isPlainObject, EMAIL_RE } = require("./validate");
const { isId } = require("./util");
const { hashPassword } = require("../auth/passwords");
const { parsePassword, parseEmail, userView } = require("../auth/authService");

const MAX_STORES = 50;
const MAX_STAFF = 50;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const profileView = (m) => ({ _id: m._id, name: m.name, businessName: m.name, contactEmail: m.contactEmail || "", description: m.description || "", phone: m.phone || "", website: m.website || "", gstin: m.gstin || "", demo: Boolean(m.demo) });

async function getProfile(ctx, merchantId) {
  const m = await ctx.repo.getMerchant(merchantId);
  if (!m) throw E.notFound("Merchant");
  return profileView(m);
}

async function updateProfile(ctx, merchantId, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const patch = {};
  const bizName = body.businessName !== undefined ? body.businessName : body.name;
  if (bizName !== undefined) patch.name = str(bizName, { name: "businessName", min: 2, max: 120, required: true });
  for (const [k, max] of [["description", 1000], ["phone", 30], ["website", 300], ["gstin", 20], ["contactEmail", 254]]) {
    if (body[k] !== undefined) patch[k] = str(body[k] === null ? "" : body[k], { name: k, max }) ?? "";
  }
  if (patch.website && !/^https?:\/\/\S+$/i.test(patch.website)) throw E.badRequest("website must start with http:// or https://.");
  if (patch.contactEmail && !EMAIL_RE.test(patch.contactEmail)) throw E.badRequest("contactEmail is not valid.");
  const m = await ctx.repo.updateMerchant(merchantId, patch);
  if (!m) throw E.notFound("Merchant");
  return profileView(m);
}

function parseHours(hours) {
  if (!Array.isArray(hours) || hours.length > 7) throw E.badRequest("hours must be an array of up to 7 entries.");
  const seen = new Set();
  return hours.map((h, i) => {
    if (!isPlainObject(h)) throw E.badRequest(`hours[${i}] must be an object.`);
    const day = int(h.day, { name: `hours[${i}].day`, min: 0, max: 6, required: true });
    if (seen.has(day)) throw E.badRequest(`hours has day ${day} twice.`);
    seen.add(day);
    const closed = h.closed === true;
    const open = h.open === undefined ? "10:00" : h.open;
    const close = h.close === undefined ? "21:00" : h.close;
    if (!closed && (!TIME_RE.test(open) || !TIME_RE.test(close))) throw E.badRequest(`hours[${i}] open/close must be HH:MM.`);
    if (!closed && open >= close) throw E.badRequest(`hours[${i}] must close after it opens.`);
    return { day, open, close, closed };
  });
}

function parseStore(body, { creating }) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const patch = {};
  if (creating || body.name !== undefined) patch.name = str(body.name, { name: "name", max: 120, required: true });
  if (body.phone !== undefined) patch.phone = str(body.phone === null ? "" : body.phone, { name: "phone", max: 30 }) ?? "";
  if (body.address !== undefined) {
    if (!isPlainObject(body.address)) throw E.badRequest("address must be an object.");
    patch.address = {};
    for (const [k, max] of [["line1", 200], ["line2", 200], ["city", 80], ["state", 80], ["pincode", 12]]) {
      if (body.address[k] !== undefined) patch.address[k] = str(body.address[k] === null ? "" : body.address[k], { name: `address.${k}`, max }) ?? "";
    }
  }
  const lat = num(body.lat, { name: "lat", min: -90, max: 90 });
  const lng = num(body.lng, { name: "lng", min: -180, max: 180 });
  if ((lat === undefined) !== (lng === undefined)) throw E.badRequest("lat and lng must be given together.");
  if (lat !== undefined) patch.location = { type: "Point", coordinates: [lng, lat] };
  if (body.hours !== undefined) patch.hours = parseHours(body.hours);
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw E.badRequest("active must be true or false.");
    patch.active = body.active;
  }
  return patch;
}

const storeView = (s) => {
  const c = s.location && s.location.coordinates;
  return { _id: s._id, name: s.name, phone: s.phone || "", address: s.address || {}, lat: c ? c[1] : null, lng: c ? c[0] : null, hours: s.hours || [], active: s.active !== false, demo: Boolean(s.demo) };
};

async function listStores(ctx, merchantId) {
  return (await ctx.repo.listStores({ merchantId })).map(storeView);
}

async function createStore(ctx, merchantId, body) {
  const patch = parseStore(body, { creating: true });
  if ((await ctx.repo.listStores({ merchantId })).length >= MAX_STORES) throw E.conflict("store_limit", `A merchant can have at most ${MAX_STORES} stores.`);
  return storeView(await ctx.repo.createStore({ ...patch, merchantId: String(merchantId), demo: false }));
}

async function updateStore(ctx, merchantId, id, body) {
  if (!isId(id)) throw E.notFound("Store");
  const patch = parseStore(body, { creating: false });
  const current = await ctx.repo.getStore(id);
  if (!current || current.merchantId !== String(merchantId)) throw E.notFound("Store");
  if (patch.address) patch.address = { ...(current.address || {}), ...patch.address };
  const s = await ctx.repo.updateStore(id, merchantId, patch);
  if (!s) throw E.notFound("Store");
  return storeView(s);
}

async function listStaff(ctx, merchantId) {
  const memberships = await ctx.repo.listStaff(merchantId);
  const out = [];
  for (const m of memberships) {
    const u = await ctx.repo.getUserById(m.userId);
    if (u) out.push({ userId: u._id, name: u.name, email: u.email, role: m.role, active: u.active !== false && m.active !== false });
  }
  return out;
}

async function addStaff(ctx, merchantId, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const name = str(body.name, { name: "name", max: 120, required: true });
  const email = parseEmail(body.email);
  const password = parsePassword(body.password);
  if ((await ctx.repo.listStaff(merchantId)).length >= MAX_STAFF) throw E.conflict("staff_limit", `At most ${MAX_STAFF} staff accounts.`);
  let user;
  try {
    user = await ctx.repo.createUser({ name, email, passwordHash: await hashPassword(password), role: "merchant_staff", merchantId: String(merchantId) });
  } catch (err) {
    if (err.code === "duplicate") throw E.conflict("email_taken", "An account with this email already exists.");
    throw err;
  }
  try {
    await ctx.repo.createStaff({ merchantId: String(merchantId), userId: user._id, role: "staff" });
  } catch (err) {
    await ctx.repo.deleteUser(user._id);
    throw err;
  }
  return { ...userView(user), staffRole: "staff" };
}

async function deactivateStaff(ctx, merchantId, userId) {
  if (!isId(userId)) throw E.notFound("Staff member");
  const memberships = await ctx.repo.listStaff(merchantId);
  const m = memberships.find((x) => x.userId === userId);
  if (!m) throw E.notFound("Staff member");
  if (m.role === "owner") throw E.conflict("cannot_remove_owner", "The owner account cannot be removed.");
  await ctx.repo.updateStaff(merchantId, userId, { active: false });
  await ctx.repo.updateUser(userId, { active: false });
  return { deactivated: true };
}

module.exports = { getProfile, updateProfile, listStores, createStore, updateStore, listStaff, addStaff, deactivateStaff, storeView };
