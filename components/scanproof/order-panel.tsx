"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Gavel, QrCode } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { spCan, STAGE_LABEL, type ParcelStatus, type ProofStage, type VerificationState } from "@/lib/scanproof/model";
import { Button, Skeleton } from "@/components/ui";
import { DisputeBadge, ParcelStatusBadge, VerifyBadge } from "./common";

interface ByOrder { parcelId: string; status: ParcelStatus; qrActive: boolean; proofCounts: Record<ProofStage, number>; photoCount: number; verification: VerificationState; gaps: { stage: ProofStage; reason: string }[]; disputes: { id: string; ref: string; status: import("@/lib/scanproof/model").DisputeStatus }[] }

/** ScanProof evidence summary for an order. Used in the Orders and Discrepancies drawers. */
export function ScanProofPanel({ orderId, orderStatus, reconResultId }: { orderId: string | null; orderStatus?: string; reconResultId?: string }) {
  const { session } = useAuth(); const role = session?.user.role;
  const { data, loading, error } = useApi<ByOrder | null>(orderId ? `/scanproof/by-order/${orderId}` : null);
  const { run, busy } = useMutation(); const [made, setMade] = useState(false);
  if (!orderId) return null;
  return <>
    <div className="section-t">ScanProof evidence</div>
    {loading ? <Skeleton h={60} /> : error ? <p className="muted">ScanProof data is unavailable: {error.message}</p> : !data ? <div className="muted" style={{ fontSize: 13, display: "grid", gap: 8, justifyItems: "start" }}>
      <span>No ScanProof QR code for this order yet, so there is no packing, dispatch or delivery evidence.</span>
      {spCan(role, "sp:qr:manage") && orderStatus !== "Cancelled" && !made && <Button size="sm" icon={<QrCode size={14} />} loading={busy} onClick={async () => { const r = await run("POST", "/scanproof/qr", { orderId }, "QR code issued"); if (r.ok) setMade(true); }}>Generate QR code</Button>}
    </div> : <div style={{ display: "grid", gap: 10 }}>
      <dl className="dl" style={{ margin: 0 }}>
        <dt>Parcel status</dt><dd><ParcelStatusBadge s={data.status} /></dd>
        <dt>Evidence</dt><dd>{data.photoCount} photo{data.photoCount === 1 ? "" : "s"} · {(Object.keys(data.proofCounts) as ProofStage[]).filter(k => data.proofCounts[k]).map(k => STAGE_LABEL[k].replace(" proof", "")).join(", ") || "none"}</dd>
        <dt>Review</dt><dd><VerifyBadge v={data.verification} /></dd>
        {data.disputes.length > 0 && <><dt>Disputes</dt><dd style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{data.disputes.map(d => <Link key={d.id} href={`/scanproof/disputes?id=${d.id}`}><DisputeBadge s={d.status} /> <span className="mono">{d.ref}</span></Link>)}</dd></>}
      </dl>
      {data.gaps.length > 0 && <div className="alert warn"><AlertTriangle size={15} style={{ flex: "none", marginTop: 2 }} /><span>{data.gaps.map(g => g.reason).join(" · ")}</span></div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link className="btn sm" href={`/scanproof/parcels?id=${data.parcelId}`}>Open parcel evidence</Link>
        {reconResultId && spCan(role, "sp:dispute:manage") && !data.disputes.some(d => !["Resolved - seller", "Resolved - courier", "Closed"].includes(d.status)) &&
          <Link className="btn sm" href={`/scanproof/parcels?id=${data.parcelId}`}><Gavel size={14} />Open evidence dispute</Link>}
      </div>
    </div>}
  </>;
}
