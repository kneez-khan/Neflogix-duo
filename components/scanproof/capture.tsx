"use client";
import { useRef, useState } from "react";
import { Camera, ImagePlus, UploadCloud, X } from "lucide-react";
import { useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { kb, prepareImage, type PreparedImage } from "@/lib/scanproof/client";
import { CONDITIONS, MAX_FILES_PER_PROOF, STAGE_LABEL, type DeliverySource, type ParcelDto, type ProofStage } from "@/lib/scanproof/model";
import { Button, Field } from "@/components/ui";

/** Photo picker: camera capture on phones, gallery / drag-and-drop on desktop, client-side compression + preview. */
export function PhotoPicker({ photos, setPhotos, max, error }: { photos: PreparedImage[]; setPhotos: (f: (p: PreparedImage[]) => PreparedImage[]) => void; max: number; error?: string }) {
  const cam = useRef<HTMLInputElement>(null); const gal = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0); const [over, setOver] = useState(false); const [errs, setErrs] = useState<string[]>([]);
  async function add(list: FileList | File[] | null) {
    if (!list) return; const files = [...list].slice(0, Math.max(0, max - photos.length));
    if (list.length > files.length) setErrs(e => [...e, `Only ${max} photos per record; extra photos were ignored.`]);
    setBusy(b => b + files.length);
    for (const f of files) {
      try { const p = await prepareImage(f); setPhotos(x => x.length >= max ? x : [...x, p]); }
      catch (e) { setErrs(x => [...x, (e as Error).message]); }
      finally { setBusy(b => b - 1); }
    }
  }
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className={`sp-drop ${over ? "over" : ""}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}>
        <UploadCloud size={22} className="muted" />
        <p>Take photos with the camera, or drop / choose JPEG, PNG or WebP images (max 15 MB each). They are compressed and stripped of location data on this device before upload.</p>
        <div className="sp-drop-btns">
          <Button size="sm" variant="primary" icon={<Camera size={15} />} onClick={() => cam.current?.click()} disabled={photos.length >= max}>Take photo</Button>
          <Button size="sm" icon={<ImagePlus size={15} />} onClick={() => gal.current?.click()} disabled={photos.length >= max}>Choose files</Button>
        </div>
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={e => { void add(e.target.files); e.target.value = ""; }} />
        <input ref={gal} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => { void add(e.target.files); e.target.value = ""; }} />
      </div>
      {(photos.length > 0 || busy > 0) && <div className="sp-previews">
        {photos.map((p, i) => <div key={i} className="sp-preview"><img src={p.dataUrl} alt={`Photo ${i + 1} preview`} /><small title={`Original ${kb(p.originalBytes)} · ${p.width}×${p.height}`}>{kb(p.bytes)}{p.originalBytes > p.bytes ? ` · −${Math.round((1 - p.bytes / p.originalBytes) * 100)}%` : ""}</small>
          <button type="button" onClick={() => setPhotos(x => x.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}><X size={14} /></button></div>)}
        {Array.from({ length: busy }, (_, i) => <div key={`b${i}`} className="sp-preview" aria-busy><div className="skel" style={{ width: "100%", height: "100%" }} /></div>)}
      </div>}
      <div className="faint" style={{ fontSize: 12 }}>{photos.length} of {max} photos</div>
      {[...errs, ...(error ? [error] : [])].map((e, i) => <div key={i} className="error" role="alert" style={{ fontSize: 12.5, color: "var(--neg)" }}>{e}</div>)}
    </div>
  );
}

const ISSUES = ["Damaged", "Missing items", "Incorrect product", "Tampered seal", "Used / opened"];

/** Stage-specific evidence capture. The API re-validates everything and applies the lifecycle change. */
export function ProofCaptureForm({ parcel, stage, couriers, onDone, onCancel }: {
  parcel: ParcelDto; stage: ProofStage; couriers: { id: string; name: string }[]; onDone: () => void; onCancel: () => void;
}) {
  const { session } = useAuth(); const { run, busy } = useMutation();
  const [photos, setPhotos] = useState<PreparedImage[]>([]);
  const [f, setF] = useState({ condition: stage === "packing" ? "Intact" : "", courierId: session?.user.courierId ?? parcel.courierId, trackingNo: parcel.tracking, deliverySource: (session?.user.role === "courier" ? "courier_provided" : "staff_upload") as DeliverySource, deliveryReference: "", recipientName: "", returnReason: "", notes: "" });
  const [issues, setIssues] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { setF(x => ({ ...x, [k]: e.target.value })); setErrors(({ [k]: _, ...r }) => r); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    const needPhotos = !(stage === "delivery" && f.deliverySource === "courier_confirmation");
    if (needPhotos && !photos.length) er.files = "Add at least one photo.";
    if ((stage === "packing" || stage === "return") && !f.condition) er.condition = "Select the package condition.";
    if (stage === "dispatch" && !/^[A-Za-z0-9-]{6,40}$/.test(f.trackingNo.trim())) er.trackingNo = "Enter the courier tracking number.";
    if (stage === "return" && !f.returnReason.trim()) er.returnReason = "Enter the return reason.";
    setErrors(er); if (Object.keys(er).length) return;
    const body = { stage, ...f, issues, files: photos.map(p => ({ dataUrl: p.dataUrl, name: p.name, width: p.width, height: p.height })) };
    const r = await run<{ rejectedFiles: string[] }>("POST", `/scanproof/parcels/${parcel.id}/proofs`, body, `${STAGE_LABEL[stage]} saved`);
    if (r.ok) onDone(); else setErrors(r.error.fields ?? {});
  }

  return (
    <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
      {stage === "delivery" && <Field label="Evidence source" htmlFor="deliverySource" error={errors.deliverySource} hint="Keep courier claims separate from your own evidence.">
        <select id="deliverySource" className="select" value={f.deliverySource} onChange={set("deliverySource")}>
          <option value="staff_upload">Photo taken by our staff</option><option value="courier_provided">Photo provided by the courier</option><option value="courier_confirmation">Courier confirmation only (no photo)</option>
        </select></Field>}
      {!(stage === "delivery" && f.deliverySource === "courier_confirmation") && <Field label={`Photos · ${STAGE_LABEL[stage]}`} error={undefined}>
        <PhotoPicker photos={photos} setPhotos={setPhotos} max={MAX_FILES_PER_PROOF} error={errors.files} />
      </Field>}

      {(stage === "packing" || stage === "return") && <Field label="Package condition" error={errors.condition}>
        <div className="sp-chips" role="group" aria-label="Package condition">{CONDITIONS.map(c => <button type="button" key={c} aria-pressed={f.condition === c} onClick={() => { setF(x => ({ ...x, condition: c })); setErrors(({ condition: _, ...r }) => r); }}>{c}</button>)}</div>
      </Field>}
      {stage === "return" && <>
        <Field label="Return reason" htmlFor="returnReason" error={errors.returnReason}><input id="returnReason" className="input" value={f.returnReason} onChange={set("returnReason")} maxLength={200} placeholder="e.g. Customer refused at door" /></Field>
        <Field label="Problems found"><div className="sp-chips" role="group" aria-label="Problems found">{ISSUES.map(x => <button type="button" key={x} aria-pressed={issues.includes(x)} onClick={() => setIssues(s => s.includes(x) ? s.filter(y => y !== x) : [...s, x])}>{x}</button>)}</div></Field>
      </>}
      {stage === "dispatch" && <div className="form-grid">
        <Field label="Courier company" htmlFor="courierId" error={errors.courierId}><select id="courierId" className="select" value={f.courierId} onChange={set("courierId")} disabled={session?.user.role === "courier"}>
          {couriers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Tracking number" htmlFor="trackingNo" error={errors.trackingNo} hint={f.trackingNo.toUpperCase() !== parcel.tracking ? `Differs from the order (${parcel.tracking}); this will be flagged.` : undefined}>
          <input id="trackingNo" className="input mono" value={f.trackingNo} onChange={set("trackingNo")} maxLength={40} autoCapitalize="characters" /></Field>
      </div>}
      {stage === "delivery" && <div className="form-grid">
        <Field label="Courier reference / POD number" htmlFor="deliveryReference" hint="Optional"><input id="deliveryReference" className="input mono" value={f.deliveryReference} onChange={set("deliveryReference")} maxLength={80} /></Field>
        <Field label="Received by (as reported)" htmlFor="recipientName" hint="Optional"><input id="recipientName" className="input" value={f.recipientName} onChange={set("recipientName")} maxLength={80} /></Field>
      </div>}
      <Field label="Notes" htmlFor="notes" hint="Optional · visible on the timeline and in dispute reports"><textarea id="notes" className="textarea" value={f.notes} onChange={set("notes")} maxLength={1000} /></Field>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button type="button" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={busy} icon={<UploadCloud size={16} />}>Save {STAGE_LABEL[stage].toLowerCase()}</Button>
      </div>
    </form>
  );
}

export function AddPhotos({ proofId, remaining, onDone }: { proofId: string; remaining: number; onDone: () => void }) {
  const { run, busy } = useMutation(); const [photos, setPhotos] = useState<PreparedImage[]>([]); const [err, setErr] = useState<string>();
  async function go() {
    if (!photos.length) { setErr("Add at least one photo."); return; }
    const r = await run("POST", `/scanproof/proofs/${proofId}/attachments`, { files: photos.map(p => ({ dataUrl: p.dataUrl, name: p.name, width: p.width, height: p.height })) }, "Photos added");
    if (r.ok) onDone(); else setErr(r.error.fields?.files ?? r.error.message);
  }
  return <div style={{ display: "grid", gap: 10 }}><PhotoPicker photos={photos} setPhotos={setPhotos} max={remaining} error={err} />
    <div style={{ display: "flex", justifyContent: "flex-end" }}><Button size="sm" variant="primary" loading={busy} onClick={go}>Upload {photos.length || ""} photo{photos.length === 1 ? "" : "s"}</Button></div></div>;
}
