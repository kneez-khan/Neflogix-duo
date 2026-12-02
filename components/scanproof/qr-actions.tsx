"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Printer, RefreshCw, Ban } from "lucide-react";
import { api } from "@/lib/api/client";
import { useApp, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { downloadDataUrl, qrPng } from "@/lib/scanproof/client";
import { spCan, type QrCodeDto } from "@/lib/scanproof/model";
import { Button, Field, Modal } from "@/components/ui";

export interface LabelDto { qrId: string; payload: string; orderNo: string; tracking: string; courierName: string; courierCode: string; city: string; version: number; qty: number; sku: string }

/** Opens the printable label sheet for the given QR ids (ids travel via sessionStorage, not the URL). */
export function useOpenLabels() {
  const router = useRouter();
  return (qrIds: string[], format: "a4" | "thermal") => {
    try { sessionStorage.setItem("sp_label_ids", JSON.stringify(qrIds)); } catch { /* storage blocked */ }
    router.push(`/scanproof/labels?format=${format}${qrIds.length <= 20 ? `&ids=${qrIds.join(",")}` : ""}`);
  };
}

export async function downloadQrPng(qrId: string) {
  const [l] = await api.post<LabelDto[]>("/scanproof/qr/labels", { qrIds: [qrId] });
  if (!l) throw new Error("This QR code is no longer active.");
  downloadDataUrl(`${l.orderNo}-qr-v${l.version}.png`, await qrPng(l.payload, 768));
}

export function QrRowActions({ qr, onChanged, compact }: { qr: QrCodeDto; onChanged: () => void; compact?: boolean }) {
  const { session } = useAuth(); const role = session?.user.role; const { toast } = useApp();
  const open = useOpenLabels(); const [modal, setModal] = useState<null | "revoke" | "regenerate">(null); const [dl, setDl] = useState(false);
  const active = qr.status === "active";
  return <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: compact ? "flex-end" : undefined }} onClick={e => e.stopPropagation()}>
    {active && spCan(role, "sp:qr:print") && <>
      <Button size="sm" icon={<Download size={14} />} loading={dl} aria-label={`Download QR for ${qr.orderNo}`} onClick={async () => { setDl(true); try { await downloadQrPng(qr.id); } catch (e) { toast({ kind: "error", title: "Download failed", body: (e as Error).message }); } finally { setDl(false); } }}>{compact ? "" : "PNG"}</Button>
      <Button size="sm" icon={<Printer size={14} />} aria-label={`Print label for ${qr.orderNo}`} onClick={() => open([qr.id], "thermal")}>{compact ? "" : "Label"}</Button>
    </>}
    {spCan(role, "sp:qr:manage") && <>
      <Button size="sm" icon={<RefreshCw size={14} />} onClick={() => setModal("regenerate")} aria-label={`Regenerate QR for ${qr.orderNo}`}>{compact ? "" : "Regenerate"}</Button>
      {active && <Button size="sm" variant="ghost" icon={<Ban size={14} />} onClick={() => setModal("revoke")} aria-label={`Revoke QR for ${qr.orderNo}`}>{compact ? "" : "Revoke"}</Button>}
    </>}
    {modal && <RevokeModal qr={qr} mode={modal} onClose={() => setModal(null)} onDone={() => { setModal(null); onChanged(); }} />}
  </div>;
}

function RevokeModal({ qr, mode, onClose, onDone }: { qr: QrCodeDto; mode: "revoke" | "regenerate"; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useMutation(); const [reason, setReason] = useState(""); const [err, setErr] = useState<string>();
  async function go() {
    if (reason.trim().length < 5) { setErr("Give a reason (at least 5 characters)."); return; }
    const r = await run("POST", `/scanproof/qr/${qr.id}/${mode}`, { reason }, mode === "revoke" ? "QR code revoked" : "New QR code issued");
    if (r.ok) onDone(); else setErr(r.error.fields?.reason ?? r.error.message);
  }
  return <Modal title={mode === "revoke" ? `Revoke QR · ${qr.orderNo}` : `Regenerate QR · ${qr.orderNo}`} onClose={onClose}
    sub={mode === "revoke" ? "The printed label stops working immediately. Scans of it are logged as revoked." : `Revokes v${qr.version}${qr.status === "revoked" ? " (already revoked)" : ""} and issues v${qr.version + 1}. Reprint and replace the label.`}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant={mode === "revoke" ? "danger" : "primary"} loading={busy} onClick={go}>{mode === "revoke" ? "Revoke QR" : "Issue new QR"}</Button></>}>
    <Field label="Reason" htmlFor="qreason" error={err} hint="Saved in the parcel timeline and audit log.">
      <textarea id="qreason" className="textarea" value={reason} onChange={e => { setReason(e.target.value); setErr(undefined); }} maxLength={300} placeholder="e.g. Label damaged during packing" />
    </Field>
  </Modal>;
}
