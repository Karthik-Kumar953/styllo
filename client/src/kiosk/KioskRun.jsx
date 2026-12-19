import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Heart, LogOut, Maximize, Minimize, ScanLine, ShoppingBag, Shield } from "lucide-react";
import { ErrorState } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { setToken } from "../platform/session.js";
import { clearDevice, getDevice, onDeviceChange } from "./kioskDevice.js";
import { kioskApi } from "./kioskApi.js";
import { dispatchKiosk, useKiosk } from "./kioskStore.js";
import { useFullscreen } from "./useFullscreen.js";
import Attract from "./Attract.jsx";
import BrowseScreen from "./BrowseScreen.jsx";
import ScanScreen from "./ScanScreen.jsx";
import ShortlistScreen, { useRequestPolling } from "./ShortlistScreen.jsx";
import CompareScreen from "./CompareScreen.jsx";
import ProductSheet from "./ProductSheet.jsx";
import HandoffSheet from "./HandoffSheet.jsx";
import KioskIdleWarning from "./IdleWarning.jsx";
import StaffExit from "./StaffExit.jsx";
import { BigButton, FOCUS, noticeText } from "./ui.jsx";
import { KIOSK_BASE } from "./constants.js";

const useDevice = () => useSyncExternalStore(onDeviceChange, getDevice, getDevice);

function NotPaired() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-4 px-6 text-center">
      <Shield className="h-10 w-10 text-primary-300" aria-hidden="true" />
      <h1 className="font-display text-2xl font-bold text-white">This screen isn't set up as a kiosk</h1>
      <p className="text-zinc-300">A staff member needs to sign in and start the kiosk for this store. The kiosk session may also have ended or expired.</p>
      <Link to={KIOSK_BASE} className={`inline-flex min-h-14 items-center rounded-xl bg-primary-600 px-6 font-semibold text-white ${FOCUS}`}>
        Staff set-up
      </Link>
    </main>
  );
}

const TABS = [
  { id: "browse", label: "Browse", icon: ShoppingBag },
  { id: "scan", label: "Scan a tag", icon: ScanLine },
  { id: "shortlist", label: "Shortlist", icon: Heart },
];

export default function KioskRun() {
  const device = useDevice();
  if (!device) return <NotPaired />;
  return <Paired device={device} />;
}

function Paired({ device }) {
  const [session] = useKiosk();
  const navigate = useNavigate();
  const fs = useFullscreen();
  const ctxQ = useApi((signal) => kioskApi.context(signal), []);
  const [detail, setDetail] = useState(null); // { productId, variantId }
  const [sharing, setSharing] = useState(false);
  const [staffExit, setStaffExit] = useState(false);
  const mainRef = useRef(null);

  useRequestPolling(session);

  // The device must hold only the store-scoped kiosk token: drop any staff sign-in left from set-up.
  useEffect(() => {
    setToken(null);
  }, []);

  // Close sheets whenever the shopper session is wiped.
  useEffect(() => {
    setDetail(null);
    setSharing(false);
    setStaffExit(false);
  }, [session.sessionId]);

  // Move focus to the page when the screen changes (keyboard / screen-reader users).
  useEffect(() => {
    if (session.phase === "active") mainRef.current?.focus();
  }, [session.screen, session.phase]);

  if (ctxQ.error && ctxQ.error.status !== 401) {
    return (
      <main className="mx-auto max-w-lg px-6 py-16">
        <ErrorState error={ctxQ.error} onRetry={ctxQ.reload} title="Can't reach the store" />
      </main>
    );
  }
  const storeName = ctxQ.data?.storeName || device.storeName || "";

  if (session.phase === "attract") {
    return (
      <Attract
        storeName={storeName}
        notice={session.notice}
        fullscreenSupported={fs.supported}
        onStart={() => {
          fs.request(); // inside the tap, so the browser allows it
          dispatchKiosk({ type: "BEGIN" });
        }}
      />
    );
  }

  const open = (productId, variantId) => setDetail({ productId, variantId });

  // Runs only after the server accepted the staff PIN or sign-in and ended this kiosk.
  async function staffEnd() {
    setStaffExit(false);
    dispatchKiosk({ type: "END" });
    clearDevice();
    await fs.exit();
    navigate(KIOSK_BASE, { replace: true });
  }

  return (
    <div className="flex min-h-dvh flex-col bg-surface-950 text-zinc-200">
      <a href="#kiosk-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-surface-950/90 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <p className="font-display text-xl font-extrabold tracking-tight">
            <span className="gradient-text">Styllo</span>
            {storeName && <span className="ml-3 text-base font-medium text-zinc-400">{storeName}</span>}
          </p>
          <nav aria-label="Kiosk sections" className="order-3 flex w-full gap-2 sm:order-none sm:w-auto sm:flex-1 sm:justify-center">
            {TABS.map(({ id, label, icon: Icon }) => {
              const active = session.screen === id || (id === "shortlist" && session.screen === "compare");
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => dispatchKiosk({ type: "GO", screen: id })}
                  className={`flex min-h-14 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold sm:flex-none ${FOCUS} ${
                    active ? "bg-primary-600/30 text-white ring-1 ring-primary-400/50" : "text-zinc-300 hover:bg-white/[0.06]"
                  }`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {label}
                  {id === "shortlist" && <span className="rounded-full bg-white/10 px-2 text-sm tabular-nums">{session.shortlist.length}</span>}
                </button>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {fs.supported && (
              <button type="button" onClick={fs.toggle} aria-pressed={fs.active} aria-label={fs.active ? "Leave full screen" : "Go full screen"} className={`flex h-14 w-14 cursor-pointer items-center justify-center rounded-xl text-zinc-300 hover:bg-white/[0.06] ${FOCUS}`}>
                {fs.active ? <Minimize className="h-5 w-5" aria-hidden="true" /> : <Maximize className="h-5 w-5" aria-hidden="true" />}
              </button>
            )}
            <BigButton variant="danger" icon={LogOut} onClick={() => dispatchKiosk({ type: "END" })}>
              I'm done
            </BigButton>
          </div>
        </div>
      </header>

      <main id="kiosk-main" ref={mainRef} tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 outline-none">
        <div aria-live="polite" className="mb-4">
          {session.notice && (
            <Notice tone="warning" role="status">
              <span className="flex items-center justify-between gap-3">
                {noticeText(session.notice)}
                <button type="button" onClick={() => dispatchKiosk({ type: "NOTICE_CLEAR" })} className={`min-h-11 cursor-pointer rounded-lg px-3 text-sm font-semibold text-white underline ${FOCUS}`}>
                  OK
                </button>
              </span>
            </Notice>
          )}
        </div>
        {session.screen === "browse" && <BrowseScreen session={session} onOpen={open} />}
        {session.screen === "scan" && <ScanScreen session={session} onOpen={open} />}
        {session.screen === "shortlist" && <ShortlistScreen session={session} onOpen={open} onShare={() => setSharing(true)} onCompare={() => dispatchKiosk({ type: "GO", screen: "compare" })} />}
        {session.screen === "compare" && <CompareScreen session={session} onOpen={open} />}
      </main>

      <footer className="border-t border-white/[0.06] px-4 py-3 text-center text-xs text-zinc-500">
        Nothing here is saved. Your shortlist clears when you tap "I'm done" or after a while without touching the screen.{" "}
        <button type="button" onClick={() => setStaffExit(true)} className={`min-h-11 cursor-pointer rounded px-2 text-zinc-500 underline hover:text-zinc-300 ${FOCUS}`}>
          Staff
        </button>
      </footer>

      {detail && <ProductSheet productId={detail.productId} highlightVariantId={detail.variantId} session={session} onClose={() => setDetail(null)} />}
      {sharing && <HandoffSheet session={session} onClose={() => setSharing(false)} />}
      {session.idle.state === "warning" && <KioskIdleWarning seconds={session.idle.seconds} onContinue={() => dispatchKiosk({ type: "ACTIVITY" })} onEnd={() => dispatchKiosk({ type: "END" })} />}
      <StaffExit open={staffExit} pinSet={Boolean(ctxQ.data?.exitPinSet)} onClose={() => setStaffExit(false)} onStopped={staffEnd} />
    </div>
  );
}
