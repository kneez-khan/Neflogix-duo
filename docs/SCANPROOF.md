# MarginX ScanProof

QR-based parcel scanning, photo evidence and dispute support, built into the MarginX COD Reconciliation portal.

## 1. What it does

1. Every eligible order gets a **parcel** and an opaque **QR code**: automatically on order import, or from the QR Generator / Bulk QR pages.
2. Labels are printed on A4 sheets (3 × 7, 63.5 × 38.1 mm) or 100 × 150 mm thermal labels.
3. Staff scan the label at each **checkpoint**: packing, courier handover, delivery and return. Each scan is verified on the server and logged with the staff member, the time and the device.
4. At each checkpoint staff record **proof**: photos plus condition, courier, tracking number, return reason and so on. Recording proof moves the parcel through its lifecycle. Invalid moves are rejected.
5. Finance/Admin **review** evidence and mark it verified or rejected. A reviewer can never verify their own upload.
6. **Disputes** bundle the parcel's evidence, scans, timeline, staff activity and COD reconciliation result automatically. They can be exported as a self-contained HTML report.

### Evidence is not proof

A photo or scan shows what a person recorded at a moment in time. ScanProof never treats it as proof of delivery on its own. It keeps these separate:

| Concept | Where it shows | Meaning |
|---|---|---|
| **Uploaded evidence** | Proof record, source "Uploaded evidence" | Photo taken by our staff |
| **Courier-provided evidence** | Source "Courier-provided evidence" | Photo supplied by the courier |
| **Courier confirmation** | Source "Courier confirmation (no photo)" | Courier's claim only. Flagged as an evidence gap and never counted as photo evidence |
| **Courier-reported delivery** | Parcel status "Delivered (courier-reported)" | Lifecycle state, not verification |
| **Reviewer verification** | "Evidence verified / rejected" badge | A Finance/Admin reviewer checked the photos for consistency. This doesn't certify physical delivery |

## 2. Where the code lives

| Layer | Path |
|---|---|
| Domain model (statuses, transitions, permissions, DTOs) | `lib/scanproof/model.ts` |
| API routes `/api/v1/scanproof/*` | `lib/scanproof/server.ts` (dispatched from `lib/mock/server.ts`) |
| Persistence (IndexedDB) + crypto helpers | `lib/scanproof/store.ts` |
| Browser helpers (compression, signed-link images, QR rendering) | `lib/scanproof/client.ts` |
| UI components | `components/scanproof/*` |
| Pages | `app/(app)/scanproof/**` |
| Styles | `app/scanproof.css` |
| Production schema | `supabase/migrations/20261202000000_scanproof.sql` |
| Tests | `tests/scanproof.test.ts` (`npm run test:scanproof`) |

**Runtime note.** Like the rest of MarginX in `API_MODE=mock`, the API runs in the browser behind the same request pipeline and error envelope as the planned server. ScanProof records and evidence files persist in **IndexedDB**, so they survive reloads. The core demo dataset (orders, couriers, reconciliation) is regenerated on each load from a fixed seed, so order IDs stay stable. If IndexedDB is unavailable (some private windows), the store falls back to memory and the Settings page shows a warning. The Supabase migration is the production equivalent: same tables and rules, enforced by Postgres RLS and triggers.

## 3. Pages

| # | Page | Route | Roles |
|---|---|---|---|
| 1 | ScanProof Overview | `/scanproof` | all |
| 2 | QR Code Generator | `/scanproof/qr` | Admin, Ops, Warehouse (print only) |
| 3 | Bulk QR & Labels | `/scanproof/qr/bulk` → `/scanproof/labels` | Admin, Ops, Warehouse (print only) |
| 4 | Live Parcel Scanner | `/scanproof/scan` | Admin, Ops, Warehouse, Courier |
| 5 | Parcel Details | `/scanproof/parcels?id=…` | all (evidence hidden from Viewer) |
| 6 | Parcel Proof Gallery | `/scanproof/gallery` | Admin, Finance, Ops, Warehouse, Courier |
| 7 | Parcel Activity Timeline | `/scanproof/timeline` | all |
| 8 | Dispute Evidence Center | `/scanproof/disputes` | Admin, Finance (manage), Ops (view) |
| 9 | Scan History | `/scanproof/history` | Admin, Finance, Ops, Warehouse, Courier |
| 10 | Scan Analytics | `/scanproof/analytics` | Admin, Finance, Ops, Viewer |
| 11 | ScanProof Settings | `/scanproof/settings` | Admin |

Integrations in existing pages: the **Orders** drawer and the **Discrepancies** case drawer show a ScanProof evidence panel (parcel status, photos, gaps, disputes, Generate QR). Warehouse and Courier Staff sign in straight to the scanner. On phones the bottom bar becomes Scan / Parcels / History / Gallery.

## 4. Roles & permissions

New roles: **Warehouse Staff** (`warehouse`) and **Courier Staff** (`courier`, bound to one courier company via `users.courierId`). "Super Admin" maps to the existing **Admin** role.

| Capability | Admin | Finance | Ops | Viewer | Warehouse | Courier |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Generate / regenerate / revoke QR | ✅ | | ✅ | | | |
| Print labels, download QR | ✅ | | ✅ | | ✅ | |
| Scan parcels | ✅ | | ✅ | | ✅ | ✅ own courier |
| Packing / return proof | ✅ | | ✅ | | ✅ | |
| Dispatch (handover) proof | ✅ | | ✅ | | ✅ | ✅ own courier |
| Delivery proof & delivery statuses | ✅ | | ✅ | | | ✅ own courier |
| View evidence photos | ✅ | ✅ | ✅ | | ✅ | ✅ own courier |
| Verify / reject evidence | ✅ | ✅ | | | | |
| View disputes | ✅ | ✅ | ✅ | | | |
| Manage disputes | ✅ | ✅ | | | | |
| Remove evidence (soft), settings | ✅ | | | | | |
| COD / finance pages and APIs | per existing matrix | | | | ❌ | ❌ |

Every rule is enforced in `lib/scanproof/server.ts`. The UI only hides controls. Warehouse and Courier Staff get `403` from every non-ScanProof API, and every denial is written to the audit log.

## 5. Parcel lifecycle

```
QR_GENERATED → AWAITING_PACKING → PACKING_PROOF_UPLOADED* → READY_FOR_DISPATCH → HANDED_OVER* → IN_TRANSIT
  → OUT_FOR_DELIVERY ⇄ DELIVERY_FAILED → DELIVERED (needs delivery proof)
  IN_TRANSIT / DELIVERY_FAILED / DELIVERED → RETURN_INITIATED → RETURNED_TO_WAREHOUSE (needs return proof)
  any → DISPUTED (opening a dispute) → previous status (when the dispute is resolved)
* reached automatically when the matching proof is recorded
```

The full transition table, with the roles and proof each move requires, is `TRANSITIONS` / `PROOF_TRANSITION` in `lib/scanproof/model.ts`.

## 6. API (`/api/v1/scanproof`)

| Method | Path | Purpose | Permission |
|---|---|---|---|
| GET | `/health` | Storage persistence, settings | view |
| GET/PATCH | `/settings` | Workflow settings | PATCH: admin |
| GET | `/couriers`, `/staff` | Filter / assignment lists | view / dispute:view |
| GET | `/orders` | Orders with QR state | view |
| GET | `/qr` | QR register | view |
| POST | `/qr` | Generate one QR | qr:manage |
| POST | `/qr/bulk` | Generate up to 500 | qr:manage |
| POST | `/qr/:id/revoke`, `/qr/:id/regenerate` | Revoke / reissue (reason required) | qr:manage |
| POST | `/qr/labels` | Decrypt payloads for printing (audited) | qr:print |
| POST | `/scan` | Validate a scan; returns result, parcel, checks, allowed transitions | scan |
| GET | `/scans` | Scan history with device logs | view (scoped) |
| GET | `/parcels`, `/parcels/:id` | List / detail (proofs, timeline, scans, QR versions, history, disputes) | view (scoped) |
| POST | `/parcels/:id/status` | Lifecycle transition | per transition |
| POST | `/parcels/:id/proofs` | Record proof with photos | per stage |
| POST | `/proofs/:id/attachments` | Add photos to an unreviewed proof | owner or admin |
| POST | `/proofs/:id/verify` | Verify / reject | evidence:verify |
| GET | `/attachments/:id/link` | Signed, expiring link | evidence:view |
| GET | `/files/:fileId?exp&sig` | Evidence bytes (signature bound to user) | evidence:view |
| POST | `/attachments/:id/delete` | Soft delete (reason, legal hold) | admin |
| GET | `/evidence` | Gallery feed | evidence:view |
| GET/POST | `/disputes` | List / open (evidence auto-attached) | view / manage |
| GET/PATCH | `/disputes/:id` | Evidence bundle / note, assign, status | view / manage |
| GET | `/by-order/:orderId` | Integration summary for Orders & Discrepancies | view |
| GET | `/analytics` | All dashboard metrics, from records | analytics |

Errors use the standard MarginX envelope (`400` validation with `fields`, `403`, `404` also for out-of-scope records, `409`, `422` business rule, `429` with `retry-after`).

## 7. Security & evidence integrity

- **QR tokens:** the payload is `MXP1.` plus 128 random bits (base64url). It holds no order, customer or COD data. Stored as a SHA-256 hash (unique index) for lookup, plus an AES-GCM-encrypted copy (non-extractable key) for reprinting. At most one active QR per parcel. Revoked codes scan as **revoked**.
- **Scan validation (server-side):** format → hash lookup → revocation → courier scope → duplicate window (same user, parcel, QR version and checkpoint; default 120 s). Only a SHA-256 hash of the scanned code is logged.
- **Uploads:** JPEG/PNG/WebP only, checked by magic bytes, and the declared type must match the content. Limits: 15 MB per original, 2.5 MB stored, 8 photos per record. File names are sanitised and identical photos are rejected. The browser re-encodes images before upload, which strips EXIF/GPS.
- **Private evidence:** files are served only through HMAC-SHA256 signed links bound to the viewing user and an expiry (default 300 s).
- **Integrity:** SHA-256 per file (shown in the viewer and in reports). Proofs lock once reviewed, and a reviewer can't verify their own upload. Evidence is soft-deleted only, with a reason; deletion is blocked while a dispute is active (legal hold). An append-only evidence history records every change.
- **Rate limits (per user / min):** scan 40, upload 20, QR 30, link 240, other writes 60.
- **Audit:** every ScanProof write, every rejected or duplicate scan, and every permission denial goes to the existing audit log (category `ScanProof`).

## 8. Testing

### Automated: `npm run test:scanproof`

`tests/scanproof.test.ts` drives the real API stack (auth → RBAC → ScanProof → audit) in Node. Result on 2026-12-02: **15 / 15 passing**.

| Area | Covered by |
|---|---|
| QR generation & scanning | permission, one active QR per parcel, opaque payload (no order / tracking / name / phone / COD), cancelled orders refused |
| Bulk QR | duplicates, cancelled and unknown IDs skipped; 500 cap |
| Invalid & revoked QR | malformed and unknown tokens → `invalid`; revoked label → `revoked`; reprinted label → `accepted` |
| Duplicate scans | same user, checkpoint and QR inside the window → `duplicate`; other checkpoint / other user / new label → accepted |
| Image upload & retrieval | type spoofing, non-image, SVG and oversize rejected; same photo twice rejected; filename sanitised; stored bytes identical to the upload |
| Signed links | wrong user, tampered expiry and expired links rejected; Viewer denied |
| Role permissions | every role tested on at least one allowed and one denied action; Warehouse/Courier blocked from `/orders`, `/discrepancies`, `/dashboard/summary`, `/settlements` |
| Lifecycle | skipping ahead rejected; proof required before Delivered; failure reason required |
| Courier handover | courier can't hand over to another company; courier sees only their company's parcels |
| Dispute integration | evidence auto-attached; one open dispute per parcel; legal hold; resolution note required; status restored on resolve; soft-deleted photo hidden from non-admins |
| COD / order integration | order import auto-issues a QR; parcel carries the reconciliation result; audit log entries |
| Analytics | counts match records; courier-confirmation deliveries aren't counted as photo evidence |
| API security | rate limit returns 429; settings admin-only and validated |

Also run: `npx tsc --noEmit` (clean) and `next build` (all 12 ScanProof routes compile and prerender).

### Manual checklist (device-dependent, not automatable here)

| # | Check | Expected |
|---|---|---|
| M1 | Open `/scanproof/scan` on an Android phone over **HTTPS**, tap Start camera | Rear camera starts; the frame shows a scan line |
| M2 | Same on iPhone Safari | Starts (playsinline); scanning uses native BarcodeDetector on Safari 17+, jsQR otherwise |
| M3 | Deny camera permission | "Camera permission blocked" message; manual entry still works |
| M4 | Open over plain HTTP from another device | "Camera needs a secure connection" message |
| M5 | Switch camera / flashlight buttons | Shown only when the device supports them |
| M6 | Scan a printed A4 label and a thermal label | Accepted; green flash and beep |
| M7 | Scan the same label again within 2 min at the same checkpoint | Amber "Duplicate" result |
| M8 | "Take photo" on a phone | Opens the camera; preview shows the compressed size |
| M9 | Print A4 sheet at 100 %, no margins | 21 labels align to 63.5 × 38.1 mm stock |
| M10 | Resize to 360 px wide | No horizontal scroll; bottom bar shows Scan; lightbox stacks details under the photo |
| M11 | Dark theme | All ScanProof pages readable; labels stay black on white |
| M12 | Reload after recording evidence | Parcels, photos and timeline still there (IndexedDB) |

Manual checks M1–M12 were **not** run in this session. They need real devices and a printer.

## 9. Demo accounts

Password `Demo@1234`: `admin@demo.pk`, `finance@demo.pk`, `ops@demo.pk`, `viewer@demo.pk`, **`warehouse@demo.pk`** (Warehouse Staff), **`courier@demo.pk`** (Courier Staff, SwiftEx Logistics).

ScanProof ships with **no pre-seeded parcels or evidence**. Start from QR Generator → Generate, print or open the label, then scan it.
