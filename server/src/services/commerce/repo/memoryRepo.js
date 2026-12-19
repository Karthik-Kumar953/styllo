const { newId, clone, tokenize } = require("../util");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });

/**
 * In-memory repository. Every method body runs without awaiting, so each one
 * is atomic with respect to the others (single-threaded JS), which is the
 * same guarantee the Mongo repository gets from conditional updates.
 */
function createMemoryRepo({ now = () => new Date() } = {}) {
  const T = {
    users: new Map(),
    merchants: new Map(),
    stores: new Map(),
    staff: new Map(),
    products: new Map(),
    variants: new Map(),
    inventory: new Map(), // key variantId|storeId
    movements: new Map(),
    reservations: new Map(),
    events: [],
  };

  const order = new Map(); // insertion order, used as the tie-break when timestamps match
  let seq = 0;
  const ord = (d) => order.get(d._id) || 0;
  const stamp = (doc, withUpdated = true) => {
    const t = now();
    const out = { ...doc, _id: doc._id || newId(), createdAt: doc.createdAt || t };
    order.set(out._id, ++seq);
    if (withUpdated) out.updatedAt = t;
    return out;
  };
  const get = (map, id) => (map.has(String(id)) ? clone(map.get(String(id))) : null);
  const invKey = (variantId, storeId) => `${variantId}|${storeId}`;
  const page = (arr, skip = 0, limit = arr.length) => arr.slice(skip, skip + limit).map(clone);

  const repo = {
    kind: "memory",
    async ready() {},

    // users
    async createUser(doc) {
      const email = String(doc.email).toLowerCase();
      for (const u of T.users.values()) if (u.email === email) throw dup("email");
      const u = stamp({ active: true, demo: false, ...doc, email });
      T.users.set(u._id, u);
      return clone(u);
    },
    async getUserById(id) {
      return get(T.users, id);
    },
    async getUserByEmail(email) {
      const e = String(email).toLowerCase();
      for (const u of T.users.values()) if (u.email === e) return clone(u);
      return null;
    },
    async updateUser(id, patch) {
      const u = T.users.get(String(id));
      if (!u) return null;
      Object.assign(u, patch, { updatedAt: now() });
      return clone(u);
    },
    async deleteUser(id) {
      return T.users.delete(String(id));
    },

    // merchants
    async createMerchant(doc) {
      const m = stamp({ active: true, demo: false, ...doc });
      T.merchants.set(m._id, m);
      return clone(m);
    },
    async getMerchant(id) {
      return get(T.merchants, id);
    },
    async getMerchantsByIds(ids) {
      return ids.map((id) => get(T.merchants, id)).filter(Boolean);
    },
    /** Compensation only (a registration that failed half way). Returns whether a row was removed. */
    async deleteMerchant(id) {
      return T.merchants.delete(String(id));
    },
    async updateMerchant(id, patch) {
      const m = T.merchants.get(String(id));
      if (!m) return null;
      Object.assign(m, patch, { updatedAt: now() });
      return clone(m);
    },

    // stores
    async createStore(doc) {
      const s = stamp({ active: true, demo: false, hours: [], ...doc });
      T.stores.set(s._id, s);
      return clone(s);
    },
    async getStore(id) {
      return get(T.stores, id);
    },
    async listStores({ merchantId, ids, active } = {}) {
      let all = [...T.stores.values()];
      if (merchantId) all = all.filter((s) => s.merchantId === String(merchantId));
      if (ids) {
        const set = new Set(ids.map(String));
        all = all.filter((s) => set.has(s._id));
      }
      if (active !== undefined) all = all.filter((s) => s.active === active);
      all.sort((a, b) => a.name.localeCompare(b.name));
      return all.map(clone);
    },
    async updateStore(id, merchantId, patch) {
      const s = T.stores.get(String(id));
      if (!s || s.merchantId !== String(merchantId)) return null;
      Object.assign(s, patch, { updatedAt: now() });
      return clone(s);
    },

    // staff memberships
    async createStaff(doc) {
      for (const s of T.staff.values()) if (s.merchantId === doc.merchantId && s.userId === doc.userId) throw dup("staff");
      const s = stamp({ active: true, ...doc });
      T.staff.set(s._id, s);
      return clone(s);
    },
    /** Compensation only. Returns whether a membership was removed. */
    async deleteStaff(merchantId, userId) {
      for (const [id, s] of T.staff) {
        if (s.merchantId === String(merchantId) && s.userId === String(userId)) return T.staff.delete(id);
      }
      return false;
    },
    async listStaff(merchantId) {
      return [...T.staff.values()].filter((s) => s.merchantId === String(merchantId)).map(clone);
    },
    async updateStaff(merchantId, userId, patch) {
      for (const s of T.staff.values()) {
        if (s.merchantId === String(merchantId) && s.userId === String(userId)) {
          Object.assign(s, patch, { updatedAt: now() });
          return clone(s);
        }
      }
      return null;
    },

    // products
    async createProduct(doc) {
      const p = stamp({ status: "draft", demo: false, colors: [], tags: [], images: [], suggestedFields: [], ...doc });
      T.products.set(p._id, p);
      return clone(p);
    },
    async getProduct(id) {
      return get(T.products, id);
    },
    async findProducts({ merchantId, status, ids, category, q, name, brand } = {}, { skip = 0, limit = 1000 } = {}) {
      const tokens = tokenize(q);
      if (q && !tokens.length) return { items: [], total: 0 }; // punctuation-only text matches nothing
      const idSet = ids ? new Set(ids.map(String)) : null;
      let all = [...T.products.values()].filter((p) => {
        if (merchantId && p.merchantId !== String(merchantId)) return false;
        if (status && p.status !== status) return false;
        if (idSet && !idSet.has(p._id)) return false;
        if (category && p.category !== String(category).toLowerCase()) return false;
        if (name !== undefined && p.name.toLowerCase() !== String(name).toLowerCase()) return false;
        if (brand !== undefined && (p.brand || "").toLowerCase() !== String(brand).toLowerCase()) return false;
        return tokens.every((t) =>
          [p.name, p.brand, p.category, ...(p.tags || []), ...(p.colors || [])].some((f) => String(f || "").toLowerCase().includes(t)),
        );
      });
      all.sort((a, b) => b.updatedAt - a.updatedAt || ord(b) - ord(a));
      return { items: page(all, skip, limit), total: all.length };
    },
    async updateProduct(id, merchantId, patch) {
      const p = T.products.get(String(id));
      if (!p || p.merchantId !== String(merchantId)) return null;
      Object.assign(p, patch, { updatedAt: now() });
      return clone(p);
    },
    async deleteProduct(id, merchantId) {
      const p = T.products.get(String(id));
      if (!p || p.merchantId !== String(merchantId)) return false;
      return T.products.delete(String(id));
    },

    // variants
    async createVariant(doc) {
      for (const v of T.variants.values()) if (v.merchantId === doc.merchantId && v.sku === doc.sku) throw dup("sku");
      const v = stamp({ demo: false, ...doc });
      T.variants.set(v._id, v);
      return clone(v);
    },
    async getVariant(id) {
      return get(T.variants, id);
    },
    async getVariantBySku(merchantId, sku) {
      for (const v of T.variants.values()) if (v.merchantId === String(merchantId) && v.sku === sku) return clone(v);
      return null;
    },
    async listVariants({ merchantId, productId, productIds, ids } = {}) {
      const pids = productIds ? new Set(productIds.map(String)) : null;
      const vids = ids ? new Set(ids.map(String)) : null;
      return [...T.variants.values()]
        .filter((v) => {
          if (merchantId && v.merchantId !== String(merchantId)) return false;
          if (productId && v.productId !== String(productId)) return false;
          if (pids && !pids.has(v.productId)) return false;
          if (vids && !vids.has(v._id)) return false;
          return true;
        })
        .sort((a, b) => a.createdAt - b.createdAt || ord(a) - ord(b))
        .map(clone);
    },
    async updateVariant(id, merchantId, patch) {
      const v = T.variants.get(String(id));
      if (!v || v.merchantId !== String(merchantId)) return null;
      if (patch.sku && patch.sku !== v.sku) {
        for (const o of T.variants.values()) if (o.merchantId === v.merchantId && o.sku === patch.sku) throw dup("sku");
      }
      Object.assign(v, patch, { updatedAt: now() });
      return clone(v);
    },
    async deleteVariant(id, merchantId) {
      const v = T.variants.get(String(id));
      if (!v || v.merchantId !== String(merchantId)) return false;
      return T.variants.delete(String(id));
    },

    // inventory
    /**
     * Atomically add onHand/reserved deltas to a variant x store row. Applies
     * only if afterwards onHand >= 0, reserved >= 0 and onHand >= reserved;
     * otherwise returns null and changes nothing. A missing row is created
     * when the result is valid and positive.
     */
    async applyInventoryDelta({ merchantId, variantId, storeId, onHand = 0, reserved = 0 }) {
      const key = invKey(variantId, storeId);
      const row = T.inventory.get(key);
      const base = row || { onHand: 0, reserved: 0 };
      const nextOn = base.onHand + onHand;
      const nextRes = base.reserved + reserved;
      if (nextOn < 0 || nextRes < 0 || nextOn < nextRes) return null;
      if (!row) {
        if (nextOn === 0 && nextRes === 0) return null;
        const r = stamp({ merchantId: String(merchantId), variantId: String(variantId), storeId: String(storeId), onHand: nextOn, reserved: nextRes, lowStockThreshold: 3 });
        T.inventory.set(key, r);
        return clone(r);
      }
      row.onHand = nextOn;
      row.reserved = nextRes;
      row.updatedAt = now();
      return clone(row);
    },
    async getInventoryRow(variantId, storeId) {
      const r = T.inventory.get(invKey(variantId, storeId));
      return r ? clone(r) : null;
    },
    async listInventory({ merchantId, storeId, variantIds, storeIds } = {}) {
      const vids = variantIds ? new Set(variantIds.map(String)) : null;
      const sids = storeIds ? new Set(storeIds.map(String)) : null;
      return [...T.inventory.values()]
        .filter((r) => {
          if (merchantId && r.merchantId !== String(merchantId)) return false;
          if (storeId && r.storeId !== String(storeId)) return false;
          if (vids && !vids.has(r.variantId)) return false;
          if (sids && !sids.has(r.storeId)) return false;
          return true;
        })
        .map(clone);
    },
    async upsertThreshold({ merchantId, variantId, storeId, lowStockThreshold }) {
      const key = invKey(variantId, storeId);
      let r = T.inventory.get(key);
      if (!r) {
        r = stamp({ merchantId: String(merchantId), variantId: String(variantId), storeId: String(storeId), onHand: 0, reserved: 0, lowStockThreshold });
        T.inventory.set(key, r);
      } else {
        r.lowStockThreshold = lowStockThreshold;
        r.updatedAt = now();
      }
      return clone(r);
    },
    async deleteInventoryForVariant(variantId) {
      for (const [k, r] of T.inventory) if (r.variantId === String(variantId)) T.inventory.delete(k);
    },

    // movements (append-only; deleteMovement exists only to roll back a claim
    // whose stock change was rejected)
    async insertMovement(doc) {
      for (const m of T.movements.values()) if (m.merchantId === doc.merchantId && m.idempotencyKey === doc.idempotencyKey) throw dup("idempotencyKey");
      const m = stamp(doc, false);
      T.movements.set(m._id, m);
      return clone(m);
    },
    /** Flip a claimed ledger row to applied:true once its stock change landed. Returns the row, or null when unknown. */
    async markMovementApplied(id) {
      const m = T.movements.get(String(id));
      if (!m) return null;
      m.applied = true;
      return clone(m);
    },
    async getMovementByKey(merchantId, key) {
      for (const m of T.movements.values()) if (m.merchantId === String(merchantId) && m.idempotencyKey === key) return clone(m);
      return null;
    },
    async deleteMovement(id) {
      return T.movements.delete(String(id));
    },
    async listMovements({ merchantId, variantId, storeId, since, reasons, skip = 0, limit = 100 } = {}) {
      const all = [...T.movements.values()]
        .filter((m) => {
          if (merchantId && m.merchantId !== String(merchantId)) return false;
          if (variantId && m.variantId !== String(variantId)) return false;
          if (storeId && m.storeId !== String(storeId)) return false;
          if (since && m.createdAt < since) return false;
          if (reasons && !reasons.includes(m.reason)) return false;
          return true;
        })
        .sort((a, b) => b.createdAt - a.createdAt || ord(b) - ord(a));
      return { items: page(all, skip, limit), total: all.length };
    },
    async earliestMovementAt(merchantId) {
      let min = null;
      for (const m of T.movements.values()) if (m.merchantId === String(merchantId) && (!min || m.createdAt < min)) min = m.createdAt;
      return min ? new Date(min) : null;
    },

    // reservations
    async createReservation(doc) {
      for (const r of T.reservations.values()) if (r.customerId === doc.customerId && r.idempotencyKey === doc.idempotencyKey) throw dup("idempotencyKey");
      const r = stamp({ status: "held", demo: false, ...doc });
      T.reservations.set(r._id, r);
      return clone(r);
    },
    async getReservation(id) {
      return get(T.reservations, id);
    },
    async getReservationByKey(customerId, key) {
      for (const r of T.reservations.values()) if (r.customerId === String(customerId) && r.idempotencyKey === key) return clone(r);
      return null;
    },
    /** Compare-and-set on status. Returns the updated doc, or null if the status no longer matches. */
    async transitionReservation(id, fromStatuses, patch) {
      const r = T.reservations.get(String(id));
      if (!r || !fromStatuses.includes(r.status)) return null;
      Object.assign(r, patch, { updatedAt: now() });
      return clone(r);
    },
    async listReservations({ merchantId, customerId, statuses, expiresBefore, storeId, variantId, skip = 0, limit = 100 } = {}) {
      const all = [...T.reservations.values()]
        .filter((r) => {
          if (merchantId && r.merchantId !== String(merchantId)) return false;
          if (customerId && r.customerId !== String(customerId)) return false;
          if (storeId && r.storeId !== String(storeId)) return false;
          if (variantId && r.variantId !== String(variantId)) return false;
          if (statuses && !statuses.includes(r.status)) return false;
          if (expiresBefore && !(r.expiresAt <= expiresBefore)) return false;
          return true;
        })
        .sort((a, b) => b.createdAt - a.createdAt || ord(b) - ord(a));
      return { items: page(all, skip, limit), total: all.length };
    },
    async countReservations({ merchantId, statuses, createdSince, collectedSince } = {}) {
      let n = 0;
      for (const r of T.reservations.values()) {
        if (merchantId && r.merchantId !== String(merchantId)) continue;
        if (statuses && !statuses.includes(r.status)) continue;
        if (createdSince && r.createdAt < createdSince) continue;
        if (collectedSince && !(r.collectedAt && r.collectedAt >= collectedSince)) continue;
        n += 1;
      }
      return n;
    },

    // events
    async insertEvent(doc) {
      const e = stamp(doc, false);
      T.events.push(e);
      return clone(e);
    },
    async countEventsByType({ merchantId, since }) {
      const out = {};
      for (const e of T.events) {
        if (e.merchantId !== String(merchantId)) continue;
        if (since && e.createdAt < since) continue;
        out[e.type] = (out[e.type] || 0) + 1;
      }
      return out;
    },
    async countEventsByProduct({ merchantId, since, types, limit = 10 }) {
      const map = new Map();
      for (const e of T.events) {
        if (e.merchantId !== String(merchantId)) continue;
        if (since && e.createdAt < since) continue;
        if (types && !types.includes(e.type)) continue;
        const row = map.get(e.productId) || { productId: e.productId, counts: {} };
        row.counts[e.type] = (row.counts[e.type] || 0) + 1;
        map.set(e.productId, row);
      }
      const total = (r) => Object.values(r.counts).reduce((a, b) => a + b, 0);
      return [...map.values()].sort((a, b) => total(b) - total(a)).slice(0, limit);
    },

    // test/seed helper
    _tables: T,
  };
  return repo;
}

module.exports = { createMemoryRepo };
