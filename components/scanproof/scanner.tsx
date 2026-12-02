"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Flashlight, RefreshCw, SwitchCamera } from "lucide-react";
import { Button } from "@/components/ui";

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type Status = "idle" | "starting" | "live" | "denied" | "nocamera" | "insecure" | "error";

/**
 * Live QR scanner. Uses the native BarcodeDetector when the browser has it (Chrome/Android, Safari 17+)
 * and falls back to jsQR on a downscaled canvas. Frames are processed on the device only.
 */
export function QrScanner({ onCode, paused, flash }: { onCode: (text: string, camera: string) => void; paused?: boolean; flash?: { tone: "good" | "bad"; n: number } | null }) {
  const video = useRef<HTMLVideoElement>(null); const stream = useRef<MediaStream | null>(null);
  const raf = useRef<number>(0); const last = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const detector = useRef<Detector | null>(null); const jsqr = useRef<null | ((d: Uint8ClampedArray, w: number, h: number) => { data: string } | null)>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<Status>("idle"); const [err, setErr] = useState("");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]); const [deviceId, setDeviceId] = useState<string>("");
  const [torch, setTorch] = useState<boolean | null>(null);
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const cb = useRef(onCode); cb.current = onCode;

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current); stream.current?.getTracks().forEach(t => t.stop()); stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);

  const loop = useCallback(() => {
    let lastRun = 0;
    const tick = async (t: number) => {
      raf.current = requestAnimationFrame(tick);
      const v = video.current; if (!v || v.readyState < 2 || pausedRef.current || t - lastRun < 120) return;
      lastRun = t;
      let text: string | null = null;
      try {
        if (detector.current) { const r = await detector.current.detect(v); text = r[0]?.rawValue ?? null; }
        else if (jsqr.current) {
          const c = canvas.current ??= document.createElement("canvas");
          const s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)); c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
          const ctx = c.getContext("2d", { willReadFrequently: true }); if (!ctx) return;
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const img = ctx.getImageData(0, 0, c.width, c.height); text = jsqr.current(img.data, img.width, img.height)?.data ?? null;
        }
      } catch { /* a dropped frame is fine */ }
      if (text) {
        const now = Date.now();
        if (text === last.current.text && now - last.current.at < 3000) return; // ignore the same code held in view
        last.current = { text, at: now };
        if (navigator.vibrate) try { navigator.vibrate(60); } catch { /* ignore */ }
        const label = stream.current?.getVideoTracks()[0]?.label ?? "camera";
        cb.current(text, label);
      }
    };
    raf.current = requestAnimationFrame(tick);
  }, []);

  const start = useCallback(async (id?: string) => {
    stop(); setErr("");
    if (typeof window !== "undefined" && !window.isSecureContext) { setStatus("insecure"); return; }
    if (!navigator.mediaDevices?.getUserMedia) { setStatus("nocamera"); return; }
    setStatus("starting");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 1280 } } });
      stream.current = s; const v = video.current!; v.srcObject = s; v.setAttribute("playsinline", "true"); await v.play();
      const BD = (window as unknown as { BarcodeDetector?: { new(o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
      if (BD && (!BD.getSupportedFormats || (await BD.getSupportedFormats()).includes("qr_code"))) detector.current = new BD({ formats: ["qr_code"] });
      else { detector.current = null; jsqr.current ??= (await import("jsqr")).default as unknown as typeof jsqr.current; }
      const track = s.getVideoTracks()[0];
      const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
      setTorch(caps.torch ? false : null);
      setDeviceId(track.getSettings().deviceId ?? "");
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput"));
      setStatus("live"); loop();
    } catch (e) {
      const name = (e as DOMException)?.name;
      setStatus(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "nocamera" : "error");
      setErr((e as Error)?.message ?? "");
    }
  }, [loop, stop]);

  useEffect(() => {
    const vis = () => { if (document.hidden) { stop(); setStatus(s => s === "live" ? "idle" : s); } };
    document.addEventListener("visibilitychange", vis);
    return () => { document.removeEventListener("visibilitychange", vis); stop(); };
  }, [stop]);

  async function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0]; if (!track || torch === null) return;
    try { await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { setTorch(null); }
  }
  function nextCamera() { if (devices.length < 2) return; const i = devices.findIndex(d => d.deviceId === deviceId); void start(devices[(i + 1) % devices.length].deviceId); }

  const msg: Record<Exclude<Status, "live" | "starting">, [string, string]> = {
    idle: ["Camera is off", "Start the camera and hold the parcel's QR label inside the frame. Scanning happens on this device."],
    denied: ["Camera permission blocked", "Allow camera access for this site in your browser settings, then try again. You can also type the code below."],
    nocamera: ["No camera found", "This device has no usable camera. Type the QR code or order/tracking reference below instead."],
    insecure: ["Camera needs a secure connection", "Browsers only allow the camera on HTTPS or localhost. Open MarginX over HTTPS, or use manual entry below."],
    error: ["Couldn't start the camera", err || "Another app may be using it. Close it and try again."],
  };
  return (
    <div className="sp-viewfinder">
      {flash && <span key={flash.n} className={`sp-flash ${flash.tone}`} aria-hidden />}
      <video ref={video} muted playsInline aria-label="Camera preview" style={{ opacity: status === "live" ? 1 : 0 }} />
      {status === "live" && <div className="sp-reticle" aria-hidden><span className="sp-laser" /></div>}
      {status !== "live" && <div className="sp-vf-msg">
        {status === "starting" ? <><span className="spinner" /><p>Starting camera…</p></> : <>
          {status === "idle" ? <Camera size={30} /> : <CameraOff size={30} />}
          <b>{msg[status][0]}</b><p>{msg[status][1]}</p>
          {status !== "insecure" && status !== "nocamera" && <Button variant="primary" onClick={() => start()} icon={status === "idle" ? <Camera size={16} /> : <RefreshCw size={16} />}>{status === "idle" ? "Start camera" : "Try again"}</Button>}
        </>}
      </div>}
      {status === "live" && <div className="sp-vf-bar">
        <span className="pill">{paused ? "Paused" : detector.current ? "Scanning · native" : "Scanning"}</span>
        <span style={{ display: "flex", gap: 6 }}>
          {torch !== null && <Button size="sm" onClick={toggleTorch} aria-pressed={torch} aria-label="Toggle flashlight" icon={<Flashlight size={15} />} />}
          {devices.length > 1 && <Button size="sm" onClick={nextCamera} aria-label="Switch camera" icon={<SwitchCamera size={15} />} />}
          <Button size="sm" onClick={() => { stop(); setStatus("idle"); }} aria-label="Stop camera" icon={<CameraOff size={15} />} />
        </span>
      </div>}
    </div>
  );
}
