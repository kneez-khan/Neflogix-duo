"use client";
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ImageOff, Lock, ShieldCheck, ShieldX, Trash2, X } from "lucide-react";
import { useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { downloadDataUrl, kb, useEvidence } from "@/lib/scanproof/client";
import { DELIVERY_SOURCE_LABEL, STAGE_LABEL, spCan, type AttachmentDto, type ProofDto } from "@/lib/scanproof/model";
import { Badge, Button, Field, Modal, Skeleton } from "@/components/ui";
import { fullTime, VerifyBadge } from "./common";
import { AddPhotos } from "./capture";

export function EvidenceThumb({ a, onOpen, caption }: { a: AttachmentDto; onOpen?: () => void; caption?: React.ReactNode }) {
  const { url, error, loading } = useEvidence(a.deleted ? null : a.id);
  return (
    <button type="button" className={`sp-thumb ${a.deleted ? "deleted" : ""}`} onClick={a.deleted ? undefined : onOpen} aria-label={`Open photo ${a.originalName}`} disabled={a.deleted}>
      {a.deleted ? <div className="sp-thumb-state"><span><ImageOff size={20} /><br />{a.deletedReason}</span></div>
        : loading ? <Skeleton h={400} style={{ height: "100%" }} />
        : error ? <div className="sp-thumb-state"><span><Lock size={18} /><br />{error.kind === "forbidden" ? "Link expired" : "Can't load"}</span></div>
        : url && <img src={url} alt={`${STAGE_LABEL[a.stage]} photo by ${a.uploadedBy}`} loading="lazy" />}
      {!a.deleted && <span className="sp-thumb-cap"><span>{a.uploadedBy.split(" ")[0]}</span><span>{new Date(a.uploadedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span></span>}
      {caption}
    </button>
  );
}

/** Full-screen viewer with metadata (hash, uploader, time) and keyboard navigation. */
export function Lightbox({ items, index, onClose, context }: { items: AttachmentDto[]; index: number; onClose: () => void; context?: (a: AttachmentDto) => React.ReactNode }) {
  const [i, setI] = useState(index);
  const a = items[i]; const { url, loading, error } = useEvidence(a?.id ?? null);
  const go = useCallback((d: number) => setI(x => (x + d + items.length) % items.length), [items.length]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    window.addEventListener("keydown", k); const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [go, onClose]);
  if (!a) return null;
  return (
    <div className="sp-lightbox" role="dialog" aria-modal="true" aria-label="Evidence viewer">
      <div className="sp-lb-stage" onClick={e => e.target === e.currentTarget && onClose()}>
        <div className="sp-lb-top">
          <span style={{ fontSize: 13 }}><b>{STAGE_LABEL[a.stage]}</b> · {i + 1} of {items.length}</span>
          <span style={{ display: "flex", gap: 8 }}>
            {url && <Button size="sm" icon={<Download size={15} />} onClick={() => downloadDataUrl(`${a.stage}-${a.sha256.slice(0, 10)}.jpg`, url)}>Download</Button>}
            <Button size="sm" onClick={onClose} aria-label="Close viewer" icon={<X size={16} />} />
          </span>
        </div>
        {loading ? <div className="spinner" aria-label="Loading photo" /> : error ? <p>{error.message}</p> : url && <img src={url} alt={`${STAGE_LABEL[a.stage]} evidence`} />}
        {items.length > 1 && <>
          <Button className="sp-lb-nav prev" onClick={() => go(-1)} aria-label="Previous photo" icon={<ChevronLeft size={20} />} />
          <Button className="sp-lb-nav next" onClick={() => go(1)} aria-label="Next photo" icon={<ChevronRight size={20} />} />
        </>}
      </div>
      <aside>
        <b style={{ fontSize: 14 }}>Evidence details</b>
        <dl style={{ margin: 0 }}>
          <dt>Stage</dt><dd>{STAGE_LABEL[a.stage]}</dd>
          <dt>Uploaded by</dt><dd>{a.uploadedBy}</dd>
          <dt>Uploaded at</dt><dd>{fullTime(a.uploadedAt)}</dd>
          <dt>File</dt><dd>{a.originalName} · {a.width}×{a.height} · {kb(a.bytes)}</dd>
          <dt>SHA-256 fingerprint</dt><dd className="mono" style={{ fontSize: 11.5 }}>{a.sha256}</dd>
          {context?.(a)}
        </dl>
        <p style={{ color: "#8b93a7", fontSize: 12, marginTop: 16 }}>The fingerprint changes if even one pixel of the stored file changes, so it can be used to show the image wasn't altered after upload. Photos are re-encoded on the device before upload, which also removes location metadata.</p>
      </aside>
    </div>
  );
}

/** One proof record: fields, photos, verification and (for owners/admins) add/remove actions. */
export function ProofCard({ proof, onChanged, locked }: { proof: ProofDto; onChanged?: () => void; locked?: boolean }) {
  const { session } = useAuth(); const role = session?.user.role;
  const [lb, setLb] = useState<number | null>(null);
  const [verify, setVerify] = useState<null | "verified" | "rejected">(null);
  const [del, setDel] = useState<AttachmentDto | null>(null);
  const [adding, setAdding] = useState(false);
  const live = proof.attachments.filter(a => !a.deleted);
  const canVerify = spCan(role, "sp:evidence:verify") && proof.createdBy !== session?.user.name && !locked;
  const canAdd = !locked && proof.verification === "unreviewed" && (proof.createdBy === session?.user.name || role === "admin");
  const facts: [string, React.ReactNode][] = [
    ["Recorded by", <>{proof.createdBy} <span className="faint">({proof.createdByRole})</span></>], ["When", fullTime(proof.createdAt)],
    ...(proof.condition ? [["Condition", <Badge key="c" tone={proof.condition === "Intact" ? "pos" : proof.condition === "Minor damage" ? "warn" : "neg"}>{proof.condition}</Badge>] as [string, React.ReactNode]] : []),
    ...(proof.courierName ? [["Courier", proof.courierName] as [string, React.ReactNode]] : []),
    ...(proof.trackingNo ? [["Tracking", <span key="t" className="mono">{proof.trackingNo}</span>] as [string, React.ReactNode]] : []),
    ...(proof.deliverySource ? [["Evidence source", DELIVERY_SOURCE_LABEL[proof.deliverySource]] as [string, React.ReactNode]] : []),
    ...(proof.deliveryReference ? [["Courier reference", <span key="r" className="mono">{proof.deliveryReference}</span>] as [string, React.ReactNode]] : []),
    ...(proof.recipientName ? [["Received by (as reported)", proof.recipientName] as [string, React.ReactNode]] : []),
    ...(proof.returnReason ? [["Return reason", proof.returnReason] as [string, React.ReactNode]] : []),
  ];
  return (
    <div className="sp-proof-card">
      <div className="sp-proof-h">
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><b>{STAGE_LABEL[proof.stage]}</b><VerifyBadge v={proof.verification} />
          {proof.deliverySource === "courier_confirmation" && <Badge tone="warn">Courier says delivered · no photo</Badge>}</div>
        <div style={{ display: "flex", gap: 6 }}>
          {canAdd && live.length < 8 && <Button size="sm" onClick={() => setAdding(a => !a)}>{adding ? "Cancel" : "Add photos"}</Button>}
          {canVerify && proof.verification !== "verified" && <Button size="sm" icon={<ShieldCheck size={15} />} onClick={() => setVerify("verified")}>Verify</Button>}
          {canVerify && proof.verification !== "rejected" && <Button size="sm" variant="ghost" icon={<ShieldX size={15} />} onClick={() => setVerify("rejected")}>Reject</Button>}
        </div>
      </div>
      <div className="sp-proof-b">
        <div className="sp-facts">{facts.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
        {proof.issues?.length ? <div className="sp-tags">{proof.issues.map(x => <Badge key={x} tone="neg">{x}</Badge>)}</div> : null}
        {proof.notes && <div className="sp-tl-note" style={{ fontSize: 13, background: "var(--surface-2)", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}>{proof.notes}</div>}
        {proof.attachments.length ? <div className="sp-gallery">{proof.attachments.map(a => <div key={a.id} style={{ position: "relative" }}>
          <EvidenceThumb a={a} onOpen={() => setLb(live.indexOf(a))} />
          {role === "admin" && !a.deleted && !locked && <button className="btn sm icon ghost" style={{ position: "absolute", top: 6, right: 6, background: "rgba(0,0,0,.55)", color: "#fff", border: 0 }} onClick={() => setDel(a)} aria-label="Remove photo"><Trash2 size={14} /></button>}
        </div>)}</div> : <p className="muted" style={{ margin: 0 }}>No photos on this record.</p>}
        {adding && <AddPhotos proofId={proof.id} remaining={8 - live.length} onDone={() => { setAdding(false); onChanged?.(); }} />}
        {proof.verifiedBy && <div className="muted" style={{ fontSize: 12.5 }}>{proof.verification === "verified" ? "Verified" : "Rejected"} by <b>{proof.verifiedBy}</b> · {fullTime(proof.verifiedAt!)}{proof.verificationNote && <> · “{proof.verificationNote}”</>}</div>}
      </div>
      {lb !== null && lb >= 0 && <Lightbox items={live} index={lb} onClose={() => setLb(null)} />}
      {verify && <VerifyModal proof={proof} decision={verify} onClose={() => setVerify(null)} onDone={() => { setVerify(null); onChanged?.(); }} />}
      {del && <DeletePhotoModal a={del} onClose={() => setDel(null)} onDone={() => { setDel(null); onChanged?.(); }} />}
    </div>
  );
}

function VerifyModal({ proof, decision, onClose, onDone }: { proof: ProofDto; decision: "verified" | "rejected"; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useMutation(); const [note, setNote] = useState(""); const [err, setErr] = useState<string>();
  async function go() {
    if (decision === "rejected" && note.trim().length < 5) { setErr("Explain why (at least 5 characters)."); return; }
    const r = await run("POST", `/scanproof/proofs/${proof.id}/verify`, { decision, note }, decision === "verified" ? "Evidence verified" : "Evidence rejected");
    if (r.ok) onDone(); else setErr(r.error.fields?.note ?? r.error.message);
  }
  return <Modal title={decision === "verified" ? "Verify this evidence" : "Reject this evidence"} sub={`${STAGE_LABEL[proof.stage]} recorded by ${proof.createdBy}`} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant={decision === "verified" ? "primary" : "danger"} loading={busy} onClick={go}>{decision === "verified" ? "Mark verified" : "Reject evidence"}</Button></>}>
    <div style={{ display: "grid", gap: 12 }}>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>{decision === "verified"
        ? "Verifying confirms you reviewed the photos and they are consistent with the record (right parcel, legible, plausible time). It doesn't certify physical delivery."
        : "Rejected evidence stays on file for the audit trail but no longer counts toward proof completion."}</p>
      <Field label={decision === "rejected" ? "Reason (required)" : "Reviewer note (optional)"} htmlFor="vnote" error={err}>
        <textarea id="vnote" className="textarea" value={note} onChange={e => { setNote(e.target.value); setErr(undefined); }} maxLength={500} placeholder={decision === "rejected" ? "e.g. Photo shows a different parcel label" : "e.g. Label and seal clearly visible"} />
      </Field>
    </div>
  </Modal>;
}

function DeletePhotoModal({ a, onClose, onDone }: { a: AttachmentDto; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useMutation(); const [reason, setReason] = useState(""); const [err, setErr] = useState<string>();
  async function go() {
    if (reason.trim().length < 5) { setErr("Give a reason (at least 5 characters)."); return; }
    const r = await run("POST", `/scanproof/attachments/${a.id}/delete`, { reason }, "Photo removed (kept in history)");
    if (r.ok) onDone(); else setErr(r.error.fields?.reason ?? r.error.message);
  }
  return <Modal title="Remove evidence photo" sub={a.originalName} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} onClick={go}>Remove photo</Button></>}>
    <div style={{ display: "grid", gap: 12 }}>
      <div className="alert warn"><span>This is a soft delete. The file and its fingerprint stay in the evidence history and the audit log. You can't remove photos from a parcel with an open dispute.</span></div>
      <Field label="Reason" htmlFor="dreason" error={err}><textarea id="dreason" className="textarea" value={reason} onChange={e => { setReason(e.target.value); setErr(undefined); }} maxLength={300} placeholder="e.g. Uploaded to the wrong parcel" /></Field>
    </div>
  </Modal>;
}
