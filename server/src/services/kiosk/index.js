const { createMemoryKioskStore } = require("./memoryStore");

const stores = new WeakMap();

/** One kiosk store per commerce context, matching its repository kind. */
function getKioskStore(ctx) {
  let s = stores.get(ctx);
  if (!s) {
    s = ctx.repo.kind === "mongo" ? require("./mongoStore").createMongoKioskStore() : createMemoryKioskStore();
    stores.set(ctx, s);
  }
  return s;
}

module.exports = { getKioskStore };
