const { createMemoryStore } = require("./repo/memoryStore");

const stores = new WeakMap();

/**
 * One storefront store per commerce context, so it follows COMMERCE_STORE: a
 * memory context gets a memory store, a Mongo context gets Mongo collections.
 */
function getStore(ctx) {
  let s = stores.get(ctx);
  if (!s) {
    if (ctx.repo.kind === "mongo") {
      const { createMongoStore } = require("./repo/mongoStore");
      s = createMongoStore({ now: ctx.now });
    } else {
      s = createMemoryStore({ now: ctx.now });
    }
    stores.set(ctx, s);
  }
  return s;
}

module.exports = { getStore };
