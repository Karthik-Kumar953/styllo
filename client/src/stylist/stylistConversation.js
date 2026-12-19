/**
 * Pure conversation logic for the stylist screen (no React, network or storage):
 *   - request guard: an older in-flight response can never overwrite newer state;
 *   - reducer: user/assistant turns, restore after a refresh, clear;
 *   - normalisers for the optional M10.1 response fields (pendingQuestion, proposals, comparison);
 *   - the exact request a choice chip sends.
 * Responses without any of the new fields behave exactly as before (legacy engine).
 */

const MAX_CHOICES = 8;
const MAX_LABEL = 120;
const MAX_PROPOSALS = 4;
const MAX_TERMS = 8;
const MAX_TEXT = 4000;
const MAX_MESSAGES = 200;

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/* ---------------------------- request guard ---------------------------- */

/**
 * Every send / restore takes a ticket. A response is applied only when its ticket is still current:
 * no newer request began, Clear has not happened since, and the conversation the request belonged to
 * is still the current one.
 */
export function createRequestGuard() {
  let seq = 0;
  let conversationId;
  return {
    begin() {
      seq += 1;
      return { seq, conversationId };
    },
    accepts(ticket) {
      return !!ticket && ticket.seq === seq && ticket.conversationId === conversationId;
    },
    /** Newest request of all (even if its conversation id has since been adopted). */
    isLatest(ticket) {
      return !!ticket && ticket.seq === seq;
    },
    adopt(id) {
      conversationId = typeof id === "string" && id ? id : undefined;
    },
    /** Clear / sign-out: invalidates everything in flight and forgets the conversation. */
    reset() {
      seq += 1;
      conversationId = undefined;
    },
    get conversationId() {
      return conversationId;
    },
  };
}

/* ----------------------------- restore gate ---------------------------- */

export const RESTORE_TIMEOUT_MS = 4000;

/**
 * While a stored conversation is being restored the composer is locked, so a message sent too early can
 * not start a new conversation and orphan the stored one. The gate opens when the restore settles
 * (success, not-found, failure) or, as a fallback, after `timeoutMs` (the caller then abandons the restore
 * and a fresh conversation starts). `onChange(pending)` fires on every change. Timers are injectable.
 */
export function createRestoreGate({ timeoutMs = RESTORE_TIMEOUT_MS, onChange, onTimeout, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let pending = false;
  let timer = null;
  const set = (v) => {
    if (pending === v) return;
    pending = v;
    if (typeof onChange === "function") onChange(v);
  };
  const stop = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  return {
    start() {
      stop();
      set(true);
      timer = setTimer(() => {
        timer = null;
        if (!pending) return;
        set(false);
        if (typeof onTimeout === "function") onTimeout();
      }, timeoutMs);
    },
    settle() {
      stop();
      set(false);
    },
    get pending() {
      return pending;
    },
  };
}

/* ----------------------------- normalisers ----------------------------- */

/** { id, kind, choices:[{id,label}] } or null. Malformed choices are dropped; no choices -> null. */
export function normalizePendingQuestion(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = str(raw.id, 80);
  if (!id) return null;
  const choices = (Array.isArray(raw.choices) ? raw.choices : [])
    .map((c) => ({ id: str(c?.id, 80), label: str(c?.label, MAX_LABEL) }))
    .filter((c) => c.id && c.label)
    .slice(0, MAX_CHOICES);
  if (!choices.length) return null;
  return { id, kind: str(raw.kind, 40) || "choice", choices };
}

/** Proposals keep the shopper's raw words; a value without a raw word is dropped (never substituted). */
export function normalizeProposals(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") continue;
    const id = str(p.id, 80);
    if (!id) continue;
    const values = (Array.isArray(p.values) ? p.values : [])
      .map((v) => ({ raw: str(v?.raw, 60), normalized: typeof v?.normalized === "string" ? v.normalized : null }))
      .filter((v) => v.raw)
      .slice(0, MAX_TERMS);
    out.push({ id, kind: str(p.kind, 30) || "preference", op: str(p.op, 20), field: str(p.field, 30), values, status: str(p.status, 30) || "proposed" });
    if (out.length >= MAX_PROPOSALS) break;
  }
  return out;
}

/** Proposals whose status differs from what the shopper last saw (new non-proposed ones count). */
export function proposalChanges(prev, next) {
  const before = new Map((prev || []).map((p) => [p.id, p.status]));
  return (next || []).filter((p) => (before.has(p.id) ? before.get(p.id) !== p.status : p.status !== "proposed"));
}

/** { lookId, from, to, added, removed, priceDelta } or null. */
export function normalizeComparison(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const side = (s) =>
    s && typeof s === "object"
      ? {
          version: Number.isFinite(Number(s.version)) ? Number(s.version) : null,
          total: Number.isFinite(Number(s.total)) && s.total !== null ? Number(s.total) : null,
          items: (Array.isArray(s.items) ? s.items : []).filter((x) => typeof x === "string").slice(0, 12),
        }
      : null;
  const from = side(raw.from);
  const to = side(raw.to);
  if (!from || !to) return null;
  const names = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string" && x).slice(0, 12) : []);
  const delta = raw.priceDelta == null ? null : Number(raw.priceDelta);
  return { lookId: str(raw.lookId, 80), from, to, added: names(raw.added), removed: names(raw.removed), priceDelta: Number.isFinite(delta) ? delta : null };
}

/* ------------------------------- chips -------------------------------- */

/**
 * What tapping a choice sends: the chat route needs a non-empty message, so the visible message is the
 * choice label, and `answer` lets the server resolve the question without any model call.
 * Returns null when the choice does not belong to the question.
 */
export function buildChipRequest(question, choiceId) {
  if (!question) return null;
  const choice = question.choices.find((c) => c.id === choiceId);
  if (!choice) return null;
  return { message: choice.label, answer: { questionId: question.id, choiceId: choice.id } };
}

/** Chips show under the newest assistant message only, and only while that response still carries a question. */
export function activeQuestion(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") return messages[i].data ? normalizePendingQuestion(messages[i].data.pendingQuestion) : null;
  }
  return null;
}

/* ------------------------------- reducer ------------------------------- */

export const INITIAL_CHAT = Object.freeze({ messages: [], pendingQuestion: null, proposals: [], constraints: null });

/** Validate GET /conversations/:id. Returns null for anything that is not a found conversation. */
export function parseRestored(body) {
  const d = body && typeof body === "object" && body.success && body.data && typeof body.data === "object" ? body.data : body;
  if (!d || typeof d !== "object" || d.found !== true || !Array.isArray(d.messages)) return null;
  const messages = d.messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim())
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, text: m.text.slice(0, MAX_TEXT) }));
  if (!messages.length) return null;
  return {
    conversationId: typeof d.conversationId === "string" ? d.conversationId : null,
    language: d.language === "te" || d.language === "hi" || d.language === "en" ? d.language : null,
    messages,
    outfits: Array.isArray(d.outfits) ? d.outfits : [],
    actions: Array.isArray(d.actions) ? d.actions : [],
    pendingQuestion: normalizePendingQuestion(d.pendingQuestion),
    proposals: normalizeProposals(d.proposals),
    constraints: d.constraints && typeof d.constraints === "object" ? d.constraints : null,
  };
}

export function chatReducer(state, action) {
  switch (action.type) {
    case "user":
      return { ...state, messages: [...state.messages, { id: action.id, role: "user", text: action.text }] };
    case "assistant": {
      const data = action.data || {};
      const proposals = normalizeProposals(data.proposals);
      const message = {
        id: action.id,
        role: "assistant",
        text: data.reply,
        data,
        proposalEvents: proposalChanges(state.proposals, proposals),
      };
      return {
        messages: [...state.messages, message],
        pendingQuestion: normalizePendingQuestion(data.pendingQuestion),
        proposals,
        constraints: data.constraints && typeof data.constraints === "object" ? data.constraints : state.constraints,
      };
    }
    case "restore": {
      const r = action.restored;
      const lastAssistant = r.messages.map((m) => m.role).lastIndexOf("assistant");
      const messages = r.messages.map((m, i) => {
        const base = { id: `r${i}`, role: m.role, text: m.text };
        if (i !== lastAssistant) return base;
        const data = { reply: m.text, outfits: r.outfits, actions: r.actions, pendingQuestion: r.pendingQuestion, proposals: r.proposals, constraints: r.constraints, restored: true };
        // No proposalEvents: a restore must not replay "applied" / "not applied" status lines for old proposals.
        return { ...base, data };
      });
      return { messages, pendingQuestion: r.pendingQuestion, proposals: r.proposals, constraints: r.constraints };
    }
    case "clear":
      return INITIAL_CHAT;
    default:
      return state;
  }
}
