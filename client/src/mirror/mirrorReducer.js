/**
 * Mirror capture state machine (M1a).
 *
 * Pure: no timers, no media, no URLs. Every side effect (camera, decoding,
 * object URLs, timers) lives in components and hooks, which report results
 * back through actions tagged with the session and attempt they belong to.
 *
 * Flow: start → capture(person) → review(person) → capture(garment)
 *       → review(garment) → pair. From pair, either reference can be
 *       replaced; the other confirmed reference is kept, and the replacement
 *       only takes effect on CONFIRM. END / EXPIRE always return to an empty
 *       state with a new sessionId, which invalidates every late completion.
 *
 * Invalid actions return the previous state object unchanged (same identity).
 */

export const STEP_PERSON = "person";
export const STEP_GARMENT = "garment";

export function createInitialState(sessionId = 1, notice = null) {
  return {
    sessionId,
    groupId: 1,
    phase: "start", // start | capture | review | pair
    step: STEP_PERSON, // which reference is being captured or reviewed
    source: null, // "camera" while the live camera is wanted, otherwise null
    paused: false, // camera stopped because the tab was hidden; needs Resume
    person: null, // confirmed person reference
    garment: null, // confirmed garment reference
    draft: null, // reference awaiting review
    replacing: null, // "person" | "garment" while replacing from pair review
    pending: null, // { token, step, origin } while a photo is being prepared
    countdown: null, // { token } while the capture timer runs
    error: null, // { code, message } for the last rejected photo
    versions: { [STEP_PERSON]: 0, [STEP_GARMENT]: 0 },
    notice, // "ended" | "expired" | null, shown on the start screen
    // M1b: generation
    consent: false, // user agreed to send photos to the provider this session
    generation: null, // { status: "sending" | "failed", token, key, attempt, personRef, garmentRef, error }
    looks: [], // generated looks for the current person (comparison group), max MAX_LOOKS
    lookId: null, // look shown on the result screen
    // M1c: hands-free capture, off by default in every new session
    autoMode: false,
    // M1d: One Shot (one photo → both references), off by default
    oneShotMode: false,
    oneShotDraft: null, // { sourceId, snapshot, width, height, analysis, origin, manual } while reviewing
    // M9 product preload (Marketplace → Mirror). The garment reference may come
    // from the product's own photo; nothing is generated automatically.
    garmentSource: null, // { kind: "product", productId, variantId, imageIndex, label, shop, category } while garment is the product photo
    garmentOptOut: false, // shopper chose their own garment photo: never preload again this session
    productOffer: null, // { ref, meta } product photo that arrived too late to be applied silently
  };
}

/** Plain, bounded description of where a preloaded garment came from (no bytes, no URLs). */
function productSourceOf(meta) {
  const m = meta && typeof meta === "object" ? meta : {};
  return {
    kind: "product",
    productId: String(m.productId || "").slice(0, 64),
    variantId: m.variantId ? String(m.variantId).slice(0, 64) : null,
    imageIndex: Number.isInteger(m.imageIndex) ? m.imageIndex : 0,
    label: String(m.label || "").slice(0, 120),
    shop: String(m.shop || "").slice(0, 80),
    category: m.category ? String(m.category).slice(0, 20) : null,
  };
}

/** Put the product photo in as the garment reference. Never changes the phase by itself. */
function withProductGarment(state, ref, meta) {
  const version = state.versions[STEP_GARMENT] + 1;
  return {
    ...state,
    garment: { ...ref, kind: STEP_GARMENT, version },
    versions: { ...state.versions, [STEP_GARMENT]: version },
    garmentSource: productSourceOf(meta),
    productOffer: null,
    consent: false, // a new reference version needs fresh consent (D5)
  };
}

export const MAX_LOOKS = 4;
/** Shopper's own judgement when comparing the shirt photo with the generated shirt. */
export const LOOK_VERDICTS = ["matches", "differs", "unsure"];

const sameRef = (a, b) => Boolean(a && b && a.id === b.id && a.version === b.version);
const refOf = (r) => (r ? { id: r.id, version: r.version } : null);

function isCurrentSession(state, action) {
  return action.sessionId === state.sessionId;
}

export function mirrorReducer(state, action) {
  switch (action.type) {
    case "START_CAMERA": {
      // Valid from the start screen (begins the person step) or during capture.
      if (state.phase === "start") {
        return {
          ...state,
          phase: "capture",
          step: STEP_PERSON,
          source: "camera",
          paused: false,
          error: null,
          notice: null,
        };
      }
      if (state.phase === "capture" && !state.pending) {
        if (state.source === "camera" && !state.paused && !state.error) return state;
        return { ...state, source: "camera", paused: false, error: null };
      }
      return state;
    }

    case "STOP_CAMERA": {
      if (state.phase !== "capture" || state.source !== "camera") return state;
      return { ...state, source: null, countdown: null };
    }

    case "PAUSE": {
      // Tab hidden or page backgrounded: stop the camera and require Resume.
      if (state.phase !== "capture" || state.source !== "camera") return state;
      return { ...state, source: null, paused: true, countdown: null };
    }

    case "COUNTDOWN_START": {
      if (
        state.phase !== "capture" ||
        state.source !== "camera" ||
        state.pending ||
        state.countdown ||
        !action.token
      ) {
        return state;
      }
      return { ...state, countdown: { token: action.token }, error: null };
    }

    case "COUNTDOWN_CANCEL": {
      if (!state.countdown) return state;
      if (action.token && action.token !== state.countdown.token) return state;
      return { ...state, countdown: null };
    }

    case "PROCESS_BEGIN": {
      if (!isCurrentSession(state, action) || !action.token) return state;
      if (state.pending) return state; // one photo at a time
      const origin = action.origin;
      if (origin !== "camera" && origin !== "file") return state;

      if (state.phase === "start") {
        if (origin !== "file") return state; // camera needs START_CAMERA first
        return {
          ...state,
          phase: "capture",
          step: STEP_PERSON,
          source: null,
          paused: false,
          pending: { token: action.token, step: STEP_PERSON, origin },
          countdown: null,
          error: null,
          notice: null,
        };
      }
      if (state.phase !== "capture") return state;
      if (origin === "camera" && state.source !== "camera") return state;
      return {
        ...state,
        // Choosing a file switches the step away from the camera.
        source: origin === "file" ? null : state.source,
        paused: origin === "file" ? false : state.paused,
        pending: { token: action.token, step: state.step, origin },
        countdown: null,
        error: null,
      };
    }

    case "PROCESS_DONE": {
      if (
        !isCurrentSession(state, action) ||
        state.phase !== "capture" ||
        !state.pending ||
        state.pending.token !== action.token ||
        !action.ref
      ) {
        return state;
      }
      const step = state.pending.step;
      return {
        ...state,
        phase: "review",
        pending: null,
        draft: {
          ...action.ref,
          kind: step,
          version: state.versions[step] + 1,
          // Auto-confirm applies only to an opted-in camera capture, never to files.
          auto: Boolean(action.ref.auto) && state.autoMode && state.pending.origin === "camera",
        },
      };
    }

    case "PROCESS_FAILED": {
      if (
        !isCurrentSession(state, action) ||
        !state.pending ||
        state.pending.token !== action.token
      ) {
        return state;
      }
      return {
        ...state,
        pending: null,
        error: action.error || { code: "unknown", message: "That photo couldn't be used." },
      };
    }

    case "RETAKE": {
      // Releases only the draft; confirmed references are untouched.
      if (state.phase !== "review") return state;
      // Retaking the SHIRT means the shopper wants their own photo, not the product's.
      const ownGarment = state.draft?.kind === STEP_GARMENT;
      return { ...state, phase: "capture", draft: null, error: null, garmentOptOut: state.garmentOptOut || ownGarment };
    }

    case "CONFIRM": {
      if (state.phase !== "review" || !state.draft) return state;
      const step = state.draft.kind;
      const versions = { ...state.versions, [step]: state.draft.version };
      const base = {
        ...state,
        draft: null,
        replacing: null,
        error: null,
        versions,
        [step]: state.draft,
        consent: false, // consent belongs to the exact pair that was shown (D5)
        ...(step === STEP_GARMENT ? { garmentSource: null, productOffer: null } : {}),
      };
      if (step === STEP_PERSON) {
        // A different person means a new comparison group: looks generated
        // for the previous shopper must never be mixed with this one.
        const newGroup = Boolean(state.person);
        const groupId = newGroup ? state.groupId + 1 : state.groupId;
        const looks = newGroup ? [] : state.looks;
        const lookId = newGroup ? null : state.lookId;
        if (state.garment) return { ...base, groupId, looks, lookId, phase: "pair" };
        return { ...base, groupId, looks, lookId, phase: "capture", step: STEP_GARMENT };
      }
      return { ...base, phase: "pair" };
    }

    case "REPLACE": {
      if (state.phase !== "pair" && state.phase !== "result" && state.phase !== "compare") return state;
      if (action.kind !== STEP_PERSON && action.kind !== STEP_GARMENT) return state;
      return {
        ...state,
        generation: null, // replacing a photo abandons any render in flight
        phase: "capture",
        step: action.kind,
        replacing: action.kind,
        // Replacing the shirt means "not the product photo": never preload it again.
        garmentOptOut: state.garmentOptOut || action.kind === STEP_GARMENT,
        // In a hands-free session the Replace click itself restarts the camera.
        source: state.autoMode ? "camera" : null,
        paused: false,
        draft: null,
        pending: null,
        countdown: null,
        error: null,
      };
    }

    case "CANCEL_REPLACE": {
      if (!state.replacing || (state.phase !== "capture" && state.phase !== "review")) {
        return state;
      }
      return {
        ...state,
        phase: "pair",
        step: state.replacing,
        replacing: null,
        source: null,
        paused: false,
        draft: null,
        pending: null,
        countdown: null,
        error: null,
      };
    }

    case "CLEAR_ERROR": {
      if (!state.error) return state;
      return { ...state, error: null };
    }

    case "AUTO_SET": {
      const autoMode = Boolean(action.value);
      if (autoMode === state.autoMode) return state;
      // Turning Auto on from a capture step is a user gesture, so it may start the camera.
      // Only one automatic mode can be armed at a time.
      const oneShotMode = autoMode ? false : state.oneShotMode;
      if (autoMode && state.phase === "capture" && !state.pending) {
        return { ...state, autoMode, oneShotMode, source: "camera", paused: false, countdown: null, error: null };
      }
      return { ...state, autoMode, oneShotMode };
    }

    case "ONE_SHOT_SET": {
      const oneShotMode = Boolean(action.value);
      if (oneShotMode === state.oneShotMode && state.phase !== "start") return state;
      if (state.pending) return state;
      // A product photo is already the shirt: One Shot would silently replace it.
      if (oneShotMode && state.garmentSource) return state;
      if (oneShotMode && state.phase === "start") {
        return { ...state, productOffer: null, oneShotMode, autoMode: false, phase: "capture", step: STEP_PERSON, source: null, paused: false, notice: null, error: null };
      }
      if (state.phase !== "capture") return { ...state, oneShotMode, autoMode: oneShotMode ? false : state.autoMode };
      return { ...state, oneShotMode, autoMode: oneShotMode ? false : state.autoMode, countdown: null, error: null };
    }

    case "ONE_SHOT_FROZEN": {
      // A frozen frame (camera snapshot or uploaded photo) opens the One Shot review.
      if (!isCurrentSession(state, action) || state.phase !== "capture" || state.pending || !state.oneShotMode) return state;
      if (!action.draft?.sourceId || !action.draft.snapshot) return state;
      return { ...state, phase: "oneShotReview", oneShotDraft: action.draft, countdown: null, error: null };
    }

    case "ONE_SHOT_CANCEL": {
      // Retake / change file / cancel: back to capture; confirmed photos untouched.
      if (state.phase !== "oneShotReview") return state;
      return { ...state, phase: "capture", oneShotDraft: null, source: action.keepCamera ? state.source : null };
    }

    case "ONE_SHOT_COMMIT": {
      // Atomic: both new references replace the pair together, or nothing changes.
      const draft = state.oneShotDraft;
      if (
        !isCurrentSession(state, action) ||
        state.phase !== "oneShotReview" ||
        !draft ||
        draft.sourceId !== action.sourceId ||
        !action.person ||
        !action.garment
      ) {
        return state;
      }
      const newGroup = Boolean(state.person);
      const versions = {
        [STEP_PERSON]: state.versions[STEP_PERSON] + 1,
        [STEP_GARMENT]: state.versions[STEP_GARMENT] + 1,
      };
      return {
        ...state,
        phase: "pair",
        person: { ...action.person, kind: STEP_PERSON, version: versions[STEP_PERSON] },
        garment: { ...action.garment, kind: STEP_GARMENT, version: versions[STEP_GARMENT] },
        versions,
        groupId: newGroup ? state.groupId + 1 : state.groupId,
        looks: newGroup ? [] : state.looks,
        lookId: newGroup ? null : state.lookId,
        oneShotDraft: null,
        replacing: null,
        draft: null,
        generation: null,
        source: null,
        error: null,
        consent: false,
        garmentSource: null,
        productOffer: null,
      };
    }

    case "GARMENT_PRELOAD": {
      // Accepted only while nothing contradicts it: same session, no garment yet, the
      // shopper hasn't chosen their own, nothing being prepared, not One Shot.
      if (!isCurrentSession(state, action) || !action.token || !action.ref || !action.ref.blob) return state;
      if (state.garment || state.garmentOptOut || state.pending || state.oneShotMode) return state;
      const active = state.phase === "capture" || state.phase === "review";
      const personWindow = state.phase === "start" || (active && state.step === STEP_PERSON && !state.replacing);
      if (personWindow) return withProductGarment(state, action.ref, action.meta);
      // Too late to apply silently: the shirt step is already open, so offer it instead of yanking the screen.
      if (active && state.step === STEP_GARMENT && !state.replacing) {
        return { ...state, productOffer: { ref: action.ref, meta: productSourceOf(action.meta) } };
      }
      return state;
    }

    case "GARMENT_OFFER_ACCEPT": {
      const offer = state.productOffer;
      if (!isCurrentSession(state, action) || !offer) return state;
      if (state.garment || state.pending || state.oneShotMode || !state.person) return state;
      if (state.phase !== "capture" && state.phase !== "review") return state;
      return {
        ...withProductGarment(state, offer.ref, offer.meta),
        phase: "pair",
        step: STEP_GARMENT,
        draft: null,
        source: null,
        paused: false,
        countdown: null,
        error: null,
      };
    }

    case "GARMENT_PRODUCT_DROP": {
      // "Use my own shirt photo" before the pair screen: forget the product photo, keep everything else.
      if (!state.garmentSource || state.pending || state.oneShotDraft) return state;
      const active = state.phase === "capture" || state.phase === "review";
      if (!(state.phase === "start" || (active && state.step === STEP_PERSON && !state.replacing))) return state;
      return { ...state, garment: null, garmentSource: null, garmentOptOut: true, consent: false };
    }

    case "GARMENT_OFFER_DISMISS": {
      if (!state.productOffer) return state;
      return { ...state, productOffer: null, garmentOptOut: true };
    }

    case "CONSENT_SET": {
      const consent = Boolean(action.value);
      return consent === state.consent ? state : { ...state, consent };
    }

    case "GENERATE_BEGIN": {
      if (!isCurrentSession(state, action) || !action.token || !action.key) return state;
      if (state.phase !== "pair" || !state.person || !state.garment) return state;
      if (state.generation?.status === "sending") return state; // one render at a time
      if (state.looks.length >= MAX_LOOKS) return state;
      return {
        ...state,
        generation: {
          status: "sending",
          token: action.token,
          key: action.key,
          attempt: action.attempt || 1,
          personRef: refOf(state.person),
          garmentRef: refOf(state.garment),
          error: null,
        },
      };
    }

    case "GENERATE_DONE": {
      const gen = state.generation;
      if (
        !isCurrentSession(state, action) ||
        gen?.status !== "sending" ||
        gen.token !== action.token ||
        !action.look ||
        // Bound to the exact reference versions it was made from (MIR-05).
        !sameRef(gen.personRef, state.person) ||
        !sameRef(gen.garmentRef, state.garment)
      ) {
        return state;
      }
      const look = {
        ...action.look,
        personRef: gen.personRef,
        garmentRef: gen.garmentRef,
        garmentBlob: state.garment.blob, // keeps each result paired with its source shirt
        groupId: state.groupId,
      };
      return {
        ...state,
        generation: null,
        looks: [...state.looks, look],
        lookId: look.id,
        phase: "result",
      };
    }

    case "GENERATE_FAILED": {
      const gen = state.generation;
      if (!isCurrentSession(state, action) || gen?.status !== "sending" || gen.token !== action.token) {
        return state;
      }
      return { ...state, generation: { ...gen, status: "failed", error: action.error } };
    }

    case "GENERATE_CANCEL": {
      if (state.generation?.status !== "sending") return state;
      return { ...state, generation: null };
    }

    case "GENERATE_DISMISS": {
      if (state.generation?.status !== "failed") return state;
      return { ...state, generation: null };
    }

    case "VIEW": {
      if (!state.person || !state.garment) return state;
      if (action.phase === "pair") {
        if (state.phase !== "result" && state.phase !== "compare") return state;
        return { ...state, phase: "pair" };
      }
      if (action.phase === "result") {
        const id = action.lookId ?? state.lookId;
        if (!state.looks.some((l) => l.id === id)) return state;
        return { ...state, phase: "result", lookId: id };
      }
      if (action.phase === "compare") {
        if (state.looks.length < 1) return state;
        return { ...state, phase: "compare" };
      }
      return state;
    }

    // M1e: reversible look adjustments and inspection notes. `blob` (the original
    // generated image) is never replaced; an adjustment lives beside it.
    case "LOOK_ADJUST": {
      const look = state.looks.find((l) => l.id === action.id);
      if (!look || look.sample) return state;
      if (!action.adjustedBlob || typeof action.adjustedBlob !== "object") return state;
      if (!action.report || typeof action.report !== "object") return state;
      return {
        ...state,
        looks: state.looks.map((l) => (l.id === action.id ? { ...l, adjustedBlob: action.adjustedBlob, adjustReport: action.report } : l)),
      };
    }

    case "LOOK_REVERT": {
      const look = state.looks.find((l) => l.id === action.id);
      if (!look || !look.adjustedBlob) return state;
      return {
        ...state,
        looks: state.looks.map((l) => (l.id === action.id ? { ...l, adjustedBlob: null, adjustReport: null } : l)),
      };
    }

    case "LOOK_INSPECT": {
      // notes: { verdict?: "matches"|"differs"|"unsure"|null, check?: report object|null }
      const look = state.looks.find((l) => l.id === action.id);
      const notes = action.notes;
      if (!look || !notes || typeof notes !== "object") return state;
      const next = { ...look.inspection };
      if ("verdict" in notes) {
        if (notes.verdict !== null && !LOOK_VERDICTS.includes(notes.verdict)) return state;
        next.verdict = notes.verdict;
      }
      if ("check" in notes) {
        if (notes.check !== null && typeof notes.check !== "object") return state;
        next.check = notes.check;
      }
      return { ...state, looks: state.looks.map((l) => (l.id === action.id ? { ...l, inspection: next } : l)) };
    }

    case "DISCARD_LOOK": {
      if (!state.looks.some((l) => l.id === action.id)) return state;
      const looks = state.looks.filter((l) => l.id !== action.id);
      let phase = state.phase;
      let lookId = state.lookId === action.id ? null : state.lookId;
      if (phase === "result" && lookId === null) phase = looks.length > 1 ? "compare" : "pair";
      if (phase === "compare" && looks.length === 0) phase = "pair";
      return { ...state, looks, lookId, phase };
    }

    case "END":
    case "EXPIRE": {
      // An explicit notice (including null for a silent reset) wins.
      const notice =
        action.type === "EXPIRE" ? "expired" : "notice" in action ? action.notice : "ended";
      return createInitialState(state.sessionId + 1, notice);
    }

    default:
      return state;
  }
}

/** The camera should be streaming only while a capture step wants it. */
export function isCameraWanted(state) {
  return state.phase === "capture" && state.source === "camera" && !state.pending;
}

/** Step indicator state: "Person", "Shirt", "Review". */
export function getStepStatus(state) {
  const reviewing = state.phase === "pair" || state.phase === "result" || state.phase === "compare";
  const current = reviewing ? "review" : state.phase === "start" ? null : state.step;
  return {
    current,
    personDone: Boolean(state.person),
    garmentDone: Boolean(state.garment),
  };
}
