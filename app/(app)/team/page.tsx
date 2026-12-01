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

const ROLES: Role[] = ["admin", "finance", "ops", "viewer"];
const ROLE_TONE: Record<Role, string> = { admin: "accent", finance: "violet", ops: "info", viewer: "" };
// README §4 permission matrix
const MATRIX: [string, Role[]][] = [
  ["Manage users & roles", ["admin"]], ["Configure couriers & rate cards", ["admin", "finance"]],
  ["Upload orders / settlements", ["admin", "finance", "ops"]], ["Run reconciliation", ["admin", "finance", "ops"]],
  ["View exceptions", ["admin", "finance", "ops", "viewer"]], ["Add notes / raise disputes", ["admin", "finance", "ops"]],
  ["Resolve dispute as Recovered", ["admin", "finance"]], ["Approve write-off", ["admin", "finance"]],
  ["Close / lock a period", ["admin", "finance"]], ["View margin & profit reports", ["admin", "finance", "viewer"]],
  ["Export reports", ["admin", "finance", "ops", "viewer"]], ["View audit log", ["admin", "finance"]],
];

export default function TeamPage() {
  const { session } = useAuth();
  const { data, error, loading, retry } = useApi<User[]>("/users");
  const [invite, setInvite] = useState(false); const [edit, setEdit] = useState<User | null>(null);

  const cols: Column<User>[] = [
    { key: "name", header: "Member", sort: u => u.name, render: u => <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <span style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--surface-3)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12, flex: "none" }}>{u.name.split(" ").map(s => s[0]).join("").slice(0, 2)}</span>
      <div><div className="strong">{u.name}{u.id === session?.user.id && <span className="faint"> (you)</span>}</div><div className="sub">{u.email}</div></div></div> },
    { key: "role", header: "Role", sort: u => u.role, render: u => <Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge> },
    { key: "status", header: "Status", sort: u => u.status, render: u => <StatusBadge s={u.status} /> },
    { key: "last", header: "Last active", hideSm: true, sort: u => u.lastActive, render: u => date(u.lastActive) },
    { key: "act", header: "", align: "right", render: u => <Button size="sm" onClick={e => { e.stopPropagation(); setEdit(u); }}>Edit role</Button> },
  ];

  return (
    <>
      <PageHead title="Team & Roles" sub="Invite teammates and control what each role can see and do"
        actions={<Button variant="primary" icon={<UserPlus size={16} />} onClick={() => setInvite(true)}>Invite member</Button>} />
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
  const { values, errors, setErrors, bind } = useForm({ name: "", email: "", role: "ops" });
  const { run, busy } = useMutation();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, { name: [v.required("Name"), v.maxLen(60)], email: [v.required("Email"), v.email()], role: [v.required("Role")] });
    setErrors(errs); if (Object.keys(errs).length) return;
    const r = await run("POST", "/users/invite", values, `Invitation sent to ${values.email}`);
    if (r.ok) onClose(); else setErrors(r.error.fields);
  }
  return (
    <Modal title="Invite team member" sub="They will receive an email to set a password. (Demo: no email is sent.)" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="inv" loading={busy}>Send invite</Button></>}>
      <form id="inv" onSubmit={submit} noValidate style={{ display: "grid", gap: 16 }}>
        <Field label="Full name" htmlFor="name" error={errors.name}><input className="input" {...bind("name")} /></Field>
        <Field label="Work email" htmlFor="email" error={errors.email}><input className="input" type="email" {...bind("email")} /></Field>
        <Field label="Role" htmlFor="role" error={errors.role}><select className="select" {...bind("role")}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
      </form>
    </Modal>
  );
}

function EditRole({ user, onClose }: { user: User; onClose: () => void }) {
  const [role, setRole] = useState<Role>(user.role); const [status, setStatus] = useState(user.status);
  const { run, busy } = useMutation(); const [err, setErr] = useState<string | null>(null);
  async function save() {
    const r = await run("PATCH", `/users/${user.id}`, { role, status }, "Member updated");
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
        <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={status === "Deactivated"} onChange={e => setStatus(e.target.checked ? "Deactivated" : user.status === "Deactivated" ? "Active" : user.status)} />Deactivate this member</label>
        {err && <div className="alert err" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
