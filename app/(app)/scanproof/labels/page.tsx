"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Printer, Tag } from "lucide-react";
import { api, ApiError } from "@/lib/api/client";
import { Button, Card, EmptyState, ErrorState, PageHead, Segmented, Skeleton } from "@/components/ui";
import { QrImage } from "@/components/scanproof/common";
import type { LabelDto } from "@/components/scanproof/qr-actions";

/** Printable parcel labels: A4 (3 × 7, 63.5 × 38.1 mm, L7160-style) or 100 × 150 mm thermal. */
function Labels() {
  const params = useSearchParams(); const router = useRouter();
  const [format, setFormat] = useState<"a4" | "thermal">(params.get("format") === "thermal" ? "thermal" : "a4");
  const [labels, setLabels] = useState<LabelDto[] | null>(null); const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    let ids = (params.get("ids") ?? "").split(",").filter(Boolean);
    if (!ids.length) try { ids = JSON.parse(sessionStorage.getItem("sp_label_ids") ?? "[]"); } catch { ids = []; }
    if (!ids.length) { setLabels([]); return; }
    api.post<LabelDto[]>("/scanproof/qr/labels", { qrIds: ids }).then(setLabels).catch(setError);
  }, [params]);
  useEffect(() => {
    // Page size for the browser's print dialog.
    const st = document.createElement("style"); st.textContent = `@page { size: ${format === "a4" ? "A4" : "100mm 150mm"}; margin: 0; }`;
    document.head.appendChild(st); return () => st.remove();
  }, [format]);
  const sheets = useMemo(() => {
    if (!labels) return [];
    if (format === "thermal") return labels.map(l => [l]);
    const out: LabelDto[][] = []; for (let i = 0; i < labels.length; i += 21) out.push(labels.slice(i, i + 21)); return out;
  }, [labels, format]);

  return (
    <>
      <div className="no-print">
        <PageHead title="Parcel Labels" sub={labels ? `${labels.length} label${labels.length === 1 ? "" : "s"} · ${sheets.length} page${sheets.length === 1 ? "" : "s"}` : "Preparing labels…"}
          actions={<>
            <Button icon={<ArrowLeft size={16} />} onClick={() => router.back()}>Back</Button>
            <Segmented value={format} onChange={setFormat} options={[{ value: "a4", label: "A4 sheet (21)" }, { value: "thermal", label: "Thermal 100×150" }]} />
            <Button variant="primary" icon={<Printer size={16} />} disabled={!labels?.length} onClick={() => window.print()}>Print</Button>
          </>} />
        <div className="alert info" style={{ marginBottom: 16 }}><span>Print at <b>100% / actual size</b> with margins set to <b>none</b>. Only active QR codes are printed; revoked codes are left out. Printing is recorded in the audit log.</span></div>
      </div>
      {error ? <Card><ErrorState error={error} /></Card> : !labels ? <Card><Skeleton h={300} /></Card> : !labels.length ? <Card><EmptyState icon={<Tag size={22} />} title="No labels to print" body="Select orders with active QR codes in Bulk QR & Labels, or open a QR code and choose Print." /></Card> :
        <div style={{ overflowX: "auto" }}>{sheets.map((sheet, i) => format === "a4"
          ? <div key={i} className="sp-sheet a4">{sheet.map(l => <div key={l.qrId} className="sp-label">
              <div className="q"><QrImage payload={l.payload} className="" label={`QR ${l.orderNo}`} /></div>
              <div className="t"><span className="brand">MarginX ScanProof</span><b>{l.orderNo}</b><span className="mono">{l.tracking}</span><span>{l.courierCode} · {l.city}</span><span>{l.sku} × {l.qty} · v{l.version}</span></div>
            </div>)}</div>
          : <div key={i} className="sp-sheet thermal">{sheet.map(l => <div key={l.qrId} className="sp-thermal">
              <div className="hd"><span>{l.courierName}</span><span>v{l.version}</span></div>
              <div className="q"><QrImage payload={l.payload} className="" label={`QR ${l.orderNo}`} /></div>
              <div className="ft"><b>{l.orderNo}</b><span className="mono">Tracking: {l.tracking}</span><span>{l.city} · {l.sku} × {l.qty}</span><span style={{ fontSize: "7pt" }}>Scan with MarginX ScanProof. This code contains no customer data.</span></div>
            </div>)}</div>)}</div>}
    </>
  );
}
export default function Page() { return <Suspense><Labels /></Suspense>; }
