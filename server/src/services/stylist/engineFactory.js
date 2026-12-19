/**
 * Picks the stylist engine from configuration (M10.1).
 *
 *   STYLIST_ENGINE=legacy        (default) the M9 engine, in-memory conversations, exactly as before.
 *   STYLIST_ENGINE=intelligence  the M9 engine plus the M10.1 intelligence pipeline (structured interpretation,
 *                                versioned looks, typed pending questions, preference proposals) and the
 *                                configured conversation store (STYLIST_STORE=memory|mongo; see storeFactory).
 *
 * Rollback is a configuration change: set STYLIST_ENGINE=legacy (or remove it) and restart.
 * An unknown value falls back to legacy with a warning, never to a half-configured engine.
 */
const { createEngine } = require("./engine");

const ENGINES = Object.freeze(["legacy", "intelligence"]);

function engineMode(env = process.env) {
  const raw = String(env.STYLIST_ENGINE || "").trim().toLowerCase();
  if (!raw) return { mode: "legacy", warning: null };
  if (ENGINES.includes(raw)) return { mode: raw, warning: null };
  return { mode: "legacy", warning: `STYLIST_ENGINE="${raw.slice(0, 20)}" is not one of ${ENGINES.join(", ")}; using legacy.` };
}

/**
 * createStylistEngine({ env, catalog, llm, store, logger }) -> engine
 * Dependencies are injectable for tests; production calls it with no arguments.
 */
function createStylistEngine({ env = process.env, catalog, llm, store, logger = console } = {}) {
  const { mode, warning } = engineMode(env);
  if (warning && logger && typeof logger.warn === "function") logger.warn(`[stylist] ${warning}`);
  if (mode === "legacy") return createEngine({ ...(catalog ? { catalog } : {}), ...(llm ? { llm } : {}), ...(store ? { store } : {}) });

  const { createIntelligence } = require("./intelligence/pipeline");
  const chosenStore = store || require("./storeFactory").createStylistStore({ env });
  const engineLlm = llm || require("./llm").createLlm();
  const intelligence = createIntelligence({ llm: engineLlm });
  return createEngine({ ...(catalog ? { catalog } : {}), llm: engineLlm, store: chosenStore, intelligence });
}

module.exports = { createStylistEngine, engineMode, ENGINES };
