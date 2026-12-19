/**
 * M7 supplier network constants. Everything that the state machine, the
 * catalogs and the permission rules rely on lives here so it can be tested
 * and mirrored in the client without guessing.
 */

/** Supplier account types. `kind` decides which catalog (and RFQ/PO flow) applies. */
const SUPPLIER_TYPES = {
  garment_manufacturer: { label: "Garment manufacturer", kind: "garment" },
  tailoring_unit: { label: "Tailoring unit", kind: "garment" },
  fabric_supplier: { label: "Fabric supplier", kind: "material" },
  raw_material: { label: "Raw material supplier", kind: "material" },
  accessories: { label: "Accessories and trims", kind: "material" },
};
const SUPPLIER_TYPE_KEYS = Object.keys(SUPPLIER_TYPES);
const kindOfType = (type) => (SUPPLIER_TYPES[type] ? SUPPLIER_TYPES[type].kind : null);

const CATALOG_KINDS = ["garment", "material"];
const MATERIAL_KINDS = ["fabric", "yarn", "trim", "button", "zip", "label", "packaging", "other"];
const MATERIAL_UNITS = ["meter", "yard", "kg", "piece", "roll"];
const GARMENT_UNIT = "pcs";

const RFQ_STATUSES = ["open", "awarded", "closed", "cancelled"];
const QUOTE_STATUSES = ["submitted", "accepted", "rejected", "withdrawn"];
const REQUEST_STATUSES = ["pending_approval", "approved", "rejected", "cancelled", "converted"];
const PO_STATUSES = ["draft", "sent", "accepted", "in_production", "shipped", "delivered", "cancelled"];

/**
 * Purchase order state machine. Keys are the current status, inner keys the
 * target status, values the actors allowed to perform it:
 *   owner = merchant_owner, staff = merchant_staff, supplier = the addressed supplier.
 * Everything not listed is rejected. delivered and cancelled are terminal.
 */
const PO_TRANSITIONS = {
  draft: { sent: ["owner"], cancelled: ["owner"] },
  sent: { accepted: ["supplier"], cancelled: ["owner", "supplier"] },
  accepted: { in_production: ["supplier"], cancelled: ["owner", "supplier"] },
  in_production: { shipped: ["supplier"] },
  shipped: { delivered: ["owner", "staff"] },
  delivered: {},
  cancelled: {},
};

const MILESTONE_STATUSES = ["pending", "in_progress", "done"];
const DEFAULT_MILESTONES = {
  garment: [
    { key: "materials", label: "Materials secured" },
    { key: "cutting", label: "Cutting" },
    { key: "stitching", label: "Stitching and finishing" },
    { key: "quality", label: "Quality check" },
    { key: "packing", label: "Packed and ready to ship" },
  ],
  material: [
    { key: "allocated", label: "Stock allocated" },
    { key: "processing", label: "Cut, dyed or processed to order" },
    { key: "quality", label: "Quality check" },
    { key: "packing", label: "Packed and ready to ship" },
  ],
};

/** Roles that may act as the merchant side of a procurement. */
const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];
const actorOf = (role) => (role === "merchant_owner" ? "owner" : role === "merchant_staff" ? "staff" : role === "supplier" ? "supplier" : null);

module.exports = {
  SUPPLIER_TYPES,
  SUPPLIER_TYPE_KEYS,
  kindOfType,
  CATALOG_KINDS,
  MATERIAL_KINDS,
  MATERIAL_UNITS,
  GARMENT_UNIT,
  RFQ_STATUSES,
  QUOTE_STATUSES,
  REQUEST_STATUSES,
  PO_STATUSES,
  PO_TRANSITIONS,
  MILESTONE_STATUSES,
  DEFAULT_MILESTONES,
  MERCHANT_ROLES,
  actorOf,
};
