// Other expenses (Accounts): vendor payments, rent, salaries, utilities, travel… with the payment receipt, transaction ID,
// mode, GST, paid / pending, and an optional link to a lab (counts as paid to that lab) or an order.
import { persistArray } from "./persist";
import { backendOn } from "./supabase";
import { notify } from "./store";
import { currentActor, logAudit } from "./audit";
import { ORDERS } from "./data";
import { canSeeCost } from "./labs";

export type ExpenseStatus = "paid" | "pending";
export type ExpenseMode = "Cash" | "UPI" | "Bank Transfer" | "Cheque" | "Card" | "Other";
export const EXPENSE_MODES: ExpenseMode[] = ["UPI", "Bank Transfer", "Cash", "Cheque", "Card", "Other"];
export const DEFAULT_CATEGORIES = ["Vendor payment", "Lab / printing", "Rent", "Salaries & wages", "Electricity", "Internet & phone", "Software & subscriptions",
  "Equipment", "Repairs & maintenance", "Courier & transport", "Travel & fuel", "Marketing & ads", "Office supplies", "Refreshments", "Bank charges", "Taxes & fees", "Other"];

export interface Expense {
  id: string; code?: string; date: string; category: string; payee?: string; labId?: string; orderId?: string; description?: string;
  amount: number; gst: number; status: ExpenseStatus; dueDate?: string; mode?: ExpenseMode; txnRef?: string; paidFrom?: string; billNo?: string;
  receipt?: string; receiptName?: string; by?: string; at?: string;
}
export const EXPENSES: Expense[] = persistArray<Expense>("expenses", []);
export const RECEIPT_BUCKET = "expense-receipts";
const RECEIPT_EXT = /\.(pdf|jpe?g|png|webp|heic)$/i;
/** Receipts picked in this browser (demo mode keeps no bytes in the database; also an instant preview). */
export const LOCAL_RECEIPTS = new Map<string, string>();

type Res = { ok: boolean; msg: string; id?: string };
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const MODE_DB: Record<ExpenseMode, string> = { Cash: "cash", UPI: "upi", "Bank Transfer": "bank_transfer", Cheque: "cheque", Card: "card", Other: "other" };
const MODE_UI = Object.fromEntries(Object.entries(MODE_DB).map(([k, v]) => [v, k])) as Record<string, ExpenseMode>;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const totalOf = (e: Pick<Expense, "amount" | "gst">) => r2(e.amount + (e.gst || 0));
export const canManageExpenses = () => canSeeCost();
async function db() { return (await import("./db/core")).sb(); }
const uidOf = (code?: string) => (code ? ORDERS.find((o) => o.id === code)?.uid ?? null : null);
const codeOf = (uid?: string | null) => (uid ? ORDERS.find((o) => o.uid === uid)?.id : undefined);

function fromRow(r: Row, name: (id?: string | null) => string | undefined): Expense {
  return { id: r.id, code: r.code ?? undefined, date: r.spent_on, category: r.category, payee: r.payee ?? undefined, labId: r.lab_id ?? undefined, orderId: codeOf(r.order_id),
    description: r.description ?? undefined, amount: Number(r.amount), gst: Number(r.gst_amount ?? 0), status: r.status, dueDate: r.due_on ?? undefined,
    mode: r.mode ? MODE_UI[r.mode] : undefined, txnRef: r.txn_ref ?? undefined, paidFrom: r.paid_from ?? undefined, billNo: r.bill_no ?? undefined,
    receipt: r.receipt_path ?? undefined, receiptName: r.receipt_name ?? undefined, by: name(r.created_by), at: r.created_at };
}
const toRow = (e: ExpenseInput) => ({
  spent_on: e.date, category: e.category.trim(), payee: e.payee?.trim() || null, lab_id: e.labId || null, order_id: uidOf(e.orderId),
  description: e.description?.trim() || null, amount: e.amount, gst_amount: e.gst || 0, status: e.status, due_on: e.status === "pending" ? e.dueDate || null : null,
  mode: e.status === "paid" && e.mode ? MODE_DB[e.mode] : null, txn_ref: e.txnRef?.trim() || null, paid_from: e.paidFrom?.trim() || null, bill_no: e.billNo?.trim() || null,
});

/** Database: load every expense (admin / accounts). */
export async function hydrateExpenses() {
  if (!backendOn || !canManageExpenses()) return;
  const { data, error } = await (await db()).from("expenses").select("*").order("spent_on", { ascending: false }).order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const { staffName } = await import("./db/production");
  EXPENSES.splice(0, EXPENSES.length, ...((data ?? []) as Row[]).map((r) => fromRow(r, (id) => staffName(id) ?? undefined)));
  notify();
}

export type ExpenseInput = Omit<Expense, "id" | "code" | "receipt" | "receiptName" | "by" | "at">;
export function expenseError(e: ExpenseInput): string | null {
  if (!e.date) return "Choose the date";
  if (!e.category.trim()) return "Choose the category";
  if (!(e.amount > 0) || !Number.isFinite(e.amount)) return "Enter the amount";
  if (e.gst < 0 || !Number.isFinite(e.gst)) return "GST can't be negative";
  if (e.status === "paid" && !e.mode) return "Choose how it was paid";
  if (e.status === "pending" && e.dueDate && e.dueDate < e.date) return "The due date is before the expense date";
  if (!e.payee?.trim() && !e.labId) return "Enter who was paid (vendor / payee)";
  return null;
}

/** Add or update an expense; an optional receipt file is uploaded with it. */
export async function saveExpense(e: ExpenseInput & { id?: string }, receipt?: File | null): Promise<Res> {
  if (!canManageExpenses()) return { ok: false, msg: "Only admin and accounts record expenses" };
  const err = expenseError(e); if (err) return { ok: false, msg: err };
  if (receipt) { const r = receiptError(receipt); if (r) return { ok: false, msg: r }; }
  const cur = e.id ? EXPENSES.find((x) => x.id === e.id) : undefined;
  let id = e.id ?? `EX${Date.now().toString(36)}`, code = cur?.code;
  if (backendOn) {
    const c = await db();
    const q = cur ? c.from("expenses").update(toRow(e)).eq("id", cur.id).select("id,code").single() : c.from("expenses").insert(toRow(e)).select("id,code").single();
    const { data, error } = await q;
    if (error || !data) return { ok: false, msg: error?.message ?? "Could not save the expense" };
    id = String(data.id); code = data.code ?? undefined;
  } else {
    if (!code) { const y = e.date.slice(0, 4); const n = EXPENSES.filter((x) => x.code?.startsWith(`EXP${y}-`)).length + 1; code = `EXP${y}-${String(n).padStart(3, "0")}`; }
    logAudit({ entity: "expense", entityId: code, action: cur ? "update" : "create", detail: `${e.category} · ${e.payee ?? ""} · ₹${totalOf(e)}` });
  }
  const rec: Expense = { ...(cur ?? {}), ...e, id, code, payee: e.payee?.trim() || undefined, description: e.description?.trim() || undefined, txnRef: e.txnRef?.trim() || undefined,
    paidFrom: e.paidFrom?.trim() || undefined, billNo: e.billNo?.trim() || undefined, dueDate: e.status === "pending" ? e.dueDate || undefined : undefined,
    mode: e.status === "paid" ? e.mode : undefined, by: cur?.by ?? currentActor().name, at: cur?.at ?? new Date().toISOString() };
  if (cur) Object.assign(cur, rec); else EXPENSES.unshift(rec);
  rememberCategory(e.category);
  notify();
  if (receipt) { const u = await attachReceipt(id, receipt); if (!u.ok) return { ok: true, id, msg: `Expense saved, but the receipt was not attached: ${u.msg}` }; }
  return { ok: true, id, msg: cur ? `Expense ${code ?? ""} updated` : `Expense ${code ?? ""} added` };
}

export async function deleteExpense(id: string): Promise<Res> {
  if (!canManageExpenses()) return { ok: false, msg: "Only admin and accounts manage expenses" };
  const i = EXPENSES.findIndex((x) => x.id === id); if (i < 0) return { ok: false, msg: "Expense not found" };
  const e = EXPENSES[i]!;
  if (backendOn) {
    const c = await db();
    const { error } = await c.from("expenses").delete().eq("id", id);
    if (error) return { ok: false, msg: error.message };
    if (e.receipt && !e.receipt.startsWith("local:")) void c.storage.from(RECEIPT_BUCKET).remove([e.receipt]);
  } else logAudit({ entity: "expense", entityId: e.code ?? id, action: "delete", detail: `${e.category} · ₹${totalOf(e)}` });
  EXPENSES.splice(i, 1); notify();
  return { ok: true, msg: `Expense ${e.code ?? ""} deleted` };
}

/** Mark a pending expense as paid. */
export async function markPaid(id: string, p: { date: string; mode: ExpenseMode; txnRef?: string; paidFrom?: string }): Promise<Res> {
  const e = EXPENSES.find((x) => x.id === id); if (!e) return { ok: false, msg: "Expense not found" };
  return saveExpense({ ...e, status: "paid", mode: p.mode, txnRef: p.txnRef ?? e.txnRef, paidFrom: p.paidFrom ?? e.paidFrom, date: p.date || e.date });
}

const receiptError = (f: File) => (!RECEIPT_EXT.test(f.name) ? "Attach the receipt as a PDF or a photo (JPG / PNG)" : f.size > 25 * 1024 ** 2 ? "The receipt file is larger than 25 MB" : null);
export async function attachReceipt(id: string, file: File): Promise<Res> {
  if (!canManageExpenses()) return { ok: false, msg: "Only admin and accounts keep expense receipts" };
  const e = EXPENSES.find((x) => x.id === id); if (!e) return { ok: false, msg: "Save the expense first" };
  const bad = receiptError(file); if (bad) return { ok: false, msg: bad };
  let path = `local:${file.name}`;
  if (backendOn) {
    const c = await db();
    path = `${e.date.slice(0, 7)}/${id}-${Date.now()}-${file.name.normalize("NFKD").replace(/[^A-Za-z0-9._()-]+/g, "_")}`;
    const up = await c.storage.from(RECEIPT_BUCKET).upload(path, file, { upsert: false, contentType: file.type || "application/octet-stream" });
    if (up.error) return { ok: false, msg: up.error.message };
    const r = await c.from("expenses").update({ receipt_path: path, receipt_name: file.name }).eq("id", id);
    if (r.error) { void c.storage.from(RECEIPT_BUCKET).remove([path]); return { ok: false, msg: r.error.message }; }
    if (e.receipt && !e.receipt.startsWith("local:")) void c.storage.from(RECEIPT_BUCKET).remove([e.receipt]);   // replaced
  }
  try { LOCAL_RECEIPTS.set(id, URL.createObjectURL(file)); } catch { /* ignore */ }
  e.receipt = path; e.receiptName = file.name; notify();
  return { ok: true, msg: `Receipt attached: ${file.name}` };
}
export async function receiptUrl(e: Expense): Promise<string | null> {
  if (!e.receipt) return null;
  const local = LOCAL_RECEIPTS.get(e.id); if (local) return local;
  if (!backendOn || e.receipt.startsWith("local:")) return null;
  const { data } = await (await db()).storage.from(RECEIPT_BUCKET).createSignedUrl(e.receipt, 300);
  return data?.signedUrl ?? null;
}
export async function openReceipt(e: Expense): Promise<Res> {
  const url = await receiptUrl(e);
  if (!url) return { ok: false, msg: backendOn ? "Could not open the receipt" : "Demo: the receipt is kept only in the browser it was attached in" };
  window.open(url, "_blank", "noopener"); return { ok: true, msg: `Opened ${e.receiptName ?? "the receipt"}` };
}

/* ───────── categories: built-in list + ones the team named with "Other" (saved for everyone) ───────── */
export interface SavedCategory { id: string; name: string }
export const EXPENSE_CATS: SavedCategory[] = persistArray<SavedCategory>("expenseCategories", []);
const uniq = (xs: (string | undefined)[]) => { const out: string[] = []; for (const x of xs) { const t = x?.trim(); if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t); } return out; };
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Database: the categories saved with "Other → name it". */
export async function hydrateExpenseCategories() {
  if (!backendOn || !canManageExpenses()) return;
  const { data, error } = await (await db()).from("expense_categories").select("id,name").order("name");
  if (error) throw new Error(error.message);
  EXPENSE_CATS.splice(0, EXPENSE_CATS.length, ...((data ?? []) as Row[]).map((r) => ({ id: r.id, name: r.name })));
  notify();
}
export const isBuiltInCategory = (c: string) => DEFAULT_CATEGORIES.some((d) => sameName(d, c));
/** Save a new category for future use (no-op if it already exists). Returns the name as stored. */
export async function addExpenseCategory(raw: string): Promise<Res & { name?: string }> {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, msg: "Type a name for the category" };
  if (name.length > 60) return { ok: false, msg: "Keep the category under 60 letters" };
  const have = [...DEFAULT_CATEGORIES, ...EXPENSE_CATS.map((c) => c.name)].find((c) => sameName(c, name));
  if (have) return { ok: true, msg: `"${have}" is already in the list`, name: have };
  if (backendOn) {
    const { data, error } = await (await db()).from("expense_categories").insert({ name }).select("id,name").single();
    if (error) {
      if (error.code === "23505") { await hydrateExpenseCategories().catch(() => {}); return { ok: true, msg: `"${name}" is already in the list`, name }; }
      return { ok: false, msg: error.message };
    }
    EXPENSE_CATS.push({ id: (data as Row).id, name: (data as Row).name });
  } else EXPENSE_CATS.push({ id: `cat-${Date.now().toString(36)}`, name });
  logAudit({ entity: "expense", entityId: name, action: "create", detail: `New expense category: ${name}` });
  notify();
  return { ok: true, msg: `Category "${name}" saved for future use`, name };
}
export async function removeExpenseCategory(id: string): Promise<Res> {
  const c = EXPENSE_CATS.find((x) => x.id === id); if (!c) return { ok: false, msg: "Category not found" };
  if (backendOn) { const { error } = await (await db()).from("expense_categories").delete().eq("id", id); if (error) return { ok: false, msg: error.message }; }
  EXPENSE_CATS.splice(EXPENSE_CATS.indexOf(c), 1);
  logAudit({ entity: "expense", entityId: c.name, action: "delete", detail: `Removed expense category: ${c.name}` });
  notify();
  return { ok: true, msg: `Removed "${c.name}" from the list (past expenses keep it)` };
}
function rememberCategory(c: string) { if (c.trim() && !isBuiltInCategory(c) && !EXPENSE_CATS.some((x) => sameName(x.name, c))) void addExpenseCategory(c); }
/** Built-in categories ("Other" last), then saved ones, then any used on past expenses. */
export const expenseCategories = () => uniq([...DEFAULT_CATEGORIES.filter((c) => c !== "Other"), ...EXPENSE_CATS.map((c) => c.name).sort((a, b) => a.localeCompare(b)), ...EXPENSES.map((e) => e.category), "Other"]);
export const knownPayees = () => uniq(EXPENSES.map((e) => e.payee));

/* ───────── totals ───────── */
export function summarizeExpenses(list: Expense[]) {
  const paid = list.filter((e) => e.status === "paid"), pending = list.filter((e) => e.status === "pending");
  const sum = (xs: Expense[]) => r2(xs.reduce((s, e) => s + totalOf(e), 0));
  const byCat = new Map<string, number>(); list.forEach((e) => byCat.set(e.category, r2((byCat.get(e.category) ?? 0) + totalOf(e))));
  const today = new Date().toISOString().slice(0, 10);
  return { total: sum(list), paid: sum(paid), pending: sum(pending), gst: r2(list.reduce((s, e) => s + (e.gst || 0), 0)), count: list.length,
    overdue: pending.filter((e) => e.dueDate && e.dueDate < today).length, withoutReceipt: paid.filter((e) => !e.receipt).length,
    byCategory: [...byCat.entries()].sort((a, b) => b[1] - a[1]) };
}
/** Paid expenses linked to a lab: they count as paid to it. */
export const labExpensePaid = (labId: string) => r2(EXPENSES.filter((e) => e.labId === labId && e.status === "paid").reduce((s, e) => s + totalOf(e), 0));
