"use client";
import { useState } from "react";
import { Mail, Pencil, Phone, Plus, Truck } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { date, pct, pkr } from "@/lib/format";
import { validate, v } from "@/lib/validation";
import type { Courier } from "@/lib/types";
import { Badge, Button, Card, DemoNote, Drawer, EmptyState, ErrorState, Field, Modal, PageHead, Skeleton, useForm } from "@/components/ui";

type CourierRow = Courier & { shipments: number; deliveredPct: number; rtoPct: number; openExceptions: number; pendingAmount: number; lastSettlement: string | null; batches: number };

export default function CouriersPage() {
  const { session } = useAuth();
  const { data, error, loading, retry } = useApi<CourierRow[]>("/couriers");
  const [detail, setDetail] = useState<CourierRow | null>(null);
  const [editing, setEditing] = useState<CourierRow | "new" | null>(null);
  const manage = can(session?.user.role, "courier:manage");

  return (
    <>
      <PageHead title="Couriers" sub="Courier partners, contacts, rate cards and settlement performance"
        actions={manage && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing("new")}>Add courier</Button>} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div>
        : loading || !data ? <div className="grid k3">{[0, 1, 2].map(i => <div key={i} className="card card-b"><Skeleton h={18} w="50%" /><Skeleton h={12} w="70%" style={{ marginTop: 10 }} /><Skeleton h={80} style={{ marginTop: 16 }} /></div>)}</div>
        : !data.length ? <div className="card"><EmptyState icon={<Truck size={22} />} title="No couriers yet" body="Add the couriers you ship with and their rate cards to start reconciling." action={manage ? <Button variant="primary" size="sm" onClick={() => setEditing("new")}>Add courier</Button> : undefined} /></div>
        : <div className="grid k3">{data.map(c => (
          <section key={c.id} className="card" style={{ display: "flex", flexDirection: "column" }}>
            <div className="card-h">
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <span style={{ width: 40, height: 40, borderRadius: 10, background: "var(--accent-soft)", color: "var(--accent)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12.5 }}>{c.code}</span>
                <div><h3>{c.name}</h3><p>{c.serviceAreas}</p></div>
              </div>
              <Badge tone={c.active ? "pos" : ""} dot>{c.active ? "Active" : "Inactive"}</Badge>
            </div>
            <div className="card-b" style={{ flex: 1 }}>
              <div className="grid half" style={{ gap: 12 }}>
                <div><div className="muted" style={{ fontSize: 12 }}>Shipments</div><b style={{ fontSize: 18 }}>{c.shipments}</b></div>
                <div><div className="muted" style={{ fontSize: 12 }}>Delivery success</div><b style={{ fontSize: 18 }}>{pct(c.deliveredPct)}</b></div>
                <div><div className="muted" style={{ fontSize: 12 }}>RTO rate</div><b style={{ fontSize: 18 }} className={c.rtoPct > 20 ? "neg" : ""}>{pct(c.rtoPct)}</b></div>
                <div><div className="muted" style={{ fontSize: 12 }}>Open exceptions</div><b style={{ fontSize: 18 }} className={c.openExceptions ? "warn-t" : ""}>{c.openExceptions}</b></div>
              </div>
              <div className="meter" style={{ marginTop: 14 }} title={`Delivered ${pct(c.deliveredPct)} / Returned ${pct(c.rtoPct)}`}>
                <div style={{ width: `${c.deliveredPct}%`, background: "var(--c2)" }} /><div style={{ width: `${c.rtoPct}%`, background: "var(--c3)" }} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14, fontSize: 13 }}>
                <span className="muted">Awaiting settlement</span><b>{pkr(c.pendingAmount)}</b></div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 13 }}>
                <span className="muted">Last settlement</span><span>{c.lastSettlement ? date(c.lastSettlement) : "—"}</span></div>
            </div>
            <div className="modal-f" style={{ justifyContent: "space-between" }}>
              <Button size="sm" variant="ghost" onClick={() => setDetail(c)}>View details</Button>
              {manage && <Button size="sm" icon={<Pencil size={14} />} onClick={() => setEditing(c)}>Edit</Button>}
            </div>
          </section>
        ))}</div>}

      {detail && <Drawer title={detail.name} sub={<span className="mono">{detail.code}</span>} onClose={() => setDetail(null)}
        footer={manage ? <Button icon={<Pencil size={14} />} onClick={() => { setEditing(detail); setDetail(null); }}>Edit courier</Button> : undefined}>
        <div className="section-t" style={{ marginTop: 0 }}>Contact</div>
        <dl className="dl"><dt>Account manager</dt><dd>{detail.contactName}</dd>
          <dt>Phone</dt><dd><a href={`tel:${detail.phone}`} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Phone size={14} />{detail.phone}</a></dd>
          <dt>Email</dt><dd><a href={`mailto:${detail.email}`} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Mail size={14} />{detail.email}</a></dd>
          <dt>Service areas</dt><dd>{detail.serviceAreas}</dd><dt>Settlement SLA</dt><dd>{detail.slaDays} days</dd></dl>
        <div className="section-t">Active rate card · from {date(detail.rate.effectiveFrom)}</div>
        <div className="calc">
          <div><span>First {detail.rate.slabKg} kg</span><span>{pkr(detail.rate.base)}</span></div>
          <div><span>Each extra {detail.rate.slabKg} kg</span><span>{pkr(detail.rate.extraSlab)}</span></div>
          <div><span>COD fee</span><span>{detail.rate.codPct}% of COD</span></div>
          <div><span>Return (RTO) fee</span><span>{pkr(detail.rate.rtoFee)}</span></div>
          <div><span>Tax on charges</span><span>{detail.rate.taxPct}%</span></div>
        </div>
        <div className="section-t">Settlement status</div>
        <dl className="dl"><dt>Batches received</dt><dd>{detail.batches}</dd><dt>Awaiting settlement</dt><dd>{pkr(detail.pendingAmount)}</dd><dt>Open exceptions</dt><dd>{detail.openExceptions}</dd></dl>
      </Drawer>}
      {editing && <CourierForm initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CourierForm({ initial, onClose }: { initial: CourierRow | null; onClose: () => void }) {
  const s = (n: number | undefined) => n === undefined ? "" : String(n);
  const { values, errors, setErrors, bind } = useForm({
    name: initial?.name ?? "", code: initial?.code ?? "", contactName: initial?.contactName ?? "", phone: initial?.phone ?? "", email: initial?.email ?? "",
    serviceAreas: initial?.serviceAreas ?? "", slaDays: s(initial?.slaDays ?? 7),
    slabKg: s(initial?.rate.slabKg ?? 0.5), base: s(initial?.rate.base), extraSlab: s(initial?.rate.extraSlab), codPct: s(initial?.rate.codPct), rtoFee: s(initial?.rate.rtoFee), taxPct: s(initial?.rate.taxPct ?? 16),
  });
  const { run, busy } = useMutation();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, {
      name: [v.required("Courier name"), v.maxLen(60)], code: [v.required("Code"), v.courierCode()], email: [v.required("Email"), v.email()], phone: [v.phone()],
      slaDays: [v.required("SLA"), v.range(1, 90, "SLA days")], slabKg: [v.required("Slab"), v.positiveAmount("Slab", 10)],
      base: [v.required("Base fee"), v.positiveAmount("Base fee", 100000)], extraSlab: [v.required("Extra slab fee"), v.nonNegativeAmount("Extra slab fee")],
      codPct: [v.required("COD fee %"), v.range(0, 100, "COD fee %")], rtoFee: [v.required("RTO fee"), v.nonNegativeAmount("RTO fee")], taxPct: [v.required("Tax %"), v.range(0, 100, "Tax %")],
    });
    setErrors(errs); if (Object.keys(errs).length) return;
    const body = { name: values.name.trim(), code: values.code, contactName: values.contactName, phone: values.phone, email: values.email, serviceAreas: values.serviceAreas, slaDays: Number(values.slaDays),
      rate: { slabKg: +values.slabKg, base: +values.base, extraSlab: +values.extraSlab, codPct: +values.codPct, rtoFee: +values.rtoFee, taxPct: +values.taxPct, effectiveFrom: initial?.rate.effectiveFrom ?? "2026-12-01" } };
    const r = initial ? await run("PATCH", `/couriers/${initial.id}`, body, "Courier updated") : await run("POST", "/couriers", body, "Courier added");
    if (r.ok) onClose(); else setErrors(r.error.fields);
  }
  return (
    <Modal size="lg" title={initial ? `Edit ${initial.name}` : "Add courier"} sub="Rate-card values drive expected charges in reconciliation." onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="courier-form" loading={busy}>{initial ? "Save changes" : "Add courier"}</Button></>}>
      <form id="courier-form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Courier name" htmlFor="name" error={errors.name}><input className="input" {...bind("name")} /></Field>
          <Field label="Code" htmlFor="code" error={errors.code} hint="2–5 capital letters"><input className="input mono" disabled={!!initial} {...bind("code")} /></Field>
          <Field label="Account manager" htmlFor="contactName" error={errors.contactName}><input className="input" {...bind("contactName")} /></Field>
          <Field label="Phone" htmlFor="phone" error={errors.phone}><input className="input" inputMode="tel" {...bind("phone")} /></Field>
          <Field label="Settlement email" htmlFor="email" error={errors.email}><input className="input" type="email" {...bind("email")} /></Field>
          <Field label="Settlement SLA (days)" htmlFor="slaDays" error={errors.slaDays}><input className="input" inputMode="numeric" {...bind("slaDays")} /></Field>
          <Field className="full" label="Service areas" htmlFor="serviceAreas" error={errors.serviceAreas}><input className="input" {...bind("serviceAreas")} /></Field>
        </div>
        <div className="section-t">Rate card</div>
        <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          <Field label="Weight slab (kg)" htmlFor="slabKg" error={errors.slabKg}><input className="input" inputMode="decimal" {...bind("slabKg")} /></Field>
          <Field label="Base fee (PKR)" htmlFor="base" error={errors.base}><input className="input" inputMode="decimal" {...bind("base")} /></Field>
          <Field label="Extra slab fee" htmlFor="extraSlab" error={errors.extraSlab}><input className="input" inputMode="decimal" {...bind("extraSlab")} /></Field>
          <Field label="COD fee (%)" htmlFor="codPct" error={errors.codPct}><input className="input" inputMode="decimal" {...bind("codPct")} /></Field>
          <Field label="RTO fee (PKR)" htmlFor="rtoFee" error={errors.rtoFee}><input className="input" inputMode="decimal" {...bind("rtoFee")} /></Field>
          <Field label="Tax (%)" htmlFor="taxPct" error={errors.taxPct}><input className="input" inputMode="decimal" {...bind("taxPct")} /></Field>
        </div>
        {initial && <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>Demo note: edits update the current rate card in place. The planned backend creates a new rate-card version instead (BR-04).</p>}
      </form>
    </Modal>
  );
}
