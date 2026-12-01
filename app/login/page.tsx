"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, Eye, EyeOff, Info, ShieldAlert, ShieldCheck, TrendingDown, Wallet } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { ApiError } from "@/lib/api/client";
import { validate, v } from "@/lib/validation";
import { Button, Field, useForm } from "@/components/ui";
import { DEMO_PASSWORD } from "@/lib/mock/data";
import { ROLE_LABEL } from "@/lib/rbac";
import type { Role } from "@/lib/types";

const DEMO: { role: Role; email: string }[] = [
  { role: "admin", email: "admin@demo.pk" }, { role: "finance", email: "finance@demo.pk" },
  { role: "ops", email: "ops@demo.pk" }, { role: "viewer", email: "viewer@demo.pk" },
];

function LoginForm() {
  const router = useRouter(); const params = useSearchParams();
  const { login } = useAuth();
  const { values, setValues, errors, setErrors, bind } = useForm({ email: "", password: "" });
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const reason = params.get("reason");

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setFormError(null);
    const errs = validate(values, { email: [v.required("Email"), v.email()], password: [v.required("Password"), v.password()] });
    setErrors(errs); if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await login(values.email.trim(), values.password, remember);
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
    } catch (err) {
      const a = err as ApiError;
      setFormError(a.code === "INVALID_CREDENTIALS" ? "Email or password is incorrect." : a.message);
      setBusy(false);
    }
  }

  return (
    <form className="auth-card" onSubmit={submit} noValidate>
      <div className="brand" style={{ padding: 0, border: 0, height: "auto", marginBottom: 28 }}>
        <span className="brand-mark"><ShieldAlert size={17} /></span><span>Margin Leak Guard<small>COD reconciliation</small></span>
      </div>
      <h1 style={{ fontSize: 24, fontWeight: 650 }}>Sign in</h1>
      <p className="muted" style={{ margin: "6px 0 22px" }}>Welcome back. Sign in to reconcile your courier settlements.</p>

      {reason === "expired" && <div className="alert warn" style={{ marginBottom: 16 }}><Info size={16} style={{ flex: "none", marginTop: 2 }} />Your session expired. Please sign in again to continue.</div>}
      {reason === "signed_out" && <div className="alert info" style={{ marginBottom: 16 }}><Info size={16} style={{ flex: "none", marginTop: 2 }} />You have been signed out.</div>}
      {formError && <div className="alert err" role="alert" style={{ marginBottom: 16 }}><AlertCircle size={16} style={{ flex: "none", marginTop: 2 }} />{formError}</div>}

      <div style={{ display: "grid", gap: 16 }}>
        <Field label="Work email" htmlFor="email" error={errors.email}>
          <input className="input" type="email" autoComplete="email" placeholder="you@company.com" {...bind("email")} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password}>
          <div className="input-wrap">
            <input className="input" type={show ? "text" : "password"} autoComplete="current-password" placeholder="••••••••" style={{ paddingRight: 44 }} {...bind("password")} />
            <button type="button" className="btn ghost sm icon adorn" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </Field>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />Keep me signed in for 8 hours</label>
        </div>
        <Button variant="primary" type="submit" loading={busy} style={{ height: 42 }}>{busy ? "Signing in…" : <>Sign in <ArrowRight size={16} /></>}</Button>
      </div>

      <div style={{ marginTop: 28 }}>
        <div className="section-t" style={{ marginTop: 0 }}>Demo accounts · password <span className="mono">{DEMO_PASSWORD}</span></div>
        <div className="demo-accounts">
          {DEMO.map(d => <button type="button" key={d.role} onClick={() => { setValues({ email: d.email, password: DEMO_PASSWORD }); setErrors({}); setFormError(null); }}>
            <b>{ROLE_LABEL[d.role]}</b><br /><span className="muted">{d.email}</span></button>)}
        </div>
        <p className="faint" style={{ fontSize: 12, marginTop: 12 }}>Demo mode: sign-in is handled by an in-browser mock API. Without “Keep me signed in”, sessions expire after 30 minutes.</p>
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="auth">
      <aside className="auth-side">
        <div style={{ position: "relative", zIndex: 1 }}>
          <div style={{ fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "#98a2b3", fontWeight: 600 }}>For COD-first e-commerce teams</div>
          <h2 style={{ fontSize: 34, lineHeight: 1.15, marginTop: 14, color: "#fff", maxWidth: 460 }}>Know exactly what your couriers owe you.</h2>
          <p style={{ color: "#98a2b3", maxWidth: 440, fontSize: 15 }}>Match every COD order to its settlement, catch overcharged fees and missing payouts, and see your true margin after returns.</p>
        </div>
        <div style={{ display: "grid", gap: 14, position: "relative", zIndex: 1, maxWidth: 440 }}>
          {[{ i: Wallet, t: "Settlement matching", d: "Expected vs received for every tracking number" },
            { i: TrendingDown, t: "Margin leak detection", d: "Weight disputes, fee overcharges, missing payouts" },
            { i: ShieldCheck, t: "Audit-ready", d: "Role-based access and a full dispute trail" }].map(({ i: I, t, d }) =>
            <div key={t} style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
              <span style={{ width: 36, height: 36, borderRadius: 9, background: "rgba(255,255,255,.08)", display: "grid", placeItems: "center", flex: "none" }}><I size={18} /></span>
              <div><b style={{ color: "#fff" }}>{t}</b><div style={{ color: "#98a2b3", fontSize: 13.5 }}>{d}</div></div></div>)}
        </div>
      </aside>
      <div className="auth-form"><Suspense><LoginForm /></Suspense></div>
    </div>
  );
}
