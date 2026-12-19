/**
 * Single source of truth for skin-tone, undertone and gender labels.
 *
 * Skin tone categories are coarse, lighting-dependent buckets used to pick
 * colour palettes. They are NOT a measurement of anything precise.
 */

/** Ordered light -> dark. `hex` is a display swatch only. */
export const SKIN_TONES = [
  { id: "Fair", hex: "#FDDCB5" },
  { id: "Light", hex: "#E8C9A0" },
  { id: "Medium", hex: "#D4A574" },
  { id: "Olive", hex: "#A67C52" },
  { id: "Deep", hex: "#8B5E3C" },
  { id: "Dark", hex: "#6B4226" },
];

export const SKIN_TONE_IDS = SKIN_TONES.map((t) => t.id);
export const UNDERTONES = ["Warm", "Cool", "Neutral"];
/** "Unspecified" is the neutral default: nothing is assumed about the user. */
export const GENDERS = ["Male", "Female", "Non-binary", "Unspecified"];

const NEUTRAL_SWATCH = "#8a8a93";

/** Legacy / alternate spellings seen in older sessions or model output. */
const TONE_ALIASES = {
  "very fair": "Fair",
  "pale": "Fair",
  "tan": "Olive",
  "tanned": "Olive",
  "brown": "Deep",
  "dark brown": "Dark",
  "very dark": "Dark",
  "ebony": "Dark",
};

const norm = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");

/** Returns a canonical tone id, or null if the value is not a known tone. */
export function normalizeSkinTone(value) {
  const key = norm(value).replace(/\s*skin(\s*tone)?$/, "");
  if (!key) return null;
  const direct = SKIN_TONES.find((t) => t.id.toLowerCase() === key);
  if (direct) return direct.id;
  return TONE_ALIASES[key] || null;
}

export function getToneSwatch(value) {
  const id = normalizeSkinTone(value);
  return SKIN_TONES.find((t) => t.id === id)?.hex || NEUTRAL_SWATCH;
}

export function normalizeUndertone(value) {
  const key = norm(value);
  return UNDERTONES.find((u) => u.toLowerCase() === key) || null;
}

/** Returns "Male" | "Female" | "Non-binary" | "Unspecified" (never null). */
export function normalizeGender(value) {
  const key = norm(value);
  if (key === "male" || key === "man") return "Male";
  if (key === "female" || key === "woman") return "Female";
  if (key === "non-binary" || key === "nonbinary" || key === "non binary") return "Non-binary";
  return "Unspecified";
}

/**
 * Bands for the detection-quality heuristic (0..1). The heuristic combines
 * colour consistency of the sampled pixels, face size in the frame and the
 * number of skin pixels. It reflects photo conditions, not correctness.
 */
export function detectionQualityBand(confidence) {
  if (typeof confidence !== "number" || Number.isNaN(confidence)) return null;
  if (confidence >= 0.75) return "high";
  if (confidence >= 0.5) return "medium";
  return "low";
}

export const DETECTION_QUALITY_NOTE =
  "Based on lighting evenness, face size and how much skin was sampled. It is not an accuracy percentage.";
