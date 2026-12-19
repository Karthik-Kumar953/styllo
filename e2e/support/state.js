const fs = require("node:fs");
const cfg = require("./config");

let cached;
/** Run-scoped values written by global setup (secrets are random per run; demo data is synthetic). */
function getState() {
  if (!cached) cached = JSON.parse(fs.readFileSync(process.env.E2E_STATE_FILE || cfg.STATE_FILE, "utf8"));
  return cached;
}

const demo = {
  owner: () => `owner.charminar@${getState().demoDomain}`,
  owner2: () => `owner.hitech@${getState().demoDomain}`,
  customer: () => `customer@${getState().demoDomain}`,
  password: () => getState().demoPassword,
};

module.exports = { getState, demo };
