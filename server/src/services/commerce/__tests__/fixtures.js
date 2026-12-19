// Merchant with a store, a product and N units of its single variant.
async function shop(api, { units = 5, name = "Shop", status = "published" } = {}) {
  const m = await api.registerMerchant(name);
  const store = await api.makeStore(m.token);
  const product = await api.makeProduct(m.token, { status });
  const variant = product.variants[0];
  if (units > 0) await api.stock(m.token, variant._id, store._id, units);
  return { m, store, product, variant };
}

module.exports = { shop };
