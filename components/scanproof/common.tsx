"use client";
import { useEffect, useState } from "react";
import { Check, Info, X } from "lucide-react";
import { qrSvg } from "@/lib/scanproof/client";
import {
  DISPUTE_TONE, SCAN_RESULT_LABEL, SCAN_RESULT_TONE, STATUS_LABEL, STATUS_TONE, VERIFY_LABEL,
  type DisputeStatus, type ParcelStatus, type ScanResult, type VerificationState,
} from "@/lib/scanproof/model";
import { Badge } from "@/components/ui";

export const ParcelStatusBadge = ({ s }: { s: ParcelStatus }) => <Badge tone={STATUS_TONE[s]} dot>{STATUS_LABEL[s]}</Badge>;
export const ScanResultBadge = ({ r }: { r: ScanResult }) => <Badge tone={SCAN_RESULT_TONE[r]} dot>{SCAN_RESULT_LABEL[r]}</Badge>;
export const DisputeBadge = ({ s }: { s: DisputeStatus }) => <Badge tone={DISPUTE_TONE[s]} dot>{s}</Badge>;
export const VerifyBadge = ({ v }: { v: VerificationState }) => <Badge tone={v === "verified" ? "pos" : v === "rejected" ? "neg" : ""}>{v === "verified" ? <Check size={12} /> : v === "rejected" ? <X size={12} /> : null}{VERIFY_LABEL[v]}</Badge>;

/** Standing reminder that evidence ≠ proof of delivery (ScanProof §13). */
export function EvidenceDisclaimer({ compact }: { compact?: boolean }) {
  return <div className="sp-disclaimer"><Info size={15} /><span>{compact ? "Photos and scans are supporting evidence, not proof of delivery." :
    <><b>Evidence, not proof.</b> A photo or QR scan shows what a staff member recorded at a moment in time. It doesn't on its own prove a parcel was delivered or what it contained. ScanProof keeps <i>uploaded evidence</i>, <i>courier confirmation</i> and <i>reviewer verification</i> separate.</>}</span></div>;
}

const MAIN_PATH: ParcelStatus[] = ["QR_GENERATED", "AWAITING_PACKING", "PACKING_PROOF_UPLOADED", "READY_FOR_DISPATCH", "HANDED_OVER", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"];
const RETURN_PATH: ParcelStatus[] = ["RETURN_INITIATED", "RETURNED_TO_WAREHOUSE"];
/** Horizontal lifecycle stepper. Switches to the return path once a return begins. */
export function LifecycleStepper({ status, visited }: { status: ParcelStatus; visited?: ParcelStatus[] }) {
  const returning = RETURN_PATH.includes(status) || (status === "DISPUTED" && visited?.some(v => RETURN_PATH.includes(v)));
  const path = returning ? [...MAIN_PATH.slice(0, 6), "DELIVERY_FAILED" as ParcelStatus, ...RETURN_PATH].filter(s => s !== "DELIVERY_FAILED" || visited?.includes("DELIVERY_FAILED")) : MAIN_PATH;
  const effective = status === "DISPUTED" ? (visited ?? []).filter(v => v !== "DISPUTED").at(-1) ?? "QR_GENERATED" : status === "DELIVERY_FAILED" ? "OUT_FOR_DELIVERY" : status;
  const idx = path.indexOf(effective as ParcelStatus);
  return (
    <div className="sp-steps" role="list" aria-label="Parcel lifecycle">
      {path.map((s, i) => {
        const cls = i < idx ? "done" : i === idx ? (status === "DISPUTED" || status === "DELIVERY_FAILED" ? "alert now" : "now done") : "";
        return <div key={s} role="listitem" className={`sp-step ${cls}`} aria-current={i === idx ? "step" : undefined}>
          <i>{i < idx || (i === idx && !cls.includes("alert")) ? <Check size={11} strokeWidth={3} /> : null}</i>{STATUS_LABEL[s].replace(" (courier-reported)", "")}
        </div>;
      })}
      {(status === "DISPUTED" || status === "DELIVERY_FAILED") && <div className="sp-step now alert" role="listitem"><i /> {STATUS_LABEL[status]}</div>}
    </div>
  );
}

/** Renders a QR payload as inline SVG (client-side; the payload never leaves the browser). */
export function QrImage({ payload, className = "sp-qr-box", label }: { payload: string; className?: string; label?: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => { let live = true; qrSvg(payload).then(s => live && setSvg(s)); return () => { live = false; }; }, [payload]);
  return <div className={className} role="img" aria-label={label ?? "Parcel QR code"} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function StageMeter({ label, done, total, pct }: { label: string; done: number; total: number; pct: number }) {
  const tone = total === 0 ? "" : pct >= 90 ? "pos" : pct >= 60 ? "" : pct >= 30 ? "warn" : "neg";
  return <div className="sp-stage-row"><span className="muted">{label}</span>
    <div className={`sp-meter ${tone}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} completion`}><i style={{ width: `${total ? pct : 0}%` }} /></div>
    <b>{total ? `${pct}%` : "—"} <span className="faint" style={{ fontWeight: 400 }}>{done}/{total}</span></b></div>;
}

// ---------------- date filter (ScanProof events use real timestamps) ----------------
export type SpRange = "today" | "7d" | "30d" | "90d" | "all" | "custom";
const iso = (d: Date) => d.toISOString().slice(0, 10);
export function rangeDates(r: SpRange, custom?: { from: string; to: string }) {
  const t = new Date(); const back = (n: number) => iso(new Date(t.getTime() - n * 86_400_000));
  if (r === "custom") return custom ?? { from: "", to: "" };
  if (r === "all") return { from: "", to: "" };
  return { from: r === "today" ? iso(t) : back(r === "7d" ? 6 : r === "30d" ? 29 : 89), to: iso(t) };
}
export function DateFilter({ value, onChange, custom, onCustom }: { value: SpRange; onChange: (r: SpRange) => void; custom: { from: string; to: string }; onCustom: (c: { from: string; to: string }) => void }) {
  return <>
    <select className="select" style={{ width: "auto", height: 38 }} value={value} onChange={e => onChange(e.target.value as SpRange)} aria-label="Date range">
      <option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="all">All time</option><option value="custom">Custom…</option>
    </select>
    {value === "custom" && <>
      <label className="inline">From <input className="input" type="date" value={custom.from} max={custom.to || undefined} onChange={e => onCustom({ ...custom, from: e.target.value })} /></label>
      <label className="inline">To <input className="input" type="date" value={custom.to} min={custom.from || undefined} onChange={e => onCustom({ ...custom, to: e.target.value })} /></label>
    </>}
  </>;
}
export const qs = (o: Record<string, string | undefined>) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&");
export const ago = (isoStr: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(isoStr)) / 1000);
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(isoStr).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
};
export const fullTime = (isoStr: string) => new Date(isoStr).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
