import { Link } from "react-router-dom";
import { forwardRef } from "react";
import { SANDBOX_LABEL } from "./format.js";

/* Tenant-themed primitives. Colours come only from the --sf-* variables set on the storefront root. */

const BASE =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50";

const variantStyle = (variant) =>
  variant === "primary"
    ? { background: "var(--sf-primary)", color: "var(--sf-on-primary)", border: "1px solid var(--sf-primary)" }
    : variant === "accent"
      ? { background: "var(--sf-accent)", color: "var(--sf-on-accent)", border: "1px solid var(--sf-accent)" }
      : { background: "transparent", color: "var(--sf-text)", border: "1px solid color-mix(in srgb, var(--sf-text) 35%, transparent)" };

export const SfButton = forwardRef(function SfButton({ variant = "primary", className = "", type = "button", style, ...props }, ref) {
  return <button ref={ref} type={type} className={`${BASE} hover:brightness-95 ${className}`} style={{ ...variantStyle(variant), ...style }} {...props} />;
});

export function SfLinkButton({ to, variant = "primary", className = "", style, children, ...props }) {
  return (
    <Link to={to} className={`${BASE} no-underline hover:brightness-95 ${className}`} style={{ ...variantStyle(variant), ...style }} {...props}>
      {children}
    </Link>
  );
}

export function SfCard({ children, className = "", as: Tag = "div", ...props }) {
  return (
    <Tag className={`rounded-xl p-4 ${className}`} style={{ background: "var(--sf-surface)", border: "1px solid color-mix(in srgb, var(--sf-text) 12%, transparent)" }} {...props}>
      {children}
    </Tag>
  );
}

export const sfInput =
  "w-full min-h-11 rounded-lg px-3 py-2 text-sm outline-none disabled:opacity-60";
export const sfInputStyle = { background: "var(--sf-bg)", color: "var(--sf-text)", border: "1px solid color-mix(in srgb, var(--sf-text) 40%, transparent)" };

export function SfField({ label, hint, error, children, className = "" }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-sm font-medium ${className}`}>
      {label}
      {children}
      {hint && <span className="text-xs font-normal opacity-75">{hint}</span>}
      {error && (
        <span role="alert" className="text-xs font-semibold" style={{ color: "#b91c1c" }}>
          {error}
        </span>
      )}
    </label>
  );
}

export function SfInput({ className = "", ...props }) {
  return <input className={`${sfInput} ${className}`} style={sfInputStyle} {...props} />;
}
export function SfSelect({ className = "", children, ...props }) {
  return (
    <select className={`${sfInput} ${className}`} style={sfInputStyle} {...props}>
      {children}
    </select>
  );
}

export function SfNotice({ tone = "info", children, role }) {
  const colors = { info: "#1e3a8a", warning: "#78350f", error: "#7f1d1d", success: "#14532d" };
  const bgs = { info: "#dbeafe", warning: "#fef3c7", error: "#fee2e2", success: "#dcfce7" };
  return (
    <div role={role} className="rounded-lg px-3 py-2.5 text-sm" style={{ background: bgs[tone], color: colors[tone], border: `1px solid ${colors[tone]}33` }}>
      {children}
    </div>
  );
}

/** Shown on every storefront page: nothing here takes real money. */
export function SandboxBanner() {
  return (
    <div role="note" className="px-3 py-1.5 text-center text-xs font-bold tracking-wide" style={{ background: "#fef3c7", color: "#78350f", borderBottom: "1px solid #b45309" }}>
      {SANDBOX_LABEL}
    </div>
  );
}

export function Spinner({ label = "Loading" }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm opacity-80">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" aria-hidden="true" />
      {label}…
    </div>
  );
}
