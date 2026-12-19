const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { insideRoot } = require("../stack");

test("insideRoot: only paths within the root qualify; prefix siblings, traversal and other drives do not", () => {
  const root = path.resolve("spa-root");
  assert.equal(insideRoot(root, root), true);
  assert.equal(insideRoot(root, path.join(root, "index.html")), true);
  assert.equal(insideRoot(root, path.join(root, "a", "b", "c.js")), true);
  assert.equal(insideRoot(root, root + "-evil"), false, "string-prefix sibling");
  assert.equal(insideRoot(root, path.join(root, "..", "secret.txt")), false);
  assert.equal(insideRoot(root, path.join(root, "a", "..", "..", "x")), false);
  assert.equal(insideRoot(root, path.resolve(root, "..")), false);
  if (process.platform === "win32") {
    assert.equal(insideRoot("C:\\spa", "D:\\spa\\index.html"), false, "other drive");
    assert.equal(insideRoot("C:\\spa", "c:\\spa\\index.html"), true);
  } else {
    assert.equal(insideRoot("/spa", "/etc/passwd"), false);
  }
});
