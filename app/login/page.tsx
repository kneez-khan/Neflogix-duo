"use client";
import "./login.css";
import { LogoWordmark } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, BarChart3, Briefcase, Eye, EyeOff, Info, Lock, LogIn, Mail, ShieldCheck, Truck, UserCog, Users, Zap } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { ApiError } from "@/lib/api/client";
import { validate, v } from "@/lib/validation";
import { useForm } from "@/components/ui";
import { DEMO_PASSWORD } from "@/lib/mock/data";
import { ROLE_LABEL } from "@/lib/rbac";
import type { Role } from "@/lib/types";

const DEMO: { role: Role; email: string; icon: typeof Users }[] = [
  { role: "admin", email: "admin@demo.pk", icon: Users }, { role: "finance", email: "finance@demo.pk", icon: Briefcase },
  { role: "ops", email: "ops@demo.pk", icon: Truck }, { role: "viewer", email: "viewer@demo.pk", icon: UserCog },
];

function Brand() {
  return (
    <div className="lx-brand">
      <div><LogoWordmark height={34} /><span>COD Reconciliation</span></div>
    </div>
  );
}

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
    <form className="lx-card" onSubmit={submit} noValidate>
      <Brand />
      <h1>Sign in</h1>
      <p className="lx-sub">Welcome back. Sign in to reconcile your courier settlements.</p>

      {reason === "expired" && <div className="lx-alert warn"><Info size={20} />Your session expired. Please sign in again.</div>}
      {reason === "signed_out" && <div className="lx-alert"><Info size={20} />You have been signed out.</div>}
      {formError && <div className="lx-alert err" role="alert"><AlertCircle size={20} />{formError}</div>}

      <label className="lx-label" htmlFor="email">Work email</label>
      <div className={"lx-input" + (errors.email ? " bad" : "")}>
        <Mail size={20} />
        <input type="email" autoComplete="email" placeholder="you@company.com" {...bind("email")} />
      </div>
      {errors.email && <p className="lx-err">{errors.email}</p>}

      <label className="lx-label" htmlFor="password">Password</label>
      <div className={"lx-input" + (errors.password ? " bad" : "")}>
        <Lock size={20} />
        <input type={show ? "text" : "password"} autoComplete="current-password" placeholder="••••••••" {...bind("password")} />
        <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"}>{show ? <Eye size={20} /> : <EyeOff size={20} />}</button>
      </div>
      {errors.password && <p className="lx-err">{errors.password}</p>}

      <label className="lx-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /><span />Keep me signed in for 8 hours</label>

      <button className="lx-btn" type="submit" disabled={busy}>
        {busy ? <><span className="lx-spin" />Signing in…</> : <><LogIn size={19} />Sign In<ArrowRight size={18} /></>}
      </button>

      <div className="lx-or"><span>or continue with a demo account</span></div>
      <div className="lx-demo">
        {DEMO.map(({ role, email, icon: I }) => (
          <button type="button" key={role} onClick={() => { setValues({ email, password: DEMO_PASSWORD }); setErrors({}); setFormError(null); }}>
            <I size={22} /><span><b>{ROLE_LABEL[role]}</b><small>{email}</small></span>
          </button>
        ))}
      </div>
      <p className="lx-note">Demo mode · password <code>{DEMO_PASSWORD}</code> · sign-in runs against an in-browser mock API.</p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="lx">
      <ThemeToggle className="lx-theme" />
      <section className="lx-hero">
        <div className="lx-top">
          <Brand />
          <span className="lx-pill"><ShieldCheck size={20} />Secure &amp; Reliable</span>
        </div>
        <h2>Know exactly what your couriers <em>owe you.</em></h2>
        <p className="lx-lead">Match every COD order to its settlement, catch overcharged fees and missing payouts, and see your true margin after returns.</p>
        <div className="lx-feats">
          {[{ i: BarChart3, t: "Track Settlements", d: "In Real-Time" }, { i: ShieldCheck, t: "Find Discrepancies", d: "Instantly" }, { i: Zap, t: "Maximize Profit", d: "With Confidence" }]
            .map(({ i: I, t, d }) => <div key={t}><I size={30} /><b>{t}</b><span>{d}</span></div>)}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lx-art" src="/brand/login-illustration.png" alt="MarginX delivery truck and parcels" />
      </section>
      <main className="lx-side"><Suspense><LoginForm /></Suspense></main>
    </div>
  );
}
