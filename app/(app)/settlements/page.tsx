"use client";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Upload, Wallet } from "lucide-react";
import { rangeQuery, useApi, useApp } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { date, pkr, TYPE_LABEL } from "@/lib/format";
import { validate, v } from "@/lib/validation";
import { Button, Card, DataTable, DemoNote, Drawer, EmptyState, ErrorState, FilterSelect, Kpi, PageHead, SearchInput, Skeleton, StatusBadge, TableSkeleton, type Column } from "@/components/ui";
import { ImportModal } from "@/components/ImportModal";

interface Batch { id: string; ref: string; courierId: string; courierName: string; date: string; expected: number; received: number; deductions: number; variance: number; lineCount: number; status: string }
interface BatchDetail extends Omit<Batch, "lineCount" | "variance"> { lines: { tracking: string; orderNo: string; courierStatus: string; collected: number; deliveryFee: number; codFee: number; rtoFee: number; tax: number; otherDeduction: number; net: number; result: { type: string; variance: number } | null }[] }
const SAMPLE = "batch_ref,settlement_date,tracking_no,order_ref,status,collected_amount,delivery_fee,cod_fee,rto_fee,tax,other_deduction,net_amount,billed_weight\nSWX-STL-2026999,2026-11-29,SWX7340000,ZL-10421,Delivered,2200,150,44,0,31.04,0,1974.96,0.5\n";

function Settlements() {
  const { range } = useApp(); const { session } = useAuth();
  const params = useSearchParams(); const router = useRouter();
  const { data, error, loading, retry } = useApi<Batch[]>(`/settlements?${rangeQuery(range)}`);
  const [q, setQ] = useState(""); const [status, setStatus] = useState(""); const [importing, setImporting] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const rows = useMemo(() => (data ?? []).filter(b => (!q || b.ref.toLowerCase().includes(q.toLowerCase()) || b.courierName.toLowerCase().includes(q.toLowerCase())) && (!status || b.status === status)), [data, q, status]);
  const id = params.get("id");
  const totals = useMemo(() => rows.reduce((t, b) => ({ e: t.e + b.expected, r: t.r + b.received, d: t.d + b.deductions }), { e: 0, r: 0, d: 0 }), [rows]);

  const onSearch = (s: string) => {
    setQ(s);
    // Live format hint when the user is clearly typing a settlement reference.
    setRefError(/^[A-Za-z]{2,5}-/.test(s) && s.length >= 8 ? validate({ ref: s.toUpperCase() }, { ref: [v.settlementRef()] }).ref ?? null : null);
  };

  const cols: Column<Batch>[] = [
    { key: "ref", header: "Reference", sort: b => b.ref, render: b => <><div className="strong mono">{b.ref}</div><div className="sub">{b.lineCount} lines</div></> },
    { key: "courier", header: "Courier", sort: b => b.courierName, render: b => b.courierName },
    { key: "date", header: "Settlement date", sort: b => b.date, render: b => date(b.date) },
    { key: "expected", header: "Expected", align: "right", sort: b => b.expected, hideSm: true, render: b => pkr(b.expected) },
    { key: "received", header: "Received", align: "right", sort: b => b.received, render: b => <span className="strong">{pkr(b.received)}</span> },
    { key: "deductions", header: "Deductions", align: "right", sort: b => b.deductions, hideSm: true, render: b => <span className="muted">{pkr(-b.deductions)}</span> },
    { key: "variance", header: "Variance", align: "right", sort: b => b.variance, render: b => <span className={b.variance < -5 ? "neg strong" : b.variance > 5 ? "pos" : "muted"}>{Math.abs(b.variance) <= 5 ? "—" : pkr(b.variance, { sign: true })}</span> },
    { key: "status", header: "Status", sort: b => b.status, render: b => <StatusBadge s={b.status} /> },
  ];

  return (
    <>
      <PageHead title="Settlements" sub="Courier remittance batches compared with expected amounts"
        actions={can(session?.user.role, "import") && <Button variant="primary" icon={<Upload size={16} />} onClick={() => setImporting(true)}>Upload settlement</Button>} />
      <DemoNote />
      <div className="grid k3" style={{ marginBottom: 16 }}>
        {loading ? [0, 1, 2].map(i => <div key={i} className="card kpi"><Skeleton h={12} w={90} /><Skeleton h={22} w={140} style={{ marginTop: 10 }} /></div>) : <>
          <Kpi label="Expected remittance" value={pkr(totals.e)} sub={`${rows.length} batches`} />
          <Kpi label="Received" value={pkr(totals.r)} sub={<span className={totals.r - totals.e < 0 ? "neg" : "pos"}>{pkr(totals.r - totals.e, { sign: true })} vs expected</span>} />
          <Kpi label="Courier deductions" value={pkr(totals.d)} sub="Fees, tax and other deductions" />
        </>}
      </div>
      <Card pad={false}>
        <div className="toolbar">
          <div style={{ display: "grid", gap: 4 }}>
            <SearchInput value={q} onChange={onSearch} placeholder="Search reference or courier" />
            {refError && <span className="error" style={{ fontSize: 12, color: "var(--warn)" }}>{refError}</span>}
          </div>
          <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "All statuses" }, { value: "Reconciled", label: "Reconciled" }, { value: "Partially matched", label: "Partially matched" }, { value: "Under review", label: "Under review" }]} />
        </div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading ? <TableSkeleton cols={8} /> :
          <DataTable rows={rows} columns={cols} rowKey={b => b.id} onRowClick={b => router.push(`/settlements?id=${b.id}`, { scroll: false })} initialSort={{ key: "date", dir: "desc" }}
            empty={<EmptyState icon={<Wallet size={22} />} title={data?.length ? "No matching settlements" : "No settlements yet"} body={data?.length ? "Try another search or status." : "Upload a courier settlement file to compare it with your expected COD."} />} />}
      </Card>
      {id && <SettlementDrawer id={id} onClose={() => router.push("/settlements", { scroll: false })} />}
      {importing && <ImportModal title="Upload courier settlement" endpoint="/settlements/import" sample={SAMPLE} onClose={() => setImporting(false)}
        required={["batch_ref", "settlement_date", "tracking_no", "status", "collected_amount", "delivery_fee", "cod_fee", "rto_fee", "tax", "other_deduction", "net_amount", "billed_weight"]} />}
    </>
  );
}

function SettlementDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, loading, retry } = useApi<BatchDetail>(`/settlements/${id}`);
  return (
    <Drawer title={data?.ref ?? "Settlement"} sub={data ? <>{data.courierName} · {date(data.date)} · <StatusBadge s={data.status} /></> : undefined} onClose={onClose}>
      {error ? <ErrorState error={error} onRetry={retry} /> : loading || !data ? <div style={{ display: "grid", gap: 10 }}><Skeleton h={80} /><Skeleton h={200} /></div> : <>
        <div className="calc">
          <div><span>Expected net</span><span>{pkr(data.expected)}</span></div>
          <div><span>Courier deductions</span><span>{pkr(-data.deductions)}</span></div>
          <div><span>Received</span><span>{pkr(data.received)}</span></div>
          <div><span>Variance</span><span className={data.received - data.expected < -5 ? "neg" : ""}>{pkr(data.received - data.expected, { sign: true })}</span></div>
        </div>
        <div className="section-t">Lines ({data.lines.length})</div>
        <div className="table-scroll" style={{ border: "1px solid var(--border)", borderRadius: 10 }}><table className="dt">
          <thead><tr><th>Order / tracking</th><th className="num">Collected</th><th className="num">Charges</th><th className="num">Net</th><th>Result</th></tr></thead>
          <tbody>{data.lines.map((l, i) => <tr key={i}>
            <td><div className="strong">{l.orderNo}</div><div className="sub mono">{l.tracking}</div></td>
            <td className="num">{pkr(l.collected)}</td>
            <td className="num muted">{pkr(-(l.deliveryFee + l.codFee + l.rtoFee + l.tax + Math.max(0, l.otherDeduction)))}</td>
            <td className="num strong">{pkr(l.net)}</td>
            <td>{l.result ? <StatusBadge s={l.result.type} label={TYPE_LABEL[l.result.type]} /> : "—"}</td></tr>)}</tbody></table></div>
      </>}
    </Drawer>
  );
}

export default function Page() { return <Suspense><Settlements /></Suspense>; }
