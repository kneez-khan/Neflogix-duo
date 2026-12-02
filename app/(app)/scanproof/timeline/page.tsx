"use client";
import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Activity, ArrowRight } from "lucide-react";
import { useApi } from "@/lib/app-state";
import { type ParcelDto } from "@/lib/scanproof/model";
import { Card, EmptyState, ErrorState, PageHead, SearchInput, Skeleton } from "@/components/ui";
import { ago, LifecycleStepper, ParcelStatusBadge } from "@/components/scanproof/common";
import { ParcelTimeline } from "@/components/scanproof/timeline";
import type { ParcelDetailDto } from "@/components/scanproof/parcel-detail";

function TimelinePage() {
  const params = useSearchParams(); const router = useRouter(); const id = params.get("id");
  const list = useApi<ParcelDto[]>("/scanproof/parcels");
  const detail = useApi<ParcelDetailDto>(id ? `/scanproof/parcels/${id}` : null);
  const [q, setQ] = useState("");
  const rows = useMemo(() => (list.data ?? []).filter(p => !q || p.orderNo.toLowerCase().includes(q.toLowerCase()) || p.tracking.toLowerCase().includes(q.toLowerCase())), [list.data, q]);

  return (
    <>
      <PageHead title="Parcel Activity Timeline" sub="Every status change, scan, evidence upload and review for a parcel, in order, with who did it and when." />
      <div className="sp-scan-layout" style={{ gridTemplateColumns: "minmax(0, 340px) minmax(0, 1fr)" }}>
        <Card pad={false} title="Parcels" sub="Most recently active first">
          <div style={{ padding: "10px 12px" }}><SearchInput value={q} onChange={setQ} placeholder="Order or tracking ID" /></div>
          {list.error ? <ErrorState error={list.error} onRetry={list.retry} /> : list.loading && !list.data ? <div style={{ padding: 12, display: "grid", gap: 10 }}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} h={38} />)}</div>
            : !rows.length ? <EmptyState title="No parcels" body="Parcels appear once QR codes are generated." />
            : <div style={{ maxHeight: "65vh", overflowY: "auto" }} role="listbox" aria-label="Parcels">{rows.slice(0, 200).map(p => <button key={p.id} role="option" aria-selected={p.id === id} className="menu-item"
                style={{ width: "100%", borderTop: "1px solid var(--border)", borderRadius: 0, padding: "10px 14px", background: p.id === id ? "var(--accent-soft)" : undefined, alignItems: "flex-start" }}
                onClick={() => router.push(`/scanproof/timeline?id=${p.id}`, { scroll: false })}>
                <span style={{ flex: 1, textAlign: "left", minWidth: 0 }}><b>{p.orderNo}</b><br /><span className="faint mono" style={{ fontSize: 12 }}>{p.tracking}</span></span>
                <span style={{ display: "grid", justifyItems: "end", gap: 4 }}><ParcelStatusBadge s={p.status} /><span className="faint" style={{ fontSize: 11.5 }}>{ago(p.updatedAt)}</span></span>
              </button>)}</div>}
        </Card>
        <Card title={detail.data ? `${detail.data.parcel.orderNo} · ${detail.data.parcel.courierName}` : "Timeline"} sub={detail.data ? `${detail.data.timeline.length} events` : undefined}
          actions={detail.data && <Link className="btn sm" href={`/scanproof/parcels?id=${detail.data.parcel.id}`}>Parcel details <ArrowRight size={14} /></Link>}>
          {!id ? <EmptyState icon={<Activity size={22} />} title="Pick a parcel" body="Choose a parcel on the left to see its full activity history." />
            : detail.error ? <ErrorState error={detail.error} onRetry={detail.retry} />
            : !detail.data ? <div style={{ display: "grid", gap: 14 }}>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} h={44} />)}</div>
            : <div style={{ display: "grid", gap: 16 }}>
                <LifecycleStepper status={detail.data.parcel.status} visited={detail.data.timeline.filter(t => t.fromStatus).map(t => t.status).reverse()} />
                <ParcelTimeline events={detail.data.timeline} onOpenProof={() => router.push(`/scanproof/parcels?id=${detail.data!.parcel.id}`)} />
              </div>}
        </Card>
      </div>
    </>
  );
}
export default function Page() { return <Suspense><TimelinePage /></Suspense>; }
