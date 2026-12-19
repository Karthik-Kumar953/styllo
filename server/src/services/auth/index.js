const { resolveAuthSecret, createTokenService } = require("./tokens");
const { createAuthMiddleware } = require("./middleware");
const { createAuthService } = require("./authService");

const kits = new WeakMap();

/**
 * Auth pieces shared by the auth, merchant and marketplace routers so they
 * verify tokens with the same secret. One kit per commerce context.
 */
function getAuthKit(ctx, { secret, ttlSeconds } = {}) {
  let kit = kits.get(ctx);
  if (!kit) {
    const tokens = createTokenService({ secret: secret || resolveAuthSecret(), ttlSeconds });
    kit = {
      tokens,
      service: createAuthService({ repo: ctx.repo, tokens, now: ctx.now }),
      mw: createAuthMiddleware({ tokens, getUser: (id) => (/^[a-f0-9]{24}$/.test(String(id)) ? ctx.repo.getUserById(id) : null) }),
    };
    kits.set(ctx, kit);
  }
  return kit;
}

module.exports = { getAuthKit, resolveAuthSecret, createTokenService };
