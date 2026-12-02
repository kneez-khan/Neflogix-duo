"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Camera, CheckCircle2, CircleX, Keyboard, Package, Search, Truck, Undo2, Volume2, VolumeX, XCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { useApi, useApp } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { pkr } from "@/lib/format";
import { deviceInfo } from "@/lib/scanproof/client";
import { PROOF_ROLES, PROOF_TRANSITION, SCAN_RESULT_LABEL, STAGE_LABEL, STATUS_LABEL, type ParcelDto, type ParcelStatus, type ProofStage, type ScanDto, type ScanPurpose, type ScanResult } from "@/lib/scanproof/model";
import { Button, Card, PageHead } from "@/components/ui";
import { StatusNoteModal, TransitionButton } from "@/components/scanproof/actions";
import { ago, EvidenceDisclaimer, LifecycleStepper, ParcelStatusBadge, ScanResultBadge } from "@/components/scanproof/common";
import { QrScanner } from "@/components/scanproof/scanner";
import { ProofCaptureForm } from "@/components/scanproof/capture";

interface ScanResponse {
  result: ScanResult; message: string; scan: ScanDto; parcel?: ParcelDto;
  checks?: { label: string; ok: boolean; detail: string }[]; transitions?: { to: ParcelStatus; label: string; requires?: ProofStage }[];
}
const PURPOSES: { id: ScanPurpose; label: string; icon: React.ReactNode }[] = [
  { id: "lookup", label: "Look up", icon: <Search size={16} /> }, { id: "packing", label: "Packing", icon: <Package size={16} /> },
  { id: "dispatch", label: "Handover", icon: <Truck size={16} /> }, { id: "delivery", label: "Delivery", icon: <CheckCircle2 size={16} /> },
  { id: "return", label: "Return", icon: <Undo2 size={16} /> },
];

function beep(good: boolean) {
  try {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; const ctx = new C();
    const o = ctx.createOscillator(); const g = ctx.createGain(); o.connect(g); g.connect(ctx.destination);
    o.frequency.value = good ? 1046 : 220; o.type = good ? "sine" : "square"; g.gain.setValueAtTime(0.08, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (good ? 0.15 : 0.35));
    o.start(); o.stop(ctx.currentTime + (good ? 0.15 : 0.35)); setTimeout(() => ctx.close(), 500);
  } catch { /* audio unavailable */ }
}

export default function ScannerPage() {
  const { session } = useAuth(); const role = session?.user.role; const { toast } = useApp();
  const allowed = PURPOSES.filter(p => p.id === "lookup" || (role && PROOF_ROLES[p.id as ProofStage].includes(role)));
  const [purpose, setPurpose] = useState<ScanPurpose>("lookup");
  const [busy, setBusy] = useState(false); const [res, setRes] = useState<ScanResponse | null>(null);
  const [flash, setFlash] = useState<{ tone: "good" | "bad"; n: number } | null>(null);
  const [manual, setManual] = useState(""); const [recent, setRecent] = useState<ScanDto[]>([]);
  const [capture, setCapture] = useState(false); const [sound, setSound] = useState(true);
  const [failNote, setFailNote] = useState<ParcelStatus | null>(null);
  const couriers = useApi<{ id: string; name: string }[]>("/scanproof/couriers");
  const purposeRef = useRef(purpose); purposeRef.current = purpose;
  const soundRef = useRef(sound); soundRef.current = sound;
  useEffect(() => { try { setSound(localStorage.getItem("sp_sound") !== "0"); } catch { /* ignore */ } }, []);

  const submit = useCallback(async (code: string, method: "camera" | "manual", camera?: string) => {
    if (!code.trim()) return;
    setBusy(true); setCapture(false);
    try {
      const r = await api.post<ScanResponse>("/scanproof/scan", { code: code.trim(), purpose: purposeRef.current, method, device: deviceInfo(camera) });
      setRes(r); setRecent(x => [r.scan, ...x].slice(0, 8));
      const good = r.result === "accepted"; setFlash({ tone: good ? "good" : "bad", n: Date.now() });
      if (soundRef.current) beep(good);
      if (method === "manual") setManual("");
    } catch (e) {
      toast({ kind: "error", title: "Scan failed", body: (e as Error).message });
    } finally { setBusy(false); }
  }, [toast]);

  async function refreshParcel() {
    if (!res?.parcel) return;
    try {
      const d = await api.get<{ parcel: ParcelDto; transitions: ScanResponse["transitions"] }>(`/scanproof/parcels/${res.parcel.id}`);
      setRes(r => r && { ...r, parcel: d.parcel, transitions: d.transitions });
    } catch { /* keep the last result */ }
  }

  const tone = !res ? "" : res.result === "accepted" ? "pos" : res.result === "duplicate" ? "warn" : "neg";
  const stage = purpose !== "lookup" ? purpose as ProofStage : null;
  const canCapture = !!(res?.parcel && stage && role && PROOF_ROLES[stage].includes(role) && PROOF_TRANSITION[stage].from.includes(res.parcel.status));

  return (
    <>
      <PageHead title="Live Parcel Scanner" sub="Scan a parcel label to verify it, see its status and record evidence at each checkpoint."
        actions={<Button variant="ghost" onClick={() => setSound(s => { try { localStorage.setItem("sp_sound", s ? "0" : "1"); } catch { /* ignore */ } return !s; })} icon={sound ? <Volume2 size={16} /> : <VolumeX size={16} />} aria-pressed={sound}>{sound ? "Sound on" : "Sound off"}</Button>} />
      <div className="sp-scan-layout">
        <div style={{ display: "grid", gap: 12 }}>
          <div className="sp-purpose" role="group" aria-label="Checkpoint">
            {allowed.map(p => <button key={p.id} type="button" aria-pressed={purpose === p.id} onClick={() => { setPurpose(p.id); setCapture(false); }}>{p.icon}{p.label}</button>)}
          </div>
          <QrScanner onCode={(t, cam) => { if (!busy) void submit(t, "camera", cam); }} paused={busy} flash={flash} />
          <Card>
            <form onSubmit={e => { e.preventDefault(); void submit(manual, "manual"); }} style={{ display: "grid", gap: 8 }}>
              <label htmlFor="manual" style={{ fontWeight: 600, fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}><Keyboard size={15} />Manual entry</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input id="manual" className="input mono" value={manual} onChange={e => setManual(e.target.value)} placeholder="QR code, order no. or tracking no." autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={200} />
                <Button type="submit" variant="primary" loading={busy} disabled={!manual.trim()}>Check</Button>
              </div>
              <span className="faint" style={{ fontSize: 12 }}>Handheld USB/Bluetooth scanners work here too: they type the code and press Enter. Manual references are logged as "QR not presented".</span>
            </form>
          </Card>
        </div>

        <div style={{ display: "grid", gap: 12, alignContent: "start" }} aria-live="polite">
          {!res ? <Card><div className="state"><div className="ic"><Camera size={22} /></div><h3>Ready to scan</h3>
            <p>Choose the checkpoint you are at ({allowed.map(p => p.label.toLowerCase()).join(", ")}), then scan the parcel label. Every scan is logged with your name, the time and this device.</p></div></Card>
          : <div className={`sp-result ${tone}`}>
            <div className="sp-result-h">
              <span className="ic">{res.result === "accepted" ? <CheckCircle2 size={20} /> : res.result === "duplicate" ? <AlertTriangle size={20} /> : <XCircle size={20} />}</span>
              <div style={{ flex: 1, minWidth: 0 }}><b>{res.result === "accepted" ? (res.parcel?.orderNo ?? "Verified") : SCAN_RESULT_LABEL[res.result]}</b><span>{res.message}</span></div>
              {res.parcel && <ParcelStatusBadge s={res.parcel.status} />}
            </div>
            {res.parcel && <div style={{ padding: 16, display: "grid", gap: 14 }}>
              <div className="sp-facts">
                <div><span>Order</span><b>{res.parcel.orderNo}</b></div><div><span>Tracking</span><b className="mono">{res.parcel.tracking}</b></div>
                <div><span>Courier</span><b>{res.parcel.courierName}</b></div><div><span>Customer</span><b>{res.parcel.customerFirstName} · {res.parcel.city}</b></div>
                <div><span>Contents</span><b>{res.parcel.product}{res.parcel.qty > 1 ? ` × ${res.parcel.qty}` : ""}</b></div><div><span>COD to collect</span><b>{pkr(res.parcel.cod)}</b></div>
                <div><span>Evidence</span><b>{res.parcel.photoCount} photo{res.parcel.photoCount === 1 ? "" : "s"}</b></div><div><span>QR version</span><b>{res.parcel.qr ? `v${res.parcel.qr.version}` : "None active"}</b></div>
              </div>
              <LifecycleStepper status={res.parcel.status} />
              {res.checks && <div><div className="section-t" style={{ marginTop: 0 }}>Verification checks</div>
                <ul className="sp-checks">{res.checks.map(c => <li key={c.label}>{c.ok ? <CheckCircle2 size={16} className="pos" /> : <CircleX size={16} className="neg" />}<span><b style={{ fontWeight: 600 }}>{c.label}</b><small>{c.detail}</small></span></li>)}</ul></div>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {canCapture && !capture && <Button variant="primary" icon={<Camera size={16} />} onClick={() => setCapture(true)}>Record {STAGE_LABEL[stage!].toLowerCase()}</Button>}
                {res.transitions?.map(t => <TransitionButton key={t.to} parcelId={res.parcel!.id} t={t} onNeedNote={() => setFailNote(t.to)} onDone={refreshParcel} />)}
                <Link className="btn ghost" href={`/scanproof/parcels?id=${res.parcel.id}`}>Parcel details <ArrowRight size={15} /></Link>
              </div>
              {stage && !canCapture && res.result !== "unauthorized" && <div className="muted" style={{ fontSize: 12.5 }}>{STAGE_LABEL[stage]} can be recorded when the parcel is {PROOF_TRANSITION[stage].from.map(s => `"${STATUS_LABEL[s]}"`).join(" or ")}.</div>}
              {capture && res.parcel && stage && <Card title={`Record ${STAGE_LABEL[stage].toLowerCase()}`} sub={`${res.parcel.orderNo} · saved with your name and the current time`}>
                <ProofCaptureForm parcel={res.parcel} stage={stage} couriers={couriers.data ?? []} onCancel={() => setCapture(false)} onDone={() => { setCapture(false); void refreshParcel(); }} />
              </Card>}
            </div>}
          </div>}

          {recent.length > 0 && <Card title="This session" sub="Your last scans on this device" pad={false}>
            <ul style={{ listStyle: "none", margin: 0, padding: "4px 0" }}>
              {recent.map(s => <li key={s.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 16px", borderTop: "1px solid var(--border)", fontSize: 13 }}>
                <ScanResultBadge r={s.result} /><span style={{ flex: 1, minWidth: 0 }}><b>{s.orderNo ?? "Unknown code"}</b> <span className="faint">· {s.purpose} · {s.method}</span></span><span className="faint">{ago(s.at)}</span>
              </li>)}
            </ul>
          </Card>}
          <EvidenceDisclaimer compact />
        </div>
      </div>
      {failNote && res?.parcel && <StatusNoteModal parcelId={res.parcel.id} to={failNote} onClose={() => setFailNote(null)} onDone={() => { setFailNote(null); void refreshParcel(); }} />}
    </>
  );
}
