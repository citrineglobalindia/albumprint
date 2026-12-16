import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertCircle, CheckCircle2, FileText, IndianRupee, Paperclip, Plus, Receipt, Scale, Trash2, Wallet } from "lucide-react";
import { PageHeader, KpiRow, Panel, Pill, SearchInput, CountTabs, PrimaryButton, OutlineButton, SlideOver, Pagination, Td, Th, tableCls, trCls, Field, inputCls, cx, type Kpi } from "../components/ui";
import { DateRangePicker, MultiSelect, SortTh, sortRows, type DateRange, type SortState } from "../components/controls";
import { ALL_TIME, inRangeOpt, isoLocal, rangeLabel } from "../components/pageKit";
import { ExportBtn } from "../components/listKit";
import { useToast } from "../components/Toast";
import { useStore } from "../lib/store";
import { ORDERS } from "../lib/data";
import { fmtDate, inr, inrShort } from "../lib/format";
import { downloadRows } from "../lib/exporters";
import { LABS, labName, profitOf } from "../lib/labs";
import {
  EXPENSES, EXPENSE_MODES, canManageExpenses, deleteExpense, expenseCategories, knownPayees, markPaid, openReceipt, attachReceipt, saveExpense, summarizeExpenses, totalOf,
  type Expense, type ExpenseInput, type ExpenseMode, type ExpenseStatus,
} from "../lib/expenses";

const TODAY_ISO = isoLocal(new Date());   // the real date (the demo calendar is fixed)
type Tab = "all" | "paid" | "pending" | "overdue";
type Form = { id?: string; date: string; category: string; payee: string; labId: string; orderId: string; description: string; amount: string; gst: string; status: ExpenseStatus; dueDate: string; mode: ExpenseMode | ""; txnRef: string; paidFrom: string; billNo: string };
const blank = (): Form => ({ date: TODAY_ISO, category: "Vendor payment", payee: "", labId: "", orderId: "", description: "", amount: "", gst: "", status: "paid", dueDate: "", mode: "UPI", txnRef: "", paidFrom: "", billNo: "" });
const formOf = (e: Expense): Form => ({ id: e.id, date: e.date, category: e.category, payee: e.payee ?? "", labId: e.labId ?? "", orderId: e.orderId ?? "", description: e.description ?? "", amount: String(e.amount), gst: e.gst ? String(e.gst) : "",
  status: e.status, dueDate: e.dueDate ?? "", mode: e.mode ?? "", txnRef: e.txnRef ?? "", paidFrom: e.paidFrom ?? "", billNo: e.billNo ?? "" });
const today = () => new Date().toISOString().slice(0, 10);
const isOverdue = (e: Expense) => e.status === "pending" && !!e.dueDate && e.dueDate < today();
const payeeOf = (e: Expense) => e.payee || (e.labId ? labName(e.labId) : "—");

export default function Expenses() {
  useStore();
  const [toast, show] = useToast();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [fCat, setFCat] = useState<string[]>([]);
  const [fMode, setFMode] = useState<string[]>([]);
  const [range, setRange] = useState<DateRange>(ALL_TIME());
  const [sort, setSort] = useState<SortState>({ key: "date", dir: -1 });
  const [page, setPage] = useState(1);
  const [f, setF] = useState<Form | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ id: string; date: string; mode: ExpenseMode; txnRef: string; paidFrom: string } | null>(null);
  const [delId, setDelId] = useState<string | null>(null);

  if (!canManageExpenses()) return <><PageHeader title="Expenses" subtitle="Other expenses and vendor payments" /><p className="rounded-2xl border border-dashed border-line bg-white p-10 text-center text-sm text-sub">Only Admin and Accounts can see and record expenses.</p></>;

  const inRange = EXPENSES.filter((e) => inRangeOpt(e.date, range));
  const base = inRange.filter((e) => {
    const t = q.trim().toLowerCase();
    if (t && !`${e.code ?? ""} ${e.category} ${payeeOf(e)} ${e.description ?? ""} ${e.txnRef ?? ""} ${e.billNo ?? ""} ${e.orderId ?? ""} ${e.paidFrom ?? ""}`.toLowerCase().includes(t)) return false;
    if (fCat.length && !fCat.includes(e.category)) return false;
    if (fMode.length && !(e.mode && fMode.includes(e.mode))) return false;
    return true;
  });
  const inTab = (e: Expense, t: Tab) => t === "all" || (t === "overdue" ? isOverdue(e) : e.status === t);
  const list = sortRows(base.filter((e) => inTab(e, tab)), sort, (e, k) => {
    switch (k) { case "code": return e.code ?? ""; case "category": return e.category.toLowerCase(); case "payee": return payeeOf(e).toLowerCase(); case "amount": return totalOf(e); case "mode": return e.mode ?? ""; case "status": return e.status; default: return e.date; }
  });
  const pageSize = 15;
  const rows = list.slice((page - 1) * pageSize, page * pageSize);
  const sum = summarizeExpenses(base);

  // net profit for the same period: order profit (billing − purchase) minus the other expenses (lab-linked ones are purchase payments already counted)
  const ordersIn = ORDERS.filter((o) => o.hold !== "Cancelled" && inRangeOpt(o.pendingAt, range));
  const gross = Math.round(ordersIn.reduce((s, o) => s + profitOf(o).profit, 0) * 100) / 100;
  const operating = Math.round(base.filter((e) => !e.labId).reduce((s, e) => s + totalOf(e), 0) * 100) / 100;
  const net = Math.round((gross - operating) * 100) / 100;
  const kpis: Kpi[] = [
    { label: "Total expenses", value: inrShort(sum.total), icon: IndianRupee, tone: "orange", invert: true, hint: `${sum.count} entries` },
    { label: "Paid", value: inrShort(sum.paid), icon: CheckCircle2, tone: "green" },
    { label: "Pending (payable)", value: inrShort(sum.pending), icon: Wallet, tone: "amber", invert: true, hint: sum.overdue ? `${sum.overdue} overdue` : undefined },
    { label: "GST paid", value: inrShort(sum.gst), icon: Receipt, tone: "blue" },
    { label: "Net profit", value: inrShort(net), icon: Scale, tone: net >= 0 ? "teal" : "red", hint: `Order profit ${inr(gross)} − expenses ${inr(operating)}` },
  ];
  const monthly = (() => {
    const m = new Map<string, number>(); base.forEach((e) => m.set(e.date.slice(0, 7), (m.get(e.date.slice(0, 7)) ?? 0) + totalOf(e)));
    return [...m.entries()].sort().slice(-12).map(([k, v]) => ({ month: new Date(`${k}-15`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" }), amount: Math.round(v) }));
  })();

  const open = (e?: Expense) => { setF(e ? formOf(e) : blank()); setFile(null); setErr(""); setViewId(null); };
  const submit = async () => {
    if (!f) return;
    const input: ExpenseInput & { id?: string } = { id: f.id, date: f.date, category: f.category, payee: f.payee, labId: f.labId || undefined, orderId: f.orderId || undefined, description: f.description,
      amount: Number(f.amount), gst: f.gst === "" ? 0 : Number(f.gst), status: f.status, dueDate: f.dueDate || undefined, mode: f.mode || undefined, txnRef: f.txnRef, paidFrom: f.paidFrom, billNo: f.billNo };
    setBusy(true); setErr("");
    const r = await saveExpense(input, file);
    setBusy(false);
    if (!r.ok) { setErr(r.msg); return; }
    setF(null); show(r.msg);
  };
  const exportRows = (fmt: "Excel" | "PDF") => void downloadRows(fmt, "expenses", [
    ["Code", "Date", "Category", "Paid to", "Description", "Amount", "GST", "Total", "Status", "Due", "Mode", "Transaction ID", "Paid from", "Bill no.", "Order", "Receipt"],
    ...list.map((e) => [e.code ?? "", e.date, e.category, payeeOf(e), e.description ?? "", e.amount, e.gst, totalOf(e), e.status === "paid" ? "Paid" : "Pending", e.dueDate ?? "", e.mode ?? "", e.txnRef ?? "", e.paidFrom ?? "", e.billNo ?? "", e.orderId ?? "", e.receiptName ?? ""]),
  ], "Expenses", `${range.preset === "All Time" ? "All time" : rangeLabel(range)} · total ${inr(sum.total)}`);
  const v = EXPENSES.find((e) => e.id === viewId) ?? null;
  const tabs = [
    { key: "all" as const, label: "All", count: base.length },
    { key: "paid" as const, label: "Paid", count: base.filter((e) => e.status === "paid").length, tone: "green" as const },
    { key: "pending" as const, label: "Pending", count: base.filter((e) => e.status === "pending").length, tone: "amber" as const },
    { key: "overdue" as const, label: "Overdue", count: base.filter(isOverdue).length, tone: "red" as const },
  ];

  return (
    <div>
      <PageHeader title="Expenses" subtitle="Vendor payments and other expenses — with receipts, transaction IDs and what is still payable"
><PrimaryButton icon={Plus} onClick={() => open()}>Add expense</PrimaryButton></PageHeader>
      <KpiRow items={kpis} className="mb-5" cols={5} />

      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel title="Expenses by month" subtitle={range.preset === "All Time" ? "Last 12 months with entries" : rangeLabel(range)}>
          {monthly.length ? (
            <div className="h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={monthly}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f6" /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(n: number) => inrShort(n)} width={60} /><Tooltip formatter={(n) => inr(Number(n))} /><Bar dataKey="amount" name="Expenses" fill="#ff7a10" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
          ) : <p className="py-10 text-center text-sm text-sub">No expenses yet.</p>}
        </Panel>
        <Panel title="By category" subtitle={`${sum.byCategory.length} categories`}>
          <ul className="space-y-2" data-testid="expense-by-category">
            {sum.byCategory.slice(0, 8).map(([c, n]) => (
              <li key={c}><button type="button" onClick={() => { setFCat([c]); setPage(1); }} className="w-full text-left">
                <div className="flex justify-between text-[13px]"><span className="font-semibold">{c}</span><span className="tabular-nums">{inr(n)}</span></div>
                <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${sum.total ? Math.max(3, (n / sum.total) * 100) : 0}%` }} /></div>
              </button></li>
            ))}
            {!sum.byCategory.length && <li className="py-6 text-center text-sm text-sub">Nothing to show.</li>}
          </ul>
        </Panel>
      </div>

      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <CountTabs tabs={tabs} value={tab} onChange={(t) => { setTab(t); setPage(1); }} />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <ExportBtn label="Excel" aria="Export expenses to Excel" onClick={() => exportRows("Excel")} />
            <ExportBtn label="PDF" aria="Export expenses to PDF" onClick={() => exportRows("PDF")} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <SearchInput className="min-w-[220px] flex-1" value={q} onChange={(t: string) => { setQ(t); setPage(1); }} placeholder="Search payee, description, transaction ID, bill no…" />
          <MultiSelect className="w-40" label="Category" options={expenseCategories()} value={fCat} onChange={(x) => { setFCat(x); setPage(1); }} />
          <MultiSelect className="w-32" label="Mode" options={EXPENSE_MODES} value={fMode} onChange={(x) => { setFMode(x); setPage(1); }} />
          <DateRangePicker value={range} onChange={(r) => { setRange(r); setPage(1); }} />
        </div>
        <div className="overflow-x-auto">
          <table className={tableCls} data-testid="expenses-table">
            <thead><tr>
              <SortTh k="date" sort={sort} onSort={setSort}>Date</SortTh><SortTh k="code" sort={sort} onSort={setSort}>Code</SortTh><SortTh k="category" sort={sort} onSort={setSort}>Category</SortTh>
              <SortTh k="payee" sort={sort} onSort={setSort}>Paid to</SortTh><Th className="hidden 2xl:table-cell">Description</Th><SortTh k="amount" sort={sort} onSort={setSort} className="text-right">Amount</SortTh>
              <SortTh k="mode" sort={sort} onSort={setSort}>Mode / Txn ID</SortTh><SortTh k="status" sort={sort} onSort={setSort}>Status</SortTh><Th>Receipt</Th><Th className="text-right">Actions</Th>
            </tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className={cx(trCls, "cursor-pointer")} onClick={() => setViewId(e.id)} data-testid={`expense-${e.code ?? e.id}`}>
                  <Td className="whitespace-nowrap">{fmtDate(e.date)}</Td>
                  <Td className="font-semibold text-brand">{e.code ?? "—"}</Td>
                  <Td>{e.category}</Td>
                  <Td><div className="font-semibold">{payeeOf(e)}</div>{(e.description || e.orderId) && <div className="max-w-[220px] truncate text-[11px] text-sub 2xl:hidden" title={e.description}>{[e.orderId && `Order ${e.orderId}`, e.description].filter(Boolean).join(" · ")}</div>}{e.orderId && <div className="hidden text-[11px] text-sub 2xl:block">Order {e.orderId}</div>}</Td>
                  <Td className="hidden max-w-[240px] 2xl:table-cell"><span className="line-clamp-2 text-[13px] text-sub">{e.description || "—"}</span></Td>
                  <Td className="text-right tabular-nums"><div className="font-bold">{inr(totalOf(e))}</div>{e.gst > 0 && <div className="text-[11px] text-sub">incl. GST {inr(e.gst)}</div>}</Td>
                  <Td>{e.mode ?? "—"}{e.txnRef && <div className="max-w-[140px] truncate text-[11px] text-sub" title={e.txnRef}>{e.txnRef}</div>}</Td>
                  <Td>{e.status === "paid" ? <Pill tone="green" dot>Paid</Pill> : <Pill tone={isOverdue(e) ? "red" : "amber"} dot>{isOverdue(e) ? "Overdue" : "Pending"}</Pill>}{e.status === "pending" && e.dueDate && <div className="mt-0.5 text-[11px] text-sub">due {fmtDate(e.dueDate)}</div>}</Td>
                  <Td><span onClick={(x) => x.stopPropagation()}>{e.receipt ? <button type="button" onClick={() => void openReceipt(e).then((r) => !r.ok && show(r.msg))} className="inline-flex items-center gap-1 text-xs font-bold text-brand hover:underline"><Paperclip className="size-3.5" />View</button> : <span className="text-xs text-sub">—</span>}</span></Td>
                  <Td className="text-right">
                    <div className="inline-flex gap-1" onClick={(x) => x.stopPropagation()}>
                      {e.status === "pending" && <button type="button" onClick={() => setPaying({ id: e.id, date: TODAY_ISO, mode: "UPI", txnRef: "", paidFrom: e.paidFrom ?? "" })} className="h-8 whitespace-nowrap rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700">Mark paid</button>}
                      <button type="button" onClick={() => open(e)} className="h-8 rounded-lg border border-line px-2.5 text-xs font-bold hover:bg-brand-soft">Edit</button>
                    </div>
                  </Td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={10} className="p-10 text-center text-sm text-sub">{EXPENSES.length ? "No expenses match these filters." : "No expenses yet — add the first one with “Add expense”."}</td></tr>}
            </tbody>
            {list.length > 0 && <tfoot><tr className="border-t border-line bg-slate-50/60 text-[13px] font-bold"><td colSpan={4} className="px-4 py-2.5">{list.length} expense(s)</td><td className="hidden 2xl:table-cell" /><td className="px-4 py-2.5 text-right tabular-nums" data-testid="expenses-total">{inr(Math.round(list.reduce((s, e) => s + totalOf(e), 0) * 100) / 100)}</td><td colSpan={4} /></tr></tfoot>}
          </table>
        </div>
        <Pagination page={page} pageSize={pageSize} total={list.length} onPage={setPage} noun="expenses" />
      </Panel>

      {/* add / edit */}
      <SlideOver open={!!f} onClose={() => setF(null)} title={f?.id ? `Edit expense ${EXPENSES.find((e) => e.id === f.id)?.code ?? ""}` : "Add expense"} width={560}
        footer={<><OutlineButton onClick={() => setF(null)}>Cancel</OutlineButton><PrimaryButton icon={CheckCircle2} onClick={() => { if (!busy) void submit(); }}>{busy ? "Saving…" : f?.id ? "Save changes" : "Save expense"}</PrimaryButton></>}>
        {f && (
          <div data-testid="expense-form" className="space-y-1">
            {err && <div role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-600">{err}</div>}
            <div className="grid gap-x-3 sm:grid-cols-2">
              <Field label="Date" required><input aria-label="Expense date" type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
              <Field label="Category" required hint="Pick one or type a new category"><input aria-label="Category" list="expense-cats" className={inputCls} value={f.category} maxLength={60} onChange={(e) => setF({ ...f, category: e.target.value })} />
                <datalist id="expense-cats">{expenseCategories().map((c) => <option key={c} value={c} />)}</datalist></Field>
              <Field label="Paid to (vendor / payee)" required={!f.labId}><input aria-label="Paid to" list="expense-payees" className={inputCls} value={f.payee} maxLength={120} placeholder="e.g. Sri Balaji Papers" onChange={(e) => setF({ ...f, payee: e.target.value })} />
                <datalist id="expense-payees">{knownPayees().map((c) => <option key={c} value={c} />)}</datalist></Field>
              <Field label="Lab (optional)" hint="Counts as paid to this lab"><select aria-label="Lab" className={inputCls} value={f.labId} onChange={(e) => setF({ ...f, labId: e.target.value })}><option value="">Not a lab</option>{LABS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
              <Field label="Amount (₹)" required><input aria-label="Amount" type="number" min={0} step="0.01" inputMode="decimal" className={inputCls} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
              <Field label="GST (₹, optional)" hint={f.amount && f.gst ? `Total ${inr(Math.round((Number(f.amount) + Number(f.gst)) * 100) / 100)}` : "Tax paid on top of the amount"}><input aria-label="GST" type="number" min={0} step="0.01" inputMode="decimal" className={inputCls} value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })} /></Field>
            </div>
            <Field label="Status">
              <div className="flex gap-2" role="radiogroup" aria-label="Status">
                {(["paid", "pending"] as const).map((s) => <button key={s} type="button" role="radio" aria-checked={f.status === s} onClick={() => setF({ ...f, status: s, mode: s === "paid" ? f.mode || "UPI" : f.mode })}
                  className={cx("h-9 flex-1 rounded-lg border text-sm font-bold", f.status === s ? (s === "paid" ? "border-emerald-600 bg-emerald-600 text-white" : "border-amber-500 bg-amber-500 text-white") : "border-line hover:bg-slate-50")}>{s === "paid" ? "Paid" : "Pending (to pay)"}</button>)}
              </div>
            </Field>
            <div className="grid gap-x-3 sm:grid-cols-2">
              {f.status === "paid" ? <>
                <Field label="Payment mode" required><select aria-label="Payment mode" className={inputCls} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as ExpenseMode })}><option value="">Select…</option>{EXPENSE_MODES.map((m) => <option key={m}>{m}</option>)}</select></Field>
                <Field label="Transaction ID / reference" hint={f.mode === "Cheque" ? "Cheque number" : f.mode === "Cash" ? "Optional for cash" : "UTR / UPI ref"}><input aria-label="Transaction ID" className={inputCls} value={f.txnRef} maxLength={80} onChange={(e) => setF({ ...f, txnRef: e.target.value })} /></Field>
                <Field label="Paid from (optional)" hint="e.g. HDFC current a/c, cash box"><input aria-label="Paid from" className={inputCls} value={f.paidFrom} maxLength={80} onChange={(e) => setF({ ...f, paidFrom: e.target.value })} /></Field>
              </> : <Field label="Due date (optional)"><input aria-label="Due date" type="date" className={inputCls} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>}
              <Field label="Bill / invoice no. (optional)"><input aria-label="Bill number" className={inputCls} value={f.billNo} maxLength={60} onChange={(e) => setF({ ...f, billNo: e.target.value })} /></Field>
              <Field label="Order (optional)" hint="If this expense is for one order"><input aria-label="Order" list="expense-orders" className={inputCls} value={f.orderId} placeholder="e.g. IDP00040" onChange={(e) => setF({ ...f, orderId: e.target.value.toUpperCase().trim() })} />
                <datalist id="expense-orders">{ORDERS.slice(0, 200).map((o) => <option key={o.id} value={o.id}>{o.customer}</option>)}</datalist></Field>
            </div>
            <Field label="Description"><textarea aria-label="Description" className={cx(inputCls, "h-20 py-2")} maxLength={1000} value={f.description} placeholder="What was this for?" onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="Payment receipt (optional)" hint="PDF or photo, up to 25 MB">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2.5 text-sm hover:bg-slate-50">
                <Paperclip className="size-4 text-sub" /><span className="min-w-0 flex-1 truncate">{file ? file.name : f.id && EXPENSES.find((e) => e.id === f.id)?.receiptName ? `Replace ${EXPENSES.find((e) => e.id === f.id)!.receiptName}` : "Attach receipt / bill"}</span>
                <input aria-label="Receipt file" type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </Field>
            {f.orderId && !ORDERS.some((o) => o.id === f.orderId) && <p className="text-xs font-semibold text-amber-700">No order {f.orderId} — it will be saved without the order link.</p>}
          </div>
        )}
      </SlideOver>

      {/* details */}
      <SlideOver open={!!v} onClose={() => setViewId(null)} title={v ? `Expense ${v.code ?? ""}` : ""} width={460}
        footer={v && <><button type="button" onClick={() => setDelId(v.id)} className="mr-auto inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-bold text-rose-600 hover:bg-rose-50"><Trash2 className="size-4" />Delete</button><OutlineButton onClick={() => open(v)}>Edit</OutlineButton></>}>
        {v && (
          <div data-testid="expense-details" className="space-y-4 text-sm">
            <div className="rounded-xl bg-slate-50 p-4"><div className="text-xs text-sub">{v.category}</div><div className="text-2xl font-extrabold">{inr(totalOf(v))}</div>{v.gst > 0 && <div className="text-xs text-sub">{inr(v.amount)} + GST {inr(v.gst)}</div>}
              <div className="mt-2">{v.status === "paid" ? <Pill tone="green" dot>Paid</Pill> : <Pill tone={isOverdue(v) ? "red" : "amber"} dot>{isOverdue(v) ? "Overdue" : "Pending"}{v.dueDate ? ` · due ${fmtDate(v.dueDate)}` : ""}</Pill>}</div></div>
            <dl className="grid grid-cols-2 gap-3">
              {([["Date", fmtDate(v.date)], ["Paid to", payeeOf(v)], ["Lab", v.labId ? labName(v.labId) : "—"], ["Order", v.orderId ?? "—"], ["Mode", v.mode ?? "—"], ["Transaction ID", v.txnRef ?? "—"], ["Paid from", v.paidFrom ?? "—"], ["Bill no.", v.billNo ?? "—"], ["Added by", v.by ?? "—"], ["Added on", v.at ? fmtDate(v.at) : "—"]] as [string, string][]).map(([k, x]) => <div key={k}><dt className="text-xs text-sub">{k}</dt><dd className="break-words font-semibold">{x}</dd></div>)}
            </dl>
            {v.description && <div><div className="text-xs text-sub">Description</div><p className="whitespace-pre-wrap">{v.description}</p></div>}
            <div className="rounded-xl border border-line p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold text-sub"><FileText className="size-4" />Payment receipt</div>
              {v.receipt ? <button type="button" onClick={() => void openReceipt(v).then((r) => !r.ok && show(r.msg))} className="inline-flex items-center gap-1.5 text-sm font-bold text-brand hover:underline"><Paperclip className="size-4" />{v.receiptName ?? "Open receipt"}</button> : <p className="text-xs text-sub">No receipt attached.</p>}
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs font-bold text-brand hover:underline"><Plus className="size-3.5" />{v.receipt ? "Replace receipt" : "Attach receipt"}
                <input aria-label="Attach receipt" type="file" accept=".pdf,image/*" className="hidden" onChange={(x) => { const fl = x.target.files?.[0]; if (fl) void attachReceipt(v.id, fl).then((r) => show(r.msg)); }} /></label>
            </div>
            {v.status === "pending" && <PrimaryButton icon={CheckCircle2} onClick={() => setPaying({ id: v.id, date: TODAY_ISO, mode: "UPI", txnRef: "", paidFrom: v.paidFrom ?? "" })}>Mark as paid</PrimaryButton>}
            {delId === v.id && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3" role="alertdialog" aria-label="Delete expense">
                <p className="text-[13px] font-semibold text-rose-700">Delete expense {v.code} ({inr(totalOf(v))})? Its receipt is removed too. This is kept in the audit log.</p>
                <div className="mt-2 flex gap-2"><button type="button" onClick={() => void deleteExpense(v.id).then((r) => { show(r.msg); if (r.ok) { setDelId(null); setViewId(null); } })} className="h-9 rounded-lg bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700">Delete expense</button><button type="button" onClick={() => setDelId(null)} className="h-9 rounded-lg px-3 text-xs font-bold text-sub hover:bg-white">Keep it</button></div>
              </div>
            )}
          </div>
        )}
      </SlideOver>

      {/* mark paid */}
      <SlideOver open={!!paying} onClose={() => setPaying(null)} title="Mark as paid" width={420}
        footer={paying && <><OutlineButton onClick={() => setPaying(null)}>Cancel</OutlineButton><PrimaryButton icon={CheckCircle2} onClick={() => void markPaid(paying.id, paying).then((r) => { show(r.ok ? "Marked as paid" : r.msg); if (r.ok) setPaying(null); })}>Mark paid</PrimaryButton></>}>
        {paying && (
          <div className="space-y-1" data-testid="mark-paid">
            <Field label="Paid on"><input aria-label="Paid on" type="date" className={inputCls} value={paying.date} onChange={(e) => setPaying({ ...paying, date: e.target.value })} /></Field>
            <Field label="Payment mode"><select aria-label="Paid by mode" className={inputCls} value={paying.mode} onChange={(e) => setPaying({ ...paying, mode: e.target.value as ExpenseMode })}>{EXPENSE_MODES.map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Transaction ID / reference"><input aria-label="Paid transaction ID" className={inputCls} value={paying.txnRef} maxLength={80} onChange={(e) => setPaying({ ...paying, txnRef: e.target.value })} /></Field>
            <Field label="Paid from (optional)"><input aria-label="Paid from account" className={inputCls} value={paying.paidFrom} maxLength={80} onChange={(e) => setPaying({ ...paying, paidFrom: e.target.value })} /></Field>
          </div>
        )}
      </SlideOver>
      {sum.withoutReceipt > 0 && <p className="mt-3 flex items-center gap-1.5 text-xs text-sub"><AlertCircle className="size-3.5" />{sum.withoutReceipt} paid expense(s) in this view have no receipt attached.</p>}
      {toast}
    </div>
  );
}
