import { useState } from "react";
import { Download, ShieldCheck, Trash2 } from "lucide-react";
import { Button, ConfirmDialog, PageHeader } from "../platform/ui/index.jsx";
import { Notice } from "../mirror/ui.jsx";
import { wardrobeApi } from "./api.js";
import { exportFileName } from "./wardrobeMath.js";
import { useNavigate } from "react-router-dom";
import { BASE } from "./constants.js";

export default function Privacy() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [confirm, setConfirm] = useState(false);

  async function exportJson() {
    setBusy(true);
    setMsg(null);
    try {
      const data = await wardrobeApi.exportAll();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = exportFileName();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg({ tone: "success", text: `Exported ${data.items.length} items, ${data.collections.length} collections and ${data.outfits.length} outfits.` });
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function deleteAll() {
    setBusy(true);
    try {
      const r = await wardrobeApi.deleteAll();
      setConfirm(false);
      setMsg({ tone: "success", text: `Deleted ${r.deleted.items} items, ${r.deleted.collections} collections, ${r.deleted.outfits} outfits and ${r.deleted.plans} planned weeks.` });
      setTimeout(() => navigate(BASE), 1500);
    } catch (err) {
      setConfirm(false);
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <PageHeader eyebrow="Digital wardrobe" title="Your data" description="Your wardrobe belongs to you." />
      <Notice tone="info" icon={ShieldCheck}>
        Items, photos, outfits and plans are stored against your account only and are never shown to other users. Photos are resized and stripped of location and camera data before upload.
        Colour, pattern and type suggestions run on your device. No weather or other outside services are called.
      </Notice>
      {msg && <Notice tone={msg.tone} role="status">{msg.text}</Notice>}
      <div className="glass flex flex-col gap-3 rounded-2xl p-5">
        <h2 className="font-display text-lg font-semibold text-white">Download everything</h2>
        <p className="text-sm text-zinc-400">A JSON file with all your items (including photos), collections, outfits, wear history and plans.</p>
        <div><Button icon={Download} onClick={exportJson} disabled={busy}>Export my wardrobe (JSON)</Button></div>
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-red-500/25 bg-red-500/[0.05] p-5">
        <h2 className="font-display text-lg font-semibold text-white">Delete everything</h2>
        <p className="text-sm text-zinc-300">Permanently removes every wardrobe item, photo, collection, outfit and plan. This can't be undone, so export first if you want a copy.</p>
        <div><Button variant="danger" icon={Trash2} onClick={() => setConfirm(true)} disabled={busy}>Delete my wardrobe</Button></div>
      </div>
      <ConfirmDialog open={confirm} title="Delete your whole wardrobe?" message="All items, photos, collections, outfits and planned weeks will be permanently deleted. This can't be undone." confirmLabel="Delete everything" danger busy={busy} onCancel={() => setConfirm(false)} onConfirm={deleteAll} />
    </div>
  );
}
