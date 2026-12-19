const test = require("node:test");
const assert = require("node:assert/strict");
const { apiNotFound, errorHandler } = require("../errorHandler");

function res() {
  return { statusCode: 200, body: undefined, headersSent: false, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

test("404 handler returns JSON envelope", () => {
  const r = res();
  apiNotFound({ method: "GET", path: "/nope" }, r);
  assert.equal(r.statusCode, 404);
  assert.equal(r.body.success, false);
  assert.equal(r.body.error.code, "NOT_FOUND");
});

test("error handler hides internals on 5xx", () => {
  const r = res();
  const log = console.error; console.error = () => {};
  try { errorHandler(new Error("db password is hunter2"), { method: "GET", path: "/x" }, r, () => {}); } finally { console.error = log; }
  assert.equal(r.statusCode, 500);
  assert.ok(!JSON.stringify(r.body).includes("hunter2"));
  assert.equal(r.body.error.code, "INTERNAL_ERROR");
});

test("malformed JSON and oversize bodies map to 400 / 413", () => {
  let r = res();
  errorHandler(Object.assign(new SyntaxError("bad"), { type: "entity.parse.failed", status: 400 }), { method: "POST", path: "/x" }, r, () => {});
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.code, "INVALID_JSON");
  r = res();
  errorHandler(Object.assign(new Error("big"), { type: "entity.too.large", status: 413 }), { method: "POST", path: "/x" }, r, () => {});
  assert.equal(r.statusCode, 413);
});
