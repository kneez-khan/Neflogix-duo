"use client";
import { useState } from "react";
import { AlertCircle, CheckCircle2, FileUp } from "lucide-react";
import { parseCsv } from "@/lib/validation";
import { useMutation } from "@/lib/app-state";
import { Button, Modal } from "./ui";

/** CSV import with client-side checks (size, extension, required columns) before upload. Server re-validates every row. */
export function ImportModal({ title, endpoint, required, sample, onClose }: { title: string; endpoint: string; required: string[]; sample: string; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; rows: Record<string, string>[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ accepted: number; rejected: { row: number; reason: string }[]; note?: string } | null>(null);
  const { run, busy } = useMutation();

  async function onFile(f?: File) {
    setProblem(null); setFile(null); setResult(null);
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) return setProblem("Only .csv files are supported in this demo. (XLSX parsing is planned on the server.)");
    if (f.size > 5 * 1024 * 1024) return setProblem("File is larger than the 5 MB limit.");
    const { headers, rows } = parseCsv(await f.text());
    const missing = required.filter(c => !headers.includes(c));
    if (missing.length) return setProblem(`Missing required columns: ${missing.join(", ")}`);
    if (!rows.length) return setProblem("The file has a header row but no data rows.");
    setFile({ name: f.name, rows });
  }
  async function upload() {
    if (!file) return;
    const r = await run<{ accepted: number; rejected: { row: number; reason: string }[]; note?: string }>("POST", endpoint, { rows: file.rows }, undefined);
    if (r.ok) setResult(r.data);
  }
  const download = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([sample], { type: "text/csv" })); a.download = "template.csv"; a.click(); };

  return (
    <Modal title={title} sub="Upload a CSV file. Each row is validated before import." onClose={onClose}
      footer={result ? <Button variant="primary" onClick={onClose}>Done</Button> : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={upload} loading={busy} disabled={!file}>Import {file ? `${file.rows.length} rows` : ""}</Button></>}>
      {result ? (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="alert info"><CheckCircle2 size={16} style={{ flex: "none", marginTop: 2 }} /><span><b>{result.accepted}</b> rows accepted, <b>{result.rejected.length}</b> rejected.{result.note && <> {result.note}</>}</span></div>
          {result.rejected.length > 0 && <div className="calc">{result.rejected.slice(0, 8).map(r => <div key={r.row}><span>Row {r.row}</span><span className="neg">{r.reason}</span></div>)}<div><span>Total rejected</span><span>{result.rejected.length}</span></div></div>}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 14 }}>
          <label style={{ border: "1.5px dashed var(--border-strong)", borderRadius: 12, padding: 28, textAlign: "center", cursor: "pointer", background: "var(--surface-2)" }}>
            <FileUp size={26} className="muted" /><div style={{ fontWeight: 600, marginTop: 8 }}>{file ? file.name : "Choose a CSV file"}</div>
            <div className="muted" style={{ fontSize: 13 }}>{file ? `${file.rows.length} rows ready` : "Max 5 MB"}</div>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={e => onFile(e.target.files?.[0])} />
          </label>
          {problem && <div className="alert err" role="alert"><AlertCircle size={16} style={{ flex: "none", marginTop: 2 }} />{problem}</div>}
          <div className="muted" style={{ fontSize: 13 }}>Required columns: {required.map(c => <span key={c} className="tag" style={{ margin: "0 4px 4px 0" }}>{c}</span>)}</div>
          <div><Button size="sm" variant="ghost" onClick={download}>Download template</Button></div>
        </div>
      )}
    </Modal>
  );
}
