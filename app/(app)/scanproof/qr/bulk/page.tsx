"use client";
import { useMemo, useState } from "react";
import { CheckSquare, Layers, Printer, QrCode, Square, X } from "lucide-react";
import { useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { spCan, type QrCodeDto } from "@/lib/scanproof/model";
import { Badge, Button, Card, EmptyState, ErrorState, Modal, PageHead, Segmented, StatusBadge, TableSkeleton } from "@/components/ui";
import { useOpenLabels } from "@/components/scanproof/qr-actions";
import { useQrOrders } from "@/components/scanproof/qr-orders";

const PAGE = 50;
export default function BulkQrPage() {
  const { session } = useAuth(); const canManage = spCan(session?.user.role, "sp:qr:manage");
  const { rows, filters, loading, error, retry, data, setQrState } = useQrOrders();
  const [sel, setSel] = useState<Set<string>>(new Set()); const [page, setPage] = useState(0);
  const [format, setFormat] = useState<"a4" | "thermal">("a4");
  const { run, busy } = useMutation(); const openLabels = useOpenLabels();
  const [result, setResult] = useState<{ created: QrCodeDto[]; skipped: { orderNo?: string; orderId: string; reason: string }[] } | null>(null);
  const view = rows.slice(page * PAGE, page * PAGE + PAGE);
  const selected = useMemo(() => (data ?? []).filter(o => sel.has(o.orderId)), [data, sel]);
  const toGenerate = selected.filter(o => !o.qr && o.orderStatus !== "Cancelled");
  const printable = selected.filter(o => o.qr).map(o => o.qr!.id);
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOnPage = view.length > 0 && view.every(o => sel.has(o.orderId));

  async function generate() {
    const r = await run<{ created: QrCodeDto[]; skipped: { orderNo?: string; orderId: string; reason: string }[] }>("POST", "/scanproof/qr/bulk", { orderIds: toGenerate.map(o => o.orderId) });
    if (r.ok) setResult(r.data);
  }

  return (
    <>
      <PageHead title="Bulk QR & Label Printing" sub="Generate QR codes for many orders at once and print parcel labels on A4 sheets (3 × 7) or 100 × 150 mm thermal labels." />
      <Card pad={false}>
        <div className="toolbar">{filters}
          <Button size="sm" variant="ghost" onClick={() => { setQrState("eligible"); setPage(0); }}>Show eligible without QR</Button>
        </div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading && !data ? <TableSkeleton cols={6} /> : !rows.length ? <EmptyState icon={<Layers size={22} />} title="No orders match" body="Change the filters to find orders." /> : <>
          <div className="table-scroll"><table className="dt">
            <thead><tr>
              <th className="sel"><button className="btn ghost sm icon" aria-label={allOnPage ? "Unselect page" : "Select page"} onClick={() => setSel(s => { const n = new Set(s); view.forEach(o => allOnPage ? n.delete(o.orderId) : n.add(o.orderId)); return n; })}>{allOnPage ? <CheckSquare size={16} /> : <Square size={16} />}</button></th>
              <th>Order</th><th className="hide-sm">Courier</th><th>Order status</th><th>QR</th><th className="hide-sm">Date</th></tr></thead>
            <tbody>{view.map(o => <tr key={o.orderId} className="clickable" onClick={() => toggle(o.orderId)} aria-selected={sel.has(o.orderId)}>
              <td className="sel"><input type="checkbox" checked={sel.has(o.orderId)} onChange={() => toggle(o.orderId)} onClick={e => e.stopPropagation()} aria-label={`Select ${o.orderNo}`} /></td>
              <td><div className="strong">{o.orderNo}</div><div className="sub mono">{o.tracking}</div></td>
              <td className="hide-sm">{o.courierName}</td><td><StatusBadge s={o.orderStatus} /></td>
              <td>{o.qr ? <Badge tone="pos" dot>v{o.qr.version}</Badge> : o.versions ? <Badge tone="neg" dot>Revoked</Badge> : <Badge dot>None</Badge>}</td>
              <td className="hide-sm">{date(o.date)}</td></tr>)}</tbody>
          </table></div>
          <div className="pager"><span>Showing <b>{page * PAGE + 1}–{Math.min(rows.length, (page + 1) * PAGE)}</b> of <b>{rows.length}</b> · <button className="btn ghost sm" onClick={() => setSel(new Set(rows.map(o => o.orderId)))}>Select all {rows.length} filtered</button></span>
            <div className="btns"><Button size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Prev</Button><Button size="sm" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>
        </>}
      </Card>
      {sel.size > 0 && <div className="sp-selbar" role="region" aria-label="Bulk actions">
        <span><b>{sel.size}</b> selected · {toGenerate.length} need a QR · {printable.length} printable</span>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {canManage && <Button variant="primary" icon={<QrCode size={15} />} disabled={!toGenerate.length || toGenerate.length > 500} loading={busy} onClick={generate}>Generate {toGenerate.length || ""} QR</Button>}
          <Segmented value={format} onChange={setFormat} options={[{ value: "a4", label: "A4" }, { value: "thermal", label: "Thermal" }]} />
          <Button icon={<Printer size={15} />} disabled={!printable.length} onClick={() => openLabels(printable, format)}>Print {printable.length || ""} labels</Button>
          <Button icon={<X size={15} />} onClick={() => setSel(new Set())} aria-label="Clear selection" />
        </span>
      </div>}
      {result && <Modal title="Bulk generation finished" sub={`${result.created.length} QR codes issued · ${result.skipped.length} skipped`} onClose={() => setResult(null)}
        footer={<><Button onClick={() => setResult(null)}>Close</Button>{result.created.length > 0 && <Button variant="primary" icon={<Printer size={15} />} onClick={() => openLabels(result.created.map(q => q.id), format)}>Print the {result.created.length} new labels</Button>}</>}>
        {result.skipped.length ? <><p className="muted" style={{ marginTop: 0 }}>Skipped orders:</p><ul style={{ margin: 0, paddingLeft: 18, maxHeight: 240, overflow: "auto" }}>{result.skipped.map(s => <li key={s.orderId}><b>{s.orderNo ?? s.orderId}</b>: {s.reason}</li>)}</ul></>
          : <p style={{ margin: 0 }}>Every selected order received a unique QR code. Each one is recorded in its parcel timeline and the audit log.</p>}
      </Modal>}
    </>
  );
}
