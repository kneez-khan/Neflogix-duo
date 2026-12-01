"use client";
import { useMemo, useState } from "react";
import { Plus, Receipt } from "lucide-react";
import { rangeQuery, useApi, useApp, useMutation } from "@/lib/app-state";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { date, pkr } from "@/lib/format";
import { validate, v } from "@/lib/validation";
import { DEMO_TODAY } from "@/lib/mock/data";
import type { Expense, ExpenseCategory } from "@/lib/types";
import { Badge, Button, Card, DataTable, DemoNote, EmptyState, ErrorState, Field, FilterSelect, Kpi, KpiSkeletons, Modal, PageHead, SearchInput, TableSkeleton, useForm, type Column } from "@/components/ui";
import { Donut } from "@/components/charts";

const CATS: ExpenseCategory[] = ["Packaging", "Damage write-off", "Warehouse", "Marketing", "Software", "Other"];
const CAT_COLOR: Record<string, string> = { Packaging: "var(--c1)", "Damage write-off": "var(--neg)", Warehouse: "var(--c2)", Marketing: "var(--c3)", Software: "var(--c4)", Other: "var(--c5)" };

export default function ExpensesPage() {
  const { range } = useApp(); const { session } = useAuth();
  const { data, error, loading, retry } = useApi<Expense[]>(`/expenses?${rangeQuery(range)}`);
  const [q, setQ] = useState(""); const [cat, setCat] = useState(""); const [adding, setAdding] = useState(false);
  const rows = useMemo(() => (data ?? []).filter(e => (!cat || e.category === cat) && (!q || [e.description, e.orderRef ?? "", e.category].some(x => x.toLowerCase().includes(q.toLowerCase())))), [data, q, cat]);
  const total = rows.reduce((s, e) => s + e.amount, 0);
  const byCat = CATS.map(c => ({ label: c, value: Math.round((data ?? []).filter(e => e.category === c).reduce((s, e) => s + e.amount, 0)), color: CAT_COLOR[c] })).filter(x => x.value);
  const create = can(session?.user.role, "expense:create");

  const cols: Column<Expense>[] = [
    { key: "date", header: "Date", sort: e => e.date, render: e => date(e.date) },
    { key: "category", header: "Category", sort: e => e.category, render: e => <Badge><i style={{ background: CAT_COLOR[e.category] }} />{e.category}</Badge> },
    { key: "desc", header: "Description", render: e => <><div>{e.description}</div><div className="sub">by {e.createdBy}</div></> },
    { key: "ref", header: "Related order", hideSm: true, render: e => e.orderRef ? <span className="mono">{e.orderRef}</span> : <span className="faint">—</span> },
    { key: "amount", header: "Amount", align: "right", sort: e => e.amount, render: e => <span className="strong">{pkr(e.amount)}</span> },
  ];

  return (
    <>
      <PageHead title="Expenses" sub="Operating costs that reduce your true margin"
        actions={create && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)}>Add expense</Button>} />
      <DemoNote />
      {error ? <div className="card"><ErrorState error={error} onRetry={retry} /></div> : <>
        <div className="grid two" style={{ marginBottom: 16 }}>
          <div className="grid half" style={{ alignContent: "start" }}>
            {loading ? <KpiSkeletons n={2} /> : <>
              <Kpi label="Total expenses" value={pkr(total)} sub={`${rows.length} records`} icon={<Receipt size={16} />} />
              <Kpi label="Largest category" value={byCat.sort((a, b) => b.value - a.value)[0]?.label ?? "—"} sub={byCat[0] ? pkr(byCat[0].value) : ""} />
            </>}
          </div>
          <Card title="By category">{loading ? <TableSkeleton rows={3} cols={2} /> : byCat.length ? <Donut data={byCat} size={140} /> : <EmptyState title="No expenses" body="Nothing recorded in this period." />}</Card>
        </div>
        <Card pad={false}>
          <div className="toolbar">
            <SearchInput value={q} onChange={setQ} placeholder="Search description or order" />
            <FilterSelect label="Category" value={cat} onChange={setCat} options={[{ value: "", label: "All categories" }, ...CATS.map(c => ({ value: c, label: c }))]} />
          </div>
          {loading ? <TableSkeleton cols={5} /> : <DataTable rows={rows} columns={cols} rowKey={e => e.id} initialSort={{ key: "date", dir: "desc" }}
            empty={<EmptyState icon={<Receipt size={22} />} title={data?.length ? "No matching expenses" : "No expenses recorded"} body={data?.length ? "Try another category or search." : "Record packaging, warehouse and damage costs to see your true margin."}
              action={create && !data?.length ? <Button variant="primary" size="sm" onClick={() => setAdding(true)}>Add expense</Button> : undefined} />} />}
        </Card>
      </>}
      {adding && <ExpenseForm onClose={() => setAdding(false)} />}
    </>
  );
}

function ExpenseForm({ onClose }: { onClose: () => void }) {
  const { values, errors, setErrors, bind } = useForm({ date: DEMO_TODAY, category: "Packaging", amount: "", orderRef: "", description: "" });
  const { run, busy } = useMutation();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, {
      date: [v.required("Date"), v.date({ notFuture: DEMO_TODAY })], category: [v.required("Category")],
      amount: [v.required("Amount"), v.positiveAmount("Amount")], orderRef: [v.orderId()], description: [v.required("Description"), v.maxLen(140)],
    });
    setErrors(errs); if (Object.keys(errs).length) return;
    const r = await run("POST", "/expenses", { ...values, orderRef: values.orderRef.trim().toUpperCase() }, "Expense added");
    if (r.ok) onClose(); else setErrors(r.error.fields);
  }
  return (
    <Modal title="Add expense" sub="Recorded against the period of the expense date." onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="exp-form" loading={busy}>Save expense</Button></>}>
      <form id="exp-form" onSubmit={submit} noValidate className="form-grid">
        <Field label="Date" htmlFor="date" error={errors.date}><input className="input" type="date" max={DEMO_TODAY} {...bind("date")} /></Field>
        <Field label="Category" htmlFor="category" error={errors.category}><select className="select" {...bind("category")}>{CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Amount" htmlFor="amount" error={errors.amount}><div className="input-wrap"><span className="prefix">PKR</span><input className="input" inputMode="decimal" placeholder="0.00" {...bind("amount")} /></div></Field>
        <Field label="Related order (optional)" htmlFor="orderRef" error={errors.orderRef} hint="e.g. ZL-10452"><input className="input mono" {...bind("orderRef")} /></Field>
        <Field className="full" label="Description" htmlFor="description" error={errors.description}><input className="input" placeholder="What was this for?" {...bind("description")} /></Field>
      </form>
    </Modal>
  );
}
