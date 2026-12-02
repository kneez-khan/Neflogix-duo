"use client";
import { useState } from "react";
import { Check, Minus, UserPlus, Users } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import { validate, v } from "@/lib/validation";
import type { Role, User } from "@/lib/types";
import { Badge, Button, Card, DataTable, DemoNote, EmptyState, ErrorState, Field, Modal, PageHead, StatusBadge, TableSkeleton, useForm, type Column } from "@/components/ui";

const ROLES: Role[] = ["admin", "finance", "ops", "viewer", "warehouse", "courier"];
const ROLE_TONE: Record<Role, string> = { admin: "accent", finance: "violet", ops: "info", viewer: "", warehouse: "warn", courier: "pos", superadmin: "neg" };
// README §4 permission matrix
const MATRIX: [string, Role[]][] = [
  ["Manage users & roles", ["admin"]], ["Configure couriers & rate cards", ["admin", "finance"]],
  ["Upload orders / settlements", ["admin", "finance", "ops"]], ["Run reconciliation", ["admin", "finance", "ops"]],
  ["View exceptions", ["admin", "finance", "ops", "viewer"]], ["Add notes / raise disputes", ["admin", "finance", "ops"]],
  ["Resolve dispute as Recovered", ["admin", "finance"]], ["Approve write-off", ["admin", "finance"]],
  ["Close / lock a period", ["admin", "finance"]], ["View margin & profit reports", ["admin", "finance", "viewer"]],
  ["Export reports", ["admin", "finance", "ops", "viewer"]], ["View audit log", ["admin", "finance"]],
  // MarginX ScanProof (lib/scanproof/model.ts SP_ACTIONS / PROOF_ROLES)
  ["ScanProof · generate, regenerate & revoke QR codes", ["admin", "ops"]], ["ScanProof · print parcel labels", ["admin", "ops", "warehouse"]],
  ["ScanProof · scan parcels", ["admin", "ops", "warehouse", "courier"]], ["ScanProof · packing & return proof", ["admin", "ops", "warehouse"]],
  ["ScanProof · dispatch / handover proof", ["admin", "ops", "warehouse", "courier"]], ["ScanProof · delivery proof & delivery statuses", ["admin", "ops", "courier"]],
  ["ScanProof · view evidence photos", ["admin", "finance", "ops", "warehouse", "courier"]], ["ScanProof · verify / reject evidence", ["admin", "finance"]],
  ["ScanProof · manage evidence disputes", ["admin", "finance"]], ["ScanProof · settings & remove evidence", ["admin"]],
];

export default function TeamPage() {
  const { session } = useAuth();
  const { data, error, loading, retry } = useApi<User[]>("/users");
  const couriers = useApi<{ id: string; name: string }[]>("/couriers");
  const [invite, setInvite] = useState(false); const [edit, setEdit] = useState<User | null>(null);

  const cols: Column<User>[] = [
    { key: "name", header: "Member", sort: u => u.name, render: u => <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <span style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--surface-3)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12, flex: "none" }}>{u.name.split(" ").map(s => s[0]).join("").slice(0, 2)}</span>
      <div><div className="strong">{u.name}{u.id === session?.user.id && <span className="faint"> (you)</span>}</div><div className="sub">{u.email}</div></div></div> },
    { key: "role", header: "Role", sort: u => u.role, render: u => <><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge>{u.courierId && <div className="sub">{couriers.data?.find(c => c.id === u.courierId)?.name ?? u.courierId}</div>}</> },
    { key: "status", header: "Status", sort: u => u.status, render: u => <StatusBadge s={u.status} /> },
    { key: "last", header: "Last active", hideSm: true, sort: u => u.lastActive, render: u => date(u.lastActive) },
    { key: "act", header: "", align: "right", render: u => <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
      {u.status === "Invited" && session?.user.role === "admin" && <ApproveMember user={u} onDone={retry} />}
      <Button size="sm" onClick={e => { e.stopPropagation(); setEdit(u); }}>Edit role</Button>
    </div> },
  ];

  return (
    <>
      <PageHead title="Team & Roles" sub="Invite teammates and control what each role can see and do"
        actions={<Button variant="primary" icon={<UserPlus size={16} />} onClick={() => setInvite(true)}>Add member</Button>} />
      <DemoNote />
      <div className="stack">
        <Card pad={false} title="Members" sub="Each user belongs to exactly one business">
          <div style={{ height: 12 }} />
          {error ? <ErrorState error={error} onRetry={retry} /> : loading ? <TableSkeleton cols={5} rows={5} /> :
            <DataTable rows={data ?? []} columns={cols} rowKey={u => u.id} empty={<EmptyState icon={<Users size={22} />} title="No team members" body="Invite your finance and operations colleagues." />} />}
        </Card>
        <Card pad={false} title="Permissions overview" sub="Enforced by the API and database. The interface only hides actions a role can’t use.">
          <div className="table-scroll" style={{ marginTop: 12 }}><table className="dt">
            <thead><tr><th>Permission</th>{ROLES.map(r => <th key={r} style={{ textAlign: "center" }}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>{MATRIX.map(([p, rs]) => <tr key={p}><td>{p}</td>{ROLES.map(r => <td key={r} style={{ textAlign: "center" }}>
              {rs.includes(r) ? <Check size={16} className="pos" aria-label="Allowed" /> : <Minus size={16} className="faint" aria-label="Not allowed" />}</td>)}</tr>)}</tbody>
          </table></div>
        </Card>
      </div>
      {invite && <InviteModal onClose={() => setInvite(false)} />}
      {edit && <EditRole user={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function InviteModal({ onClose }: { onClose: () => void }) {
  const { values, errors, setErrors, bind, setValues } = useForm({ name: "", email: "", role: "ops", courierId: "", password: "" });
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const genPassword = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ", b = "abcdefghijkmnpqrstuvwxyz", d = "23456789", all = a + b + d; const r = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
    const pw = [r(a), r(b), r(d), ...Array.from({ length: 9 }, () => r(all))].sort(() => crypto.getRandomValues(new Uint8Array(1))[0] - 128).join(""); setValues(x => ({ ...x, password: pw })); };
  const couriers = useApi<{ id: string; name: string }[]>("/couriers");
  const { run, busy } = useMutation();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, { name: [v.required("Name"), v.maxLen(60)], email: [v.required("Email"), v.email()], role: [v.required("Role")], password: [v.required("Temporary password"), v.strongPassword()], ...(values.role === "courier" ? { courierId: [v.required("Courier company")] } : {}) });
    setErrors(errs); if (Object.keys(errs).length) return;
    const id = `usr_${Array.from(crypto.getRandomValues(new Uint8Array(5)), x => x.toString(16).padStart(2, "0")).join("")}`;
    // 1) Server login (signed sessions, AI assistant, integrations). 2) Portal workspace record.
    const token = (() => { try { const raw = sessionStorage.getItem("mlg_session") ?? localStorage.getItem("mlg_session"); return raw ? (JSON.parse(raw) as { token?: string }).token : undefined; } catch { return undefined; } })();
    const srv = await fetch("/api/v1/users", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ id, name: values.name, email: values.email, password: values.password, role: values.role }) }).catch(() => null);
    if (srv && !srv.ok && srv.status !== 404) { const j = await srv.json().catch(() => null) as { error?: { message?: string; fields?: Record<string, string> } } | null; setErrors(j?.error?.fields ?? { email: j?.error?.message ?? "Could not create the login." }); return; }
    const r = await run("POST", "/users/invite", { ...values, id }, `Account created for ${values.email}`);
    if (r.ok) setCreated({ email: values.email, password: values.password }); else setErrors(r.error.fields);
  }
  return (
    created ? <Modal title="Account awaiting approval" sub="Share these sign-in details privately, then approve the member from the Team list to activate access." onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div style={{ display: "grid", gap: 12 }}>
        <dl className="dl"><dt>Email</dt><dd className="mono">{created.email}</dd><dt>Temporary password</dt><dd className="mono">{created.password}</dd></dl>
        <Button size="sm" onClick={() => navigator.clipboard?.writeText(`MarginX sign-in
Email: ${created.email}
Temporary password: ${created.password}`)}>Copy sign-in details</Button>
        <div className="alert warn"><span>This password is shown only now. The member cannot sign in until a Business Admin approves their account.</span></div>
      </div>
    </Modal> :
    <Modal title="Add team member" sub="Only Admins can create logins. Approve the account before the member can sign in." onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="inv" loading={busy}>Create account</Button></>}>
      <form id="inv" onSubmit={submit} noValidate style={{ display: "grid", gap: 16 }}>
        <Field label="Full name" htmlFor="name" error={errors.name}><input className="input" {...bind("name")} /></Field>
        <Field label="Work email" htmlFor="email" error={errors.email}><input className="input" type="email" {...bind("email")} /></Field>
        <Field label="Role" htmlFor="role" error={errors.role}><select className="select" {...bind("role")}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        {values.role === "courier" && <Field label="Courier company" htmlFor="courierId" error={errors.courierId} hint="Courier Staff can only scan and record evidence for this courier's parcels.">
          <select className="select" {...bind("courierId")}><option value="">Select…</option>{(couriers.data ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Temporary password" htmlFor="password" error={errors.password} hint="8+ characters with upper- and lower-case letters and a number.">
          <div style={{ display: "flex", gap: 8 }}><input className="input mono" autoComplete="new-password" {...bind("password")} /><Button type="button" onClick={genPassword}>Generate</Button></div></Field>
      </form>
    </Modal>
  );
}

function ApproveMember({ user, onDone }: { user: User; onDone: () => void }) {
  const { run, busy } = useMutation();
  async function approve(e: React.MouseEvent) {
    e.stopPropagation();
    const raw = sessionStorage.getItem("mlg_session") ?? localStorage.getItem("mlg_session");
    const token = raw ? (JSON.parse(raw) as { token?: string }).token : undefined;
    const response = await fetch(`/api/v1/users/${encodeURIComponent(user.id)}/approval`, {
      method: "POST", credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).catch(() => null);
    if (response && !response.ok && response.status !== 404) return;
    const result = await run("PATCH", `/users/${user.id}`, { status: "Active" }, `${user.name} approved and activated`);
    if (result.ok) onDone();
  }
  return <Button size="sm" variant="primary" loading={busy} onClick={approve}>Approve</Button>;
}

function EditRole({ user, onClose }: { user: User; onClose: () => void }) {
  const [role, setRole] = useState<Role>(user.role); const [status, setStatus] = useState(user.status);
  const [courierId, setCourierId] = useState(user.courierId ?? ""); const couriers = useApi<{ id: string; name: string }[]>("/couriers");
  const { run, busy } = useMutation(); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (role === "courier" && !courierId) { setErr("Select the courier company for Courier Staff."); return; }
    const r = await run("PATCH", `/users/${user.id}`, { role, status, ...(role === "courier" ? { courierId } : {}) }, "Member updated");
    if (r.ok) onClose(); else setErr(r.error.message);
  }
  return (
    <Modal title={`Edit ${user.name}`} sub={user.email} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy}>Save</Button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        {ROLES.map(r => <label key={r} className="card" style={{ display: "flex", gap: 12, padding: 12, cursor: "pointer", borderColor: role === r ? "var(--accent)" : undefined, boxShadow: role === r ? "0 0 0 3px var(--accent-ring)" : undefined }}>
          <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} style={{ accentColor: "var(--accent)" }} />
          <div><b>{ROLE_LABEL[r]}</b><div className="muted" style={{ fontSize: 13 }}>{MATRIX.filter(([, rs]) => rs.includes(r)).length} of {MATRIX.length} permissions</div></div>
        </label>)}
        {role === "courier" && <Field label="Courier company" htmlFor="courierId"><select id="courierId" className="select" value={courierId} onChange={e => setCourierId(e.target.value)}><option value="">Select…</option>{(couriers.data ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={status === "Deactivated"} onChange={e => setStatus(e.target.checked ? "Deactivated" : user.status === "Deactivated" ? "Active" : user.status)} />Deactivate this member</label>
        {err && <div className="alert err" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
