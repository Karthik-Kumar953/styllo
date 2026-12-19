/** Route paths the lead mounts in App.jsx. Keep in sync with the report. */
export const PATHS = {
  login: "/login",
  register: "/login?mode=register",
  shop: "/shop",
  stylist: "/stylist",
  mirror: "/mirror",
  merchant: "/merchant",
  myReservations: "/shop/reservations",
};

/** Only allow same-origin absolute paths as post-login targets. */
export function safeNext(next, fallback = "/") {
  if (typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}

export function homeForRole(role) {
  if (role === "merchant_owner" || role === "merchant_staff") return PATHS.merchant;
  if (role === "supplier") return "/suppliers";
  return PATHS.shop;
}
