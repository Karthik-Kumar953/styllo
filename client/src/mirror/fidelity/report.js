/**
 * Fidelity benchmark report (pure). Built from a whitelist so it can never
 * carry pixels, blobs or landmark coordinates: numbers, short strings, enums.
 */
export const REPORT_VERSION = 1;
export const USER_VERDICTS = ["matches", "differs", "unsure"];

const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const str = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : null);
const lab3 = (v) => (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v.map((x) => round(x, 1)) : null);

export function buildFidelityReport({ lookId, model = null, colour = null, pattern = null, face = null, timings = {}, userVerdict = null }) {
  return {
    version: REPORT_VERSION,
    kind: "styllo-mirror-fidelity",
    lookId: str(lookId, 80),
    model: str(model, 80),
    colour: colour
      ? {
          status: colour.status === "ok" ? "ok" : "unavailable",
          reason: str(colour.reason),
          deltaE: round(colour.deltaE, 1),
          band: ["very_close", "noticeable", "different"].includes(colour.band) ? colour.band : null,
          referenceLab: lab3(colour.referenceLab),
          generatedLab: lab3(colour.generatedLab),
        }
      : { status: "not_run" },
    pattern: pattern
      ? {
          status: pattern.status === "ok" ? "ok" : "unavailable",
          reason: str(pattern.reason),
          label: "heuristic",
          verdict: ["both_plain", "similar", "different", "inconclusive"].includes(pattern.verdict) ? pattern.verdict : null,
          summary: str(pattern.summary),
          orientationSimilarity: round(pattern.orientationSimilarity, 2),
        }
      : { status: "not_run" },
    face: face
      ? {
          status: ["restored", "rejected", "unavailable"].includes(face.status) ? face.status : "not_run",
          code: str(face.code, 40),
          reason: str(face.reason),
          residual: round(face.residual, 3),
          scale: round(face.scale, 2),
          rotationDeg: round(face.rotationDeg, 1),
        }
      : { status: "not_run" },
    userVerdict: USER_VERDICTS.includes(userVerdict) ? userVerdict : null,
    timings: Object.fromEntries(
      ["poseMs", "colourMs", "patternMs", "faceModelMs", "faceMs", "totalMs"]
        .filter((k) => Number.isFinite(timings[k]))
        .map((k) => [k, Math.round(timings[k])]),
    ),
  };
}

/** One JSON document for a set of looks. */
export function exportReports(reports) {
  return JSON.stringify(
    {
      kind: "styllo-mirror-fidelity-export",
      version: REPORT_VERSION,
      note: "Heuristic, on-device checks. No images or landmarks are included.",
      looks: reports,
    },
    null,
    2,
  );
}

/** Merge a stored check with the user's latest region verdict. */
export function withVerdict(check, userVerdict) {
  return check ? { ...check, userVerdict: USER_VERDICTS.includes(userVerdict) ? userVerdict : null } : null;
}

/** Rebuild a stored report with changed parts (e.g. after a face restore attempt). */
export function updateReport(prev, patch = {}) {
  const keep = (part) => (part && part.status && part.status !== "not_run" ? part : null);
  return buildFidelityReport({
    lookId: prev?.lookId ?? patch.lookId,
    model: prev?.model ?? patch.model,
    colour: "colour" in patch ? patch.colour : keep(prev?.colour),
    pattern: "pattern" in patch ? patch.pattern : keep(prev?.pattern),
    face: "face" in patch ? patch.face : keep(prev?.face),
    userVerdict: "userVerdict" in patch ? patch.userVerdict : prev?.userVerdict,
    timings: { ...prev?.timings, ...patch.timings },
  });
}
