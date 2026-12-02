"use client";
import { useEffect, useState } from "react";
import { Database, Save, ShieldCheck } from "lucide-react";
import { useApi, useMutation } from "@/lib/app-state";
import { MAX_FILES_PER_PROOF, MAX_STORED_BYTES, MAX_UPLOAD_BYTES } from "@/lib/scanproof/model";
import type { SpSettings } from "@/lib/scanproof/server";
import { Button, Card, ErrorState, Field, PageHead, Skeleton, Switch } from "@/components/ui";
import { fullTime } from "@/components/scanproof/common";

const STATUSES = ["Pending", "In Transit", "Delivered", "Returned"];

export default function ScanProofSettingsPage() {
  const { data, error, loading, retry } = useApi<SpSettings>("/scanproof/settings");
  const health = useApi<{ persistent: boolean }>("/scanproof/health");
  const [f, setF] = useState<SpSettings | null>(null); const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useMutation();
  useEffect(() => { if (data) setF(data); }, [data]);
  const num = (k: keyof SpSettings) => ({ id: k, value: String(f?.[k] ?? ""), inputMode: "numeric" as const, className: "input", "aria-invalid": errors[k] ? true : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setF(x => x && ({ ...x, [k]: e.target.value === "" ? "" : Number(e.target.value) })); setErrors(({ [k]: _, ...r }) => r); } });

  async function save() {
    if (!f) return;
    const r = await run<SpSettings>("PATCH", "/scanproof/settings", f, "ScanProof settings saved");
    if (!r.ok) setErrors(r.error.fields ?? {});
  }
  if (error) return <><PageHead title="ScanProof Settings" /><Card><ErrorState error={error} onRetry={retry} /></Card></>;
  return (
    <>
      <PageHead title="ScanProof Settings" sub="Workflow rules for QR generation, scanning and evidence. Admin only; every change is audited."
        actions={<Button variant="primary" icon={<Save size={16} />} loading={busy} disabled={!f} onClick={save}>Save changes</Button>} />
      {health.data && !health.data.persistent && <div className="alert err" style={{ marginBottom: 16 }}><Database size={16} style={{ flex: "none", marginTop: 2 }} /><span><b>Evidence storage is not persistent in this browser.</b> IndexedDB is unavailable (private window or blocked site data), so records will be lost on reload.</span></div>}
      {loading || !f ? <Card><Skeleton h={260} /></Card> : <div className="stack">
        <Card title="QR generation" sub="Integration with Order Management">
          <div style={{ display: "grid", gap: 16 }}>
            <label style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}><span><b>Generate QR codes automatically on import</b><div className="muted" style={{ fontSize: 13 }}>New orders with an eligible status get a QR code as soon as they are imported.</div></span>
              <Switch checked={f.autoGenerateOnImport} onChange={v => setF({ ...f, autoGenerateOnImport: v })} label="Auto-generate QR codes" /></label>
            <Field label="Eligible order statuses" error={errors.eligibleStatuses}>
              <div className="sp-chips" role="group" aria-label="Eligible statuses">{STATUSES.map(s => <button type="button" key={s} aria-pressed={f.eligibleStatuses.includes(s)} onClick={() => { setF({ ...f, eligibleStatuses: f.eligibleStatuses.includes(s) ? f.eligibleStatuses.filter(x => x !== s) : [...f.eligibleStatuses, s] }); setErrors(({ eligibleStatuses: _, ...r }) => r); }}>{s}</button>)}</div>
            </Field>
            <Field label="Default label format" htmlFor="defaultLabelFormat"><select id="defaultLabelFormat" className="select" style={{ maxWidth: 280 }} value={f.defaultLabelFormat} onChange={e => setF({ ...f, defaultLabelFormat: e.target.value as "a4" | "thermal" })}><option value="a4">A4 sheet · 21 labels (63.5 × 38.1 mm)</option><option value="thermal">Thermal · 100 × 150 mm</option></select></Field>
          </div>
        </Card>
        <Card title="Scanning" sub="Duplicate detection and manual entry">
          <div className="form-grid">
            <Field label="Duplicate scan window (seconds)" htmlFor="duplicateWindowSec" error={errors.duplicateWindowSec} hint="The same person scanning the same parcel at the same checkpoint inside this window is logged as a duplicate and not recorded again."><input {...num("duplicateWindowSec")} /></Field>
            <label style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}><span><b>Allow manual reference entry</b><div className="muted" style={{ fontSize: 13 }}>Find parcels by typing the order or tracking number when a label is damaged. These scans are flagged "QR not presented".</div></span>
              <Switch checked={f.allowManualReference} onChange={v => setF({ ...f, allowManualReference: v })} label="Allow manual reference entry" /></label>
          </div>
        </Card>
        <Card title="Evidence requirements" sub="Minimum photos per proof record">
          <div className="form-grid">
            <Field label="Packing proof photos" htmlFor="minPackingPhotos" error={errors.minPackingPhotos}><input {...num("minPackingPhotos")} /></Field>
            <Field label="Dispatch / handover photos" htmlFor="minDispatchPhotos" error={errors.minDispatchPhotos}><input {...num("minDispatchPhotos")} /></Field>
            <Field label="Return proof photos" htmlFor="minReturnPhotos" error={errors.minReturnPhotos}><input {...num("minReturnPhotos")} /></Field>
            <Field label="Evidence link lifetime (seconds)" htmlFor="linkTtlSec" error={errors.linkTtlSec} hint="Signed links to evidence photos expire after this time."><input {...num("linkTtlSec")} /></Field>
          </div>
        </Card>
        <Card title="Security controls" sub="Fixed by the platform">
          <ul className="sp-checks">
            {[["Opaque QR tokens", "128-bit random token. The code holds no order, customer or COD data. Stored as a SHA-256 hash, plus an AES-GCM encrypted copy for reprinting."],
              ["Server-side validation", "Every scan is checked on the server: token, revocation, courier assignment, duplicate window."],
              ["Upload controls", `JPEG/PNG/WebP only, verified by file signature; ${MAX_UPLOAD_BYTES / 1048576} MB per original, ${(MAX_STORED_BYTES / 1048576).toFixed(1)} MB stored; up to ${MAX_FILES_PER_PROOF} photos per record; EXIF/GPS removed by re-encoding.`],
              ["Private evidence", "Photos are only served through HMAC-signed links bound to the viewing user and an expiry time."],
              ["Integrity & history", "SHA-256 fingerprint per photo, soft delete only, a legal hold while a dispute is open, and full evidence history."],
              ["Rate limits", "Scans 40/min, uploads 20/min, QR operations 30/min per user."]].map(([t, d]) =>
              <li key={t}><ShieldCheck size={16} className="pos" /><span><b style={{ fontWeight: 600 }}>{t}</b><small>{d}</small></span></li>)}
          </ul>
        </Card>
        {f.updatedAt && <p className="faint" style={{ fontSize: 12.5 }}>Last changed {fullTime(f.updatedAt)} by {f.updatedBy}.</p>}
      </div>}
    </>
  );
}
