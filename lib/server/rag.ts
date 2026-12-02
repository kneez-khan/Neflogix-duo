import type { PortalContextPayload } from "@/lib/chat/types";
import type { AuthUser } from "./security";
import { sanitizePromptInput } from "./validation";

export interface RagDocument {
  id: string;
  module: string;
  title: string;
  content: string;
  alwaysInclude?: boolean;
}

const PORTAL_DOMAIN_KEYWORDS = new Set([
  "order", "orders", "cod", "cogs", "sku", "product", "customer", "city", "karachi", "lahore", "islamabad",
  "courier", "couriers", "swiftex", "swx", "indus", "idx", "metro", "mtp", "rate", "weight", "slab",
  "settlement", "settlements", "batch", "bat", "remittance", "payout", "deduction", "tax",
  "discrepancy", "discrepancies", "variance", "leak", "leaks", "missing", "short", "overcharged", "duplicate",
  "dispute", "disputes", "claim", "recover", "recovered", "writeoff", "write-off", "sla", "tolerance",
  "return", "returns", "rto", "damage", "expense", "expenses", "packaging", "profit", "margin", "net",
  "scanproof", "scan", "qr", "parcel", "parcels", "proof", "gallery", "handover", "warehouse", "delivery",
  "audit", "team", "role", "admin", "finance", "ops", "viewer", "integration", "webhook", "shopify", "woo",
  "portal", "marginx", "dashboard", "summary", "kpi", "kpis", "report", "reports", "tracking", "status",
  "pkr", "rs", "rupees", "account", "business", "batao", "dikhao", "hisab", "nuqsan", "munafa", "kitna", "kaunsa",
  "total", "top", "worst", "best", "pending", "delivered", "cancelled", "reconcile", "reconciliation", "hello", "hi", "salam",
]);

const OFF_TOPIC_PATTERNS = [
  /\b(weather|temperature forecast|cricket score|football score|recipe|cook|biryani recipe|joke|poem|shayari|story|essay)\b/i,
  /\b(capital of|president of|prime minister of|who won the world cup|bitcoin price|stock price|elon musk|chatgpt)\b/i,
  /\b(write a (python|java|c\+\+|javascript|html|css|sql) (program|code|script)|solve this integral|quantum physics|photosynthesis)\b/i,
];

/** Fast guard for clearly non-portal / off-topic questions. */
export function isOffTopicPortalQuery(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  if (/\b(zl-\d+|bat-\d+|swx|idx|mtp|trk[-_]?\w+|sku[-_]?\w+)\b/i.test(q)) return false;
  const tokens = q.split(/[^a-z0-9-]+/).filter(Boolean);
  if (tokens.some(t => PORTAL_DOMAIN_KEYWORDS.has(t))) return false;
  return OFF_TOPIC_PATTERNS.some(rx => rx.test(q));
}

export function buildOffTopicRefusal(query: string): string {
  const romanUrdu = /\b(kya|hai|hain|batao|bata|karo|kaise|kyun|mujhe|aap|tum|chahiye|nahi)\b/i.test(query);
  if (romanUrdu) {
    return "Maaf kijiye, main **sirf MarginX Portal ke live data** (Orders, Couriers, Settlements, Discrepancies, Returns, Expenses, Margins aur ScanProof) ke baray mein jawab deta hoon. Portal se mutalliq koi bhi sawal poochein!";
  }
  return "I only answer questions grounded in your **MarginX Portal data** (Orders, Couriers, Settlements, Discrepancies, Returns, Expenses, Margins, and ScanProof). Please ask a question about your portal records or workflows.";
}

const PORTAL_RULE_DOCS: RagDocument[] = [
  {
    id: "rules:core",
    module: "rules",
    title: "MarginX Business Rules & Formulas",
    alwaysInclude: true,
    content: [
      "Currency: PKR (business configurable).",
      "Billable Weight (BR-07): ceil(max(actualKg, volumetricKg) / weightSlabKg) * weightSlabKg.",
      "Expected Courier Charges: Delivered = Delivery Fee + COD Fee + Tax; Returned (RTO) = Delivery Fee + Return Fee + Tax (Expected Collection = 0).",
      "Expected Net Remittance: Delivered = COD - (DF + CF + TAX); Returned = -(DF + RF + TAX).",
      "Variance = Actual Net Remittance - Expected Net Remittance (negative = margin leak). Within tolerance (default PKR 5, BR-05) auto-matches.",
      "Missing Settlement (BR-06): Delivered order with no settlement line after SLA days.",
      "Write-offs (BR-09): Finance approves up to writeOffLimit; higher amounts require Admin approval.",
    ].join(" "),
  },
  {
    id: "rules:workflows",
    module: "workflows",
    title: "Portal Modules & Workflows",
    content: [
      "Modules: Overview Dashboard, Orders (/orders), Couriers & Rate Cards (/couriers), Settlements & CSV Import (/settlements), Reconciliation (/reconciliation), Discrepancies & Disputes (/discrepancies), Returns/RTO (/returns), Expenses (/expenses), True Net Margin (/profit), Reports (/reports), Team & Roles (/team), Audit Log (/audit), Settings (/settings), ScanProof QR Custody (/scanproof), Website Integrations (/integrations), and Platform Super Admin (/platform).",
      "ScanProof links QR packing labels -> packing media -> courier handover scan -> delivery proof -> automatic dispute evidence.",
    ].join(" "),
  },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter(t => t.length >= 2);
}

/**
 * Splits filtered portal telemetry into searchable RAG documents and retrieves
 * the highest-scoring chunks for the user's query while keeping global KPIs intact.
 */
export function retrievePortalRagContext(
  query: string,
  user: AuthUser,
  ctx: PortalContextPayload | null
): { docs: RagDocument[]; totalIndexed: number } {
  const docs: RagDocument[] = [...PORTAL_RULE_DOCS];

  if (ctx) {
    docs.push({
      id: "portal:navigation",
      module: "portal",
      title: `Active View & Period (${ctx.dateRangeLabel})`,
      alwaysInclude: true,
      content: JSON.stringify({
        user: { name: user.name, role: user.role },
        currentRoute: ctx.currentRoute,
        dateRangeLabel: ctx.dateRangeLabel,
        business: ctx.business ?? null,
      }),
    });

    if (ctx.kpis) {
      docs.push({
        id: "portal:kpis",
        module: "dashboard",
        title: "Portal KPI Summary",
        alwaysInclude: true,
        content: JSON.stringify(ctx.kpis),
      });
    }

    if (Array.isArray(ctx.couriers)) {
      for (const c of ctx.couriers) {
        const code = String(c.code ?? c.id ?? "courier");
        docs.push({
          id: `courier:${code}`,
          module: "couriers",
          title: `Courier ${String(c.name ?? code)} (${code})`,
          content: JSON.stringify(c),
        });
      }
    }

    if (Array.isArray(ctx.ordersIndex) && ctx.ordersIndex.length > 0) {
      docs.push({
        id: "orders:index",
        module: "orders",
        title: `Orders Index (${ctx.ordersIndex.length} orders in range)`,
        alwaysInclude: true,
        content: ctx.ordersIndex.join("\n"),
      });
    }

    if (Array.isArray(ctx.matchedOrders)) {
      for (const o of ctx.matchedOrders) {
        const no = String(o.orderNo ?? "order");
        docs.push({
          id: `order:${no}`,
          module: "orders",
          title: `Order ${no} (${String(o.tracking ?? "")})`,
          content: JSON.stringify(o),
        });
      }
    }

    if (Array.isArray(ctx.discrepanciesIndex) && ctx.discrepanciesIndex.length > 0) {
      docs.push({
        id: "discrepancies:index",
        module: "discrepancies",
        title: `Discrepancies Index (${ctx.discrepanciesIndex.length} records)`,
        alwaysInclude: true,
        content: ctx.discrepanciesIndex.join("\n"),
      });
    }

    if (Array.isArray(ctx.matchedDiscrepancies)) {
      for (const d of ctx.matchedDiscrepancies) {
        const ref = String(d.orderNo ?? d.id ?? "disc");
        docs.push({
          id: `discrepancy:${ref}`,
          module: "discrepancies",
          title: `Discrepancy ${ref} (${String(d.type ?? "")})`,
          content: JSON.stringify(d),
        });
      }
    }

    if (Array.isArray(ctx.settlementsSummary)) {
      docs.push({
        id: "settlements:summary",
        module: "settlements",
        title: `Settlement Batches (${ctx.settlementsSummary.length})`,
        alwaysInclude: true,
        content: JSON.stringify(ctx.settlementsSummary),
      });
    }

    if (Array.isArray(ctx.matchedSettlementDetails)) {
      for (const s of ctx.matchedSettlementDetails) {
        docs.push({
          id: `settlement:${String(s.ref ?? s.id ?? "batch")}`,
          module: "settlements",
          title: `Settlement Batch Detail ${String(s.ref ?? "")}`,
          content: JSON.stringify(s),
        });
      }
    }

    if (ctx.returnsSummary) {
      docs.push({
        id: "returns:summary",
        module: "returns",
        title: "Returns & RTO Summary",
        content: JSON.stringify(ctx.returnsSummary),
      });
    }

    if (ctx.expensesSummary) {
      docs.push({
        id: "expenses:summary",
        module: "expenses",
        title: "Expenses Breakdown",
        content: JSON.stringify(ctx.expensesSummary),
      });
    }

    if (ctx.marginReport) {
      docs.push({
        id: "profit:margin",
        module: "profit",
        title: "True Net Margin Report",
        content: JSON.stringify(ctx.marginReport),
      });
    }

    if (ctx.scanProofSummary) {
      docs.push({
        id: "scanproof:summary",
        module: "scanproof",
        title: "ScanProof Parcels & Custody",
        alwaysInclude: user.role === "warehouse" || user.role === "courier",
        content: JSON.stringify(ctx.scanProofSummary),
      });
    }

    if (Array.isArray(ctx.recentAudit) && ctx.recentAudit.length > 0) {
      docs.push({
        id: "audit:recent",
        module: "audit",
        title: "Recent Audit Events",
        content: JSON.stringify(ctx.recentAudit),
      });
    }
  }

  const qLower = query.toLowerCase();
  const qTokens = tokenize(query);

  const scored = docs.map(doc => {
    let score = doc.alwaysInclude ? 10 : 0;
    const hay = `${doc.id} ${doc.module} ${doc.title} ${doc.content}`.toLowerCase();

    for (const token of qTokens) {
      if (doc.id.toLowerCase().includes(token) || doc.title.toLowerCase().includes(token)) {
        score += 12;
      } else if (hay.includes(token)) {
        score += 3;
      }
    }

    // Exact tracking/order match inside dense text
    const exactMatch = qLower.match(/\b(zl-\d+|bat-\d+|swx|idx|mtp)\b/g);
    if (exactMatch?.some(m => hay.includes(m))) score += 25;

    return { doc, score };
  });

  scored.sort((a, b) => b.score - a.score);

  // Keep top retrieved chunks within a compact token budget (~100 KB max)
  const selected: RagDocument[] = [];
  let bytes = 0;
  for (const item of scored) {
    if (selected.length >= 28 && !item.doc.alwaysInclude) continue;
    const sanitized = sanitizePromptInput(item.doc.content, 24_000);
    if (bytes + sanitized.length > 110_000 && !item.doc.alwaysInclude) continue;
    selected.push({ ...item.doc, content: sanitized });
    bytes += sanitized.length;
  }

  return { docs: selected, totalIndexed: docs.length };
}
