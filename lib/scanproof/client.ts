"use client";
/**
 * Browser-side ScanProof helpers: image compression before upload, signed-link evidence loading,
 * QR rendering and device fingerprint for scan logs. All requests go through the shared API client.
 */
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, ApiError } from "../api/client";
import { ALLOWED_MIME, MAX_STORED_BYTES, MAX_UPLOAD_BYTES } from "./model";

export interface PreparedImage { dataUrl: string; name: string; width: number; height: number; bytes: number; originalBytes: number }

/**
 * Compression tuned for "smaller, but no visible quality loss":
 * - Long edge capped at 2048 px (enough to read labels, seals and tracking numbers when zoomed).
 * - WebP where the browser can encode it (~25-35% smaller than JPEG at equal quality), else JPEG.
 * - Quality starts at 0.86 and only steps down to 0.76 (the visually-lossless floor); if a photo is
 *   still over budget we shrink dimensions instead of crushing quality.
 * - Multi-step downscaling with high-quality smoothing keeps fine text sharp (no aliasing).
 * - Re-encoding strips EXIF/GPS metadata.
 */
const MAX_EDGE = 2048;
const TARGET_BYTES = 700 * 1024;          // comfortable size for evidence photos
const Q_START = 0.86, Q_FLOOR = 0.76;
let webpOk: boolean | null = null;
const canWebp = () => webpOk ??= (() => { try { const c = document.createElement("canvas"); c.width = c.height = 1; return c.toDataURL("image/webp", 0.8).startsWith("data:image/webp"); } catch { return false; } })();

export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!(ALLOWED_MIME as readonly string[]).includes(file.type) && !/\.(jpe?g|png|webp|heic)$/i.test(file.name)) throw new Error(`${file.name}: only JPEG, PNG or WebP photos are accepted.`);
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name}: larger than ${MAX_UPLOAD_BYTES / 1048576} MB.`);
  const bmp = await loadBitmap(file);
  const mime = canWebp() ? "image/webp" : "image/jpeg";
  let edge = MAX_EDGE, out = "", w = 0, h = 0;
  try {
    for (let pass = 0; pass < 4; pass++) {
      const c = resize(bmp, edge); w = c.width; h = c.height;
      for (let q = Q_START; q >= Q_FLOOR - 1e-9; q -= 0.05) {
        out = c.toDataURL(mime, q);
        if (approxBytes(out) <= TARGET_BYTES) break;
      }
      if (approxBytes(out) <= TARGET_BYTES || edge <= 1280) break;
      edge = Math.round(edge * 0.82);
    }
  } finally { bmp.close?.(); }
  if (approxBytes(out) > MAX_STORED_BYTES) throw new Error(`${file.name}: couldn't be compressed enough.`);
  const ext = out.startsWith("data:image/webp") ? ".webp" : ".jpg";
  return { dataUrl: out, name: file.name.replace(/\.[^.]+$/, "") + ext, width: w, height: h, bytes: approxBytes(out), originalBytes: file.size };
}

/** Halves repeatedly, then a final high-quality step: much sharper than one big drawImage scale. */
function resize(bmp: { source: CanvasImageSource; width: number; height: number }, edge: number): HTMLCanvasElement {
  const scale = Math.min(1, edge / Math.max(bmp.width, bmp.height));
  const tw = Math.max(1, Math.round(bmp.width * scale)), th = Math.max(1, Math.round(bmp.height * scale));
  let src: CanvasImageSource = bmp.source, sw = bmp.width, sh = bmp.height;
  const draw = (w: number, h: number) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d", { alpha: false }); if (!ctx) throw new Error("Image processing isn't available in this browser.");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);                       // PNG transparency -> white, not black
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, w, h); return c;
  };
  while (sw / 2 >= tw * 1.05 && sh / 2 >= th * 1.05) { const c = draw(Math.round(sw / 2), Math.round(sh / 2)); src = c; sw = c.width; sh = c.height; }
  return draw(tw, th);
}
const approxBytes = (dataUrl: string) => Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);
async function loadBitmap(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close?: () => void }> {
  if ("createImageBitmap" in window) {
    try { const b = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions); return { source: b, width: b.width, height: b.height, close: () => b.close() }; } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(`${file.name}: this image couldn't be read.`)); i.src = url; });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

// ---------------- evidence images via signed, expiring links ----------------
const cache = new Map<string, { url: string; until: number }>();
export async function loadEvidence(attachmentId: string): Promise<string> {
  const hit = cache.get(attachmentId); if (hit && hit.until > Date.now()) return hit.url;
  const link = await api.get<{ fileId: string; exp: number; sig: string }>(`/scanproof/attachments/${attachmentId}/link`, { silent: true });
  const f = await api.get<{ dataUrl: string }>(`/scanproof/files/${link.fileId}?exp=${link.exp}&sig=${encodeURIComponent(link.sig)}`, { silent: true });
  // Keep the decoded image only until the signed link would have expired.
  cache.set(attachmentId, { url: f.dataUrl, until: link.exp - 5_000 });
  return f.dataUrl;
}
export function useEvidence(attachmentId: string | null) {
  const [state, set] = useState<{ url: string | null; error: ApiError | null; loading: boolean }>({ url: null, error: null, loading: !!attachmentId });
  useEffect(() => {
    if (!attachmentId) return; let live = true; set({ url: null, error: null, loading: true });
    loadEvidence(attachmentId).then(url => live && set({ url, error: null, loading: false })).catch(e => live && set({ url: null, error: e, loading: false }));
    return () => { live = false; };
  }, [attachmentId]);
  return state;
}

// ---------------- QR rendering ----------------
export const qrSvg = (payload: string, margin = 1) => QRCode.toString(payload, { type: "svg", errorCorrectionLevel: "M", margin, color: { dark: "#000000", light: "#ffffff" } });
export const qrPng = (payload: string, size = 512) => QRCode.toDataURL(payload, { errorCorrectionLevel: "M", margin: 2, width: size });

export function deviceInfo(camera?: string) {
  const n = typeof navigator !== "undefined" ? navigator : undefined;
  return { userAgent: n?.userAgent ?? "", platform: (n as Navigator & { userAgentData?: { platform?: string } })?.userAgentData?.platform ?? n?.platform ?? "", camera, screen: typeof screen !== "undefined" ? `${screen.width}x${screen.height}` : "", online: n?.onLine };
}

export function downloadDataUrl(name: string, url: string) { const a = document.createElement("a"); a.href = url; a.download = name; a.click(); }
export const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
