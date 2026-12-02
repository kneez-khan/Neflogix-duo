"use client";
/**
 * Builds a self-contained HTML evidence report (images embedded, SHA-256 fingerprints listed)
 * that can be saved, emailed to a courier, or printed to PDF.
 */
import { pkr, TYPE_LABEL } from "@/lib/format";
import { loadEvidence } from "@/lib/scanproof/client";
import { DELIVERY_SOURCE_LABEL, STAGE_LABEL, STATUS_LABEL, VERIFY_LABEL, type DisputeDto, type ParcelDto, type ProofDto, type ScanDto, type TimelineDto } from "@/lib/scanproof/model";

export interface DisputeBundle {
  dispute: DisputeDto; parcel: ParcelDto; gaps: { stage: string; reason: string }[]; proofs: ProofDto[]; scans: ScanDto[]; timeline: TimelineDto[];
  staff: { name: string; role: string; actions: number; first: string; last: string }[];
  history: { id: string; at: string; entity: string; action: string; by: string; detail: string }[];
  recon: { type: string; status: string; variance: number; expectedNet: number; actualNet: number | null; batchRef?: string; explanation: string } | null;
  order: { orderNo: string; date: string; cod: number; status: string; city: string; product: string; qty: number; customer?: string } | null;
}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const t = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export async function buildEvidenceReport(b: DisputeBundle, generatedBy: string): Promise<string> {
  const imgs = new Map<string, string>();
  for (const p of b.proofs) for (const a of p.attachments) if (!a.deleted) { try { imgs.set(a.id, await loadEvidence(a.id)); } catch { /* listed without image */ } }
  const d = b.dispute; const p = b.parcel;
  const proofHtml = b.proofs.map(pr => `
    <section class="proof"><h3>${esc(STAGE_LABEL[pr.stage])} <span class="pill ${pr.verification}">${esc(VERIFY_LABEL[pr.verification])}</span></h3>
    <table class="kv"><tr><td>Recorded by</td><td>${esc(pr.createdBy)} (${esc(pr.createdByRole)}) · ${esc(t(pr.createdAt))}</td></tr>
    ${pr.condition ? `<tr><td>Condition</td><td>${esc(pr.condition)}</td></tr>` : ""}${pr.courierName ? `<tr><td>Courier</td><td>${esc(pr.courierName)}</td></tr>` : ""}
    ${pr.trackingNo ? `<tr><td>Tracking on handover</td><td>${esc(pr.trackingNo)}</td></tr>` : ""}${pr.deliverySource ? `<tr><td>Evidence source</td><td>${esc(DELIVERY_SOURCE_LABEL[pr.deliverySource])}</td></tr>` : ""}
    ${pr.deliveryReference ? `<tr><td>Courier reference</td><td>${esc(pr.deliveryReference)}</td></tr>` : ""}${pr.recipientName ? `<tr><td>Received by (as reported)</td><td>${esc(pr.recipientName)}</td></tr>` : ""}
    ${pr.returnReason ? `<tr><td>Return reason</td><td>${esc(pr.returnReason)}</td></tr>` : ""}${pr.issues?.length ? `<tr><td>Problems found</td><td>${esc(pr.issues.join(", "))}</td></tr>` : ""}
    ${pr.notes ? `<tr><td>Notes</td><td>${esc(pr.notes)}</td></tr>` : ""}${pr.verifiedBy ? `<tr><td>Review</td><td>${esc(VERIFY_LABEL[pr.verification])} by ${esc(pr.verifiedBy)} · ${esc(t(pr.verifiedAt!))}${pr.verificationNote ? ` · “${esc(pr.verificationNote)}”` : ""}</td></tr>` : ""}</table>
    <div class="photos">${pr.attachments.map(a => `<figure>${a.deleted ? `<div class="gone">Removed: ${esc(a.deletedReason)}</div>` : imgs.has(a.id) ? `<img src="${imgs.get(a.id)}" alt="">` : `<div class="gone">Image unavailable</div>`}
      <figcaption>${esc(a.uploadedBy)} · ${esc(t(a.uploadedAt))}<br><code>sha256 ${esc(a.sha256)}</code></figcaption></figure>`).join("")}</div></section>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Evidence report ${esc(d.ref)} · ${esc(p.orderNo)}</title>
<style>body{font:13px/1.5 Inter,Arial,sans-serif;color:#101828;max-width:960px;margin:24px auto;padding:0 20px}h1{font-size:22px;margin:0}h2{font-size:15px;margin:28px 0 8px;border-bottom:2px solid #101828;padding-bottom:4px}h3{font-size:14px;margin:0 0 8px}
.muted{color:#667085}.kv{border-collapse:collapse;width:100%}.kv td{padding:4px 8px;border-bottom:1px solid #e4e7ec;vertical-align:top}.kv td:first-child{width:200px;color:#667085}
.proof{border:1px solid #d0d5dd;border-radius:10px;padding:14px;margin:12px 0;break-inside:avoid}.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;margin-top:10px}
figure{margin:0}figure img{width:100%;border-radius:6px;border:1px solid #e4e7ec}figcaption{font-size:11px;color:#475467;word-break:break-all}.gone{padding:30px 10px;text-align:center;background:#f2f4f7;border-radius:6px;color:#667085}
.pill{font-size:11px;padding:2px 8px;border-radius:999px;background:#f2f4f7;font-weight:600}.pill.verified{background:#ecfdf3;color:#067647}.pill.rejected{background:#fef3f2;color:#b42318}
table.list{border-collapse:collapse;width:100%;font-size:12px}table.list th,table.list td{text-align:left;padding:5px 8px;border-bottom:1px solid #e4e7ec}table.list th{background:#f8f9fb}
.note{border:1px dashed #98a2b3;border-radius:8px;padding:10px 12px;background:#f8f9fb;font-size:12px}code{font-size:10.5px}@media print{body{margin:0}.proof{page-break-inside:avoid}}</style></head><body>
<p class="muted">MarginX ScanProof · Evidence report</p><h1>${esc(d.ref)} · ${esc(d.reason)}</h1>
<p class="muted">Generated ${esc(t(new Date().toISOString()))} by ${esc(generatedBy)} · Dispute status: <b>${esc(d.status)}</b>${d.assignee ? ` · Assigned to ${esc(d.assignee)}` : ""}</p>
<div class="note"><b>How to read this report.</b> Photos and scans are evidence recorded by staff or provided by the courier. On their own they don't prove physical delivery or contents. Uploaded evidence, courier confirmation and reviewer verification are listed separately. Each image's SHA-256 fingerprint lets the recipient check that the file wasn't altered after upload.</div>
<h2>Parcel & order</h2><table class="kv"><tr><td>Order</td><td>${esc(p.orderNo)}${b.order ? ` · ${esc(b.order.date)}` : ""}</td></tr><tr><td>Tracking</td><td>${esc(p.tracking)}</td></tr><tr><td>Courier</td><td>${esc(p.courierName)}</td></tr>
<tr><td>Contents</td><td>${esc(p.product)} × ${esc(p.qty)}</td></tr><tr><td>COD amount</td><td>${esc(pkr(p.cod))}</td></tr>${b.order?.customer ? `<tr><td>Customer</td><td>${esc(b.order.customer)} · ${esc(b.order.city)}</td></tr>` : ""}
<tr><td>Parcel status</td><td>${esc(STATUS_LABEL[p.status])}</td></tr><tr><td>Order status (courier file)</td><td>${esc(p.orderStatus)}</td></tr><tr><td>Amount in dispute</td><td>${esc(pkr(d.amount))}</td></tr></table>
${b.recon ? `<h2>COD reconciliation</h2><table class="kv"><tr><td>Result</td><td>${esc(TYPE_LABEL[b.recon.type] ?? b.recon.type)} · ${esc(b.recon.status)}</td></tr><tr><td>Expected net</td><td>${esc(pkr(b.recon.expectedNet))}</td></tr><tr><td>Actual net</td><td>${b.recon.actualNet === null ? "Not settled" : esc(pkr(b.recon.actualNet))}</td></tr><tr><td>Variance</td><td>${esc(pkr(b.recon.variance, { sign: true }))}</td></tr>${b.recon.batchRef ? `<tr><td>Settlement batch</td><td>${esc(b.recon.batchRef)}</td></tr>` : ""}<tr><td>Explanation</td><td>${esc(b.recon.explanation)}</td></tr></table>` : ""}
${b.gaps.length ? `<h2>Evidence gaps</h2><ul>${b.gaps.map(g => `<li><b>${esc(STAGE_LABEL[g.stage as keyof typeof STAGE_LABEL] ?? g.stage)}</b>: ${esc(g.reason)}</li>`).join("")}</ul>` : ""}
<h2>Evidence (${b.proofs.length} record${b.proofs.length === 1 ? "" : "s"})</h2>${proofHtml || "<p class='muted'>No evidence was recorded for this parcel.</p>"}
<h2>Scan log</h2>${b.scans.length ? `<table class="list"><tr><th>Time</th><th>Result</th><th>Checkpoint</th><th>Method</th><th>Staff</th></tr>${b.scans.map(s => `<tr><td>${esc(t(s.at))}</td><td>${esc(s.result)}</td><td>${esc(s.purpose)}</td><td>${esc(s.method)}</td><td>${esc(s.actor)} (${esc(s.actorRole)})</td></tr>`).join("")}</table>` : "<p class='muted'>No scans.</p>"}
<h2>Staff activity</h2>${b.staff.length ? `<table class="list"><tr><th>Staff member</th><th>Role</th><th>Actions</th><th>First</th><th>Last</th></tr>${b.staff.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.role)}</td><td>${s.actions}</td><td>${esc(t(s.first))}</td><td>${esc(t(s.last))}</td></tr>`).join("")}</table>` : "<p class='muted'>None.</p>"}
<h2>Timeline</h2><table class="list"><tr><th>Time</th><th>Event</th><th>By</th><th>Note</th></tr>${b.timeline.map(e => `<tr><td>${esc(t(e.at))}</td><td>${esc(e.event)}</td><td>${esc(e.actor)}</td><td>${esc(e.note ?? "")}</td></tr>`).join("")}</table>
<h2>Evidence modification history</h2>${b.history.length ? `<table class="list"><tr><th>Time</th><th>Action</th><th>By</th><th>Detail</th></tr>${b.history.map(h => `<tr><td>${esc(t(h.at))}</td><td>${esc(h.entity)} · ${esc(h.action)}</td><td>${esc(h.by)}</td><td>${esc(h.detail)}</td></tr>`).join("")}</table>` : "<p class='muted'>None.</p>"}
<h2>Investigation notes</h2><table class="list"><tr><th>Time</th><th>By</th><th>Note</th></tr>${d.notes.map(n => `<tr><td>${esc(t(n.at))}</td><td>${esc(n.by)}</td><td>${esc(n.text)}</td></tr>`).join("")}</table>
</body></html>`;
}
