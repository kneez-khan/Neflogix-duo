"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useApi, useMutation } from "@/lib/app-state";
import { pkr, TYPE_LABEL } from "@/lib/format";
import { DISPUTE_REASONS, type DisputeDto, type ParcelDto } from "@/lib/scanproof/model";
import { Button, Field, Modal } from "@/components/ui";

/** Opens a ScanProof dispute. Evidence (proofs, scans, timeline) is attached automatically by the API. */
export function NewDisputeModal({ parcel, onClose, reconResultId }: { parcel?: ParcelDto; onClose: () => void; reconResultId?: string }) {
  const router = useRouter(); const { run, busy } = useMutation();
  const parcels = useApi<(ParcelDto & { gaps: unknown[] })[]>(parcel ? null : "/scanproof/parcels");
  const staff = useApi<{ id: string; name: string; role: string }[]>("/scanproof/staff");
  const [parcelId, setParcelId] = useState(parcel?.id ?? ""); const [search, setSearch] = useState("");
  const sel = parcel ?? parcels.data?.find(p => p.id === parcelId);
  const variance = sel?.recon && sel.recon.variance < 0 ? Math.abs(sel.recon.variance) : 0;
  const [f, setF] = useState({ reason: "", amount: variance ? variance.toFixed(2) : "", assigneeId: "", note: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const options = useMemo(() => (parcels.data ?? []).filter(p => !p.openDisputeId && (!search || p.orderNo.toLowerCase().includes(search.toLowerCase()) || p.tracking.toLowerCase().includes(search.toLowerCase()))).slice(0, 50), [parcels.data, search]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!sel) er.parcelId = "Pick a parcel.";
    if (!f.reason) er.reason = "Choose a reason.";
    if (f.amount && !/^\d+(\.\d{1,2})?$/.test(f.amount)) er.amount = "A number with at most 2 decimals.";
    setErrors(er); if (Object.keys(er).length) return;
    const r = await run<DisputeDto>("POST", "/scanproof/disputes", { parcelId: sel!.id, reason: f.reason, amount: f.amount || "0", assigneeId: f.assigneeId || undefined, note: f.note, reconResultId }, "Dispute opened · evidence attached");
    if (r.ok) { onClose(); router.push(`/scanproof/disputes?id=${r.data.id}`); } else setErrors(r.error.fields ?? {});
  }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { setF(x => ({ ...x, [k]: e.target.value })); setErrors(({ [k]: _, ...r }) => r); };

  return <Modal title="Open evidence dispute" sub="Packing, dispatch, delivery and return evidence, scans and staff activity are attached automatically." onClose={onClose} size="lg"
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="ndisp" loading={busy} disabled={!!sel?.openDisputeId}>Open dispute</Button></>}>
    <form id="ndisp" onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
      {!parcel && <Field label="Parcel" htmlFor="parcelSearch" error={errors.parcelId}>
        <input id="parcelSearch" className="input" placeholder="Search order or tracking no." value={search} onChange={e => setSearch(e.target.value)} />
        <select className="select" size={Math.min(6, Math.max(2, options.length))} value={parcelId} onChange={e => { setParcelId(e.target.value); const p = parcels.data?.find(x => x.id === e.target.value); const v = p?.recon && p.recon.variance < 0 ? Math.abs(p.recon.variance).toFixed(2) : ""; setF(x => ({ ...x, amount: v })); setErrors({}); }} aria-label="Parcels" style={{ marginTop: 6, height: "auto" }}>
          {options.map(p => <option key={p.id} value={p.id}>{p.orderNo} · {p.tracking} · {p.courierName}</option>)}
        </select>
        {!parcels.loading && !options.length && <span className="hint">No parcels without an open dispute match. Parcels appear once a QR code is generated.</span>}
      </Field>}
      {sel && <div className="calc">
        <div><span>Order · tracking</span><span>{sel.orderNo} · <span className="mono">{sel.tracking}</span></span></div>
        <div><span>COD amount</span><span>{pkr(sel.cod)}</span></div>
        <div><span>Reconciliation</span><span>{sel.recon ? `${TYPE_LABEL[sel.recon.type] ?? sel.recon.type} · ${pkr(sel.recon.variance, { sign: true })}` : "No settlement record yet"}</span></div>
        <div><span>Evidence on file</span><span>{sel.photoCount} photo(s) · {sel.scanCount} scan(s)</span></div>
      </div>}
      {sel?.openDisputeId && <div className="alert warn"><span>This parcel already has an open dispute.</span></div>}
      <div className="form-grid">
        <Field label="Reason" htmlFor="reason" error={errors.reason}><select id="reason" className="select" value={f.reason} onChange={set("reason")}><option value="">Select…</option>{DISPUTE_REASONS.map(r => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Amount in dispute" htmlFor="amount" error={errors.amount} hint={variance ? `Prefilled from the reconciliation variance` : "Optional"}><div className="input-wrap"><span className="prefix">PKR</span><input id="amount" className="input" inputMode="decimal" value={f.amount} onChange={set("amount")} /></div></Field>
        <Field label="Assign to" htmlFor="assigneeId" error={errors.assigneeId}><select id="assigneeId" className="select" value={f.assigneeId} onChange={set("assigneeId")}><option value="">Unassigned</option>{(staff.data ?? []).filter(s => ["admin", "finance", "ops"].includes(s.role)).map(s => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}</select></Field>
      </div>
      <Field label="Opening note" htmlFor="dnote" hint="Optional"><textarea id="dnote" className="textarea" value={f.note} onChange={set("note")} maxLength={1000} placeholder="What does the courier or customer claim?" /></Field>
    </form>
  </Modal>;
}
