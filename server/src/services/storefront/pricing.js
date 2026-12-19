/**
 * Server-side pricing. Prices come from the commerce variant record, never
 * from a request. Money is integer paise and tax-inclusive (GST is carved out
 * of the price shown to the shopper).
 */
const DEFAULT_RATE = 5;

/** gross (inclusive of tax) -> { taxableValuePaise, gstPaise } */
function splitInclusive(grossPaise, ratePercent) {
  const taxable = Math.round((grossPaise * 100) / (100 + ratePercent));
  return { taxableValuePaise: taxable, gstPaise: grossPaise - taxable };
}

function shippingFor(subtotalPaise, shipping = {}) {
  const flat = shipping.flatPaise || 0;
  const freeAbove = shipping.freeAbovePaise || 0;
  if (!flat) return 0;
  return freeAbove > 0 && subtotalPaise >= freeAbove ? 0 : flat;
}

/**
 * @param entries [{ variantId, qty, variant, product }] with live variant records
 * @returns { lines, subtotalPaise, shippingPaise, totalPaise, taxableValuePaise, gstPaise, ratePercent }
 */
function priceCart(entries, config) {
  const rate = config.tax && Number.isInteger(config.tax.ratePercent) ? config.tax.ratePercent : DEFAULT_RATE;
  const lines = entries.map(({ variantId, qty, variant, product }) => {
    const linePaise = variant.price * qty;
    return {
      variantId,
      productId: product._id,
      name: product.name,
      sku: variant.sku,
      size: variant.size || "",
      color: variant.color || "",
      qty,
      unitPricePaise: variant.price,
      linePaise,
      ratePercent: rate,
      ...splitInclusive(linePaise, rate),
    };
  });
  const subtotalPaise = lines.reduce((s, l) => s + l.linePaise, 0);
  const shippingPaise = lines.length ? shippingFor(subtotalPaise, config.shipping) : 0;
  const shipTax = splitInclusive(shippingPaise, rate);
  return {
    lines,
    subtotalPaise,
    shippingPaise,
    shippingTaxableValuePaise: shipTax.taxableValuePaise,
    shippingGstPaise: shipTax.gstPaise,
    totalPaise: subtotalPaise + shippingPaise,
    taxableValuePaise: lines.reduce((s, l) => s + l.taxableValuePaise, 0) + shipTax.taxableValuePaise,
    gstPaise: lines.reduce((s, l) => s + l.gstPaise, 0) + shipTax.gstPaise,
    ratePercent: rate,
    currency: "INR",
    taxInclusive: true,
  };
}

module.exports = { priceCart, splitInclusive, shippingFor, DEFAULT_RATE };
