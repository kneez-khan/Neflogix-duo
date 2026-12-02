"use client";
import { useState } from "react";
import { useApi } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { spCan, STATUS_LABEL, STATUS_ORDER, type ParcelStatus, type ProofStage, type ScanDto } from "@/lib/scanproof/model";
import { FilterSelect } from "@/components/ui";
import { DateFilter, qs, rangeDates, type SpRange } from "./common";

export interface Analytics {
  kpis: {
    qrGenerated: number; qrActive: number; qrRevoked: number; parcels: number; scans: number; acceptedScans: number; parcelsScanned: number;
    duplicateAttempts: number; rejectedScans: number; missingEvidence: number; disputed: number; pendingVerification: number;
    codDeliveredNoEvidence: number; codAtRiskNoEvidence: number;
    packing: { done: number; total: number; pct: number }; dispatch: { done: number; total: number; pct: number };
    delivery: { done: number; total: number; pct: number }; return: { done: number; total: number; pct: number };
  };
  statusBreakdown: { status: ParcelStatus; count: number }[];
  scanResults: { result: string; count: number }[];
  daily: { label: string; accepted: number; rejected: number }[];
  byCourier: { id: string; name: string; parcels: number; gaps: number; disputes: number }[];
  byStaff: { id: string; name: string; role: string; scans: number; proofs: number; photos: number }[];
  gaps: { parcelId: string; orderNo: string; stage: ProofStage; reason: string }[];
  recent: ScanDto[];
}

/** Filter state + bar for analytics views. Every number comes from /scanproof/analytics. */
export function useAnalytics(defaultRange: SpRange = "30d") {
  const { session } = useAuth(); const role = session?.user.role;
  const [range, setRange] = useState<SpRange>(defaultRange); const [custom, setCustom] = useState({ from: "", to: "" });
  const [courier, setCourier] = useState(""); const [staff, setStaff] = useState(""); const [status, setStatus] = useState("");
  const { from, to } = rangeDates(range, custom);
  const res = useApi<Analytics>(`/scanproof/analytics?${qs({ from, to, courier, staff, status })}`);
  const couriers = useApi<{ id: string; name: string }[]>("/scanproof/couriers");
  const staffList = useApi<{ id: string; name: string; role: string }[]>(spCan(role, "sp:dispute:view") ? "/scanproof/staff" : null);
  const bar = <>
    <DateFilter value={range} onChange={setRange} custom={custom} onCustom={setCustom} />
    <FilterSelect label="Courier" value={courier} onChange={setCourier} options={[{ value: "", label: "All couriers" }, ...(couriers.data ?? []).map(c => ({ value: c.id, label: c.name }))]} />
    {staffList.data && <FilterSelect label="Staff" value={staff} onChange={setStaff} options={[{ value: "", label: "All staff" }, ...staffList.data.map(s => ({ value: s.id, label: s.name }))]} />}
    <FilterSelect label="Parcel status" value={status} onChange={setStatus} options={[{ value: "", label: "All statuses" }, ...STATUS_ORDER.map(s => ({ value: s, label: STATUS_LABEL[s] }))]} />
  </>;
  return { ...res, bar, from, to };
}
export const STATUS_COLOR: Record<ParcelStatus, string> = {
  QR_GENERATED: "var(--c5)", AWAITING_PACKING: "var(--c3)", PACKING_PROOF_UPLOADED: "var(--c2)", READY_FOR_DISPATCH: "var(--c1)", HANDED_OVER: "var(--violet)",
  IN_TRANSIT: "var(--info)", OUT_FOR_DELIVERY: "#0891b2", DELIVERED: "var(--pos)", DELIVERY_FAILED: "var(--neg)", RETURN_INITIATED: "var(--warn)", RETURNED_TO_WAREHOUSE: "#a16207", DISPUTED: "var(--c4)",
};
