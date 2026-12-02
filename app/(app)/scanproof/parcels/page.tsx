"use client";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Download, Package, QrCode } from "lucide-react";
import { useApi } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { downloadCsv, pkr } from "@/lib/format";
import { STATUS_LABEL, STATUS_ORDER, spCan, type ParcelDto, type ProofStage } from "@/lib/scanproof/model";
import { Button, Card, DataTable, EmptyState, ErrorState, FilterSelect, PageHead, SearchInput, TableSkeleton, type Column } from "@/components/ui";
import { ago, ParcelStatusBadge, VerifyBadge } from "@/components/scanproof/common";
import { ParcelDetail } from "@/components/scanproof/parcel-detail";

type Row = ParcelDto & { gaps: { stage: ProofStage; reason: string }[] };

function Parcels() {
  const params = useSearchParams(); const router = useRouter(); const { session } = useAuth();
  const id = params.get("id");
  const [q, setQ] = useState(params.get("q") ?? ""); const [status, setStatus] = useState(params.get("status") ?? ""); const [courier, setCourier] = useState("");
  const [gaps, setGaps] = useState(params.get("gaps") === "1"); const [ver, setVer] = useState(params.get("verification") ?? "");
  const { data, error, loading, retry } = useApi<Row[]>(id ? null : `/scanproof/parcels?${new URLSearchParams({ ...(gaps ? { gaps: "1" } : {}), ...(ver ? { verification: ver } : {}) })}`);
  const couriers = useApi<{ id: string; name: string }[]>(id ? null : "/scanproof/couriers");
  const rows = useMemo(() => (data ?? []).filter(p => (!status || p.status === status) && (!courier || p.courierId === courier) && (!q || [p.orderNo, p.tracking].some(x => x.toLowerCase().includes(q.toLowerCase())))), [data, status, courier, q]);

  if (id) return <><PageHead title="Parcel Details" sub="Lifecycle, evidence and scan history for one parcel" /><ParcelDetail id={id} /></>;

  const cols: Column<Row>[] = [
    { key: "order", header: "Parcel", sort: r => r.orderNo, render: r => <><div className="strong">{r.orderNo}</div><div className="sub mono">{r.tracking}</div></> },
    { key: "status", header: "Status", sort: r => STATUS_ORDER.indexOf(r.status), render: r => <ParcelStatusBadge s={r.status} /> },
    { key: "courier", header: "Courier", hideSm: true, sort: r => r.courierName, render: r => r.courierName },
    { key: "evidence", header: "Evidence", sort: r => r.photoCount, render: r => <><div>{r.photoCount} photo{r.photoCount === 1 ? "" : "s"}</div><div className="sub">P{r.proofCounts.packing} · D{r.proofCounts.dispatch} · Dl{r.proofCounts.delivery} · R{r.proofCounts.return}</div></> },
    { key: "ver", header: "Review", hideSm: true, sort: r => r.verification, render: r => <VerifyBadge v={r.verification} /> },
    { key: "gaps", header: "Gaps", sort: r => r.gaps.length, render: r => r.gaps.length ? <span className="warn-t" title={r.gaps.map(g => g.reason).join("\n")}><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> {r.gaps.length}</span> : <span className="faint">—</span> },
    { key: "cod", header: "COD", align: "right", hideSm: true, sort: r => r.cod, render: r => pkr(r.cod) },
    { key: "upd", header: "Updated", hideSm: true, sort: r => r.updatedAt, render: r => <span className="muted">{ago(r.updatedAt)}</span> },
  ];
  return (
    <>
      <PageHead title="Parcels" sub="Every order that has a ScanProof QR code, with its lifecycle status and evidence"
        actions={<Button icon={<Download size={16} />} disabled={!rows.length} onClick={() => downloadCsv("scanproof-parcels.csv", rows.map(r => ({ order: r.orderNo, tracking: r.tracking, courier: r.courierName, status: STATUS_LABEL[r.status], photos: r.photoCount, packing_proofs: r.proofCounts.packing, dispatch_proofs: r.proofCounts.dispatch, delivery_proofs: r.proofCounts.delivery, return_proofs: r.proofCounts.return, verification: r.verification, evidence_gaps: r.gaps.map(g => g.reason).join("; "), cod: r.cod, updated: r.updatedAt })))}>Export</Button>} />
      <Card pad={false}>
        <div className="toolbar">
          <SearchInput value={q} onChange={setQ} placeholder="Search order or tracking ID" />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "All statuses" }, ...STATUS_ORDER.map(s => ({ value: s, label: STATUS_LABEL[s] }))]} />
          <FilterSelect label="Courier" value={courier} onChange={setCourier} options={[{ value: "", label: "All couriers" }, ...(couriers.data ?? []).map(c => ({ value: c.id, label: c.name }))]} />
          <FilterSelect label="Review" value={ver} onChange={setVer} options={[{ value: "", label: "Any review state" }, { value: "unreviewed", label: "Not reviewed" }, { value: "verified", label: "Verified" }, { value: "rejected", label: "Rejected" }]} />
          <label className="check"><input type="checkbox" checked={gaps} onChange={e => setGaps(e.target.checked)} />Only evidence gaps</label>
        </div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading ? <TableSkeleton cols={7} /> :
          <DataTable rows={rows} columns={cols} rowKey={r => r.id} onRowClick={r => router.push(`/scanproof/parcels?id=${r.id}`)} initialSort={{ key: "upd", dir: "desc" }}
            empty={<EmptyState icon={<Package size={22} />} title={data?.length ? "No parcels match these filters" : "No parcels yet"}
              body={data?.length ? "Clear a filter to see more parcels." : "A parcel is created when an order gets its first QR code: automatically on import, or from the QR Generator."}
              action={!data?.length && spCan(session?.user.role, "sp:qr:manage") ? <Link className="btn primary" href="/scanproof/qr"><QrCode size={16} />Generate QR codes</Link> : undefined} />} />}
      </Card>
    </>
  );
}
export default function Page() { return <Suspense><Parcels /></Suspense>; }
