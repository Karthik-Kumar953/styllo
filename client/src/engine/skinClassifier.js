/**
 * Rule-based skin tone classification from CIELAB lightness (L*).
 *
 * The six categories match the self-report form (see utils/skinTones.js).
 * Thresholds are heuristic buckets, not measurements: they shift with camera,
 * white balance and lighting, so treat the result as an estimate to be edited.
 *
 * | Tone   | Rule                                                     |
 * |--------|----------------------------------------------------------|
 * | Fair   | L > 70                                                   |
 * | Light  | 62 < L <= 70                                             |
 * | Medium | 55 < L <= 62, or 40 < L <= 55 without the olive hue      |
 * | Olive  | 40 < L <= 55 and b > 15 and a < 15 (yellower, less red)  |
 * | Deep   | 30 < L <= 40                                             |
 * | Dark   | L <= 30                                                  |
 *
 * Undertone (Warm / Cool / Neutral) uses a and b only and is even less
 * reliable than the tone, so the UI presents it as an editable estimate.
 */

export const TONE_THRESHOLDS = Object.freeze({
  fairMin: 70,
  lightMin: 62,
  mediumMin: 55,
  oliveMin: 40,
  deepMin: 30,
  oliveB: 15,
  oliveA: 15,
});

export function classifySkinTone(lab) {
  const { L, a, b } = lab;
  const t = TONE_THRESHOLDS;

  if (L > t.fairMin) return "Fair";
  if (L > t.lightMin) return "Light";
  if (L > t.mediumMin) return "Medium";
  if (L > t.oliveMin) {
    // Olive has lower redness (a) and higher yellowness (b)
    if (b > t.oliveB && a < t.oliveA) return "Olive";
    return "Medium";
  }
  if (L > t.deepMin) return "Deep";
  return "Dark";
}

export function getUndertone(lab) {
  const { a, b } = lab;
  if (a > 12 && b < 18) return "Cool";
  if (a < 10 && b > 20) return "Warm";
  return "Neutral";
}

export function classifyDetailed(lab) {
  return {
    tone: classifySkinTone(lab),
    undertone: getUndertone(lab),
    lab: { L: lab.L, a: lab.a, b: lab.b },
  };
}
