import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, X } from "lucide-react";
import { canPromptInstall, isStandalone, promptInstall, subscribeInstall } from "./installState.js";

const DISMISS_KEY = "styllo.install.dismissedAt";
const DISMISS_DAYS = 14;

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Boolean(at) && Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/**
 * Optional "Install Styllo" card. Appears only when the browser offers
 * installation (beforeinstallprompt) and the user hasn't dismissed it or
 * installed already. The native prompt opens only from the button click.
 */
export default function InstallPrompt({ className = "" }) {
  const available = useSyncExternalStore(subscribeInstall, canPromptInstall, () => false);
  const [hidden, setHidden] = useState(() => isStandalone() || recentlyDismissed());

  useEffect(() => {
    if (!available) return;
    setHidden(isStandalone() || recentlyDismissed());
  }, [available]);

  if (!available || hidden) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* storage unavailable: just hide for this visit */
    }
    setHidden(true);
  };

  const install = async () => {
    const outcome = await promptInstall();
    if (outcome === "dismissed") dismiss();
  };

  return (
    <div
      className={`flex items-center gap-3 rounded-2xl border border-white/10 bg-surface-900/90 px-4 py-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] text-sm text-zinc-200 ${className}`}
      role="region"
      aria-label="Install Styllo"
    >
      <Download className="h-4 w-4 shrink-0 text-primary-300" aria-hidden="true" />
      <span className="flex-1">Install Styllo for quicker access and a full-screen camera.</span>
      <button
        type="button"
        onClick={install}
        className="min-h-11 cursor-pointer rounded-xl bg-linear-to-r from-primary-600 to-rose-500 px-4 text-sm font-semibold text-white hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
      >
        Install
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install suggestion"
        className="grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
