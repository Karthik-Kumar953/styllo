import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge } from "../platform/ui/index.jsx";

export const DEV_BASE = "/developers";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

export function CopyButton({ text, label = "Copy", className = "" }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      setDone(false);
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.09] ${FOCUS} ${className}`}
    >
      {done ? <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      <span aria-live="polite">{done ? "Copied" : label}</span>
    </button>
  );
}

export function CodeBlock({ code, label, language }) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{label || language || "code"}</span>
        <CopyButton text={code} />
      </div>
      {/* Focusable so keyboard users can scroll long lines. */}
      <pre tabIndex={0} aria-label={label ? `${label} code sample` : "Code sample"} className={`max-h-96 overflow-auto p-3 font-mono text-xs leading-relaxed text-zinc-200 ${FOCUS}`}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const STATUS_TONE = { active: "success", revoked: "danger", disabled: "neutral", delivered: "success", pending: "warning", failed: "danger" };
export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status] || "neutral"}>{status}</Badge>;

export function formatWhen(value) {
  if (!value) return "-";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
