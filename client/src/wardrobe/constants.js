/** Vocabulary shared by the wardrobe screens. Mirrors GET /api/wardrobe/options. */

export const BASE = "/wardrobe";

export const CATEGORIES = {
  top: { label: "Tops", subtypes: ["shirt", "t-shirt", "polo", "blouse", "sweater", "hoodie", "tank"] },
  bottom: { label: "Bottoms", subtypes: ["jeans", "trousers", "chinos", "shorts", "skirt", "leggings", "joggers"] },
  outerwear: { label: "Outerwear", subtypes: ["jacket", "blazer", "coat", "cardigan", "bomber", "waistcoat"] },
  ethnic: { label: "Ethnic wear", subtypes: ["kurta", "kurti", "sherwani", "nehru-jacket", "saree", "lehenga", "anarkali", "salwar-set", "dupatta", "churidar", "pyjama", "dhoti"] },
  footwear: { label: "Footwear", subtypes: ["sneakers", "loafers", "formal-shoes", "boots", "sandals", "heels", "flats", "juttis"] },
  accessory: { label: "Accessories", subtypes: ["belt", "watch", "bag", "scarf", "cap", "jewellery", "sunglasses", "tie"] },
};

export const PATTERNS = ["solid", "striped", "checked", "printed", "unknown"];
export const OCCASIONS = ["casual", "work", "formal", "party", "wedding", "festive", "sports", "travel", "lounge"];
export const SEASONS = ["spring", "summer", "monsoon", "autumn", "winter"];
export const COLOR_FILTERS = ["black", "white", "grey", "beige", "brown", "navy", "red", "orange", "yellow", "green", "olive", "teal", "blue", "purple", "pink"];
export const SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "name", label: "Name" },
  { value: "most-worn", label: "Most worn" },
  { value: "least-worn", label: "Least worn" },
];
export const WEATHER_CONDITIONS = ["rain", "humid", "windy", "snow", "dry", "sunny"];

export const label = (s) => String(s || "").replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
