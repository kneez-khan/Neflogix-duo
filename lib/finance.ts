/**
 * Financial formulas — direct implementation of README.md §8.
 * All money is rounded to 2 decimals at every step (stand-in for numeric(14,2)).
 */
import type { Courier, ExceptionType, Order, RateCard, ReconResult, SettlementLine, Severity } from "./types";

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** BW = ceil(weight / slab) × slab (volumetric weight assumed ≤ actual in demo data). */
export function billableWeight(weightKg: number, slabKg: number) {
  return Math.max(slabKg, Math.ceil(weightKg / slabKg - 1e-9) * slabKg);
}

export function deliveryFee(weightKg: number, rate: RateCard) {
  const slabs = billableWeight(weightKg, rate.slabKg) / rate.slabKg;
  return r2(rate.base + (slabs - 1) * rate.extraSlab);
}

export interface Charges { df: number; cf: number; rf: number; tax: number; total: number }

export function expectedCharges(order: Pick<Order, "cod" | "weightKg" | "status">, rate: RateCard): Charges {
  const df = deliveryFee(order.weightKg, rate);
  const delivered = order.status === "Delivered";
  const cf = delivered ? r2(order.cod * rate.codPct / 100) : 0;
  const rf = order.status === "Returned" ? rate.rtoFee : 0;
  const tax = r2((df + cf + rf) * rate.taxPct / 100);
  return { df, cf, rf, tax, total: r2(df + cf + rf + tax) };
}

/** Expected Net Remittance: Delivered = COD − charges; Returned = −charges. */
export function expectedNet(order: Order, rate: RateCard) {
  const c = expectedCharges(order, rate);
  return order.status === "Delivered" ? r2(order.cod - c.total) : r2(-c.total);
}

/** BR-12 severity. */
export function severityFor(variance: number, type: ExceptionType): Severity {
  if (type === "MISSING_SETTLEMENT" || type === "DUPLICATE_SETTLEMENT" || type === "STATUS_MISMATCH") return "High";
  const a = Math.abs(variance);
  return a >= 1000 ? "High" : a >= 100 ? "Medium" : "Low";
}

const DAY = 86_400_000;

/** README §7.2 matching & classification. */
export function reconcile(
  orders: Order[], couriers: Courier[],
  batches: { ref: string; courierId: string; lines: SettlementLine[] }[],
  opts: { tolerance: number; slaDays: number; today: string },
): ReconResult[] {
  const cMap = new Map(couriers.map(c => [c.id, c]));
  const byTracking = new Map<string, { line: SettlementLine; ref: string; courierId: string }[]>();
  for (const b of batches) for (const l of b.lines) {
    const arr = byTracking.get(l.tracking) ?? [];
    arr.push({ line: l, ref: b.ref, courierId: b.courierId });
    byTracking.set(l.tracking, arr);
  }
  const out: ReconResult[] = [];
  const seen = new Set<string>();
  const base = (o: Order, type: ExceptionType, expected: number, actual: number | null, explanation: string, ref?: string): ReconResult => {
    const variance = actual === null ? r2(-expected) : r2(actual - expected);
    return {
      id: `R-${o.orderNo}${type === "DUPLICATE_SETTLEMENT" ? "-D" : ""}`, orderId: o.id, tracking: o.tracking, courierId: o.courierId,
      expectedNet: expected, actualNet: actual, variance, type,
      severity: type === "MATCHED" || type === "PENDING" ? "Low" : severityFor(variance, type),
      status: type === "MATCHED" ? "Accepted" : "Open", explanation, batchRef: ref, notes: [],
    };
  };

  for (const o of orders) {
    if (o.status === "Cancelled") continue;
    const courier = cMap.get(o.courierId)!;
    const rate = courier.rate;
    const hits = byTracking.get(o.tracking);
    seen.add(o.tracking);
    if (o.status === "Pending" || o.status === "In Transit") {
      out.push(base(o, "PENDING", 0, null, "Shipment not yet delivered or returned."));
      continue;
    }
    const expected = expectedNet(o, rate);
    if (!hits || hits.length === 0) {
      const ref = o.deliveredAt ?? o.returnedAt ?? o.date;
      const age = (Date.parse(opts.today) - Date.parse(ref)) / DAY;
      if (age > opts.slaDays) out.push(base(o, "MISSING_SETTLEMENT", expected, null, `No settlement ${Math.floor(age)} days after ${o.status.toLowerCase()} (SLA ${opts.slaDays} days).`));
      else { const r = base(o, "PENDING", expected, null, `Awaiting settlement — within ${opts.slaDays}-day SLA.`); r.variance = 0; out.push(r); }
      continue;
    }
    const { line, ref } = hits[0];
    const exp = expectedCharges(o, rate);
    const variance = r2(line.net - expected);
    let type: ExceptionType = "MATCHED";
    let why = "Remittance matches the rate card within tolerance.";
    if (line.courierStatus !== o.status) { type = "STATUS_MISMATCH"; why = `Store says ${o.status}, courier says ${line.courierStatus}.`; }
    else if (o.status === "Delivered" && r2(line.collected) !== r2(o.cod)) { type = "SHORT_REMITTANCE"; why = `Courier reports collecting ${line.collected} against COD ${o.cod}.`; }
    else if (Math.abs(variance) <= opts.tolerance) { type = "MATCHED"; }
    else if (line.billedWeight > billableWeight(o.weightKg, rate.slabKg)) { type = "WEIGHT_DISPUTE"; why = `Billed ${line.billedWeight} kg vs ${billableWeight(o.weightKg, rate.slabKg)} kg billable weight.`; }
    else if (line.codFee > exp.cf + 0.01 || line.rtoFee > exp.rf + 0.01 || line.deliveryFee > exp.df + 0.01) { type = "OVERCHARGED_FEE"; why = `Fees above rate card (COD fee ${line.codFee} vs ${exp.cf}, RTO ${line.rtoFee} vs ${exp.rf}).`; }
    else if (line.otherDeduction > 0) { type = "UNEXPLAINED_DEDUCTION"; why = `Unitemised deduction of ${line.otherDeduction}.`; }
    else if (variance > 0) { type = "EXCESS_REMITTANCE"; why = "Courier remitted more than expected."; }
    else { type = "SHORT_REMITTANCE"; why = "Remitted less than expected with no itemised reason."; }
    out.push(base(o, type, expected, line.net, why, ref));
    if (type === "MATCHED") out[out.length - 1].variance = variance;
    for (const dup of hits.slice(1)) {
      const r = base(o, "DUPLICATE_SETTLEMENT", 0, dup.line.net, "Same tracking number appears in another settlement line (BR-08).", dup.ref);
      out.push(r);
    }
  }
  // Settlement lines with no order → UNKNOWN_SHIPMENT
  for (const [tracking, hits] of byTracking) {
    if (seen.has(tracking)) continue;
    const { line, ref } = hits[0];
    out.push({
      id: `R-${tracking}`, orderId: null, tracking, courierId: hits[0].courierId, expectedNet: 0, actualNet: line.net,
      variance: line.net, type: "UNKNOWN_SHIPMENT", severity: "Medium", status: "Open",
      explanation: "Courier settlement line has no matching store order.", batchRef: ref, notes: [],
    });
  }
  return out;
}
