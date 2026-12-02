"use client";
import { useEffect, useState } from "react";
import { Database, FlaskConical, KeyRound, Lock, LogOut, RefreshCw } from "lucide-react";
import { useApi, useMutation, useApp } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can, ROLE_LABEL } from "@/lib/rbac";
import { API_BASE_URL, API_MODE, getDemoCondition, setDemoCondition, type DemoCondition } from "@/lib/api/client";
import { validate, v } from "@/lib/validation";
import type { Business } from "@/lib/types";
import { AlertSettings } from "@/components/AlertSettings";
import { AdminGeminiSettings } from "@/components/architect/AdminGeminiSettings";
import { Button, Card, ErrorState, Field, PageHead, Skeleton, Switch, Tabs, useForm } from "@/components/ui";

type Tab = "business" | "account" | "notifications" | "security" | "ai" | "developer";

export default function SettingsPage() {
  const { session } = useAuth();
  const isAdmin = session?.user.role === "admin";
  const [tab, setTab] = useState<Tab>("business");
  useEffect(() => { const t = new URLSearchParams(window.location.search).get("tab") as Tab | null; if (t) setTab(t); }, []);
  const options: { value: Tab; label: string }[] = [
    { value: "business", label: "Business profile" },
    { value: "account", label: "Account" },
    { value: "notifications", label: "Notifications" },
    { value: "security", label: "Security" },
    ...(isAdmin ? [{ value: "ai" as const, label: "AI & Gemini" }] : []),
    { value: "developer", label: "Demo & API" },
  ];
  return (
    <>
      <PageHead title="Settings" sub="Business profile, your account, notifications, AI configuration and security" />
      <div style={{ marginBottom: 16 }}>
        <Tabs value={tab} onChange={setTab} options={options} />
      </div>
      {tab === "business" && <BusinessTab />}
      {tab === "account" && <AccountTab />}
      {tab === "notifications" && <NotificationsTab />}
      {tab === "security" && <SecurityTab />}
      {tab === "ai" && isAdmin && <AdminGeminiSettings />}
      {tab === "developer" && <DeveloperTab />}
    </>
  );
}

function BusinessTab() {
  const { session } = useAuth(); const editable = can(session?.user.role, "business:edit");
  const { data, error, loading, retry } = useApi<Business>("/business");
  const { values, setValues, errors, setErrors, bind } = useForm({ name: "", tolerance: "", slaDays: "", writeOffLimit: "" });
  const { run, busy } = useMutation();
  useEffect(() => { if (data) setValues({ name: data.name, tolerance: String(data.tolerance), slaDays: String(data.slaDays), writeOffLimit: String(data.writeOffLimit) }); }, [data, setValues]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, { name: [v.required("Business name"), v.maxLen(80)], tolerance: [v.required("Tolerance"), v.range(0, 1000, "Tolerance")], slaDays: [v.required("SLA"), v.range(1, 90, "SLA days")], writeOffLimit: [v.required("Limit"), v.nonNegativeAmount("Write-off limit")] });
    setErrors(errs); if (Object.keys(errs).length) return;
    const r = await run("PATCH", "/business", { name: values.name, tolerance: Number(values.tolerance), slaDays: Number(values.slaDays), writeOffLimit: Number(values.writeOffLimit) }, "Business settings saved; reconciliation re-run");
    if (!r.ok) setErrors(r.error.fields);
  }
  if (error) return <div className="card"><ErrorState error={error} onRetry={retry} /></div>;
  return (
    <Card title="Business profile" sub={editable ? "These rules drive reconciliation (README BR-05, BR-06, BR-09)." : "Only Admins can change business settings."}>
      {loading ? <div style={{ display: "grid", gap: 12 }}><Skeleton h={40} /><Skeleton h={40} /></div> :
        <form onSubmit={save} noValidate>
          <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="form-grid">
              <Field className="full" label="Business name" htmlFor="name" error={errors.name}><input className="input" {...bind("name")} /></Field>
              <Field label="Currency" htmlFor="cur" hint="Set when the business is created"><input id="cur" className="input" value={data?.currency ?? ""} disabled /></Field>
              <Field label="Variance tolerance" htmlFor="tolerance" error={errors.tolerance} hint="Differences at or below this are auto-matched"><div className="input-wrap"><span className="prefix">PKR</span><input className="input" inputMode="decimal" {...bind("tolerance")} /></div></Field>
              <Field label="Settlement SLA (days)" htmlFor="slaDays" error={errors.slaDays} hint="After this, unsettled deliveries are flagged missing"><input className="input" inputMode="numeric" {...bind("slaDays")} /></Field>
              <Field label="Finance write-off limit" htmlFor="writeOffLimit" error={errors.writeOffLimit} hint="Above this, Admin approval is required"><div className="input-wrap"><span className="prefix">PKR</span><input className="input" inputMode="decimal" {...bind("writeOffLimit")} /></div></Field>
            </div>
          </fieldset>
          {editable && <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}><Button variant="primary" type="submit" loading={busy}>Save changes</Button></div>}
        </form>}
    </Card>
  );
}

function AccountTab() {
  const { session } = useAuth(); const { toast } = useApp();
  const { values, errors, setErrors, bind, reset } = useForm({ current: "", next: "", confirm: "" });
  const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  const isDemo = !!session?.user.email.toLowerCase().endsWith("@demo.pk");
  const rules = [
    { ok: values.next.length >= 8, label: "At least 8 characters" },
    { ok: /[A-Z]/.test(values.next), label: "An upper-case letter" },
    { ok: /[a-z]/.test(values.next), label: "A lower-case letter" },
    { ok: /[0-9]/.test(values.next), label: "A number" },
    { ok: !!values.next && values.next !== values.current, label: "Different from the current password" },
  ];
  async function change(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, { current: [v.required("Current password")], next: [v.required("New password"), v.strongPassword()], confirm: [v.required("Confirmation"), v.match("next", "the new password")] });
    if (!errs.next && values.next === values.current) errs.next = "Must differ from the current password.";
    setErrors(errs); if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      // 1) The server is authoritative: it checks the current password and stores the new hash.
      const res = await fetch("/api/v1/auth/password", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}) },
        body: JSON.stringify({ current: values.current, next: values.next }),
      }).catch(() => null);
      if (!res) { toast({ kind: "error", title: "Couldn't reach the server", body: "Your password was not changed. Check your connection and try again." }); return; }
      if (!res.ok) {
        const j = await res.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
        if (res.status === 401) { toast({ kind: "error", title: "Session expired", body: "Sign in again, then change your password." }); return; }
        setErrors({ current: j?.error?.code === "INVALID_PASSWORD" ? (isDemo ? "Demo accounts have a fixed password and can't be changed." : "Current password is incorrect.") : (j?.error?.message ?? "Could not update password.") });
        return;
      }
      // 2) Keep this browser's sign-in copy in line with the server.
      const { api } = await import("@/lib/api/client");
      await api.post("/auth/password", { current: values.current, next: values.next, serverVerified: true }, { silent: true }).catch(() => { /* server already updated */ });
      reset();
      toast({ kind: "success", title: "Password updated", body: "Use your new password the next time you sign in." });
    } finally { setBusy(false); }
  }
  const pw = (k: "current" | "next" | "confirm", auto: string) => <input className="input" type={show ? "text" : "password"} autoComplete={auto} disabled={isDemo} {...bind(k)} />;
  return (
    <div className="grid half">
      <Card title="Profile">
        <dl className="dl"><dt>Name</dt><dd>{session?.user.name}</dd><dt>Email</dt><dd>{session?.user.email}</dd><dt>Role</dt><dd>{session && ROLE_LABEL[session.user.role]}</dd><dt>Business</dt><dd>{session?.business.name}</dd></dl>
        <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>Your role is set by an Admin in Team &amp; Roles.</p>
      </Card>
      <Card title="Change password" sub="If an Admin gave you a temporary password, replace it here.">
        {isDemo && <div className="alert info" style={{ marginBottom: 14 }}><span>You're signed in with a shared demo account, so its password can't be changed. Accounts created by an Admin can change theirs here.</span></div>}
        <form onSubmit={change} noValidate style={{ display: "grid", gap: 14 }}>
          <Field label="Current password" htmlFor="current" error={errors.current}>{pw("current", "current-password")}</Field>
          <Field label="New password" htmlFor="next" error={errors.next}>{pw("next", "new-password")}</Field>
          {values.next && <ul style={{ listStyle: "none", margin: "-4px 0 0", padding: 0, display: "grid", gap: 4, fontSize: 12.5 }} aria-label="Password requirements">
            {rules.map(r => <li key={r.label} className={r.ok ? "pos" : "muted"} style={{ display: "flex", gap: 6, alignItems: "center" }}>{r.ok ? "✓" : "○"} {r.label}</li>)}
          </ul>}
          <Field label="Confirm new password" htmlFor="confirm" error={errors.confirm}>{pw("confirm", "new-password")}</Field>
          <label className="check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Show passwords</label>
          <div><Button variant="primary" type="submit" loading={busy} disabled={isDemo} icon={<KeyRound size={16} />}>Update password</Button></div>
        </form>
      </Card>
    </div>
  );
}

const PREFS = [
  { key: "missing", label: "Missing settlements", desc: "When a delivered order passes the settlement SLA" },
  { key: "high", label: "High-severity variances", desc: "Variances of PKR 1,000 or more" },
  { key: "dispute", label: "Dispute updates", desc: "When a dispute is recovered or written off" },
  { key: "weekly", label: "Weekly margin digest", desc: "Monday summary of leak, RTO and margin" },
];
function NotificationsTab() {
  const { toast } = useApp();
  const [prefs, setPrefs] = useState<Record<string, boolean>>({ missing: true, high: true, dispute: true, weekly: false });
  useEffect(() => { try { const p = localStorage.getItem("mlg_prefs"); if (p) setPrefs(JSON.parse(p)); } catch { /* ignore */ } }, []);
  const set = (k: string, val: boolean) => { const n = { ...prefs, [k]: val }; setPrefs(n); try { localStorage.setItem("mlg_prefs", JSON.stringify(n)); } catch { /* ignore */ } toast({ kind: "success", title: "Preference saved", body: "Stored in this browser only (demo)." }); };
  return (
    <div className="stack">
    <AlertSettings />
    <Card title="Email notifications" sub="Choose which alerts you receive">
      {PREFS.map(p => <div key={p.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
        <div><b>{p.label}</b><div className="muted" style={{ fontSize: 13 }}>{p.desc}</div></div>
        <Switch checked={!!prefs[p.key]} onChange={v => set(p.key, v)} label={p.label} />
      </div>)}
    </Card>
    </div>
  );
}

function SecurityTab() {
  const { session, logout } = useAuth();
  const mins = session ? Math.max(0, Math.round((session.expiresAt - Date.now()) / 60000)) : 0;
  return (
    <div className="grid half">
      <Card title="Current session">
        <dl className="dl"><dt>Signed in as</dt><dd>{session?.user.email}</dd><dt>Expires in</dt><dd>{mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}</dd><dt>Token storage</dt><dd>Browser storage (demo). Planned: httpOnly cookie.</dd></dl>
        <Button style={{ marginTop: 16 }} icon={<LogOut size={16} />} onClick={() => logout("manual")}>Sign out</Button>
      </Card>
      <Card title="Security controls" sub="Status of each control: implemented in this demo vs planned for the backend">
        {[["Route guards (auth + role)", "Implemented (frontend)"], ["API role checks", "Implemented in mock API; planned server-side"], ["Session expiry & 401 handling", "Implemented"], ["Row Level Security", "Planned (Supabase)"], ["Rate limiting", "Planned (Upstash)"], ["Two-factor authentication", "Not in MVP scope"]].map(([k, s]) =>
          <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderBottom: "1px solid var(--border)", fontSize: 13.5 }}>
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}><Lock size={14} className="muted" />{k}</span>
            <span className={s.startsWith("Implemented") ? "pos" : "muted"} style={{ textAlign: "right" }}>{s}</span></div>)}
      </Card>
    </div>
  );
}

function DeveloperTab() {
  const { toast, bump } = useApp();
  const { session } = useAuth();
  const [cond, setCond] = useState<DemoCondition>("normal");
  const [sbHealth, setSbHealth] = useState<{ configured: boolean; connected: boolean; schemaReady: boolean; hasSecretKey: boolean; projectHost?: string; message: string } | null>(null);
  const [checkingSb, setCheckingSb] = useState(false);

  const checkSupabase = async () => {
    setCheckingSb(true);
    try {
      const res = await fetch("/api/v1/health/supabase", {
        headers: session?.token ? { Authorization: `Bearer ${session.token}` } : undefined,
        credentials: "include",
      });
      if (res.ok) setSbHealth(await res.json());
    } catch { /* ignore */ }
    finally { setCheckingSb(false); }
  };

  useEffect(() => { setCond(getDemoCondition()); void checkSupabase(); }, []);
  const opts: { v: DemoCondition; l: string; d: string }[] = [
    { v: "normal", l: "Normal", d: "Mock API responds normally" }, { v: "slow", l: "Slow network", d: "2.5 s latency: shows skeleton loaders" },
    { v: "empty", l: "Empty data", d: "List endpoints return no rows: shows empty states" }, { v: "server_error", l: "Server error (500)", d: "Shows error states with retry" },
    { v: "rate_limited", l: "Rate limited (429)", d: "Shows rate-limit message" }, { v: "offline", l: "Offline", d: "Network failure handling" },
  ];
  return (
    <div className="stack">
      <Card
        title={<span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Database size={16} /> Supabase Connection</span>}
        sub="Postgres, Auth, RLS, and Storage integration status"
        actions={<Button size="sm" loading={checkingSb} icon={<RefreshCw size={14} />} onClick={checkSupabase}>Test Connection</Button>}
      >
        {sbHealth ? (
          <div className="stack" style={{ gap: 12 }}>
            <dl className="dl">
              <dt>Configured</dt><dd className={sbHealth.configured ? "pos" : "muted"}>{sbHealth.configured ? `Yes (${sbHealth.projectHost ?? "connected"})` : "Not configured yet"}</dd>
              <dt>Auth &amp; API</dt><dd className={sbHealth.connected ? "pos" : "muted"}>{sbHealth.connected ? "Connected" : "Inactive (using local fallback)"}</dd>
              <dt>Schema &amp; RLS</dt><dd className={sbHealth.schemaReady ? "pos" : "muted"}>{sbHealth.schemaReady ? "Tables ready" : "Run supabase/migrations/001_initial_schema.sql"}</dd>
              <dt>Secret Key</dt><dd>{sbHealth.hasSecretKey ? "Configured (server-only)" : "Optional (needed for admin user sync)"}</dd>
            </dl>
            <div className={`alert ${sbHealth.schemaReady ? "info" : "warn"}`}>
              <Database size={16} style={{ flex: "none", marginTop: 2 }} />
              <span>{sbHealth.message}</span>
            </div>
          </div>
        ) : <Skeleton h={90} />}
      </Card>
      <div className="grid half">
        <Card title="Simulate API conditions" sub="Exercise loading, empty and error states. Applies to data requests, not sign-in.">
          <div style={{ display: "grid", gap: 8 }}>
            {opts.map(o => <label key={o.v} className="card" style={{ display: "flex", gap: 12, padding: 12, cursor: "pointer", borderColor: cond === o.v ? "var(--accent)" : undefined }}>
              <input type="radio" name="cond" checked={cond === o.v} style={{ accentColor: "var(--accent)" }} onChange={() => { setCond(o.v); setDemoCondition(o.v); bump(); toast({ kind: "info", title: `API condition: ${o.l}` }); }} />
              <div><b>{o.l}</b><div className="muted" style={{ fontSize: 13 }}>{o.d}</div></div></label>)}
          </div>
        </Card>
        <Card title="API client" sub="lib/api/client.ts">
          <dl className="dl"><dt>Mode</dt><dd>{API_MODE === "mock" ? "Mock (in-browser, demo data)" : "Live"}</dd><dt>Base URL</dt><dd className="mono">{API_BASE_URL}</dd><dt>Timeout</dt><dd>30 s</dd>
            <dt>Interceptors</dt><dd>Auth header, request ID, JSON headers · 400/401/403/404/409/422/429/5xx/network mapping</dd></dl>
          <div className="alert info" style={{ marginTop: 16 }}><FlaskConical size={16} style={{ flex: "none", marginTop: 2 }} /><span>Set <span className="mono">NEXT_PUBLIC_API_MODE=live</span> to send the same requests to the real <span className="mono">/api/v1</span> backend once it exists.</span></div>
        </Card>
      </div>
    </div>
  );
}
