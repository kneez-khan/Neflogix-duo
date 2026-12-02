/**
 * DEMONSTRATION DATA — deterministic, synthetic, not real financial records.
 * Courier names, customers and amounts are fictional.
 */
import { expectedCharges, billableWeight, r2 } from "../finance";
import type { Business, Courier, Expense, Order, OrderStatus, SettlementBatch, SettlementLine, User } from "../types";

export const DEMO_TODAY = "2026-11-30";

function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).toISOString().slice(0, 10);

export const business: Business = { id: "biz_01", name: "Zarqa Living (Demo)", currency: "PKR", tolerance: 5, slaDays: 10, writeOffLimit: 10000 };

export const couriers: Courier[] = [
  { id: "c1", code: "SWX", name: "SwiftEx Logistics", contactName: "Hamza Qureshi", phone: "+92 300 1112233", email: "settlements@swiftex.example", serviceAreas: "Nationwide · 120 cities", slaDays: 7, active: true,
    rate: { slabKg: 0.5, base: 150, extraSlab: 50, codPct: 2, rtoFee: 100, taxPct: 16, effectiveFrom: "2026-07-01" } },
  { id: "c2", code: "IDX", name: "Indus Express", contactName: "Sana Malik", phone: "+92 321 4445566", email: "finance@indusexpress.example", serviceAreas: "Punjab, Sindh, KP", slaDays: 10, active: true,
    rate: { slabKg: 0.5, base: 140, extraSlab: 60, codPct: 2.5, rtoFee: 90, taxPct: 16, effectiveFrom: "2026-08-15" } },
  { id: "c3", code: "MTP", name: "Metro Parcel", contactName: "Bilal Ahmed", phone: "+92 333 7778899", email: "ops@metroparcel.example", serviceAreas: "Karachi, Lahore, Islamabad", slaDays: 5, active: true,
    rate: { slabKg: 1, base: 180, extraSlab: 70, codPct: 1.5, rtoFee: 120, taxPct: 16, effectiveFrom: "2026-06-01" } },
];

const products = [
  { sku: "ZL-CUSH-01", name: "Embroidered Cushion Cover (Set of 2)", price: 2200, cost: 950, w: 0.4 },
  { sku: "ZL-BED-02", name: "Cotton Bedsheet King", price: 4800, cost: 2600, w: 1.3 },
  { sku: "ZL-LAMP-03", name: "Ceramic Table Lamp", price: 3500, cost: 1750, w: 1.8 },
  { sku: "ZL-RUG-04", name: "Hand-woven Runner Rug", price: 6200, cost: 3400, w: 2.4 },
  { sku: "ZL-MUG-05", name: "Hand-painted Mug Pair", price: 1800, cost: 820, w: 0.7 },
  { sku: "ZL-THR-06", name: "Knitted Throw Blanket", price: 3900, cost: 2050, w: 1.1 },
  { sku: "ZL-CAN-07", name: "Soy Candle Trio", price: 2600, cost: 1100, w: 0.6 },
];
const cities = ["Karachi", "Lahore", "Islamabad", "Rawalpindi", "Faisalabad", "Multan", "Peshawar", "Hyderabad", "Sialkot", "Quetta"];
const first = ["Ayesha", "Usman", "Fatima", "Ali", "Hira", "Omar", "Zainab", "Hassan", "Mariam", "Saad", "Nida", "Kamran", "Amna", "Fahad", "Rabia", "Imran"];
const last = ["Khan", "Siddiqui", "Raza", "Butt", "Sheikh", "Iqbal", "Chaudhry", "Javed", "Aslam", "Mirza"];

export function buildDataset() {
  const rand = rng(20261130);
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  const orders: Order[] = [];
  for (let i = 0; i < 160; i++) {
    const p = pick(products); const qty = rand() < 0.82 ? 1 : 2;
    const daysAgo = Math.floor(rand() * 90);
    const date = addDays(DEMO_TODAY, -daysAgo);
    const courier = rand() < 0.45 ? couriers[0] : rand() < 0.6 ? couriers[1] : couriers[2];
    const roll = rand();
    let status: OrderStatus;
    if (daysAgo < 3) status = roll < 0.5 ? "Pending" : "In Transit";
    else if (daysAgo < 6) status = roll < 0.65 ? "In Transit" : roll < 0.92 ? "Delivered" : "Returned";
    else status = roll < 0.03 ? "Cancelled" : roll < 0.80 ? "Delivered" : "Returned";
    const name = `${pick(first)} ${pick(last)}`;
    const n = 10421 + i;
    orders.push({
      id: `o${n}`, orderNo: `ZL-${n}`, date, customer: name,
      phone: `+92 3${Math.floor(rand() * 50 + 10)} ${Math.floor(rand() * 9e6 + 1e6)}`,
      city: pick(cities), address: `House ${Math.floor(rand() * 300 + 1)}, Block ${String.fromCharCode(65 + Math.floor(rand() * 8))}`,
      sku: p.sku, product: p.name, qty, cod: p.price * qty, cogs: p.cost * qty + 60, weightKg: r2(p.w * qty),
      courierId: courier.id, tracking: `${courier.code}${String(7340000 + i * 37)}`, status,
      deliveredAt: status === "Delivered" ? addDays(date, 2 + Math.floor(rand() * 3)) : undefined,
      returnedAt: status === "Returned" ? addDays(date, 5 + Math.floor(rand() * 4)) : undefined,
    });
  }

  // Build courier settlement lines, injecting realistic anomalies.
  const linesByCourierWeek = new Map<string, SettlementLine[]>();
  const anomalyLog: string[] = [];
  let k = 0;
  for (const o of orders) {
    if (o.status !== "Delivered" && o.status !== "Returned") continue;
    const c = couriers.find(x => x.id === o.courierId)!;
    const doneAt = (o.deliveredAt ?? o.returnedAt)!;
    const age = (Date.parse(DEMO_TODAY) - Date.parse(doneAt)) / 86_400_000;
    k++;
    // within-SLA orders mostly not settled yet; a few very old ones go missing
    if (age < c.slaDays && rand() < 0.7) continue;
    if (k % 23 === 0) { anomalyLog.push(`missing ${o.orderNo}`); continue; }
    const exp = expectedCharges(o, c.rate);
    const bw = billableWeight(o.weightKg, c.rate.slabKg);
    const line: SettlementLine = {
      orderId: o.id, tracking: o.tracking, courierStatus: o.status as "Delivered" | "Returned",
      collected: o.status === "Delivered" ? o.cod : 0, deliveryFee: exp.df, codFee: exp.cf, rtoFee: exp.rf,
      tax: exp.tax, otherDeduction: 0, net: 0, billedWeight: bw,
    };
    if (k % 11 === 0) { // weight over-billing
      line.billedWeight = bw + c.rate.slabKg; line.deliveryFee = r2(exp.df + c.rate.extraSlab);
    } else if (k % 13 === 0 && o.status === "Delivered") { // COD fee overcharge
      line.codFee = r2(o.cod * (c.rate.codPct + 0.5) / 100);
    } else if (k % 17 === 0 && o.status === "Returned") { // RTO charged twice
      line.rtoFee = r2(exp.rf * 2);
    } else if (k % 19 === 0) { // misc deduction
      line.otherDeduction = 150;
    } else if (k % 29 === 0 && o.status === "Delivered") { // overpayment
      line.otherDeduction = -40;
    }
    const charges = line.deliveryFee + line.codFee + line.rtoFee;
    line.tax = r2(charges * c.rate.taxPct / 100);
    line.net = r2(line.collected - charges - line.tax - line.otherDeduction);
    if (k % 11 === 0 && o.status === "Delivered") line.tax = r2(charges * c.rate.taxPct / 100);
    const weekKey = `${c.id}|${Math.floor((Date.parse(DEMO_TODAY) - Date.parse(doneAt)) / (7 * 86_400_000))}`;
    const arr = linesByCourierWeek.get(weekKey) ?? []; arr.push(line); linesByCourierWeek.set(weekKey, arr);
    if (k % 41 === 0) arr.push({ ...line }); // duplicate settlement line
  }
  // one settlement line with no matching order
  const unknown: SettlementLine = { orderId: "", tracking: "IDX9990012", courierStatus: "Delivered", collected: 2900, deliveryFee: 140, codFee: 72.5, rtoFee: 0, tax: 34, otherDeduction: 0, net: 2653.5, billedWeight: 0.5 };

  const batches: SettlementBatch[] = [];
  let b = 1;
  for (const [key, lines] of [...linesByCourierWeek.entries()].sort((a, z) => Number(z[0].split("|")[1]) - Number(a[0].split("|")[1]))) {
    const [cid, wk] = key.split("|");
    const c = couriers.find(x => x.id === cid)!;
    if (cid === "c2" && Number(wk) === 3) lines.push(unknown);
    const date = addDays(DEMO_TODAY, Math.min(0, -Number(wk) * 7 + 2));
    batches.push({ id: `sb${b}`, ref: `${c.code}-STL-${String(2026000 + b * 7)}`, courierId: cid, date, lines, expected: 0, received: r2(lines.reduce((s, l) => s + l.net, 0)), deductions: r2(lines.reduce((s, l) => s + l.deliveryFee + l.codFee + l.rtoFee + l.tax + Math.max(0, l.otherDeduction), 0)), status: "Reconciled" });
    b++;
  }

  const expenses: Expense[] = [];
  const cats: [Expense["category"], number, number][] = [["Packaging", 4500, 9000], ["Warehouse", 25000, 25000], ["Marketing", 18000, 42000], ["Software", 6500, 6500], ["Damage write-off", 900, 3500], ["Other", 1200, 5000]];
  let e = 1;
  for (let m = 0; m < 3; m++) for (const [cat, lo, hi] of cats) {
    if (cat === "Damage write-off" && m === 1) continue;
    const ret = orders.find(o => o.status === "Returned" && rand() < 0.3);
    expenses.push({
      id: `e${e}`, date: addDays(DEMO_TODAY, -(m * 30 + Math.floor(rand() * 25) + 2)), category: cat,
      amount: Math.round((lo + rand() * (hi - lo)) / 10) * 10,
      orderRef: cat === "Damage write-off" ? ret?.orderNo : undefined,
      description: { Packaging: "Boxes, bubble wrap, tape", Warehouse: "Monthly storage rent", Marketing: "Social ads spend", Software: "Store subscription + apps", "Damage write-off": "Returned item damaged in transit", Other: "Miscellaneous ops" }[cat],
      createdBy: m % 2 ? "Nadia Farooq" : "Ahmed Raza",
    });
    e++;
  }

  const users: User[] = [
    { id: "u1", name: "Ahmed Raza", email: "admin@demo.pk", role: "admin", status: "Active", lastActive: "2026-11-30" },
    { id: "u2", name: "Nadia Farooq", email: "finance@demo.pk", role: "finance", status: "Active", lastActive: "2026-11-30" },
    { id: "u3", name: "Tariq Mehmood", email: "ops@demo.pk", role: "ops", status: "Active", lastActive: "2026-11-29" },
    { id: "u4", name: "Sara Hussain", email: "viewer@demo.pk", role: "viewer", status: "Active", lastActive: "2026-11-21" },
    { id: "u5", name: "Faisal Noor", email: "faisal@demo.pk", role: "ops", status: "Invited", lastActive: "—" },
    { id: "u6", name: "Kashif Ali", email: "warehouse@demo.pk", role: "warehouse", status: "Active", lastActive: "2026-11-30" },
    { id: "u7", name: "Waqas Javed", email: "courier@demo.pk", role: "courier", status: "Active", lastActive: "2026-11-30", courierId: "c1" },
    // The single platform Super Admin (not a member of the demo business; hidden from its team list).
    { id: "u0", name: "Platform Super Admin", email: "superadmin@demo.pk", role: "superadmin", status: "Active", lastActive: "—" },
  ];

  return { orders, batches, expenses, users, anomalyLog };
}

export const DEMO_PASSWORD = "Demo@1234";
