/**
 * Browser orchestration for M1e. Two independent, on-demand operations:
 *
 *  - runFidelityCheck: shirt colour (CIEDE2000) and pattern heuristic, using
 *    the shared pose model to find the shirt in the generated image.
 *  - runFaceRestore: experimental, conservative face detail restore with the
 *    face landmarker. Refuses rather than guesses.
 *
 * Nothing leaves the device and nothing is sent to the generator.
 */
import { loadPose } from "../auto/autoEngine.js";
import { torsoRect } from "../auto/frameGeometry.js";
import { ciede2000, deltaEBand } from "./color.js";
import { dominantLab } from "./dominantColor.js";
import { comparePatterns } from "./pattern.js";
import { innerTorsoRect } from "./torso.js";
import { buildFidelityReport } from "./report.js";
import { planFaceRestore } from "./facePlan.js";
import { toCanvasMatrix } from "./similarity.js";
import { featherMask, intersectMask, rasterizePolygon } from "./mask.js";
import { blendFace } from "./faceBlend.js";
import { blobToCanvas, canvasToJpeg, cropCanvas, freeCanvas, now, readPixels, toGray } from "./canvasOps.js";
import { loadFaceLandmarker } from "./faceLandmarker.js";

const POSE_MAX_EDGE = 1600;
const CROP_MAX_EDGE = 768;
const REF_CENTRE = 0.7; // central part of the shirt photo (the held shirt, not the room)

const centreSquare = (canvas, fraction = 1) => {
  const side = Math.min(canvas.width, canvas.height) * fraction;
  return cropCanvas(canvas, { x: (canvas.width - side) / 2, y: (canvas.height - side) / 2, w: side, h: side }, 256);
};
const message = (err, fallback) => (err && typeof err.message === "string" && err.name === "AutoUnavailableError" ? err.message : fallback);

/** @returns {Promise<{ report: object, crops: { garment: Blob|null, generated: Blob|null } }>} */
export async function runFidelityCheck({ look }) {
  const t0 = now();
  const timings = {};
  let gen = null;
  let ref = null;
  const colourOff = (reason) => ({ status: "unavailable", reason });
  let colour = colourOff("Not run.");
  let pattern = { status: "unavailable", reason: "Not run." };
  const crops = { garment: null, generated: null };
  try {
    gen = await blobToCanvas(look.blob, 2048);
    ref = await blobToCanvas(look.garmentBlob, 1024);

    // 1. Find the shirt in the generated image (shared pose model, IMAGE mode).
    const tPose = now();
    let located = null;
    let landmarks = null;
    try {
      const pose = await loadPose();
      const copy = cropCanvas(gen, { x: 0, y: 0, w: gen.width, h: gen.height }, POSE_MAX_EDGE);
      let poses;
      try {
        poses = await pose.detectStill(copy);
      } finally {
        freeCanvas(copy);
      }
      if (poses.length === 1) {
        landmarks = poses[0];
        located = innerTorsoRect(landmarks, gen.width, gen.height);
      } else {
        located = { ok: false, reason: poses.length === 0 ? "No person was found in the generated image." : "More than one person was found, so the shirt can't be located reliably." };
      }
    } catch (err) {
      located = { ok: false, reason: message(err, "The pose model couldn't run here.") };
    }
    timings.poseMs = now() - tPose;

    if (located.ok) {
      // Reference shirt colour (centre of the photo, ignoring a near-white backdrop)
      const tColour = now();
      const refSmall = cropCanvas(ref, { x: ref.width * 0.15, y: ref.height * 0.15, w: ref.width * REF_CENTRE, h: ref.height * REF_CENTRE }, 160);
      const torsoSmall = cropCanvas(gen, located.rect, 160);
      const refPx = readPixels(refSmall);
      const genPx = readPixels(torsoSmall);
      const refDom = dominantLab(refPx.data, { ignoreNearWhite: true, centerFraction: 0.8, width: refSmall.width, height: refSmall.height });
      const genDom = dominantLab(genPx.data);
      freeCanvas(refSmall);
      freeCanvas(torsoSmall);
      if (refDom && genDom) {
        const dE = ciede2000(refDom.lab, genDom.lab);
        colour = { status: "ok", deltaE: dE, band: deltaEBand(dE), referenceLab: refDom.lab, generatedLab: genDom.lab };
      } else {
        colour = colourOff("Not enough shirt pixels to measure a colour.");
      }
      timings.colourMs = now() - tColour;

      // Pattern heuristic on square centre patches of both
      const tPattern = now();
      const refSq = centreSquare(ref, REF_CENTRE);
      const genPatch = cropCanvas(gen, located.rect, 256);
      const genSq = centreSquare(genPatch);
      const result = comparePatterns(toGray(refSq, 64), toGray(genSq, 64));
      freeCanvas(refSq);
      freeCanvas(genPatch);
      freeCanvas(genSq);
      pattern = { status: "ok", verdict: result.verdict, summary: result.summary, orientationSimilarity: result.orientationSimilarity };
      timings.patternMs = now() - tPattern;

      // Larger crops for the shopper to inspect logos and embroidery
      const bigTorso = torsoRect(landmarks, gen.width, gen.height);
      const genCrop = cropCanvas(gen, bigTorso || located.rect, CROP_MAX_EDGE);
      const refCrop = cropCanvas(ref, { x: ref.width * 0.1, y: ref.height * 0.1, w: ref.width * 0.8, h: ref.height * 0.8 }, CROP_MAX_EDGE);
      crops.generated = await canvasToJpeg(genCrop);
      crops.garment = await canvasToJpeg(refCrop);
      freeCanvas(genCrop);
      freeCanvas(refCrop);
    } else {
      colour = colourOff(located.reason);
      pattern = { status: "unavailable", reason: located.reason };
    }
  } catch {
    colour = colourOff("The images couldn't be read for this check.");
    pattern = { status: "unavailable", reason: "The images couldn't be read for this check." };
  } finally {
    freeCanvas(gen);
    freeCanvas(ref);
  }
  timings.totalMs = now() - t0;
  const report = buildFidelityReport({ lookId: look.id, model: look.model, colour, pattern, timings });
  return { report, crops };
}

/**
 * @returns {Promise<{ status: "restored"|"rejected"|"unavailable", adjustedBlob?: Blob, code?: string, reason?: string,
 *                     residual?: number, scale?: number, rotationDeg?: number, timings: object }>}
 */
export async function runFaceRestore({ look, personBlob }) {
  const t0 = now();
  const timings = {};
  let orig = null;
  let gen = null;
  let warped = null;
  let out = null;
  const done = (res) => ({ ...res, timings: { ...timings, faceMs: now() - t0 } });
  try {
    const tModel = now();
    let landmarker;
    try {
      landmarker = await loadFaceLandmarker();
    } catch (err) {
      return done({ status: "unavailable", code: "model", reason: message(err, "The face model couldn't load here.") });
    }
    timings.faceModelMs = now() - tModel;

    orig = await blobToCanvas(personBlob, 1600);
    gen = await blobToCanvas(look.blob, 2048);
    const plan = planFaceRestore({
      orig: { faces: landmarker.detect(orig), width: orig.width, height: orig.height },
      gen: { faces: landmarker.detect(gen), width: gen.width, height: gen.height },
    });
    if (!plan.ok) {
      return done({ status: "rejected", code: plan.code, reason: plan.reason, residual: plan.residual, scale: plan.scale, rotationDeg: plan.rotationDeg });
    }

    // Warp the original photo into the generated image's pixel space.
    warped = document.createElement("canvas");
    warped.width = gen.width;
    warped.height = gen.height;
    const wctx = warped.getContext("2d", { willReadFrequently: true });
    wctx.imageSmoothingQuality = "high";
    wctx.setTransform(...toCanvasMatrix(plan.transform));
    wctx.drawImage(orig, 0, 0);
    wctx.setTransform(1, 0, 0, 1, 0, 0);
    const warpedPx = wctx.getImageData(0, 0, gen.width, gen.height);

    const xs = plan.polygon.map((p) => p[0]);
    const faceW = Math.max(...xs) - Math.min(...xs);
    const binary = rasterizePolygon(plan.polygon, gen.width, gen.height);
    const feather = featherMask(binary, gen.width, gen.height, Math.max(2, Math.round(faceW * 0.035)));
    const coverage = new Float32Array(binary.length);
    for (let p = 0; p < coverage.length; p++) coverage[p] = warpedPx.data[p * 4 + 3] / 255;
    const mask = intersectMask(feather, coverage);

    let faceArea = 0;
    let covered = 0;
    for (let p = 0; p < binary.length; p++) {
      if (binary[p]) {
        faceArea++;
        if (coverage[p] >= 0.98) covered++;
      }
    }
    if (!faceArea || covered / faceArea < 0.97) {
      return done({ status: "rejected", code: "coverage", reason: "Your original photo doesn't cover the whole face area after alignment.", residual: plan.residual, scale: plan.scale, rotationDeg: plan.rotationDeg });
    }

    const genPx = readPixels(gen);
    const blended = blendFace(genPx.data, warpedPx.data, mask);
    if (!blended) {
      return done({ status: "rejected", code: "no_face_area", reason: "The face area was too small to blend.", residual: plan.residual, scale: plan.scale, rotationDeg: plan.rotationDeg });
    }
    out = document.createElement("canvas");
    out.width = gen.width;
    out.height = gen.height;
    out.getContext("2d").putImageData(new ImageData(blended.pixels, gen.width, gen.height), 0, 0);
    const adjustedBlob = await canvasToJpeg(out, 0.93);
    return done({ status: "restored", adjustedBlob, residual: plan.residual, scale: plan.scale, rotationDeg: plan.rotationDeg });
  } catch {
    return done({ status: "unavailable", code: "error", reason: "Face detail couldn't be restored on this device." });
  } finally {
    [orig, gen, warped, out].forEach(freeCanvas);
  }
}
