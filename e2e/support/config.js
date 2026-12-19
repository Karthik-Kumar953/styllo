// Shared by playwright.config.js, the global setup and every test worker.
const os = require("node:os");
const path = require("node:path");

const API_PORT = Number(process.env.E2E_API_PORT || 3171);
const SPA_PORT = Number(process.env.E2E_SPA_PORT || 4171);

// Safety: never run against the developer's own servers or the parent's isolated stack.
const FORBIDDEN_PORTS = [3001, 5173, 3152, 4152];
for (const p of [API_PORT, SPA_PORT]) {
  if (FORBIDDEN_PORTS.includes(p)) throw new Error(`E2E port ${p} is reserved for another stack`);
}

const REPO_ROOT = path.resolve(__dirname, "..", "..");
// Work dir (build output, logs, state) lives OUTSIDE the repo.
const WORK_DIR = path.resolve(process.env.E2E_WORK_DIR || path.join(os.tmpdir(), "styllo-e2e"));

module.exports = {
  API_PORT,
  SPA_PORT,
  HOST: "127.0.0.1",
  API_URL: `http://127.0.0.1:${API_PORT}`,
  SPA_URL: `http://127.0.0.1:${SPA_PORT}`,
  REPO_ROOT,
  WORK_DIR,
  SPA_DIR: path.join(WORK_DIR, "spa"),
  STATE_FILE: path.join(WORK_DIR, "state.json"),
};
