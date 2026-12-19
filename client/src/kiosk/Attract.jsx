import { ShieldCheck, Sparkles } from "lucide-react";
import { BigButton, noticeText } from "./ui.jsx";
import { IDLE_MS } from "./constants.js";

export default function Attract({ storeName, notice, onStart, fullscreenSupported }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 px-6 text-center">
      <p className="font-display text-xl font-extrabold tracking-tight">
        <span className="gradient-text">Styllo</span>
      </p>
      <div className="flex max-w-2xl flex-col items-center gap-4">
        <h1 className="font-display text-4xl font-bold leading-tight text-white sm:text-6xl">Find it. Try it. Take it home.</h1>
        <p className="max-w-xl text-lg text-zinc-300">
          Browse what {storeName ? `${storeName} has` : "this store has"} in stock right now, scan a tag, shortlist up to 8 pieces and ask for a trial room.
        </p>
      </div>
      {notice && (
        <p role="status" className="max-w-xl rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-zinc-200">
          {noticeText(notice)}
        </p>
      )}
      <BigButton variant="primary" icon={Sparkles} onClick={onStart} className="min-h-16 px-10 text-xl" autoFocus>
        Touch to start
      </BigButton>
      <p className="flex max-w-xl items-start gap-2 text-left text-sm text-zinc-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
        <span>
          No account needed and nothing is saved. Your shortlist, scans and any photos are cleared when you finish, or after {Math.round(IDLE_MS / 1000)} seconds without
          touching the screen.{fullscreenSupported ? " Touching start also switches this screen to full screen." : ""}
        </span>
      </p>
    </main>
  );
}
