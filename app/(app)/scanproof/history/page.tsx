"use client";
import { useState } from "react";
import Link from "next/link";
import { Download, History, Monitor } from "lucide-react";
import { useApi } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { downloadCsv } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/rbac";
import { SCAN_RESULT_LABEL, spCan, type ScanDto } from "@/lib/scanproof/model";
import { Button, Card, DataTable, Drawer, EmptyState, ErrorState, FilterSelect, PageHead, SearchInput, TableSkeleton, type Column } from "@/components/ui";
import { DateFilter, fullTime, qs, rangeDates, ScanResultBadge, type SpRange } from "@/components/scanproof/common";

type Row = ScanDto & { device: { userAgent: string; platform: string; camera?: string; screen?: string; online?: boolean } | null };

export default function ScanHistoryPage() {
  const { session } = useAuth();
  const [range, setRange] = useState<SpRange>("7d"); const [custom, setCustom] = useState({ from: "", to: "" });
  const [result, setResult] = useState(""); const [staff, setStaff] = useState(""); const [q, setQ] = useState("");
  const { from, to } = rangeDates(range, custom);
  const { data, error, loading, retry } = useApi<Row[]>(`/scanproof/scans?${qs({ from, to, result, staff, q: q.trim() })}`);
  const staffList = useApi<{ id: string; name: string }[]>(spCan(session?.user.role, "sp:dispute:view") ? "/scanproof/staff" : null);
  const [sel, setSel] = useState<Row | null>(null);
  const cols: Column<Row>[] = [
    { key: "at", header: "Time", sort: s => s.at, render: s => <><div>{fullTime(s.at)}</div></> },
    { key: "result", header: "Result", sort: s => s.result, render: s => <ScanResultBadge r={s.result} /> },
    { key: "parcel", header: "Parcel", sort: s => s.orderNo ?? "", render: s => s.parcelId ? <><Link href={`/scanproof/parcels?id=${s.parcelId}`} className="strong" onClick={e => e.stopPropagation()}>{s.orderNo}</Link><div className="sub mono">{s.tracking}</div></> : <span className="faint">Unrecognised code</span> },
    { key: "purpose", header: "Checkpoint", hideSm: true, sort: s => s.purpose, render: s => s.purpose },
    { key: "method", header: "Method", hideSm: true, sort: s => s.method, render: s => s.method === "camera" ? "Camera" : "Manual entry" },
    { key: "staff", header: "Staff", sort: s => s.actor, render: s => <><div>{s.actor}</div><div className="sub">{ROLE_LABEL[s.actorRole]}</div></> },
  ];
  return (
    <>
      <PageHead title="Scan History" sub="Every scan attempt: accepted, duplicate, invalid, revoked and unauthorized. Each one has a timestamp, staff member and device."
        actions={<Button icon={<Download size={16} />} disabled={!data?.length} onClick={() => downloadCsv("scanproof-scans.csv", (data ?? []).map(s => ({ time: s.at, result: SCAN_RESULT_LABEL[s.result], order: s.orderNo ?? "", tracking: s.tracking ?? "", checkpoint: s.purpose, method: s.method, staff: s.actor, role: s.actorRole, message: s.message, platform: s.device?.platform ?? "", camera: s.device?.camera ?? "" })))}>Export CSV</Button>} />
      <Card pad={false}>
        <div className="sp-filters">
          <SearchInput value={q} onChange={setQ} placeholder="Order, tracking or staff name" />
          <DateFilter value={range} onChange={setRange} custom={custom} onCustom={setCustom} />
          <FilterSelect label="Result" value={result} onChange={setResult} options={[{ value: "", label: "All results" }, ...Object.entries(SCAN_RESULT_LABEL).map(([v, l]) => ({ value: v, label: l }))]} />
          {staffList.data && <FilterSelect label="Staff" value={staff} onChange={setStaff} options={[{ value: "", label: "All staff" }, ...staffList.data.map(s => ({ value: s.id, label: s.name }))]} />}
        </div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading && !data ? <TableSkeleton cols={6} /> :
          <DataTable rows={data ?? []} columns={cols} rowKey={s => s.id} onRowClick={setSel} initialSort={{ key: "at", dir: "desc" }} pageSize={20}
            empty={<EmptyState icon={<History size={22} />} title="No scans in this period" body="Try a wider date range, or scan a parcel from the Live Scanner." />} />}
      </Card>
      {sel && <Drawer title="Scan details" sub={<ScanResultBadge r={sel.result} />} onClose={() => setSel(null)}>
        <div className="alert info" style={{ marginBottom: 14 }}><span>{sel.message}</span></div>
        <dl className="dl">
          <dt>Time</dt><dd>{fullTime(sel.at)}</dd><dt>Parcel</dt><dd>{sel.orderNo ?? "—"}</dd><dt>Tracking</dt><dd className="mono">{sel.tracking ?? "—"}</dd>
          <dt>Checkpoint</dt><dd>{sel.purpose}</dd><dt>Method</dt><dd>{sel.method}</dd><dt>Staff</dt><dd>{sel.actor} · {ROLE_LABEL[sel.actorRole]}</dd><dt>Scan ID</dt><dd className="mono">{sel.id}</dd>
        </dl>
        <div className="section-t"><Monitor size={14} style={{ verticalAlign: -2 }} /> Device</div>
        {sel.device ? <dl className="dl"><dt>Platform</dt><dd>{sel.device.platform || "—"}</dd><dt>Camera</dt><dd>{sel.device.camera || "—"}</dd><dt>Screen</dt><dd>{sel.device.screen || "—"}</dd><dt>Online</dt><dd>{sel.device.online === undefined ? "—" : sel.device.online ? "Yes" : "No"}</dd><dt>Browser</dt><dd style={{ wordBreak: "break-word", fontSize: 12 }}>{sel.device.userAgent || "—"}</dd></dl> : <p className="muted">No device record.</p>}
        <p className="faint" style={{ fontSize: 12 }}>The scanned code itself isn't stored, only its SHA-256 hash, so the log can't be used to reprint labels.</p>
      </Drawer>}
    </>
  );
}
