import { Link } from "react-router-dom";
import { formatPaise } from "./format.js";
import { storePath, useStore } from "./StoreContext.jsx";

export function ProductImage({ src, alt = "", className = "" }) {
  return src ? (
    <img src={src} alt={alt} loading="lazy" className={`h-full w-full object-cover ${className}`} />
  ) : (
    <div className={`flex h-full w-full items-center justify-center text-xs opacity-60 ${className}`} style={{ background: "color-mix(in srgb, var(--sf-text) 8%, transparent)" }}>
      No photo
    </div>
  );
}

export default function ProductCard({ item }) {
  const { slug } = useStore();
  return (
    <Link to={storePath(slug, `/product/${item.productId}`)} className="group flex flex-col gap-2 rounded-xl no-underline">
      <div className="aspect-[4/5] overflow-hidden rounded-xl" style={{ background: "var(--sf-surface)" }}>
        <ProductImage src={item.images?.[0]} alt={item.name} className="transition group-hover:scale-[1.02] motion-reduce:transition-none" />
      </div>
      <div className="min-w-0 px-0.5">
        <p className="truncate text-sm font-semibold">{item.name}</p>
        <p className="text-sm">
          <span className="font-bold">{formatPaise(item.priceFromPaise)}</span>
          {!item.inStock && <span className="ml-2 text-xs font-semibold" style={{ color: "#b91c1c" }}>Out of stock</span>}
        </p>
      </div>
    </Link>
  );
}
