import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { Modal } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { kioskApi } from "./kioskApi.js";
import { dispatchKiosk } from "./kioskStore.js";
import { BigButton } from "./ui.jsx";

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * Single-use QR for the shopper's phone. The code stands for product and size
 * ids only; the sheet says so. A new list or a new code replaces the old one,
 * and ending the session revokes it on the server.
 */
export default function HandoffSheet({ session, onClose }) {
  const [state, setState] = useState({ busy: false, error: null });
  const [now, setNow] = useState(Date.now());
  const handoff = session.handoff;

  const make = useCallback(async () => {
    setState({ busy: true, error: null });
    try {
      const r = await kioskApi.createHandoff(session.shortlist.map((i) => ({ productId: i.productId, variantId: i.variantId })));
      dispatchKiosk({ type: "HANDOFF_SET", handoff: { path: r.path, expiresAt: r.expiresAt, itemCount: r.itemCount } });
      setState({ busy: false, error: null });
    } catch (err) {
      setState({ busy: false, error: err });
    }
  }, [session.shortlist]);

  useEffect(() => {
    if (!handoff && !state.busy && !state.error && session.shortlist.length) make();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const secondsLeft = handoff ? Math.max(0, Math.ceil((new Date(handoff.expiresAt).getTime() - now) / 1000)) : 0;
  const expired = Boolean(handoff) && secondsLeft === 0;
  const url = handoff ? `${window.location.origin}${handoff.path}` : "";

  return (
    <Modal
      open
      onClose={onClose}
      title="Send your shortlist to your phone"
      size="md"
      footer={
        <>
          <BigButton variant="secondary" icon={RefreshCw} onClick={make} disabled={state.busy}>
            New code
          </BigButton>
          <BigButton variant="primary" onClick={onClose}>
            Done
          </BigButton>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4 text-center">
        {state.error && <Notice tone="error" role="alert">{state.error.message}</Notice>}
        {state.busy && !handoff && <p role="status" className="text-zinc-300">Making your code…</p>}
        {handoff && (
          <>
            <div className={`rounded-2xl bg-white p-4 ${expired ? "opacity-20" : ""}`}>
              <QRCodeSVG value={url} size={232} level="M" role="img" aria-label="QR code that opens your shortlist on your phone" />
            </div>
            <p role="timer" className="text-lg text-zinc-200">
              {expired ? "This code has expired. Make a new one." : <>Scan with your phone camera within <strong className="tabular-nums text-white">{fmt(secondsLeft)}</strong></>}
            </p>
          </>
        )}
        <div className="flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left text-sm text-zinc-300">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <p>
            <strong className="text-white">What is shared:</strong> only the item and size ids on your shortlist ({session.shortlist.length}), plus this store's name. No photos, no
            personal details and no session information. The code works once, for 10 minutes, and stops working if you end this session.
          </p>
        </div>
      </div>
    </Modal>
  );
}
