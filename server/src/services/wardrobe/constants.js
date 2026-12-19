/** Shared vocabularies and limits for the digital wardrobe. */

const CATEGORIES = {
  top: ["shirt", "t-shirt", "polo", "blouse", "sweater", "hoodie", "tank"],
  bottom: ["jeans", "trousers", "chinos", "shorts", "skirt", "leggings", "joggers"],
  outerwear: ["jacket", "blazer", "coat", "cardigan", "bomber", "waistcoat"],
  ethnic: ["kurta", "kurti", "sherwani", "nehru-jacket", "saree", "lehenga", "anarkali", "salwar-set", "dupatta", "churidar", "pyjama", "dhoti"],
  footwear: ["sneakers", "loafers", "formal-shoes", "boots", "sandals", "heels", "flats", "juttis"],
  accessory: ["belt", "watch", "bag", "scarf", "cap", "jewellery", "sunglasses", "tie"],
};

const PATTERNS = ["solid", "striped", "checked", "printed", "unknown"];
const PATTERN_SOURCES = ["user", "suggested", "unknown"];
const CATEGORY_SOURCES = ["user", "suggested"];
const OCCASIONS = ["casual", "work", "formal", "party", "wedding", "festive", "sports", "travel", "lounge"];
const SEASONS = ["spring", "summer", "monsoon", "autumn", "winter"];

/** What an item is for when building an outfit. */
const ETHNIC_ROLE = {
  kurta: "top",
  kurti: "top",
  sherwani: "set",
  "nehru-jacket": "layer",
  saree: "set",
  lehenga: "set",
  anarkali: "set",
  "salwar-set": "set",
  dupatta: "accessory",
  churidar: "bottom",
  pyjama: "bottom",
  dhoti: "bottom",
};

const LIMITS = {
  items: 500,
  collections: 50,
  outfits: 500,
  collectionItems: 200,
  outfitItems: 10,
  wearLog: 1000,
  image: 250 * 1024, // decoded JPEG bytes
  thumb: 30 * 1024,
  name: 80,
  brand: 60,
  fabric: 40,
  notes: 500,
  maxCost: 10_000_000,
};

module.exports = { CATEGORIES, PATTERNS, PATTERN_SOURCES, CATEGORY_SOURCES, OCCASIONS, SEASONS, ETHNIC_ROLE, LIMITS };
