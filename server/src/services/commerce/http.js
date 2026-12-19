const { ApiError } = require("./errors");

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const list = (res, items, page, pageSize, total) => ok(res, { items, page, pageSize, total });

/** Wrap an async handler so rejections reach the router's error handler. */
const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);

function errorHandler(err, _req, res, _next) {
  if (res.headersSent) return;
  if (err instanceof ApiError) {
    if (err.retryAfterSec) res.set("Retry-After", String(err.retryAfterSec));
    const error = { code: err.code, message: err.message };
    if (err.details !== undefined) error.details = err.details;
    return res.status(err.status).json({ success: false, error });
  }
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, error: { code: "invalid_json", message: "Request body is not valid JSON." } });
  }
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ success: false, error: { code: "payload_too_large", message: "Request body is too large." } });
  }
  console.error("[commerce] Unexpected error:", err && err.message);
  return res.status(500).json({ success: false, error: { code: "server_error", message: "Something went wrong." } });
}

function notFoundHandler(_req, res) {
  res.status(404).json({ success: false, error: { code: "not_found", message: "Route not found." } });
}

function parsePaging(query, { defaultSize = 20, maxSize = 50 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Number.parseInt(query.pageSize, 10) || defaultSize));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

module.exports = { ok, list, wrap, errorHandler, notFoundHandler, parsePaging };
