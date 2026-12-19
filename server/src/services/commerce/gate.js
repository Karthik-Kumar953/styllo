const { E } = require("./errors");
const { startSweeper } = require("./reservationService");

function dbConnected(ctx) {
  if (ctx.repo.kind !== "mongo") return true;
  return require("mongoose").connection.readyState === 1;
}

/**
 * If the startup connection failed (for example an Atlas allowlist blip), nothing else retries it,
 * so a Mongo-backed request kicks off connectDB() (idempotent: it shares one in-flight attempt)
 * and waits briefly for it. Never throws; the caller answers 503 if it did not connect in time.
 */
async function tryReconnect(waitMs = 1500) {
  if (!process.env.MONGODB_URI) return;
  try {
    const attempt = require("../../config/db").connectDB().catch(() => {});
    let timer;
    await Promise.race([attempt, new Promise((r) => (timer = setTimeout(r, waitMs)))]);
    clearTimeout(timer);
  } catch {
    /* stay disconnected; the gate answers 503 */
  }
}

/** Middleware: 503 until the store is reachable (retrying the connection on demand), then wait for indexes / demo seeding. */
function createGate(ctx) {
  return (_req, _res, next) => {
    (async () => {
      if (!dbConnected(ctx) && ctx.repo.kind === "mongo") await tryReconnect();
      if (!dbConnected(ctx)) throw E.unavailable("The database is not connected yet. Try again shortly.");
      await ctx.repo.ready();
      if (ctx.seeding) await ctx.seeding;
    })().then(() => next(), next);
  };
}

/** One expiry sweeper per context, shared by the merchant and marketplace routers. */
function ensureSweeper(ctx, { enabled = true, intervalMs } = {}) {
  if (!enabled) return () => {};
  if (!ctx.stopSweeper) ctx.stopSweeper = startSweeper(ctx, { intervalMs, canRun: () => dbConnected(ctx) });
  return () => {
    if (ctx.stopSweeper) ctx.stopSweeper();
    ctx.stopSweeper = null;
  };
}

module.exports = { createGate, ensureSweeper, dbConnected };
