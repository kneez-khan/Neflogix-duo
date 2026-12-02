/**
 * In-browser MOCK API server. Emulates the planned /api/v1 contract from ARCHITECTURE.md §5,
 * including server-side role checks and the uniform error envelope, so the frontend
 * middleware can be exercised before the real backend exists.
 * State lives in memory and resets on page reload. Data is DEMONSTRATION data.
 */
import { reconcile, expectedCharges, r2 } from "../finance";
import type { AuditCategory, AuditEntry, AuditOutcome, NotificationCategory, Priority, Courier, DiscrepancyStatus, Expense, ExpenseCategory, Notification, Order, OrderStatus, ReconResult, Role, SettlementBatch, SettlementLine, User } from "../types";
import { business as seedBusiness, buildDataset, couriers as seedCouriers, DEMO_PASSWORD, DEMO_TODAY } from "./data";
import { handleScanProof, onOrdersCreated, type SpResponse } from "../scanproof/server";

export interface MockResponse { status: number; body: unknown; headers?: Record<string, string>; audit?: SpResponse["audit"] }

const REG_USERS_KEY = "mlg_reg_users_v1";
type StoredRegUser = { user: User; password: string; businessName?: string };
function readRegUsers(): StoredRegUser[] {
  try {
    const raw = localStorage.getItem(REG_USERS_KEY);
    return raw ? (JSON.parse(raw) as StoredRegUser[]) : [];
  } catch {
    return [];
  }
}
function saveRegUsers(list: StoredRegUser[]) {
  try {
    localStorage.setItem(REG_USERS_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

const ds = buildDataset();
const regUsers = readRegUsers();
const mergedUsers: User[] = [...ds.users];
for (const r of regUsers) {
  if (!mergedUsers.some(u => u.id === r.user.id || u.email.toLowerCase() === r.user.email.toLowerCase())) {
    mergedUsers.push(r.user);
  }
}
const db = {
  business: { ...seedBusiness },
  couriers: structuredClone(seedCouriers) as Courier[],
  orders: ds.orders as Order[],
  batches: ds.batches as SettlementBatch[],
  expenses: ds.expenses as Expense[],
  users: mergedUsers,
  results: [] as ReconResult[],
  lastRunAt: "",
  readNotifications: new Set<string>(),
  sessions: new Map<string, { userId: string; exp: number }>(),
};

function runRecon() {
  const prev = new Map(db.results.map(r => [r.id, r]));
  db.results = reconcile(db.orders, db.couriers, db.batches, { tolerance: db.business.tolerance, slaDays: db.business.slaDays, today: DEMO_TODAY })
    .map(r => { const p = prev.get(r.id); return p ? { ...r, status: p.status, notes: p.notes, claimAmount: p.claimAmount, recoveredAmount: p.recoveredAmount } : r; });
  for (const b of db.batches) {
    const rs = db.results.filter(r => r.batchRef === b.ref);
    b.expected = r2(rs.reduce((s, r) => s + r.expectedNet, 0));
    const open = rs.filter(r => !["MATCHED"].includes(r.type) && !["Accepted", "Recovered", "Written off"].includes(r.status)).length;
    b.status = open === 0 ? "Reconciled" : open > 2 ? "Under review" : "Partially matched";
  }
  db.lastRunAt = new Date().toISOString();
}
runRecon();
// Seed some workflow history so the discrepancy screen shows every status.
(() => {
  const ex = db.results.filter(r => !["MATCHED", "PENDING"].includes(r.type));
  const set = (i: number, s: DiscrepancyStatus, note: string, by = "Nadia Farooq") => { const r = ex[i]; if (!r) return; r.status = s; r.notes.push({ at: "2026-11-24T10:15:00Z", by, text: note }); if (s === "Disputed" || s === "Recovered") r.claimAmount = Math.abs(r.variance); if (s === "Recovered") r.recoveredAmount = Math.abs(r.variance); };
  set(0, "Disputed", "Raised with courier finance desk, ticket #4471.");
  set(1, "Under review", "Checking weight slip photos.", "Tariq Mehmood");
  set(2, "Recovered", "Credited in next settlement batch.");
  set(3, "Accepted", "Agreed fuel surcharge for November.");
  set(5, "Written off", "Courier rejected claim; below materiality.", "Ahmed Raza");
  runRecon();
})();

// ---------- helpers ----------
const ok = (body: unknown, status = 200): MockResponse => ({ status, body });
const err = (status: number, code: string, message: string, fields?: Record<string, string>): MockResponse =>
  ({ status, body: { error: { code, message, fields, requestId: `req_${Math.random().toString(36).slice(2, 10)}` } } });
const inRange = (d: string, q: URLSearchParams) => (!q.get("from") || d >= q.get("from")!) && (!q.get("to") || d <= q.get("to")!);
const courierOf = (id: string) => db.couriers.find(c => c.id === id)!;

function auth(token?: string): User | MockResponse {
  if (!token) return err(401, "UNAUTHENTICATED", "Sign in to continue.");
  // Token format "demo.<userId>.<expiryMs>.<nonce>" or "srv.<userId>.<expiryMs>.<sig>"
  const [kind, userId, exp] = token.split(".");
  const u = db.users.find(x => x.id === userId);
  if ((kind !== "demo" && kind !== "srv") || !u || db.sessions.has(token) || Number(exp) < Date.now() || u.status !== "Active")
    return err(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
  return u;
}
const allow = (u: User, roles: Role[]) => roles.includes(u.role) || u.role === "superadmin" ? null : err(403, "FORBIDDEN", "Your role does not have permission for this action.");

function orderView(o: Order) {
  const c = courierOf(o.courierId);
  const r = db.results.find(x => x.orderId === o.id && x.type !== "DUPLICATE_SETTLEMENT");
  return { ...o, courierName: c.name, charges: o.status === "Delivered" || o.status === "Returned" ? expectedCharges(o, c.rate) : null, recon: r ?? null };
}

function marginReport(q: URLSearchParams) {
  const orders = db.orders.filter(o => inRange(o.date, q));
  const delivered = orders.filter(o => o.status === "Delivered");
  const returned = orders.filter(o => o.status === "Returned");
  const expenses = db.expenses.filter(e => inRange(e.date, q));
  const gross = r2(delivered.reduce((s, o) => s + o.cod, 0));
  const productCost = r2(delivered.reduce((s, o) => s + o.cogs, 0));
  const delivery = r2(delivered.reduce((s, o) => s + expectedCharges(o, courierOf(o.courierId).rate).total, 0));
  const returns = r2(returned.reduce((s, o) => s + expectedCharges(o, courierOf(o.courierId).rate).total, 0));
  const cat = (c: ExpenseCategory) => r2(expenses.filter(e => e.category === c).reduce((s, e) => s + e.amount, 0));
  const packaging = cat("Packaging");
  const damage = cat("Damage write-off");
  const other = r2(cat("Warehouse") + cat("Marketing") + cat("Software") + cat("Other"));
  const ids = new Set(orders.map(o => o.id));
  const leaks = r2(db.results.filter(r => r.orderId && ids.has(r.orderId) && r.variance < 0 && !["MATCHED", "PENDING"].includes(r.type) && r.status !== "Recovered" && r.status !== "Accepted")
    .reduce((s, r) => s + Math.abs(r.variance), 0));
  const net = r2(gross - productCost - delivery - returns - packaging - damage - other - leaks);
  const group = (key: (o: Order) => string) => {
    const m = new Map<string, { key: string; orders: number; revenue: number; cogs: number; courier: number; returnLoss: number; margin: number }>();
    for (const o of orders) {
      if (o.status !== "Delivered" && o.status !== "Returned") continue;
      const g = m.get(key(o)) ?? { key: key(o), orders: 0, revenue: 0, cogs: 0, courier: 0, returnLoss: 0, margin: 0 };
      const ch = expectedCharges(o, courierOf(o.courierId).rate).total;
      g.orders++;
      if (o.status === "Delivered") { g.revenue += o.cod; g.cogs += o.cogs; g.courier += ch; } else g.returnLoss += ch;
      m.set(g.key, g);
    }
    return [...m.values()].map(g => ({ ...g, revenue: r2(g.revenue), cogs: r2(g.cogs), courier: r2(g.courier), returnLoss: r2(g.returnLoss), margin: r2(g.revenue - g.cogs - g.courier - g.returnLoss) }))
      .sort((a, b) => b.margin - a.margin);
  };
  return {
    gross, productCost, delivery, returns, packaging, damage, other, leaks, net,
    marginPct: gross ? r2(net / gross * 100) : 0,
    bySku: group(o => o.product), byCourier: group(o => courierOf(o.courierId).name), byCity: group(o => o.city),
  };
}

function dashboard(q: URLSearchParams) {
  const orders = db.orders.filter(o => inRange(o.date, q));
  const ids = new Set(orders.map(o => o.id));
  const res = db.results.filter(r => r.orderId && ids.has(r.orderId));
  const settled = res.filter(r => r.actualNet !== null && r.type !== "DUPLICATE_SETTLEMENT");
  const count = (s: string) => orders.filter(o => o.status === s).length;
  const delivered = orders.filter(o => o.status === "Delivered");
  const m = marginReport(q);
  const expectedCod = r2(delivered.reduce((s, o) => s + o.cod, 0));
  const receivedCod = r2(settled.reduce((s, r) => { const l = db.batches.flatMap(b => b.lines).find(x => x.tracking === r.tracking); return s + (l?.collected ?? 0); }, 0));
  const deductions = r2(db.batches.flatMap(b => b.lines).filter(l => ids.has(l.orderId)).reduce((s, l) => s + l.deliveryFee + l.codFee + l.rtoFee + l.tax + Math.max(0, l.otherDeduction), 0));
  // weekly series
  const weeks: { label: string; expected: number; received: number }[] = [];
  for (let w = 11; w >= 0; w--) {
    const end = new Date(Date.parse(DEMO_TODAY) - w * 7 * 86_400_000); const start = new Date(end.getTime() - 6 * 86_400_000);
    const s = start.toISOString().slice(0, 10), e = end.toISOString().slice(0, 10);
    if (q.get("from") && e < q.get("from")!) continue;
    const wr = db.results.filter(r => { const o = db.orders.find(x => x.id === r.orderId); return o && o.date >= s && o.date <= e && o.status === "Delivered"; });
    weeks.push({ label: e.slice(5), expected: r2(wr.reduce((a, r) => a + r.expectedNet, 0)), received: r2(wr.reduce((a, r) => a + (r.actualNet ?? 0), 0)) });
  }
  const courierPerf = db.couriers.map(c => {
    const co = orders.filter(o => o.courierId === c.id && (o.status === "Delivered" || o.status === "Returned"));
    const cr = res.filter(r => r.courierId === c.id && !["MATCHED", "PENDING"].includes(r.type));
    return { id: c.id, name: c.name, shipments: co.length, rtoPct: co.length ? r2(co.filter(o => o.status === "Returned").length / co.length * 100) : 0,
      leak: r2(cr.filter(r => r.variance < 0).reduce((s, r) => s + Math.abs(r.variance), 0)), exceptions: cr.length };
  });
  const types = ["MATCHED", "PENDING", "MISSING_SETTLEMENT", "SHORT_REMITTANCE", "EXCESS_REMITTANCE", "OVERCHARGED_FEE", "WEIGHT_DISPUTE", "UNEXPLAINED_DEDUCTION", "DUPLICATE_SETTLEMENT", "STATUS_MISMATCH"];
  return {
    kpis: {
      totalOrders: orders.length, delivered: count("Delivered"), pending: count("Pending") + count("In Transit"), returned: count("Returned"),
      expectedCod, receivedCod, deductions, expenses: r2(m.packaging + m.damage + m.other), netProfit: m.net, marginPct: m.marginPct,
    },
    statusBreakdown: ["Delivered", "In Transit", "Pending", "Returned", "Cancelled"].map(s => ({ label: s, value: count(s) })),
    weekly: weeks, courierPerf,
    recon: types.map(t => ({ type: t, count: res.filter(r => r.type === t).length })).filter(x => x.count > 0),
    recent: db.batches.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map(b => ({ id: b.id, ref: b.ref, courier: courierOf(b.courierId).name, date: b.date, received: b.received, status: b.status })),
    highlights: res.filter(r => !["MATCHED", "PENDING"].includes(r.type) && ["Open", "Under review"].includes(r.status)).sort((a, b) => a.variance - b.variance).slice(0, 5)
      .map(r => ({ ...r, orderNo: db.orders.find(o => o.id === r.orderId)?.orderNo ?? r.tracking })),
    lastRunAt: db.lastRunAt,
  };
}

// ---------- Notifications (priority-based alert feed) ----------
// Persisted in this browser (demo) so alerts survive reloads; newest first.
const NOTIF_KEY = "mlg_notifs_v2";
const notifs: Notification[] = (() => { try { const raw = localStorage.getItem(NOTIF_KEY); return raw ? JSON.parse(raw) as Notification[] : []; } catch { return []; } })();
const saveNotifs = () => { try { localStorage.setItem(NOTIF_KEY, JSON.stringify(notifs.slice(0, 200))); } catch { /* storage unavailable */ } };
const SEV_OF: Record<Priority, Notification["severity"]> = { Critical: "High", High: "High", Medium: "Medium", Low: "Low" };

export function pushNotif(n: { title: string; body: string; priority: Priority; category: NotificationCategory; href: string; at?: string; read?: boolean }) {
  notifs.unshift({ id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, at: n.at ?? new Date().toISOString(), read: n.read ?? false, severity: SEV_OF[n.priority], ...n });
  saveNotifs();
}

if (!notifs.length) (() => {
  // Seed (DEMONSTRATION data): derived from open reconciliation exceptions plus operational events.
  const open = db.results.filter(r => r.status === "Open" && !["MATCHED", "PENDING"].includes(r.type));
  const ord = (id?: string | null) => db.orders.find(o => o.id === id)?.orderNo;
  const seed: Parameters<typeof pushNotif>[0][] = [];
  const dup = open.find(r => r.type === "DUPLICATE_SETTLEMENT");
  if (dup) seed.push({ priority: "Critical", category: "Discrepancy", title: "Duplicate settlement charge", body: `${ord(dup.orderId) ?? dup.tracking} was charged twice · ${pkrS(Math.abs(dup.variance))} at risk`, href: `/discrepancies?id=${dup.id}`, at: "2026-11-30T16:42:00+05:00" });
  open.filter(r => r.type === "MISSING_SETTLEMENT").slice(0, 2).forEach((r, i) => seed.push({ priority: "High", category: "Settlement", title: "Settlement overdue", body: `${ord(r.orderId) ?? r.tracking} delivered but not remitted after the SLA · ${pkrS(Math.abs(r.variance))}`, href: `/discrepancies?id=${r.id}`, at: `2026-11-30T1${4 - i}:10:00+05:00` }));
  seed.push({ priority: "High", category: "Security", title: "Repeated failed sign-ins", body: "3 failed attempts for admin@demo.pk from 182.185.20.7 in 10 minutes", href: "/audit", at: "2026-11-30T09:05:00+05:00" });
  open.filter(r => r.type === "WEIGHT_DISPUTE").slice(0, 2).forEach((r, i) => seed.push({ priority: "Medium", category: "Discrepancy", title: "Weight billing variance", body: `${ord(r.orderId) ?? r.tracking} · ${r.explanation}`, href: `/discrepancies?id=${r.id}`, at: `2026-11-29T1${7 - i}:30:00+05:00`, read: i === 1 }));
  seed.push({ priority: "Medium", category: "Reconciliation", title: "Reconciliation finished with exceptions", body: `${open.length} open exceptions need review for November 2026`, href: "/reconciliation", at: "2026-11-29T09:14:30+05:00", read: true });
  seed.push({ priority: "Low", category: "Settlement", title: "Settlement batch received", body: "IDX-STL-2026118 · 61 lines imported by Tariq Mehmood", href: "/settlements", at: "2026-11-29T09:12:40+05:00", read: true });
  seed.push({ priority: "Low", category: "Team", title: "Invitation pending", body: "faisal@demo.pk has not accepted the invite yet", href: "/team", at: "2026-11-27T11:00:00+05:00", read: true });
  seed.reverse().forEach(pushNotif);
})();

function pkrS(n: number) { return `PKR ${n.toLocaleString("en-PK", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`; }
function notifications(): Notification[] { return notifs; }

// ---------- Integration Hub bridge ----------
/**
 * Orders imported from connected websites live on the server (/api/v1/integrations). They enter
 * this order engine through the same Order shape, so Orders, Dashboard, Reconciliation and Reports
 * use them like any other order. Financial rules:
 *  - status is only Pending / In Transit / Cancelled (the server never sends Delivered/Returned);
 *    delivery and COD receipt come only from courier settlements via reconciliation;
 *  - cod = amount to collect (0 for prepaid); total/shipping/discount are kept as reference only;
 *  - cogs is NOT derived from selling price: 0 with costKnown=false until a cost is provided;
 *  - orders whose courier can't be matched to a configured courier are held back (they couldn't be
 *    reconciled) and reported, never guessed.
 */
interface HubOrder { id: string; integrationId: string; integrationName: string; platform: string; externalOrderId: string; orderNumber: string; orderDate: string; status: string; externalStatus: string | null;
  paymentMethod: string | null; paymentStatus: string | null; currency: string; codAmount: number; total: number; discount: number; shipping: number; customerName: string | null; customerPhone: string | null;
  city: string | null; address: string | null; courier: string | null; tracking: string | null; items: { sku?: string | null; name: string; quantity: number; unit_price: number }[]; version: number; updatedAt: string }
const hubBridge = { lastPull: 0, since: "", unmatched: new Map<string, string>(), inflight: null as Promise<void> | null };
export function hubBridgeStats() { return { unmatchedCourier: [...hubBridge.unmatched.entries()].map(([id, courier]) => ({ externalOrderId: id, courier })), lastPull: hubBridge.lastPull ? new Date(hubBridge.lastPull).toISOString() : null }; }
const resolveCourier = (name: string | null) => {
  if (!name) return undefined; const n = name.trim().toLowerCase();
  return db.couriers.find(c => c.code.toLowerCase() === n || c.name.toLowerCase() === n || n.startsWith(c.name.toLowerCase().split(" ")[0]));
};
export function mergeHubOrders(rows: HubOrder[]): number {
  let changed = 0;
  for (const h of rows) {
    const id = `x_${h.id}`; const c = resolveCourier(h.courier);
    if (!c) { hubBridge.unmatched.set(`${h.integrationName} ${h.externalOrderId}`, h.courier ?? "(none)"); continue; }
    hubBridge.unmatched.delete(`${h.integrationName} ${h.externalOrderId}`);
    const status: OrderStatus = h.status === "Cancelled" ? "Cancelled" : h.status === "In Transit" ? "In Transit" : "Pending"; // never Delivered/Returned from a website
    const qty = h.items.reduce((s, i) => s + i.quantity, 0) || 1;
    const clash = db.orders.some(o => o.orderNo === h.orderNumber && o.id !== id);
    const next: Order = {
      id, orderNo: clash ? `${h.orderNumber} · ${h.integrationName}` : h.orderNumber, date: h.orderDate.slice(0, 10),
      customer: h.customerName ?? "—", phone: h.customerPhone ?? "—", city: h.city ?? "—", address: h.address ?? "—",
      sku: h.items[0]?.sku ?? "—", product: h.items.length > 1 ? `${h.items[0].name} +${h.items.length - 1} more` : h.items[0]?.name ?? "—", qty,
      cod: h.codAmount, cogs: 0, weightKg: 0, courierId: c.id, tracking: h.tracking ?? "", status,
      source: { integrationId: h.integrationId, integrationName: h.integrationName, platform: h.platform, externalOrderId: h.externalOrderId, externalStatus: h.externalStatus,
        paymentMethod: h.paymentMethod, paymentStatus: h.paymentStatus, currency: h.currency, total: h.total, shipping: h.shipping, discount: h.discount, version: h.version, costKnown: false },
    };
    const i = db.orders.findIndex(o => o.id === id);
    if (i < 0) { db.orders.push(next); changed++; }
    else if (db.orders[i].source?.version !== h.version) {
      // Keep a status the settlement evidence already established; a website can't override it.
      const prev = db.orders[i]; db.orders[i] = { ...next, status: prev.status === "Delivered" || prev.status === "Returned" ? prev.status : next.status, deliveredAt: prev.deliveredAt, returnedAt: prev.returnedAt }; changed++;
    }
  }
  return changed;
}
async function pullHubOrders(token?: string) {
  if (typeof window === "undefined" || !token || Date.now() - hubBridge.lastPull < 15_000) return;
  if (hubBridge.inflight) return hubBridge.inflight;
  hubBridge.inflight = (async () => {
    try {
      const res = await fetch(`/api/v1/integrations/hub/orders?limit=5000${hubBridge.since ? `&since=${encodeURIComponent(hubBridge.since)}` : ""}`, { headers: { Authorization: `Bearer ${token}` }, credentials: "include", cache: "no-store" });
      if (!res.ok) return; // not signed in to the server / no permission: imported orders just aren't merged
      const rows = await res.json() as HubOrder[];
      if (rows.length) hubBridge.since = rows[rows.length - 1].updatedAt; // server returns ascending by updated_at
      if (mergeHubOrders(rows)) runRecon();
      hubBridge.lastPull = Date.now();
    } catch { /* server unreachable: keep existing data */ } finally { hubBridge.inflight = null; }
  })();
  return hubBridge.inflight;
}
const ORDER_PATHS = ["/orders", "/dashboard", "/reconciliations", "/discrepancies", "/returns", "/reports", "/couriers", "/settlements"];

// ---------- router ----------
/** ScanProof needs async storage (IndexedDB) and crypto, so it is dispatched separately. */
async function routeAsync(method: string, url: string, body: any, token?: string): Promise<MockResponse> {
  const u = new URL(url, "http://mock"); const path = u.pathname.replace(/^\/api\/v1/, "");
  if (path.startsWith("/scanproof")) {
    const me = auth(token); if ("status" in me && "body" in me) return me as MockResponse;
    try { return await handleScanProof(db, me as User, method, path, u.searchParams, body); }
    catch (e) { console.error("[scanproof]", e); return err(500, "INTERNAL", "Unexpected error"); }
  }
  if (method === "GET" && ORDER_PATHS.some(p => path === p || path.startsWith(p + "/"))) {
    const me = auth(token); if (!("status" in me && "body" in me) && !["warehouse", "courier"].includes((me as User).role)) await pullHubOrders(token);
  }
  const res = route(method, url, body, token);
  // Order Management integration: auto-issue ScanProof QR codes for newly imported eligible orders.
  if (method === "POST" && (path === "/orders/import" || path === "/orders") && res.status === 201) {
    const ids: string[] = (res.body as any)?.created ?? [];
    const me = auth(token) as User;
    try { (res.body as any).qrGenerated = await onOrdersCreated(db, db.orders.filter(o => ids.includes(o.id)), me); } catch { (res.body as any).qrGenerated = 0; }
  }
  return res;
}

function route(method: string, url: string, body: any, token?: string): MockResponse {
  const u = new URL(url, "http://mock"); const path = u.pathname.replace(/^\/api\/v1/, ""); const q = u.searchParams;
  const seg = path.split("/").filter(Boolean);

  // Self sign-up: the new person is Admin of their own workspace (never a role in someone else's).
  if (method === "POST" && path === "/auth/signup") {
    const email = String(body?.email ?? "").trim().toLowerCase();
    const name = String(body?.name ?? "").trim();
    const password = String(body?.password ?? "");
    const role: Role = "admin";
    const businessName = String(body?.businessName ?? "").trim();
    if (businessName.length < 2) return err(400, "VALIDATION_ERROR", "Enter your business or store name.", { businessName: "Required (2+ characters)." });
    if (!name || name.length < 2) return err(400, "VALIDATION_ERROR", "Full name is required.", { name: "Enter at least 2 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err(400, "VALIDATION_ERROR", "Enter a valid email.", { email: "Invalid email format." });
    if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
      return err(400, "VALIDATION_ERROR", "Password is too weak.", { password: "8+ characters with upper, lower, and a number." });
    }
    if (db.users.some(x => x.email.toLowerCase() === email)) {
      return err(409, "CONFLICT", "An account with this email already exists.", { email: "Already registered." });
    }
    const newId = String(body?.id ?? "").trim() || `usr_${Date.now().toString(36)}`;
    const nu: User = { id: newId, name, email, role, status: "Active", lastActive: new Date().toISOString().slice(0, 10) };
    db.users.push(nu);
    const list = readRegUsers();
    list.push({ user: nu, password, businessName });
    saveRegUsers(list);
    const ttl = body?.remember ? 8 * 3600_000 : 2 * 3600_000;
    const tok = `demo.${nu.id}.${Date.now() + ttl}.${Math.random().toString(36).slice(2)}`;
    return ok({ token: tok, expiresAt: Date.now() + ttl, user: { id: nu.id, name: nu.name, email: nu.email, role: nu.role }, business: { id: db.business.id, name: businessName } }, 201);
  }
  if (method === "POST" && path === "/auth/login") {
    const email = String(body?.email ?? "").trim().toLowerCase();
    const user = db.users.find(x => x.email.toLowerCase() === email);
    const reg = readRegUsers().find(r => r.user.email.toLowerCase() === email);
    const expectedPw = reg?.password ?? DEMO_PASSWORD;
    if (!user || body?.password !== expectedPw || user.status !== "Active") return err(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    const ttl = body?.remember ? 8 * 3600_000 : 2 * 3600_000;
    const tok = `demo.${user.id}.${Date.now() + ttl}.${Math.random().toString(36).slice(2)}`;
    return ok({ token: tok, expiresAt: Date.now() + ttl, user: { id: user.id, name: user.name, email: user.email, role: user.role, courierId: user.courierId }, business: { id: db.business.id, name: reg?.businessName || db.business.name } });
  }
  const me = auth(token); if ("status" in me && "body" in me) return me as MockResponse;
  const user = me as User;
  if (method === "POST" && path === "/auth/password") {
    const list = readRegUsers();
    const idx = list.findIndex(r => r.user.id === user.id || r.user.email.toLowerCase() === user.email.toLowerCase());
    // Built-in demo accounts keep their shared demo password (the server refuses to change them too).
    if (idx < 0 && user.email.toLowerCase().endsWith("@demo.pk")) return err(400, "DEMO_ACCOUNT", "Demo accounts have a fixed password and can't be changed.", { current: "This is a shared demo account." });
    // The real server (POST /api/v1/auth/password) is authoritative; when it has already verified the
    // current password, this browser copy is simply brought in line with it.
    if (!body?.serverVerified && body?.current !== (idx >= 0 ? list[idx].password : DEMO_PASSWORD)) return err(400, "INVALID_PASSWORD", "Current password is incorrect.", { current: "Incorrect password." });
    const nextPw = String(body?.next ?? "");
    if (nextPw.length < 8 || nextPw.length > 72 || !/[A-Z]/.test(nextPw) || !/[a-z]/.test(nextPw) || !/[0-9]/.test(nextPw)) return err(400, "VALIDATION_ERROR", "New password is too weak.", { next: "8+ characters with upper- and lower-case letters and a number." });
    if (nextPw === body?.current) return err(400, "VALIDATION_ERROR", "Choose a password you haven't just used.", { next: "Must differ from the current password." });
    if (idx >= 0) { list[idx].password = nextPw; } else { list.push({ user, password: nextPw }); }
    saveRegUsers(list);
    return ok({ updated: true });
  }

  // Warehouse and Courier staff only use ScanProof: the COD/finance APIs are closed to them.
  if ((user.role === "warehouse" || user.role === "courier") && !(path.startsWith("/auth/") || path.startsWith("/notifications") || (method === "GET" && path === "/business")))
    return err(403, "FORBIDDEN", "Your role only has access to MarginX ScanProof.");
  if (method === "POST" && path === "/auth/logout") { db.sessions.set(token!, { userId: user.id, exp: 0 }); /* revoked */ return ok({ ok: true }); }
  if (method === "GET" && path === "/auth/me") return ok({ user });

  if (method === "GET" && path === "/dashboard/summary") return ok(dashboard(q));
  if (method === "GET" && path === "/notifications") return ok(user.role === "warehouse" || user.role === "courier" ? notifications().filter(n => n.category === "ScanProof") : notifications());
  if (method === "POST" && path === "/notifications/read") { const ids: string[] | undefined = body?.ids; notifs.forEach(n => { if (!ids || ids.includes(n.id)) n.read = true; }); saveNotifs(); return ok({ ok: true }); }
  if (method === "POST" && path === "/notifications/test") {
    const p = (["Critical", "High", "Medium", "Low"] as Priority[]).includes(body?.priority) ? body.priority as Priority : "Medium";
    const sample: Record<Priority, [string, string, NotificationCategory, string]> = {
      Critical: ["Duplicate settlement charge", "Test alert · SWX7349921 charged twice · PKR 3,150 at risk", "Discrepancy", "/discrepancies"],
      High: ["Settlement overdue", "Test alert · 4 delivered orders not remitted after the 10-day SLA", "Settlement", "/settlements"],
      Medium: ["Weight billing variance", "Test alert · billed 2.0 kg vs declared 1.2 kg on ZL-10501", "Discrepancy", "/discrepancies"],
      Low: ["Settlement batch received", "Test alert · MTP-STL-2026120 imported, 38 lines", "Settlement", "/settlements"] };
    const [title, b2, category, href] = sample[p]; pushNotif({ priority: p, title, body: b2, category, href }); return ok({ ok: true }, 201);
  }

  // Orders
  if (seg[0] === "orders") {
    if (method === "GET" && seg.length === 1) return ok(db.orders.filter(o => inRange(o.date, q)).map(orderView).sort((a, b) => b.date.localeCompare(a.date)));
    if (method === "GET" && seg[1]) { const o = db.orders.find(x => x.id === seg[1]); return o ? ok(orderView(o)) : err(404, "NOT_FOUND", "Order not found."); }
    if (method === "POST" && seg[1] === "import") {
      const d = allow(user, ["admin", "finance", "ops"]); if (d) return d;
      const rows: any[] = body?.rows ?? []; const rejected: { row: number; reason: string }[] = []; let accepted = 0; const created: Order[] = [];
      rows.forEach((r, i) => {
        if (db.orders.some(o => o.orderNo === r.order_id)) return rejected.push({ row: i + 2, reason: `Duplicate order_id ${r.order_id}` });
        const c = db.couriers.find(c => c.code === String(r.courier).toUpperCase() || c.name === r.courier);
        if (!c) return rejected.push({ row: i + 2, reason: `Unknown courier "${r.courier}"` });
        const cod = Number(r.cod_amount), w = Number(r.weight_kg), cost = Number(r.unit_cost ?? 0) * Number(r.qty ?? 1);
        if (!(cod >= 0) || !(w > 0)) return rejected.push({ row: i + 2, reason: "cod_amount must be ≥ 0 and weight_kg > 0" });
        const no: Order = { id: `o${Date.now()}${i}`, orderNo: r.order_id, date: r.order_date, customer: r.customer ?? "Imported customer", phone: "—", city: r.city, address: "—",
          sku: r.sku, product: r.sku, qty: Number(r.qty ?? 1), cod, cogs: cost, weightKg: w, courierId: c.id, tracking: r.tracking_no, status: r.status };
        db.orders.push(no); created.push(no);
        accepted++;
      });
      return ok({ accepted, rejected, created: created.map(o => o.id) }, 201);
    }
    // Create a single order from the "New order" form.
    if (method === "POST" && seg.length === 1) {
      const d = allow(user, ["admin", "finance", "ops"]); if (d) return d;
      const b = body ?? {}; const s = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max);
      const f: Record<string, string> = {};
      const orderNo = s(b.orderNo, 40).toUpperCase(), tracking = s(b.tracking, 40).toUpperCase();
      const qty = Number(b.qty), cod = Number(b.cod), unitCost = Number(b.unitCost ?? 0), weightKg = Number(b.weightKg);
      const STATUSES: OrderStatus[] = ["Pending", "In Transit", "Delivered", "Returned", "Cancelled"];
      if (!/^[A-Z0-9-]{3,40}$/.test(orderNo)) f.orderNo = "Use 3–40 letters, numbers or dashes.";
      else if (db.orders.some(o => o.orderNo.toUpperCase() === orderNo)) f.orderNo = `Order ${orderNo} already exists.`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s(b.date))) f.date = "Pick the order date.";
      if (s(b.customer).length < 2) f.customer = "Enter the customer's name.";
      if (!/^\+?[\d\s-]{10,16}$/.test(s(b.phone))) f.phone = "Enter a valid phone number, e.g. 0300 1234567.";
      if (!s(b.city)) f.city = "Enter the city.";
      if (s(b.address, 240).length < 5) f.address = "Enter the delivery address.";
      if (!s(b.product)) f.product = "Enter the product name.";
      if (!s(b.sku, 40)) f.sku = "Enter the SKU.";
      if (!(Number.isInteger(qty) && qty >= 1 && qty <= 999)) f.qty = "Quantity must be 1–999.";
      if (!(cod >= 0 && cod <= 10_000_000)) f.cod = "Enter the COD amount (0 for prepaid).";
      if (!(unitCost >= 0)) f.unitCost = "Cost can't be negative.";
      if (!(weightKg > 0 && weightKg <= 100)) f.weightKg = "Weight must be between 0.01 and 100 kg.";
      const c = db.couriers.find(x => x.id === b.courierId); if (!c) f.courierId = "Choose a courier.";
      if (!/^[A-Z0-9-]{6,40}$/.test(tracking)) f.tracking = "Enter the courier tracking number.";
      else if (db.orders.some(o => o.tracking.toUpperCase() === tracking)) f.tracking = "This tracking number is already on another order.";
      const status = STATUSES.includes(b.status) ? b.status as OrderStatus : "Pending";
      if (Object.keys(f).length) return err(422, "VALIDATION", "Please fix the highlighted fields.", f);
      const today = new Date().toISOString().slice(0, 10);
      const o: Order = { id: `o${Date.now()}`, orderNo, date: s(b.date), customer: s(b.customer), phone: s(b.phone, 20), city: s(b.city, 60), address: s(b.address, 240),
        sku: s(b.sku, 40).toUpperCase(), product: s(b.product), qty, cod, cogs: Math.round(unitCost * qty * 100) / 100, weightKg, courierId: c!.id, tracking, status,
        ...(status === "Delivered" ? { deliveredAt: today } : {}), ...(status === "Returned" ? { returnedAt: today } : {}) };
      db.orders.push(o);
      return { status: 201, body: { order: orderView(o), created: [o.id] }, audit: { action: "Created order", target: orderNo, details: `${c!.name} · ${tracking} · COD PKR ${cod.toLocaleString("en-PK")}` } };
    }
  }

  // Couriers
  if (seg[0] === "couriers") {
    if (method === "GET") return ok(db.couriers.map(c => {
      const os = db.orders.filter(o => o.courierId === c.id); const done = os.filter(o => o.status === "Delivered" || o.status === "Returned");
      const rs = db.results.filter(r => r.courierId === c.id);
      const batches = db.batches.filter(b => b.courierId === c.id);
      return { ...c, shipments: os.length, deliveredPct: done.length ? r2(os.filter(o => o.status === "Delivered").length / done.length * 100) : 0,
        rtoPct: done.length ? r2(os.filter(o => o.status === "Returned").length / done.length * 100) : 0,
        openExceptions: rs.filter(r => !["MATCHED", "PENDING"].includes(r.type) && ["Open", "Under review", "Disputed"].includes(r.status)).length,
        pendingAmount: r2(rs.filter(r => r.type === "PENDING" || r.type === "MISSING_SETTLEMENT").reduce((s, r) => s + Math.max(0, r.expectedNet), 0)),
        lastSettlement: batches.map(b => b.date).sort().at(-1) ?? null, batches: batches.length };
    }));
    const d = allow(user, ["admin", "finance"]); if (d) return d;
    const v = body ?? {};
    if (!v.name || !v.code || !/^[A-Z]{2,5}$/.test(v.code)) return err(400, "VALIDATION_ERROR", "Courier details are invalid.", { code: "Use 2–5 capital letters." });
    if (method === "POST") {
      if (db.couriers.some(c => c.code === v.code)) return err(409, "CONFLICT", "A courier with this code already exists.", { code: "Code already in use." });
      const c: Courier = { id: `c${db.couriers.length + 1}`, active: true, ...v }; db.couriers.push(c); return ok(c, 201);
    }
    if (method === "PATCH" && seg[1]) { const c = db.couriers.find(x => x.id === seg[1]); if (!c) return err(404, "NOT_FOUND", "Courier not found."); Object.assign(c, v); runRecon(); return ok(c); }
  }

  // Settlements
  if (seg[0] === "settlements") {
    if (method === "GET" && seg.length === 1) return ok(db.batches.filter(b => inRange(b.date, q)).map(b => ({ ...b, lines: undefined, lineCount: b.lines.length, courierName: courierOf(b.courierId).name, variance: r2(b.received - b.expected) })).sort((a, b) => b.date.localeCompare(a.date)));
    if (method === "GET" && seg[1]) {
      const b = db.batches.find(x => x.id === seg[1]); if (!b) return err(404, "NOT_FOUND", "Settlement not found.");
      return ok({ ...b, courierName: courierOf(b.courierId).name, lines: b.lines.map(l => ({ ...l, orderNo: db.orders.find(o => o.id === l.orderId)?.orderNo ?? "—", result: db.results.find(r => r.tracking === l.tracking && r.batchRef === b.ref) ?? null })) });
    }
    if (method === "POST" && seg[1] === "import") {
      const d = allow(user, ["admin", "finance", "ops"]); if (d) return d;
      const rows: any[] = body?.rows ?? []; const rejected: { row: number; reason: string }[] = [];
      const lines: SettlementLine[] = [];
      let batchRef = ""; let batchDate = DEMO_TODAY; let courierId = db.couriers[0]?.id ?? "c1";
      rows.forEach((r, i) => {
        if (!(Number(r.collected_amount) >= 0)) { rejected.push({ row: i + 2, reason: "collected_amount must be ≥ 0" }); return; }
        if (!r.tracking_no) { rejected.push({ row: i + 2, reason: "tracking_no is required" }); return; }
        const trk = String(r.tracking_no).trim().toUpperCase();
        const ord = db.orders.find(o => o.tracking.toUpperCase() === trk || o.orderNo.toUpperCase() === String(r.order_ref ?? "").trim().toUpperCase());
        if (ord) courierId = ord.courierId;
        else {
          const c = db.couriers.find(x => trk.startsWith(x.code));
          if (c) courierId = c.id;
        }
        if (!batchRef && r.batch_ref) batchRef = String(r.batch_ref).trim();
        if (r.settlement_date) batchDate = String(r.settlement_date).trim().slice(0, 10);
        lines.push({
          orderId: ord?.id ?? "",
          tracking: trk,
          courierStatus: String(r.status).toLowerCase().includes("return") ? "Returned" : "Delivered",
          collected: Number(r.collected_amount ?? 0),
          deliveryFee: Number(r.delivery_fee ?? 0),
          codFee: Number(r.cod_fee ?? 0),
          rtoFee: Number(r.rto_fee ?? 0),
          tax: Number(r.tax ?? 0),
          otherDeduction: Number(r.other_deduction ?? 0),
          net: Number(r.net_amount ?? 0),
          billedWeight: Number(r.billed_weight ?? 0.5),
        });
      });
      if (lines.length > 0) {
        const ref = batchRef || `${courierOf(courierId).code}-STL-${Date.now().toString().slice(-6)}`;
        const received = r2(lines.reduce((s, l) => s + l.net, 0));
        const deductions = r2(lines.reduce((s, l) => s + l.deliveryFee + l.codFee + l.rtoFee + l.tax + Math.max(0, l.otherDeduction), 0));
        db.batches.unshift({ id: `sb${Date.now()}`, ref, courierId, date: batchDate, lines, expected: 0, received, deductions, status: "Under review" });
        runRecon();
      }
      return ok({ accepted: lines.length, rejected, batchRef: batchRef || undefined }, 201);
    }
  }

  // Reconciliation
  if (seg[0] === "reconciliations") {
    if (method === "POST") { const d = allow(user, ["admin", "finance", "ops"]); if (d) return d; runRecon(); }
    const byType = (t: string) => db.results.filter(r => r.type === t);
    const sum = (rs: ReconResult[], f: (r: ReconResult) => number) => r2(rs.reduce((s, r) => s + f(r), 0));
    const settled = db.results.filter(r => r.actualNet !== null && r.type !== "DUPLICATE_SETTLEMENT" && r.orderId);
    return ok({
      lastRunAt: db.lastRunAt,
      expected: sum(settled, r => r.expectedNet), received: sum(settled, r => r.actualNet ?? 0),
      matched: byType("MATCHED").length, pending: byType("PENDING").length,
      underpaid: db.results.filter(r => r.variance < -db.business.tolerance && r.actualNet !== null && r.orderId).length,
      overpaid: db.results.filter(r => r.variance > db.business.tolerance && r.orderId && r.type !== "DUPLICATE_SETTLEMENT").length,
      unmatched: byType("UNKNOWN_SHIPMENT").length + byType("MISSING_SETTLEMENT").length,
      pendingAmount: sum(db.results.filter(r => r.type === "PENDING" || r.type === "MISSING_SETTLEMENT"), r => Math.max(0, r.expectedNet)),
      results: db.results.map(r => ({ ...r, orderNo: db.orders.find(o => o.id === r.orderId)?.orderNo ?? "—", courierName: db.couriers.find(c => c.id === r.courierId)?.name ?? "—" })),
    }, method === "POST" ? 202 : 200);
  }

  // Discrepancies
  if (seg[0] === "discrepancies") {
    if (method === "GET") return ok(db.results.filter(r => !["MATCHED", "PENDING"].includes(r.type))
      .map(r => ({ ...r, orderNo: db.orders.find(o => o.id === r.orderId)?.orderNo ?? "—", courierName: db.couriers.find(c => c.id === r.courierId)?.name ?? "—" })));
    if (method === "PATCH" && seg[1]) {
      const r = db.results.find(x => x.id === seg[1]); if (!r) return err(404, "NOT_FOUND", "Discrepancy not found.");
      const action: string = body?.action;
      const transitions: Record<string, { from: DiscrepancyStatus[]; to: DiscrepancyStatus; roles: Role[] }> = {
        review: { from: ["Open"], to: "Under review", roles: ["admin", "finance", "ops"] },
        accept: { from: ["Open", "Under review"], to: "Accepted", roles: ["admin", "finance", "ops"] },
        dispute: { from: ["Open", "Under review"], to: "Disputed", roles: ["admin", "finance", "ops"] },
        recover: { from: ["Disputed"], to: "Recovered", roles: ["admin", "finance"] },
        writeoff: { from: ["Disputed", "Under review"], to: "Written off", roles: ["admin", "finance"] },
        note: { from: ["Open", "Under review", "Disputed", "Accepted", "Recovered", "Written off"], to: r.status, roles: ["admin", "finance", "ops"] },
      };
      const t = transitions[action]; if (!t) return err(400, "VALIDATION_ERROR", "Unknown action.");
      const d = allow(user, t.roles); if (d) return d;
      if (!t.from.includes(r.status)) return err(422, "INVALID_TRANSITION", `Cannot ${action} a discrepancy that is ${r.status}.`);
      const amt = Number(body?.amount ?? 0);
      if (action === "dispute" && !(amt > 0 && amt <= Math.abs(r.variance) + 0.001)) return err(400, "VALIDATION_ERROR", "Claim amount is invalid.", { amount: `Must be between 0.01 and ${Math.abs(r.variance).toFixed(2)}.` });
      if (action === "recover" && !(amt > 0 && amt <= (r.claimAmount ?? 0) + 0.001)) return err(400, "VALIDATION_ERROR", "Recovered amount is invalid.", { amount: `Must be between 0.01 and ${(r.claimAmount ?? 0).toFixed(2)}.` });
      if (action === "writeoff" && user.role === "finance" && Math.abs(r.variance) > db.business.writeOffLimit) return err(403, "APPROVAL_REQUIRED", `Write-offs above PKR ${db.business.writeOffLimit.toLocaleString()} need Admin approval (BR-09).`);
      if (action === "dispute") r.claimAmount = amt;
      if (action === "recover") r.recoveredAmount = amt;
      r.status = t.to;
      r.notes.push({ at: new Date().toISOString(), by: user.name, text: body?.note?.trim() || `Status → ${t.to}` });
      return ok(r);
    }
  }

  // Returns
  if (method === "GET" && path === "/returns") return ok(db.orders.filter(o => o.status === "Returned" && inRange(o.date, q)).map(o => {
    const c = courierOf(o.courierId); const ch = expectedCharges(o, c.rate);
    const r = db.results.find(x => x.orderId === o.id && x.type !== "DUPLICATE_SETTLEMENT");
    const dmg = db.expenses.filter(e => e.orderRef === o.orderNo).reduce((s, e) => s + e.amount, 0);
    return { ...o, courierName: c.name, charges: ch, damage: dmg, impact: r2(-(ch.total + dmg + 60)), settlementStatus: r ? r.type : "PENDING",
      rtoStage: r?.actualNet != null ? "Received at warehouse" : "Return in transit" };
  }).sort((a, b) => b.date.localeCompare(a.date)));

  // Expenses
  if (seg[0] === "expenses") {
    const d = allow(user, ["admin", "finance", "viewer"]); if (d) return d;
    if (method === "GET") return ok(db.expenses.filter(e => inRange(e.date, q)).sort((a, b) => b.date.localeCompare(a.date)));
    if (method === "POST") {
      const w = allow(user, ["admin", "finance"]); if (w) return w;
      const v = body ?? {}; const fields: Record<string, string> = {};
      if (!(Number(v.amount) > 0)) fields.amount = "Amount must be greater than 0.";
      if (!v.date || v.date > DEMO_TODAY) fields.date = "Date is required and cannot be in the future.";
      if (Object.keys(fields).length) return err(400, "VALIDATION_ERROR", "Please fix the highlighted fields.", fields);
      if (v.orderRef && !db.orders.some(o => o.orderNo === v.orderRef)) return err(400, "VALIDATION_ERROR", "Related order not found.", { orderRef: "No order with this ID." });
      const e: Expense = { id: `e${Date.now()}`, date: v.date, category: v.category, amount: r2(Number(v.amount)), orderRef: v.orderRef || undefined, description: v.description, createdBy: user.name };
      db.expenses.push(e); return ok(e, 201);
    }
  }

  // Reports
  if (method === "GET" && path === "/reports/margin") { const d = allow(user, ["admin", "finance", "viewer"]); if (d) return d; return ok(marginReport(q)); }

  // Users
  if (seg[0] === "users") {
    const d = allow(user, ["admin"]); if (d) return d;
    if (method === "GET") return ok(db.users.filter(x => x.role !== "superadmin"));
    if (body?.role === "superadmin" || db.users.find(x => x.id === seg[1])?.role === "superadmin") return err(403, "FORBIDDEN", "There is exactly one Super Admin; it can't be assigned or edited here.");
    if (method === "POST" && seg[1] === "invite") {
      if (db.users.some(x => x.email.toLowerCase() === String(body?.email).toLowerCase())) return err(409, "CONFLICT", "This email already belongs to a team member.", { email: "Already invited." });
      if (body?.role === "courier" && !db.couriers.some(c => c.id === body?.courierId)) return err(400, "VALIDATION_ERROR", "Courier Staff must belong to a courier company.", { courierId: "Select a courier." });
      // A temporary password alone is not enough: the Business Admin must approve the account.
      const pw = String(body?.password ?? "");
      if (pw && (pw.length < 8 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw))) return err(400, "VALIDATION_ERROR", "Password is too weak.", { password: "8+ characters with upper, lower and a number." });
      const nu: User = { id: String(body?.id ?? "").trim() || `u${Date.now()}`, name: body.name, email: String(body.email).trim().toLowerCase(), role: body.role, status: "Invited", lastActive: "—", courierId: body.role === "courier" ? body.courierId : undefined };
      db.users.push(nu);
      if (pw) { const list = readRegUsers(); list.push({ user: nu, password: pw, businessName: db.business.name }); saveRegUsers(list); }
      return ok(nu, 201);
    }
    if (method === "PATCH" && seg[1]) {
      const t = db.users.find(x => x.id === seg[1]); if (!t) return err(404, "NOT_FOUND", "User not found.");
      const admins = db.users.filter(x => x.role === "admin" && x.status === "Active");
      const nextRole = body?.role ?? t.role;
      const nextStatus = body?.status ?? t.status;
      if (t.role === "admin" && admins.length === 1 && (nextRole !== "admin" || nextStatus === "Deactivated")) return err(422, "LAST_ADMIN", "The business must keep at least one active Admin.");
      const role = nextRole;
      if (role === "courier" && !db.couriers.some(c => c.id === (body?.courierId ?? t.courierId))) return err(400, "VALIDATION_ERROR", "Courier Staff must belong to a courier company.", { courierId: "Select a courier." });
      Object.assign(t, { role, status: nextStatus, courierId: role === "courier" ? (body?.courierId ?? t.courierId) : undefined }); return ok(t);
    }
  }

  // Business
  if (path === "/business") {
    if (method === "GET") return ok(db.business);
    const d = allow(user, ["admin"]); if (d) return d;
    const v = body ?? {}; const fields: Record<string, string> = {};
    if (!(v.tolerance >= 0 && v.tolerance <= 1000)) fields.tolerance = "0 – 1,000";
    if (!(v.slaDays >= 1 && v.slaDays <= 90)) fields.slaDays = "1 – 90 days";
    if (!(v.writeOffLimit >= 0)) fields.writeOffLimit = "Must be ≥ 0";
    if (!v.name?.trim()) fields.name = "Required";
    if (Object.keys(fields).length) return err(400, "VALIDATION_ERROR", "Please fix the highlighted fields.", fields);
    Object.assign(db.business, { name: v.name, tolerance: Number(v.tolerance), slaDays: Number(v.slaDays), writeOffLimit: Number(v.writeOffLimit) }); runRecon();
    return ok(db.business);
  }

  return err(404, "NOT_FOUND", `No route for ${method} ${path}.`);
}

// ======================================================================
// Audit trail (mock of the append-only audit_log table, ARCHITECTURE.md §8E)
// Every state-changing request, every sign-in / sign-out / failed sign-in and
// every permission denial is recorded. Entries are never edited or deleted.
// ======================================================================
const AUDIT_KEY = "mlg_audit_v1";
const audit: AuditEntry[] = (() => { try { const raw = localStorage.getItem(AUDIT_KEY); return raw ? (JSON.parse(raw) as AuditEntry[]) : []; } catch { return []; } })();
const seeded = audit.length > 0;
// Demo persistence: the trail survives page reloads in this browser (append-only; there is no delete API).
const saveAudit = () => { try { localStorage.setItem(AUDIT_KEY, JSON.stringify(audit.slice(0, 1000))); } catch { /* storage unavailable */ } };
const IPS = ["39.45.112.18", "182.185.20.7", "111.68.99.140", "103.255.4.61"];
const ipOf = (email: string) => IPS[[...email].reduce((s, c) => s + c.charCodeAt(0), 0) % IPS.length];
const rid = () => `req_${Math.random().toString(36).slice(2, 10)}`;

function pushAudit(e: Omit<AuditEntry, "id" | "ip" | "requestId"> & { ip?: string; requestId?: string }) {
  audit.unshift({ ...e, id: `aud_${(audit.length + 1).toString().padStart(5, "0")}`, ip: e.ip ?? ipOf(e.actorEmail), requestId: e.requestId ?? rid() });
  saveAudit();
  if (liveAlerts) alertFromAudit(audit[0]);
}
let liveAlerts = false;
/** Turns live audit events into prioritised notifications. */
function alertFromAudit(e: AuditEntry) {
  if (e.action === "Failed sign-in") {
    const recent = audit.filter(a => a.action === "Failed sign-in" && a.target === e.target && Date.now() - Date.parse(a.at) < 10 * 60_000).length;
    pushNotif({ priority: recent >= 3 ? "Critical" : "High", category: "Security", title: recent >= 3 ? "Possible brute-force sign-in" : "Failed sign-in attempt", body: `${recent} failed attempt${recent > 1 ? "s" : ""} for ${e.target} in the last 10 minutes`, href: "/audit" });
  } else if (e.outcome === "Denied") {
    pushNotif({ priority: "Medium", category: "Security", title: "Blocked action", body: `${e.actor} (${e.role}) tried ${e.target}`, href: "/audit" });
  } else if (e.outcome === "Success" && e.action === "Imported settlement batch") {
    pushNotif({ priority: "Low", category: "Settlement", title: "Settlement batch imported", body: `${e.target} · ${e.details || "imported"} by ${e.actor}`, href: "/settlements" });
  } else if (e.outcome === "Success" && e.action === "Ran reconciliation") {
    const open = db.results.filter(r => r.status === "Open" && !["MATCHED", "PENDING"].includes(r.type));
    const hi = open.filter(r => r.severity === "High").length;
    pushNotif({ priority: hi ? "High" : open.length ? "Medium" : "Low", category: "Reconciliation", title: "Reconciliation complete", body: `${open.length} open exceptions · ${hi} high severity`, href: "/reconciliation" });
  } else if (e.outcome === "Success" && e.action.startsWith("Wrote off")) {
    pushNotif({ priority: "Medium", category: "Discrepancy", title: "Write-off recorded", body: `${e.target} · by ${e.actor}`, href: "/discrepancies" });
  } else if (e.outcome === "Success" && e.action === "Marked recovered") {
    pushNotif({ priority: "Low", category: "Discrepancy", title: "Money recovered", body: `${e.target} · ${e.details}`, href: "/discrepancies" });
  } else if (e.outcome === "Success" && (e.action === "Changed role" || e.action === "Changed user status")) {
    pushNotif({ priority: "Medium", category: "Team", title: e.action, body: `${e.target} · by ${e.actor}`, href: "/team" });
  }
}

// Seed history (DEMONSTRATION data) so the trail is meaningful on first load.
if (!seeded) (() => {
  const by = (role: string) => db.users.find(u => u.role === role && u.status === "Active");
  type Row = [string, string, AuditCategory, string, string, string, AuditOutcome?, { field: string; from: string; to: string }[]?];
  const rows: Row[] = [
    ["2026-11-02T09:02:11", "admin", "Auth", "Signed in", "Session", "Password sign-in · keep me signed in (8 h)"],
    ["2026-11-02T09:05:40", "admin", "Business", "Updated business settings", "Zarqa Living (Demo)", "Reconciliation tolerance changed", "Success", [{ field: "tolerance", from: "10", to: "5" }]],
    ["2026-11-02T09:09:03", "admin", "Couriers", "Added rate-card version", "SwiftEx Logistics", "COD fee 2% · RTO PKR 100 · effective 2026-11-01"],
    ["2026-11-03T10:14:22", "ops", "Auth", "Signed in", "Session", "Password sign-in (30 min session)"],
    ["2026-11-03T10:21:57", "ops", "Orders", "Imported orders", "orders_nov_w1.csv", "212 rows accepted · 3 rejected (missing tracking no.)"],
    ["2026-11-03T10:26:31", "ops", "Settlements", "Imported settlement batch", "SWX-STL-2026041", "94 lines · PKR 284,310 net"],
    ["2026-11-03T10:27:02", "ops", "Reconciliation", "Ran reconciliation", "November 2026", "176 matched · 18 exceptions"],
    ["2026-11-05T15:40:18", "viewer", "Security", "Access denied", "POST /expenses", "Viewer role cannot create expenses", "Denied"],
    ["2026-11-08T08:59:47", "anon:admin@demo.pk", "Auth", "Failed sign-in", "admin@demo.pk", "Incorrect password", "Failed"],
    ["2026-11-08T09:00:12", "admin", "Auth", "Signed in", "Session", "Password sign-in (30 min session)"],
    ["2026-11-08T09:03:55", "admin", "Users", "Invited user", "faisal@demo.pk", "Role: ops"],
    ["2026-11-10T11:12:09", "finance", "Auth", "Signed in", "Session", "Password sign-in (30 min session)"],
    ["2026-11-10T11:30:44", "finance", "Discrepancies", "Raised dispute", "ZL-10443", "Amount PKR 5,579.4 · ticket #4471"],
    ["2026-11-10T11:36:20", "finance", "Expenses", "Added expense", "Packaging", "PKR 18,500 · corrugated boxes (Nov)"],
    ["2026-11-14T16:02:33", "ops", "Discrepancies", "Added note", "ZL-10459", "Checking weight slip photos."],
    ["2026-11-17T12:45:10", "admin", "Users", "Changed role", "Tariq Mehmood", "", "Success", [{ field: "role", from: "viewer", to: "ops" }]],
    ["2026-11-17T12:46:02", "admin", "Couriers", "Edited courier", "Metro Parcel", "", "Success", [{ field: "slaDays", from: "7", to: "5" }]],
    ["2026-11-20T09:31:16", "ops", "Security", "Access denied", "PATCH /business", "Only Admin can change business settings", "Denied"],
    ["2026-11-21T14:18:05", "viewer", "Auth", "Signed in", "Session", "Password sign-in (30 min session)"],
    ["2026-11-21T14:40:52", "viewer", "Auth", "Signed out", "Session", "Manual sign-out"],
    ["2026-11-24T10:15:00", "finance", "Discrepancies", "Marked recovered", "ZL-10492", "Amount PKR 1,973.8 · credited in IDX-STL-2026112"],
    ["2026-11-24T10:22:41", "admin", "Discrepancies", "Wrote off / approved write-off", "ZL-10381", "Amount PKR 640 · courier rejected claim, below materiality"],
    ["2026-11-27T17:05:12", "anon:unknown@zarqa.pk", "Auth", "Failed sign-in", "unknown@zarqa.pk", "No such account", "Failed"],
    ["2026-11-29T09:12:30", "ops", "Settlements", "Imported settlement batch", "IDX-STL-2026118", "61 lines · duplicate tracking IDX7341554 flagged"],
    ["2026-11-29T09:14:02", "ops", "Reconciliation", "Ran reconciliation", "November 2026", "Re-run after new batch"],
    ["2026-11-30T18:20:44", "finance", "Auth", "Signed out", "Session", "Session expired"],
  ];
  for (const [at, who, category, action, target, details, outcome = "Success", changes] of rows) {
    const u = who.startsWith("anon:") ? undefined : by(who);
    const email = u?.email ?? who.slice(5);
    const denied = action === "Access denied" ? target.split(" ") : null;
    pushAudit({ at: at + "+05:00", actor: u?.name ?? (db.users.find(x => x.email === email)?.name ?? "Unknown user"), actorEmail: email, role: u?.role ?? db.users.find(x => x.email === email)?.role ?? "unknown",
      category, action, target, details, outcome, method: denied ? denied[0] : category === "Auth" ? "POST" : "—", path: denied ? denied[1] : category === "Auth" ? (action === "Signed out" ? "/auth/logout" : "/auth/login") : "—", changes });
  }
})();

const CAT_BY_SEG: Record<string, AuditCategory> = { scanproof: "ScanProof", users: "Users", business: "Business", couriers: "Couriers", orders: "Orders", shipments: "Orders", settlements: "Settlements", reconciliations: "Reconciliation", discrepancies: "Discrepancies", expenses: "Expenses", periods: "Reconciliation" };
const fmtV = (v: unknown) => v === undefined || v === null || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("en-PK") : String(v);

function describe(method: string, path: string, body: any, res: MockResponse, before: Record<string, unknown> | null) {
  const seg = path.split("/").filter(Boolean); const b = body ?? {}; const out = res.body as any;
  const category: AuditCategory = CAT_BY_SEG[seg[0]] ?? "Business";
  let action = `${method} ${path}`, target = seg[1] ?? seg[0] ?? "—", details = "";
  const changes = before ? Object.keys(b).filter(k => !["action", "note", "amount"].includes(k) && k in before && String(before[k] ?? "") !== String(b[k] ?? "")).map(k => ({ field: k, from: fmtV(before[k]), to: fmtV(b[k]) })) : [];
  if (res.audit) return { category, action: res.audit.action, target: res.audit.target, details: res.audit.details ?? "", changes: undefined };
  switch (seg[0]) {
    case "users":
      if (seg[1] === "invite") { action = "Invited user"; target = String(b.email); details = `Role: ${b.role}`; }
      else { action = changes.some(c => c.field === "role") ? "Changed role" : changes.some(c => c.field === "status") ? "Changed user status" : "Updated user"; target = String(before?.name ?? seg[1]); }
      break;
    case "business": action = "Updated business settings"; target = String(b.name ?? "Business"); break;
    case "couriers": action = seg[2] === "rate-cards" ? "Added rate-card version" : method === "POST" ? "Added courier" : "Edited courier"; target = String(b.name ?? before?.name ?? out?.name ?? seg[1]); break;
    case "orders": case "settlements":
      action = seg[0] === "orders" ? "Imported orders" : "Imported settlement batch"; target = String(b.fileName ?? b.ref ?? out?.ref ?? "upload");
      details = out && out.accepted !== undefined ? `${Array.isArray(out.accepted) ? out.accepted.length : out.accepted} rows accepted · ${Array.isArray(out.rejected) ? out.rejected.length : out.rejected ?? 0} rejected` : "";
      break;
    case "reconciliations": action = "Ran reconciliation"; target = "Current period"; break;
    case "discrepancies": {
      const a = String(seg[2] ?? b.action ?? "");
      const map: Record<string, string> = { dispute: "Raised dispute", recover: "Marked recovered", "write-off": "Wrote off / approved write-off", writeoff: "Wrote off / approved write-off", note: "Added note", accept: "Accepted variance", escalate: "Escalated to Finance", review: "Started review" };
      action = map[a] ?? `Updated discrepancy (${a || "edit"})`; target = String(before?.orderNo ?? before?.tracking ?? seg[1]);
      details = [b.amount ? `Amount PKR ${Number(b.amount).toLocaleString("en-PK")}` : "", b.note ?? ""].filter(Boolean).join(" · ");
      break;
    }
    case "expenses": action = "Added expense"; target = String(b.category ?? "Expense"); details = `PKR ${Number(b.amount ?? 0).toLocaleString("en-PK")}${b.description ? " · " + b.description : ""}`; break;
  }
  return { category, action, target, details, changes: changes.length ? changes : undefined };
}

function snapshot(method: string, path: string): Record<string, unknown> | null {
  if (method !== "PATCH" && method !== "POST") return null;
  const seg = path.split("/").filter(Boolean);
  if (seg[0] === "users" && seg[1] && seg[1] !== "invite") { const u = db.users.find(x => x.id === seg[1]); return u ? { ...u } : null; }
  if (seg[0] === "business") return { ...db.business };
  if (seg[0] === "couriers" && seg[1] && !seg[2]) { const c = db.couriers.find(x => x.id === seg[1]); return c ? { ...c } : null; }
  if (seg[0] === "discrepancies" && seg[1]) { const r = db.results.find(x => x.id === seg[1]); if (!r) return null; const o = db.orders.find(x => x.id === r.orderId); return { orderNo: o?.orderNo, tracking: r.tracking }; }
  return null;
}

/** Public entry point: routes the request, then appends to the audit trail. */
export async function handle(method: string, url: string, body: any, token?: string): Promise<MockResponse> {
  const path = new URL(url, "http://mock").pathname.replace(/^\/api\/v1/, "");
  const [kind, uid] = (token ?? "").split(".");
  const actor = (kind === "demo" || kind === "srv") ? db.users.find(u => u.id === uid) : undefined;
  const now = new Date().toISOString();

  if (method === "GET" && path === "/audit-log") {
    const me = auth(token); if ("status" in me && "body" in me) return me as MockResponse;
    const d = allow(me as User, ["admin", "finance"]);
    if (d) { const u = me as User; pushAudit({ at: now, actor: u.name, actorEmail: u.email, role: u.role, category: "Security", action: "Access denied", target: "GET /audit-log", details: "Audit log is restricted to Admin and Finance", outcome: "Denied", method, path }); return d; }
    return ok(audit);
  }

  const before = snapshot(method, path);
  const res = await routeAsync(method, url, body, token);
  const requestId = (res.body as any)?.error?.requestId;

  if (path === "/auth/signup") {
    const email = String(body?.email ?? "").trim(); const u = db.users.find(x => x.email.toLowerCase() === email.toLowerCase());
    if (res.status === 201 && u) pushAudit({ at: now, actor: u.name, actorEmail: u.email, role: u.role, category: "Auth", action: "Registered account", target: email, details: `Role: ${u.role}`, outcome: "Success", method, path });
    return res;
  }
  if (path === "/auth/login") {
    const email = String(body?.email ?? "").trim(); const u = db.users.find(x => x.email.toLowerCase() === email.toLowerCase());
    if (res.status === 200 && u) pushAudit({ at: now, actor: u.name, actorEmail: u.email, role: u.role, category: "Auth", action: "Signed in", target: "Session", details: body?.remember ? "Password sign-in · keep me signed in (8 h)" : "Password sign-in (30 min session)", outcome: "Success", method, path });
    else pushAudit({ at: now, actor: u?.name ?? "Unknown user", actorEmail: email || "—", role: u?.role ?? "unknown", category: "Auth", action: "Failed sign-in", target: email || "—", details: u ? "Incorrect password" : "No such account", outcome: "Failed", method, path, requestId });
    return res;
  }
  if (!actor) return res;
  if (path === "/auth/logout") { pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, category: "Auth", action: "Signed out", target: "Session", details: "Manual sign-out", outcome: "Success", method, path }); return res; }
  if (res.status === 403) { pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, category: "Security", action: "Access denied", target: `${method} ${path}`, details: (res.body as any)?.error?.message ?? "Forbidden", outcome: "Denied", method, path, requestId }); return stripAudit(res); }
  // ScanProof: rejected scans are security-relevant and are audited even though they return 200.
  if (path === "/scanproof/scan" && res.audit && res.status === 200) {
    const rejected = res.audit.action.startsWith("Scan rejected") || res.audit.action.startsWith("Duplicate");
    if (rejected) pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, category: "ScanProof", action: res.audit.action, target: res.audit.target, details: res.audit.details ?? "", outcome: "Denied", method, path });
    return stripAudit(res);
  }
  if (method === "GET" || path.startsWith("/notifications") || path.startsWith("/auth/")) return stripAudit(res);

  const d = describe(method, path, body, res, before);
  const failed = res.status >= 400;
  pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, ...d, details: failed ? `Rejected: ${(res.body as any)?.error?.message ?? res.status}` : d.details, outcome: failed ? "Failed" : "Success", method, path, requestId });
  return stripAudit(res);
}
const stripAudit = (r: MockResponse): MockResponse => ({ status: r.status, body: r.body, headers: r.headers });

/** Ensure a server-authenticated user exists in the in-memory workspace ledger across browsers/reloads. */
export function ensureMockSessionUser(user: { id: string; name: string; email: string; role: Role; courierId?: string }, businessName?: string) {
  if (!user?.id) return;
  const idx = db.users.findIndex(x => x.id === user.id || x.email.toLowerCase() === user.email.toLowerCase());
  const next: User = {
    id: user.id,
    name: user.name,
    email: user.email.toLowerCase(),
    role: user.role,
    courierId: user.courierId,
    status: "Active",
    lastActive: new Date().toISOString().slice(0, 10),
  };
  if (idx >= 0) db.users[idx] = { ...db.users[idx], ...next };
  else db.users.push(next);
  if (businessName && businessName.trim() && !businessName.toLowerCase().includes("demo")) {
    db.business.name = businessName.trim();
  }
}

liveAlerts = true;
