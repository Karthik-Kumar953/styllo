import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import { Button, FormField, PanelCard, TextInput } from "../../platform/ui/index.jsx";
import { adminApi } from "../api.js";
import { checkTheme, DEFAULT_THEME, normalizeHex } from "../contrast.js";
import { themeVars } from "../theme.js";
import { SaveStatus, useSave } from "./common.jsx";

const FIELDS = [
  ["primary", "Primary (buttons)"],
  ["accent", "Accent"],
  ["background", "Page background"],
  ["surface", "Cards and panels"],
  ["text", "Text"],
];

/** Theme colours with the WCAG contrast check run live; saving is blocked while any check fails. */
export default function ThemeCard({ config, onSaved }) {
  const [theme, setTheme] = useState({ ...DEFAULT_THEME, ...config.theme });
  const { saving, error, saved, save } = useSave();
  const report = useMemo(() => checkTheme(theme), [theme]);
  const set = (k) => (e) => setTheme((t) => ({ ...t, [k]: e.target.value }));
  const dirty = JSON.stringify({ ...DEFAULT_THEME, ...config.theme }) !== JSON.stringify(theme);

  return (
    <PanelCard eyebrow="Branding" title="Theme colours">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save(async () => onSaved(await adminApi.update({ theme: Object.fromEntries(Object.entries(theme).map(([k, v]) => [k, normalizeHex(v) || v])) })));
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FIELDS.map(([k, label]) => (
            <FormField key={k} label={label} error={normalizeHex(theme[k]) ? undefined : "Use a hex colour like #1a2b3c."}>
              <div className="flex items-center gap-2">
                <input type="color" aria-label={`${label} colour picker`} value={normalizeHex(theme[k]) || "#000000"} onChange={set(k)} className="h-11 w-12 shrink-0 cursor-pointer rounded-lg border border-white/10 bg-transparent p-1" />
                <TextInput value={theme[k]} onChange={set(k)} spellCheck={false} maxLength={7} />
              </div>
            </FormField>
          ))}
        </div>
        <div className="rounded-xl p-4" style={{ ...themeVars(theme), border: "1px solid rgba(255,255,255,0.1)" }} aria-label="Theme preview">
          <p className="text-lg font-bold">Preview</p>
          <p className="mb-3 text-sm">Body text on the page background.</p>
          <span className="mr-2 inline-block rounded-lg px-3 py-2 text-sm font-semibold" style={{ background: "var(--sf-primary)", color: "var(--sf-on-primary)" }}>Primary button</span>
          <span className="inline-block rounded-lg px-3 py-2 text-sm font-semibold" style={{ background: "var(--sf-accent)", color: "var(--sf-on-accent)" }}>Accent</span>
          <div className="mt-3 rounded-lg p-3 text-sm" style={{ background: "var(--sf-surface)" }}>Text on a card surface.</div>
        </div>
        <table className="w-full text-sm" aria-label="Contrast checks">
          <thead><tr className="text-left text-xs uppercase tracking-wider text-zinc-500"><th className="py-1">Check</th><th>Ratio</th><th>Needs</th><th><span className="sr-only">Result</span></th></tr></thead>
          <tbody>
            {report.checks.map((c) => (
              <tr key={c.id} className="border-t border-white/[0.06]">
                <td className="py-1.5">{c.label}</td>
                <td className="tabular-nums">{c.ratio}:1</td>
                <td className="tabular-nums">{c.min}:1</td>
                <td>{c.pass ? <span className="inline-flex items-center gap-1 text-emerald-300"><Check className="h-4 w-4" aria-hidden="true" />Pass</span> : <span className="inline-flex items-center gap-1 text-red-300"><X className="h-4 w-4" aria-hidden="true" />Fail</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <SaveStatus saved={saved && !dirty} error={error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={saving || !dirty || !report.ok}>{saving ? "Saving…" : "Save theme"}</Button>
          <Button onClick={() => setTheme({ ...DEFAULT_THEME })} disabled={saving}>Reset to default</Button>
        </div>
        {!report.ok && !report.invalid && <p role="status" className="text-xs text-amber-200">Fix the failing checks to save: low-contrast colours are hard to read.</p>}
      </form>
    </PanelCard>
  );
}
