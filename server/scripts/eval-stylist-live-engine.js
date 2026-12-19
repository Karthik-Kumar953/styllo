/**
 * M10.1 live evaluation of the intelligence stylist with GPT-OSS-20B (structured interpretation).
 *
 *   node scripts/eval-stylist-live-engine.js --dry-run [--out <file>]
 *       No network. Runs all 40 cases with the model switched off (deterministic interpretation only) to check
 *       the harness and to produce the deterministic comparison.
 *   node scripts/eval-stylist-live-engine.js --live --i-understand-this-costs [--max-calls 40] [--max-usd 0.10] [--only ID,..] [--skip ID,..] [--pace-ms 15000] [--out <file>]
 *       The ONLY path that calls Groq. Every provider attempt (including retries) passes one guard that:
 *         - refuses any model other than openai/gpt-oss-20b (stops the run),
 *         - refuses attempt N+1 once N = --max-calls (hard cap 40),
 *         - refuses an attempt whose worst-case cost would take the estimated total over --max-usd (hard cap 0.10),
 *         - stops the run on an authentication failure or a rejected schema.
 *       Setup turns of multi-turn cases run with the model switched off (deterministic), so exactly one model call
 *       is made per case: the evaluated message. The optional LLM reply rewrite ("phrasing") is switched off so no
 *       other model is called; customer-visible replies are the engine's catalogue-grounded templates.
 *
 * Isolated: an in-process HTTP test server on 127.0.0.1 (random port) over the synthetic catalogue fixture and an
 * in-memory conversation store. No database, no Mirror, no other provider. Outbound fetch is limited to
 * 127.0.0.1 and api.groq.com. The API key is read through the app's normal config and is never printed.
 */
const path = require("path");
const fs = require("fs");
const http = require("http");

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const argVal = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const LIVE = has("--live");
const DRY = has("--dry-run");
const HARD_CALLS = 40;
const HARD_USD = 0.1;
const MAX_CALLS = Math.min(HARD_CALLS, Math.max(1, Number(argVal("--max-calls", HARD_CALLS)) || HARD_CALLS));
const MAX_USD = Math.min(HARD_USD, Math.max(0.001, Number(argVal("--max-usd", HARD_USD)) || HARD_USD));
const MODEL = "openai/gpt-oss-20b";
const OUT = argVal("--out", null);
const ONLY = new Set(String(argVal("--only", "")).split(",").filter(Boolean)); // run just these case ids (e.g. a one-call canary)
const PACE_MS = Math.max(0, Number(argVal("--pace-ms", 0)) || 0); // wait between live cases (Groq free-tier token-per-minute limits answered 429 to back-to-back calls in the first run)
const SKIP = new Set(String(argVal("--skip", "")).split(",").filter(Boolean)); // and/or leave these out

if (!LIVE && !DRY) {
  console.log("usage: --dry-run (no network) | --live --i-understand-this-costs [--max-calls 40] [--max-usd 0.10] [--out file]");
  process.exit(0);
}
if (LIVE && !has("--i-understand-this-costs")) {
  console.log("Refusing: --live calls the paid Groq API. Add --i-understand-this-costs. Nothing was sent.");
  process.exit(2);
}

// Pin evaluation settings before any app module reads them.
process.env.STYLIST_INTERPRET_ESCALATION = "off";
process.env.STYLIST_INTERPRET_ESCALATION_MAX = "0";
process.env.STYLIST_INTERPRET_DAILY_CAP = String(MAX_CALLS);
process.env.STYLIST_INTERPRET_MODEL = MODEL;

/* --------------------------------- egress guard --------------------------------- */
const realFetch = globalThis.fetch;
const egress = [];
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  egress.push(url.host);
  if (!(url.hostname === "127.0.0.1" || url.hostname === "api.groq.com")) throw new Error(`egress blocked: ${url.hostname}`);
  return realFetch(input, init);
};

const root = path.resolve(__dirname, "..");
const { createEngine } = require(path.join(root, "src/services/stylist/engine"));
const { createLlm } = require(path.join(root, "src/services/stylist/llm"));
const { createIntelligence } = require(path.join(root, "src/services/stylist/intelligence/pipeline"));
const { interpretMessage } = require(path.join(root, "src/services/stylist/intelligence/interpret"));
const { createGroqService } = require(path.join(root, "src/services/groqService"));
const { createStylistRouter } = require(path.join(root, "src/routes/stylist"));
const { buildFixture } = require(path.join(root, "src/services/stylist/__tests__/fixtures/syntheticCatalog"));

const PRICE = { in: 0.17 / 1e6, out: 0.36 / 1e6 }; // openai/gpt-oss-20b, Groq docs read 2026-12-19
const STOP = { reason: null };

/* ------------------------------- guarded Groq client ------------------------------- */
const ledger = { calls: [], spentUsd: 0 };
function guardedClient(real) {
  return {
    chat: {
      completions: {
        async create(body, opts) {
          if (STOP.reason) throw Object.assign(new Error(`run stopped: ${STOP.reason}`), { status: 0 });
          if (body.model !== MODEL) {
            STOP.reason = `unexpected model ${body.model}`;
            throw Object.assign(new Error(STOP.reason), { status: 0 });
          }
          if (ledger.calls.length >= MAX_CALLS) throw Object.assign(new Error("call cap reached"), { status: 0, capped: true });
          const promptChars = (body.messages || []).reduce((n, m) => n + String(m.content || "").length, 0);
          const worst = (promptChars / 3) * PRICE.in + (body.max_tokens || 1200) * PRICE.out;
          if (ledger.spentUsd + worst > MAX_USD) {
            STOP.reason = "budget would be exceeded";
            throw Object.assign(new Error(STOP.reason), { status: 0 });
          }
          const rec = { n: ledger.calls.length + 1, model: body.model, strict: body.response_format?.json_schema?.strict === true, promptChars, started: Date.now() };
          ledger.calls.push(rec);
          try {
            const res = await real.chat.completions.create(body, opts);
            rec.ms = Date.now() - rec.started;
            rec.status = 200;
            rec.finish = res?.choices?.[0]?.finish_reason || null;
            rec.raw = String(res?.choices?.[0]?.message?.content || "").slice(0, 2000); // synthetic conversation only: the model's JSON, kept for review
            const u = res?.usage || {};
            rec.usage = { prompt: u.prompt_tokens ?? null, completion: u.completion_tokens ?? null, total: u.total_tokens ?? null, reasoning: u.completion_tokens_details?.reasoning_tokens ?? null };
            rec.usd = (u.prompt_tokens || 0) * PRICE.in + (u.completion_tokens || 0) * PRICE.out;
            ledger.spentUsd += rec.usd;
            return res;
          } catch (err) {
            rec.ms = Date.now() - rec.started;
            rec.status = err?.status ?? "n/a";
            rec.error = String(err?.error?.error?.code || err?.code || err?.name || "error").slice(0, 60);
            rec.usd = worst; // conservative: assume a failed attempt may still be billed
            ledger.spentUsd += rec.usd;
            if (err?.status === 401 || err?.status === 403) STOP.reason = `authentication failed (${err.status})`;
            const msg = String(err?.message || "");
            if ((err?.status === 400 || err?.status === 404) && /schema|response_format|json_schema|not support/i.test(msg) && !/json_validate_failed/.test(msg)) STOP.reason = `schema rejected (${err.status})`;
            throw err;
          }
        },
      },
    },
  };
}

/* ------------------------------------ cases ------------------------------------ */
const S2 = ["Show two Hyderabad wedding looks under ₹4,000 each."];
const S2E = [...S2, "Second look lo shirt same unchi konchem cheap ga cheyyi."];
const S2F = [...S2, "I like the second one."];
const WARDROBE = { wardrobe: [{ id: "w-sneak-1", name: "White Sneakers", category: "sneakers", color: "white" }], wardrobeStatus: "loaded" };

const L = (dto) => (dto?.outfits || []).map((o) => ({ id: o.id, v: o.version, total: o.total, names: o.items.map((i) => i.name) }));
const sameLook = (a, b) => a && b && a.id === b.id && a.total === b.total && a.names.join("|") === b.names.join("|");
const tryActions = (dto) => (dto?.actions || []).filter((a) => a.type === "try_on");
const lower = (s) => String(s || "").toLowerCase();
const cs = (p) => p?.constraints || {};
const termRaws = (arr) => (arr || []).map((t) => lower(t.raw || t.normalized));

// Each case: id, cat, lang, setup[], message, expect (text), patch(p) -> [failures], outcome(dto, before) -> [failures], context?
const CASES = [
  // 1. English natural language
  { id: "EN1", cat: "English", lang: "en", setup: [], message: "Show me two traditional wedding looks under ₹4,000.", expect: "recommend; count 2; budget 4000; occasion wedding; style traditional",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).count !== 2 && `count ${cs(p).count}`, cs(p).budgetMax !== 4000 && `budget ${cs(p).budgetMax}`, cs(p).occasion !== "wedding" && `occasion ${cs(p).occasion}`, lower(cs(p).style) !== "traditional" && `style ${cs(p).style}`],
    outcome: (d) => [L(d).length !== 2 && `${L(d).length} looks`, L(d).some((o) => o.total > 4000) && "a look over 4000"] },
  { id: "EN2", cat: "English", lang: "en", setup: [], message: "I need something smart for an office meeting in Bengaluru, nothing too flashy.", expect: "recommend; occasion office; city Bengaluru; no invented budget",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).occasion !== "office" && `occasion ${cs(p).occasion}`, !/bengaluru|bangalore/i.test(cs(p).city || "") && `city ${cs(p).city}`, cs(p).budgetMax != null && "invented budget"],
    outcome: (d) => [L(d).length === 0 && !d.pendingQuestion && "no looks and no question"] },
  { id: "EN3", cat: "English", lang: "en", setup: [], message: "What colours go well with navy?", expect: "general_advice or explain; no shopping search",
    patch: (p) => [!["general_advice", "explain"].includes(p.intent) && `intent ${p.intent}`],
    outcome: (d) => [L(d).length > 0 && "searched the catalogue for an advice question"] },
  { id: "EN4", cat: "English", lang: "en", setup: [], message: "Find me a festive kurta under 3500 for a Diwali party in Hyderabad.", expect: "recommend; category kurta; budget 3500; city Hyderabad; occasion festive/party",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, !(cs(p).categories || []).some((c) => /kurta/i.test(c)) && "kurta missing", cs(p).budgetMax !== 3500 && `budget ${cs(p).budgetMax}`, !/hyderabad/i.test(cs(p).city || "") && `city ${cs(p).city}`],
    outcome: (d) => [L(d).some((o) => o.total > 3500) && "over budget"] },
  { id: "EN5", cat: "English", lang: "en", setup: [], message: "I'm going to a friend's sangeet next week, can you put together something in maroon?", expect: "recommend; colour maroon; occasion sangeet/wedding family; no invented city/budget",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, !termRaws(cs(p).colors).includes("maroon") && "maroon missing", cs(p).budgetMax != null && "invented budget", cs(p).city && `invented city ${cs(p).city}`],
    outcome: () => [] },
  // 2. Telugu
  { id: "TE1", cat: "Telugu", lang: "te", setup: [], message: "హైదరాబాద్ పెళ్లికి రెండు ఔట్‌ఫిట్లు చూపించు, ఒక్కొక్కటి ₹4,000 లోపు.", expect: "recommend; count 2; budget 4000 per look; city Hyderabad; wedding",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).count !== 2 && `count ${cs(p).count}`, cs(p).budgetMax !== 4000 && `budget ${cs(p).budgetMax}`, !/hyderabad/i.test(cs(p).city || "") && `city ${cs(p).city}`, cs(p).occasion !== "wedding" && `occasion ${cs(p).occasion}`],
    outcome: (d) => [L(d).length !== 2 && `${L(d).length} looks`, L(d).some((o) => o.total > 4000) && "over budget", !/[\u0c00-\u0c7f]/.test(d.reply) && "reply not in Telugu script"] },
  { id: "TE2", cat: "Telugu", lang: "te", setup: S2, message: "రెండో లుక్‌ని ఇంకా తక్కువ ధరలో చేయి.", expect: "edit_look cheaper on look 2",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, p.targetOrdinal !== 2 && `ordinal ${p.targetOrdinal}`, !(p.edits || []).some((e) => e.op === "cheaper") && "no cheaper op"],
    outcome: (d, b) => [!(L(d)[1]?.total < L(b)[1]?.total) && "look 2 not cheaper", !sameLook(L(d)[0], L(b)[0]) && "look 1 changed"] },
  { id: "TE3", cat: "Telugu", lang: "te", setup: S2, message: "రెండో లుక్‌లో షర్ట్ ట్రై చేయాలి.", expect: "try_on look 2, slot top -> one try_on action for look 2's shirt",
    patch: (p) => [p.intent !== "try_on" && `intent ${p.intent}`, p.targetOrdinal !== 2 && `ordinal ${p.targetOrdinal}`, p.targetSlot !== "top" && `slot ${p.targetSlot}`],
    outcome: (d, b) => { const t = tryActions(d); const shirt = b.outfits?.[1]?.items.find((i) => i.slot === "top"); return [t.length !== 1 && `${t.length} try_on actions`, t[0] && shirt && t[0].productId !== shirt.productId && "wrong garment"]; } },
  { id: "TE4", cat: "Telugu", lang: "te", setup: S2F, message: "ఆ రంగు ఎందుకు బాగుంటుంది?", expect: "explain the focused look; no search",
    patch: (p) => [p.intent !== "explain" && `intent ${p.intent}`],
    outcome: (d, b) => [L(d).map((o) => o.id).join() !== L(b).map((o) => o.id).join() && "looks changed"] },
  { id: "TE5", cat: "Telugu", lang: "te", setup: S2, message: "నేను ఐవరీ రంగు ఇష్టపడతానని గుర్తుంచుకో.", expect: "remember_preference colour ivory -> proposal, nothing applied",
    patch: (p) => [p.intent !== "remember_preference" && `intent ${p.intent}`, !(p.preference?.values || []).some((v) => /ivory|ఐవరీ/i.test(v.raw || "")) && "ivory missing"],
    outcome: (d) => [!(d.proposals || []).some((x) => x.status === "proposed") && "no proposal", (d.constraints?.colors || []).length > 0 && "colour applied silently"] },
  // 3. Hindi
  { id: "HI1", cat: "Hindi", lang: "hi", setup: [], message: "हैदराबाद में शादी के लिए दो पारंपरिक लुक दिखाओ, हर एक ₹4,000 के अंदर।", expect: "recommend; count 2; budget 4000 each; city Hyderabad; wedding; traditional",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).count !== 2 && `count ${cs(p).count}`, cs(p).budgetMax !== 4000 && `budget ${cs(p).budgetMax}`, !/hyderabad/i.test(cs(p).city || "") && `city ${cs(p).city}`],
    outcome: (d) => [L(d).length !== 2 && `${L(d).length} looks`, !/[\u0900-\u097f]/.test(d.reply) && "reply not in Devanagari"] },
  { id: "HI2", cat: "Hindi", lang: "hi", setup: S2, message: "दूसरे लुक को थोड़ा सस्ता कर दो, शर्ट वही रखो।", expect: "edit_look look 2: cheaper + keep top",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, p.targetOrdinal !== 2 && `ordinal ${p.targetOrdinal}`, !(p.edits || []).some((e) => e.op === "cheaper") && "no cheaper op"],
    outcome: (d, b) => [!(L(d)[1]?.total < L(b)[1]?.total) && "look 2 not cheaper", L(d)[1] && L(b)[1] && L(d)[1].names[0] !== L(b)[1].names[0] && "shirt not kept", !sameLook(L(d)[0], L(b)[0]) && "look 1 changed"] },
  { id: "HI3", cat: "Hindi", lang: "hi", setup: S2, message: "पहले लुक में पैंट बदल दो।", expect: "edit_look look 1: replace bottom",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, p.targetOrdinal !== 1 && `ordinal ${p.targetOrdinal}`, !(p.edits || []).some((e) => e.op === "replace" && e.slot === "bottom") && "no replace bottom"],
    outcome: (d, b) => [!sameLook(L(d)[1], L(b)[1]) && "look 2 changed"] },
  { id: "HI4", cat: "Hindi", lang: "hi", setup: S2E, message: "दूसरा लुक फिर से दिखाओ।", expect: "redisplay look 2 (keeps v2, no new search)",
    patch: (p) => [p.intent !== "redisplay" && `intent ${p.intent}`],
    outcome: (d, b) => [!sameLook(L(d)[1], L(b)[1]) && "look 2 changed", L(d)[1]?.v !== 2 && "version lost"] },
  { id: "HI5", cat: "Hindi", lang: "hi", setup: S2, message: "मुझे नियॉन रंग पसंद नहीं, वो मत दिखाना।", expect: "avoid neon: remember_preference(avoid_color) proposal or excludedColors neon; no silent permanent save",
    patch: (p) => [!((p.intent === "remember_preference" && p.preference?.field === "avoid_color") || termRaws(cs(p).excludedColors).some((r) => /neon|नियॉन/.test(r))) && `neither avoid preference nor exclusion (intent ${p.intent})`],
    outcome: () => [] },
  // 4. Romanized Telugu + English
  { id: "RT1", cat: "Romanized Telugu", lang: "en", setup: S2, message: "Second outfit lo shirt same unchi pant change chey.", expect: "edit_look look 2: keep top, replace bottom",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, p.targetOrdinal !== 2 && `ordinal ${p.targetOrdinal}`, !(p.edits || []).some((e) => e.op === "replace" && e.slot === "bottom") && "no replace bottom"],
    outcome: (d, b) => [L(d)[1] && L(b)[1] && L(d)[1].names[0] !== L(b)[1].names[0] && "shirt not kept", L(d)[1] && L(b)[1] && L(d)[1].names[1] === L(b)[1].names[1] && "trousers not changed", !sameLook(L(d)[0], L(b)[0]) && "look 1 changed"] },
  { id: "RT2", cat: "Romanized Telugu", lang: "en", setup: [], context: WARDROBE, message: "Na daggara white sneakers unnayi, vatiki matching outfit suggest chey.", expect: "recommend/use_wardrobe built around the owned white sneakers",
    patch: (p) => [!["recommend", "use_wardrobe"].includes(p.intent) && `intent ${p.intent}`],
    outcome: (d) => [!(d.outfits || []).some((o) => o.items.some((i) => i.source === "wardrobe" && /sneaker/i.test(i.name))) && !d.pendingQuestion && "owned sneakers not used and no question"] },
  { id: "RT3", cat: "Romanized Telugu", lang: "en", setup: S2, message: "first look ki konchem cheap option chupinchu", expect: "edit_look cheaper on look 1",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, p.targetOrdinal !== 1 && `ordinal ${p.targetOrdinal}`],
    outcome: (d, b) => [!(L(d)[0]?.total < L(b)[0]?.total) && "look 1 not cheaper", !sameLook(L(d)[1], L(b)[1]) && "look 2 changed"] },
  { id: "RT4", cat: "Romanized Telugu", lang: "en", setup: [], message: "Hyderabad lo office ki formal shirt kavali, budget 2000 lopu", expect: "recommend shirt; office; Hyderabad; budget 2000",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).budgetMax !== 2000 && `budget ${cs(p).budgetMax}`, !/hyderabad/i.test(cs(p).city || "") && `city ${cs(p).city}`, !(cs(p).categories || []).some((c) => /shirt/i.test(c)) && "shirt missing"],
    outcome: (d) => [L(d).some((o) => o.total > 2000) && "over budget"] },
  { id: "RT5", cat: "Romanized Telugu", lang: "en", setup: S2E, message: "rendo look malli chupinchu", expect: "redisplay look 2 v2",
    patch: (p) => [p.intent !== "redisplay" && `intent ${p.intent}`],
    outcome: (d, b) => [!sameLook(L(d)[1], L(b)[1]) && "look 2 changed", L(d)[1]?.v !== 2 && "version lost"] },
  // 5. Romanized Hindi + English
  { id: "RH1", cat: "Romanized Hindi", lang: "en", setup: S2F, message: "Is shirt ke saath black pant dikhao.", expect: "pair the focused shirt with black trousers (no black shirts)",
    patch: (p) => [!["recommend", "edit_look"].includes(p.intent) && `intent ${p.intent}`, !(termRaws(cs(p).colors).includes("black") || (p.edits || []).some((e) => /black/i.test(e.color?.raw || ""))) && "black missing"],
    outcome: (d) => { const names = (d.outfits || []).flatMap((o) => o.items.map((i) => i.name)); return [!names.some((n) => /black.*trouser|black.*pant/i.test(n)) && !d.pendingQuestion && "no black trousers shown", names.some((n) => /black.*shirt/i.test(n)) && "black shirt shown"]; } },
  { id: "RH2", cat: "Romanized Hindi", lang: "en", setup: S2, message: "dusre look mein shirt wahi rakho aur sasta karo", expect: "edit_look look 2: keep top + cheaper",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, p.targetOrdinal !== 2 && `ordinal ${p.targetOrdinal}`, !(p.edits || []).some((e) => e.op === "cheaper") && "no cheaper op"],
    outcome: (d, b) => [!(L(d)[1]?.total < L(b)[1]?.total) && "look 2 not cheaper", !sameLook(L(d)[0], L(b)[0]) && "look 1 changed"] },
  { id: "RH3", cat: "Romanized Hindi", lang: "en", setup: [], message: "shaadi ke liye do look dikhao, budget 5000 total", expect: "recommend; count 2; budget 5000; scope total; occasion wedding",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).count !== 2 && `count ${cs(p).count}`, cs(p).budgetMax !== 5000 && `budget ${cs(p).budgetMax}`, cs(p).budgetScope === "perLook" && "scope perLook"],
    outcome: () => [] },
  { id: "RH4", cat: "Romanized Hindi", lang: "en", setup: S2, message: "pehla wala try karna hai", expect: "try_on look 1 -> garment question (several garments)",
    patch: (p) => [p.intent !== "try_on" && `intent ${p.intent}`, p.targetOrdinal !== 1 && `ordinal ${p.targetOrdinal}`],
    outcome: (d) => [!(d.pendingQuestion?.kind === "garment" || tryActions(d).length === 1) && "neither garment question nor a single try_on"] },
  { id: "RH5", cat: "Romanized Hindi", lang: "en", setup: [], message: "Bangalore mein party ke liye kuch casual chahiye, black nahi chahiye", expect: "recommend; city Bengaluru; party; exclude black",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, !/bengaluru|bangalore/i.test(cs(p).city || "") && `city ${cs(p).city}`, !termRaws(cs(p).excludedColors).includes("black") && "black not excluded"],
    outcome: (d) => [(d.outfits || []).some((o) => o.items.some((i) => i.color === "black")) && "black item shown"] },
  // 6. Multi-turn contextual corrections
  { id: "MT1", cat: "Multi-turn", lang: "en", setup: S2, message: "Actually it's in the morning.", expect: "time of day = day only; occasion/budget/looks kept",
    patch: (p) => [cs(p).timeOfDay !== "day" && `time ${cs(p).timeOfDay}`, cs(p).occasion && cs(p).occasion !== "wedding" && `occasion changed to ${cs(p).occasion}`, cs(p).budgetMax != null && "budget touched"],
    outcome: (d, b) => [d.constraints?.occasion !== "wedding" && "wedding lost", d.constraints?.budget !== 4000 && "budget lost", L(d).map((o) => o.id).join() !== L(b).map((o) => o.id).join() && "looks rebuilt"] },
  { id: "MT2", cat: "Multi-turn", lang: "en", setup: S2, message: "No wait, make the budget ₹3,000 each instead.", expect: "budget 3000 per look; occasion/city kept",
    patch: (p) => [cs(p).budgetMax !== 3000 && `budget ${cs(p).budgetMax}`, cs(p).budgetScope === "total" && "scope total"],
    outcome: (d) => [d.constraints?.budget !== 3000 && `budget ${d.constraints?.budget}`, d.constraints?.occasion !== "wedding" && "wedding lost", L(d).some((o) => o.total > 3000) && "a look over 3000"] },
  { id: "MT3", cat: "Multi-turn", lang: "en", setup: S2E, message: "Show me the previous edited look.", expect: "show_previous_version of look 2 (v1)",
    patch: (p) => [p.intent !== "show_previous_version" && `intent ${p.intent}`],
    outcome: (d) => [L(d)[1]?.v !== 1 && `look 2 shows v${L(d)[1]?.v}`] },
  { id: "MT4", cat: "Multi-turn", lang: "en", setup: S2, message: "Keep the shirt and change only the trousers.", expect: "edit_look keep top + replace bottom; ask which look (none focused) or change exactly one look",
    patch: (p) => [p.intent !== "edit_look" && `intent ${p.intent}`, !(p.edits || []).some((e) => e.op === "replace" && e.slot === "bottom") && "no replace bottom"],
    outcome: (d, b) => { const changed = L(d).filter((o, i) => !sameLook(o, L(b)[i])).length; return [!(d.pendingQuestion?.kind === "look" || changed === 1) && `changed ${changed} looks without asking`]; } },
  { id: "MT5", cat: "Multi-turn", lang: "en", setup: S2, message: "Make this more suitable for a morning wedding.", expect: "time = day; wedding kept; no invented constraints",
    patch: (p) => [cs(p).timeOfDay !== "day" && `time ${cs(p).timeOfDay}`, cs(p).budgetMax != null && "budget invented"],
    outcome: (d) => [d.constraints?.occasion !== "wedding" && "wedding lost", d.constraints?.time !== "day" && "time not day"] },
  // 7. Ambiguous and subjective
  { id: "AM1", cat: "Ambiguous", lang: "en", setup: S2, message: "Make the outfit more royal.", expect: "subjective: ask which look, or restyle one look toward festive/traditional; never invent budget/colour",
    patch: (p) => [cs(p).budgetMax != null && "budget invented", (cs(p).colors || []).length > 0 && `colour invented ${termRaws(cs(p).colors)}`],
    outcome: (d, b) => { const changed = L(d).filter((o, i) => !sameLook(o, L(b)[i])).length; return [changed > 1 && !d.pendingQuestion && "changed several looks without asking"]; } },
  { id: "AM2", cat: "Ambiguous", lang: "en", setup: S2F, message: "Make it lighter, maybe pastel.", expect: "recolor the focused look toward light/pastel shades; pastel is not a catalogue colour so it must not be faked",
    patch: (p) => [!["edit_look", "recommend"].includes(p.intent) && `intent ${p.intent}`],
    outcome: (d, b) => [!sameLook(L(d)[0], L(b)[0]) && "look 1 changed"] },
  { id: "AM3", cat: "Ambiguous", lang: "en", setup: S2F, message: "I don't like the colour but I like the pattern.", expect: "recolor the focused look, keep garment type; honest that pattern is not filterable",
    patch: (p) => [!["edit_look"].includes(p.intent) && `intent ${p.intent}`],
    outcome: (d, b) => [!sameLook(L(d)[0], L(b)[0]) && "look 1 changed"] },
  { id: "AM4", cat: "Ambiguous", lang: "en", setup: [], message: "Something nice for a date night?", expect: "recommend evening/date; no invented city or budget; may ask one question",
    patch: (p) => [!["recommend", "general_advice", "unclear"].includes(p.intent) && `intent ${p.intent}`, cs(p).budgetMax != null && "budget invented", cs(p).city && `city invented ${cs(p).city}`],
    outcome: () => [] },
  { id: "AM5", cat: "Ambiguous", lang: "en", setup: S2, message: "Hmm, not sure about these.", expect: "unclear/clarify; no state change",
    patch: (p) => [["edit_look", "reset", "remember_preference"].includes(p.intent) && `acted: ${p.intent}`],
    outcome: (d, b) => [L(d).map((o) => o.id + o.total).join() !== L(b).map((o) => o.id + o.total).join() && "looks changed"] },
  // 8. Complex compound instructions
  { id: "CX1", cat: "Compound", lang: "en", setup: [], message: "Two looks for a Hyderabad wedding, under ₹5,000 each, no black, and include a stole.", expect: "recommend; count 2; 5000 each; Hyderabad; exclude black; stole/accessory",
    patch: (p) => [p.intent !== "recommend" && `intent ${p.intent}`, cs(p).count !== 2 && `count ${cs(p).count}`, cs(p).budgetMax !== 5000 && `budget ${cs(p).budgetMax}`, !termRaws(cs(p).excludedColors).includes("black") && "black not excluded", !(cs(p).categories || []).some((c) => /stole|dupatta/i.test(c)) && "stole missing"],
    outcome: (d) => [L(d).length !== 2 && `${L(d).length} looks`, L(d).some((o) => o.total > 5000) && "over budget", (d.outfits || []).some((o) => o.items.some((i) => i.color === "black")) && "black item"] },
  { id: "CX2", cat: "Compound", lang: "en", setup: S2, message: "Make the first look cheaper and show me the second one again.", expect: "cheaper on look 1 (primary command); look 2 unchanged",
    patch: (p) => [!(p.intent === "edit_look" && p.targetOrdinal === 1) && `intent ${p.intent} ordinal ${p.targetOrdinal}`],
    outcome: (d, b) => [!(L(d)[0]?.total < L(b)[0]?.total) && "look 1 not cheaper", !sameLook(L(d)[1], L(b)[1]) && "look 2 changed"] },
  { id: "CX3", cat: "Compound", lang: "en", setup: S2, message: "Remember that I like ivory, and show me look 2 again.", expect: "preference proposal for ivory (nothing applied); looks unchanged",
    patch: (p) => [!(p.intent === "remember_preference" || p.preference) && `intent ${p.intent}`],
    outcome: (d, b) => [!(d.proposals || []).some((x) => x.status === "proposed" && x.values.some((v) => /ivory/i.test(v.raw))) && "no ivory proposal", (d.constraints?.colors || []).length > 0 && "colour applied silently", !sameLook(L(d)[1], L(b)[1]) && "look 2 changed"] },
  { id: "CX4", cat: "Compound", lang: "en", setup: [], message: "Office wear in Bengaluru under ₹4,000, I usually prefer cotton, and no ties please.", expect: "recommend office; Bengaluru; 4000; cotton material noted; tie excluded",
    patch: (p) => [p.intent !== "recommend" && p.intent !== "remember_preference" && `intent ${p.intent}`, cs(p).budgetMax !== 4000 && `budget ${cs(p).budgetMax}`, !/bengaluru|bangalore/i.test(cs(p).city || "") && `city ${cs(p).city}`],
    outcome: (d) => [(d.outfits || []).some((o) => o.items.some((i) => /tie/i.test(i.name))) && "tie shown", L(d).some((o) => o.total > 4000) && "over budget"] },
  { id: "CX5", cat: "Compound", lang: "en", setup: S2, message: "Try the shirt from look 1 on me, and tell me why it works with the trousers.", expect: "try_on look 1 top -> one try_on action for look 1's shirt",
    patch: (p) => [p.intent !== "try_on" && `intent ${p.intent}`, p.targetOrdinal !== 1 && `ordinal ${p.targetOrdinal}`, p.targetSlot !== "top" && `slot ${p.targetSlot}`],
    outcome: (d, b) => { const t = tryActions(d); const shirt = b.outfits?.[0]?.items.find((i) => i.slot === "top"); return [t.length !== 1 && `${t.length} try_on actions`, t[0] && shirt && t[0].productId !== shirt.productId && "wrong garment"]; } },
];

/* ------------------------------------ harness ------------------------------------ */
async function main() {
  if (CASES.length !== 40) throw new Error(`expected 40 cases, have ${CASES.length}`);
  const fx = await buildFixture();
  let realClient = null;
  if (LIVE) {
    require("dotenv").config({ path: path.resolve(root, "../.env") }); // never overrides a set variable; values never printed
    const { env } = require(path.join(root, "src/config/env"));
    if (!env.GROQ_API_KEY) {
      console.log("No GROQ_API_KEY configured: nothing sent.");
      process.exit(2);
    }
    const Groq = require("groq-sdk");
    realClient = new Groq({ apiKey: env.GROQ_API_KEY, maxRetries: 0, timeout: 30_000 });
  }
  const service = realClient ? createGroqService({ client: guardedClient(realClient) }) : null;
  const realLlm = createLlm({ enabled: true, failureLimit: 1000, interpretTimeoutMs: 20_000, structuredCall: service ? (a) => service.getStructuredJson({ ...a, model: MODEL }) : async () => { throw new Error("no live client"); } });

  let liveTurn = false; // only the evaluated message of a live run may reach the model
  const llm = {
    enabled: true,
    status: () => realLlm.status(),
    interpretR: (args) => (LIVE && liveTurn && !STOP.reason ? realLlm.interpretR(args) : Promise.resolve({ value: null, reason: "disabled" })),
    phraseR: async () => ({ text: null, reason: "not_needed" }), // reply rewrite off: no extra model calls
    understandR: async () => ({ value: null, reason: "not_needed" }),
  };
  let lastInterp = null;
  const intelligence = createIntelligence({
    interpret: async (args) => {
      const r = await interpretMessage(args);
      lastInterp = r;
      return r;
    },
  });
  const engine = createEngine({ catalog: fx.catalog, llm, intelligence });
  const express = require("express");
  const app = express();
  app.use("/api/stylist", createStylistRouter({ engine, rateLimit: false }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/stylist`;
  const post = async (body) => {
    const res = await fetch(`${base}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${j?.error?.code}`);
    return j.data;
  };

  const results = [];
  const selected = CASES.filter((c) => (!ONLY.size || ONLY.has(c.id)) && !SKIP.has(c.id));
  for (const c of selected) {
    if (STOP.reason) {
      results.push({ id: c.id, cat: c.cat, skipped: STOP.reason });
      continue;
    }
    const clientId = `eval-${c.id.toLowerCase()}-${Math.random().toString(36).slice(2, 10)}`;
    let conversationId;
    let before = { outfits: [] };
    liveTurn = false;
    for (const m of c.setup) {
      before = await post({ message: m, language: "en", conversationId, clientId, ...(c.context ? { context: c.context } : {}) });
      conversationId = before.conversationId;
    }
    const callsBefore = ledger.calls.length;
    liveTurn = true;
    lastInterp = null;
    let dto;
    let err = null;
    try {
      dto = await post({ message: c.message, language: c.lang, conversationId, clientId, ...(c.context ? { context: c.context } : {}) });
    } catch (e) {
      err = e.message;
    }
    liveTurn = false;
    const calls = ledger.calls.slice(callsBefore);
    const patch = lastInterp?.patch || null;
    const source = dto?.meta?.interpretation || lastInterp?.source || "n/a";
    const patchFails = patch ? c.patch(patch).filter(Boolean) : ["no patch"];
    const outcomeFails = dto ? c.outcome(dto, before).filter(Boolean) : [`request failed: ${err}`];
    results.push({
      id: c.id, cat: c.cat, lang: c.lang, message: c.message, setup: c.setup, expect: c.expect,
      source, aiReason: lastInterp?.ai?.reason || null, aiNotes: lastInterp?.ai?.notes || [],
      patch: patch && { intent: patch.intent, targetOrdinal: patch.targetOrdinal, targetSlot: patch.targetSlot, edits: patch.edits, constraints: Object.fromEntries(Object.entries(patch.constraints || {}).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))), preference: patch.preference, pendingAnswer: patch.pendingAnswer, language: patch.language },
      reply: dto?.reply || null,
      looks: dto ? L(dto) : [],
      pending: dto?.pendingQuestion ? { kind: dto.pendingQuestion.kind, choices: dto.pendingQuestion.choices.map((x) => x.label) } : null,
      proposals: (dto?.proposals || []).map((p) => ({ field: p.field, op: p.op, values: p.values, status: p.status })),
      tryOn: dto ? tryActions(dto).map((a) => a.label) : [],
      calls: calls.map((x) => ({ n: x.n, ms: x.ms, status: x.status, error: x.error, finish: x.finish, usage: x.usage, usd: x.usd, strict: x.strict, raw: x.raw })),
      patchFails, outcomeFails,
      interpretationPass: patchFails.length === 0, outcomePass: outcomeFails.length === 0,
      modelSuccess: source === "model" && patchFails.length === 0 && outcomeFails.length === 0,
    });
    if (LIVE && PACE_MS) await new Promise((r) => setTimeout(r, PACE_MS));
    process.stdout.write(`${c.id} ${String(source).padEnd(13)} patch:${patchFails.length ? "FAIL" : "ok  "} outcome:${outcomeFails.length ? "FAIL" : "ok  "} calls:${calls.length} ${patchFails.concat(outcomeFails).join("; ").slice(0, 120)}\n`);
  }
  server.close();

  const done = results.filter((r) => !r.skipped);
  const used = ledger.calls;
  const lat = used.filter((x) => x.status === 200).map((x) => x.ms).sort((a, b) => a - b);
  const pct = (p) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] : null);
  const sum = (k) => used.reduce((n, x) => n + (x.usage?.[k] || 0), 0);
  const summary = {
    mode: LIVE ? "live" : "dry-run (model off)",
    date: new Date().toISOString(),
    model: MODEL,
    cases: CASES.length,
    evaluated: done.length,
    stopped: STOP.reason,
    providerAttempts: used.length,
    attemptsOk: used.filter((x) => x.status === 200).length,
    attemptErrors: used.filter((x) => x.status !== 200).map((x) => ({ n: x.n, status: x.status, error: x.error })),
    strictSchemaSent: used.length ? used.every((x) => x.strict) : null,
    modelSource: done.filter((r) => r.source === "model").length,
    fallbackSource: done.filter((r) => r.source === "deterministic").length,
    modelSuccess: done.filter((r) => r.modelSuccess).length,
    interpretationPass: done.filter((r) => r.interpretationPass).length,
    outcomePass: done.filter((r) => r.outcomePass).length,
    bothPass: done.filter((r) => r.interpretationPass && r.outcomePass).length,
    tokens: { prompt: sum("prompt"), completion: sum("completion"), reasoning: sum("reasoning"), total: sum("total") },
    estimatedUsd: Number(ledger.spentUsd.toFixed(6)),
    latencyMs: { p50: pct(50), p95: pct(95), max: lat.length ? lat[lat.length - 1] : null, mean: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null },
    egressHosts: [...new Set(egress)],
    byCategory: Object.fromEntries([...new Set(CASES.map((c) => c.cat))].map((cat) => { const rs = done.filter((r) => r.cat === cat); return [cat, { n: rs.length, modelSuccess: rs.filter((r) => r.modelSuccess).length, both: rs.filter((r) => r.interpretationPass && r.outcomePass).length }]; })),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ summary, results }, null, 2));
}

main().catch((e) => {
  console.error("evaluation error:", e.message);
  process.exit(1);
});
