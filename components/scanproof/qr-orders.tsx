"use client";
import { useMemo, useState } from "react";
import { useApi } from "@/lib/app-state";
import { STATUS_LABEL, type ParcelStatus, type QrCodeDto } from "@/lib/scanproof/model";
import { FilterSelect, SearchInput } from "@/components/ui";

export interface QrOrderRow {
  orderId: string; orderNo: string; date: string; tracking: string; courierId: string; courierName: string; city: string; orderStatus: string;
  eligible: boolean; parcelId: string | null; parcelStatus: ParcelStatus | null; qr: QrCodeDto | null; versions: number;
}

/** Shared data + filters for the QR Generator and Bulk QR pages. */
export function useQrOrders() {
  const res = useApi<QrOrderRow[]>("/scanproof/orders");
  const [q, setQ] = useState(""); const [status, setStatus] = useState(""); const [courier, setCourier] = useState(""); const [qr, setQr] = useState("");
  const couriers = useMemo(() => [...new Map((res.data ?? []).map(o => [o.courierId, o.courierName])).entries()], [res.data]);
  const rows = useMemo(() => (res.data ?? []).filter(o =>
    (!q || [o.orderNo, o.tracking, o.city].some(x => x.toLowerCase().includes(q.toLowerCase()))) && (!status || o.orderStatus === status) && (!courier || o.courierId === courier)
    && (!qr || (qr === "none" ? !o.qr : qr === "active" ? !!o.qr : qr === "revoked" ? !o.qr && o.versions > 0 : qr === "eligible" ? o.eligible && !o.qr : true))), [res.data, q, status, courier, qr]);
  const filters = <>
    <SearchInput value={q} onChange={setQ} placeholder="Search order, tracking, city" />
    <FilterSelect label="Order status" value={status} onChange={setStatus} options={[{ value: "", label: "All order statuses" }, ...["Pending", "In Transit", "Delivered", "Returned", "Cancelled"].map(s => ({ value: s, label: s }))]} />
    <FilterSelect label="Courier" value={courier} onChange={setCourier} options={[{ value: "", label: "All couriers" }, ...couriers.map(([id, n]) => ({ value: id, label: n }))]} />
    <FilterSelect label="QR state" value={qr} onChange={setQr} options={[{ value: "", label: "Any QR state" }, { value: "eligible", label: "Eligible, no QR yet" }, { value: "none", label: "No active QR" }, { value: "active", label: "Active QR" }, { value: "revoked", label: "Revoked (no active QR)" }]} />
  </>;
  const stats = useMemo(() => { const d = res.data ?? []; return { total: d.length, active: d.filter(o => o.qr).length, eligibleMissing: d.filter(o => o.eligible && !o.qr).length, revoked: d.filter(o => !o.qr && o.versions > 0).length }; }, [res.data]);
  return { ...res, rows, filters, stats, qrState: qr, setQrState: setQr };
}
export const parcelLabel = (s: ParcelStatus | null) => s ? STATUS_LABEL[s] : "—";
