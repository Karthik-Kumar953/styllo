const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Returns `{ field: message }`; empty object when valid. */
export function validateAuthForm(mode, f) {
  const errors = {};
  if (!EMAIL_RE.test((f.email || "").trim())) errors.email = "Enter a valid email address.";
  if (!f.password) errors.password = "Enter your password.";
  if (mode === "register") {
    if (!(f.name || "").trim()) errors.name = "Enter your name.";
    if ((f.password || "").length < 8) errors.password = "Use at least 8 characters.";
    if (f.accountType === "merchant" && !(f.businessName || "").trim()) errors.businessName = "Enter your business name.";
  }
  return errors;
}
