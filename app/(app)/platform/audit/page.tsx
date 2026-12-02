"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, ScrollText } from "lucide-react";
import type { ApiError } from "@/lib/api/client";
import { downloadCsv } from "@/lib/format";
import { platform, type PlatformAuditRow } from "@/lib/platform/client";
import { Button, Card, DataTable, EmptyState, ErrorState, PageHead, SearchInput, TableSkeleton, type Column } from "@/components/ui";

export default function PlatformAudit() {
  const [rows, setRows] = useState<PlatformAuditRow[] | null>(null); const [error, setError] = useState<ApiError | null>(null); const [q, setQ] = useState("");
  const load = useCallback(() => { platform<PlatformAuditRow[]>("GET", "/audit").then(r => { setRows(r); setError(null); }).catch(setError); }, []);
  useEffect(() => { load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load]);
  const view = useMemo(() => (rows ?? []).filter(r => !q || [r.actor, r.action, r.target, r.detail ?? ""].some(x => x.toLowerCase().includes(q.toLowerCase()))), [rows, q]);
  const cols: Column<PlatformAuditRow>[] = [
    { key: "at", header: "Time", sort: r => r.at, render: r => new Date(r.at).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) },
    { key: "action", header: "Action", sort: r => r.action, render: r => <span className={/Failed|Rejected/.test(r.action) ? "neg strong" : /Approved/.test(r.action) ? "pos strong" : "strong"}>{r.action}</span> },
    { key: "target", header: "Business / target", sort: r => r.target, render: r => r.target },
    { key: "actor", header: "By", sort: r => r.actor, render: r => <>{r.actor}{r.ip && <div className="sub mono">{r.ip}</div>}</> },
    { key: "detail", header: "Detail", hideSm: true, render: r => <span className="muted">{r.detail || "—"}</span> },
  ];
  return <>
    <PageHead title="Platform Audit" sub="Platform-level events: business sign-ups, approvals, rejections and Super Admin sign-ins. Business-level activity is in each workspace's Audit Log."
      actions={<>
        <Link className="btn" href="/audit"><ScrollText size={16} />Workspace audit log</Link>
        <Button icon={<Download size={16} />} disabled={!view.length} onClick={() => downloadCsv("platform-audit.csv", view.map(r => ({ time: r.at, action: r.action, target: r.target, actor: r.actor, ip: r.ip ?? "", detail: r.detail ?? "" })))}>Export</Button>
      </>} />
    <Card pad={false}>
      <div className="toolbar"><SearchInput value={q} onChange={setQ} placeholder="Search action, business, person" /></div>
      {error ? <ErrorState error={error} onRetry={load} /> : !rows ? <TableSkeleton cols={5} /> :
        <DataTable rows={view} columns={cols} rowKey={r => r.id} initialSort={{ key: "at", dir: "desc" }} pageSize={25}
          empty={<EmptyState icon={<ScrollText size={22} />} title="No platform events yet" body="Sign-ups, approvals and Super Admin sign-ins appear here." />} />}
    </Card>
  </>;
}
