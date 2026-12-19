#!/usr/bin/env node
/**
 * Reconcile DRY RUN: compare stock counters, holds, the stock-movement ledger, storefront orders and the AI
 * credit ledger, and print every discrepancy. It NEVER writes.
 *
 *   node scripts/reconcile-dry-run.js --demo                       seed synthetic demo data in memory and check it
 *   node scripts/reconcile-dry-run.js --fixture=path/to/data.json  check a JSON snapshot ({ merchantId, inventory, movements,
 *                                                                  reservations, orders, creditAccount, creditLedger })
 *   node scripts/reconcile-dry-run.js --uri=mongodb://localhost:27017/styllo_test [--merchant=<id>]
 *                                                                  read a LOCAL TEST database (host must be localhost and the
 *                                                                  database name must contain "test"; MONGODB_URI is never used)
 *   add --json for machine-readable output; --stale-minutes=15 sets the "stuck" threshold. Exit code: 0 clean or warnings
 *   only, 1 errors found, 2 refused or failed.
 *
 * Any database target other than memory/fixture is refused unless --uri passes the localhost + "test" check.
 */
const fs = require("fs");
const path = require("path");
const { analyze, reconcile, formatReport, checkTarget } = require("../src/services/storefront/reconcileService");

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : undefined;
};
const staleMs = (Number.parseInt(opt("stale-minutes"), 10) || 15) * 60 * 1000;

async function main() {
  const fixture = opt("fixture");
  const uri = opt("uri");
  const memory = flag("demo") || flag("memory") || Boolean(fixture) || (!uri && String(process.env.COMMERCE_STORE || "").toLowerCase() === "memory");
  const target = checkTarget({ memory, uri });
  if (!target.ok) {
    console.error(`REFUSED: ${target.reason}`);
    return 2;
  }
  let report;
  if (fixture) {
    const data = JSON.parse(fs.readFileSync(path.resolve(fixture), "utf8"));
    const findings = analyze(data, { now: new Date(), staleMs });
    const byCode = {};
    const sev = { error: 0, warn: 0, info: 0 };
    for (const f of findings) {
      sev[f.severity] += 1;
      byCode[f.code] = (byCode[f.code] || 0) + 1;
    }
    report = { dryRun: true, generatedAt: new Date().toISOString(), truncated: false, merchants: [{ merchantId: data.merchantId, inventoryRows: (data.inventory || []).length, movements: (data.movements || []).length, reservations: (data.reservations || []).length, orders: (data.orders || []).length, findings: findings.length }], summary: { total: findings.length, ...sev, byCode }, findings };
  } else if (target.kind === "memory") {
    const { createContext } = require("../src/services/commerce/context");
    const { createMemoryRepo } = require("../src/services/commerce/repo/memoryRepo");
    const ctx = createContext({ repo: createMemoryRepo() });
    if (flag("demo")) await require("../src/services/commerce/demoSeed").seedDemo(ctx);
    report = await reconcile(ctx, { merchantIds: opt("merchant") ? [opt("merchant")] : undefined });
  } else {
    console.log(`Target database: ${target.db} on ${target.host} (read only)`);
    const mongoose = require("mongoose");
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false });
    try {
      const { createContext } = require("../src/services/commerce/context");
      const { createMongoRepo } = require("../src/services/commerce/repo/mongoRepo");
      const ctx = createContext({ repo: createMongoRepo() });
      report = await reconcile(ctx, { merchantIds: opt("merchant") ? [opt("merchant")] : undefined });
    } finally {
      await mongoose.disconnect();
    }
  }
  console.log(flag("json") ? JSON.stringify(report, null, 2) : formatReport(report));
  return report.summary.error > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error("Reconcile failed:", err && err.message);
    process.exit(2);
  },
);
