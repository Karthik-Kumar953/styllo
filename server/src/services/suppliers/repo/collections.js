/** Collections of the supply repository and their unique constraints. */
const COLLECTIONS = ["profiles", "garments", "materials", "rfqs", "quotes", "requests", "orders"];

/** Each entry is a set of fields that must be unique together (rows with a null/undefined member are exempt). */
const UNIQUE = {
  profiles: [["userId"]],
  quotes: [["rfqId", "supplierId"]],
};

module.exports = { COLLECTIONS, UNIQUE };
