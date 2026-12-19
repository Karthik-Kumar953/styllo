import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { makeIdempotencyKey, storeApi } from "./api.js";
import { formatDate, formatPaise, groupCardNumber } from "./format.js";
import { getCartId, getLastOrderId, getOrderToken, rememberOrder } from "./storage.js";
import { storePath, useStore } from "./StoreContext.jsx";
import { SfButton, SfCard, SfField, SfInput, SfLinkButton, SfNotice, Spinner } from "./ui.jsx";
import { Totals } from "./CartPage.jsx";
import { useDocumentMeta } from "./useDocumentMeta.js";
import { validateCheckout } from "./checkoutValidation.js";

const EMPTY_FORM = { name: "", email: "", phone: "", line1: "", line2: "", city: "", state: "", pincode: "" };

function PaymentStep({ placed, onPaid, onDeclined, onCancel }) {
  const { slug } = useStore();
  const [card, setCard] = useState({ number: "", exp: "", cvc: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const { order } = placed;

  async function pay(e) {
    e.preventDefault();
    const [mm, yy] = card.exp.split("/").map((s) => s.trim());
    setBusy(true);
    setError(null);
    try {
      const r = await storeApi.pay(slug, order._id, placed.token, { number: card.number, expMonth: Number(mm), expYear: Number(yy), cvc: card.cvc });
      onPaid(r.order);
    } catch (err) {
      if (err.code === "payment_declined") onDeclined(err);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SfCard as="form" onSubmit={pay} className="flex flex-col gap-4" aria-labelledby="pay-h">
      <h2 id="pay-h" className="text-xl font-bold">Pay for order {order.orderNo}</h2>
      <SfNotice tone="warning" role="note">
        <strong>Sandbox — no real payments.</strong> Use the test card 4242 4242 4242 4242 (any future expiry, any 3 digit code) to succeed, or 4000 0000 0000 0002 to see a declined payment. Never enter a real card number; real cards are rejected.
      </SfNotice>
      <p className="text-sm">Amount: <strong>{formatPaise(order.pricing.totalPaise)}</strong>{order.holdExpiresAt && <> · your items are held until {formatDate(order.holdExpiresAt)}</>}</p>
      <SfField label="Test card number"><SfInput inputMode="numeric" autoComplete="off" required value={card.number} onChange={(e) => setCard({ ...card, number: groupCardNumber(e.target.value) })} placeholder="4242 4242 4242 4242" /></SfField>
      <div className="grid grid-cols-2 gap-3">
        <SfField label="Expiry (MM/YYYY)"><SfInput autoComplete="off" required value={card.exp} onChange={(e) => setCard({ ...card, exp: e.target.value })} placeholder="12/2030" /></SfField>
        <SfField label="Security code"><SfInput inputMode="numeric" autoComplete="off" required maxLength={4} value={card.cvc} onChange={(e) => setCard({ ...card, cvc: e.target.value.replace(/\D/g, "") })} placeholder="123" /></SfField>
      </div>
      {error && <SfNotice tone="error" role="alert">{error}</SfNotice>}
      <div className="flex flex-wrap gap-2">
        <SfButton type="submit" disabled={busy}>{busy ? "Processing…" : `Pay ${formatPaise(order.pricing.totalPaise)} (sandbox)`}</SfButton>
        <SfButton variant="secondary" disabled={busy} onClick={onCancel}>Cancel order</SfButton>
      </div>
    </SfCard>
  );
}

export default function CheckoutPage() {
  const { slug, config, cart, busy: cartBusy, refreshCart, resetCart } = useStore();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [placed, setPlaced] = useState(null);
  const [notice, setNotice] = useState(null);
  const [resuming, setResuming] = useState(true);
  const key = useRef(makeIdempotencyKey("co"));
  useDocumentMeta(`Checkout — ${config.name}`, null);

  // Resume an unpaid order after a reload, so its stock hold is not wasted.
  useEffect(() => {
    const id = getLastOrderId(slug);
    const token = id && getOrderToken(slug, id);
    if (!token) {
      setResuming(false);
      return undefined;
    }
    const c = new AbortController();
    storeApi.order(slug, id, token, c.signal).then(
      (order) => {
        if (order.status === "pending_payment") setPlaced({ order, token });
        setResuming(false);
      },
      () => setResuming(false),
    );
    return () => c.abort();
  }, [slug]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    const errs = validateCheckout(form);
    setErrors(errs);
    setSubmitError(null);
    if (Object.keys(errs).length) return;
    setSubmitting(true);
    try {
      const r = await storeApi.checkout(slug, getCartId(slug), {
        idempotencyKey: key.current,
        customer: { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() },
        shipping: { name: form.name.trim(), line1: form.line1.trim(), line2: form.line2.trim(), city: form.city.trim(), state: form.state.trim(), pincode: form.pincode.trim() },
      });
      rememberOrder(slug, r.order._id, r.orderToken);
      setPlaced({ order: r.order, token: r.orderToken });
    } catch (err) {
      setSubmitError(err.message);
      if (err.code === "insufficient_stock" || err.code === "cart_changed") refreshCart();
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelOrder() {
    try {
      await storeApi.cancel(slug, placed.order._id, placed.token);
    } catch {
      /* already cancelled or expired: either way the hold is gone */
    }
    key.current = makeIdempotencyKey("co");
    setPlaced(null);
    refreshCart();
  }

  if (resuming) return <Spinner />;
  if (placed) {
    return (
      <div className="mx-auto max-w-xl">
        <PaymentStep
          placed={placed}
          onCancel={cancelOrder}
          onPaid={(order) => {
            resetCart();
            navigate(storePath(slug, `/order/${order._id}`), { replace: true });
          }}
          onDeclined={(err) => {
            key.current = makeIdempotencyKey("co");
            setPlaced(null);
            setNotice(`${err.message} You can try again with a different test card.`);
            refreshCart();
          }}
        />
      </div>
    );
  }
  if (!cart.lines.length && !cartBusy) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <h1 className="text-2xl font-bold">Nothing to check out</h1>
        <SfLinkButton to={storePath(slug, "/products")}>Browse the shop</SfLinkButton>
      </div>
    );
  }
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4" aria-labelledby="co-h">
        <h1 id="co-h" className="text-3xl font-bold">Checkout</h1>
        <SfNotice tone="warning" role="note"><strong>Sandbox — no real payments.</strong> This store only accepts test cards.</SfNotice>
        {notice && <SfNotice tone="error" role="alert">{notice}</SfNotice>}
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-lg font-bold">Contact</legend>
          <SfField label="Full name" error={errors.name}><SfInput required autoComplete="name" value={form.name} onChange={set("name")} aria-invalid={Boolean(errors.name)} /></SfField>
          <SfField label="Email" error={errors.email}><SfInput required type="email" autoComplete="email" value={form.email} onChange={set("email")} aria-invalid={Boolean(errors.email)} /></SfField>
          <SfField label="Phone (optional)" error={errors.phone}><SfInput type="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} /></SfField>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-lg font-bold">Delivery address</legend>
          <SfField label="Address line 1" error={errors.line1} className="sm:col-span-2"><SfInput required autoComplete="address-line1" value={form.line1} onChange={set("line1")} /></SfField>
          <SfField label="Address line 2 (optional)" className="sm:col-span-2"><SfInput autoComplete="address-line2" value={form.line2} onChange={set("line2")} /></SfField>
          <SfField label="City" error={errors.city}><SfInput required autoComplete="address-level2" value={form.city} onChange={set("city")} /></SfField>
          <SfField label="State" error={errors.state}><SfInput required autoComplete="address-level1" value={form.state} onChange={set("state")} /></SfField>
          <SfField label="PIN code" error={errors.pincode}><SfInput required inputMode="numeric" maxLength={6} autoComplete="postal-code" value={form.pincode} onChange={set("pincode")} /></SfField>
        </fieldset>
        {submitError && <SfNotice tone="error" role="alert">{submitError}</SfNotice>}
        <div><SfButton type="submit" disabled={submitting || !cart.canCheckout}>{submitting ? "Placing order…" : "Continue to sandbox payment"}</SfButton></div>
      </form>
      <aside aria-label="Order summary" className="h-fit lg:sticky lg:top-24">
        <SfCard className="flex flex-col gap-3">
          <h2 className="text-lg font-bold">Your order</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {cart.lines.map((l) => <li key={l.variantId} className="flex justify-between gap-2"><span className="truncate">{l.qty} × {l.name}</span><span>{formatPaise(l.linePaise)}</span></li>)}
          </ul>
          <Totals cart={cart} />
        </SfCard>
      </aside>
    </div>
  );
}
