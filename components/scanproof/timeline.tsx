"use client";
import { AlertTriangle, Camera, CheckCircle2, Gavel, Package, QrCode, RotateCcw, ScanLine, ShieldCheck, ShieldX, Truck, XCircle } from "lucide-react";
import { ROLE_LABEL } from "@/lib/rbac";
import { STATUS_LABEL, type TimelineDto } from "@/lib/scanproof/model";
import { EmptyState } from "@/components/ui";
import { fullTime, ParcelStatusBadge } from "./common";

function iconFor(e: TimelineDto): [React.ReactNode, string] {
  const t = e.event.toLowerCase();
  if (e.verification === "verified") return [<ShieldCheck key="i" size={15} />, "pos"];
  if (e.verification === "rejected") return [<ShieldX key="i" size={15} />, "neg"];
  if (t.includes("dispute")) return [<Gavel key="i" size={15} />, "violet"];
  if (t.includes("revoked") || t.includes("removed")) return [<XCircle key="i" size={15} />, "neg"];
  if (t.includes("qr code")) return [<QrCode key="i" size={15} />, ""];
  if (t.includes("scanned")) return [<ScanLine key="i" size={15} />, ""];
  if (t.includes("differs")) return [<AlertTriangle key="i" size={15} />, "warn"];
  if (e.status === "DELIVERY_FAILED") return [<XCircle key="i" size={15} />, "neg"];
  if (e.status === "DELIVERED" && e.fromStatus) return [<CheckCircle2 key="i" size={15} />, "pos"];
  if (e.status === "RETURN_INITIATED" || e.status === "RETURNED_TO_WAREHOUSE") return [<RotateCcw key="i" size={15} />, "warn"];
  if (e.proofId) return [<Camera key="i" size={15} />, "accent"];
  if (["HANDED_OVER", "IN_TRANSIT", "OUT_FOR_DELIVERY"].includes(e.status)) return [<Truck key="i" size={15} />, "accent"];
  return [<Package key="i" size={15} />, e.fromStatus ? "accent" : ""];
}

export function ParcelTimeline({ events, onOpenProof }: { events: TimelineDto[]; onOpenProof?: (proofId: string) => void }) {
  if (!events.length) return <EmptyState title="No activity yet" body="Events appear here as the parcel is scanned, photographed and moved through its lifecycle." />;
  return (
    <ol className="sp-tl">
      {events.map(e => {
        const [ic, tone] = iconFor(e);
        return <li key={e.id}>
          <span className={`sp-tl-ic ${tone}`}>{ic}</span>
          <div className="sp-tl-h"><b>{e.event}</b>{e.fromStatus && <ParcelStatusBadge s={e.status} />}</div>
          <div className="sp-tl-meta">
            {e.actor}{e.actorRole !== "system" && <> · {ROLE_LABEL[e.actorRole]}</>} · <time dateTime={e.at}>{fullTime(e.at)}</time>
            {e.fromStatus && <> · from {STATUS_LABEL[e.fromStatus]}</>}
            {e.proofId && onOpenProof && <> · <button className="btn ghost sm" style={{ height: 22, padding: "0 6px" }} onClick={() => onOpenProof(e.proofId!)}>View evidence</button></>}
          </div>
          {e.note && <div className="sp-tl-note">{e.note}</div>}
        </li>;
      })}
    </ol>
  );
}
