"use client";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Download, ShieldAlert } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { dateTime, downloadCsv, pkr, TYPE_LABEL } from "@/lib/format";
import { validate, v, type Schema } from "@/lib/validation";
import type { ReconResult } from "@/lib/types";
import { ScanProofPanel } from "@/components/scanproof/order-panel";
import { Button, Card, DataTable, DemoNote, Drawer, EmptyState, ErrorState, Field, FilterSelect, Kpi, KpiSkeletons, PageHead, SearchInput, StatusBadge, TableSkeleton, Tabs, useForm, type Column } from "@/components/ui";

type Row = ReconResult & { orderNo: string; courierName: string };
const GROUPS: Record<string, string[]> = {
  under: ["SHORT_REMITTANCE"], over: ["EXCESS_REMITTANCE"], unmatched: ["UNKNOWN_SHIPMENT", "STATUS_MISMATCH", "DUPLICATE_SETTLEMENT"],
  missing: ["MISSING_SETTLEMENT"], deductions: ["OVERCHARGED_FEE", "WEIGHT_DISPUTE", "UNEXPLAINED_DEDUCTION"],
};

function Discrepancies() {
  const { data, error, loading, retry } = useApi<Row[]>("/discrepancies");
  const params = useSearchParams(); const router = useRouter();
  const [tab, setTab] = useState("all"); const [status, setStatus] = useState("active"); const [sev, setSev] = useState(""); const [q, setQ] = useState("");
  const rows = useMemo(() => (data ?? []).filter(r =>
    (tab === "all" || GROUPS[tab].includes(r.type)) &&
    (status === "" || (status === "active" ? ["Open", "Under review", "Disputed"].includes(r.status) : r.status === status)) &&
    (!sev || r.severity === sev) && (!q || [r.orderNo, r.tracking, r.courierName].some(x => x.toLowerCase().includes(q.toLowerCase())))), [data, tab, status, sev, q]);
  const sel = data?.find(r => r.id === params.get("id")) ?? null;
  const active = (data ?? []).filter(r => ["Open", "Under review", "Disputed"].includes(r.status));
  const atRisk = active.filter(r => r.variance < 0).reduce((s, r) => s + Math.abs(r.variance), 0);
  const recovered = (data ?? []).reduce((s, r) => s + (r.recoveredAmount ?? 0), 0);
  const count = (k: string) => (data ?? []).filter(r => k === "all" || GROUPS[k].includes(r.type)).length;

  const cols: Column<Row>[] = [
    { key: "order", header: "Order", sort: r => r.orderNo, render: r => <><div className="strong">{r.orderNo}</div><div className="sub mono">{r.tracking}</div></> },
    { key: "type", header: "Type", sort: r => r.type, render: r => <StatusBadge s={r.type} label={TYPE_LABEL[r.type]} /> },
    { key: "courier", header: "Courier", hideSm: true, sort: r => r.courierName, render: r => r.courierName },
    { key: "sev", header: "Severity", sort: r => ({ High: 0, Medium: 1, Low: 2 })[r.severity], render: r => <StatusBadge s={r.severity} /> },
    { key: "variance", header: "Variance", align: "right", sort: r => r.variance, render: r => <span className={r.variance < 0 ? "neg strong" : "pos strong"}>{pkr(r.variance, { sign: true })}</span> },
    { key: "status", header: "Investigation", sort: r => r.status, render: r => <StatusBadge s={r.status} /> },
  ];

  return (
    <>
      <PageHead title="Discrepancies" sub="Variances between expected and actual courier remittance. Most have an operational cause: investigate before you dispute."
        actions={<Button icon={<Download size={16} />} disabled={!rows.length} onClick={() => downloadCsv("discrepancies.csv", rows.map(r => ({ order: r.orderNo, tracking: r.tracking, type: TYPE_LABEL[r.type], courier: r.courierName, severity: r.severity, variance: r.variance, status: r.status, batch: r.batchRef ?? "" })))}>Export</Button>} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <>
        <div className="grid k4" style={{ marginBottom: 16 }}>
          {loading || !data ? <KpiSkeletons n={4} /> : <>
            <Kpi label="Active cases" value={active.length} sub="Open, under review or disputed" icon={<ShieldAlert size={16} />} />
            <Kpi label="Amount at risk" value={pkr(atRisk)} tone="neg" sub="Negative variances still active" />
            <Kpi label="Recovered" value={pkr(recovered)} tone="pos" sub="Credited back by couriers" />
            <Kpi label="High severity" value={active.filter(r => r.severity === "High").length} sub="BR-12: ≥ PKR 1,000 or missing" />
          </>}
        </div>
        <Card pad={false}>
          <div style={{ padding: "4px 16px 0" }}>
            <Tabs value={tab} onChange={setTab} options={[{ value: "all", label: "All", count: count("all") }, { value: "under", label: "Underpayments", count: count("under") }, { value: "over", label: "Overpayments", count: count("over") },
              { value: "unmatched", label: "Unmatched", count: count("unmatched") }, { value: "missing", label: "Missing settlements", count: count("missing") }, { value: "deductions", label: "Unexpected deductions", count: count("deductions") }]} />
          </div>
          <div className="toolbar">
            <SearchInput value={q} onChange={setQ} placeholder="Search order, tracking, courier" />
            <FilterSelect label="Investigation status" value={status} onChange={setStatus} options={[{ value: "active", label: "Active cases" }, { value: "", label: "All statuses" }, ...["Open", "Under review", "Disputed", "Accepted", "Recovered", "Written off"].map(s => ({ value: s, label: s }))]} />
            <FilterSelect label="Severity" value={sev} onChange={setSev} options={[{ value: "", label: "Any severity" }, { value: "High", label: "High" }, { value: "Medium", label: "Medium" }, { value: "Low", label: "Low" }]} />
          </div>
          {loading ? <TableSkeleton cols={6} /> : <DataTable rows={rows} columns={cols} rowKey={r => r.id} onRowClick={r => router.push(`/discrepancies?id=${r.id}`, { scroll: false })} initialSort={{ key: "variance", dir: "asc" }}
            empty={<EmptyState icon={<CheckCircle2 size={22} />} title={data?.length ? "No discrepancies in this view" : "No discrepancies"} body={data?.length ? "Change the tab or status filter to see resolved cases." : "Every settled order matches the rate card within tolerance."} />} />}
        </Card>
      </>}
      {sel && <CaseDrawer r={sel} onClose={() => router.push("/discrepancies", { scroll: false })} />}
    </>
  );
}

function CaseDrawer({ r, onClose }: { r: Row; onClose: () => void }) {
  const { session } = useAuth(); const role = session?.user.role;
  const { run, busy } = useMutation();
  const abs = Math.abs(r.variance);
  const { values, errors, setErrors, bind, setValues } = useForm({ amount: abs.toFixed(2), note: "" });
  const [mode, setMode] = useState<null | "dispute" | "recover" | "note">(null);

  async function act(action: string) {
    const schema: Schema = action === "dispute" || action === "recover" ? { amount: [v.required("Amount"), v.positiveAmount("Amount")] } : action === "note" ? { note: [v.required("Note"), v.maxLen(500)] } : {};
    const errs = validate(values, schema); setErrors(errs); if (Object.keys(errs).length) return;
    const res = await run("PATCH", `/discrepancies/${r.id}`, { action, amount: Number(values.amount), note: values.note }, action === "note" ? "Note added" : "Case updated");
    if (res.ok) { setMode(null); setValues({ amount: abs.toFixed(2), note: "" }); } else setErrors(res.error.fields);
  }
  const canAct = can(role, "discrepancy:act"); const canResolve = can(role, "discrepancy:resolve");
  const open = ["Open", "Under review"].includes(r.status);

  return (
    <Drawer title={`${TYPE_LABEL[r.type]} · ${r.orderNo}`} sub={<><StatusBadge s={r.status} /> <StatusBadge s={r.severity} /></>} onClose={onClose}
      footer={canAct ? <>
        {r.status === "Open" && <Button loading={busy} onClick={() => act("review")}>Start review</Button>}
        {open && <Button loading={busy} onClick={() => act("accept")}>Accept variance</Button>}
        {open && <Button variant="primary" onClick={() => setMode("dispute")}>Raise dispute</Button>}
        {r.status === "Disputed" && canResolve && <Button variant="primary" onClick={() => { setValues(x => ({ ...x, amount: (r.claimAmount ?? abs).toFixed(2) })); setMode("recover"); }}>Mark recovered</Button>}
        {["Disputed", "Under review"].includes(r.status) && canResolve && <Button variant="danger" loading={busy} onClick={() => act("writeoff")}>Write off</Button>}
      </> : <span className="muted">Read-only: your role can’t act on cases.</span>}>
      <div className="alert info" style={{ marginBottom: 14 }}><span>{r.explanation}</span></div>
      <div className="calc">
        <div><span>Expected net remittance</span><span>{pkr(r.expectedNet)}</span></div>
        <div><span>Actual net remittance</span><span>{r.actualNet === null ? "Not settled" : pkr(r.actualNet)}</span></div>
        <div><span>Variance</span><span className={r.variance < 0 ? "neg" : "pos"}>{pkr(r.variance, { sign: true })}</span></div>
      </div>
      <div className="section-t">Case</div>
      <dl className="dl"><dt>Courier</dt><dd>{r.courierName}</dd><dt>Tracking</dt><dd className="mono">{r.tracking}</dd><dt>Settlement batch</dt><dd className="mono">{r.batchRef ?? "—"}</dd>
        {r.claimAmount !== undefined && <><dt>Claimed</dt><dd>{pkr(r.claimAmount)}</dd></>}
        {r.recoveredAmount !== undefined && <><dt>Recovered</dt><dd className="pos">{pkr(r.recoveredAmount)}</dd></>}</dl>

      {(mode === "dispute" || mode === "recover") && <div className="card card-b" style={{ marginTop: 16, display: "grid", gap: 12 }}>
        <b>{mode === "dispute" ? "Raise dispute with courier" : "Record recovered amount"}</b>
        <Field label={mode === "dispute" ? "Claim amount" : "Amount recovered"} htmlFor="amount" error={errors.amount} hint={mode === "dispute" ? `Up to ${pkr(abs)}` : `Up to ${pkr(r.claimAmount ?? 0)}`}>
          <div className="input-wrap"><span className="prefix">PKR</span><input className="input" inputMode="decimal" {...bind("amount")} /></div></Field>
        <Field label="Note for the record" htmlFor="note" error={errors.note}><textarea className="textarea" placeholder="Ticket number, evidence, contact…" {...bind("note")} /></Field>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><Button size="sm" onClick={() => setMode(null)}>Cancel</Button><Button size="sm" variant="primary" loading={busy} onClick={() => act(mode)}>{mode === "dispute" ? "Submit dispute" : "Save"}</Button></div>
      </div>}

      <ScanProofPanel orderId={r.orderId} reconResultId={r.id} />

      <div className="section-t">Activity</div>
      {r.notes.length ? <ul className="timeline">{[...r.notes].reverse().map((n, i) => <li key={i}><b>{n.by}</b> <span className="faint">· {dateTime(n.at)}</span><div className="muted">{n.text}</div></li>)}</ul> : <p className="muted">No activity yet.</p>}
      {canAct && (mode === "note" ? <div style={{ display: "grid", gap: 8 }}>
        <Field label="Add note" htmlFor="note" error={errors.note}><textarea className="textarea" {...bind("note")} /></Field>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><Button size="sm" onClick={() => setMode(null)}>Cancel</Button><Button size="sm" variant="primary" loading={busy} onClick={() => act("note")}>Add note</Button></div>
      </div> : <Button size="sm" variant="ghost" onClick={() => setMode("note")}>+ Add note</Button>)}
    </Drawer>
  );
}

export default function Page() { return <Suspense><Discrepancies /></Suspense>; }
