/**
 * Preference proposals (M10.1).
 *
 * A "remember I like ivory" / "forget my colour preference" patch becomes a PROPOSAL, never a silent change:
 *   status "proposed" -> "applied_session" (the shopper accepted) | "dismissed"
 * Accepting applies to THIS conversation only: state.sessionPrefs plus the constraints the NEXT search reads
 * (state.colors, state.exclusions, state.style). Forgetting removes only what was remembered here (and its matching
 * search constraints); colours and exclusions the shopper stated in their own requests stay. It never rebuilds or edits the looks on screen and never writes a
 * profile; permanent saving belongs to the later approval milestone and the reply says so.
 *
 * The shopper's raw word is kept next to the normalised value ({ raw: "ivory", normalized: "ivory" }); the server
 * normalises, and "ivory" is never turned into "cream".
 */
const { LIMITS, PREFERENCE_FIELDS, PREFERENCE_OPS } = require("./contracts");
const { COLORS, STYLES } = require("../lexicon");

const COLOR_KEYS = new Set(Object.keys(COLORS));
const STYLE_KEYS = new Set(Object.keys(STYLES));
const MAX_COLORS = 8;

const clean = (s, n = LIMITS.maxText) =>
  String(s == null ? "" : s)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

/**
 * Validate one Term from a patch. The raw word is always kept (trimmed); normalized is a lowercase search value or null.
 * "ivory" stays "ivory" even though the lexicon files it under cream.
 */
function sanitizeTerm(t) {
  if (typeof t === "string") t = { raw: t, normalized: t };
  if (!t || typeof t !== "object") return null;
  const raw = clean(t.raw);
  if (!raw) return null;
  let normalized = t.normalized == null ? null : clean(t.normalized, 40).toLowerCase();
  if (normalized === "") normalized = null;
  if (/^ivory$/i.test(raw)) normalized = "ivory";
  return { raw, normalized };
}

/**
 * Validated proposal from a patch's `preference`, or { ok:false, reason }.
 * Duplicates (same op/field/values still proposed) are folded into the existing proposal.
 */
function buildProposal(state, pref, { rev }) {
  if (!pref || typeof pref !== "object") return { ok: false, reason: "invalid" };
  const op = String(pref.op || "");
  const field = String(pref.field || "");
  if (!PREFERENCE_OPS.includes(op)) return { ok: false, reason: "invalid_op" };
  if (!PREFERENCE_FIELDS.includes(field)) return { ok: false, reason: "invalid_field" };
  const values = (Array.isArray(pref.values) ? pref.values : []).map(sanitizeTerm).filter(Boolean).slice(0, LIMITS.maxList);
  if (op !== "clear" && !values.length) return { ok: false, reason: "no_values" };
  if (field === "style") {
    const known = values.filter((v) => v.normalized && STYLE_KEYS.has(v.normalized));
    if (op !== "clear" && !known.length) return { ok: false, reason: "unknown_style" };
  }
  state.proposals = Array.isArray(state.proposals) ? state.proposals : [];
  const key = JSON.stringify([op, field, values.map((v) => `${v.raw}|${v.normalized}`)]);
  const dup = state.proposals.find((p) => p.status === "proposed" && JSON.stringify([p.op, p.field, p.values.map((v) => `${v.raw}|${v.normalized}`)]) === key);
  if (dup) return { ok: true, proposal: dup, existing: true };
  const proposal = { id: `p${rev}`, kind: "preference", op, field, values, status: "proposed", askedRev: rev };
  state.proposals.push(proposal);
  // keep at most LIMITS.maxProposals: resolved ones go first, oldest first
  while (state.proposals.length > LIMITS.maxProposals) {
    const idx = state.proposals.findIndex((p) => p.status !== "proposed");
    state.proposals.splice(idx >= 0 ? idx : 0, 1);
  }
  return { ok: true, proposal };
}

const same = (a, b) => (a.normalized || a.raw.toLowerCase()) === (b.normalized || b.raw.toLowerCase());
const union = (list, add) => {
  const out = [...list];
  for (const t of add) if (!out.some((x) => same(x, t))) out.push(t);
  return out.slice(0, LIMITS.maxList);
};

/** The search-constraint value of a term (colours / exclusions are matched as lowercase words). */
const searchValue = (t) => (t.normalized || t.raw).toLowerCase();

/**
 * Apply an ACCEPTED proposal to this conversation. Mutates state.sessionPrefs and the next-search constraints only.
 * -> { applied: true, field, op, noted: string[] (what could not be enforced) }
 */
function applyProposal(state, proposal) {
  const sp = (state.sessionPrefs = state.sessionPrefs || { colors: [], avoidColors: [], materials: [] });
  for (const k of ["colors", "avoidColors", "materials"]) if (!Array.isArray(sp[k])) sp[k] = [];
  const { op, field, values } = proposal;
  const bucket = { color: "colors", avoid_color: "avoidColors", material: "materials" }[field];
  const noted = [];
  // What THIS feature remembered before the change: a "clear" takes back only these values from the search
  // constraints, never the colours or exclusions the shopper stated in their own requests ("no belt", "in navy").
  const remembered = new Set((bucket ? sp[bucket] : []).map(searchValue));

  if (bucket) {
    if (op === "set") sp[bucket] = values.slice(0, LIMITS.maxList);
    else if (op === "add") sp[bucket] = union(sp[bucket], values);
    else if (op === "remove") sp[bucket] = sp[bucket].filter((x) => !values.some((v) => same(x, v)));
    else if (op === "clear") sp[bucket] = [];
  }

  state.colors = Array.isArray(state.colors) ? state.colors : [];
  state.exclusions = Array.isArray(state.exclusions) ? state.exclusions : [];
  if (field === "color") {
    if (op === "set") state.colors = values.map(searchValue).slice(0, MAX_COLORS);
    else if (op === "add") state.colors = [...new Set([...state.colors, ...values.map(searchValue)])].slice(0, MAX_COLORS);
    else if (op === "remove") state.colors = state.colors.filter((c) => !values.some((v) => searchValue(v) === c));
    else if (op === "clear") state.colors = state.colors.filter((c) => !remembered.has(c));
    // liking a colour lifts an earlier "no <colour>", like the legacy constraint merge does
    if (op === "set" || op === "add") state.exclusions = state.exclusions.filter((e) => !state.colors.includes(e));
  } else if (field === "avoid_color") {
    if (op === "set" || op === "add") {
      const words = values.map(searchValue);
      state.exclusions = [...new Set([...(op === "set" ? [] : state.exclusions), ...words])].slice(0, 12);
      state.colors = state.colors.filter((c) => !state.exclusions.includes(c));
    } else if (op === "remove") state.exclusions = state.exclusions.filter((e) => !values.some((v) => searchValue(v) === e));
    else if (op === "clear") state.exclusions = state.exclusions.filter((e) => !remembered.has(e));
  } else if (field === "style") {
    const known = values.find((v) => v.normalized && STYLE_KEYS.has(v.normalized));
    if ((op === "set" || op === "add") && known) state.style = known.normalized;
    else if (op === "clear" || (op === "remove" && known && state.style === known.normalized)) state.style = null;
  } else if (field === "material" && (op === "set" || op === "add")) {
    noted.push("material"); // the catalogue search has no fabric filter yet: kept for this chat, disclosed, not enforced
  }
  proposal.status = "applied_session";
  return { applied: true, field, op, noted };
}

function dismissProposal(proposal) {
  proposal.status = "dismissed";
  return proposal;
}

/** Client view of the proposals: ids, op, field, values, status (nothing internal). */
function publicProposals(state) {
  return (Array.isArray(state.proposals) ? state.proposals : []).map((p) => ({
    id: p.id,
    kind: "preference",
    op: p.op,
    field: p.field,
    values: (p.values || []).map((v) => ({ raw: v.raw, normalized: v.normalized })),
    status: p.status,
  }));
}

const findProposal = (state, id) => (Array.isArray(state.proposals) ? state.proposals.find((p) => p.id === id) || null : null);

module.exports = { buildProposal, applyProposal, dismissProposal, publicProposals, findProposal, sanitizeTerm, COLOR_KEYS };
