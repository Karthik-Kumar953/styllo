const { ApiError } = require("../../commerce/errors");
const { sandboxProvider } = require("./sandboxProvider");

const PROVIDERS = { sandbox: sandboxProvider };

/**
 * Payment provider registry. Only "sandbox" exists: this build cannot take
 * real payments. Asking for anything else fails instead of falling back.
 */
function getProvider(name = "sandbox") {
  const p = PROVIDERS[name];
  if (!p) throw new ApiError(400, "provider_unavailable", "Only the sandbox payment provider is available. No real payments are supported.");
  return p;
}

module.exports = { getProvider, PROVIDERS };
