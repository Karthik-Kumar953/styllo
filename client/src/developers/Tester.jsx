import { useMemo, useRef, useState } from "react";
import { Notice, MirrorButton } from "../mirror/ui.jsx";
import { FormField, PageHeader, SelectInput, TextArea, TextInput } from "../platform/ui/index.jsx";
import { useApi } from "../platform/useApi.js";
import { useAuth } from "../platform/auth.jsx";
import { callPublicApi, defaultApiBase, devApi } from "./devApi.js";
import { CodeBlock } from "./common.jsx";
import { buildRequest, classifyKey, PRESETS, toCurl } from "./samples.js";

export default function Tester() {
  const { isAuthenticated, role } = useAuth();
  const canListKeys = isAuthenticated && role === "merchant_owner";
  const keysQ = useApi((signal) => devApi.listKeys(signal), [], { enabled: canListKeys });
  const publishable = (Array.isArray(keysQ.data) ? keysQ.data : []).filter((k) => k.type === "publishable" && k.status === "active" && k.key);

  const [base, setBase] = useState(defaultApiBase());
  const [key, setKey] = useState("");
  const [presetId, setPresetId] = useState("products");
  const preset = PRESETS.find((p) => p.id === presetId);
  const [params, setParams] = useState({ id: "" });
  const [query, setQuery] = useState({});
  const [bodyText, setBodyText] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const idemRef = useRef(`tester-${Date.now()}`);
  const controller = useRef(null);

  const keyKind = classifyKey(key);
  const hasBody = preset.method !== "GET";

  function pick(id) {
    const p = PRESETS.find((x) => x.id === id);
    setPresetId(id);
    setQuery(p.query || {});
    setParams({ id: "" });
    setBodyText(p.body ? JSON.stringify(p.body, null, 2) : "");
    setResult(null);
    setError("");
  }

  const parsed = useMemo(() => {
    if (!hasBody || !bodyText.trim()) return { body: undefined };
    try {
      return { body: JSON.parse(bodyText) };
    } catch (e) {
      return { error: `Body is not valid JSON: ${e.message}` };
    }
  }, [bodyText, hasBody]);

  let built = null;
  let buildError = "";
  try {
    built = buildRequest({ base, preset, params, query });
  } catch (e) {
    buildError = e.message;
  }

  async function send(e) {
    e.preventDefault();
    setError("");
    setResult(null);
    if (!keyKind) return setError("Paste a publishable (pk_test_...) or secret (sk_test_...) test key.");
    if (!built) return setError(buildError);
    if (parsed.error) return setError(parsed.error);
    controller.current?.abort();
    controller.current = new AbortController();
    setBusy(true);
    try {
      setResult(await callPublicApi({ url: built.url, method: built.method, key: key.trim(), body: parsed.body, idempotencyKey: preset.idempotent ? idemRef.current : undefined, signal: controller.current.signal }));
    } catch (err) {
      if (err.name !== "AbortError") setError(`Could not reach ${base}. Check the API base URL and that the server allows this origin. (${err.message})`);
    } finally {
      setBusy(false);
    }
  }

  const curl = built ? toCurl({ method: built.method, url: built.url, body: parsed.body, idempotencyKey: preset.idempotent ? idemRef.current : undefined }) : "";
  const statusTone = result ? (result.status < 300 ? "text-emerald-300" : result.status < 500 ? "text-amber-200" : "text-red-300") : "";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Test mode" title="API tester" description="Send real requests to /api/v1 with your test key. Requests count towards that key's usage and rate limit. Nothing is stored by this page." />
      <Notice tone="warning" role="note">
        Keys typed here go straight from your browser to the API and are never saved. Publishable keys are made for browsers; use a secret key here only for quick tests and rotate it afterwards. Secret keys are accepted from Styllo's own pages only.
      </Notice>
      <form onSubmit={send} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <FormField label="API key" required hint={keyKind ? `Looks like a ${keyKind} test key.` : "pk_test_... or sk_test_..."}>
            <TextInput type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          </FormField>
          {publishable.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              Use a saved publishable key:
              {publishable.map((k) => (
                <MirrorButton key={k.id} variant="ghost" className="min-h-9 px-2.5 py-1.5 text-xs" onClick={() => setKey(k.key)}>
                  {k.name}
                </MirrorButton>
              ))}
            </div>
          )}
          <FormField label="API base URL">
            <TextInput type="url" value={base} onChange={(e) => setBase(e.target.value)} required />
          </FormField>
          <FormField label="Request">
            <SelectInput value={presetId} onChange={(e) => pick(e.target.value)}>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </SelectInput>
          </FormField>
          {(preset.params || []).map((name) => (
            <FormField key={name} label={name} required>
              <TextInput value={params[name] || ""} onChange={(e) => setParams({ ...params, [name]: e.target.value })} />
            </FormField>
          ))}
          {Object.keys(query).map((name) => (
            <FormField key={name} label={`Query: ${name}`}>
              <TextInput value={query[name]} onChange={(e) => setQuery({ ...query, [name]: e.target.value })} />
            </FormField>
          ))}
          {hasBody && (
            <FormField label="JSON body" error={parsed.error} hint={preset.idempotent ? `Sent with Idempotency-Key ${idemRef.current}, so repeating this request is safe.` : undefined}>
              <TextArea rows={10} spellCheck={false} className="font-mono text-xs" value={bodyText} onChange={(e) => setBodyText(e.target.value)} />
            </FormField>
          )}
          {error && <Notice tone="error" role="alert">{error}</Notice>}
          <div>
            <MirrorButton type="submit" variant="primary" disabled={busy}>
              {busy ? "Sending..." : "Send request"}
            </MirrorButton>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4" aria-live="polite">
          {built && <p className="break-all text-xs text-zinc-400"><span className="font-semibold text-zinc-200">{built.method}</span> {built.url}</p>}
          {result ? (
            <>
              <p className="text-sm">
                <span className={`font-bold ${statusTone}`}>HTTP {result.status}</span> <span className="text-zinc-400">in {result.ms} ms</span>
                {Object.entries(result.headers).map(([k, v]) => (
                  <span key={k} className="ml-3 text-xs text-zinc-400">{k}: {v}</span>
                ))}
              </p>
              <CodeBlock label="Response" code={result.json ? JSON.stringify(result.json, null, 2) : result.text || "(empty body)"} />
            </>
          ) : (
            <p className="text-sm text-zinc-500">The response appears here.</p>
          )}
          {curl && <CodeBlock label="Same request in curl (key replaced by $STYLLO_KEY)" code={curl} />}
        </div>
      </form>
    </div>
  );
}
