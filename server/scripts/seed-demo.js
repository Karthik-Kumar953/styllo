#!/usr/bin/env node
/**
 * Seed synthetic demo merchants, stores, products and stock (all demo: true).
 *
 *   node scripts/seed-demo.js --dry-run            describe what would be created, touch nothing
 *   node scripts/seed-demo.js --confirm            write to the database named in MONGODB_URI
 *   node scripts/seed-demo.js --confirm --uri=...  write to an explicit URI (e.g. a local test DB)
 *
 * It prints the target database name first and refuses to write unless
 * --confirm is passed. Set COMMERCE_DEMO_PASSWORD to choose the demo accounts'
 * password; otherwise a random one is generated and printed once.
 * For a MongoDB-free demo use COMMERCE_STORE=memory COMMERCE_DEMO_SEED=1 instead.
 */
const path = require("path");
const crypto = require("crypto");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

/** Database name from a MongoDB URI without ever printing credentials. */
function databaseName(uri) {
  const m = /^mongodb(?:\+srv)?:\/\/[^/]*\/([^?]*)/i.exec(uri || "");
  return m && m[1] ? decodeURIComponent(m[1]) : "(default: test)";
}
function hostOf(uri) {
  const m = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(uri || "");
  return m ? m[1] : "(unknown host)";
}

async function main() {
  const { buildDemoCatalog, seedDemo } = require("../src/services/commerce/demoSeed");

  if (flag("dry-run")) {
    const c = buildDemoCatalog();
    const variants = c.products.reduce((n, p) => n + p.variants.length, 0);
    console.log(`Dry run: ${c.merchants.length} merchants, ${c.merchants.reduce((n, m) => n + m.stores.length, 0)} stores, ${c.products.length} products, ${variants} variants. Nothing written.`);
    return;
  }

  const uri = opt("uri") || process.env.MONGODB_URI;
  if (!uri) throw new Error("Set MONGODB_URI or pass --uri=...");
  console.log(`Target database: ${databaseName(uri)} on ${hostOf(uri)}`);
  if (!flag("confirm")) {
    console.error("Refusing to write without --confirm. Re-run with --confirm after checking the target above (or use --dry-run).");
    process.exitCode = 1;
    return;
  }

  const mongoose = require("mongoose");
  const { createMongoRepo } = require("../src/services/commerce/repo/mongoRepo");
  const { createContext } = require("../src/services/commerce/context");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  try {
    console.log(`Connected to database: ${mongoose.connection.db.databaseName}`);
    const repo = createMongoRepo();
    await repo.ready();
    const password = process.env.COMMERCE_DEMO_PASSWORD || crypto.randomBytes(9).toString("base64url");
    const result = await seedDemo(createContext({ repo }), { password });
    if (result.skipped) {
      console.log("Demo data already present; nothing changed.");
    } else {
      console.log(`Seeded ${result.stores} stores, ${result.products} products, ${result.variants} variants (all demo: true).`);
      if (!process.env.COMMERCE_DEMO_PASSWORD) console.log(`Demo account password (shown once): ${password}`);
      console.log("Demo owner logins use the @demo.styllo.test addresses listed in src/services/commerce/demoSeed.js.");
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exitCode = 1;
});
