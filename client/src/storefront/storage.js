/** Cart id and order tokens live in localStorage, one namespace per store, so tenants never share them. */
const PREFIX = "styllo.storefront.";

function ls() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}
const read = (key) => {
  try {
    return ls()?.getItem(key) || null;
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    if (value === null || value === undefined) ls()?.removeItem(key);
    else ls()?.setItem(key, value);
  } catch {
    /* private mode: the cart simply won't persist */
  }
};

export const getCartId = (slug) => read(`${PREFIX}${slug}.cart`);
export const setCartId = (slug, id) => write(`${PREFIX}${slug}.cart`, id);

export function rememberOrder(slug, orderId, token) {
  write(`${PREFIX}${slug}.order.${orderId}`, token);
  write(`${PREFIX}${slug}.lastOrder`, orderId);
}
export const getOrderToken = (slug, orderId) => read(`${PREFIX}${slug}.order.${orderId}`);
export const getLastOrderId = (slug) => read(`${PREFIX}${slug}.lastOrder`);
