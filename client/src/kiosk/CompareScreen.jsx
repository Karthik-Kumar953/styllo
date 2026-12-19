import { ArrowLeft } from "lucide-react";
import { ErrorState, Skeleton } from "../platform/ui/index.jsx";
import { ProductImage } from "../marketplace/parts.jsx";
import { dispatchKiosk } from "./kioskStore.js";
import { useKioskProducts } from "./useKioskProducts.js";
import { BigButton, money } from "./ui.jsx";

const ROWS = [
  ["Price", (p) => `From ${money(p.priceFrom, p.currency)}`],
  ["Brand", (p) => p.brand || "—"],
  ["Category", (p) => p.category || "—"],
  ["Colours", (p) => (p.colors.length ? p.colors.join(", ") : "—")],
  ["Fabric", (p) => p.fabric || "—"],
  ["Pattern", (p) => p.pattern || "—"],
  ["Sizes in stock here", (p) => p.variants.filter((v) => v.inStock).map((v) => `${v.size || v.color || v.sku} (${v.available})`).join(", ") || "Out of stock"],
];

export default function CompareScreen({ session, onOpen }) {
  const { products, loading, error, reload } = useKioskProducts(session.compare);
  return (
    <section aria-label="Compare" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-bold text-white">Compare</h2>
        <BigButton variant="secondary" icon={ArrowLeft} onClick={() => dispatchKiosk({ type: "GO", screen: "shortlist" })}>
          Back to shortlist
        </BigButton>
      </div>
      {error ? (
        <ErrorState error={error} onRetry={reload} title="Couldn't load the comparison" />
      ) : loading && !products.length ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Comparison table">
          <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-left text-base">
            <caption className="sr-only">Side-by-side comparison of {products.length} items</caption>
            <thead>
              <tr>
                <th scope="col" className="w-40 p-3" />
                {products.map((p) => (
                  <th key={p.productId} scope="col" className="p-3 align-top">
                    <button type="button" onClick={() => onOpen(p.productId)} className="block w-full cursor-pointer rounded-xl text-left focus-visible:outline-2 focus-visible:outline-primary-300">
                      <ProductImage src={p.image} alt="" className="aspect-[4/5] w-full rounded-xl" />
                      <span className="mt-2 block font-display text-lg font-semibold text-white">{p.name}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([label, fn]) => (
                <tr key={label}>
                  <th scope="row" className="border-t border-white/[0.06] p-3 text-sm font-semibold text-zinc-400">{label}</th>
                  {products.map((p) => (
                    <td key={p.productId} className="border-t border-white/[0.06] p-3 text-zinc-100">{fn(p)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
