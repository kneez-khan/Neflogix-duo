"use client";

import { api } from "@/lib/api/client";
import { RANGE_LABEL, rangeQuery, type RangeKey } from "@/lib/app-state";
import { can } from "@/lib/rbac";
import type { Role } from "@/lib/types";
import type { PortalContextPayload } from "./types";

interface OrderItem {
  id: string;
  orderNo: string;
  date: string;
  customer: string;
  phone: string;
  city: string;
  address: string;
  sku: string;
  product: string;
  qty: number;
  cod: number;
  cogs: number;
  weightKg: number;
  courierId: string;
  courierName?: string;
  tracking: string;
  status: string;
  deliveredAt?: string;
  returnedAt?: string;
  charges?: unknown;
  recon?: { id: string; type: string; variance: number; status: string; explanation?: string; expectedNet?: number; actualNet?: number | null } | null;
}

interface DiscrepancyItem {
  id: string;
  orderId: string | null;
  orderNo?: string;
  tracking: string;
  courierId: string;
  courierName?: string;
  expectedNet: number;
  actualNet: number | null;
  variance: number;
  type: string;
  severity: string;
  status: string;
  explanation: string;
  batchRef?: string;
  claimAmount?: number;
  recoveredAmount?: number;
  notes?: { at: string; by: string; text: string }[];
}

function extractSearchTerms(query: string): string[] {
  const stop = new Set([
    "the", "and", "for", "with", "about", "what", "show", "give", "tell", "list", "all",
    "order", "orders", "detail", "details", "ki", "ka", "ke", "ko", "hai", "hain", "kya",
    "batao", "bata", "mujhe", "sab", "kuch", "portal", "me", "my", "this", "from", "how",
  ]);
  return query
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter(t => t.length >= 2 && !stop.has(t));
}

export async function collectLivePortalContext(params: {
  query: string;
  currentRoute: string;
  range: RangeKey;
  role?: Role;
}): Promise<PortalContextPayload> {
  const { query, currentRoute, range, role } = params;
  const rq = rangeQuery(range);
  const staffOnly = role === "warehouse" || role === "courier";
  const canMargin = can(role, "report:margin");
  const canAudit = role === "admin" || role === "finance";

  const payload: PortalContextPayload = {
    currentRoute,
    dateRangeLabel: RANGE_LABEL[range],
  };

  if (staffOnly) {
    try {
      const [parcels, disputes] = await Promise.all([
        api.get<any[]>("/scanproof/parcels", { silent: true }).catch(() => []),
        api.get<any[]>("/scanproof/disputes", { silent: true }).catch(() => []),
      ]);
      payload.scanProofSummary = {
        totalParcels: parcels.length,
        sampleParcels: parcels.slice(0, 20).map(p => ({
          orderNo: p.orderNo,
          tracking: p.tracking,
          status: p.status,
          courier: p.courierName,
          city: p.city,
          verification: p.verification,
        })),
        openDisputes: disputes.filter(d => d.status !== "Closed").slice(0, 10),
      };
    } catch {
      /* ignore */
    }
    return payload;
  }

  const [
    businessRes,
    summaryRes,
    ordersRes,
    couriersRes,
    settlementsRes,
    discrepanciesRes,
    returnsRes,
    expensesRes,
    marginRes,
    auditRes,
    spParcelsRes,
  ] = await Promise.all([
    api.get<any>("/business", { silent: true }).catch(() => null),
    api.get<any>(`/dashboard/summary?${rq}`, { silent: true }).catch(() => null),
    api.get<OrderItem[]>(`/orders?${rq}`, { silent: true }).catch(() => []),
    api.get<any[]>("/couriers", { silent: true }).catch(() => []),
    api.get<any[]>(`/settlements?${rq}`, { silent: true }).catch(() => []),
    api.get<DiscrepancyItem[]>("/discrepancies", { silent: true }).catch(() => []),
    api.get<any[]>(`/returns?${rq}`, { silent: true }).catch(() => []),
    canMargin ? api.get<any[]>(`/expenses?${rq}`, { silent: true }).catch(() => []) : Promise.resolve(null),
    canMargin ? api.get<any>(`/reports/margin?${rq}`, { silent: true }).catch(() => null) : Promise.resolve(null),
    canAudit ? api.get<any[]>("/audit-log", { silent: true }).catch(() => []) : Promise.resolve(null),
    api.get<any[]>("/scanproof/parcels", { silent: true }).catch(() => []),
  ]);

  if (businessRes) payload.business = businessRes;
  if (summaryRes?.kpis) payload.kpis = summaryRes.kpis;
  if (Array.isArray(couriersRes)) payload.couriers = couriersRes;
  if (Array.isArray(settlementsRes)) {
    payload.settlementsSummary = settlementsRes.slice(0, 30);
  }

  const terms = extractSearchTerms(query);
  const qLower = query.toLowerCase();

  if (Array.isArray(ordersRes)) {
    // Compact index of all orders in range so Gemini can answer any aggregate or filter query accurately
    payload.ordersIndex = ordersRes.slice(0, 260).map(o =>
      [
        o.orderNo,
        o.date,
        o.status,
        o.city,
        o.sku,
        o.cod,
        o.courierName ?? o.courierId,
        o.tracking,
        o.recon?.type ?? "PENDING",
        o.recon?.variance ?? 0,
      ].join("|")
    );

    // Full details for orders specifically matched by orderNo, tracking, customer, city, SKU, or status
    const matched = ordersRes.filter(o => {
      const hay = `${o.orderNo} ${o.tracking} ${o.customer} ${o.city} ${o.sku} ${o.product} ${o.courierName ?? ""} ${o.status} ${o.recon?.type ?? ""}`.toLowerCase();
      if (qLower.includes(o.orderNo.toLowerCase()) || qLower.includes(o.tracking.toLowerCase())) return true;
      return terms.some(t => hay.includes(t));
    });
    payload.matchedOrders = (matched.length ? matched : ordersRes.slice(0, 10)).slice(0, 18).map(o => ({
      orderNo: o.orderNo,
      date: o.date,
      customer: o.customer,
      phone: o.phone,
      city: o.city,
      address: o.address,
      sku: o.sku,
      product: o.product,
      qty: o.qty,
      cod: o.cod,
      cogs: o.cogs,
      weightKg: o.weightKg,
      courier: o.courierName ?? o.courierId,
      tracking: o.tracking,
      status: o.status,
      deliveredAt: o.deliveredAt,
      returnedAt: o.returnedAt,
      expectedCharges: o.charges,
      reconciliation: o.recon,
    }));
  }

  if (Array.isArray(discrepanciesRes)) {
    payload.discrepanciesIndex = discrepanciesRes.slice(0, 160).map(d =>
      [
        d.orderNo ?? "—",
        d.tracking,
        d.courierName ?? d.courierId,
        d.type,
        d.severity,
        d.status,
        d.variance,
        d.batchRef ?? "—",
      ].join("|")
    );
    const matchedDisc = discrepanciesRes.filter(d => {
      const hay = `${d.orderNo ?? ""} ${d.tracking} ${d.courierName ?? ""} ${d.type} ${d.severity} ${d.status} ${d.explanation} ${d.batchRef ?? ""}`.toLowerCase();
      return terms.some(t => hay.includes(t));
    });
    payload.matchedDiscrepancies = (matchedDisc.length ? matchedDisc : discrepanciesRes.slice(0, 10))
      .slice(0, 18)
      .map(d => ({ ...d }));
  }

  if (Array.isArray(settlementsRes)) {
    const matchedBatch = settlementsRes.find(b => qLower.includes(String(b.ref ?? "").toLowerCase()));
    if (matchedBatch?.id) {
      const detail = await api.get<any>(`/settlements/${matchedBatch.id}`, { silent: true }).catch(() => null);
      if (detail) {
        payload.matchedSettlementDetails = [
          {
            ...detail,
            lines: Array.isArray(detail.lines) ? detail.lines.slice(0, 25) : [],
          },
        ];
      }
    }
  }

  if (Array.isArray(returnsRes)) {
    payload.returnsSummary = {
      totalReturned: returnsRes.length,
      totalRtoLoss: returnsRes.reduce((s, r) => s + Number(r.impact ?? 0), 0),
      recentReturns: returnsRes.slice(0, 12).map(r => ({
        orderNo: r.orderNo,
        date: r.date,
        city: r.city,
        product: r.product,
        courier: r.courierName,
        rtoStage: r.rtoStage,
        damage: r.damage,
        impact: r.impact,
        settlementStatus: r.settlementStatus,
      })),
    };
  }

  if (Array.isArray(expensesRes)) {
    const byCat: Record<string, number> = {};
    for (const e of expensesRes) {
      byCat[e.category] = (byCat[e.category] ?? 0) + Number(e.amount ?? 0);
    }
    payload.expensesSummary = {
      count: expensesRes.length,
      byCategory: byCat,
      recent: expensesRes.slice(0, 12),
    };
  }

  if (marginRes) {
    payload.marginReport = marginRes;
  }

  if (Array.isArray(spParcelsRes) && spParcelsRes.length > 0) {
    payload.scanProofSummary = {
      totalParcels: spParcelsRes.length,
      matchedParcels: spParcelsRes
        .filter(p => terms.some(t => `${p.orderNo} ${p.tracking} ${p.status}`.toLowerCase().includes(t)))
        .slice(0, 10)
        .map(p => ({
          orderNo: p.orderNo,
          tracking: p.tracking,
          status: p.status,
          verification: p.verification,
          proofCounts: p.proofCounts,
        })),
    };
  }

  if (Array.isArray(auditRes)) {
    payload.recentAudit = auditRes.slice(0, 15).map(a => ({
      at: a.at,
      actor: a.actor,
      role: a.role,
      category: a.category,
      action: a.action,
      target: a.target,
      outcome: a.outcome,
    }));
  }

  return payload;
}

export function getPortalStarters(route: string, role?: Role): string[] {
  if (role === "warehouse" || role === "courier") {
    return [
      "Mere ScanProof parcels aur pending verifications ka status batao",
      "How does ScanProof QR packing & handover proof work?",
      "Which parcels currently have open disputes?",
    ];
  }

  const base = [
    "Portal ka complete summary batao (orders, COD, leaks, net profit)",
    "Order ZL-10443 ki complete details aur variance batao",
    "Top open discrepancies aur high-severity leaks kaunse hain?",
    "Kaunsa courier sab se zyada RTO aur leak kar raha hai?",
    "Returned (RTO) orders ka total loss kitna hai?",
    "Explain how MarginX calculates expected net remittance & variance",
  ];

  if (route.startsWith("/orders")) {
    return [
      "Delivered, In Transit aur Returned orders ka breakdown batao",
      "Order ZL-10443 ki complete details batao",
      "Sab se zyada COD amount wale top 5 orders dikhao",
      "Karachi ke kitne orders hain aur unka status kya hai?",
    ];
  }
  if (route.startsWith("/discrepancies") || route.startsWith("/reconciliation")) {
    return [
      "Open discrepancies aur unka total PKR variance batao",
      "Weight disputes aur overcharged fees ka breakdown do",
      "Missing settlements kaunse orders par aaye hain?",
      "Dispute raise aur recover karne ka workflow explain karo",
    ];
  }
  if (route.startsWith("/profit") || route.startsWith("/expenses")) {
    return [
      "Net profit, margin % aur category-wise expenses batao",
      "Kaunsa SKU sab se zyada profitable hai aur kaunsa loss me hai?",
      "City-wise aur courier-wise net margin compare karo",
      "RTO aur courier deductions profit par kitna impact daal rahe hain?",
    ];
  }
  return base;
}
