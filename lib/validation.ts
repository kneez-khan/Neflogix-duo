/**
 * Reusable client-side validators. UX only — the server re-validates every field (ARCHITECTURE.md §8).
 * Each rule returns an error message or null.
 */
export type Rule = (v: string, all?: Record<string, string>) => string | null;

export const v = {
  required: (label = "This field"): Rule => s => (s ?? "").trim() ? null : `${label} is required.`,
  email: (): Rule => s => !s || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim()) ? null : "Enter a valid email address, e.g. name@company.com.",
  password: (): Rule => s => !s ? null : s.length < 8 ? "Password must be at least 8 characters." : s.length > 72 ? "Password must be 72 characters or fewer." : null,
  strongPassword: (): Rule => s => !s ? null : !/[A-Z]/.test(s) || !/[a-z]/.test(s) || !/\d/.test(s) || s.length < 8 ? "Use 8+ characters with upper- and lower-case letters and a number." : null,
  match: (field: string, label: string): Rule => (s, all) => s === all?.[field] ? null : `Must match ${label}.`,
  positiveAmount: (label = "Amount", max = 10_000_000): Rule => s => {
    if (!s) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(s.trim())) return `${label} must be a number with at most 2 decimals.`;
    const n = Number(s); return n <= 0 ? `${label} must be greater than 0.` : n > max ? `${label} cannot exceed ${max.toLocaleString()}.` : null;
  },
  nonNegativeAmount: (label = "Amount"): Rule => s => !s ? null : /^\d+(\.\d{1,2})?$/.test(s.trim()) ? null : `${label} must be 0 or more, with at most 2 decimals.`,
  range: (min: number, max: number, label = "Value"): Rule => s => !s ? null : isNaN(Number(s)) || Number(s) < min || Number(s) > max ? `${label} must be between ${min} and ${max}.` : null,
  date: (opts: { notFuture?: string } = {}): Rule => s => {
    if (!s) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) return "Enter a valid date (YYYY-MM-DD).";
    return opts.notFuture && s > opts.notFuture ? "Date cannot be in the future." : null;
  },
  /** Settlement reference: COURIER-STL-NNNNNNN */
  settlementRef: (): Rule => s => !s || /^[A-Z]{2,5}-STL-\d{4,10}$/.test(s.trim()) ? null : "Use the format CODE-STL-1234567 (e.g. SWX-STL-2026007).",
  /** Order identifier: PREFIX-digits */
  orderId: (): Rule => s => !s || /^[A-Z]{2,4}-\d{3,8}$/.test(s.trim()) ? null : "Use the store order format, e.g. ZL-10452.",
  courierCode: (): Rule => s => !s || /^[A-Z]{2,5}$/.test(s) ? null : "Use 2–5 capital letters, e.g. SWX.",
  phone: (): Rule => s => !s || /^\+?[\d\s-]{10,16}$/.test(s) ? null : "Enter a valid phone number.",
  maxLen: (n: number): Rule => s => (s ?? "").length <= n ? null : `Keep this under ${n} characters.`,
};

export type Schema = Record<string, Rule[]>;

export function validate(values: Record<string, string>, schema: Schema): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [k, rules] of Object.entries(schema)) for (const r of rules) { const m = r(values[k] ?? "", values); if (m) { errors[k] = m; break; } }
  return errors;
}

/** Minimal CSV parser (quoted fields supported) for import previews. */
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const out: string[][] = []; let row: string[] = []; let cur = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some(c => c.trim())) out.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some(c => c.trim())) out.push(row);
  const headers = (out.shift() ?? []).map(h => h.trim().toLowerCase());
  return { headers, rows: out.map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()]))) };
}
