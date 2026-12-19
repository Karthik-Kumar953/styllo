/** Logos are stored as small data URLs (limit mirrors the server: 200,000 characters, PNG/JPEG/WebP only). */
export const MAX_LOGO_CHARS = 200_000;
export const ACCEPTED = ["image/png", "image/jpeg", "image/webp"];

/** Shrink a chosen image so its data URL fits. Rejects with a readable message. */
export async function fileToLogoDataUrl(file, { maxSide = 320 } = {}) {
  if (!file || !ACCEPTED.includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP image. SVG logos are not accepted.");
  if (file.size > 8 * 1024 * 1024) throw new Error("That image is too large. Pick one under 8 MB.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  for (const [type, q] of [["image/webp", 0.9], ["image/webp", 0.7], ["image/jpeg", 0.7], ["image/jpeg", 0.5]]) {
    const url = canvas.toDataURL(type, q);
    if (url.startsWith(`data:${type}`) && url.length <= MAX_LOGO_CHARS) return url;
  }
  throw new Error("Couldn't shrink that image enough. Try a simpler logo.");
}
