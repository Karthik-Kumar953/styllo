import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Clock, ExternalLink, MapPin, Phone, Store } from "lucide-react";
import { api } from "../platform/apiClient.js";
import { useApi } from "../platform/useApi.js";
import { DemoBadge, EmptyState, ErrorState, PageHeader, SelectInput, Skeleton, SkeletonRows } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { LocationPicker, SHOP_BASE } from "./parts.jsx";
import { formatDistance, isValidLatLng } from "./geo.js";
import { distanceOf, idOf } from "./shopModel.js";
import { useShopLocation } from "./useShopState.js";
import { DAYS, normalizeHours } from "../merchant/hours.js";

const RADII = [5, 10, 25, 50];

export function StoreList() {
  const { location } = useShopLocation();
  const [radius, setRadius] = useState("25");
  const q = useApi(
    (signal) =>
      api.get("/api/marketplace/stores", {
        signal,
        query: location ? { lat: location.lat, lng: location.lng, radiusKm: radius } : {},
      }),
    [location?.lat, location?.lng, radius],
  );
  const stores = useMemo(() => {
    const list = q.data?.items ?? (Array.isArray(q.data) ? q.data : q.data?.stores ?? []);
    return [...list].sort((a, b) => (distanceOf(a) ?? Infinity) - (distanceOf(b) ?? Infinity));
  }, [q.data]);

  return (
    <div className="flex flex-col gap-6">
      <BackLink />
      <PageHeader eyebrow="Shop" title="Stores" description="Local stores with stock on Styllo." />
      <section aria-label="Location" className="glass flex flex-col gap-3 rounded-2xl p-4">
        <LocationPicker />
        {location && (
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            Within
            <SelectInput value={radius} onChange={(e) => setRadius(e.target.value)} className="w-auto" aria-label="Search radius">
              {RADII.map((r) => (
                <option key={r} value={r}>{r} km</option>
              ))}
            </SelectInput>
          </label>
        )}
      </section>
      {q.loading && !q.data && <SkeletonRows rows={4} label="Loading stores" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load stores" />}
      {q.data && stores.length === 0 && (
        <EmptyState
          icon={Store}
          title={location ? `No stores within ${radius} km` : "No stores listed yet"}
          description={location ? "Try a wider radius or a different city." : "Stores will appear here once merchants add them."}
        />
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {stores.map((s) => {
          const d = distanceOf(s);
          return (
            <li key={idOf(s)} className="glass relative flex flex-col gap-2 rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-display text-lg font-semibold text-white">
                  <Link to={`${SHOP_BASE}/stores/${idOf(s)}`} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-primary-300">
                    {s.name}
                  </Link>
                </h2>
                {s.demo && <DemoBadge />}
              </div>
              <p className="flex items-start gap-1.5 text-sm text-zinc-400">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {[s.address, s.city].filter(Boolean).join(", ") || "Address not listed"}
              </p>
              {d !== null && <p className="text-xs text-primary-300">{formatDistance(d)} away</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function StoreProfile() {
  const { id } = useParams();
  const q = useApi((signal) => api.get(`/api/marketplace/stores/${id}`, { signal }), [id]);
  const store = q.data?.store ?? q.data;
  if (q.loading && !q.data) return <Skeleton className="h-64 w-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load this store" />;
  if (!store) return null;
  const hours = normalizeHours(store.hours ?? store.openingHours);
  const hasHours = Boolean(store.hours ?? store.openingHours);
  const lat = Number(store.lat ?? store.location?.lat);
  const lng = Number(store.lng ?? store.location?.lng);
  const hasGeo = isValidLatLng(lat, lng);

  return (
    <div className="flex flex-col gap-6">
      <BackLink to={`${SHOP_BASE}/stores`} label="All stores" />
      <PageHeader
        eyebrow={store.merchantName ?? store.businessName ?? "Store"}
        title={store.name}
        actions={
          <Link to={`${SHOP_BASE}?storeId=${encodeURIComponent(id)}`}>
            <MirrorButton variant="primary" tabIndex={-1}>Browse this store's products</MirrorButton>
          </Link>
        }
      />
      {store.demo && <div><DemoBadge /></div>}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="glass flex flex-col gap-3 rounded-2xl p-5" aria-label="Contact">
          <p className="flex items-start gap-2 text-sm text-zinc-200">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            {[store.address, store.city].filter(Boolean).join(", ") || "Address not listed"}
          </p>
          {store.phone && (
            <p className="flex items-center gap-2 text-sm text-zinc-200">
              <Phone className="h-4 w-4 text-zinc-400" aria-hidden="true" />
              <a href={`tel:${store.phone}`} className="hover:underline">{store.phone}</a>
            </p>
          )}
          {hasGeo && (
            <a
              href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 text-sm text-primary-300 hover:underline focus-visible:outline-2 focus-visible:outline-primary-300"
            >
              View on map <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </section>
        <section className="glass rounded-2xl p-5" aria-label="Opening hours">
          <h2 className="mb-3 flex items-center gap-2 font-display text-base font-semibold text-white">
            <Clock className="h-4 w-4 text-zinc-400" aria-hidden="true" /> Opening hours
          </h2>
          {hasHours ? (
            <dl className="grid grid-cols-[6rem_1fr] gap-y-1 text-sm">
              {hours.map((h) => (
                <div key={h.day} className="contents">
                  <dt className="text-zinc-400">{DAYS.find((d) => d.key === h.day).label}</dt>
                  <dd className="text-zinc-200">{h.closed ? "Closed" : `${h.open} – ${h.close}`}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-sm text-zinc-500">Opening hours aren't listed. Call ahead before visiting.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function BackLink({ to = SHOP_BASE, label = "Back to shop" }) {
  return (
    <Link to={to} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-primary-300">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {label}
    </Link>
  );
}
