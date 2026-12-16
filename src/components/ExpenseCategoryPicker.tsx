import { useState } from "react";
import { Check, Settings2, Trash2, X } from "lucide-react";
import { cx, inputCls } from "./ui";
import { EXPENSE_CATS, addExpenseCategory, expenseCategories, removeExpenseCategory } from "../lib/expenses";

const NEW = "__new";

/** Expense category: a full list to pick from. "Other – name it…" opens a box to type a new category; it is saved for the
 *  whole team and offered in the list from then on. "Manage" lists the saved ones so a wrong one can be removed. */
export function ExpenseCategoryPicker({ value, onChange, onToast }: { value: string; onChange: (v: string) => void; onToast?: (msg: string) => void }) {
  const toast = (m: string) => onToast?.(m);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [manage, setManage] = useState(false);
  const opts = expenseCategories().filter((c) => c !== "Other");
  if (value && !opts.some((c) => c === value) && value !== "Other") opts.push(value);

  const save = async () => {
    if (busy) return;
    setBusy(true); setErr("");
    const r = await addExpenseCategory(text);
    setBusy(false);
    if (!r.ok || !r.name) { setErr(r.msg); return; }
    onChange(r.name); setTyping(false); setText(""); toast(r.msg);
  };

  return (
    <div>
      {typing ? (
        <div className="flex gap-1.5">
          <input autoFocus aria-label="New category name" className={inputCls} placeholder="Name the category, e.g. Studio rent" value={text} maxLength={60}
            onChange={(e) => { setText(e.target.value); setErr(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } if (e.key === "Escape") setTyping(false); }} />
          <button type="button" onClick={() => void save()} className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg bg-brand px-3 text-xs font-bold text-white hover:bg-brand-dark">
            <Check className="h-3.5 w-3.5" />{busy ? "Saving…" : "Save"}</button>
          <button type="button" aria-label="Cancel new category" onClick={() => { setTyping(false); setErr(""); }} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-line text-sub hover:bg-slate-50"><X className="h-4 w-4" /></button>
        </div>
      ) : (
        <select aria-label="Category" className={inputCls} value={value}
          onChange={(e) => { if (e.target.value === NEW) { setText(""); setErr(""); setTyping(true); } else onChange(e.target.value); }}>
          <option value="" disabled>Select a category…</option>
          {opts.map((c) => <option key={c} value={c}>{c}</option>)}
          <option value={NEW}>➕ Other – name it & save…</option>
        </select>
      )}
      {err && <div role="alert" className="mt-1 text-[12px] font-semibold text-rose-600">{err}</div>}
      <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-sub">
        <span>{typing ? "Saved for everyone, shown in the list next time" : "Not in the list? Choose “Other – name it”"}</span>
        {EXPENSE_CATS.length > 0 && !typing && (
          <button type="button" onClick={() => setManage((m) => !m)} className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"><Settings2 className="h-3 w-3" />Manage</button>
        )}
      </div>
      {manage && EXPENSE_CATS.length > 0 && (
        <ul data-testid="saved-categories" className="mt-2 max-h-44 space-y-1 overflow-auto rounded-lg border border-line p-2">
          {EXPENSE_CATS.map((c) => (
            <li key={c.id} className={cx("flex items-center justify-between gap-2 rounded px-2 py-1 text-[13px]", c.name === value && "bg-brand/5 font-semibold")}>
              <span className="truncate">{c.name}</span>
              <button type="button" aria-label={`Remove category ${c.name}`} title="Remove from the list (past expenses keep it)"
                onClick={async () => { const r = await removeExpenseCategory(c.id); toast(r.msg); }} className="grid h-7 w-7 shrink-0 place-items-center rounded text-rose-500 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
