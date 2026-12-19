const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate } = require("../services/commerce/gate");
const { ok, wrap, errorHandler, notFoundHandler } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const { createWardrobeService } = require("../services/wardrobe/wardrobeService");

const repos = new WeakMap();

/** One wardrobe repository per commerce context: memory when COMMERCE_STORE=memory, Mongo otherwise. */
function getWardrobeRepo(ctx) {
  let repo = repos.get(ctx);
  if (!repo) {
    if (ctx.repo.kind === "mongo") repo = require("../services/wardrobe/repo/mongoRepo").createMongoWardrobeRepo();
    else repo = require("../services/wardrobe/repo/memoryRepo").createMemoryWardrobeRepo({ now: ctx.now });
    repos.set(ctx, repo);
  }
  return repo;
}

/**
 * Digital wardrobe API. The lead mounts it at /api/wardrobe.
 * Every route needs a signed-in user (any role); all data is scoped by the
 * userId from the verified token, never from the request.
 *
 *   GET    /options
 *   GET    /items?q&category&subtype&color&pattern&occasion&season&brand&favorite=1&unworn=1&collection&sort&page&pageSize
 *   GET    /items?compact=1                  items without images (stylist context.wardrobe)
 *   POST   /items   GET|PUT|PATCH|DELETE /items/:id
 *   POST   /items/:id/wear {date?}   DELETE /items/:id/wear/:date
 *   GET|POST /collections   PUT|DELETE /collections/:id
 *   GET|POST /outfits   GET /outfits/history   PUT|DELETE /outfits/:id
 *   POST   /outfits/:id/wear {date?}   DELETE /outfits/:id/wear/:date
 *   GET    /planner?week=YYYY-MM-DD   PUT /planner {week, days}
 *   GET    /insights/summary|duplicates|combinations|essentials
 *   POST   /insights/duplicates/dismiss {a,b}
 *   POST   /insights/compatibility {itemId} | {category, subtype?, colors:[hex], pattern?}
 *   POST   /insights/capsule {maxItems?, occasion?, season?}
 *   POST   /insights/packing {days, maxItems, laundry, occasions?, tempC?, rain?}
 *   POST   /insights/weather {tempC?, conditions?[]}
 *   GET    /export          DELETE /data?confirm=yes
 */
function createWardrobeRouter({ ctx = getDefaultContext(), secret, repo = getWardrobeRepo(ctx), now = ctx.now } = {}) {
  const { mw } = getAuthKit(ctx, { secret });
  const svc = createWardrobeService({ repo, now });
  const router = express.Router();
  const uid = (req) => req.auth.userId;

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(express.json({ limit: "1mb" }));
  router.use(createGate(ctx));
  router.use((_req, _res, next) => {
    Promise.resolve(repo.ready()).then(() => next(), next);
  });
  router.use(mw.requireAuth);

  router.get("/options", wrap(async (_req, res) => ok(res, svc.options())));

  // items
  router.get("/items", wrap(async (req, res) => ok(res, await svc.listItems(uid(req), req.query))));
  router.post("/items", wrap(async (req, res) => ok(res, await svc.createItem(uid(req), req.body), 201)));
  router.get("/items/:id", wrap(async (req, res) => ok(res, await svc.getItem(uid(req), req.params.id))));
  const update = wrap(async (req, res) => ok(res, await svc.updateItem(uid(req), req.params.id, req.body)));
  router.put("/items/:id", update);
  router.patch("/items/:id", update);
  router.delete("/items/:id", wrap(async (req, res) => ok(res, await svc.deleteItem(uid(req), req.params.id))));
  router.post("/items/:id/wear", wrap(async (req, res) => ok(res, await svc.logWear(uid(req), req.params.id, req.body && req.body.date), 201)));
  router.delete("/items/:id/wear/:date", wrap(async (req, res) => ok(res, await svc.unlogWear(uid(req), req.params.id, req.params.date))));

  // collections
  router.get("/collections", wrap(async (req, res) => ok(res, { items: await svc.listCollections(uid(req)) })));
  router.post("/collections", wrap(async (req, res) => ok(res, await svc.createCollection(uid(req), req.body), 201)));
  router.put("/collections/:id", wrap(async (req, res) => ok(res, await svc.updateCollection(uid(req), req.params.id, req.body))));
  router.delete("/collections/:id", wrap(async (req, res) => ok(res, await svc.deleteCollection(uid(req), req.params.id))));

  // outfits
  router.get("/outfits/history", wrap(async (req, res) => ok(res, await svc.outfitHistory(uid(req), { limit: Number.parseInt(req.query.limit, 10) || 60 }))));
  router.get("/outfits", wrap(async (req, res) => ok(res, { items: await svc.listOutfits(uid(req)) })));
  router.post("/outfits", wrap(async (req, res) => ok(res, await svc.createOutfit(uid(req), req.body), 201)));
  router.put("/outfits/:id", wrap(async (req, res) => ok(res, await svc.updateOutfit(uid(req), req.params.id, req.body))));
  router.delete("/outfits/:id", wrap(async (req, res) => ok(res, await svc.deleteOutfit(uid(req), req.params.id))));
  router.post("/outfits/:id/wear", wrap(async (req, res) => ok(res, await svc.wearOutfit(uid(req), req.params.id, req.body && req.body.date), 201)));
  router.delete("/outfits/:id/wear/:date", wrap(async (req, res) => ok(res, await svc.unwearOutfit(uid(req), req.params.id, req.params.date))));

  // weekly planner
  router.get("/planner", wrap(async (req, res) => ok(res, await svc.getPlanner(uid(req), req.query.week))));
  router.put("/planner", wrap(async (req, res) => ok(res, await svc.putPlanner(uid(req), req.body))));

  // insights
  router.get("/insights/summary", wrap(async (req, res) => ok(res, await svc.summary(uid(req)))));
  router.get("/insights/duplicates", wrap(async (req, res) => ok(res, await svc.duplicates(uid(req)))));
  router.post("/insights/duplicates/dismiss", wrap(async (req, res) => ok(res, await svc.dismissDuplicate(uid(req), req.body))));
  router.get("/insights/combinations", wrap(async (req, res) => ok(res, await svc.combinations(uid(req)))));
  router.get("/insights/essentials", wrap(async (req, res) => ok(res, await svc.essentials(uid(req)))));
  router.post("/insights/compatibility", wrap(async (req, res) => ok(res, await svc.compatibility(uid(req), req.body))));
  router.post("/insights/capsule", wrap(async (req, res) => ok(res, await svc.capsule(uid(req), req.body || {}))));
  router.post("/insights/packing", wrap(async (req, res) => ok(res, await svc.packing(uid(req), req.body || {}))));
  router.post("/insights/weather", wrap(async (req, res) => ok(res, await svc.weather(uid(req), req.body || {}))));

  // privacy: full export and deletion
  router.get("/export", wrap(async (req, res) => {
    res.set("Content-Disposition", 'attachment; filename="styllo-wardrobe.json"');
    ok(res, await svc.exportAll(uid(req)));
  }));
  router.delete("/data", wrap(async (req, res) => {
    if (req.query.confirm !== "yes") throw E.badRequest("Add ?confirm=yes to permanently delete your whole wardrobe.", { code: "confirmation_required" });
    ok(res, await svc.deleteAll(uid(req)));
  }));

  router.use(notFoundHandler);
  router.use(errorHandler);
  return router;
}

module.exports = { createWardrobeRouter, getWardrobeRepo };
