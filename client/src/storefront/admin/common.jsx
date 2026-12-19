import { useCallback, useState } from "react";
import { Notice } from "../../platform/ui/index.jsx";

export const ADMIN_BASE = "/merchant-store";

/** Run an async save, tracking busy / error / saved state for one card. */
export function useSave() {
  const [state, setState] = useState({ saving: false, error: null, saved: false });
  const save = useCallback(async (fn) => {
    setState({ saving: true, error: null, saved: false });
    try {
      const out = await fn();
      setState({ saving: false, error: null, saved: true });
      return out;
    } catch (err) {
      setState({ saving: false, error: err, saved: false });
      return undefined;
    }
  }, []);
  return { ...state, save, reset: () => setState({ saving: false, error: null, saved: false }) };
}

export function SaveStatus({ saved, error }) {
  if (error) {
    const problems = error.details?.problems;
    return (
      <Notice tone="error" role="alert">
        {error.message}
        {Array.isArray(problems) && problems.length > 0 && <ul className="mt-1 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      </Notice>
    );
  }
  return saved ? <Notice tone="success" role="status">Saved.</Notice> : null;
}

export function SandboxNote() {
  return <Notice tone="warning" role="note"><strong>Sandbox — no real payments.</strong> Orders, refunds, invoices and plan changes here are test records.</Notice>;
}
