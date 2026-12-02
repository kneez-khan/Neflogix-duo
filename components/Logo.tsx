/* eslint-disable @next/next/no-img-element */
/** MarginX brand assets (cropped from the official logo, transparent PNGs in /public/brand).
 *  Each renders a light and a dark variant; CSS shows the one matching html[data-theme]. */
export function LogoMark({ size = 30 }: { size?: number; tone?: string }) {
  const p = { alt: "", width: Math.round(size * 1.33), height: size, style: { flex: "none" as const, objectFit: "contain" as const } };
  return <><img src="/brand/marginx-mark.webp" className="logo-light" {...p} /><img src="/brand/marginx-mark-dark.webp" className="logo-dark" {...p} /></>;
}

export function LogoWordmark({ height = 28, className = "" }: { height?: number; className?: string }) {
  const p = { alt: "MarginX", height, width: Math.round(height * 4.55), style: { flex: "none" as const, objectFit: "contain" as const } };
  return <><img src="/brand/marginx-wordmark.webp" className={`logo-light ${className}`} {...p} /><img src="/brand/marginx-wordmark-dark.webp" className={`logo-dark ${className}`} {...p} aria-hidden /></>;
}
