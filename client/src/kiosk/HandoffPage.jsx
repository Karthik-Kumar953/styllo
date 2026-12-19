import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Smartphone } from "lucide-react";
import AppShell from "../platform/AppShell.jsx";
import { api } from "../platform/apiClient.js";
import { DemoBadge, EmptyState, ErrorState, Skeleton, formatMoney } from "../platform/ui/index.jsx";
import { MirrorButton, Notice } from "../mirror/ui.jsx";
import { ProductImage } from "../marketplace/parts.jsx";
import { normalizeProduct } from "../marketplace/shopModel.js";
import { redeemHandoff } from "./kioskApi.js";

const SAVE_KEY = "styllo.kiosk.handoff.v1";
const inflight = new Map(); // token -> promise: React StrictMode runs effects twice, a code must not be spent twice

function readSaved(tag) {
  try {
    const raw = sessionStorage.getItem(SAVE_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && v.tag === tag ? v : null;
  } catch {
    return null;
  }
}
function writeSaved(v) {
  try {
    sessionStorage.setItem(SAVE_KEY, JSON.stringify(v));
  } catch {
    /* private mode: a reload will need a new code */
  }
}

/** Redeem once; a reload shows the list this tab already received, never a second redemption. */
function redeemOnce(token) {
  const tag = token.slice(0, 10);
  const saved = readSaved(tag);
  if (saved) return Promise.resolve(saved);
  if (!inflight.has(token)) {
    inflight.set(
      token,
      redeemHandoff(token).then((r) => {
        const v = { tag, items: r.items, storeName: r.storeName, storeId: r.storeId };
        writeSaved(v);
        return v;
      }),
    );
  }
  return inflight.get(token);
}

function Row({ item, storeId }) {
  const [state, setState] = useState({ loading: true, product: null });
  useEffect(() => {
    let live = true;
    api
      .get(`/api/marketplace/products/${item.productId}`, { auth: false })
      .then((d) => live && setState({ loading: false, product: normalizeProduct(d) }))
      .catch(() => live && setState({ loading: false, product: null }));
    return () => {
      live = false;
    };
  }, [item.productId]);

  if (state.loading) return <Skeleton className="h-28 w-full" />;
  const p = state.product;
  if (!p) return <li className="glass rounded-2xl p-4 text-sm text-zinc-400">This item is no longer listed.</li>;
  const v = item.variantId ? p.variants.find((x) => x.id === item.variantId) : null;
  const here = v?.stores.find((s) => s.storeId === storeId);
  return (
    <li className="glass flex gap-4 rounded-2xl p-3">
      <ProductImage src={p.images[0]} alt="" className="h-28 w-24 shrink-0 rounded-xl" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="font-display text-lg font-semibold text-white">{p.name}</h2>
        <p className="text-sm text-zinc-400">{[p.brand, p.category].filter(Boolean).join(" · ")}</p>
        {v && (
          <p className="text-sm text-zinc-200">
            Size {v.size || "—"} · {formatMoney(v.price, v.currency)}
            {here && here.available !== null ? <span className="text-zinc-400"> · {here.available > 0 ? `${here.available} left at the store` : "out of stock at the store"}</span> : null}
          </p>
        )}
        {p.demo && <DemoBadge className="self-start" />}
        <Link to={`/shop/product/${item.productId}${item.variantId ? `?variant=${encodeURIComponent(item.variantId)}` : ""}`} className="mt-auto inline-flex min-h-11 items-center self-start text-sm font-semibold text-primary-300 underline focus-visible:outline-2 focus-visible:outline-primary-300">
          Open product page
        </Link>
      </div>
    </li>
  );
}

function Handoff() {
  const { token = "" } = useParams();
  const [state, setState] = useState({ loading: true, data: null, error: null });

  useEffect(() => {
    let live = true;
    redeemOnce(token).then(
      (data) => live && setState({ loading: false, data, error: null }),
      (error) => live && setState({ loading: false, data: null, error }),
    );
    return () => {
      live = false;
    };
  }, [token]);

  function clear() {
    try {
      sessionStorage.removeItem(SAVE_KEY);
    } catch {
      /* ignore */
    }
    setState({ loading: false, data: null, error: { status: 410, message: "List cleared from this phone." } });
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div>
        <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-primary-300">
          <Smartphone className="h-3.5 w-3.5" aria-hidden="true" /> From the kiosk
        </p>
        <h1 className="font-display text-2xl font-bold text-white">Your shortlist</h1>
      </div>
      {state.loading ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Opening your shortlist</span>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : state.error ? (
        state.error.status === 410 ? (
          <EmptyState icon={Smartphone} title="This link can't be opened" description={`${state.error.message} Share codes work once and for 10 minutes. Ask the kiosk for a new one.`} action={<Link to="/shop"><MirrorButton variant="secondary" tabIndex={-1}>Browse the shop</MirrorButton></Link>} />
        ) : (
          <ErrorState error={state.error} title="Couldn't open your shortlist" />
        )
      ) : (
        <>
          <Notice tone="info">
            Shared from {state.data.storeName || "the store"}. Only item and size ids were sent from the kiosk: no photos and no personal details. This list is kept in this browser tab only.
          </Notice>
          <ul className="flex flex-col gap-3">
            {state.data.items.map((i) => (
              <Row key={i.productId} item={i} storeId={state.data.storeId} />
            ))}
          </ul>
          <MirrorButton variant="ghost" onClick={clear} className="self-start">
            Clear this list from my phone
          </MirrorButton>
        </>
      )}
    </div>
  );
}

export default function HandoffPage() {
  return (
    <AppShell>
      <Handoff />
    </AppShell>
  );
}
