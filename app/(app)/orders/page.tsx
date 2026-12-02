"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Boxes, Download, Plus, Upload } from "lucide-react";
import { NewOrderModal } from "@/components/NewOrderModal";
import { rangeQuery, useApi, useApp } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { date, downloadCsv, pkr, TYPE_LABEL } from "@/lib/format";
import type { Order } from "@/lib/types";
import type { Charges } from "@/lib/finance";
import { Button, Card, DataTable, DemoNote, Drawer, EmptyState, ErrorState, FilterSelect, PageHead, SearchInput, StatusBadge, TableSkeleton, type Column } from "@/components/ui";
import { ImportModal } from "@/components/ImportModal";
import { ScanProofPanel } from "@/components/scanproof/order-panel";

type OrderRow = Order & { courierName: string; charges: Charges | null; recon: { type: string; variance: number; expectedNet: number; actualNet: number | null; status: string; id: string } | null };
const SAMPLE = "order_id,order_date,tracking_no,courier,status,cod_amount,weight_kg,city,sku,qty,unit_cost\nZL-20001,2026-11-28,SWX9000001,SWX,In Transit,3500,1.2,Lahore,ZL-LAMP-03,1,1750\n";

function Orders() {
  const { range } = useApp(); const { session } = useAuth();
  const params = useSearchParams(); const router = useRouter();
  const { data, error, loading, retry } = useApi<OrderRow[]>(`/orders?${rangeQuery(range)}`);
  const [q, setQ] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState("");
  const [courier, setCourier] = useState("");
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState(params.get("new") === "1");
  const selectedId = params.get("id");
  useEffect(() => { const pq = params.get("q"); if (pq !== null) setQ(pq); }, [params]);

  const rows = useMemo(() => (data ?? []).filter(o => {
    const s = q.trim().toLowerCase();
    return (!s || [o.orderNo, o.tracking, o.customer, o.city, o.product].some(x => x.toLowerCase().includes(s)))
      && (!status || o.status === status) && (!courier || o.courierId === courier);
  }), [data, q, status, courier]);
  const couriers = useMemo(() => [...new Map((data ?? []).map(o => [o.courierId, o.courierName])).entries()], [data]);
  const selected = data?.find(o => o.id === selectedId) ?? null;
  const open = (o: OrderRow) => router.push(`/orders?id=${o.id}`, { scroll: false });

  const cols: Column<OrderRow>[] = [
    { key: "order", header: "Order", sort: o => o.orderNo, render: o => <><div className="strong">{o.orderNo}</div><div className="sub">{date(o.date)}</div></> },
    { key: "customer", header: "Customer", sort: o => o.customer, render: o => <><div>{o.customer}</div><div className="sub">{o.city}</div></> },
    { key: "product", header: "Product", hideSm: true, render: o => <><div style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.product}</div><div className="sub mono">{o.sku} × {o.qty}</div></> },
    { key: "courier", header: "Courier", hideSm: true, sort: o => o.courierName, render: o => <><div>{o.courierName}</div><div className="sub mono">{o.tracking}</div></> },
    { key: "status", header: "Status", sort: o => o.status, render: o => <StatusBadge s={o.status} /> },
    { key: "cod", header: "COD", align: "right", sort: o => o.cod, render: o => <span className="strong">{pkr(o.cod)}</span> },
    { key: "recon", header: "Reconciliation", hideSm: true, render: o => o.recon ? <StatusBadge s={o.recon.type} label={TYPE_LABEL[o.recon.type]} /> : <span className="faint">—</span> },
  ];

  return (
    <>
      <PageHead title="Orders" sub="Store orders with COD amount, courier and delivery status"
        actions={<>
          <Button icon={<Download size={16} />} onClick={() => downloadCsv("orders.csv", rows.map(o => ({ order_id: o.orderNo, date: o.date, customer: o.customer, city: o.city, sku: o.sku, qty: o.qty, cod: o.cod, courier: o.courierName, tracking: o.tracking, status: o.status })))} disabled={!rows.length}>Export</Button>
          {can(session?.user.role, "import") && <Button icon={<Upload size={16} />} onClick={() => setImporting(true)}>Import</Button>}
          {can(session?.user.role, "import") && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>New order</Button>}
        </>} />
      <DemoNote />
      <Card pad={false}>
        <div className="toolbar">
          <SearchInput value={q} onChange={setQ} placeholder="Search order, tracking, customer, city" />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "All statuses" }, ...["Pending", "In Transit", "Delivered", "Returned", "Cancelled"].map(s => ({ value: s, label: s }))]} />
          <FilterSelect label="Courier" value={courier} onChange={setCourier} options={[{ value: "", label: "All couriers" }, ...couriers.map(([id, n]) => ({ value: id, label: n }))]} />
          {(q || status || courier) && <Button variant="ghost" size="sm" onClick={() => { setQ(""); setStatus(""); setCourier(""); }}>Clear filters</Button>}
        </div>
        {error ? <ErrorState error={error} onRetry={retry} /> : loading ? <TableSkeleton cols={7} /> :
          <DataTable rows={rows} columns={cols} rowKey={o => o.id} onRowClick={open} initialSort={{ key: "order", dir: "desc" }}
            empty={data?.length ? <EmptyState title="No matching orders" body="Try a different search term or clear the filters." action={<Button size="sm" onClick={() => { setQ(""); setStatus(""); setCourier(""); }}>Clear filters</Button>} />
              : <EmptyState icon={<Boxes size={22} />} title="No orders yet" body="Add an order by hand, or import your store's order export to start matching COD payments." action={can(session?.user.role, "import") ? <div style={{ display: "flex", gap: 8 }}><Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => setCreating(true)}>New order</Button><Button size="sm" onClick={() => setImporting(true)}>Import orders</Button></div> : undefined} />} />}
      </Card>
      {selected && <OrderDrawer o={selected} onClose={() => router.push("/orders", { scroll: false })} />}
      {selectedId && !loading && !selected && data && <Drawer title="Order not found" onClose={() => router.push("/orders")}><EmptyState title="Order not found" body="It may be outside the selected date range. Change the range in the top bar." /></Drawer>}
      {creating && <NewOrderModal existing={data ?? []} onClose={() => setCreating(false)}
        onCreated={id => { setCreating(false); retry(); router.push(`/orders?id=${id}`, { scroll: false }); }} />}
      {importing && <ImportModal title="Import orders" endpoint="/orders/import" sample={SAMPLE} onClose={() => { setImporting(false); retry(); }}
        required={["order_id", "order_date", "tracking_no", "courier", "status", "cod_amount", "weight_kg", "city", "sku", "qty", "unit_cost"]} />}
    </>
  );
}

function OrderDrawer({ o, onClose }: { o: OrderRow; onClose: () => void }) {
  const c = o.charges;
  return (
    <Drawer title={o.orderNo} sub={<><StatusBadge s={o.status} /> <span className="muted">· placed {date(o.date)}</span></>} onClose={onClose}>
      <div className="section-t" style={{ marginTop: 0 }}>Customer</div>
      <dl className="dl"><dt>Name</dt><dd>{o.customer}</dd><dt>Phone</dt><dd>{o.phone}</dd><dt>Address</dt><dd>{o.address}, {o.city}</dd></dl>
      <div className="section-t">Product</div>
      <dl className="dl"><dt>Item</dt><dd>{o.product}</dd><dt>SKU × qty</dt><dd className="mono">{o.sku} × {o.qty}</dd><dt>Weight</dt><dd>{o.weightKg} kg</dd><dt>COD amount</dt><dd className="strong">{pkr(o.cod)}</dd><dt>Product cost (COGS)</dt><dd>{pkr(o.cogs)}</dd></dl>
      <div className="section-t">Courier &amp; delivery</div>
      <dl className="dl"><dt>Courier</dt><dd>{o.courierName}</dd><dt>Tracking</dt><dd className="mono">{o.tracking}</dd>
        <dt>Delivery status</dt><dd><StatusBadge s={o.status} /></dd>
        {o.deliveredAt && <><dt>Delivered</dt><dd>{date(o.deliveredAt)}</dd></>}{o.returnedAt && <><dt>Returned</dt><dd>{date(o.returnedAt)}</dd></>}</dl>
      {c && <>
        <div className="section-t">Expected courier charges (rate card)</div>
        <div className="calc">
          {o.status === "Delivered" && <div><span>COD collected</span><span>{pkr(o.cod)}</span></div>}
          <div><span>Delivery fee</span><span>−{pkr(c.df)}</span></div>
          {c.cf > 0 && <div><span>COD fee</span><span>−{pkr(c.cf)}</span></div>}
          {c.rf > 0 && <div><span>Return (RTO) fee</span><span>−{pkr(c.rf)}</span></div>}
          <div><span>Tax on charges</span><span>−{pkr(c.tax)}</span></div>
          <div><span>Expected net remittance</span><span>{pkr(o.status === "Delivered" ? o.cod - c.total : -c.total)}</span></div>
        </div>
      </>}
      {o.recon && <>
        <div className="section-t">Reconciliation</div>
        <dl className="dl"><dt>Result</dt><dd><StatusBadge s={o.recon.type} label={TYPE_LABEL[o.recon.type]} /></dd>
          <dt>Received</dt><dd>{o.recon.actualNet === null ? "Not yet settled" : pkr(o.recon.actualNet)}</dd>
          <dt>Variance</dt><dd className={o.recon.variance < 0 ? "neg" : ""}>{pkr(o.recon.variance, { sign: true })}</dd></dl>
      </>}
      <ScanProofPanel orderId={o.id} orderStatus={o.status} reconResultId={o.recon?.id} />
    </Drawer>
  );
}

export default function Page() { return <Suspense><Orders /></Suspense>; }
