const { getDefaultContext } = require("../commerce/context");
const { createMemoryRepo } = require("./repo/memoryRepo");

/**
 * Supply context: the supply repository plus the commerce context it reuses
 * for users, merchants, variants and the inventory ledger.
 */
function createSupplyContext({ commerce, repo, now } = {}) {
  if (!commerce) throw new Error("commerce context required");
  const clock = now || commerce.now || (() => new Date());
  return { commerce, repo: repo || createMemoryRepo({ now: clock }), now: clock, seeding: null };
}

const byCommerce = new WeakMap();

/** One supply context per commerce context (memory mode when COMMERCE_STORE=memory, else MongoDB). */
function getSupplyContext(commerce = getDefaultContext()) {
  let sx = byCommerce.get(commerce);
  if (!sx) {
    const memory = commerce.repo.kind !== "mongo";
    let repo;
    if (memory) {
      repo = createMemoryRepo({ now: commerce.now });
    } else {
      const { createMongoRepo } = require("./repo/mongoRepo");
      repo = createMongoRepo({ now: commerce.now });
    }
    sx = createSupplyContext({ commerce, repo });
    if (memory && (process.env.SUPPLIERS_DEMO_SEED === "1" || process.env.COMMERCE_DEMO_SEED === "1")) {
      const { seedDemoSuppliers } = require("./demoSeed");
      sx.seeding = seedDemoSuppliers(sx).then(
        (r) => console.log(`[suppliers] Demo suppliers seeded in memory: ${r.suppliers} suppliers.`),
        (e) => console.error("[suppliers] Demo seed failed:", e.message),
      );
    }
    byCommerce.set(commerce, sx);
  }
  return sx;
}

module.exports = { createSupplyContext, getSupplyContext };
