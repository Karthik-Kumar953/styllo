import { useState } from "react";
import { useParams } from "react-router-dom";
import { FileText, Printer } from "lucide-react";
import { useApi } from "../platform/useApi.js";
import { openHtmlInNewTab, storeApi } from "./api.js";
import { formatDate, formatPaise, STATUS_LABEL } from "./format.js";
import { getOrderToken } from "./storage.js";
import { storePath, useStore } from "./StoreContext.jsx";
import { SfButton, SfCard, SfLinkButton, SfNotice, Spinner } from "./ui.jsx";
import { useDocumentMeta } from "./useDocumentMeta.js";

export default function OrderPage() {
  const { orderId } = useParams();
  const { slug, config } = useStore();
  const token = getOrderToken(slug, orderId);
  const res = useApi((signal) => storeApi.order(slug, orderId, token, signal), [slug, orderId, token], { enabled: Boolean(token) });
  const [invoiceError, setInvoiceError] = useState(null);
  useDocumentMeta(`Order — ${config.name}`, null);

  if (!token) return <SfNotice tone="warning" role="alert">This order can only be opened on the device that placed it.</SfNotice>;
  if (res.loading) return <Spinner label="Loading order" />;
  if (res.error || !res.data) return <SfNotice tone="error" role="alert">We couldn't open that order. {res.error?.message}</SfNotice>;
  const o = res.data;

  async function invoice() {
    setInvoiceError(null);
    try {
      openHtmlInNewTab(await storeApi.invoice(slug, orderId, token));
    } catch (err) {
      setInvoiceError(err.message);
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wide opacity-70">Order {o.orderNo}</p>
        <h1 className="text-3xl font-bold">{o.status === "paid" ? "Thank you — payment received (sandbox)" : STATUS_LABEL[o.status] || o.status}</h1>
      </div>
      <SfNotice tone="warning" role="note"><strong>Sandbox — no real payments.</strong> No money moved and this is a test order.</SfNotice>
      <SfCard>
        <h2 className="mb-2 text-lg font-bold">Items</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {o.lines.map((l) => <li key={l.variantId} className="flex justify-between gap-2"><span>{l.qty} × {l.name} {[l.size, l.color].filter(Boolean).join(" / ")}</span><span>{formatPaise(l.linePaise)}</span></li>)}
        </ul>
        <dl className="mt-3 flex flex-col gap-1 border-t pt-3 text-sm" style={{ borderColor: "color-mix(in srgb, var(--sf-text) 20%, transparent)" }}>
          <div className="flex justify-between"><dt>Shipping</dt><dd>{o.pricing.shippingPaise ? formatPaise(o.pricing.shippingPaise) : "Free"}</dd></div>
          <div className="flex justify-between"><dt>GST included</dt><dd>{formatPaise(o.pricing.gstPaise)}</dd></div>
          <div className="flex justify-between text-base font-extrabold"><dt>Total</dt><dd>{formatPaise(o.pricing.totalPaise)}</dd></div>
          {o.refundedPaise > 0 && <div className="flex justify-between"><dt>Refunded (sandbox)</dt><dd>{formatPaise(o.refundedPaise)}</dd></div>}
        </dl>
      </SfCard>
      <SfCard>
        <h2 className="mb-2 text-lg font-bold">Delivery</h2>
        <p className="text-sm">{o.shipping.name}, {[o.shipping.line1, o.shipping.line2, o.shipping.city, o.shipping.state, o.shipping.pincode].filter(Boolean).join(", ")}</p>
        {o.delivery?.trackingNumber && <p className="mt-1 text-sm">Tracking: {o.delivery.carrier} {o.delivery.trackingNumber}</p>}
        <ol className="mt-3 flex flex-col gap-1 text-sm" aria-label="Order progress">
          {o.timeline.map((t, i) => <li key={i}><strong>{STATUS_LABEL[t.status] || t.status}</strong> <span className="opacity-75">· {formatDate(t.at)}</span>{t.note ? <span className="opacity-75"> · {t.note}</span> : null}</li>)}
        </ol>
      </SfCard>
      <div className="flex flex-wrap gap-2 print:hidden">
        {o.invoice && <SfButton onClick={invoice}><FileText className="h-4 w-4" aria-hidden="true" />Open invoice {o.invoice.number}</SfButton>}
        <SfButton variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" aria-hidden="true" />Print</SfButton>
        <SfLinkButton to={storePath(slug, "/products")} variant="secondary">Continue shopping</SfLinkButton>
      </div>
      {invoiceError && <SfNotice tone="error" role="alert">{invoiceError}</SfNotice>}
    </div>
  );
}
