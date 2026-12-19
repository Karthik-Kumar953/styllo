import { CloudOff, RefreshCw } from "lucide-react";
import { useOnlineStatus } from "./useOnlineStatus.js";
import { useUpdateAvailable } from "./useUpdateAvailable.js";
import { applyUpdate } from "./registerSW.js";
import { useBottomInset } from "./useBottomInset.js";

const WRAP =
  "pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 px-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]";
const CARD =
  "pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border border-white/10 bg-surface-900/95 px-4 py-3 text-sm text-zinc-200 shadow-xl backdrop-blur";

/**
 * Place once near the app root. Shows a polite status line while offline and,
 * when a new version is waiting, a "Reload" action. Renders nothing otherwise.
 */
export default function OfflineBanner() {
  const online = useOnlineStatus();
  const updateReady = useUpdateAvailable();
  // Sit above a docked bottom bar (mobile tab bar, kiosk footer); otherwise clear the safe area.
  const inset = useBottomInset();
  if (online && !updateReady) return null;

  return (
    <div
      className={WRAP}
      data-testid="offline-banner"
      style={{ paddingBottom: inset > 0 ? `${inset + 8}px` : "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      {!online && (
        <p className={CARD} role="status">
          <CloudOff className="h-4 w-4 shrink-0 text-accent-400" aria-hidden="true" />
          <span>You're offline. Styling, try-on and search need a connection and will work again when you reconnect.</span>
        </p>
      )}
      {updateReady && (
        <div className={CARD} role="status">
          <RefreshCw className="h-4 w-4 shrink-0 text-primary-300" aria-hidden="true" />
          <span>A new version of Styllo is ready.</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="min-h-11 cursor-pointer rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
          >
            Reload
          </button>
        </div>
      )}
    </div>
  );
}

export { OfflineBanner };
