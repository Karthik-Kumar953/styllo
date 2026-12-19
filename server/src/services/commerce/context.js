const { createMemoryRepo } = require("./repo/memoryRepo");

/**
 * A context bundles the repository with a clock. Services take it as their
 * first argument so tests can inject a memory repo and a fake clock.
 */
function createContext({ repo, now = () => new Date() } = {}) {
  if (!repo) throw new Error("repo required");
  return { repo, now, lastSweepAt: 0, seeding: null };
}

let defaultCtx = null;

/**
 * Which store the environment selects, and whether it is allowed. Memory mode loses every account, order and
 * reservation on restart, so production refuses it unless COMMERCE_ALLOW_MEMORY_IN_PRODUCTION=1 (default off).
 * Pure function of `env` so it can be tested; throws when the combination is refused.
 */
function selectStoreKind(env = process.env) {
  const memory = String(env.COMMERCE_STORE || "").toLowerCase() === "memory";
  if (memory && env.NODE_ENV === "production") {
    if (env.COMMERCE_ALLOW_MEMORY_IN_PRODUCTION !== "1") {
      throw new Error("COMMERCE_STORE=memory is not allowed when NODE_ENV=production (all data would be lost on restart). Use MongoDB, or set COMMERCE_ALLOW_MEMORY_IN_PRODUCTION=1 to override knowingly.");
    }
    return { kind: "memory", overridden: true };
  }
  return { kind: memory ? "memory" : "mongo", overridden: false };
}

/** COMMERCE_STORE=memory runs everything in memory (no MongoDB); otherwise Mongoose. */
function getDefaultContext() {
  if (!defaultCtx) {
    const { kind, overridden } = selectStoreKind(process.env);
    const memory = kind === "memory";
    console.log(`[commerce] store=${kind}${overridden ? " (production override COMMERCE_ALLOW_MEMORY_IN_PRODUCTION=1: data is lost on restart)" : ""}`);
    let repo;
    if (memory) {
      repo = createMemoryRepo();
    } else {
      const { createMongoRepo } = require("./repo/mongoRepo");
      repo = createMongoRepo();
    }
    defaultCtx = createContext({ repo });
    if (process.env.COMMERCE_DEMO_SEED === "1") {
      if (memory) {
        const { seedDemo } = require("./demoSeed");
        defaultCtx.seeding = seedDemo(defaultCtx).then(
          (r) => console.log(`[commerce] Demo data seeded in memory: ${r.products} products, ${r.stores} stores.`),
          (e) => console.error("[commerce] Demo seed failed:", e.message),
        );
      } else {
        console.warn("[commerce] COMMERCE_DEMO_SEED=1 only applies with COMMERCE_STORE=memory; use scripts/seed-demo.js for MongoDB.");
      }
    }
  }
  return defaultCtx;
}

function setDefaultContext(ctx) {
  defaultCtx = ctx;
}

module.exports = { createContext, getDefaultContext, setDefaultContext, selectStoreKind };
