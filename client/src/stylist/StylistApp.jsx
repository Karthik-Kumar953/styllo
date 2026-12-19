import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeftRight, Info, Mic, MicOff, RotateCcw, Send, Store, Volume2, VolumeX, X } from "lucide-react";
import AppShell from "../platform/AppShell.jsx";
import { api } from "../platform/apiClient.js";
import { useAuth } from "../platform/auth.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import OutfitCard, { money } from "./OutfitCard.jsx";
import { ChoiceChips, ComparisonPanel, ProposalCard, ProposalStatus } from "./StylistExtras.jsx";
import { StylistError, clearStoredStylistConversation, fetchConversation, sendChat } from "./stylistApi.js";
import { INITIAL_CHAT, buildChipRequest, chatReducer, createRequestGuard, createRestoreGate, normalizeComparison, normalizePendingQuestion, normalizeProposals, parseRestored } from "./stylistConversation.js";
import { loadStoredConversation, removeStoredConversation, saveStoredConversation } from "./stylistStorage.js";
import {
  CONFIRM_IDLE, aiUnavailable, confirmStep, conversationNotice, garmentsOf, isRateLimited, isTimeout, makeClientMessageId, pendingTryOn, planWardrobeContext,
} from "./stylistState.js";
import { useSpeechInput, useSpeechOutput } from "./voice.js";
import { LANGUAGES, UI } from "./strings.js";

const MAX_LEN = 1000;
let nextId = 1;
const newId = () => `m${nextId++}`;

/**
 * Conversational stylist (M2A) with voice (M2B). Text goes to /api/stylist/chat;
 * voice stays in the browser (Web Speech API) and only fills the editable input.
 * `wardrobe` is an optional list of the shopper's own items for "use my wardrobe".
 */
export default function StylistApp({ wardrobe }) {
  return (
    <AppShell>
      <StylistChat wardrobe={wardrobe} />
    </AppShell>
  );
}

export function StylistChat({ wardrobe: wardrobeProp }) {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [language, setLanguage] = useState("en");
  const ui = UI[language];
  const [chat, dispatchChat] = useReducer(chatReducer, INITIAL_CHAT);
  const messages = chat.messages;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false); // composer is locked while a stored conversation is being restored
  const restoreGate = useRef(null);
  const [error, setError] = useState("");
  const [readAloud, setReadAloud] = useState(false);
  // Request guard: a response applies only if no newer request, Clear or conversation change happened meanwhile.
  const guard = useRef(null);
  if (!guard.current) guard.current = createRequestGuard();
  const abortRef = useRef(null);
  const restoreAbortRef = useRef(null);
  const inputRef = useRef(null);
  const logRef = useRef(null);
  const baseInput = useRef("");
  const [micNote, setMicNote] = useState("");
  const [wardrobeOn, setWardrobeOn] = useState(false);
  const [wardrobeNote, setWardrobeNote] = useState("");
  const wardrobeCache = useRef({ loaded: false, items: [], error: false });
  const [tryConfirm, dispatchConfirm] = useReducer((state, event) => confirmStep(state, event).state, CONFIRM_IDLE);
  const [notice, setNotice] = useState({ ai: false, fresh: false });

  const speech = useSpeechInput({
    lang: language,
    onTranscript: (text) => {
      const base = baseInput.current;
      setInput((base ? `${base} ${text}` : text).slice(0, MAX_LEN));
    },
  });
  const tts = useSpeechOutput({ lang: language, enabled: readAloud });

  useEffect(
    () => () => {
      abortRef.current?.abort();
      restoreAbortRef.current?.abort();
    },
    [],
  );

  // Resume the stored conversation after a refresh. Any failure quietly starts fresh. Sending is locked until
  // the restore settles (or 4 s pass), so an early message can not start a new conversation and orphan it.
  useEffect(() => {
    const stored = loadStoredConversation();
    if (!stored) return undefined;
    const g = guard.current;
    const ticket = g.begin();
    const ctrl = new AbortController();
    restoreAbortRef.current = ctrl;
    const gate = createRestoreGate({
      onChange: setRestoring,
      onTimeout: () => {
        g.begin(); // a late restore must not overwrite what the shopper does next
        ctrl.abort();
      },
    });
    restoreGate.current = gate;
    gate.start();
    fetchConversation(stored.id, ctrl.signal)
      .then((body) => {
        gate.settle();
        if (!g.accepts(ticket)) return; // the shopper already sent something or cleared
        const restored = parseRestored(body);
        if (!restored) {
          removeStoredConversation();
          return;
        }
        g.adopt(stored.id);
        dispatchChat({ type: "restore", restored });
        if (restored.language) setLanguage(restored.language);
      })
      .catch((err) => {
        gate.settle();
        if (err?.name === "AbortError") return;
        if (g.accepts(ticket)) removeStoredConversation();
      });
    return () => {
      gate.settle();
      ctrl.abort();
    };
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const submit = useCallback(
    async (raw, answer) => {
      const text = (typeof raw === "string" ? raw : input).trim();
      if (!text || busy || restoring) return;
      if (text.length > MAX_LEN) {
        setError(ui.tooLong);
        return;
      }
      speech.cancel();
      setError("");
      setMicNote("");
      setInput("");
      baseInput.current = "";
      dispatchConfirm({ type: "reset" });
      restoreAbortRef.current?.abort();
      const g = guard.current;
      const ticket = g.begin();
      dispatchChat({ type: "user", id: newId(), text });
      setBusy(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const context = await wardrobeContext(text);
        if (ctrl.signal.aborted || !g.accepts(ticket)) return;
        const data = await sendChat({
          conversationId: ticket.conversationId,
          clientMessageId: makeClientMessageId(),
          message: text,
          language,
          context,
          answer,
          signal: ctrl.signal,
        });
        if (!g.accepts(ticket)) return; // older response (Clear or a newer request happened): never overwrite newer state
        g.adopt(data.conversationId);
        saveStoredConversation(data.conversationId);
        setNotice({ ai: aiUnavailable(data), fresh: conversationNotice(data) });
        dispatchChat({ type: "assistant", id: newId(), data });
        const act = pendingTryOn(data);
        if (act) dispatchConfirm({ type: "request", action: act });
        tts.speak(data.reply);
      } catch (err) {
        if (err?.name === "AbortError" || !g.isLatest(ticket)) return;
        const code = err instanceof StylistError ? err.code : "";
        setError(isRateLimited(code) ? ui.rateLimited : code === "message_too_long" ? ui.tooLong : isTimeout(code) ? ui.timeout : ui.error);
      } finally {
        if (g.isLatest(ticket)) {
          setBusy(false);
          inputRef.current?.focus();
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, busy, restoring, language, speech, tts, ui, wardrobeOn, isAuthenticated, wardrobeProp],
  );

  /** Fetch the shopper's own items only when they asked for them (words in the message or the visible toggle). */
  async function wardrobeContext(text) {
    if (Array.isArray(wardrobeProp) && wardrobeProp.length) return { wardrobe: wardrobeProp, wardrobeStatus: "loaded" };
    const c = wardrobeCache.current;
    let plan = planWardrobeContext({ text, toggle: wardrobeOn, signedIn: isAuthenticated, loaded: c.loaded, wardrobe: c.items, error: c.error });
    if (plan.need === "signin") setWardrobeNote(ui.wardrobeSignIn);
    if (plan.need === "fetch") {
      setWardrobeNote(ui.wardrobeLoading);
      try {
        const data = await api.get("/api/wardrobe/items", { query: { compact: 1 } });
        c.items = Array.isArray(data?.items) ? data.items : [];
        c.loaded = true;
        c.error = false;
        setWardrobeNote(c.items.length ? ui.wardrobeSent : ui.wardrobeEmpty);
      } catch {
        c.error = true;
        setWardrobeNote(ui.wardrobeLoadFailed);
      }
      plan = planWardrobeContext({ text, toggle: wardrobeOn, signedIn: isAuthenticated, loaded: c.loaded, wardrobe: c.items, error: c.error });
    } else if (plan.context?.wardrobeStatus === "loaded") {
      setWardrobeNote(c.items.length ? ui.wardrobeSent : ui.wardrobeEmpty);
    }
    return plan.context;
  }

  const clearAll = useCallback(async () => {
    abortRef.current?.abort();
    restoreAbortRef.current?.abort();
    restoreGate.current?.settle();
    tts.stopSpeaking();
    speech.cancel();
    const id = guard.current.conversationId;
    guard.current.reset();
    dispatchChat({ type: "clear" });
    setInput("");
    setError("");
    setBusy(false);
    setNotice({ ai: false, fresh: false });
    setWardrobeNote("");
    wardrobeCache.current = { loaded: false, items: [], error: false };
    dispatchConfirm({ type: "reset" });
    await clearStoredStylistConversation({ conversationId: id });
    inputRef.current?.focus();
  }, [speech, tts]);

  // Signing out ends the conversation and forgets any wardrobe copy.
  const wasSignedIn = useRef(isAuthenticated);
  useEffect(() => {
    if (wasSignedIn.current && !isAuthenticated) clearAll();
    wasSignedIn.current = isAuthenticated;
  }, [isAuthenticated, clearAll]);

  const toggleMic = () => {
    if (speech.status === "listening") {
      speech.stop();
      return;
    }
    baseInput.current = input.trim();
    setMicNote("");
    speech.start();
  };
  const cancelMic = () => {
    speech.cancel();
    setInput(baseInput.current);
  };

  // Advice vs action: the stylist only proposes; Mirror opens when the shopper confirms (once).
  const onTryOn = (a) => dispatchConfirm({ type: "request", action: a });
  const confirmRef = useRef(false);
  const onConfirm = () => {
    if (confirmRef.current) return;
    const { navigate: nav } = confirmStep(tryConfirm, { type: "confirm" });
    if (!nav) return;
    confirmRef.current = true;
    dispatchConfirm({ type: "confirm" });
    navigate(nav.to, { state: nav.state });
  };
  useEffect(() => {
    if (tryConfirm.phase === "pending") confirmRef.current = false;
  }, [tryConfirm.phase]);
  const onChoose = (question, choiceId) => {
    const req = buildChipRequest(question, choiceId);
    if (req) submit(req.message, req.answer);
  };
  const onReserve = (a) => navigate(`/shop/product/${encodeURIComponent(a.productId)}`);

  const micMessage =
    speech.status === "unsupported" ? ui.micUnsupported : speech.status === "denied" ? ui.micDenied : speech.status === "error" ? (speech.detail === "no-speech" ? ui.micNoSpeech : ui.micError) : "";
  const listening = speech.status === "listening";
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-primary-300">{ui.eyebrow}</p>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">{ui.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <span>{ui.language}</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="min-h-11 rounded-xl border border-white/10 bg-surface-900 px-3 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-primary-300"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          {tts.supported && (
            <MirrorButton variant={readAloud ? "primary" : "secondary"} icon={readAloud ? Volume2 : VolumeX} aria-pressed={readAloud} onClick={() => setReadAloud((v) => !v)}>
              {ui.readAloud}
            </MirrorButton>
          )}
          <MirrorButton variant="ghost" icon={RotateCcw} onClick={clearAll} disabled={!messages.length && !busy}>
            {ui.clear}
          </MirrorButton>
        </div>
      </div>

      <p className="text-sm leading-relaxed text-zinc-400">{ui.intro}</p>
      <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm text-zinc-200">
        <input type="checkbox" checked={wardrobeOn} onChange={(e) => setWardrobeOn(e.target.checked)} className="h-4 w-4 accent-primary-400" />
        {ui.wardrobeToggle}
      </label>
      {wardrobeNote && (
        <p role="status" className="text-xs text-zinc-400">
          {wardrobeNote}
        </p>
      )}
      {notice.ai && (
        <Notice tone="info" icon={Info} role="status">
          {ui.aiUnavailable}
        </Notice>
      )}
      {notice.fresh && (
        <Notice tone="warning" icon={Info} role="status">
          {ui.freshConversation}
        </Notice>
      )}
      {readAloud && tts.voiceMissing && (
        <Notice tone="warning" icon={Info} role="status">
          {ui.voiceMissing}
        </Notice>
      )}

      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label={ui.stylist}
        className="glass flex max-h-[min(60vh,40rem)] min-h-64 flex-col gap-4 overflow-y-auto rounded-2xl p-4"
      >
        {messages.length === 0 && !busy && <p className="m-auto max-w-sm text-center text-sm text-zinc-500">{ui.placeholder}</p>}
        {messages.map((m) => (
          <Message key={m.id} message={m} ui={ui} isLast={m === lastAssistant} busy={busy || restoring} onTryOn={onTryOn} onReserve={onReserve} onChip={submit} onChoose={onChoose} />
        ))}
        {busy && (
          <p role="status" className="text-sm text-zinc-400">
            {ui.thinking}
          </p>
        )}
      </div>

      {tryConfirm.phase === "pending" && (
        <ConfirmTryOn confirm={tryConfirm} ui={ui} onSelect={(index) => dispatchConfirm({ type: "select", index })} onConfirm={onConfirm} onCancel={() => dispatchConfirm({ type: "cancel" })} />
      )}

      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}

      <div role="group" aria-label={ui.chipsLabel} className="flex flex-wrap gap-2">
        {ui.chips.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={busy || restoring}
            onClick={() => submit(chip)}
            className="min-h-11 cursor-pointer rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-2 text-left text-xs text-zinc-200 transition hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
          >
            {chip}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-2"
      >
        <label id="stylist-input-label" htmlFor="stylist-input" className="sr-only">
          {ui.inputLabel}
        </label>
        <div className="flex items-stretch gap-2">
          <input
            id="stylist-input"
            aria-labelledby="stylist-input-label"
            aria-describedby="stylist-privacy"
            ref={inputRef}
            type="text"
            value={input}
            maxLength={MAX_LEN}
            onChange={(e) => setInput(e.target.value)}
            placeholder={ui.placeholder}
            autoComplete="off"
            lang={language}
            className="min-h-12 min-w-0 flex-1 rounded-xl border border-white/10 bg-surface-900 px-4 text-sm text-white placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-primary-300"
          />
          {speech.status !== "unsupported" && (
            <MirrorButton
              variant={listening ? "danger" : "secondary"}
              icon={listening ? MicOff : Mic}
              onClick={toggleMic}
              aria-pressed={listening}
              aria-label={listening ? ui.micStop : ui.mic}
              className="min-h-12"
            >
              <span className="hidden sm:inline">{listening ? ui.micStop : ui.mic}</span>
            </MirrorButton>
          )}
          <MirrorButton type="submit" variant="primary" icon={Send} disabled={busy || restoring || !input.trim()} className="min-h-12" aria-label={ui.send}>
            <span className="hidden sm:inline">{ui.send}</span>
          </MirrorButton>
        </div>
        {listening && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-100" role="status">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-400 motion-safe:animate-pulse" aria-hidden="true" />
              {ui.listening}
            </span>
            <MirrorButton variant="ghost" icon={X} onClick={cancelMic} className="min-h-11 shrink-0">
              {ui.micCancel}
            </MirrorButton>
          </div>
        )}
        {(micMessage || micNote) && (
          <Notice tone="warning" icon={Info} role="status">
            {micMessage || micNote}
          </Notice>
        )}
        <p id="stylist-privacy" className="px-1 text-xs text-zinc-500">{ui.speechPrivacy}</p>
      </form>
    </div>
  );
}

function ConfirmTryOn({ confirm, ui, onSelect, onConfirm, onCancel }) {
  const garments = garmentsOf(confirm.action);
  const current = garments[confirm.garmentIndex] || garments[0];
  const onKey = (e) => {
    if (e.key === "Escape") onCancel();
  };
  return (
    <div role="group" aria-labelledby="confirm-title" onKeyDown={onKey} className="glass flex flex-col gap-3 rounded-2xl border border-primary-400/30 p-4">
      <h2 id="confirm-title" className="text-sm font-semibold text-white">
        {ui.confirmTitle}
      </h2>
      <p className="text-xs text-zinc-300">{ui.confirmBody}</p>
      {garments.length > 1 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs text-zinc-400">{ui.confirmPiece}</legend>
          {garments.map((g, i) => (
            <label key={g.productId} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-zinc-100">
              <input type="radio" name="tryon-piece" checked={i === confirm.garmentIndex} onChange={() => onSelect(i)} className="accent-primary-400" />
              {g.label}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm font-semibold text-zinc-100">{current.label}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <MirrorButton variant="primary" className="min-h-11" onClick={onConfirm} autoFocus>
          {ui.confirmOpen}
        </MirrorButton>
        <MirrorButton variant="ghost" className="min-h-11" onClick={onCancel}>
          {ui.confirmCancel}
        </MirrorButton>
      </div>
    </div>
  );
}

function Message({ message, ui, isLast, busy, onTryOn, onReserve, onChip, onChoose }) {
  const [panel, setPanel] = useState(null); // 'stores' | 'compare'
  const data = message.data;
  const outfits = data?.outfits || [];
  const actions = data?.actions || [];
  const stores = actions.find((a) => a.type === "show_stores")?.stores || [];
  const canCompare = actions.some((a) => a.type === "compare");
  const options = data?.clarification?.options;
  const question = isLast ? normalizePendingQuestion(data?.pendingQuestion) : null;
  const proposed = question?.kind === "preference" ? normalizeProposals(data?.proposals).find((p) => p.status === "proposed") : null;
  const comparison = normalizeComparison(data?.comparison);

  if (message.role === "user") {
    return (
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-linear-to-r from-primary-600/80 to-rose-500/70 px-4 py-2.5 text-sm text-white">
        <span className="sr-only">{ui.youSaid}: </span>
        {message.text}
      </div>
    );
  }

  return (
    <div className="flex max-w-full flex-col gap-3">
      <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-white/[0.06] px-4 py-3 text-sm leading-relaxed text-zinc-100">
        <span className="sr-only">{ui.stylist}: </span>
        {message.text}
      </div>

      {outfits.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {outfits.map((o, i) => (
            <OutfitCard
              key={`${i}-${o.title}`}
              outfit={o}
              index={i}
              selected={data.selectedOutfit === i}
              actions={actions.filter((a) => a.outfitIndex === i)}
              ui={ui}
              onTryOn={onTryOn}
              onReserve={onReserve}
            />
          ))}
        </div>
      )}

      {comparison && <ComparisonPanel comparison={comparison} ui={ui} />}

      {message.proposalEvents?.length > 0 && <ProposalStatus proposals={message.proposalEvents} ui={ui} />}

      {outfits.length > 0 && (stores.length > 0 || canCompare) && (
        <div className="flex flex-wrap gap-2">
          {canCompare && (
            <MirrorButton variant="secondary" icon={ArrowLeftRight} aria-expanded={panel === "compare"} onClick={() => setPanel(panel === "compare" ? null : "compare")}>
              {panel === "compare" ? ui.hideCompare : ui.compare}
            </MirrorButton>
          )}
          {stores.length > 0 && (
            <MirrorButton variant="secondary" icon={Store} aria-expanded={panel === "stores"} onClick={() => setPanel(panel === "stores" ? null : "stores")}>
              {panel === "stores" ? ui.hideStores : ui.stores}
            </MirrorButton>
          )}
        </div>
      )}

      {panel === "compare" && (
        <table className="glass w-full overflow-hidden rounded-2xl text-left text-sm">
          <caption className="sr-only">{ui.compareTitle}</caption>
          <thead>
            <tr className="text-xs text-zinc-400">
              <th scope="col" className="px-3 py-2">{ui.look}</th>
              <th scope="col" className="px-3 py-2">{ui.total}</th>
              <th scope="col" className="px-3 py-2">#</th>
            </tr>
          </thead>
          <tbody>
            {outfits.map((o, i) => (
              <tr key={i} className="border-t border-white/[0.06]">
                <th scope="row" className="px-3 py-2 font-semibold text-white">{ui.look} {i + 1}</th>
                <td className="px-3 py-2 text-zinc-200">{o.total != null ? money(o.total) : ui.nothingToBuy}</td>
                <td className="px-3 py-2 text-zinc-400">{o.items.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {panel === "stores" && (
        <ul className="glass flex flex-col gap-1.5 rounded-2xl p-3 text-sm text-zinc-200">
          {stores.map((s) => (
            <li key={s.storeId}>
              <span className="font-semibold text-white">{s.storeName}</span>
              <span className="text-zinc-400"> · {s.productIds.length}</span>
            </li>
          ))}
        </ul>
      )}

      {isLast && options?.length > 0 && (
        <div role="group" aria-label={data.clarification.field} className="flex flex-wrap gap-2">
          {options.map((o) => (
            <MirrorButton key={o.value} variant="secondary" disabled={busy} onClick={() => onChip(o.label)}>
              {o.label}
            </MirrorButton>
          ))}
        </div>
      )}

      {question && (proposed ? <ProposalCard proposal={proposed} question={question} ui={ui} disabled={busy} onChoose={onChoose} /> : <ChoiceChips question={question} ui={ui} disabled={busy} onChoose={onChoose} />)}
    </div>
  );
}
