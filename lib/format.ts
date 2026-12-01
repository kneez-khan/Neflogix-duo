export const pkr = (n: number, opts: { sign?: boolean; compact?: boolean } = {}) => {
  const abs = Math.abs(n);
  const s = opts.compact && abs >= 100000
    ? (abs >= 1e7 ? (abs / 1e7).toFixed(2) + " Cr" : (abs / 1e5).toFixed(2) + " L")
    : abs.toLocaleString("en-PK", { minimumFractionDigits: abs % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const sign = n < 0 ? "−" : opts.sign && n > 0 ? "+" : "";
  return `${sign}PKR ${s}`;
};
export const num = (n: number) => n.toLocaleString("en-PK");
export const pct = (n: number) => `${n.toFixed(1)}%`;
export const date = (iso: string) => { if (!iso || iso === "—") return "—"; const d = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso); return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }); };
export const dateTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export const TYPE_LABEL: Record<string, string> = {
  MATCHED: "Matched", PENDING: "Pending", MISSING_SETTLEMENT: "Missing settlement", SHORT_REMITTANCE: "Underpayment",
  EXCESS_REMITTANCE: "Overpayment", OVERCHARGED_FEE: "Overcharged fee", WEIGHT_DISPUTE: "Weight dispute",
  UNEXPLAINED_DEDUCTION: "Unexpected deduction", DUPLICATE_SETTLEMENT: "Duplicate settlement", STATUS_MISMATCH: "Status mismatch",
  UNKNOWN_SHIPMENT: "Unmatched transaction",
};

export function downloadCsv(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  // Prefix cells that start with = + - @ to stop CSV formula injection.
  const cell = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [headers.join(","), ...rows.map(r => headers.map(h => cell(r[h])).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}
