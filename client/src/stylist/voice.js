import { useCallback, useEffect, useRef, useState } from "react";

/** Language codes for the browser speech APIs. */
export const SPEECH_LANG = { en: "en-IN", te: "te-IN", hi: "hi-IN" };

const getRecognitionCtor = () =>
  typeof window === "undefined" ? null : window.SpeechRecognition || window.webkitSpeechRecognition || null;

export const isSpeechInputSupported = () => !!getRecognitionCtor();
export const isSpeechOutputSupported = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";

/**
 * Speech to text. The transcript is handed to `onTranscript` (interim and final)
 * so the caller can put it in an EDITABLE field; nothing is ever sent from here.
 * Audio is handled entirely by the browser; no audio reaches our server.
 * status: idle | listening | denied | unsupported | error
 */
export function useSpeechInput({ lang, onTranscript }) {
  const [status, setStatus] = useState(isSpeechInputSupported() ? "idle" : "unsupported");
  const [detail, setDetail] = useState("");
  const recRef = useRef(null);
  const cbRef = useRef(onTranscript);
  cbRef.current = onTranscript;

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  /** Abort without keeping anything: the caller restores its field. */
  const cancel = useCallback(() => {
    const rec = recRef.current;
    recRef.current = null;
    try {
      rec?.abort();
    } catch {
      /* ignore */
    }
    setStatus((s) => (s === "listening" ? "idle" : s));
  }, []);

  const start = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setStatus("unsupported");
      return;
    }
    if (recRef.current) return;
    setDetail("");
    const rec = new Ctor();
    rec.lang = SPEECH_LANG[lang] || "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => setStatus("listening");
    rec.onresult = (event) => {
      let text = "";
      let isFinal = false;
      for (let i = 0; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
        if (event.results[i].isFinal) isFinal = true;
      }
      cbRef.current?.(text.trim(), isFinal);
    };
    rec.onerror = (event) => {
      const code = event?.error;
      if (code === "not-allowed" || code === "service-not-allowed") setStatus("denied");
      else if (code === "aborted") setStatus("idle");
      else {
        setDetail(code || "");
        setStatus("error");
      }
    };
    rec.onend = () => {
      if (recRef.current === rec) recRef.current = null;
      setStatus((s) => (s === "listening" ? "idle" : s));
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      recRef.current = null;
      setStatus("error");
    }
  }, [lang]);

  useEffect(() => () => cancel(), [cancel]);
  // Changing language mid-listen would keep the old recogniser language.
  useEffect(() => {
    if (recRef.current) cancel();
  }, [lang, cancel]);

  return { status, detail, start, stop, cancel, supported: isSpeechInputSupported() };
}

/** Read replies aloud with a voice that matches the language when one exists. */
export function useSpeechOutput({ lang, enabled }) {
  const supported = isSpeechOutputSupported();
  const [voices, setVoices] = useState([]);

  useEffect(() => {
    if (!supported) return undefined;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, [supported]);

  const target = SPEECH_LANG[lang] || "en-IN";
  const voice =
    voices.find((v) => v.lang?.replace("_", "-").toLowerCase() === target.toLowerCase()) ||
    voices.find((v) => v.lang?.toLowerCase().startsWith(target.slice(0, 2).toLowerCase())) ||
    null;
  // Voices load asynchronously; only claim "missing" once the list is known.
  const voiceMissing = supported && voices.length > 0 && !voice;

  const speak = useCallback(
    (text) => {
      if (!supported || !enabled || !text) return;
      window.speechSynthesis.cancel();
      const u = new window.SpeechSynthesisUtterance(text);
      u.lang = target;
      if (voice) u.voice = voice;
      window.speechSynthesis.speak(u);
    },
    [supported, enabled, target, voice],
  );

  const stopSpeaking = useCallback(() => {
    if (supported) window.speechSynthesis.cancel();
  }, [supported]);

  useEffect(() => {
    if (!enabled) stopSpeaking();
  }, [enabled, stopSpeaking]);
  useEffect(() => stopSpeaking, [stopSpeaking]);

  return { supported, voiceMissing, speak, stopSpeaking };
}
