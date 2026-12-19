import { useCallback, useEffect, useRef, useState } from "react";
import { updateReport } from "./report.js";

/**
 * Fidelity state for the look on screen. The heavy modules (pose use, face
 * model, canvas work) are imported only when the shopper presses a button.
 *
 * Persistence: when MirrorFlow provides lookAdjust / lookRevert / lookInspect
 * (reducer actions LOOK_ADJUST / LOOK_REVERT / LOOK_INSPECT) results live in
 * the Mirror session state and vanish with it. Until it does, they're kept
 * in this component only, so the feature works but isn't remembered when the
 * result screen closes.
 */
export function useFidelity({ look, personBlob, personCurrent, actions }) {
  const [local, setLocal] = useState({}); // per-look fallback: { adjustedBlob, adjustReport, inspection }
  const [crops, setCrops] = useState({}); // per-look inspection crops (blobs, never stored in the reducer)
  const [busy, setBusy] = useState(null); // "check" | "face" | null
  const [notice, setNotice] = useState(null); // { tone, text }
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      import("./faceLandmarker.js").then((m) => m.releaseFaceLandmarker());
    };
  }, []);

  const persisted = Boolean(actions.lookInspect && actions.lookAdjust && actions.lookRevert);
  const id = look?.id;
  const view = persisted ? {} : local[id] || {};
  const adjustedBlob = persisted ? look?.adjustedBlob || null : view.adjustedBlob || null;
  const inspection = (persisted ? look?.inspection : view.inspection) || { verdict: null, check: null };

  const patchLocal = useCallback((lookId, patch) => setLocal((m) => ({ ...m, [lookId]: { ...m[lookId], ...patch } })), []);

  const saveCheck = useCallback(
    (lookId, check, verdict) => {
      if (persisted) actions.lookInspect(lookId, verdict === undefined ? { check } : { check, verdict });
      else patchLocal(lookId, { inspection: { ...inspection, check, ...(verdict === undefined ? {} : { verdict }) } });
    },
    [persisted, actions, patchLocal, inspection],
  );

  const runCheck = useCallback(async () => {
    if (!look || busy) return;
    setBusy("check");
    setNotice(null);
    try {
      const { runFidelityCheck } = await import("./fidelityCheck.js");
      const { report, crops: c } = await runFidelityCheck({ look });
      if (!alive.current) return;
      setCrops((m) => ({ ...m, [look.id]: c }));
      saveCheck(look.id, updateReport(report, { userVerdict: inspection.verdict }));
      actions.announce?.("Fidelity check finished.");
    } catch {
      if (alive.current) setNotice({ tone: "error", text: "The fidelity check couldn't run on this device." });
    } finally {
      if (alive.current) setBusy(null);
    }
  }, [look, busy, saveCheck, inspection.verdict, actions]);

  const restoreFace = useCallback(async () => {
    if (!look || busy || !personBlob || !personCurrent) return;
    setBusy("face");
    setNotice(null);
    try {
      const { runFaceRestore } = await import("./fidelityCheck.js");
      const res = await runFaceRestore({ look, personBlob });
      if (!alive.current) return;
      const base = inspection.check || updateReport(null, { lookId: look.id, model: look.model });
      const report = updateReport(base, {
        face: { status: res.status, code: res.code, reason: res.reason, residual: res.residual, scale: res.scale, rotationDeg: res.rotationDeg },
        timings: res.timings,
      });
      if (res.status === "restored") {
        if (persisted) {
          actions.lookAdjust(look.id, res.adjustedBlob, report);
          actions.lookInspect(look.id, { check: report });
        } else {
          patchLocal(look.id, { adjustedBlob: res.adjustedBlob, adjustReport: report, inspection: { ...inspection, check: report } });
        }
        setNotice({ tone: "success", text: "Face detail restored on a copy. Your generated image is unchanged, and you can revert at any time." });
        actions.announce?.("Face detail restored on a copy.");
      } else {
        saveCheck(look.id, report);
        setNotice({
          tone: "warning",
          text: res.status === "rejected" ? `Not applied: ${res.reason}` : res.reason || "Face detail restore isn't available here.",
        });
      }
    } finally {
      if (alive.current) setBusy(null);
    }
  }, [look, busy, personBlob, personCurrent, inspection, persisted, actions, patchLocal, saveCheck]);

  const revert = useCallback(() => {
    if (!look) return;
    if (persisted) actions.lookRevert(look.id);
    else patchLocal(look.id, { adjustedBlob: null, adjustReport: null });
    setNotice({ tone: "info", text: "Reverted to the original generated image." });
    actions.announce?.("Reverted to the original generated image.");
  }, [look, persisted, actions, patchLocal]);

  const setVerdict = useCallback(
    (verdict) => {
      if (!look) return;
      const next = inspection.verdict === verdict ? null : verdict;
      const check = inspection.check ? updateReport(inspection.check, { userVerdict: next }) : null;
      if (persisted) actions.lookInspect(look.id, check ? { verdict: next, check } : { verdict: next });
      else patchLocal(look.id, { inspection: { ...inspection, verdict: next, ...(check ? { check } : {}) } });
    },
    [look, inspection, persisted, actions, patchLocal],
  );

  return {
    busy,
    notice,
    adjustedBlob,
    inspection,
    crops: crops[id] || null,
    runCheck,
    restoreFace,
    revert,
    setVerdict,
    /** Reports for every look that has one (persisted, or local while not persisted). */
    collectReports: (looks) =>
      looks
        .map((l) => (persisted ? l.inspection?.check : local[l.id]?.inspection?.check))
        .filter(Boolean),
  };
}
