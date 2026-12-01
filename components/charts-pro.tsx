"use client";
/** Dashboard-grade SVG charts: sparkline, smooth area chart, radial gauge, stacked bar. Theme-aware via CSS variables. */
import { useId, useState } from "react";
import { pkr } from "@/lib/format";

/** Catmull-Rom → cubic Bézier for smooth lines. */
function smooth(pts: [number, number][]) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

export function Sparkline({ values, color = "var(--accent)", height = 40 }: { values: number[]; color?: string; height?: number }) {
  const id = useId().replace(/:/g, "");
  const W = 120, H = height, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => [i / Math.max(1, values.length - 1) * W, H - 3 - (v - min) / span * (H - 8)] as [number, number]);
  const line = smooth(pts);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-hidden className="spark">
      <defs><linearGradient id={`sg${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {values.length > 1 && <><path d={`${line} L${W},${H} L0,${H} Z`} fill={`url(#sg${id})`} /><path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></>}
    </svg>
  );
}

export function AreaChart({ data, series, height = 260 }: { data: { label: string; [k: string]: number | string }[]; series: { key: string; label: string; color: string }[]; height?: number }) {
  const id = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const W = 760, H = height, P = { l: 54, r: 14, t: 16, b: 30 };
  const max = Math.max(1, ...data.flatMap(d => series.map(s => Number(d[s.key]) || 0))) * 1.12;
  const x = (i: number) => P.l + (W - P.l - P.r) * (data.length > 1 ? i / (data.length - 1) : .5);
  const y = (v: number) => P.t + (H - P.t - P.b) * (1 - v / max);
  const ticks = [0, .25, .5, .75, 1].map(t => t * max);
  return (
    <div style={{ position: "relative" }} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={series.map(s => s.label).join(" vs ")}>
        <defs>{series.map(s => <linearGradient key={s.key} id={`ag${id}${s.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.color} stopOpacity=".32" /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient>)}</defs>
        {ticks.map((t, i) => <g key={i}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeDasharray={i ? "4 4" : undefined} />
          <text x={P.l - 10} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--faint)">{t >= 100000 ? `${(t / 100000).toFixed(1)}L` : t >= 1000 ? `${Math.round(t / 1000)}k` : Math.round(t)}</text></g>)}
        {series.map(s => { const pts = data.map((d, i) => [x(i), y(Number(d[s.key]) || 0)] as [number, number]); const line = smooth(pts);
          return <g key={s.key} className="area-series"><path d={`${line} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#ag${id}${s.key})`} />
            <path d={line} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" className="area-line" /></g>; })}
        {data.map((d, i) => (data.length <= 12 || i % 2 === 0) && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--faint)">{d.label}</text>)}
        {hover !== null && <g><line x1={x(hover)} x2={x(hover)} y1={P.t} y2={y(0)} stroke="var(--border-strong)" strokeDasharray="3 3" />
          {series.map(s => <circle key={s.key} cx={x(hover)} cy={y(Number(data[hover][s.key]) || 0)} r="5" fill="var(--surface)" stroke={s.color} strokeWidth="2.5" />)}</g>}
        {data.map((_, i) => <rect key={i} x={x(i) - (W - P.l - P.r) / Math.max(1, data.length - 1) / 2} y={P.t} width={(W - P.l - P.r) / Math.max(1, data.length - 1)} height={H - P.t - P.b} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
      {hover !== null && <div className="chart-tip rich" style={{ left: `${x(hover) / W * 100}%`, top: 8 }}>
        <b>Week ending {data[hover].label}</b>
        {series.map(s => <div key={s.key}><i style={{ background: s.color }} />{s.label}<span>{pkr(Number(data[hover][s.key]) || 0)}</span></div>)}
      </div>}
    </div>
  );
}

export function RadialGauge({ value, label, sub, color = "var(--accent)", size = 180 }: { value: number; label: string; sub?: string; color?: string; size?: number }) {
  const id = useId().replace(/:/g, "");
  const R = 74, C = Math.PI * R, v = Math.max(0, Math.min(100, value));
  return (
    <div className="gauge" style={{ width: size }}>
      <svg viewBox="0 0 180 104" width={size} aria-label={`${label}: ${v.toFixed(1)}%`} role="img">
        <defs><linearGradient id={`gg${id}`} x1="0" x2="1"><stop offset="0" stopColor="#7c5cff" /><stop offset="1" stopColor={color} /></linearGradient></defs>
        <path d="M16 92 A74 74 0 0 1 164 92" fill="none" stroke="var(--surface-3)" strokeWidth="14" strokeLinecap="round" />
        <path d="M16 92 A74 74 0 0 1 164 92" fill="none" stroke={`url(#gg${id})`} strokeWidth="14" strokeLinecap="round" strokeDasharray={`${C * v / 100} ${C}`} className="gauge-arc" style={{ ["--len" as string]: `${C * v / 100}` }} />
      </svg>
      <div className="gauge-c"><b>{v.toFixed(1)}%</b><span>{label}</span>{sub && <small>{sub}</small>}</div>
    </div>
  );
}

export function StackBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div>
      <div className="stackbar">{parts.filter(p => p.value).map(p => <span key={p.label} style={{ width: `${p.value / total * 100}%`, background: p.color }} title={`${p.label}: ${p.value}`} />)}</div>
      <div className="stack-legend">{parts.map(p => <div key={p.label}><i style={{ background: p.color }} /><span>{p.label}</span><b>{p.value}</b></div>)}</div>
    </div>
  );
}
