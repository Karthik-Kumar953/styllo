import test from "node:test";
import assert from "node:assert/strict";
import { canShareFiles, shareResult } from "../share.js";

const file = { name: "look.png", type: "image/png" };

function fakeEnv({ nav = {}, withDoc = true } = {}) {
  const clicks = [];
  const revoked = [];
  const doc = {
    body: { appendChild() {} },
    createElement: () => ({
      click() {
        clicks.push(this.download);
      },
      remove() {},
    }),
  };
  const urlApi = { createObjectURL: () => "blob:fake", revokeObjectURL: (u) => revoked.push(u) };
  return { env: { nav, doc: withDoc ? doc : undefined, urlApi }, clicks, revoked };
}

test("canShareFiles needs share + canShare(files)", () => {
  assert.equal(canShareFiles([file], {}), false);
  assert.equal(canShareFiles([file], { share() {}, canShare: () => false }), false);
  assert.equal(canShareFiles([file], { share() {}, canShare: () => true }), true);
  assert.equal(canShareFiles([], { share() {}, canShare: () => true }), false);
});

test("shares files natively when supported", async () => {
  let data;
  const { env } = fakeEnv({ nav: { share: async (d) => (data = d), canShare: () => true } });
  assert.equal(await shareResult({ title: "Look", files: [file] }, env), "shared");
  assert.deepEqual(data.files, [file]);
});

test("cancelling the share sheet is not an error and does not download", async () => {
  const { env, clicks } = fakeEnv({
    nav: {
      share: async () => {
        throw Object.assign(new Error("x"), { name: "AbortError" });
      },
      canShare: () => true,
    },
  });
  assert.equal(await shareResult({ files: [file] }, env), "cancelled");
  assert.equal(clicks.length, 0);
});

test("falls back to download when files can't be shared", async () => {
  const { env, clicks } = fakeEnv({ nav: { share: async () => {}, canShare: () => false } });
  assert.equal(await shareResult({ files: [file] }, env), "downloaded");
  assert.deepEqual(clicks, ["look.png"]);
});

test("falls back to download without navigator.share, and when share fails", async () => {
  const a = fakeEnv({ nav: {} });
  assert.equal(await shareResult({ files: [file] }, a.env), "downloaded");
  const b = fakeEnv({
    nav: {
      share: async () => {
        throw new Error("NotAllowedError");
      },
      canShare: () => true,
    },
  });
  assert.equal(await shareResult({ files: [file] }, b.env), "downloaded");
});

test("text-only: shares, else copies, else unsupported", async () => {
  let copied;
  const a = fakeEnv({ nav: { clipboard: { writeText: async (t) => (copied = t) } } });
  assert.equal(await shareResult({ text: "Hi", url: "https://x" }, a.env), "copied");
  assert.equal(copied, "Hi https://x");
  assert.equal(await shareResult({ text: "Hi" }, fakeEnv({ nav: {} }).env), "unsupported");
  assert.equal(await shareResult({ text: "Hi" }, fakeEnv({ nav: { share: async () => {} } }).env), "shared");
});

test("no DOM available: unsupported rather than throwing", async () => {
  const { env } = fakeEnv({ nav: {}, withDoc: false });
  assert.equal(await shareResult({ files: [file] }, env), "unsupported");
});
