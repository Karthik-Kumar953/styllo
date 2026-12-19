import { QRCodeSVG } from "qrcode.react";
import { code128Bars } from "./code128.js";

/** Code 128 barcode as an SVG. White background and quiet zones so it scans. */
export function Barcode128({ value, height = 56, className = "" }) {
  let bars;
  try {
    bars = code128Bars(value);
  } catch (err) {
    return (
      <p role="alert" className="text-xs text-red-300">
        Can't make a barcode: {err.message}
      </p>
    );
  }
  const quiet = 10;
  const width = bars.total + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={`Barcode for ${value}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={`w-full bg-white ${className}`}
      style={{ height }}
      shapeRendering="crispEdges"
    >
      <rect width={width} height={height} fill="#fff" />
      {bars.bars.map((b, i) => (
        <rect key={i} x={b.x + quiet} y={0} width={b.w} height={height} fill="#000" />
      ))}
    </svg>
  );
}

export function variantUrl(productId, variantId) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/shop/product/${productId}${variantId ? `?variant=${encodeURIComponent(variantId)}` : ""}`;
}

/** Printable shelf/hang-tag label: QR to the product page + Code 128 of the SKU. */
export function VariantLabel({ productId, productName, variant }) {
  return (
    <figure className="flex w-64 break-inside-avoid flex-col gap-2 rounded-xl border border-white/10 bg-white p-3 text-black print:border-black">
      <figcaption className="flex flex-col">
        <span className="truncate text-sm font-bold">{productName}</span>
        <span className="text-xs">
          {[variant.size && `Size ${variant.size}`, variant.color].filter(Boolean).join(" · ") || "—"}
        </span>
      </figcaption>
      <div className="flex items-center gap-3">
        <QRCodeSVG
          value={variantUrl(productId, variant._id ?? variant.id)}
          size={84}
          level="M"
          marginSize={1}
          aria-label={`QR code for ${productName} ${variant.sku}`}
          role="img"
        />
        <p className="min-w-0 break-all text-xs font-mono">{variant.sku}</p>
      </div>
      <Barcode128 value={variant.sku} height={44} />
    </figure>
  );
}
