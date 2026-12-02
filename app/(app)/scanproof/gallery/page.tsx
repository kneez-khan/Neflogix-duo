"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Images } from "lucide-react";
import { useApi } from "@/lib/app-state";
import { STAGE_LABEL, type AttachmentDto, type ParcelStatus, type ProofDto, type ProofStage } from "@/lib/scanproof/model";
import { Badge, Card, EmptyState, ErrorState, FilterSelect, PageHead, SearchInput, Skeleton } from "@/components/ui";
import { EvidenceDisclaimer, ParcelStatusBadge, qs, VerifyBadge } from "@/components/scanproof/common";
import { EvidenceThumb, Lightbox } from "@/components/scanproof/evidence";

type Row = ProofDto & { orderNo: string; tracking: string; parcelStatus: ParcelStatus };
type Tile = AttachmentDto & { proof: Row };
const STAGES: (ProofStage | "")[] = ["", "packing", "dispatch", "delivery", "return"];

export default function GalleryPage() {
  const [stage, setStage] = useState<ProofStage | "">(""); const [ver, setVer] = useState(""); const [courier, setCourier] = useState(""); const [q, setQ] = useState("");
  const couriers = useApi<{ id: string; name: string }[]>("/scanproof/couriers");
  const { data, error, loading, retry } = useApi<Row[]>(`/scanproof/evidence?${qs({ stage, verification: ver, courier })}`);
  const tiles = useMemo<Tile[]>(() => (data ?? []).filter(p => !q || p.orderNo.toLowerCase().includes(q.toLowerCase()) || p.tracking.toLowerCase().includes(q.toLowerCase()))
    .flatMap(p => p.attachments.map(a => ({ ...a, proof: p }))), [data, q]);
  const confirmOnly = (data ?? []).filter(p => !p.attachments.length);
  const [open, setOpen] = useState<number | null>(null);

  return (
    <>
      <PageHead title="Parcel Proof Gallery" sub="Every evidence photo across parcels, by stage. Photos load through short-lived signed links." />
      <Card pad={false}>
        <div style={{ padding: "12px 16px 0" }}>
          <div className="sp-chips" role="group" aria-label="Stage">{STAGES.map(s => <button key={s || "all"} type="button" aria-pressed={stage === s} onClick={() => setStage(s)}>{s ? STAGE_LABEL[s] : "All stages"}</button>)}</div>
        </div>
        <div className="toolbar">
          <SearchInput value={q} onChange={setQ} placeholder="Search order or tracking ID" />
          <FilterSelect label="Review" value={ver} onChange={setVer} options={[{ value: "", label: "Any review state" }, { value: "unreviewed", label: "Not reviewed" }, { value: "verified", label: "Verified" }, { value: "rejected", label: "Rejected" }]} />
          <FilterSelect label="Courier" value={courier} onChange={setCourier} options={[{ value: "", label: "All couriers" }, ...(couriers.data ?? []).map(c => ({ value: c.id, label: c.name }))]} />
          {data && <span className="muted" style={{ fontSize: 13 }}>{tiles.length} photo{tiles.length === 1 ? "" : "s"} · {data.length} record{data.length === 1 ? "" : "s"}</span>}
        </div>
        <div className="card-b">
          {error ? <ErrorState error={error} onRetry={retry} />
            : loading && !data ? <div className="sp-gallery">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} h={130} />)}</div>
            : !tiles.length ? <EmptyState icon={<Images size={22} />} title="No evidence photos yet" body="Photos appear here when staff record packing, dispatch, delivery or return proof from the scanner or a parcel page." />
            : <div className="sp-gallery">{tiles.map((t, i) => <div key={t.id}>
                <EvidenceThumb a={t} onOpen={() => setOpen(i)} />
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6, marginTop: 6, fontSize: 12.5, alignItems: "center" }}>
                  <Link href={`/scanproof/parcels?id=${t.parcelId}`} className="strong">{t.proof.orderNo}</Link>
                  <Badge tone={t.proof.verification === "verified" ? "pos" : t.proof.verification === "rejected" ? "neg" : ""}>{STAGE_LABEL[t.stage].replace(" proof", "")}</Badge>
                </div>
              </div>)}</div>}
          {confirmOnly.length > 0 && <div className="alert warn" style={{ marginTop: 16 }}><span><b>{confirmOnly.length}</b> delivery record{confirmOnly.length === 1 ? " is" : "s are"} a courier confirmation with no photo: {confirmOnly.slice(0, 8).map(p => p.orderNo).join(", ")}{confirmOnly.length > 8 ? "…" : ""}.</span></div>}
          <div style={{ marginTop: 16 }}><EvidenceDisclaimer compact /></div>
        </div>
      </Card>
      {open !== null && <Lightbox items={tiles} index={open} onClose={() => setOpen(null)} context={a => { const t = a as Tile; return <>
        <dt>Parcel</dt><dd><a href={`/scanproof/parcels?id=${t.parcelId}`} style={{ color: "#a5b0ff" }}>{t.proof.orderNo}</a> · <span className="mono">{t.proof.tracking}</span></dd>
        <dt>Parcel status</dt><dd><ParcelStatusBadge s={t.proof.parcelStatus} /></dd>
        <dt>Review</dt><dd><VerifyBadge v={t.proof.verification} />{t.proof.verifiedBy && <> by {t.proof.verifiedBy}</>}</dd>
        {t.proof.condition && <><dt>Condition</dt><dd>{t.proof.condition}</dd></>}
        {t.proof.notes && <><dt>Notes</dt><dd>{t.proof.notes}</dd></>}
      </>; }} />}
    </>
  );
}
