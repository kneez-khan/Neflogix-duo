# MarginX — COD Reconciliation & Margin Leak Guard Portal

<p align="center"><img src="public/brand/marginx-logo.png" alt="MarginX" width="360"></p>

> **Phase 1 — Problem & Scope.** This document defines the business problem, scope, rules and acceptance criteria. No code, UI or database is built in this phase.

---

## 1. Problem Statement

E-commerce sellers using **Cash on Delivery (COD)** don't receive money at checkout. Couriers collect the cash, keep their fees, and send the rest back in **settlement batches** days or weeks later. A typical seller ships hundreds of parcels a week across several couriers, and reconciles them by hand in spreadsheets.

Where money leaks:

| Leak | What happens |
|---|---|
| **Short remittance** | The courier collected PKR 3,500 but remitted PKR 3,200 with no explanation. |
| **Missing settlement** | A parcel is marked *Delivered* but never shows up in any settlement file. |
| **Overcharged fees** | The courier deducts a higher delivery fee, COD fee or weight surcharge than the agreed rate card. |
| **Return (RTO) costs** | A refused parcel still costs forward + return shipping, packaging and sometimes damage. These costs are rarely tied back to the order. |
| **Duplicate / unexplained deductions** | The same order is charged twice, or a "misc. adjustment" shows up. |
| **Fake profit** | The seller sees *revenue* but not *net margin after courier costs and returns*, so loss-making products, cities or couriers stay hidden. |

**Impact:** 2–8% of COD revenue can go missing with nobody noticing, and the seller never learns which SKU, city or courier actually loses money.

## 2. Proposed Solution

A web portal that:

1. **Imports** orders from the store and settlements/invoices from couriers (CSV/XLSX upload in the MVP).
2. **Matches** each order to its courier record by tracking number (falling back to order ID).
3. **Reconciles** expected vs. actual amounts using the agreed **rate card**.
4. **Flags discrepancies** as typed exceptions with a severity and a PKR amount.
5. **Calculates true margin** per order, SKU, courier and city, after all fees and return losses.
6. **Tracks disputes** with couriers until the money is recovered or written off.

Currency is shown in **PKR** in the examples. The currency can be configured per business.

## 3. Target Users and User Roles

**Target customers:** Small and mid-sized D2C brands and marketplace sellers that ship 300 to 50,000 COD orders a month through one or more couriers.

| Role | Who | Main goal |
|---|---|---|
| **Owner / Admin** | Business owner | See the full financial picture, manage users and settings |
| **Finance Manager** | Accountant | Reconcile settlements, approve write-offs, close periods |
| **Operations Executive** | Dispatch / CS staff | Upload data, investigate exceptions, raise courier disputes |
| **Viewer / Auditor** | Partner, investor, external auditor | Read-only reports |

## 4. Role Permissions

| Permission | Admin | Finance | Ops | Viewer |
|---|:-:|:-:|:-:|:-:|
| Manage users & roles | ✅ | ❌ | ❌ | ❌ |
| Configure couriers & rate cards | ✅ | ✅ | ❌ | ❌ |
| Upload orders / settlement files | ✅ | ✅ | ✅ | ❌ |
| Run reconciliation | ✅ | ✅ | ✅ | ❌ |
| View exceptions | ✅ | ✅ | ✅ | ✅ |
| Add notes / raise disputes | ✅ | ✅ | ✅ | ❌ |
| Resolve dispute as *Recovered* | ✅ | ✅ | ❌ | ❌ |
| Approve write-off | ✅ | ✅ (≤ limit) | ❌ | ❌ |
| Close / lock a reconciliation period | ✅ | ✅ | ❌ | ❌ |
| View margin & profit reports | ✅ | ✅ | ❌ | ✅ |
| Export reports | ✅ | ✅ | ✅ | ✅ |
| View audit log | ✅ | ✅ | ❌ | ❌ |

## 5. Core Business Workflows

### W1 — Setup
Admin creates the business → adds couriers → enters the rate card for each courier (delivery fee by weight slab/zone, COD %, return fee, tax) → invites users.

### W2 — Data Import
Ops uploads the **Orders file** (from the store) and the **Courier Settlement file**. The system checks columns and data types, removes duplicates, and shows an import summary (rows accepted / rejected, with reasons).

### W3 — Reconciliation Run
```
Import ─► Match orders ↔ courier rows ─► Calculate expected amounts
       ─► Compare with actual ─► Raise exceptions ─► Reconciliation report
```

### W4 — Exception Handling
Ops reviews each exception → adds evidence or a note → **Raise Dispute** (status `Disputed`), **Accept** (the variance is legitimate), or **Escalate** to Finance.

### W5 — Dispute Resolution
Finance tracks disputes → when the courier pays in a later batch, the system links the credit and marks the dispute `Recovered` → after the dispute window ends, unrecovered amounts are `Written Off` (needs approval).

### W6 — Period Close & Reporting
Finance closes the month → the period is locked (no edits) → the margin leak report and courier scorecard are produced.

## 6. Business Rules

| ID | Rule |
|---|---|
| BR-01 | Each order is unique by `(business, order_id)`. Each shipment is unique by `(courier, tracking_no)`. |
| BR-02 | Matching priority: **tracking number** first, then **order ID**. Anything unmatched becomes an exception and is never dropped silently. |
| BR-03 | Only orders with final status `Delivered` are expected to be remitted. `Returned` orders expect **zero collection** and a return charge. |
| BR-04 | Expected fees always come from the rate card **in effect on the ship date**. Rate cards are versioned, never overwritten. |
| BR-05 | **Tolerance:** a variance with an absolute value ≤ PKR 5 (configurable) is auto-accepted as rounding. |
| BR-06 | A delivered order with no settlement after **SLA days** (default 10) after delivery becomes `Missing Settlement`. |
| BR-07 | Weight is billed on `max(actual weight, volumetric weight)`, rounded up to the courier's slab (e.g. 0.5 kg). |
| BR-08 | If the same tracking number appears in two settlement rows, the second row is flagged `Duplicate`. |
| BR-09 | Write-offs above the Finance limit (default PKR 10,000 per item) need Admin approval. |
| BR-10 | Closed periods are read-only. Corrections go into the next open period as adjustments. |
| BR-11 | Every status change, import and approval is written to an append-only audit log (user, timestamp, before/after). |
| BR-12 | Severity: **High** if variance ≥ PKR 1,000 or the order is missing; **Medium** if PKR 100–999; **Low** if below PKR 100. |

## 7. COD Reconciliation Logic

### 7.1 Order status → expectation

| Final status | Expected collection | Expected courier charges |
|---|---|---|
| Delivered | COD amount | Delivery fee + COD fee + tax |
| Returned (RTO) | 0 | Delivery fee + return fee + tax |
| Lost / Damaged by courier | 0 | 0, and the courier owes a claim (declared value) |
| Cancelled before dispatch | — | Excluded |

### 7.2 Matching & classification algorithm

```
for each order in period:
    row = find settlement by tracking_no, else by order_id
    if no row:
        if status == Delivered and days_since_delivery > SLA  → MISSING_SETTLEMENT
        else                                                  → PENDING
        continue
    if row seen before                                        → DUPLICATE_SETTLEMENT
    if row.collected != order.cod_amount (Delivered)          → COLLECTION_MISMATCH
    if row.status != order.status                             → STATUS_MISMATCH
    variance = actual_net_remittance - expected_net_remittance
    if |variance| <= tolerance                                → MATCHED
    elif any fee line > rate-card fee                         → OVERCHARGED_FEE
    elif unexplained deduction line present                   → UNEXPLAINED_DEDUCTION
    else                                                      → SHORT_REMITTANCE / EXCESS_REMITTANCE

for each settlement row with no matching order                → UNKNOWN_SHIPMENT
```

### 7.3 Exception types

| Code | Meaning | Default severity |
|---|---|---|
| `MISSING_SETTLEMENT` | Delivered but not remitted after the SLA | High |
| `SHORT_REMITTANCE` | Remitted less than expected | By amount |
| `EXCESS_REMITTANCE` | Remitted more than expected (must be reported for audit) | Low |
| `COLLECTION_MISMATCH` | Courier's collected amount ≠ order COD amount | By amount |
| `OVERCHARGED_FEE` | A fee is higher than the rate card | By amount |
| `WEIGHT_DISPUTE` | Billed weight slab is higher than the declared/volumetric weight | By amount |
| `UNEXPLAINED_DEDUCTION` | A deduction with no matching rule | By amount |
| `DUPLICATE_SETTLEMENT` | Same shipment settled/charged twice | High |
| `STATUS_MISMATCH` | Store says Delivered, courier says Returned (or the other way round) | High |
| `UNKNOWN_SHIPMENT` | Courier row with no matching order | Medium |

### 7.4 Status lifecycle

```
PENDING → MATCHED
        → EXCEPTION → UNDER_REVIEW → ACCEPTED
                                    → DISPUTED → RECOVERED
                                               → WRITTEN_OFF
```

## 8. Financial Calculations and Formulas

### 8.1 Definitions

| Symbol | Meaning |
|---|---|
| `COD` | Cash amount to be collected from the customer |
| `BW` | Billable weight = `ceil(max(actual, L×W×H / 5000) / slab) × slab` |
| `DF` | Delivery fee from the rate card for BW and zone |
| `CF` | COD fee = `COD × cod_fee_%` (subject to a minimum fee if the rate card has one) |
| `RF` | Return fee (RTO), from the rate card |
| `TAX` | `(DF + CF + RF) × tax_%` on the courier service charges |
| `COGS` | Product cost + packaging |

### 8.2 Core formulas

```
Expected Courier Charges (Delivered) = DF + CF + TAX
Expected Courier Charges (Returned)  = DF + RF + TAX
Expected Net Remittance  (Delivered) = COD − (DF + CF + TAX)
Expected Net Remittance  (Returned)  = −(DF + RF + TAX)      # payable by seller / netted off

Remittance Variance  = Actual Net Remittance − Expected Net Remittance   (negative = leak)
Fee Overcharge       = Σ max(0, Charged Fee_i − Rate-card Fee_i)
Unexplained Deduction= Collected − Actual Remittance − Σ Itemised Charges

Delivered Order Margin = COD − COGS − (DF + CF + TAX)
Returned Order Loss    = −(DF + RF + TAX + Packaging + Damage Write-off)
True Net Profit        = Σ Delivered Margins + Σ Returned Losses − Σ Unrecovered Leaks

Leak Rate %            = Σ Unrecovered Variances / Σ Expected Remittance × 100
RTO Rate %             = Returned Orders / Dispatched Orders × 100
Recovery Rate %        = Recovered Amount / Disputed Amount × 100
Effective Courier Cost % = Σ Courier Charges / Σ Delivered COD × 100
```

### 8.3 Worked example

**Rate card (Courier A):** 0–0.5 kg = PKR 150, each extra 0.5 kg = PKR 50 · COD fee 2% · RTO fee PKR 100 · tax 16% on charges · tolerance PKR 5.

| Order | Status | COD | Weight | COGS |
|---|---|---|---|---|
| #1001 | Delivered | 3,000 | 0.4 kg | 1,500 |
| #1002 | Delivered | 5,000 | 1.2 kg | 2,800 |
| #1003 | Returned | 2,500 | 0.5 kg | 1,200 (restocked) |
| #1004 | Delivered | 1,800 | 0.3 kg | 900 |

**Expected values:**

| Order | DF | CF | RF | TAX 16% | Expected Charges | Expected Remittance |
|---|---|---|---|---|---|---|
| #1001 | 150 | 60 | – | 33.60 | 243.60 | **2,756.40** |
| #1002 | 250 (1.5 kg slab) | 100 | – | 56.00 | 406.00 | **4,594.00** |
| #1003 | 150 | – | 100 | 40.00 | 290.00 | **−290.00** |
| #1004 | 150 | 36 | – | 29.76 | 215.76 | **1,584.24** |

**Courier settlement received:**

| Order | Actual Remittance | Variance | Result |
|---|---|---|---|
| #1001 | 2,754.00 | −2.40 | ✅ `MATCHED` (within tolerance) |
| #1002 | 4,507.00 | −87.00 | ⚠️ `WEIGHT_DISPUTE` — billed as 2.0 kg (DF 300) and COD fee charged at 2.5% instead of 2% (charges 493.00 vs 406.00) |
| #1003 | −390.00 | −100.00 | ⚠️ `OVERCHARGED_FEE` — RTO charged twice |
| #1004 | *(not in file, 14 days)* | −1,584.24 | 🔴 `MISSING_SETTLEMENT` |

**Leak summary:** Expected 8,644.64 · Received 6,871.00 · **Leak PKR 1,773.64 (20.5%)**, of which PKR 1,771.24 is disputable (#1001 is within tolerance).

**True margin (assuming everything is recovered):**
`(3,000−1,500−243.60) + (5,000−2,800−406.00) + (1,800−900−215.76) − 290.00 = PKR 3,444.64`
Revenue looks like PKR 9,800, but true profit is PKR 3,444.64 (35.1% of delivered COD), and it falls to PKR 1,671.00 if no leak is recovered.

## 9. MVP Feature Scope

### In scope (MVP)
| # | Feature |
|---|---|
| F1 | Email/password authentication with 4 roles (RBAC) |
| F2 | Business, courier & versioned rate-card setup |
| F3 | CSV/XLSX upload of orders and courier settlements, with column mapping and validation |
| F4 | Reconciliation engine (matching, expected values, variance, exception typing) |
| F5 | Exceptions queue: filter by type, courier, severity, date; bulk actions |
| F6 | Dispute tracking (notes, status, recovered amount, write-off approval) |
| F7 | Dashboard: Expected vs Received, Leak PKR, Leak %, RTO %, Recovery % |
| F8 | Margin reports by order, SKU, courier and city |
| F9 | Period close/lock and audit log |
| F10 | Export exceptions and reports to CSV |

### Out of scope (post-MVP)
Live courier/Shopify/WooCommerce API sync, automatic dispute emails to couriers, bank statement matching, multi-currency, ML-based RTO prediction, mobile app, payouts and invoicing.

## 10. Data Requirements

### 10.1 Entities

| Entity | Key fields |
|---|---|
| **Business** | id, name, currency, tolerance, settlement_sla_days, writeoff_limit |
| **User** | id, business_id, name, email, role, status |
| **Courier** | id, business_id, name, code |
| **RateCard** | id, courier_id, effective_from, effective_to, slab_kg, base_fee, extra_slab_fee, cod_fee_pct, cod_fee_min, rto_fee, tax_pct, zone |
| **Order** | id, order_id, order_date, customer_city, cod_amount, cogs, weight_kg, dimensions, courier_id, tracking_no, status, delivered_at |
| **OrderItem** | order_id, sku, qty, unit_price, unit_cost |
| **SettlementBatch** | id, courier_id, batch_ref, settlement_date, total_amount, file_name, uploaded_by |
| **SettlementLine** | batch_id, tracking_no, order_ref, courier_status, collected_amount, delivery_fee, cod_fee, rto_fee, tax, other_deduction, net_amount, billed_weight |
| **ReconciliationResult** | order_id, settlement_line_id, expected_net, actual_net, variance, exception_type, severity, status |
| **Dispute** | id, result_id, raised_by, raised_at, claim_amount, recovered_amount, status, notes |
| **Period** | id, month, status (open/closed), closed_by, closed_at |
| **AuditLog** | id, user_id, entity, entity_id, action, before, after, timestamp |

### 10.2 Minimum import columns

**Orders file:** `order_id, order_date, tracking_no, courier, status, cod_amount, weight_kg, city, sku, qty, unit_cost`

**Settlement file:** `batch_ref, settlement_date, tracking_no, order_ref, status, collected_amount, delivery_fee, cod_fee, rto_fee, tax, other_deduction, net_amount, billed_weight`

### 10.3 Validation
- Required fields must be present. Amounts are numbers ≥ 0, except `net_amount`, which can be negative.
- Dates must be ISO or a mapped format. Future dates are rejected.
- Duplicate keys within a file are rejected with the row number.
- Re-uploading the same file (same hash) is blocked.
- Money is stored as fixed decimal (2 places), never as float.

## 11. Acceptance Criteria

| ID | Given / When / Then |
|---|---|
| AC-01 | **Given** a valid orders CSV with 1,000 rows, **when** Ops uploads it, **then** all rows are imported in under 30 s and a summary shows accepted/rejected counts with reasons. |
| AC-02 | **Given** a file with missing required columns, **when** it is uploaded, **then** the import is rejected and the missing columns are listed. |
| AC-03 | **Given** the worked example in §8.3, **when** reconciliation runs, **then** #1001 = `MATCHED`, #1002 = `WEIGHT_DISPUTE` (−87.00), #1003 = `OVERCHARGED_FEE` (−100.00), #1004 = `MISSING_SETTLEMENT` (−1,584.24), and total leak = PKR 1,773.64. |
| AC-04 | **Given** a variance of ≤ PKR 5, **then** the order is auto-`MATCHED`. A variance of PKR 5.01 raises an exception. |
| AC-05 | **Given** the same tracking number in two settlement lines, **then** the second line is flagged `DUPLICATE_SETTLEMENT`. |
| AC-06 | **Given** a rate card changed on the 15th, **then** orders shipped before the 15th use the old rates and later orders use the new rates. |
| AC-07 | **Given** a Viewer user, **when** they try to upload or edit, **then** the action is hidden in the UI and the API returns HTTP 403. |
| AC-08 | **Given** a write-off above the Finance limit, **then** it stays `Pending Approval` until an Admin approves it. |
| AC-09 | **Given** a disputed order that later appears in a settlement, **then** it is linked automatically and moves to `RECOVERED` with the recovered amount. |
| AC-10 | **Given** a closed period, **then** no record in it can be edited, and every attempt is denied and logged. |
| AC-11 | Dashboard totals (Expected, Received, Leak, Leak %, RTO %) are equal to the sum of the underlying order rows exactly, to 2 decimal places. |
| AC-12 | Every import, status change, dispute action and approval appears in the audit log with user and timestamp. |

---

### Phase Roadmap
- **Day 1 – Phase 1:** Problem & Scope *(this document)*
- **Phase 2+:** Architecture, data model, and implementation (not started; waiting for approval)
