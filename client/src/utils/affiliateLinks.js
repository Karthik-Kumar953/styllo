const AFFILIATE_TAG = "stylo0fe-21";
const AMAZON_BASE = "https://www.amazon.in/s";
const MAX_QUERY_LENGTH = 120;

function buildLink(keywords) {
  const k = String(keywords || "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
  if (!k) return null;
  const params = new URLSearchParams({ k, tag: AFFILIATE_TAG });
  return `${AMAZON_BASE}?${params.toString()}`;
}

/**
 * Amazon affiliate search link from item text only.
 * Inferred attributes (skin tone, gender) are never put into search URLs.
 */
export function generateAffiliateLink(itemType) {
  return buildLink(itemType);
}

/** Add affiliate shopping links to outfit suggestions (ResultsView). */
export function generateShoppingLinks(outfitSuggestions = []) {
  return outfitSuggestions.map((outfit) => ({
    ...outfit,
    links: (outfit.items || [])
      .map((item) => ({ item, url: generateAffiliateLink(item) }))
      .filter((l) => l.url),
  }));
}

/** Affiliate link from a search query string (Decode Outfit). */
export function generateAffiliateLinkFromQuery(searchQuery) {
  return buildLink(searchQuery);
}

/** Affiliate link for trend example pieces (Trend Radar). */
export function generateTrendAffiliateLink(trendName, piece) {
  return buildLink([trendName, piece].filter(Boolean).join(" "));
}
