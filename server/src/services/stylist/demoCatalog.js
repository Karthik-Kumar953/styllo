/**
 * DEMO DATA. A small sample catalog used ONLY when the real commerce catalog
 * (services/commerce/catalogQuery) is unavailable. Every item is `demo: true`,
 * the prices are illustrative and the "stock" is not real. The UI labels
 * these as "Demo data"; nothing here may be reserved or purchased.
 */
const STORE = { storeId: "demo-store", storeName: "Demo Store (sample data)" };

// [id, name, category, slot, color, price, gender, styles, occasions]
const ROWS = [
  // ---- men: tops
  ["m-kurta-navy", "Navy Cotton-Linen Kurta", "Kurta", "top", "navy", 1499, "men", ["traditional", "indo-western"], ["wedding", "festival", "puja", "party", "reception", "sangeet"]],
  ["m-kurta-mustard", "Mustard Silk-Blend Kurta", "Kurta", "top", "mustard", 2199, "men", ["traditional", "indo-western"], ["wedding", "festival", "mehendi", "sangeet"]],
  ["m-kurta-white", "White Chikankari Kurta", "Kurta", "top", "white", 1799, "men", ["traditional", "indo-western"], ["wedding", "festival", "puja", "reception"]],
  ["m-kurta-maroon", "Maroon Jacquard Kurta", "Kurta", "top", "maroon", 2399, "men", ["traditional", "indo-western"], ["wedding", "festival", "reception"]],
  ["m-shirt-white", "White Oxford Shirt", "Shirt", "top", "white", 1299, "men", ["formal", "casual", "indo-western"], ["office", "interview", "date"]],
  ["m-shirt-blue", "Light Blue Linen Shirt", "Shirt", "top", "blue", 1199, "men", ["casual", "formal"], ["office", "date", "outing", "college"]],
  ["m-shirt-maroon", "Maroon Printed Shirt", "Shirt", "top", "maroon", 1599, "men", ["indo-western", "casual"], ["party", "reception", "date"]],
  ["m-tee-black", "Black Cotton T-Shirt", "T-Shirt", "top", "black", 599, "men", ["casual"], ["college", "outing"]],
  ["m-polo-olive", "Olive Pique Polo", "Polo", "top", "olive", 899, "men", ["casual"], ["outing", "college", "office"]],
  // ---- men: bottoms
  ["m-chino-beige", "Beige Slim Chinos", "Chinos", "bottom", "beige", 1399, "men", ["casual", "formal", "indo-western"], ["wedding", "reception", "party", "office", "outing", "date"]],
  ["m-trouser-black", "Black Formal Trousers", "Trousers", "bottom", "black", 1699, "men", ["formal", "indo-western"], ["office", "interview", "reception"]],
  ["m-trouser-grey", "Grey Formal Trousers", "Trousers", "bottom", "grey", 1599, "men", ["formal"], ["office", "interview"]],
  ["m-jeans-blue", "Blue Straight-Fit Jeans", "Jeans", "bottom", "blue", 1599, "men", ["casual"], ["college", "outing", "date"]],
  ["m-pyjama-cream", "Cream Churidar Pyjama", "Pyjama", "bottom", "cream", 799, "men", ["traditional"], ["wedding", "festival", "puja", "sangeet"]],
  ["m-dhoti-cream", "Cream Dhoti Pants", "Dhoti Pants", "bottom", "cream", 1299, "men", ["indo-western", "traditional"], ["wedding", "festival", "sangeet", "mehendi"]],
  // ---- men: one-piece sets
  ["m-kurtaset-cream", "Cream Kurta Pyjama Set", "Kurta Set", "set", "cream", 2499, "men", ["traditional"], ["wedding", "festival", "puja", "mehendi"]],
  ["m-sherwani-gold", "Gold Brocade Sherwani Set", "Sherwani", "set", "gold", 6999, "men", ["traditional"], ["wedding", "reception"]],
  // ---- men: layers, footwear, accessories
  ["m-nehru-black", "Black Nehru Jacket", "Nehru Jacket", "layer", "black", 1899, "men", ["indo-western", "traditional"], ["wedding", "reception", "party", "festival"]],
  ["m-nehru-maroon", "Maroon Nehru Jacket", "Nehru Jacket", "layer", "maroon", 2299, "men", ["indo-western", "traditional"], ["wedding", "festival", "reception"]],
  ["m-blazer-navy", "Navy Slim Blazer", "Blazer", "layer", "navy", 3999, "men", ["formal"], ["office", "interview", "party"]],
  ["m-mojari-tan", "Tan Leather Mojari", "Mojari", "footwear", "brown", 1299, "men", ["traditional", "indo-western"], ["wedding", "festival", "puja", "sangeet", "mehendi", "reception"]],
  ["m-loafer-brown", "Brown Leather Loafers", "Loafers", "footwear", "brown", 1799, "men", ["formal", "indo-western", "casual"], ["office", "interview", "party", "date", "wedding", "reception"]],
  ["m-sneaker-white", "White Canvas Sneakers", "Sneakers", "footwear", "white", 1499, "men", ["casual"], ["college", "outing", "date"]],
  ["m-derby-black", "Black Derby Shoes", "Formal Shoes", "footwear", "black", 2499, "men", ["formal"], ["office", "interview", "reception"]],
  ["m-stole-maroon", "Maroon Woven Stole", "Stole", "accessory", "maroon", 499, "men", ["traditional", "indo-western"], ["wedding", "festival", "puja", "sangeet"]],
  ["m-watch-brown", "Brown Strap Analog Watch", "Watch", "accessory", "brown", 1299, "men", ["formal", "casual", "indo-western"], ["office", "interview", "date", "party", "reception", "wedding"]],
  ["m-belt-brown", "Brown Leather Belt", "Belt", "accessory", "brown", 599, "men", ["formal", "casual"], ["office", "interview", "college", "outing"]],
  // ---- women: tops
  ["w-kurti-navy", "Navy Cotton Straight Kurti", "Kurti", "top", "navy", 1299, "women", ["traditional", "indo-western", "casual"], ["wedding", "festival", "puja", "office", "mehendi"]],
  ["w-kurti-pink", "Pink Chanderi Kurti", "Kurti", "top", "pink", 1599, "women", ["traditional", "indo-western"], ["wedding", "festival", "puja", "sangeet", "mehendi"]],
  ["w-kurti-white", "White Embroidered Kurti", "Kurti", "top", "white", 1399, "women", ["traditional", "indo-western", "casual"], ["festival", "puja", "office", "college"]],
  ["w-top-black", "Black Crepe Top", "Top", "top", "black", 899, "women", ["casual", "formal", "indo-western"], ["party", "office", "date", "reception"]],
  ["w-shirt-blue", "Light Blue Cotton Shirt", "Shirt", "top", "blue", 1099, "women", ["formal", "casual"], ["office", "interview", "college", "outing"]],
  // ---- women: bottoms
  ["w-palazzo-cream", "Cream Cotton Palazzo", "Palazzo", "bottom", "cream", 899, "women", ["traditional", "indo-western", "casual"], ["wedding", "festival", "puja", "mehendi", "office"]],
  ["w-pants-black", "Black Straight Pants", "Pants", "bottom", "black", 1199, "women", ["formal", "indo-western", "casual"], ["office", "interview", "party", "reception", "wedding"]],
  ["w-jeans-blue", "Blue Skinny Jeans", "Jeans", "bottom", "blue", 1499, "women", ["casual"], ["college", "outing", "date"]],
  ["w-churidar-gold", "Gold Churidar Leggings", "Churidar", "bottom", "gold", 599, "women", ["traditional"], ["wedding", "festival", "puja", "sangeet"]],
  // ---- women: sets
  ["w-anarkali-maroon", "Maroon Anarkali Set", "Anarkali Set", "set", "maroon", 3499, "women", ["traditional"], ["wedding", "festival", "reception", "sangeet"]],
  ["w-saree-teal", "Teal Silk-Blend Saree", "Saree", "set", "teal", 4499, "women", ["traditional"], ["wedding", "festival", "puja", "reception"]],
  ["w-coord-olive", "Olive Co-ord Set", "Co-ord Set", "set", "olive", 2799, "women", ["indo-western", "casual"], ["party", "outing", "date", "mehendi", "sangeet"]],
  // ---- women: layers, footwear, accessories
  ["w-shrug-beige", "Beige Embroidered Ethnic Jacket", "Ethnic Jacket", "layer", "beige", 1799, "women", ["indo-western", "traditional"], ["wedding", "festival", "reception", "party"]],
  ["w-jutti-gold", "Gold Embroidered Jutti", "Jutti", "footwear", "gold", 999, "women", ["traditional", "indo-western"], ["wedding", "festival", "puja", "sangeet", "mehendi"]],
  ["w-heels-nude", "Nude Block Heels", "Heels", "footwear", "beige", 1799, "women", ["formal", "indo-western", "casual"], ["party", "office", "reception", "wedding", "date"]],
  ["w-sneaker-white", "White Lace-up Sneakers", "Sneakers", "footwear", "white", 1399, "women", ["casual"], ["college", "outing"]],
  ["w-jhumka-gold", "Gold-tone Jhumka Earrings", "Earrings", "accessory", "gold", 699, "women", ["traditional", "indo-western"], ["wedding", "festival", "puja", "sangeet", "mehendi", "reception"]],
  ["w-dupatta-cream", "Cream Embroidered Dupatta", "Dupatta", "accessory", "cream", 899, "women", ["traditional", "indo-western"], ["wedding", "festival", "puja", "sangeet"]],
  // ---- unisex
  ["u-sneaker-grey", "Grey Everyday Sneakers", "Sneakers", "footwear", "grey", 1299, "unisex", ["casual"], ["college", "outing", "date"]],
];

const DEMO_ITEMS = ROWS.map(([id, name, category, slot, color, price, gender, styles, occasions]) => ({
  productId: `demo-${id}`,
  variantId: `demo-${id}-std`,
  name,
  category,
  slot,
  color,
  price,
  gender,
  styles,
  occasions,
  storeId: STORE.storeId,
  storeName: STORE.storeName,
  available: true,
  image: null,
  demo: true,
  fallback: true, // sample rows from this file, not the commerce catalog
}));

module.exports = { DEMO_ITEMS, DEMO_STORE: STORE };
