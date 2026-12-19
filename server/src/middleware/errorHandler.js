/** JSON 404 for unknown /api routes. */
function apiNotFound(req, res) {
  const message = `No such API route: ${req.method} ${req.path}`;
  return res.status(404).json({ success: false, message, error: { code: "NOT_FOUND", message } });
}

/** Central error handler: never leaks stack traces or internals. */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let status = Number.isInteger(err?.status) ? err.status : Number.isInteger(err?.statusCode) ? err.statusCode : 500;
  if (status < 400 || status > 599) status = 500;

  let code = err?.code && typeof err.code === "string" && /^[A-Z_]+$/.test(err.code) ? err.code : null;
  let message;
  if (err?.type === "entity.too.large") { status = 413; code = "PAYLOAD_TOO_LARGE"; message = "Request body is too large."; }
  else if (err?.type === "entity.parse.failed") { status = 400; code = "INVALID_JSON"; message = "Request body is not valid JSON."; }
  else if (status >= 500) { message = "Something went wrong on our side. Please try again."; }
  else { message = err?.expose !== false && err?.message ? String(err.message) : "Request failed."; }

  if (!code) code = status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST";
  if (status >= 500) console.error(`[api] ${req.method} ${req.path} -> ${status} ${code} (${err?.name || "Error"})`);

  return res.status(status).json({ success: false, message, error: { code, message } });
}

module.exports = { apiNotFound, errorHandler };
