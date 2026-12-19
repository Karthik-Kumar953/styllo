const { newId } = require("./util");
const { hashPassword } = require("../auth/passwords");
const { postMovement } = require("./inventoryService");

/**
 * Synthetic demo data for Hyderabad and Bengaluru. Every record is flagged
 * demo: true so the UI can label it "Demo data". Names, addresses and stock
 * are invented for demos; nothing here represents a real business.
 */
const DEMO_PASSWORD = "demo-pass-1234"; // only used for the in-memory dev store
const DEMO_DOMAIN = "demo.styllo.test";

const MERCHANTS = [
  { key: "charminar", name: "Charminar Heritage Wear", email: `owner.charminar@${DEMO_DOMAIN}`, city: "Hyderabad", state: "Telangana",
    stores: [
      { name: "Charminar Heritage - Banjara Hills", line1: "Demo Plaza, Road No. 12", pincode: "500034", lat: 17.4156, lng: 78.4347 },
      { name: "Charminar Heritage - Secunderabad", line1: "Demo Arcade, SD Road", pincode: "500003", lat: 17.4399, lng: 78.4983 },
    ] },
  { key: "hitech", name: "Hitech Menswear Co", email: `owner.hitech@${DEMO_DOMAIN}`, city: "Hyderabad", state: "Telangana",
    stores: [
      { name: "Hitech Menswear - Madhapur", line1: "Demo Towers, Hitech City Road", pincode: "500081", lat: 17.4483, lng: 78.3915 },
      { name: "Hitech Menswear - Gachibowli", line1: "Demo Square, Financial District", pincode: "500032", lat: 17.4401, lng: 78.3489 },
    ] },
  { key: "indira", name: "Indira Loom & Weave", email: `owner.indira@${DEMO_DOMAIN}`, city: "Bengaluru", state: "Karnataka",
    stores: [
      { name: "Indira Loom - Indiranagar", line1: "Demo Court, 100 Feet Road", pincode: "560038", lat: 12.9784, lng: 77.6408 },
      { name: "Indira Loom - Jayanagar", line1: "Demo Complex, 4th Block", pincode: "560011", lat: 12.9308, lng: 77.5838 },
    ] },
  { key: "koramangala", name: "Koramangala Tailors & Co", email: `owner.koramangala@${DEMO_DOMAIN}`, city: "Bengaluru", state: "Karnataka",
    stores: [{ name: "Koramangala Tailors - 5th Block", line1: "Demo House, 80 Feet Road", pincode: "560095", lat: 12.9352, lng: 77.6245 }] },
];

const SIZES = {
  shirt: ["S", "M", "L", "XL"],
  kurta: ["S", "M", "L", "XL"],
  sherwani: ["38", "40", "42", "44"],
  saree: ["Free size"],
  trousers: ["30", "32", "34", "36"],
  accessories: ["One size"],
};
const CAT_CODE = { shirt: "SHT", kurta: "KRT", sherwani: "SHW", saree: "SAR", trousers: "TRS", accessories: "ACC" };

// [merchant, name, category, colors, fabric, pattern, price in rupees, sizes override]
const PRODUCTS = [
  ["hitech", "Classic Oxford Shirt", "shirt", ["white"], "cotton", "solid", 1499],
  ["hitech", "Slim Fit Linen Shirt", "shirt", ["sky blue"], "linen", "solid", 1999],
  ["hitech", "Checked Casual Shirt", "shirt", ["navy", "red"], "cotton", "check", 1299],
  ["koramangala", "Mandarin Collar Shirt", "shirt", ["black"], "cotton", "solid", 1599],
  ["koramangala", "Striped Formal Shirt", "shirt", ["blue", "white"], "cotton", "stripe", 1799],
  ["hitech", "Printed Resort Shirt", "shirt", ["teal"], "viscose", "floral", 1399],
  ["koramangala", "Denim Shirt", "shirt", ["indigo"], "denim", "solid", 1899],
  ["hitech", "Pastel Pink Shirt", "shirt", ["pink"], "cotton", "solid", 1299],
  ["charminar", "Chikankari Cotton Kurta", "kurta", ["white"], "cotton", "embroidered", 2499],
  ["charminar", "Silk Blend Festive Kurta", "kurta", ["maroon"], "silk blend", "solid", 3499],
  ["indira", "Block Print Kurta", "kurta", ["mustard"], "cotton", "block print", 1899],
  ["indira", "Linen Straight Kurta", "kurta", ["beige"], "linen", "solid", 1999],
  ["charminar", "Pathani Kurta Set", "kurta", ["charcoal"], "cotton blend", "solid", 2999],
  ["indira", "Indigo Bandhani Kurta", "kurta", ["indigo"], "cotton", "bandhani", 2299],
  ["charminar", "Nehru Jacket Kurta Set", "kurta", ["cream", "gold"], "silk blend", "solid", 4499],
  ["indira", "Everyday Short Kurta", "kurta", ["olive"], "cotton", "solid", 1499],
  ["charminar", "Royal Brocade Sherwani", "sherwani", ["ivory"], "brocade", "jacquard", 14999],
  ["charminar", "Velvet Wedding Sherwani", "sherwani", ["burgundy"], "velvet", "solid", 17999],
  ["koramangala", "Indo-Western Sherwani", "sherwani", ["navy"], "silk blend", "solid", 12999],
  ["charminar", "Embroidered Groom Sherwani", "sherwani", ["gold"], "silk", "embroidered", 19999],
  ["koramangala", "Bandhgala Jodhpuri Suit", "sherwani", ["black"], "wool blend", "solid", 9999],
  ["charminar", "Pochampally Ikat Saree", "saree", ["red", "black"], "cotton", "ikat", 4999],
  ["indira", "Mysore Silk Saree", "saree", ["green"], "silk", "zari border", 8999],
  ["charminar", "Gadwal Silk Saree", "saree", ["purple"], "silk", "zari border", 11999],
  ["indira", "Kanchipuram Silk Saree", "saree", ["maroon", "gold"], "silk", "zari", 15999],
  ["indira", "Cotton Handloom Saree", "saree", ["mustard"], "cotton", "handloom", 2499],
  ["charminar", "Banarasi Georgette Saree", "saree", ["pink"], "georgette", "floral", 6999],
  ["indira", "Linen Everyday Saree", "saree", ["grey"], "linen", "solid", 2999],
  ["charminar", "Narayanpet Cotton Saree", "saree", ["blue"], "cotton", "check", 2299],
  ["hitech", "Slim Fit Chinos", "trousers", ["khaki"], "cotton", "solid", 1799],
  ["hitech", "Formal Pleated Trousers", "trousers", ["charcoal"], "poly wool", "solid", 2199],
  ["koramangala", "Linen Drawstring Trousers", "trousers", ["sand"], "linen", "solid", 1699],
  ["koramangala", "Straight Fit Black Trousers", "trousers", ["black"], "cotton blend", "solid", 1999],
  ["hitech", "Cotton Pyjama Trousers", "trousers", ["white"], "cotton", "solid", 899],
  ["koramangala", "Navy Stretch Trousers", "trousers", ["navy"], "cotton stretch", "solid", 1899],
  ["hitech", "Leather Belt", "accessories", ["brown"], "leather", "solid", 999],
  ["indira", "Silk Pocket Square", "accessories", ["maroon"], "silk", "paisley", 499],
  ["koramangala", "Embroidered Mojari", "accessories", ["gold"], "leather", "embroidered", 1799, ["7", "8", "9", "10"]],
  ["hitech", "Woven Silk Tie", "accessories", ["navy"], "silk", "stripe", 799],
  ["indira", "Cotton Stole", "accessories", ["mustard"], "cotton", "solid", 1199],
];

/** Small deterministic PRNG so the demo stock looks the same on every seed. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pure description of what will be created (used by --dry-run and tests). */
function buildDemoCatalog() {
  const rand = mulberry32(20240607);
  const merchants = MERCHANTS.map((m) => ({ ...m, merchantId: newId() }));
  const byKey = new Map(merchants.map((m) => [m.key, m]));
  const counters = {};
  const products = PRODUCTS.map(([mKey, name, category, colors, fabric, pattern, rupees, sizes]) => {
    const m = byKey.get(mKey);
    counters[mKey + category] = (counters[mKey + category] || 0) + 1;
    const n = String(counters[mKey + category]).padStart(2, "0");
    const prefix = `${mKey.slice(0, 3).toUpperCase()}-${CAT_CODE[category]}-${n}`;
    const variants = (sizes || SIZES[category]).map((size) => ({
      sku: `${prefix}-${size.replace(/\s+/g, "").toUpperCase()}`,
      size,
      color: colors[0],
      price: rupees * 100,
      stock: m.stores.map(() => {
        const r = rand();
        return r < 0.15 ? 0 : r < 0.35 ? 1 + Math.floor(rand() * 3) : 4 + Math.floor(rand() * 9);
      }),
    }));
    return { merchantKey: mKey, name, category, colors, fabric, pattern, variants, tags: [category, ...colors] };
  });
  return { merchants, products };
}

/**
 * Create the demo dataset through the repository. Safe to call twice: it stops
 * when the first demo owner already exists. Stock is posted through the ledger
 * (stock_in, note "Demo seed"), so movements and inventory agree.
 */
async function seedDemo(ctx, { password = DEMO_PASSWORD } = {}) {
  const { repo } = ctx;
  if (await repo.getUserByEmail(MERCHANTS[0].email)) return { skipped: true, products: 0, stores: 0, variants: 0 };
  const catalog = buildDemoCatalog();
  const passwordHash = await hashPassword(password);
  let storeCount = 0;
  let variantCount = 0;
  const storesByMerchant = new Map();

  for (const m of catalog.merchants) {
    const owner = await repo.createUser({ name: `${m.name} Owner`, email: m.email, passwordHash, role: "merchant_owner", merchantId: m.merchantId, demo: true });
    await repo.createMerchant({ _id: m.merchantId, name: m.name, ownerUserId: owner._id, description: "Synthetic demo merchant.", demo: true });
    await repo.createStaff({ merchantId: m.merchantId, userId: owner._id, role: "owner" });
    const stores = [];
    for (const s of m.stores) {
      stores.push(
        await repo.createStore({
          merchantId: m.merchantId,
          name: s.name,
          address: { line1: s.line1, city: m.city, state: m.state, pincode: s.pincode },
          location: { type: "Point", coordinates: [s.lng, s.lat] },
          hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: "10:30", close: "21:00", closed: false })),
          demo: true,
        }),
      );
      storeCount += 1;
    }
    storesByMerchant.set(m.key, stores);
  }
  const merchantIds = new Map(catalog.merchants.map((m) => [m.key, m.merchantId]));

  await repo.createUser({ name: "Demo Customer", email: `customer@${DEMO_DOMAIN}`, passwordHash, role: "customer", demo: true });

  for (const p of catalog.products) {
    const merchantId = merchantIds.get(p.merchantKey);
    const product = await repo.createProduct({
      merchantId,
      name: p.name,
      category: p.category,
      colors: p.colors,
      fabric: p.fabric,
      pattern: p.pattern,
      tags: p.tags,
      description: `Demo ${p.category}: ${p.name}.`,
      images: [],
      status: "published",
      source: "manual",
      demo: true,
    });
    for (const v of p.variants) {
      const variant = await repo.createVariant({ merchantId, productId: product._id, sku: v.sku, size: v.size, color: v.color, price: v.price, demo: true });
      variantCount += 1;
      const stores = storesByMerchant.get(p.merchantKey);
      for (let i = 0; i < stores.length; i++) {
        if (v.stock[i] <= 0) continue;
        await postMovement(ctx, {
          merchantId,
          variantId: variant._id,
          storeId: stores[i]._id,
          delta: v.stock[i],
          reason: "stock_in",
          note: "Demo seed",
          idempotencyKey: `seed:${v.sku}:${i}`,
        });
      }
    }
  }
  return { skipped: false, products: catalog.products.length, stores: storeCount, variants: variantCount };
}

module.exports = { seedDemo, buildDemoCatalog, DEMO_PASSWORD, DEMO_DOMAIN, MERCHANTS };
