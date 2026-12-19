import { useState } from "react";
import { Link } from "react-router-dom";
import { Heart, ImageOff, LocateFixed, MapPin, Scale, X } from "lucide-react";
import { DemoBadge, SelectInput, formatMoney } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { CITIES, formatDistance } from "./geo.js";
import { useCompare, useShopLocation, useWishlist } from "./useShopState.js";

export const SHOP_BASE = "/shop";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

/**
 * Location is never requested automatically: only the button below calls
 * navigator.geolocation, or the shopper picks a known city.
 */
export function LocationPicker() {
  const { location, setLocation } = useShopLocation();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  function useMyLocation() {
    if (!("geolocation" in navigator)) {
      setError("This browser can't share a location. Pick a city instead.");
      return;
    }
    setBusy(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: "Your location" });
        setBusy(false);
      },
      (err) => {
        setBusy(false);
        setError(
          err.code === 1
            ? "Location permission was declined. You can pick a city instead."
            : "Couldn't get your location. Pick a city instead.",
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <MirrorButton variant="secondary" icon={LocateFixed} onClick={useMyLocation} disabled={busy}>
          {busy ? "Locating…" : "Use my location"}
        </MirrorButton>
        <SelectInput
          aria-label="Or choose a city"
          className="w-auto min-w-44"
          value={CITIES.find((c) => c.name === location?.label)?.name ?? ""}
          onChange={(e) => {
            const c = CITIES.find((x) => x.name === e.target.value);
            setError(null);
            setLocation(c ? { lat: c.lat, lng: c.lng, label: c.name } : null);
          }}
        >
          <option value="">Or choose a city</option>
          {CITIES.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </SelectInput>
        {location && (
          <button
            type="button"
            onClick={() => setLocation(null)}
            className={`flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-sm text-zinc-300 hover:bg-white/[0.06] ${FOCUS}`}
          >
            <MapPin className="h-4 w-4 text-primary-300" aria-hidden="true" />
            {location.label}
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Clear location</span>
          </button>
        )}
      </div>
      <p className="text-xs text-zinc-500">
        {location
          ? "Distances are measured from this point. It stays in this tab only."
          : "Optional. Only used to show how far stores are. Nothing is requested until you press the button."}
      </p>
      {error && (
        <Notice tone="warning" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}

export function WishlistButton({ productId, name, className = "" }) {
  const wish = useWishlist();
  const on = wish.has(productId);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`${on ? "Remove" : "Add"} ${name} ${on ? "from" : "to"} wishlist`}
      onClick={() => wish.toggle(productId)}
      className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-surface-950/70 backdrop-blur hover:bg-surface-950 ${FOCUS} ${className}`}
    >
      <Heart className={`h-5 w-5 ${on ? "fill-rose-500 text-rose-500" : "text-zinc-200"}`} aria-hidden="true" />
    </button>
  );
}

export function CompareToggle({ productId, name }) {
  const compare = useCompare();
  const [full, setFull] = useState(false);
  const on = compare.has(productId);
  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-zinc-400">
        <input
          type="checkbox"
          checked={on}
          onChange={() => setFull(compare.toggle(productId).full)}
          className="h-4 w-4 accent-primary-500"
        />
        <Scale className="h-3.5 w-3.5" aria-hidden="true" />
        Compare<span className="sr-only"> {name}</span>
      </label>
      {full && (
        <p role="alert" className="text-xs text-amber-200">
          You can compare up to 4 products.
        </p>
      )}
    </div>
  );
}

export function ProductImage({ src, alt, className = "" }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`flex items-center justify-center bg-white/[0.04] text-zinc-600 ${className}`} role="img" aria-label={alt ? `${alt} (no image)` : "No image"}>
        <ImageOff className="h-8 w-8" aria-hidden="true" />
      </div>
    );
  }
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className={`object-cover ${className}`} />;
}

export function ProductCard({ item }) {
  const dist = item.nearest?.distanceKm != null ? formatDistance(item.nearest.distanceKm) : "";
  return (
    <article className="glass group relative flex flex-col overflow-hidden rounded-2xl">
      <div className="relative">
        <ProductImage src={item.image} alt="" className="aspect-[4/5] w-full" />
        <div className="absolute right-2 top-2 z-10">
          <WishlistButton productId={item.id} name={item.name} />
        </div>
        {item.demo && <DemoBadge className="absolute left-2 top-2" />}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <h3 className="font-display text-base font-semibold leading-tight text-white">
          <Link to={`${SHOP_BASE}/product/${item.id}`} className={`after:absolute after:inset-0 after:content-[''] ${FOCUS} rounded`}>
            {item.name}
          </Link>
        </h3>
        <p className="text-xs text-zinc-500">{[item.brand, item.category].filter(Boolean).join(" · ")}</p>
        <p className="text-sm font-semibold text-zinc-100">
          {item.priceFrom === null ? "Price not listed" : <>From {formatMoney(item.priceFrom, item.currency)}</>}
        </p>
        <p className="text-xs text-zinc-400">
          {item.storeCount === null ? "Availability not listed" : item.storeCount === 0 ? "Not in stock at any store" : `In stock at ${item.storeCount} store${item.storeCount === 1 ? "" : "s"}`}
        </p>
        {item.nearest?.name && (
          <p className="flex items-center gap-1 text-xs text-zinc-400">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {item.nearest.name}
              {dist ? ` · ${dist}` : ""}
            </span>
          </p>
        )}
      </div>
      <div className="relative z-10 border-t border-white/[0.06] px-3">
        <CompareToggle productId={item.id} name={item.name} />
      </div>
    </article>
  );
}
