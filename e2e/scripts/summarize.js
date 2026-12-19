// Prints PASS/FAIL/SKIP per test from test-results/results.json (run after `npx playwright test`).
const path = require("node:path");
const report = require(path.join(__dirname, "..", "test-results", "results.json"));
const rows = [];
function walk(suite) {
  for (const spec of suite.specs || []) {
    for (const t of spec.tests) {
      const status = { expected: "PASS", unexpected: "FAIL", skipped: "SKIP", flaky: "FLAKY" }[t.status] || t.status;
      rows.push({ file: path.basename(spec.file), project: t.projectName, status, title: spec.title });
    }
  }
  for (const child of suite.suites || []) walk(child);
}
for (const s of report.suites) walk(s);
for (const r of rows) console.log(`${r.status.padEnd(5)} | ${r.file.padEnd(16)} | ${r.project.padEnd(14)} | ${r.title}`);
const n = (s) => rows.filter((r) => r.status === s).length;
console.log(`\nPASS ${n("PASS")}  FAIL ${n("FAIL")}  SKIP ${n("SKIP")}  FLAKY ${n("FLAKY")}  total ${rows.length}`);
