/**
 * Deterministic SYNTHETIC catalog for stylist scenario tests. It never touches
 * the real database: it seeds an in-memory commerce repo and runs the REAL
 * services/commerce/catalogQuery.searchProducts over it, so retrieval bugs
 * (variant-level truncation, store selection, city preference) are exercised
 * for real while every merchant, price and stock figure below is made up.
 *
 *   Merchant HYD  "Charminar Test Wear"  - one store in Hyderabad
 *   Merchant BLR  "Indira Test Looms"    - one store in Bengaluru
 *
 * Facts the tests rely on (all prices in rupees):
 *   - three nehru-collar shirts (traditional-capable tops) + one set that fits 5000
 *   - trousers in black / navy / beige, a churidar (ethnic bottom), cheaper bottoms
 *   - variants with out-of-stock sizes (cheapest variant sometimes unavailable)
 *   - a product with zero stock everywhere (must never be offered)
 *   - the cheapest item in the whole catalogue is 499, so "below 300" has no answer
 *   - sherwanis only above 12,000 (expensive-only category)
 *   - women's sarees exist only in Bengaluru
 */
const { createMemoryRepo } = require("../../../commerce/repo/memoryRepo");
const { createContext } = require("../../../commerce/context");
const { searchProducts } = require("../../../commerce/catalogQuery");

const HYD = "hyd";
const BLR = "blr";

// [merchant, name, category, color, [[size, rupees, { hyd: stock, blr: stock }], ...]]
const PRODUCTS = [
  // ---- Hyderabad: tops
  [HYD, "Ivory Nehru Collar Shirt", "shirt", "ivory", [["M", 1799, { hyd: 5 }], ["L", 1799, { hyd: 0 }], ["XL", 1999, { hyd: 3 }]]],
  [HYD, "Maroon Nehru Collar Shirt", "shirt", "maroon", [["S", 1599, { hyd: 3 }], ["M", 1599, { hyd: 2 }], ["L", 1699, { hyd: 4 }]]],
  [HYD, "Mustard Nehru Collar Shirt", "shirt", "mustard", [["M", 1999, { hyd: 2 }], ["L", 1999, { hyd: 2 }]]],
  [HYD, "Classic Oxford Shirt", "shirt", "white", [["M", 1499, { hyd: 4 }], ["L", 1499, { hyd: 4 }]]],
  [HYD, "Striped Formal Shirt", "shirt", "blue", [["M", 1799, { hyd: 4 }]]],
  // ---- Hyderabad: bottoms
  [HYD, "Black Formal Trousers", "trousers", "black", [["32", 1999, { hyd: 5 }], ["34", 1999, { hyd: 5 }]]],
  [HYD, "Navy Stretch Trousers", "trousers", "navy", [["32", 1899, { hyd: 5 }], ["34", 1899, { hyd: 0 }]]],
  [HYD, "Beige Slim Chinos", "trousers", "beige", [["32", 1399, { hyd: 1, blr: 9 }], ["34", 1399, { hyd: 0, blr: 9 }]]],
  [HYD, "Cream Churidar Pyjama", "trousers", "cream", [["M", 899, { hyd: 6 }]]],
  // ---- Hyderabad: sets
  [HYD, "Ivory Kurta Pyjama Set", "kurta", "ivory", [["S", 3299, { hyd: 0 }], ["M", 3499, { hyd: 4 }], ["L", 3499, { hyd: 2 }]]],
  [HYD, "Maroon Silk Kurta Pyjama Set", "kurta", "maroon", [["M", 5499, { hyd: 3 }]]],
  [HYD, "Royal Brocade Sherwani", "sherwani", "ivory", [["40", 14999, { hyd: 2 }], ["42", 14999, { hyd: 2 }]]],
  [HYD, "Velvet Wedding Kurta Set", "kurta", "burgundy", [["M", 3999, { hyd: 0 }], ["L", 3999, { hyd: 0 }]]], // out of stock everywhere
  // ---- Hyderabad: footwear / accessories
  [HYD, "Tan Leather Mojari", "accessories", "tan", [["8", 1499, { hyd: 4 }], ["9", 1499, { hyd: 4 }]]],
  [HYD, "Black Leather Derby Shoes", "accessories", "black", [["8", 2499, { hyd: 4 }]]],
  [HYD, "Maroon Cotton Stole", "accessories", "maroon", [["One size", 499, { hyd: 9 }]]],
  [HYD, "Woven Silk Tie", "accessories", "navy", [["One size", 799, { hyd: 9 }]]],
  // ---- Bengaluru
  [BLR, "Everyday Short Kurta", "kurta", "olive", [["M", 1499, { blr: 6 }]]],
  [BLR, "Cotton Pyjama Trousers", "trousers", "white", [["32", 899, { blr: 8 }]]],
  [BLR, "Linen Straight Kurta", "kurta", "beige", [["M", 1999, { blr: 5 }]]],
  [BLR, "Gold Kurta Pyjama Set", "kurta", "gold", [["M", 3999, { blr: 5 }]]],
  [BLR, "Beige Linen Trousers", "trousers", "beige", [["32", 1699, { blr: 5 }]]],
  [BLR, "Cotton Handloom Saree", "saree", "mustard", [["Free size", 2499, { blr: 5 }]]],
  [BLR, "Mysore Silk Saree", "saree", "green", [["Free size", 8999, { blr: 5 }]]],
];

/** What the shopper already owns (shape of GET /api/wardrobe/items?compact=1). */
const WARDROBE = [
  { id: "w-shirt", name: "Blue Oxford shirt", category: "shirt", color: "blue", colors: ["blue"] },
  { id: "w-chino", name: "Grey chinos", category: "trousers", color: "grey", colors: ["grey"] },
  { id: "w-shoes", name: "Brown loafers", category: "shoes", color: "brown", colors: ["brown"] },
];

async function buildFixture() {
  const repo = createMemoryRepo();
  const ctx = createContext({ repo });
  const merchants = {};
  const stores = {};
  for (const [key, name, city] of [[HYD, "Charminar Test Wear", "Hyderabad"], [BLR, "Indira Test Looms", "Bengaluru"]]) {
    const m = await repo.createMerchant({ name, description: "Synthetic test merchant.", demo: false });
    merchants[key] = m._id;
    const s = await repo.createStore({
      merchantId: m._id,
      name: `${name} - ${city}`,
      address: { line1: "Test Street 1", city, state: "Test", pincode: "000000" },
      location: { type: "Point", coordinates: city === "Hyderabad" ? [78.4747, 17.3616] : [77.5946, 12.9716] },
      demo: false,
    });
    stores[key] = s._id;
  }
  const ids = {}; // name -> productId
  const variants = {}; // name -> [{ id, size, price(rupees), stock }]
  let sku = 0;
  for (const [mKey, name, category, color, rows] of PRODUCTS) {
    const merchantId = merchants[mKey];
    const p = await repo.createProduct({ merchantId, name, category, colors: [color], status: "published", images: [], demo: false });
    ids[name] = p._id;
    variants[name] = [];
    for (const [size, rupees, stock] of rows) {
      const v = await repo.createVariant({ merchantId, productId: p._id, sku: `T-${(sku += 1)}`, size, color, price: rupees * 100, demo: false });
      variants[name].push({ id: v._id, size, price: rupees, stock });
      for (const [sKey, units] of Object.entries(stock)) {
        if (units > 0) await repo.applyInventoryDelta({ merchantId, variantId: v._id, storeId: stores[sKey], onHand: units });
      }
    }
  }
  const calls = [];
  const catalog = {
    calls,
    searchProducts: async (params) => {
      calls.push(params);
      return searchProducts(params, { ctx });
    },
  };
  return { catalog, ctx, merchants, stores, ids, variants, wardrobe: WARDROBE, productCount: PRODUCTS.length };
}

module.exports = { buildFixture, PRODUCTS, WARDROBE, HYD, BLR };
