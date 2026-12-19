import { useState, useCallback } from "react";
import { detectFace, loadModels } from "../engine/faceDetection";
import { extractSkinPixelsFromLandmarks, extractSkinPixels, findDominantSkinColor } from "../engine/colorAnalysis";
import { classifySkinTone, getUndertone } from "../engine/skinClassifier";
import { calculateConfidence } from "../engine/confidenceScore";

const ERROR_MESSAGES = {
  NO_FACE_DETECTED: "No face detected. Please use a clear, well-lit photo of your face.",
  INSUFFICIENT_PIXELS: "Could not analyze enough skin area. Try a closer photo with better lighting.",
  COLOR_ANALYSIS_FAILED: "Color analysis failed. Please try a well-lit photo.",
  IMAGE_LOAD_FAILED: "Failed to load the image. Please try a different file.",
};

/** Loads a File into an <img>. Caller must call release() when done. */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.crossOrigin = "anonymous";
    const release = () => URL.revokeObjectURL(url);
    img.onload = () => resolve({ img, release });
    img.onerror = () => {
      release();
      reject(new Error("IMAGE_LOAD_FAILED"));
    };
    img.src = url;
  });
}

/**
 * Shared pipeline: face -> skin pixels -> dominant colour -> tone/undertone.
 * `source` is an <img> or <canvas>; `canvas` holds its pixels.
 */
async function runPipeline(source, canvas, setStage) {
  setStage("Loading AI models...");
  await loadModels();

  setStage("Detecting face...");
  const face = await detectFace(source);
  if (!face) throw new Error("NO_FACE_DETECTED");

  setStage("Analyzing skin tone...");
  const pixels = face.landmarks
    ? extractSkinPixelsFromLandmarks(canvas, face.landmarks).pixels
    : extractSkinPixels(canvas, face).pixels;
  if (pixels.length < 50) throw new Error("INSUFFICIENT_PIXELS");

  const dominant = findDominantSkinColor(pixels);
  if (!dominant) throw new Error("COLOR_ANALYSIS_FAILED");

  setStage("Classifying...");
  const skinTone = classifySkinTone(dominant.lab);
  // Undertone is an estimate from a/b only; the UI lets the user edit it.
  const undertone = getUndertone(dominant.lab);

  const faceCoverage = (face.width * face.height) / (canvas.width * canvas.height);
  // Heuristic detection-quality score (lighting/coverage based), NOT accuracy.
  const confidence = calculateConfidence(dominant, faceCoverage, pixels.length);

  return {
    skinTone,
    undertone,
    confidence,
    lab: dominant.lab,
    rgb: dominant.rgb,
    faceDetected: true,
    pixelCount: pixels.length,
    // face-api.js extras (estimates; gender guesses can be wrong)
    age: face.age || null,
    detectedGender: face.gender || null,
    genderProbability: face.genderProbability || null,
  };
}

export function useSkinToneDetection() {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [stage, setStage] = useState("");

  const run = useCallback(async (work) => {
    setIsAnalyzing(true);
    setError(null);
    setResult(null);
    try {
      const analysisResult = await work();
      setResult(analysisResult);
      return analysisResult;
    } catch (err) {
      setError(ERROR_MESSAGES[err.message] || ERROR_MESSAGES.COLOR_ANALYSIS_FAILED);
      throw err;
    } finally {
      setIsAnalyzing(false);
      setStage("");
    }
  }, []);

  /** Analyze from a File (uploaded photo or captured snapshot). */
  const analyze = useCallback(
    (imageFile) =>
      run(async () => {
        setStage("Loading image...");
        const { img, release } = await loadImage(imageFile);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          canvas.getContext("2d").drawImage(img, 0, 0);
          return await runPipeline(img, canvas, setStage);
        } finally {
          release();
        }
      }),
    [run]
  );

  /** Analyze directly from a canvas (for live capture — no file needed). */
  const analyzeFromCanvas = useCallback(
    (canvas) => run(() => runPipeline(canvas, canvas, setStage)),
    [run]
  );

  const reset = useCallback(() => {
    setResult(null);
    setError(null);
    setStage("");
    setIsAnalyzing(false);
  }, []);

  return { analyze, analyzeFromCanvas, isAnalyzing, result, error, stage, reset };
}
