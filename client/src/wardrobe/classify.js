/**
 * Turn Fashionpedia detector output into a category suggestion. The
 * installed detector only reports shirts and tops (classes 0 and 1), so the
 * only suggestion it can make is "top"; for everything else we ask the user.
 */

export const MIN_SCORE = 0.6;
export const MIN_AREA_SHARE = 0.12;

/**
 * @param {{x:number,y:number,w:number,h:number,score:number,classId:number}[]} boxes
 * @returns {{ category: "top", subtype: string, confidence: number, box: object, reason: string } | null}
 */
export function suggestCategory(boxes, width, height) {
  if (!Array.isArray(boxes) || !boxes.length || !(width > 0) || !(height > 0)) return null;
  const best = [...boxes].sort((a, b) => b.score - a.score)[0];
  const share = (best.w * best.h) / (width * height);
  if (!(best.score >= MIN_SCORE) || share < MIN_AREA_SHARE) return null;
  return {
    category: "top",
    subtype: best.classId === 0 ? "shirt" : "",
    confidence: Math.round(best.score * 100) / 100,
    box: { x: best.x, y: best.y, w: best.w, h: best.h },
    reason: `The on-device detector found a ${best.classId === 0 ? "shirt or blouse" : "top"} (confidence ${Math.round(best.score * 100)}%).`,
  };
}
