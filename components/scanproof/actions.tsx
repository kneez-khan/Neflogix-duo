"use client";
import { useState } from "react";
import { useMutation } from "@/lib/app-state";
import { STATUS_LABEL, type ParcelStatus, type ProofStage } from "@/lib/scanproof/model";
import { Button, Field, Modal } from "@/components/ui";

export function TransitionButton({ parcelId, t, onDone, onNeedNote }: { parcelId: string; t: { to: ParcelStatus; label: string; requires?: ProofStage }; onDone: () => void; onNeedNote: () => void }) {
  const { run, busy } = useMutation();
  const danger = t.to === "DELIVERY_FAILED" || t.to === "RETURN_INITIATED";
  return <Button variant={danger ? "ghost" : ""} loading={busy} onClick={async () => {
    if (t.to === "DELIVERY_FAILED" || t.to === "RETURN_INITIATED") { onNeedNote(); return; }
    const r = await run("POST", `/scanproof/parcels/${parcelId}/status`, { to: t.to }, `Parcel → ${STATUS_LABEL[t.to]}`); if (r.ok) onDone();
  }}>{t.label}</Button>;
}

export function StatusNoteModal({ parcelId, to, onClose, onDone }: { parcelId: string; to: ParcelStatus; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useMutation(); const [note, setNote] = useState(""); const [err, setErr] = useState<string>();
  const required = to === "DELIVERY_FAILED";
  async function go() {
    if (required && note.trim().length < 3) { setErr("Say why delivery failed."); return; }
    const r = await run("POST", `/scanproof/parcels/${parcelId}/status`, { to, note }, `Parcel → ${STATUS_LABEL[to]}`);
    if (r.ok) onDone(); else setErr(r.error.fields?.note ?? r.error.message);
  }
  return <Modal title={STATUS_LABEL[to]} sub="This note is saved on the parcel timeline." onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Confirm</Button></>}>
    <Field label={required ? "Reason (required)" : "Note (optional)"} htmlFor="snote" error={err}>
      <textarea id="snote" className="textarea" value={note} onChange={e => { setNote(e.target.value); setErr(undefined); }} maxLength={500} placeholder={required ? "e.g. Customer not reachable, address locked" : "e.g. Customer refused the parcel"} />
    </Field>
  </Modal>;
}
