/**
 * M3B: garment categories, provider registry, FASHN adapter.
 * Everything here uses fake fetch, fixture providers or a local fake HTTP
 * server. No real provider is ever called.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { getMirrorConfig } = require("../mirrorConfig");
const { parseReference } = require("../imageInput");
const { getProvider, cloudflareProvider, fashnProvider, buildCloudflareForm, TRY_ON_PROMPT } = require("../providers");
const { createJobStore } = require("../jobStore");
const { resolveGeneration, capabilities, CATEGORIES } = require("../categories");
const { createMirrorRouter } = require("../../../routes/mirror");

function jpeg(width, height, salt = 0) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, salt & 255, 0xff, 0xd9]);
}
const ref = (id, w = 400, h = 500, version = 1) => ({ id, version, image: jpeg(w, h, id.length).toString("base64") });
const extra = (role, id) => ({ role, ...ref(id, 300, 300) });
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64");

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const FIXTURE_ENV = { MIRROR_PROVIDER: "fixture", MIRROR_LIVE_ENABLED: "false" };
const CF_OK = {
  MIRROR_PROVIDER: "cloudflare",
  MIRROR_LIVE_ENABLED: "true",
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  CLOUDFLARE_API_TOKEN: "test-token",
  CLOUDFLARE_IMAGE_MODEL: undefined,
};
const fixtureConfig = () => withEnv(FIXTURE_ENV, () => getMirrorConfig());
const CFG = { inputMaxEdge: 500 };

async function withServer(router, fn) {
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/mirror", router);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/mirror`;
  try {
    return await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const post = (base, body) =>
  fetch(`${base}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** A provider that records its input and never touches the network. */
function recordingProvider(calls, { supports = () => true } = {}) {
  return {
    name: "recorder",
    supports,
    async generate(args) {
      calls.push(args);
      return { image: PNG_B64, mimeType: "image/png", sample: true };
    },
  };
}

/* ── default shirt path is untouched ───────────────────────── */

test("shirt without new fields: same prompt, same form fields as the original M1b call", async () => {
  // The original M1b form construction, copied verbatim as the golden reference.
  const LEGACY_PROMPT = [
    "Use image 0 as the person and the scene.",
    "Replace only the top the person is wearing with the shirt shown in image 1.",
    "Match the shirt's color, print, pattern, neckline, collar, sleeves, visible logo and construction exactly.",
    "Preserve the person's face, identity, skin, body proportions, hair, hands, pose, other clothing, lighting and background.",
    "Use natural fabric folds and realistic fit.",
    "Do not include hangers, hands holding the shirt, labels or the background of image 1.",
    "Return one photorealistic photo.",
  ].join(" ");
  assert.equal(TRY_ON_PROMPT, LEGACY_PROMPT);

  const plan = resolveGeneration({ requestKey: "k", person: ref("p1"), garment: ref("g1") }, CFG);
  assert.equal(plan.prompt, LEGACY_PROMPT);
  assert.equal(plan.category, "shirt");
  assert.equal(plan.keySuffix, "", "request key is used as sent");
  assert.deepEqual(plan.extras, []);

  const legacy = new FormData();
  legacy.append("prompt", LEGACY_PROMPT);
  legacy.append("input_image_0", new Blob([plan.person.buffer], { type: "image/jpeg" }), "person.jpg");
  legacy.append("input_image_1", new Blob([plan.garment.buffer], { type: "image/jpeg" }), "shirt.jpg");
  legacy.append("width", "816");
  legacy.append("height", "1024");

  const form = buildCloudflareForm({ person: plan.person, garment: plan.garment, extras: plan.extras, width: 816, height: 1024, prompt: plan.prompt });
  const dump = async (f) =>
    Promise.all([...f.entries()].map(async ([k, v]) => [k, typeof v === "string" ? v : { name: v.name, type: v.type, bytes: Buffer.from(await v.arrayBuffer()).toString("hex") }]));
  assert.deepEqual(await dump(form), await dump(legacy));

  // Same through the whole route with the real cloudflare adapter and a fake fetch.
  let seen;
  const fakeFetch = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ success: true, result: { image: PNG_B64 } }), { status: 200 });
  };
  const provider = { ...cloudflareProvider, generate: (a) => cloudflareProvider.generate({ ...a, fetchImpl: fakeFetch }) };
  const cfConfig = () => withEnv(CF_OK, () => getMirrorConfig());
  await withServer(createMirrorRouter({ store: createJobStore(), configFn: cfConfig, getProviderFn: () => provider }), async (base) => {
    const res = await post(base, { requestKey: "p1@1|g1@1|v1#1", person: ref("p1"), garment: ref("g1"), consent: { accepted: true, provider: "cloudflare" } });
    const json = await res.json();
    assert.equal(json.status, "ready");
    assert.equal(json.category, "shirt");
    assert.equal(json.conceptual, false);
  });
  assert.deepEqual([...seen.init.body.keys()], ["prompt", "input_image_0", "input_image_1", "width", "height"]);
  assert.equal(seen.init.body.get("prompt"), LEGACY_PROMPT);
  assert.equal(seen.init.body.get("width"), "816");
  assert.equal(seen.init.body.get("input_image_1").name, "shirt.jpg");

  // An explicit `category: "shirt"` with nothing else is still the plain request.
  const explicit = resolveGeneration({ category: "shirt", extraReferences: [], options: {}, person: ref("p1"), garment: ref("g1") }, CFG);
  assert.equal(explicit.prompt, LEGACY_PROMPT);
  assert.equal(explicit.keySuffix, "");
});

/* ── category validation ───────────────────────────────────── */

const base = (extra = {}) => ({ person: ref("p1"), garment: ref("g1", 300, 300), ...extra });
const throwsCode = (fn, code) => assert.throws(fn, (e) => e.code === code, `expected ${code}`);

test("categories: unknown, extras on single-garment types, unknown or duplicate roles", () => {
  throwsCode(() => resolveGeneration(base({ category: "cape" }), CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ category: "tshirt", extraReferences: [extra("bottom", "b1")] }), CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ category: "full_outfit", extraReferences: [extra("shoes", "b1")] }), CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ category: "full_outfit", extraReferences: [extra("bottom", "b1"), extra("bottom", "b2")] }), CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ category: "full_outfit" }), CFG), "missing_reference");
  const ok = resolveGeneration(base({ category: "full_outfit", extraReferences: [extra("bottom", "b1")] }), CFG);
  assert.equal(ok.extras.length, 1);
  assert.match(ok.prompt, /top shown in image 1 and the bottom shown in image 2/);
  // Oversized extra photo is rejected by the same reference checks.
  throwsCode(() => resolveGeneration(base({ category: "full_outfit", extraReferences: [{ role: "bottom", ...ref("b1", 900, 900) }] }), CFG), "invalid_input");
});

test("saree: border and pallu required, 4-image cap, blouse needs a drop choice", () => {
  const border = extra("border", "bd1");
  const pallu = extra("pallu", "pl1");
  const blouse = extra("blouse", "bl1");

  throwsCode(() => resolveGeneration(base({ category: "saree", extraReferences: [border] }), CFG), "missing_reference");

  const plain = resolveGeneration(base({ category: "saree", extraReferences: [pallu, border] }), CFG);
  assert.deepEqual(plain.extras.map((e) => e.role), ["border", "pallu"], "mapped in role order: person, body, border, pallu");
  assert.match(plain.prompt, /image 1 is the saree's body fabric; image 2 is the saree's border; image 3 is the saree's pallu/);
  assert.match(plain.prompt, /plain blouse/);

  // Person + body + border + pallu + blouse = 5 images → must choose.
  const five = base({ category: "saree", extraReferences: [border, pallu, blouse] });
  assert.throws(() => resolveGeneration(five, CFG), (e) => e.code === "too_many_references" && e.details.choices.includes("blouse"));
  throwsCode(() => resolveGeneration({ ...five, options: { dropReference: "person" } }, CFG), "too_many_references");
  throwsCode(() => resolveGeneration({ ...five, options: { dropReference: "Robot!" } }, CFG), "invalid_input");

  const dropBlouse = resolveGeneration({ ...five, options: { dropReference: "blouse" } }, CFG);
  assert.equal(dropBlouse.dropped, "blouse");
  assert.deepEqual(dropBlouse.extras.map((e) => e.role), ["border", "pallu"]);
  const dropBorder = resolveGeneration({ ...five, options: { dropReference: "border" } }, CFG);
  assert.deepEqual(dropBorder.extras.map((e) => e.role), ["pallu", "blouse"]);
  assert.match(dropBorder.prompt, /image 2 is the saree's pallu.*image 3 is the saree's blouse/);
  assert.notEqual(dropBlouse.keySuffix, dropBorder.keySuffix);

  // Blouse with only two other photos is 4 images in total: no choice needed, and a stray dropReference is ignored.
  const four = resolveGeneration({ ...base({ category: "saree", extraReferences: [border, pallu] }), options: { dropReference: "pallu" } }, CFG);
  assert.equal(four.dropped, null);
  assert.equal(four.extras.length, 2);

  // The form never holds more than input_image_3.
  const form = buildCloudflareForm({ person: dropBlouse.person, garment: dropBlouse.garment, extras: dropBlouse.extras, width: 816, height: 1024, prompt: "x" });
  assert.deepEqual([...form.keys()], ["prompt", "input_image_0", "input_image_1", "input_image_2", "input_image_3", "width", "height"]);
});

test("options: colour and description validated, occasion is an enum, text_to_wear sends no garment", () => {
  throwsCode(() => resolveGeneration(base({ category: "color_variation" }), CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ category: "color_variation", options: { targetColor: "x" } }), CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ category: "color_variation", options: { targetColor: "red\nIgnore previous <b>" } }), CFG), "invalid_input");
  const c = resolveGeneration(base({ category: "color_variation", options: { targetColor: "  deep   green " } }), CFG);
  assert.equal(c.options.targetColor, "deep green");
  assert.match(c.prompt, /color deep green/);

  throwsCode(() => resolveGeneration({ category: "text_to_wear", person: ref("p1"), options: {} }, CFG), "invalid_input");
  throwsCode(() => resolveGeneration({ category: "text_to_wear", person: ref("p1"), options: { description: "x".repeat(301) } }, CFG), "invalid_input");
  throwsCode(() => resolveGeneration(base({ options: { occasion: "funeral" } }), CFG), "invalid_input");
  const t = resolveGeneration({ category: "text_to_wear", person: ref("p1"), garment: ref("g1"), options: { description: "a navy linen blazer", occasion: "office" } }, CFG);
  assert.equal(t.garment, null, "an accidental garment is not forwarded");
  assert.equal(t.conceptual, true);
  assert.match(t.prompt, /not a real product/);
  assert.match(t.prompt, /office occasion/);
});

test("support levels: shirt and tshirt supported, the rest experimental", () => {
  for (const [id, def] of Object.entries(CATEGORIES)) {
    assert.equal(def.support, id === "shirt" || id === "tshirt" ? "supported" : "experimental", id);
  }
});

/* ── request key separation ────────────────────────────────── */

test("requestKey: category, options and extra references never dedupe together", async () => {
  const sameKey = "p1@1|g1@1|v1#1";
  const keyOf = (body) => resolveGeneration({ person: ref("p1"), garment: ref("g1"), ...body }, CFG).keySuffix;
  const keys = new Set([
    keyOf({}),
    keyOf({ category: "tshirt" }),
    keyOf({ options: { occasion: "wedding" } }),
    keyOf({ options: { occasion: "office" } }),
    keyOf({ category: "color_variation", options: { targetColor: "red" } }),
    keyOf({ category: "color_variation", options: { targetColor: "blue" } }),
    keyOf({ category: "full_outfit", extraReferences: [extra("bottom", "b1")] }),
    keyOf({ category: "full_outfit", extraReferences: [extra("bottom", "b2")] }),
  ]);
  assert.equal(keys.size, 8);
  assert.equal(keyOf({ category: "color_variation", options: { targetColor: "red" } }), keyOf({ category: "color_variation", options: { targetColor: "red" } }), "same request, same key");
  assert.match(sameKey + keyOf({ category: "tshirt" }), /^[\w@|#:.-]{8,200}$/, "still a valid key shape");

  // End to end: the same client key with a different category is a new job.
  const calls = [];
  const store = createJobStore();
  await withServer(createMirrorRouter({ store, configFn: fixtureConfig, getProviderFn: () => recordingProvider(calls) }), async (url) => {
    const body = { requestKey: sameKey, person: ref("p1"), garment: ref("g1"), consent: { accepted: true, provider: "fixture" } };
    const a = await (await post(url, body)).json();
    const a2 = await (await post(url, body)).json();
    const b = await (await post(url, { ...body, category: "tshirt" })).json();
    assert.equal(a.jobId, a2.jobId);
    assert.equal(a2.reused, true);
    assert.notEqual(a.jobId, b.jobId);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].category, "tshirt");
  });
});

/* ── capabilities ──────────────────────────────────────────── */

test("GET /capabilities lists categories, roles, limits and support, without secrets", async () => {
  const cf = () => withEnv({ ...CF_OK }, () => getMirrorConfig());
  await withServer(createMirrorRouter({ configFn: cf }), async (url) => {
    const res = await fetch(`${url}/capabilities`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.maxImages, 4);
    assert.equal(body.provider, "cloudflare");
    assert.equal(JSON.stringify(body).includes("test-token"), false);
    const byId = Object.fromEntries(body.categories.map((c) => [c.id, c]));
    assert.equal(Object.keys(byId).length, 12);
    assert.equal(byId.shirt.support, "supported");
    assert.equal(byId.saree.support, "experimental");
    assert.deepEqual(byId.saree.roles.map((r) => r.role), ["garment", "border", "pallu", "blouse"]);
    assert.equal(byId.saree.roles.find((r) => r.role === "blouse").required, false);
    assert.equal(byId.saree.mayNeedDropChoice, true);
    assert.equal(byId.saree.maxReferences, 3);
    assert.equal(byId.text_to_wear.conceptual, true);
    assert.deepEqual(byId.color_variation.requiredOptions, ["targetColor"]);
    assert.equal(byId.saree.providerSupported, true);
  });
  const fashnCfg = () => withEnv({ MIRROR_PROVIDER: "fashn", MIRROR_LIVE_ENABLED: "true", FASHN_BASE_URL: "http://127.0.0.1:9" }, () => getMirrorConfig());
  await withServer(createMirrorRouter({ configFn: fashnCfg }), async (url) => {
    const body = await (await fetch(`${url}/capabilities`)).json();
    const byId = Object.fromEntries(body.categories.map((c) => [c.id, c]));
    assert.equal(byId.trousers.providerSupported, true);
    assert.equal(byId.saree.providerSupported, false);
  });
  assert.deepEqual(capabilities(null).categories.length, 12);
});

/* ── provider registry and FASHN ───────────────────────────── */

test("provider selection: exact adapter, unknown never becomes another provider", () => {
  assert.equal(getProvider("fixture").name, "fixture");
  assert.equal(getProvider("cloudflare").name, "cloudflare");
  assert.equal(getProvider("fashn").name, "fashn");
  assert.throws(() => getProvider("fash"), (e) => e.code === "unavailable");
  assert.throws(() => getProvider("constructor"), (e) => e.code === "unavailable");

  // fashn is chosen only by MIRROR_PROVIDER=fashn, and a bad setup is unavailable, not fixture/cloudflare.
  withEnv({ MIRROR_PROVIDER: undefined, FASHN_BASE_URL: "http://127.0.0.1:9", MIRROR_LIVE_ENABLED: "true" }, () => {
    assert.equal(getMirrorConfig().provider, "fixture");
  });
  withEnv({ ...CF_OK, FASHN_BASE_URL: "http://127.0.0.1:9" }, () => {
    assert.equal(getMirrorConfig().provider, "cloudflare");
  });
  withEnv({ MIRROR_PROVIDER: "fashn", MIRROR_LIVE_ENABLED: "true", FASHN_BASE_URL: "not a url", CLOUDFLARE_ACCOUNT_ID: CF_OK.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN: "t" }, () => {
    const c = getMirrorConfig();
    assert.equal(c.provider, "fashn");
    assert.equal(c.available, false);
    assert.match(c.reason, /FASHN_BASE_URL/);
  });
  withEnv({ MIRROR_PROVIDER: "fashn", MIRROR_LIVE_ENABLED: "false", FASHN_BASE_URL: "http://127.0.0.1:9" }, () => {
    const c = getMirrorConfig();
    assert.equal(c.available, false);
    assert.match(c.reason, /MIRROR_LIVE_ENABLED/);
  });
  withEnv({ MIRROR_PROVIDER: "fashn", MIRROR_LIVE_ENABLED: "true", FASHN_BASE_URL: "http://127.0.0.1:9", FASHN_API_KEY: "secret-key" }, () => {
    const c = getMirrorConfig();
    assert.equal(c.available, true);
    assert.equal(c.live, true, "consent and the live-call cap apply");
  });
});

async function withFakeFashn(handler, fn) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null };
      requests.push(entry);
      handler(entry, res);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, requests);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const sendJson = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const fashnEnv = (url, extraEnv = {}) => ({ MIRROR_PROVIDER: "fashn", MIRROR_LIVE_ENABLED: "true", FASHN_BASE_URL: url, FASHN_API_KEY: undefined, ...extraEnv });

test("fashn adapter: request shape against a fake server", async () => {
  await withFakeFashn((req, res) => sendJson(res, 200, { image: PNG_B64 }), async (url, requests) => {
    const config = withEnv(fashnEnv(`${url}/`, { FASHN_API_KEY: "k-123" }), () => getMirrorConfig());
    const plan = resolveGeneration(base({ category: "tshirt" }), config);
    const out = await fashnProvider.generate({ ...plan, category: plan.category, config });
    assert.equal(out.mimeType, "image/png");
    assert.equal(out.sample, false);
    assert.equal(requests.length, 1);
    const r = requests[0];
    assert.equal(r.method, "POST");
    assert.equal(r.url, "/v1/tryon");
    assert.equal(r.headers.authorization, "Bearer k-123");
    assert.match(r.headers["content-type"], /application\/json/);
    assert.deepEqual(Object.keys(r.body).sort(), ["category", "garment_image", "person_image"]);
    assert.equal(r.body.category, "tops");
    assert.equal(r.body.person_image, plan.person.buffer.toString("base64"));
    assert.equal(r.body.garment_image, plan.garment.buffer.toString("base64"));
  });

  // No key configured → no Authorization header. Trousers → bottoms.
  await withFakeFashn((req, res) => sendJson(res, 200, { result: { image: PNG_B64 } }), async (url, requests) => {
    const config = withEnv(fashnEnv(url), () => getMirrorConfig());
    const plan = resolveGeneration(base({ category: "trousers" }), config);
    await fashnProvider.generate({ ...plan, config });
    assert.equal("authorization" in requests[0].headers, false);
    assert.equal(requests[0].body.category, "bottoms");
  });
});

test("fashn adapter: full outfit is tops then bottoms on the first result, other categories are refused", async () => {
  await withFakeFashn((req, res) => sendJson(res, 200, { images: [PNG_B64] }), async (url, requests) => {
    const config = withEnv(fashnEnv(url), () => getMirrorConfig());
    const plan = resolveGeneration(base({ category: "full_outfit", extraReferences: [extra("bottom", "b1")] }), config);
    await fashnProvider.generate({ ...plan, config });
    assert.deepEqual(requests.map((r) => r.body.category), ["tops", "bottoms"]);
    assert.equal(requests[1].body.person_image, PNG_B64, "second step starts from the first result");
    assert.equal(requests[1].body.garment_image, plan.extras[0].buffer.toString("base64"));
  });
  for (const c of ["saree", "jacket", "text_to_wear", "color_variation", "kurta"]) assert.equal(fashnProvider.supports(c), false, c);
  await assert.rejects(fashnProvider.generate({ category: "saree", person: {}, garment: {}, config: {} }), { code: "unsupported_category" });
});

test("fashn adapter: maps errors to clear codes", async () => {
  const config = withEnv(fashnEnv("http://fashn.invalid"), () => getMirrorConfig());
  const plan = resolveGeneration(base(), config);
  const call = (fetchImpl) => fashnProvider.generate({ ...plan, config, fetchImpl });
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(call(reply(401, {})), { code: "provider_auth" });
    await assert.rejects(call(reply(404, {})), { code: "provider_not_found" });
    await assert.rejects(call(reply(429, {})), { code: "provider_quota" });
    await assert.rejects(call(reply(422, { detail: "no person found" })), (e) => e.code === "provider_rejected" && /no person found/.test(e.message));
    await assert.rejects(call(reply(500, {})), { code: "provider_error" });
    await assert.rejects(call(reply(200, { image: "bm90IGFuIGltYWdlIGF0IGFsbCE=" })), { code: "provider_bad_response" });
    await assert.rejects(call(reply(200, {})), { code: "provider_bad_response" });
    await assert.rejects(call(async () => { throw new TypeError("fetch failed"); }), { code: "provider_unreachable" });
    await assert.rejects(call(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }), (e) => e.code === "provider_timeout" && e.statusUnknown === true);
    // A raw image body is accepted too.
    const raw = await call(async () => new Response(Buffer.from(PNG_B64, "base64"), { status: 200, headers: { "Content-Type": "image/png" } }));
    assert.equal(raw.mimeType, "image/png");
  } finally {
    console.error = original;
  }
});

test("route + fashn: consent required, saree unsupported with no provider call, supported category works", async () => {
  await withFakeFashn((req, res) => sendJson(res, 200, { image: PNG_B64 }), async (url, requests) => {
    const cfg = () => withEnv(fashnEnv(url), () => getMirrorConfig());
    const store = createJobStore();
    await withServer(createMirrorRouter({ store, configFn: cfg }), async (api) => {
      const body = { requestKey: "p1@1|g1@1|v1#1", person: ref("p1"), garment: ref("g1") };
      const noConsent = await post(api, body);
      assert.equal(noConsent.status, 403);
      assert.equal((await noConsent.json()).code, "consent_required");
      const wrongProvider = await post(api, { ...body, consent: { accepted: true, provider: "cloudflare" } });
      assert.equal(wrongProvider.status, 403);

      const consent = { accepted: true, provider: "fashn" };
      const saree = await post(api, { ...body, category: "saree", extraReferences: [extra("border", "b"), extra("pallu", "p")], consent });
      assert.equal(saree.status, 422);
      assert.equal((await saree.json()).code, "unsupported_category");
      assert.equal(requests.length, 0);
      assert.equal(store.liveCallsUsed(), 0, "refused before anything was sent or counted");

      const ok = await (await post(api, { ...body, consent })).json();
      assert.equal(ok.status, "ready");
      assert.equal(ok.provider, "fashn");
      assert.equal(requests.length, 1);
      assert.equal(store.liveCallsUsed(), 1);
    });
  });
});

test("route: fashn failure is reported, never retried through another provider", async () => {
  await withFakeFashn((req, res) => sendJson(res, 500, { message: "boom" }), async (url, requests) => {
    const cfg = () => withEnv(fashnEnv(url), () => getMirrorConfig());
    const original = console.error;
    console.error = () => {};
    try {
      await withServer(createMirrorRouter({ configFn: cfg }), async (api) => {
        const res = await post(api, { requestKey: "p1@1|g1@1|v1#1", person: ref("p1"), garment: ref("g1"), consent: { accepted: true, provider: "fashn" } });
        assert.equal(res.status, 502);
        assert.equal((await res.json()).code, "provider_error");
        assert.equal(requests.length, 1, "one call, no fallback");
      });
    } finally {
      console.error = original;
    }
  });
});

test("route: the live-call cap still stops studio requests before any provider call", async () => {
  const calls = [];
  const store = createJobStore();
  const cfg = () => withEnv({ ...CF_OK, MIRROR_MAX_LIVE_CALLS: "0" }, () => getMirrorConfig());
  await withServer(createMirrorRouter({ store, configFn: cfg, getProviderFn: () => recordingProvider(calls) }), async (api) => {
    const res = await post(api, { requestKey: "p1@1|g1@1|v1#1", category: "tshirt", person: ref("p1"), garment: ref("g1"), consent: { accepted: true, provider: "cloudflare" } });
    assert.equal(res.status, 429);
    assert.equal(calls.length, 0);
  });
});

test("route + fashn: a full outfit makes two paid calls, so the live-call cap counts two", async () => {
  assert.equal(fashnProvider.liveCallCost("full_outfit"), 2);
  assert.equal(fashnProvider.liveCallCost("shirt"), 1);
  await withFakeFashn((req, res) => sendJson(res, 200, { image: PNG_B64 }), async (url, requests) => {
    const consent = { accepted: true, provider: "fashn" };
    const outfit = (key) => ({ requestKey: key, category: "full_outfit", person: ref("p1"), garment: ref("g1"), extraReferences: [extra("bottom", "b1")], consent });
    // cap 1: one call would fit, two would not, so it is refused before anything is sent or counted
    const tight = createJobStore();
    const cfg1 = () => withEnv(fashnEnv(url, { MIRROR_MAX_LIVE_CALLS: "1" }), () => getMirrorConfig());
    await withServer(createMirrorRouter({ store: tight, configFn: cfg1 }), async (api) => {
      const refused = await post(api, outfit("p1@1|g1@1|v1#1"));
      assert.equal(refused.status, 429);
      const j = await refused.json();
      assert.equal(j.code, "budget_exhausted");
      assert.match(j.message, /2 provider calls/);
      assert.equal(requests.length, 0);
      assert.equal(tight.liveCallsUsed(), 0);
      // a single-call preview still fits under the same cap and uses exactly one
      const one = await (await post(api, { requestKey: "p1@1|g1@1|v1#2", person: ref("p1"), garment: ref("g1"), consent })).json();
      assert.equal(one.status, "ready");
      assert.equal(tight.liveCallsUsed(), 1);
    });
    // cap 3: a full outfit uses two of them, leaving one
    requests.length = 0;
    const roomy = createJobStore();
    const cfg3 = () => withEnv(fashnEnv(url, { MIRROR_MAX_LIVE_CALLS: "3" }), () => getMirrorConfig());
    await withServer(createMirrorRouter({ store: roomy, configFn: cfg3 }), async (api) => {
      const first = await (await post(api, outfit("p1@1|g1@1|v1#3"))).json();
      assert.equal(first.status, "ready");
      assert.equal(requests.length, 2, "tops then bottoms");
      assert.equal(roomy.liveCallsUsed(), 2);
      // an identical request key is reused and costs nothing
      assert.equal((await (await post(api, outfit("p1@1|g1@1|v1#3"))).json()).reused, true);
      assert.equal(roomy.liveCallsUsed(), 2);
      assert.equal((await post(api, outfit("p1@1|g1@1|v1#4"))).status, 429, "a second outfit would need 2 of the 1 remaining");
    });
  });
});

test("parseReference is reused unchanged for extra references", () => {
  assert.equal(parseReference(ref("x", 300, 300), "border", 500).width, 300);
});
