/**
 * Request-body validation for the analysis API. Every validator either calls next()
 * (after replacing req.body fields with sanitized values) or answers 400 with the envelope
 *   { success:false, message, error:{ code:'VALIDATION_ERROR', message, details:[...] } }.
 */
const ANALYZE_MODES = ["photo", "live-capture"];
const MAX_FIELD = 60;
const MAX_TEXT = 2000;
const MAX_STYLE_PREFS = 10;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function reject(res, details) {
  const message = details.join("; ");
  return res.status(400).json({
    success: false,
    message,
    errors: details, // kept for older clients
    error: { code: "VALIDATION_ERROR", message, details },
  });
}

function shortString(value, name, errors, { required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) errors.push(`${name} is required`);
    return undefined;
  }
  if (typeof value !== "string") { errors.push(`${name} must be a string`); return undefined; }
  const v = value.trim();
  if (!v) { if (required) errors.push(`${name} is required`); return undefined; }
  if (v.length > MAX_FIELD) { errors.push(`${name} must be at most ${MAX_FIELD} characters`); return undefined; }
  return v;
}

function longText(value, name, errors, { min, max = MAX_TEXT }) {
  if (typeof value !== "string") { errors.push(`${name} is required`); return undefined; }
  const v = value.trim();
  if (v.length < min) { errors.push(`${name} must be at least ${min} characters`); return undefined; }
  if (v.length > max) { errors.push(`${name} must be at most ${max} characters`); return undefined; }
  return v;
}

function stylePrefs(value, errors) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) { errors.push("stylePreferences must be an array"); return []; }
  if (value.length > MAX_STYLE_PREFS) { errors.push(`stylePreferences can have at most ${MAX_STYLE_PREFS} items`); return []; }
  const out = [];
  for (const item of value) {
    if (typeof item !== "string" || !item.trim() || item.trim().length > MAX_FIELD) {
      errors.push(`each stylePreferences item must be a non-empty string of at most ${MAX_FIELD} characters`);
      return [];
    }
    out.push(item.trim());
  }
  return out;
}

/** Optional profile object: whitelist known fields, validate types and lengths. */
function sanitizeProfile(value, errors) {
  if (value === undefined || value === null) return null;
  if (!isObj(value)) { errors.push("profile must be an object"); return null; }
  const profile = {};
  for (const key of ["skinTone", "undertone", "gender", "budget", "ageRange", "occasion"]) {
    const v = shortString(value[key], `profile.${key}`, errors);
    if (v !== undefined) profile[key] = v;
  }
  if (value.stylePreferences !== undefined) profile.stylePreferences = stylePrefs(value.stylePreferences, errors);
  return profile;
}

function bodyOf(req) { return isObj(req.body) ? req.body : {}; }

function validateAnalyzeInput(req, res, next) {
  const body = bodyOf(req);
  const errors = [];
  const skinTone = shortString(body.skinTone, "skinTone", errors, { required: true });
  const gender = shortString(body.gender, "gender", errors, { required: true });
  const undertone = shortString(body.undertone, "undertone", errors); // optional: Warm/Cool/Neutral/Unspecified
  const { confidence } = body;
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    errors.push("confidence must be a number between 0 and 1");
  }
  let mode = "photo";
  if (body.mode !== undefined) {
    if (!ANALYZE_MODES.includes(body.mode)) errors.push(`mode must be one of: ${ANALYZE_MODES.join(", ")}`);
    else mode = body.mode;
  }
  if (errors.length) return reject(res, errors);
  req.body = { skinTone, gender, confidence, mode, ...(undertone ? { undertone } : {}) };
  return next();
}

function validateTextInput(req, res, next) {
  const errors = [];
  const prompt = longText(bodyOf(req).prompt, "prompt", errors, { min: 10 });
  if (errors.length) return reject(res, errors);
  req.body = { prompt };
  return next();
}

function validateFormInput(req, res, next) {
  const body = bodyOf(req);
  const errors = [];
  const out = {};
  for (const key of ["gender", "ageRange", "skinTone", "undertone", "occasion", "budget"]) {
    out[key] = shortString(body[key], key, errors, { required: true });
  }
  out.stylePreferences = stylePrefs(body.stylePreferences, errors);
  if (errors.length) return reject(res, errors);
  req.body = out;
  return next();
}

function validateDecodeTextInput(req, res, next) {
  const body = bodyOf(req);
  const errors = [];
  const description = longText(body.description, "description", errors, { min: 15 });
  const profile = sanitizeProfile(body.profile, errors);
  if (errors.length) return reject(res, errors);
  req.body = { description, profile };
  return next();
}

function validateTrendInput(req, res, next) {
  const errors = [];
  const profile = sanitizeProfile(bodyOf(req).profile, errors);
  if (errors.length) return reject(res, errors);
  req.body = { profile };
  return next();
}

/** Detect the real image type from magic bytes. Never trusts the client mimeType. */
function sniffImageType(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Validates `image` (raw base64 or data URL). On success sets req.body = { image: <clean base64>, mimeType: <detected>, profile }.
 */
function validateDecodeImageInput(req, res, next) {
  const body = bodyOf(req);
  const errors = [];
  const profile = sanitizeProfile(body.profile, errors);
  if (errors.length) return reject(res, errors);

  if (typeof body.image !== "string" || !body.image) return reject(res, ["Please upload an outfit image."]);

  const b64 = body.image.replace(/^data:[^;,]*;base64,/i, "").replace(/\s+/g, "");
  // Reject before decoding anything oversized: 4 base64 chars -> 3 bytes.
  if (b64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4) return reject(res, ["Image is too large (max 6 MB)."]);
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 === 1) return reject(res, ["Image is not valid base64."]);

  const buf = Buffer.from(b64, "base64");
  if (buf.length > MAX_IMAGE_BYTES) return reject(res, ["Image is too large (max 6 MB)."]);
  const mimeType = sniffImageType(buf);
  if (!mimeType) return reject(res, ["Image must be a JPEG, PNG or WebP file."]);

  req.body = { image: b64, mimeType, profile };
  return next();
}

module.exports = {
  ANALYZE_MODES,
  MAX_IMAGE_BYTES,
  sniffImageType,
  validateAnalyzeInput,
  validateTextInput,
  validateFormInput,
  validateDecodeTextInput,
  validateDecodeImageInput,
  validateTrendInput,
};
