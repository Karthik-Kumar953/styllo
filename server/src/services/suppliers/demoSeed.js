/**
 * Demo directory entries for local development and screenshots. Every row is
 * marked `demo: true`, has no account behind it (so it cannot receive RFQs or
 * orders) and carries no ratings, reviews or order counts.
 * Certifications below are placeholders for the demo, like everything else.
 */
const DEMO = [
  { name: "Demo Garment Works", type: "garment_manufacturer", city: "Tiruppur", state: "Tamil Nadu", capabilities: ["knit tops", "t-shirts", "private label"], moq: 300, leadTimeDays: 28 },
  { name: "Demo Stitch Studio", type: "tailoring_unit", city: "Hyderabad", state: "Telangana", capabilities: ["ethnic wear", "small batches", "custom sizing"], moq: 25, leadTimeDays: 14 },
  { name: "Demo Weave Mills", type: "fabric_supplier", city: "Surat", state: "Gujarat", capabilities: ["cotton", "poly blends", "printed fabric"], moq: 100, leadTimeDays: 10 },
  { name: "Demo Fibre Traders", type: "raw_material", city: "Coimbatore", state: "Tamil Nadu", capabilities: ["yarn", "cotton yarn"], moq: 50, leadTimeDays: 7 },
  { name: "Demo Trims and Labels", type: "accessories", city: "Mumbai", state: "Maharashtra", capabilities: ["buttons", "zips", "woven labels", "packaging"], moq: 500, leadTimeDays: 9 },
];

const GARMENTS = [
  { name: "Demo crew-neck T-shirt", category: "t-shirt", fabric: "180 GSM cotton", sizes: ["S", "M", "L", "XL"], moq: 300, leadTimeDays: 28, unitPrice: 165 },
  { name: "Demo kurta, straight cut", category: "kurta", fabric: "Cotton blend", sizes: ["S", "M", "L", "XL"], moq: 25, leadTimeDays: 14, unitPrice: 540 },
];
const MATERIALS = [
  { name: "Demo cotton poplin", materialKind: "fabric", composition: "100% cotton", widthCm: 112, gsm: 110, unit: "meter", moq: 100, leadTimeDays: 10, unitPrice: 95 },
  { name: "Demo 30s combed cotton yarn", materialKind: "yarn", composition: "100% cotton", unit: "kg", moq: 50, leadTimeDays: 7, unitPrice: 310 },
  { name: "Demo 4-hole shirt buttons", materialKind: "button", unit: "piece", moq: 500, leadTimeDays: 9, unitPrice: 1.2 },
];

async function seedDemoSuppliers(sx) {
  const { items: existing } = await sx.repo.find("profiles", { demo: true }, { limit: 1 });
  if (existing.length) return { suppliers: 0 };
  const catalog = require("./catalogService");
  let suppliers = 0;
  for (const d of DEMO) {
    const kind = require("./constants").kindOfType(d.type);
    const profile = await sx.repo.insert("profiles", {
      userId: null,
      name: d.name,
      type: d.type,
      kind,
      location: { city: d.city, state: d.state, country: "India" },
      capabilities: d.capabilities,
      certifications: [],
      moq: d.moq,
      leadTimeDays: d.leadTimeDays,
      description: "Demo listing for development. Not a real supplier.",
      listed: true,
      active: true,
      demo: true,
    });
    suppliers += 1;
    const items = kind === "garment" ? GARMENTS : MATERIALS;
    for (const it of items) {
      if (kind === "material" && d.type === "raw_material" && it.materialKind !== "yarn") continue;
      if (kind === "material" && d.type === "fabric_supplier" && it.materialKind !== "fabric") continue;
      if (kind === "material" && d.type === "accessories" && it.materialKind !== "button") continue;
      await catalog.create(sx, profile, kind, it);
    }
  }
  return { suppliers };
}

module.exports = { seedDemoSuppliers };
