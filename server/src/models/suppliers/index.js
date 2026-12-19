const mongoose = require("mongoose");
const { COLLECTIONS } = require("../../services/suppliers/repo/collections");

/**
 * M7 supplier network collections. Documents use 24-hex string ids (same as the
 * commerce memory repository) and loose sub-documents; the services validate
 * every write, so the schemas only pin the indexed fields.
 *
 *   profiles   supplier accounts (role supplier) and demo directory entries
 *   garments   finished garment catalog        (separate from materials)
 *   materials  raw material / fabric catalog   (separate from garments)
 *   rfqs       requests for quotation, addressed to specific suppliers
 *   quotes     supplier quotations (unit price tiers by quantity)
 *   requests   internal purchase requests awaiting owner approval
 *   orders     purchase orders with milestones, shipment and delivery
 */
const DEFS = {
  profiles: { collection: "supply_profiles", model: "SupplyProfile", indexes: [[{ userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: "string" } } }], [{ listed: 1, type: 1 }]] },
  garments: { collection: "supply_garments", model: "SupplyGarment", indexes: [[{ supplierId: 1, status: 1 }]] },
  materials: { collection: "supply_materials", model: "SupplyMaterial", indexes: [[{ supplierId: 1, status: 1 }]] },
  rfqs: { collection: "supply_rfqs", model: "SupplyRfq", indexes: [[{ merchantId: 1, createdAt: -1 }], [{ supplierIds: 1, status: 1 }]] },
  quotes: { collection: "supply_quotes", model: "SupplyQuote", indexes: [[{ rfqId: 1, supplierId: 1 }, { unique: true }], [{ supplierId: 1, createdAt: -1 }]] },
  requests: { collection: "supply_purchase_requests", model: "SupplyPurchaseRequest", indexes: [[{ merchantId: 1, status: 1, createdAt: -1 }]] },
  orders: { collection: "supply_purchase_orders", model: "SupplyPurchaseOrder", indexes: [[{ merchantId: 1, status: 1, createdAt: -1 }], [{ supplierId: 1, status: 1, createdAt: -1 }]] },
};

const models = {};
for (const name of COLLECTIONS) {
  const def = DEFS[name];
  if (mongoose.models[def.model]) {
    models[name] = mongoose.models[def.model];
    continue;
  }
  const schema = new mongoose.Schema({ _id: { type: String, required: true } }, { strict: false, collection: def.collection, timestamps: false, versionKey: false });
  for (const [fields, opts] of def.indexes) schema.index(fields, opts || {});
  models[name] = mongoose.model(def.model, schema);
}

module.exports = models;
