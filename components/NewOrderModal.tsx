"use client";
import { useMemo, useState } from "react";
import { PackagePlus } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { pkr } from "@/lib/format";
import type { Order, OrderStatus } from "@/lib/types";
import { Button, Field, Modal } from "@/components/ui";

const STATUSES: OrderStatus[] = ["Pending", "In Transit", "Delivered", "Returned", "Cancelled"];
const today = () => new Date().toISOString().slice(0, 10);

/** Suggests the next order number in the store's existing pattern, e.g. ZL-10512 → ZL-10513. */
function nextOrderNo(existing: string[]) {
  let best: { prefix: string; n: number; width: number } | null = null;
  for (const no of existing) {
    const m = /^(.*?)(\d+)$/.exec(no); if (!m) continue;
    const n = Number(m[2]); if (!best || n > best.n) best = { prefix: m[1], n, width: m[2].length };
  }
  return best ? `${best.prefix}${String(best.n + 1).padStart(best.width, "0")}` : "ORD-1001";
}

export function NewOrderModal({ existing, onClose, onCreated }: { existing: Pick<Order, "orderNo">[]; onClose: () => void; onCreated: (id: string) => void }) {
  const couriers = useApi<{ id: string; name: string; code: string }[]>("/couriers");
  const { run, busy } = useMutation();
  const [f, setF] = useState({
    orderNo: nextOrderNo(existing.map(o => o.orderNo)), date: today(), status: "Pending" as OrderStatus,
    customer: "", phone: "", city: "", address: "",
    product: "", sku: "", qty: "1", unitCost: "", cod: "", weightKg: "0.5",
    courierId: "", tracking: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const v = e.target.value; setF(x => ({ ...x, [k]: v })); setErrors(({ [k]: _, ...r }) => r);
  };
  const courierId = f.courierId || couriers.data?.[0]?.id || "";

  const qty = Number(f.qty) || 0, cod = Number(f.cod) || 0, cogs = (Number(f.unitCost) || 0) * qty;
  const margin = cod - cogs;
  const summary = useMemo(() => ({ cod, cogs, margin }), [cod, cogs, margin]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.customer.trim()) er.customer = "Enter the customer's name.";
    if (!f.phone.trim()) er.phone = "Enter a phone number.";
    if (!f.city.trim()) er.city = "Enter the city.";
    if (!f.address.trim()) er.address = "Enter the delivery address.";
    if (!f.product.trim()) er.product = "Enter the product name.";
    if (!f.sku.trim()) er.sku = "Enter the SKU.";
    if (f.cod === "") er.cod = "Enter the COD amount (0 for prepaid).";
    if (!f.tracking.trim()) er.tracking = "Enter the courier tracking number.";
    setErrors(er); if (Object.keys(er).length) { focusFirst(er); return; }
    const r = await run<{ order: Order; created: string[]; qrGenerated?: number }>("POST", "/orders",
      { ...f, courierId, qty: Number(f.qty), cod: Number(f.cod), unitCost: Number(f.unitCost || 0), weightKg: Number(f.weightKg) }, `Order ${f.orderNo.toUpperCase()} created`);
    if (r.ok) onCreated(r.data.order.id);
    else if (r.error.fields) { setErrors(r.error.fields); focusFirst(r.error.fields); }
  }

  return (
    <Modal title="New order" sub="Add a single order by hand. For many orders at once, use Import." size="lg" onClose={onClose}
      footer={<>
        <div className="no-summary" aria-live="polite">
          <span>COD <b>{pkr(summary.cod)}</b></span>
          <span>Cost <b>{pkr(summary.cogs)}</b></span>
          <span>Gross margin <b className={summary.margin < 0 ? "neg" : ""}>{pkr(summary.margin)}</b></span>
        </div>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="new-order" loading={busy} icon={<PackagePlus size={16} />}>Create order</Button>
      </>}>
      <form id="new-order" onSubmit={submit} noValidate className="no-form">
        <fieldset>
          <legend>Order</legend>
          <div className="no-grid c3">
            <Field label="Order number" htmlFor="orderNo" error={errors.orderNo}><input id="orderNo" className="input mono" value={f.orderNo} onChange={set("orderNo")} maxLength={40} autoCapitalize="characters" /></Field>
            <Field label="Order date" htmlFor="date" error={errors.date}><input id="date" type="date" className="input" value={f.date} max={today()} onChange={set("date")} /></Field>
            <Field label="Status" htmlFor="status"><select id="status" className="select" value={f.status} onChange={set("status")}>{STATUSES.map(s => <option key={s}>{s}</option>)}</select></Field>
          </div>
        </fieldset>

        <fieldset>
          <legend>Customer</legend>
          <div className="no-grid c2">
            <Field label="Full name" htmlFor="customer" error={errors.customer}><input id="customer" className="input" value={f.customer} onChange={set("customer")} maxLength={120} autoComplete="off" autoFocus /></Field>
            <Field label="Phone" htmlFor="phone" error={errors.phone}><input id="phone" className="input" type="tel" inputMode="tel" value={f.phone} onChange={set("phone")} maxLength={20} placeholder="0300 1234567" /></Field>
            <Field label="City" htmlFor="city" error={errors.city}><input id="city" className="input" value={f.city} onChange={set("city")} maxLength={60} list="no-cities" /></Field>
            <Field label="Delivery address" htmlFor="address" error={errors.address}><input id="address" className="input" value={f.address} onChange={set("address")} maxLength={240} /></Field>
          </div>
          <datalist id="no-cities">{["Karachi", "Lahore", "Islamabad", "Rawalpindi", "Faisalabad", "Multan", "Peshawar", "Quetta", "Sialkot", "Gujranwala", "Hyderabad"].map(c => <option key={c} value={c} />)}</datalist>
        </fieldset>

        <fieldset>
          <legend>Product &amp; payment</legend>
          <div className="no-grid c2">
            <Field label="Product" htmlFor="product" error={errors.product}><input id="product" className="input" value={f.product} onChange={set("product")} maxLength={120} /></Field>
            <Field label="SKU" htmlFor="sku" error={errors.sku}><input id="sku" className="input mono" value={f.sku} onChange={set("sku")} maxLength={40} autoCapitalize="characters" /></Field>
          </div>
          <div className="no-grid c4">
            <Field label="Quantity" htmlFor="qty" error={errors.qty}><input id="qty" className="input" type="number" min={1} max={999} step={1} inputMode="numeric" value={f.qty} onChange={set("qty")} /></Field>
            <Field label="Unit cost (PKR)" htmlFor="unitCost" error={errors.unitCost} hint="Your cost, for margin"><input id="unitCost" className="input" type="number" min={0} step="0.01" inputMode="decimal" value={f.unitCost} onChange={set("unitCost")} placeholder="0" /></Field>
            <Field label="COD amount (PKR)" htmlFor="cod" error={errors.cod} hint="0 if prepaid"><input id="cod" className="input" type="number" min={0} step="0.01" inputMode="decimal" value={f.cod} onChange={set("cod")} /></Field>
            <Field label="Weight (kg)" htmlFor="weightKg" error={errors.weightKg}><input id="weightKg" className="input" type="number" min={0.01} max={100} step="0.01" inputMode="decimal" value={f.weightKg} onChange={set("weightKg")} /></Field>
          </div>
        </fieldset>

        <fieldset>
          <legend>Courier</legend>
          <div className="no-grid c2">
            <Field label="Courier" htmlFor="courierId" error={errors.courierId}>
              <select id="courierId" className="select" value={courierId} onChange={set("courierId")} disabled={!couriers.data}>
                {!couriers.data && <option>Loading…</option>}
                {couriers.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></Field>
            <Field label="Tracking number" htmlFor="tracking" error={errors.tracking}><input id="tracking" className="input mono" value={f.tracking} onChange={set("tracking")} maxLength={40} autoCapitalize="characters" /></Field>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

function focusFirst(er: Record<string, string>) {
  const k = Object.keys(er)[0]; if (k) requestAnimationFrame(() => document.getElementById(k)?.focus());
}
