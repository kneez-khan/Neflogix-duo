"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Layers, Printer, QrCode, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api/client";
import { useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { downloadDataUrl, qrPng } from "@/lib/scanproof/client";
import { spCan, type QrCodeDto } from "@/lib/scanproof/model";
import { Badge, Button, Card, DataTable, Drawer, EmptyState, ErrorState, Kpi, KpiSkeletons, PageHead, StatusBadge, TableSkeleton, type Column } from "@/components/ui";
import { fullTime, ParcelStatusBadge, QrImage } from "@/components/scanproof/common";
import { QrRowActions, useOpenLabels, type LabelDto } from "@/components/scanproof/qr-actions";
import { useQrOrders, type QrOrderRow } from "@/components/scanproof/qr-orders";

export default function QrGeneratorPage() {
  const { session } = useAuth(); const role = session?.user.role; const canManage = spCan(role, "sp:qr:manage");
  const { rows, filters, stats, loading, error, retry, data } = useQrOrders();
  const { run, busy } = useMutation(); const [busyId, setBusyId] = useState<string | null>(null);
  const [view, setView] = useState<QrOrderRow | null>(null);

  async function generate(o: QrOrderRow) {
    setBusyId(o.orderId);
    const r = await run<QrCodeDto>("POST", "/scanproof/qr", { orderId: o.orderId }, `QR code issued for ${o.orderNo}`);
    setBusyId(null); if (r.ok) setView({ ...o, qr: r.data, parcelStatus: r.data.parcelStatus, versions: o.versions + 1 });
  }

  const cols: Column<QrOrderRow>[] = [
    { key: "order", header: "Order", sort: o => o.orderNo, render: o => <><div className="strong">{o.orderNo}</div><div className="sub">{date(o.date)} · {o.city}</div></> },
    { key: "courier", header: "Courier / tracking", hideSm: true, sort: o => o.courierName, render: o => <><div>{o.courierName}</div><div className="sub mono">{o.tracking}</div></> },
    { key: "ostatus", header: "Order", sort: o => o.orderStatus, render: o => <StatusBadge s={o.orderStatus} /> },
    { key: "qr", header: "QR code", sort: o => o.qr ? 2 : o.versions ? 1 : 0, render: o => o.qr ? <Badge tone="pos" dot>Active · v{o.qr.version}</Badge> : o.versions ? <Badge tone="neg" dot>Revoked</Badge> : <Badge dot>{o.eligible ? "Not generated" : "Not eligible"}</Badge> },
    { key: "parcel", header: "Parcel", hideSm: true, render: o => o.parcelStatus ? <ParcelStatusBadge s={o.parcelStatus} /> : <span className="faint">—</span> },
    { key: "act", header: "", align: "right", render: o => o.qr ? <QrRowActions qr={o.qr} onChanged={retry} compact />
      : canManage && o.orderStatus !== "Cancelled" ? <Button size="sm" variant="primary" icon={<QrCode size={14} />} loading={busy && busyId === o.orderId} onClick={e => { e.stopPropagation(); void generate(o); }}>Generate</Button> : null },
  ];

  return (
    <>
      <PageHead title="QR Code Generator" sub="One secure QR code per parcel. The code holds only a random token: no customer, address or COD data."
        actions={<Link href="/scanproof/qr/bulk" className="btn"><Layers size={16} />Bulk generate & print</Link>} />
      <div className="grid k4" style={{ marginBottom: 16 }}>
        {loading && !data ? <KpiSkeletons n={4} /> : <>
          <Kpi label="Orders" value={stats.total} sub="In the current order list" icon={<QrCode size={16} />} />
          <Kpi label="Active QR codes" value={stats.active} sub="Printable labels" tone="pos" />
          <Kpi label="Eligible without QR" value={stats.eligibleMissing} sub="Pending / in-transit orders" hl={stats.eligibleMissing > 0} />
          <Kpi label="Revoked, not replaced" value={stats.revoked} sub="Labels that won't scan" tone={stats.revoked ? "neg" : undefined} />
        </>}
      </div>
      <Card pad={false}>
        <div className="toolbar">{filters}</div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading && !data ? <TableSkeleton cols={6} /> :
          <DataTable rows={rows} columns={cols} rowKey={o => o.orderId} onRowClick={o => o.qr && setView(o)} pageSize={15}
            empty={<EmptyState icon={<QrCode size={22} />} title="No orders match" body="Change the filters, or import orders: eligible orders get QR codes automatically." />} />}
      </Card>
      {view?.qr && <QrDrawer row={view} onClose={() => setView(null)} onChanged={() => { setView(null); retry(); }} />}
    </>
  );
}

function QrDrawer({ row, onClose, onChanged }: { row: QrOrderRow; onClose: () => void; onChanged: () => void }) {
  const [label, setLabel] = useState<LabelDto | null>(null); const [err, setErr] = useState<string | null>(null);
  const openLabels = useOpenLabels(); const { session } = useAuth();
  const canPrint = spCan(session?.user.role, "sp:qr:print");
  useEffect(() => {
    if (!canPrint) return;
    api.post<LabelDto[]>("/scanproof/qr/labels", { qrIds: [row.qr!.id] }).then(l => l[0] ? setLabel(l[0]) : setErr("This QR code is no longer active.")).catch(e => setErr(e.message));
  }, [row.qr, canPrint]);
  return <Drawer title={`QR code · ${row.orderNo}`} sub={<>v{row.qr!.version} · issued {fullTime(row.qr!.createdAt)} by {row.qr!.createdBy}</>} onClose={onClose}
    footer={label ? <><Button icon={<Download size={15} />} onClick={async () => downloadDataUrl(`${row.orderNo}-qr-v${label.version}.png`, await qrPng(label.payload, 768))}>Download PNG</Button>
      <Button icon={<Printer size={15} />} onClick={() => openLabels([label.qrId], "thermal")}>Thermal label</Button><Button variant="primary" icon={<Printer size={15} />} onClick={() => openLabels([label.qrId], "a4")}>A4 sheet</Button></> : undefined}>
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ maxWidth: 260, margin: "0 auto", width: "100%" }}>{label ? <QrImage payload={label.payload} label={`QR code for ${row.orderNo}`} /> : err ? <div className="alert err">{err}</div> : !canPrint ? <div className="alert info"><span>Your role can't view printable QR codes.</span></div> : <div className="skel" style={{ aspectRatio: "1", width: "100%" }} />}</div>
      <dl className="dl"><dt>Order</dt><dd>{row.orderNo}</dd><dt>Tracking</dt><dd className="mono">{row.tracking}</dd><dt>Courier</dt><dd>{row.courierName}</dd><dt>Parcel status</dt><dd>{row.parcelStatus ? <ParcelStatusBadge s={row.parcelStatus} /> : "—"}</dd></dl>
      <div className="sp-disclaimer"><ShieldCheck size={15} /><span>The QR code holds only <span className="mono">MXP1.</span> plus a 128-bit random token. The server stores a SHA-256 hash of the token for lookups and an encrypted copy for reprinting. Anyone who reads the code without signing in learns nothing about the order.</span></div>
      <QrRowActions qr={row.qr!} onChanged={onChanged} />
    </div>
  </Drawer>;
}
