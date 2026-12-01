"use client";
import { useState } from "react";
import { pkr } from "@/lib/format";

/** Grouped column chart (e.g. expected vs received per week). Pure SVG, responsive via viewBox. */
export function ColumnChart({ data, series, height = 240, format = (n: number) => pkr(n, { compact: true }) }: {
  data: { label: string; [k: string]: number | string }[]; series: { key: string; label: string; color: string }[]; height?: number; format?: (n: number) => string;
}) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const W = 720, H = height, P = { l: 56, r: 8, t: 12, b: 28 };
  const max = Math.max(1, ...data.flatMap(d => series.map(s => Number(d[s.key]) || 0))) * 1.1;
  const ticks = 4; const step = niceStep(max / ticks); const top = step * ticks;
  const gw = (W - P.l - P.r) / Math.max(1, data.length); const bw = Math.min(18, (gw * 0.7) / series.length);
  const y = (v: number) => P.t + (H - P.t - P.b) * (1 - v / top);
  return (
    <div style={{ position: "relative" }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Chart: ${series.map(s => s.label).join(" vs ")}`} onMouseLeave={() => setTip(null)}>
        {Array.from({ length: ticks + 1 }, (_, i) => { const v = step * i; return <g key={i}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeDasharray={i ? "3 3" : undefined} /><text x={P.l - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--faint)">{format(v).replace("PKR ", "")}</text></g>; })}
        {data.map((d, i) => {
          const gx = P.l + gw * i + (gw - bw * series.length - 2 * (series.length - 1)) / 2;
          return <g key={i}>
            {series.map((s, j) => { const v = Number(d[s.key]) || 0; const x = gx + j * (bw + 2);
              return <rect key={s.key} x={x} y={y(v)} width={bw} height={Math.max(0, y(0) - y(v))} rx="3" fill={s.color}
                onMouseMove={e => { const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setTip({ x: (x + bw / 2) / W * r.width, y: y(v) / H * r.height, text: `${d.label} · ${s.label}: ${format(v)}` }); }} />; })}
            {(data.length <= 12 || i % 2 === 0) && <text x={P.l + gw * i + gw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--faint)">{d.label}</text>}
          </g>;
        })}
      </svg>
      {tip && <div className="chart-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    </div>
  );
}
function niceStep(raw: number) { const p = Math.pow(10, Math.floor(Math.log10(raw || 1))); const n = raw / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }

/** Donut with centre total and accessible legend. */
export function Donut({ data, size = 168, center }: { data: { label: string; value: number; color: string }[]; size?: number; center?: { value: string; label: string } }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1; const R = 70, C = 2 * Math.PI * R; let off = 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
      <svg viewBox="0 0 180 180" width={size} height={size} role="img" aria-label="Breakdown chart">
        <circle cx="90" cy="90" r={R} fill="none" stroke="var(--surface-3)" strokeWidth="18" />
        {data.filter(d => d.value > 0).map(d => { const len = (d.value / total) * C; const el = <circle key={d.label} cx="90" cy="90" r={R} fill="none" stroke={d.color} strokeWidth="18" strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-off} transform="rotate(-90 90 90)"><title>{`${d.label}: ${d.value}`}</title></circle>; off += len; return el; })}
        {center && <><text x="90" y="88" textAnchor="middle" fontSize="22" fontWeight="650" fill="var(--text)">{center.value}</text><text x="90" y="108" textAnchor="middle" fontSize="11" fill="var(--muted)">{center.label}</text></>}
      </svg>
      <div style={{ display: "grid", gap: 8, flex: 1, minWidth: 140 }}>
        {data.map(d => <div key={d.label} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <i style={{ width: 10, height: 10, borderRadius: 3, background: d.color, flex: "none" }} /><span className="muted" style={{ flex: 1 }}>{d.label}</span>
          <b className="num">{d.value}</b><span className="faint num" style={{ width: 44 }}>{((d.value / total) * 100).toFixed(0)}%</span></div>)}
      </div>
    </div>
  );
}

export function HBars({ data, format = (n: number) => String(n), color = "var(--c1)" }: { data: { label: string; value: number; sub?: string }[]; format?: (n: number) => string; color?: string }) {
  const max = Math.max(1, ...data.map(d => Math.abs(d.value)));
  return <div>{data.map(d => <div key={d.label} className="hbar">
    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={d.label}>{d.label}</span>
    <div className="track"><div className="fill" style={{ width: `${(Math.abs(d.value) / max) * 100}%`, background: d.value < 0 ? "var(--neg)" : color }} /></div>
    <b className="num">{format(d.value)}</b></div>)}</div>;
}

/** Profit waterfall: revenue followed by deductions, ending at net profit. */
export function Waterfall({ steps }: { steps: { label: string; value: number; kind: "start" | "minus" | "total" }[] }) {
  const max = Math.max(1, ...steps.map(s => Math.abs(s.value)));
  let run = 0;
  return <div>{steps.map(s => {
    let left = 0, width = Math.abs(s.value) / max * 100, color = "var(--c1)";
    if (s.kind === "start") { run = s.value; }
    else if (s.kind === "minus") { run -= s.value; left = Math.max(0, run) / max * 100; color = "var(--neg)"; }
    else { width = Math.abs(s.value) / max * 100; color = s.value >= 0 ? "var(--pos)" : "var(--neg)"; left = s.value < 0 ? 0 : 0; }
    return <div key={s.label} className="waterfall-row">
      <span className={s.kind === "total" ? "" : "muted"} style={{ fontWeight: s.kind === "minus" ? 400 : 650 }}>{s.label}</span>
      <div style={{ position: "relative", height: 22, background: "var(--surface-2)", borderRadius: 5 }}><div className="bar" style={{ position: "absolute", left: `${left}%`, width: `${Math.max(.5, width)}%`, background: color, opacity: s.kind === "minus" ? .75 : 1 }} /></div>
      <b className={`num ${s.kind === "minus" ? "neg" : s.value < 0 ? "neg" : ""}`}>{s.kind === "minus" ? pkr(-s.value) : pkr(s.value)}</b>
    </div>;
  })}</div>;
}
