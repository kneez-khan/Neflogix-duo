/**
 * In-browser MOCK API server. Emulates the planned /api/v1 contract from ARCHITECTURE.md §5,
 * including server-side role checks and the uniform error envelope, so the frontend
 * middleware can be exercised before the real backend exists.
 * State lives in memory and resets on page reload. Data is DEMONSTRATION data.
 */
import { reconcile, expectedCharges, r2 } from "../finance";
import type { AuditCategory, AuditEntry, AuditOutcome, NotificationCategory, Priority, Courier, DiscrepancyStatus, Expense, ExpenseCategory, Notification, Order, ReconResult, Role, SettlementBatch, User } from "../types";
import { business as seedBusiness, buildDataset, couriers as seedCouriers, DEMO_PASSWORD, DEMO_TODAY } from "./data";

export interface MockResponse { status: number; body: unknown; headers?: Record<string, string> }

const ds = buildDataset();
const db = {
  business: { ...seedBusiness },
  couriers: structuredClone(seedCouriers) as Courier[],
  orders: ds.orders as Order[],
  batches: ds.batches as SettlementBatch[],
  expenses: ds.expenses as Expense[],
  users: ds.users as User[],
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
  // Demo token format "demo.<userId>.<expiryMs>.<nonce>" stands in for a signed JWT, so a
  // session survives page reloads even though this mock server's memory does not.
  const [kind, userId, exp] = token.split(".");
  const u = db.users.find(x => x.id === userId);
  if (kind !== "demo" || !u || db.sessions.has(token) || Number(exp) < Date.now() || u.status !== "Active")
    return err(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
  return u;
}
const allow = (u: User, roles: Role[]) => roles.includes(u.role) ? null : err(403, "FORBIDDEN", "Your role does not have permission for this action.");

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

// ---------- router ----------
function route(method: string, url: string, body: any, token?: string): MockResponse {
  const u = new URL(url, "http://mock"); const path = u.pathname.replace(/^\/api\/v1/, ""); const q = u.searchParams;
  const seg = path.split("/").filter(Boolean);

  if (method === "POST" && path === "/auth/login") {
    const user = db.users.find(x => x.email.toLowerCase() === String(body?.email ?? "").toLowerCase());
    if (!user || body?.password !== DEMO_PASSWORD || user.status !== "Active") return err(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    const ttl = body?.remember ? 8 * 3600_000 : 30 * 60_000;
    const tok = `demo.${user.id}.${Date.now() + ttl}.${Math.random().toString(36).slice(2)}`;
    return ok({ token: tok, expiresAt: Date.now() + ttl, user: { id: user.id, name: user.name, email: user.email, role: user.role }, business: { id: db.business.id, name: db.business.name } });
  }
  const me = auth(token); if ("status" in me && "body" in me) return me as MockResponse;
  const user = me as User;

  if (method === "POST" && path === "/auth/logout") { db.sessions.set(token!, { userId: user.id, exp: 0 }); /* revoked */ return ok({ ok: true }); }
  if (method === "GET" && path === "/auth/me") return ok({ user });

  if (method === "GET" && path === "/dashboard/summary") return ok(dashboard(q));
  if (method === "GET" && path === "/notifications") return ok(notifications());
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
      const rows: any[] = body?.rows ?? []; const rejected: { row: number; reason: string }[] = []; let accepted = 0;
      rows.forEach((r, i) => {
        if (db.orders.some(o => o.orderNo === r.order_id)) return rejected.push({ row: i + 2, reason: `Duplicate order_id ${r.order_id}` });
        const c = db.couriers.find(c => c.code === String(r.courier).toUpperCase() || c.name === r.courier);
        if (!c) return rejected.push({ row: i + 2, reason: `Unknown courier "${r.courier}"` });
        const cod = Number(r.cod_amount), w = Number(r.weight_kg), cost = Number(r.unit_cost ?? 0) * Number(r.qty ?? 1);
        if (!(cod >= 0) || !(w > 0)) return rejected.push({ row: i + 2, reason: "cod_amount must be ≥ 0 and weight_kg > 0" });
        db.orders.push({ id: `o${Date.now()}${i}`, orderNo: r.order_id, date: r.order_date, customer: r.customer ?? "Imported customer", phone: "—", city: r.city, address: "—",
          sku: r.sku, product: r.sku, qty: Number(r.qty ?? 1), cod, cogs: cost, weightKg: w, courierId: c.id, tracking: r.tracking_no, status: r.status });
        accepted++;
      });
      return ok({ accepted, rejected }, 201);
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
      rows.forEach((r, i) => { if (!(Number(r.collected_amount) >= 0)) rejected.push({ row: i + 2, reason: "collected_amount must be ≥ 0" }); else if (!r.tracking_no) rejected.push({ row: i + 2, reason: "tracking_no is required" }); });
      return ok({ accepted: rows.length - rejected.length, rejected, note: "Demo mode: validated only, not added to settlement records." }, 201);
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
    if (method === "GET") return ok(db.users);
    if (method === "POST" && seg[1] === "invite") {
      if (db.users.some(x => x.email.toLowerCase() === String(body?.email).toLowerCase())) return err(409, "CONFLICT", "This email already belongs to a team member.", { email: "Already invited." });
      const nu: User = { id: `u${Date.now()}`, name: body.name, email: body.email, role: body.role, status: "Invited", lastActive: "—" }; db.users.push(nu); return ok(nu, 201);
    }
    if (method === "PATCH" && seg[1]) {
      const t = db.users.find(x => x.id === seg[1]); if (!t) return err(404, "NOT_FOUND", "User not found.");
      const admins = db.users.filter(x => x.role === "admin" && x.status === "Active");
      if (t.role === "admin" && admins.length === 1 && (body.role !== "admin" || body.status === "Deactivated")) return err(422, "LAST_ADMIN", "The business must keep at least one active Admin.");
      Object.assign(t, body); return ok(t);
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

const CAT_BY_SEG: Record<string, AuditCategory> = { users: "Users", business: "Business", couriers: "Couriers", orders: "Orders", shipments: "Orders", settlements: "Settlements", reconciliations: "Reconciliation", discrepancies: "Discrepancies", expenses: "Expenses", periods: "Reconciliation" };
const fmtV = (v: unknown) => v === undefined || v === null || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("en-PK") : String(v);

function describe(method: string, path: string, body: any, res: MockResponse, before: Record<string, unknown> | null) {
  const seg = path.split("/").filter(Boolean); const b = body ?? {}; const out = res.body as any;
  const category: AuditCategory = CAT_BY_SEG[seg[0]] ?? "Business";
  let action = `${method} ${path}`, target = seg[1] ?? seg[0] ?? "—", details = "";
  const changes = before ? Object.keys(b).filter(k => !["action", "note", "amount"].includes(k) && k in before && String(before[k] ?? "") !== String(b[k] ?? "")).map(k => ({ field: k, from: fmtV(before[k]), to: fmtV(b[k]) })) : [];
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
export function handle(method: string, url: string, body: any, token?: string): MockResponse {
  const path = new URL(url, "http://mock").pathname.replace(/^\/api\/v1/, "");
  const [kind, uid] = (token ?? "").split(".");
  const actor = kind === "demo" ? db.users.find(u => u.id === uid) : undefined;
  const now = new Date().toISOString();

  if (method === "GET" && path === "/audit-log") {
    const me = auth(token); if ("status" in me && "body" in me) return me as MockResponse;
    const d = allow(me as User, ["admin", "finance"]);
    if (d) { const u = me as User; pushAudit({ at: now, actor: u.name, actorEmail: u.email, role: u.role, category: "Security", action: "Access denied", target: "GET /audit-log", details: "Audit log is restricted to Admin and Finance", outcome: "Denied", method, path }); return d; }
    return ok(audit);
  }

  const before = snapshot(method, path);
  const res = route(method, url, body, token);
  const requestId = (res.body as any)?.error?.requestId;

  if (path === "/auth/login") {
    const email = String(body?.email ?? "").trim(); const u = db.users.find(x => x.email.toLowerCase() === email.toLowerCase());
    if (res.status === 200 && u) pushAudit({ at: now, actor: u.name, actorEmail: u.email, role: u.role, category: "Auth", action: "Signed in", target: "Session", details: body?.remember ? "Password sign-in · keep me signed in (8 h)" : "Password sign-in (30 min session)", outcome: "Success", method, path });
    else pushAudit({ at: now, actor: u?.name ?? "Unknown user", actorEmail: email || "—", role: u?.role ?? "unknown", category: "Auth", action: "Failed sign-in", target: email || "—", details: u ? "Incorrect password" : "No such account", outcome: "Failed", method, path, requestId });
    return res;
  }
  if (!actor) return res;
  if (path === "/auth/logout") { pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, category: "Auth", action: "Signed out", target: "Session", details: "Manual sign-out", outcome: "Success", method, path }); return res; }
  if (res.status === 403) { pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, category: "Security", action: "Access denied", target: `${method} ${path}`, details: (res.body as any)?.error?.message ?? "Forbidden", outcome: "Denied", method, path, requestId }); return res; }
  if (method === "GET" || path.startsWith("/notifications") || path.startsWith("/auth/")) return res;

  const d = describe(method, path, body, res, before);
  const failed = res.status >= 400;
  pushAudit({ at: now, actor: actor.name, actorEmail: actor.email, role: actor.role, ...d, details: failed ? `Rejected: ${(res.body as any)?.error?.message ?? res.status}` : d.details, outcome: failed ? "Failed" : "Success", method, path, requestId });
  return res;
}

liveAlerts = true;
