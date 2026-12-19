import { useCallback, useRef, useState } from "react";
import { Camera, CameraOff, Keyboard, ScanLine } from "lucide-react";
import { ErrorState } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { kioskApi } from "./kioskApi.js";
import { dispatchKiosk } from "./kioskStore.js";
import { normalizeScan } from "./kioskSession.js";
import { useBarcodeScanner } from "./useBarcodeScanner.js";
import { ProductTile } from "./BrowseScreen.jsx";
import { BigButton } from "./ui.jsx";

/**
 * Scan a shelf tag (QR or barcode) with the camera, or type the SKU. The camera
 * starts only on the "Start camera" tap and stops when you leave this screen.
 */
export default function ScanScreen({ session, onOpen }) {
  const [manual, setManual] = useState("");
  const [result, setResult] = useState(null); // { product, matchedVariantId }
  const [state, setState] = useState({ busy: false, error: null });
  const reqRef = useRef(0);

  const lookup = useCallback(async (raw) => {
    const code = normalizeScan(raw);
    if (!code) return;
    const n = ++reqRef.current;
    setState({ busy: true, error: null });
    try {
      const r = await kioskApi.lookup(code);
      if (n !== reqRef.current) return;
      setResult(r);
      dispatchKiosk({ type: "SCAN_RECORD", code, ok: true });
      setState({ busy: false, error: null });
    } catch (err) {
      if (n !== reqRef.current) return;
      setResult(null);
      dispatchKiosk({ type: "SCAN_RECORD", code, ok: false });
      setState({ busy: false, error: err });
    }
  }, []);

  const scanner = useBarcodeScanner({
    onCode: (raw) => {
      dispatchKiosk({ type: "ACTIVITY" }); // holding a tag up to the camera counts as being here
      lookup(raw);
    },
  });

  return (
    <section aria-label="Scan a tag" className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <div className="glass relative aspect-[4/3] overflow-hidden rounded-2xl bg-black">
          <video ref={scanner.videoRef} className={`h-full w-full object-cover ${scanner.status === "scanning" ? "" : "hidden"}`} muted playsInline aria-label="Camera view for scanning a tag" />
          {scanner.status !== "scanning" && (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-zinc-400">
              {scanner.supported ? <Camera className="h-10 w-10" aria-hidden="true" /> : <CameraOff className="h-10 w-10" aria-hidden="true" />}
              <p className="text-base">
                {scanner.supported
                  ? "Point a shelf tag or hang-tag QR code at the camera. The camera only turns on when you tap below."
                  : "This screen can't scan with its camera. Type the code printed under the barcode instead."}
              </p>
            </div>
          )}
          {scanner.status === "scanning" && <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-primary-300/70" aria-hidden="true" />}
        </div>
        {scanner.supported && (
          <BigButton variant={scanner.status === "scanning" ? "secondary" : "primary"} icon={ScanLine} disabled={scanner.status === "starting"} onClick={() => (scanner.status === "scanning" ? scanner.stop() : scanner.start())}>
            {scanner.status === "starting" ? "Starting camera…" : scanner.status === "scanning" ? "Stop camera" : "Start camera"}
          </BigButton>
        )}
        {scanner.status === "denied" && <Notice tone="warning" role="status">Camera access was declined. You can type the code instead.</Notice>}
        {scanner.status === "error" && <Notice tone="warning" role="status">The camera couldn't start. You can type the code instead.</Notice>}
        <p className="text-xs text-zinc-500">Frames are read on this screen only. Nothing is recorded or sent.</p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            lookup(manual);
          }}
          className="flex flex-col gap-2"
        >
          <label htmlFor="kiosk-sku" className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
            <Keyboard className="h-4 w-4" aria-hidden="true" /> Type the SKU instead
          </label>
          <div className="flex gap-2">
            <input
              id="kiosk-sku"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              placeholder="e.g. SHIRT-0042-M"
              className="min-h-14 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-lg text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-primary-400/60 focus-visible:outline-2 focus-visible:outline-primary-300"
            />
            <BigButton type="submit" variant="secondary" disabled={state.busy || !normalizeScan(manual)}>
              Look up
            </BigButton>
          </div>
        </form>
      </div>

      <div className="flex flex-col gap-3" aria-live="polite">
        {state.busy && <p role="status" className="text-zinc-300">Looking that up…</p>}
        {state.error && !state.busy && (
          state.error.status === 404 || state.error.status === 400 ? (
            <Notice tone="warning" role="status">
              {state.error.status === 404 ? "That item isn't stocked at this store. Check the code, or browse the catalogue." : state.error.message}
            </Notice>
          ) : (
            <ErrorState error={state.error} onRetry={() => manual && lookup(manual)} title="Couldn't look that up" />
          )
        )}
        {result && !state.busy && (
          <div className="max-w-xs">
            <p className="mb-2 text-sm font-semibold text-emerald-300">Found at this store</p>
            <ProductTile product={result.product} session={session} onOpen={(id) => onOpen(id, result.matchedVariantId)} />
          </div>
        )}
        {!result && !state.error && !state.busy && <p className="text-zinc-400">Scan results appear here.</p>}
        {session.scans.length > 0 && (
          <div className="mt-2">
            <h3 className="text-sm font-semibold text-zinc-300">This session's scans</h3>
            <ul className="mt-1 flex flex-wrap gap-2">
              {session.scans.slice(0, 6).map((s) => (
                <li key={s.code}>
                  <button type="button" onClick={() => lookup(s.code)} className={`min-h-11 cursor-pointer rounded-lg border px-3 font-mono text-xs ${s.ok ? "border-white/15 text-zinc-300" : "border-red-500/30 text-red-300"}`}>
                    {s.code.length > 28 ? `${s.code.slice(0, 26)}…` : s.code}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
