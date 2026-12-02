"use client";
import "./login.css";
import { LogoWordmark } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle, ArrowRight, BarChart3, Briefcase, Building2, Eye, EyeOff, Info, Lock, LogIn, Mail, Package, QrCode,
  ShieldCheck, Truck, User, UserCog, UserPlus, Users, Zap,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { ApiError } from "@/lib/api/client";
import { validate, v } from "@/lib/validation";
import { useForm } from "@/components/ui";
import { DEMO_PASSWORD } from "@/lib/mock/data";
import { homeFor, ROLE_LABEL } from "@/lib/rbac";
import type { Role } from "@/lib/types";

const DEMO: { role: Role; email: string; icon: typeof Users }[] = [
  { role: "admin", email: "admin@demo.pk", icon: Users }, { role: "finance", email: "finance@demo.pk", icon: Briefcase },
  { role: "ops", email: "ops@demo.pk", icon: Truck }, { role: "viewer", email: "viewer@demo.pk", icon: UserCog },
  { role: "warehouse", email: "warehouse@demo.pk", icon: Package }, { role: "courier", email: "courier@demo.pk", icon: QrCode },
];

function Brand() {
  return (
    <div className="lx-brand">
      <div><LogoWordmark height={34} /><span>COD Reconciliation</span></div>
    </div>
  );
}

function AuthCard() {
  const router = useRouter();
  const params = useSearchParams();
  const { login, signup } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  useEffect(() => { if (params.get("mode") === "signup") setMode("signup"); }, [params]);

  const signInForm = useForm({ email: "", password: "" });
  const signUpForm = useForm({ name: "", businessName: "", role: "admin", email: "", password: "", confirm: "" });

  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const reason = params.get("reason");

  const switchMode = (next: "signin" | "signup") => {
    setMode(next);
    setFormError(null);
    signInForm.setErrors({});
    signUpForm.setErrors({});
  };

  async function submitSignIn(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const errs = validate(signInForm.values, {
      email: [v.required("Email"), v.email()],
      password: [v.required("Password"), v.password()],
    });
    signInForm.setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const s = await login(signInForm.values.email.trim(), signInForm.values.password, remember);
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : homeFor(s.user.role));
    } catch (err) {
      const a = err as ApiError;
      setFormError(a.code === "INVALID_CREDENTIALS" ? "Email or password is incorrect." : a.message);
      setBusy(false);
    }
  }

  async function submitSignUp(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const errs = validate(signUpForm.values, {
      name: [v.required("Full name"), v.maxLen(80)],
      businessName: [v.required("Business / store name"), v.maxLen(100)],
      email: [v.required("Work email"), v.email()],
      password: [v.required("Password"), v.strongPassword()],
      confirm: [v.required("Confirm password"), v.match("password", "your password")],
    });
    signUpForm.setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const s = await signup({
        name: signUpForm.values.name.trim(),
        businessName: signUpForm.values.businessName.trim(),
        role: "admin",
        email: signUpForm.values.email.trim(),
        password: signUpForm.values.password,
        remember,
      });
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : homeFor(s.user.role));
    } catch (err) {
      const a = err as ApiError;
      if (a.fields && Object.keys(a.fields).length) signUpForm.setErrors(a.fields);
      else setFormError(a.message || "Could not create your account.");
      setBusy(false);
    }
  }

  return (
    <div className="lx-card">
      <div className="lx-card-top">
        <Brand />
        <div className="lx-tabs" role="tablist" aria-label="Authentication mode">
          <button type="button" role="tab" aria-selected={mode === "signin"} onClick={() => switchMode("signin")}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === "signup"} onClick={() => switchMode("signup")}>Create account</button>
        </div>
      </div>

      {mode === "signin" ? (
        <form onSubmit={submitSignIn} noValidate>
          <h1>Sign in</h1>
          <p className="lx-sub">Welcome back. Sign in to reconcile your courier settlements.</p>

          {reason === "expired" && <div className="lx-alert warn"><Info size={20} />Your session expired. Please sign in again.</div>}
          {reason === "signed_out" && <div className="lx-alert"><Info size={20} />You have been signed out.</div>}
          {formError && <div className="lx-alert err" role="alert"><AlertCircle size={20} />{formError}</div>}

          <label className="lx-label" htmlFor="email">Work email</label>
          <div className={"lx-input" + (signInForm.errors.email ? " bad" : "")}>
            <Mail size={20} />
            <input type="email" autoComplete="email" placeholder="you@company.com" {...signInForm.bind("email")} />
          </div>
          {signInForm.errors.email && <p className="lx-err">{signInForm.errors.email}</p>}

          <label className="lx-label" htmlFor="password">Password</label>
          <div className={"lx-input" + (signInForm.errors.password ? " bad" : "")}>
            <Lock size={20} />
            <input type={show ? "text" : "password"} autoComplete="current-password" placeholder="••••••••" {...signInForm.bind("password")} />
            <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"}>{show ? <Eye size={20} /> : <EyeOff size={20} />}</button>
          </div>
          {signInForm.errors.password && <p className="lx-err">{signInForm.errors.password}</p>}

          <label className="lx-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /><span />Keep me signed in for 8 hours</label>

          <button className="lx-btn" type="submit" disabled={busy}>
            {busy ? <><span className="lx-spin" />Signing in…</> : <><LogIn size={19} />Sign In<ArrowRight size={18} /></>}
          </button>

          <div className="lx-or"><span>or continue with a demo account</span></div>
          <div className="lx-demo">
            {DEMO.map(({ role, email, icon: I }) => (
              <button type="button" key={role} onClick={() => { signInForm.setValues({ email, password: DEMO_PASSWORD }); signInForm.setErrors({}); setFormError(null); }}>
                <I size={22} /><span><b>{ROLE_LABEL[role]}</b><small>{email}</small></span>
              </button>
            ))}
          </div>
          <p className="lx-note">Demo password <code>{DEMO_PASSWORD}</code> · New business? Use <b>Create account</b> above to set up your own workspace.</p>
        </form>
      ) : (
        <form onSubmit={submitSignUp} noValidate>
          <h1>Create account</h1>
          <p className="lx-sub">Set up your workspace login to manage COD settlements and margins.</p>

          {formError && <div className="lx-alert err" role="alert"><AlertCircle size={20} />{formError}</div>}

          <div className="lx-grid-2">
            <div>
              <label className="lx-label" htmlFor="name">Full name</label>
              <div className={"lx-input" + (signUpForm.errors.name ? " bad" : "")}>
                <User size={18} />
                <input type="text" autoComplete="name" placeholder="Ali Hassan" {...signUpForm.bind("name")} />
              </div>
              {signUpForm.errors.name && <p className="lx-err">{signUpForm.errors.name}</p>}
            </div>
            <div>
              <label className="lx-label" htmlFor="businessName">Business / store name</label>
              <div className={"lx-input" + (signUpForm.errors.businessName ? " bad" : "")}>
                <Building2 size={18} />
                <input type="text" autoComplete="organization" placeholder="Your store" {...signUpForm.bind("businessName")} />
              </div>
              {signUpForm.errors.businessName && <p className="lx-err">{signUpForm.errors.businessName}</p>}
            </div>
          </div>
          <p className="lx-note" style={{ marginTop: 0 }}>You'll be the <b>Admin</b> of this new workspace. Joining an existing team? Ask its Admin to add you from Team &amp; Roles.</p>

          <label className="lx-label" htmlFor="email">Work email</label>
          <div className={"lx-input" + (signUpForm.errors.email ? " bad" : "")}>
            <Mail size={18} />
            <input type="email" autoComplete="email" placeholder="you@company.com" {...signUpForm.bind("email")} />
          </div>
          {signUpForm.errors.email && <p className="lx-err">{signUpForm.errors.email}</p>}

          <div className="lx-grid-2">
            <div>
              <label className="lx-label" htmlFor="password">Password</label>
              <div className={"lx-input" + (signUpForm.errors.password ? " bad" : "")}>
                <Lock size={18} />
                <input type={show ? "text" : "password"} autoComplete="new-password" placeholder="8+ chars, A-z, 0-9" {...signUpForm.bind("password")} />
                <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"}>{show ? <Eye size={18} /> : <EyeOff size={18} />}</button>
              </div>
              {signUpForm.errors.password && <p className="lx-err">{signUpForm.errors.password}</p>}
            </div>
            <div>
              <label className="lx-label" htmlFor="confirm">Confirm password</label>
              <div className={"lx-input" + (signUpForm.errors.confirm ? " bad" : "")}>
                <Lock size={18} />
                <input type={show ? "text" : "password"} autoComplete="new-password" placeholder="Repeat password" {...signUpForm.bind("confirm")} />
              </div>
              {signUpForm.errors.confirm && <p className="lx-err">{signUpForm.errors.confirm}</p>}
            </div>
          </div>

          <label className="lx-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /><span />Keep me signed in for 8 hours</label>

          <button className="lx-btn" type="submit" disabled={busy}>
            {busy ? <><span className="lx-spin" />Creating account…</> : <><UserPlus size={19} />Create Account<ArrowRight size={18} /></>}
          </button>

          <p className="lx-note">Already have an account? <button type="button" className="lx-link" onClick={() => switchMode("signin")}>Sign in instead</button></p>
        </form>
      )}
    </div>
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
        <img className="lx-art" src="/brand/login-illustration.webp" alt="MarginX delivery truck and parcels" />
      </section>
      <main className="lx-side"><Suspense><AuthCard /></Suspense></main>
    </div>
  );
}
