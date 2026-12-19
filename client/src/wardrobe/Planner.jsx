import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, ErrorState, FormField, PageHeader, SelectInput, SkeletonRows, TextInput } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { useApi } from "../platform/useApi.js";
import { wardrobeApi } from "./api.js";
import { FOCUS } from "./common.jsx";
import { addDays, dayLabel, mondayOf, todayIso } from "./wardrobeMath.js";

export default function Planner() {
  const [week, setWeek] = useState(mondayOf(todayIso()));
  const plan = useApi((signal) => wardrobeApi.planner(week, signal), [week]);
  const outfits = useApi((signal) => wardrobeApi.outfits(signal), []);
  const [days, setDays] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (plan.data) setDays(Object.fromEntries(Object.entries(plan.data.days).filter(([, v]) => v).map(([d, v]) => [d, { outfitId: v.outfitId || "", note: v.note || "" }])));
  }, [plan.data]);

  const setDay = (d, patch) => setDays((s) => ({ ...s, [d]: { outfitId: "", note: "", ...s[d], ...patch } }));

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const body = {};
      for (const [d, v] of Object.entries(days)) body[d] = v.outfitId || v.note ? { outfitId: v.outfitId || undefined, note: v.note } : null;
      await wardrobeApi.savePlanner(week, body);
      setMsg({ tone: "success", text: "Week saved." });
      plan.reload();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const list = outfits.data?.items || [];
  const nav = `flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-300 hover:bg-white/[0.07] ${FOCUS}`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="Digital wardrobe" title="Weekly planner" description="Plan which saved outfit you'll wear each day. Planning doesn't count as wearing: log it from Outfits when you do." />
      <div className="flex items-center justify-between gap-2">
        <button type="button" className={nav} aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
        <p className="text-sm font-semibold text-white" aria-live="polite">Week of {dayLabel(week)}</p>
        <button type="button" className={nav} aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      {list.length === 0 && !outfits.loading && <Notice tone="info">You have no saved outfits yet. Save one in Outfits to plan with it; you can still add notes.</Notice>}
      {plan.loading && !plan.data ? <SkeletonRows rows={7} label="Loading the week" /> : plan.error ? <ErrorState error={plan.error} onRetry={plan.reload} /> : (
        <ul className="flex flex-col gap-2">
          {plan.data.dates.map((d) => (
            <li key={d} className={`glass grid gap-2 rounded-2xl p-3 sm:grid-cols-[110px_1fr_1fr] sm:items-end ${d === todayIso() ? "ring-1 ring-primary-400/50" : ""}`}>
              <p className="text-sm font-semibold text-zinc-200">{dayLabel(d)}{d === todayIso() && <span className="ml-1 text-[11px] text-primary-300">today</span>}</p>
              <FormField label="Outfit">
                <SelectInput value={days[d]?.outfitId || ""} onChange={(e) => setDay(d, { outfitId: e.target.value })}>
                  <option value="">Nothing planned</option>
                  {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </SelectInput>
              </FormField>
              <FormField label="Note">
                <TextInput value={days[d]?.note || ""} maxLength={200} onChange={(e) => setDay(d, { note: e.target.value })} placeholder="Optional" />
              </FormField>
            </li>
          ))}
        </ul>
      )}
      {msg && <Notice tone={msg.tone} role="status">{msg.text}</Notice>}
      <div><Button variant="primary" onClick={save} disabled={busy || !plan.data}>{busy ? "Saving…" : "Save week"}</Button></div>
    </div>
  );
}
