const express = require("express");
const { createContext } = require("../../commerce/context");
const seam = require("../../commerce/__tests__/mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createWardrobeRouter } = require("../../../routes/wardrobe");

const SECRET = "test-secret-".padEnd(48, "w");

/** Synthetic JPEG (headers only, no real pixels) with optional EXIF/COM junk to be stripped. */
function makeJpeg({ w = 600, h = 800, exif = false, bytes = 0 } = {}) {
  const seg = (marker, payload) => {
    const len = Buffer.alloc(2);
    len.writeUInt16BE(payload.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), len, payload]);
  };
  const parts = [Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from("JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00", "latin1"))];
  if (exif) {
    parts.push(seg(0xe1, Buffer.from("Exif\0\0GPSLatitude:17.4N;Make:SecretCam", "latin1")));
    parts.push(seg(0xfe, Buffer.from("comment with personal text", "latin1")));
  }
  const sof = Buffer.alloc(15);
  sof[0] = 8;
  sof.writeUInt16BE(h, 1);
  sof.writeUInt16BE(w, 3);
  sof[5] = 3;
  parts.push(seg(0xc0, sof));
  parts.push(seg(0xda, Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0])));
  parts.push(Buffer.alloc(bytes, 0x11), Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

const b64 = (buf) => buf.toString("base64");

async function startApp() {
  await seam.prepare();
  const clock = { t: Date.parse("2026-12-19T10:00:00Z") };
  const now = () => new Date(clock.t);
  const ctx = createContext({ repo: seam.makeRepo({ now }), now });
  const app = express();
  const auth = createAuthRouter({ ctx, secret: SECRET, loginMax: 50 });
  const wardrobe = createWardrobeRouter({ ctx, secret: SECRET });
  app.use("/api/auth", auth);
  app.use("/api/wardrobe", wardrobe);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(method, path, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, json, data: json && json.data, error: json && json.error, headers: res.headers };
  }
  let seq = 0;
  const api = {
    clock,
    ctx,
    call,
    get: (p, t) => call("GET", p, { token: t }),
    post: (p, body, t) => call("POST", p, { token: t, body }),
    put: (p, body, t) => call("PUT", p, { token: t, body }),
    patch: (p, body, t) => call("PATCH", p, { token: t, body }),
    del: (p, t) => call("DELETE", p, { token: t }),
    async register(accountType = "customer") {
      const email = `w${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const body = { name: "Tester", email, password: "correct horse 9", accountType };
      if (accountType === "merchant") body.businessName = "Shop";
      const r = await call("POST", "/api/auth/register", { body });
      if (r.status !== 201) throw new Error(`register failed ${JSON.stringify(r.json)}`);
      return r.data.token;
    },
    /** Create an item; returns the API data. */
    async item(token, fields = {}) {
      const r = await call("POST", "/api/wardrobe/items", { token, body: { category: "top", subtype: "shirt", colors: ["#14235a"], pattern: "solid", ...fields } });
      if (r.status !== 201) throw new Error(`item failed ${JSON.stringify(r.json)}`);
      return r.data;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

module.exports = { startApp, makeJpeg, b64, SECRET };
