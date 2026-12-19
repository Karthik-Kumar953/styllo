import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Building2, UserRound } from "lucide-react";
import AppShell from "./AppShell.jsx";
import { useAuth } from "./auth.jsx";
import { homeForRole, safeNext } from "./paths.js";
import { FormField, Notice, TextInput } from "./ui/index.jsx";
import { MirrorButton, PanelCard } from "../mirror/ui.jsx";
import { validateAuthForm } from "./authValidation.js";

/** /login and /login?mode=register[&next=/path][&type=merchant]. */
export default function AuthPage() {
  return (
    <AppShell>
      <AuthForm />
    </AppShell>
  );
}

function AuthForm() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const auth = useAuth();
  const mode = params.get("mode") === "register" ? "register" : "login";
  const next = params.get("next");
  const [accountType, setAccountType] = useState(params.get("type") === "merchant" ? "merchant" : "customer");
  const [form, setForm] = useState({ name: "", email: "", password: "", businessName: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (auth.isAuthenticated && !busy) return <Navigate to={safeNext(next, homeForRole(auth.role))} replace />;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const switchMode = (m) => {
    const p = new URLSearchParams(params);
    if (m === "register") p.set("mode", "register");
    else p.delete("mode");
    setParams(p, { replace: true });
    setErrors({});
    setFormError(null);
  };

  async function submit(e) {
    e.preventDefault();
    const v = validateAuthForm(mode, { ...form, accountType });
    setErrors(v);
    setFormError(null);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      const user =
        mode === "login"
          ? await auth.login(form.email.trim(), form.password)
          : await auth.register({
              name: form.name.trim(),
              email: form.email.trim(),
              password: form.password,
              accountType,
              ...(accountType === "merchant" ? { businessName: form.businessName.trim() } : {}),
            });
      navigate(safeNext(next, homeForRole(user?.role)), { replace: true });
    } catch (err) {
      setFormError(err?.message || "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  const isRegister = mode === "register";
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <PanelCard eyebrow={isRegister ? "Create account" : "Welcome back"} title={isRegister ? "Join Styllo" : "Sign in to Styllo"}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {isRegister && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-xs font-semibold text-zinc-300">I am a</legend>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: "customer", label: "Shopper", icon: UserRound },
                  { value: "merchant", label: "Business", icon: Building2 },
                ].map(({ value, label, icon: Icon }) => (
                  <label
                    key={value}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary-300 ${
                      accountType === value
                        ? "border-primary-400/60 bg-primary-600/20 text-white"
                        : "border-white/10 text-zinc-400 hover:bg-white/[0.04]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="accountType"
                      value={value}
                      checked={accountType === value}
                      onChange={() => setAccountType(value)}
                      className="sr-only"
                    />
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {isRegister && (
            <FormField label="Your name" required error={errors.name}>
              <TextInput value={form.name} onChange={set("name")} autoComplete="name" />
            </FormField>
          )}
          {isRegister && accountType === "merchant" && (
            <FormField
              label="Business name"
              required
              error={errors.businessName}
              hint="You become the owner and can add stores and staff later."
            >
              <TextInput value={form.businessName} onChange={set("businessName")} autoComplete="organization" />
            </FormField>
          )}
          <FormField label="Email" required error={errors.email}>
            <TextInput type="email" inputMode="email" value={form.email} onChange={set("email")} autoComplete="email" />
          </FormField>
          <FormField label="Password" required error={errors.password} hint={isRegister ? "At least 8 characters." : undefined}>
            <TextInput
              type="password"
              value={form.password}
              onChange={set("password")}
              autoComplete={isRegister ? "new-password" : "current-password"}
            />
          </FormField>
          {formError && (
            <Notice tone="error" role="alert">
              {formError}
            </Notice>
          )}
          <MirrorButton type="submit" variant="primary" disabled={busy}>
            {busy ? "Please wait…" : isRegister ? "Create account" : "Sign in"}
          </MirrorButton>
        </form>
        <p className="text-center text-sm text-zinc-400">
          {isRegister ? "Already have an account?" : "New to Styllo?"}{" "}
          <button
            type="button"
            onClick={() => switchMode(isRegister ? "login" : "register")}
            className="cursor-pointer font-semibold text-primary-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary-300"
          >
            {isRegister ? "Sign in" : "Create an account"}
          </button>
        </p>
      </PanelCard>
      <p className="text-center text-xs text-zinc-500">
        <Link to="/" className="underline-offset-2 hover:underline">
          Back to Styllo
        </Link>
      </p>
    </div>
  );
}
