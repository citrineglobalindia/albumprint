// Generate the invoice PDF at any time: from a draft on any step of the order builder, from any order in the list or on
// the order page — finalized (the issued invoice), being edited, invoice still pending, or an older order with no priced
// invoice (built from the order's amount). Previous Balance = what the customer owed before this order (their other
// orders and any old balance).
import { CUSTOMERS, ORDERS, type Order } from "./data";
import { customerStats } from "./customerGroups";
import { mobileKey } from "./customerGroups";
import { businessProfile, pricingOf, previewSnapshot, type InvoiceSnapshot } from "./orders2";
import { downloadBlob, invoicePdf, openBlob } from "./invoicePdf";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** What the customer owes apart from this order (other orders + old balance). */
export function previousBalance(who: { name?: string; phone?: string; customerId?: string }, excludeOrder?: string): number {
  const k = mobileKey(who.phone ?? "");
  const c = CUSTOMERS.find((x) => (who.customerId && (x.uid === who.customerId || x.id === who.customerId)))
    ?? (k ? CUSTOMERS.find((x) => mobileKey(x.mobile) === k) : undefined)
    ?? CUSTOMERS.find((x) => who.name && (x.studio === who.name || x.name === who.name));
  if (!c) return 0;
  const st = customerStats(c);
  const o = excludeOrder ? ORDERS.find((x) => x.id === excludeOrder) : undefined;
  const thisDue = o && o.hold !== "Cancelled" ? Math.max(0, o.total - o.paid) : 0;
  return r2(Math.max(0, st.dues - thisDue));
}

/** An order with no priced invoice: one line for the album work, at the order's amount. */
async function fallbackSnapshot(o: Order): Promise<InvoiceSnapshot> {
  const c = CUSTOMERS.find((x) => mobileKey(x.mobile) === mobileKey(o.mobile)) ?? CUSTOMERS.find((x) => x.studio === o.customer);
  const albums = (o.albums?.length ? o.albums : [{ title: o.event, size: o.size, sheets: o.pages }]) as { title?: string; size?: string; sheets?: number }[];
  const each = albums.length ? r2(o.total / albums.length) : o.total;
  return {
    orderType: o.workflow === "Printing" ? "printing_only" : "design_printing",
    albums: albums.map((a, i) => ({ index: i, id: `a${i}`, name: a.title || o.event, sheets: Number(a.sheets) || 0, copies: 1, size: a.size || o.size || null, paper: null, finish: null, notes: null, perCopy: each, perAlbum: 0, total: each,
      lines: [{ position: 1, kind: "printing", itemId: "album", name: `${o.workflow === "Printing" ? "Album printing" : "Album design + printing"}${a.sheets ? ` (${a.sheets} sheets)` : ""}`, unit: "album", method: "flat", scope: "album", qty: 1, rate: each, rule: null, missing: false, unitAmount: each, amount: each, perCopy: null }] })) as unknown as InvoiceSnapshot["albums"],
    orderLines: [], subtotal: o.total, discountType: null, discountValue: 0, discountAmount: 0, taxEnabled: false, taxLabel: "GST", taxRate: 0, taxable: o.total, tax: 0, total: o.total,
    listSubtotal: o.total, lineDiscounts: 0, reduction: 0, errors: [], hasMissingPrice: false, canFinalize: true,
    business: await businessProfile(), customer: { code: c?.id, name: c?.studio ?? o.customer, phone: c?.mobile ?? o.mobile, address: [c?.address, c?.city].filter(Boolean).join(", ") || undefined },
    event: { type: o.event, name: o.event, couple: o.couple, date: "", delivery: o.due, notes: "" } as InvoiceSnapshot["event"],
    orderCode: o.id, orderDate: o.pendingAt?.slice(0, 10), dueDate: o.due,
  };
}

/** The invoice of an order as it stands now. preview = not an issued (final) invoice yet. */
export async function orderInvoice(o: Order): Promise<{ snapshot: InvoiceSnapshot; preview: boolean; name: string }> {
  const pr = pricingOf(o.id);
  if (pr?.status === "finalized") return { snapshot: pr.snapshot, preview: false, name: pr.invoiceNo ?? pr.snapshot.invoiceNumber ?? o.id };
  if (pr) {
    const s = await previewSnapshot(pr.payload);
    return { snapshot: { ...s, orderCode: o.id, invoiceNumber: pr.invoiceNo, revision: pr.revision }, preview: true, name: `${o.id}-draft` };
  }
  return { snapshot: await fallbackSnapshot(o), preview: false, name: o.id };
}

export async function orderInvoicePdf(o: Order, kind: "open" | "download") {
  const { snapshot, preview, name } = await orderInvoice(o);
  const blob = await invoicePdf(snapshot, { preview, paid: o.paid, previousBalance: previousBalance({ name: snapshot.customer?.name ?? o.customer, phone: snapshot.customer?.phone ?? o.mobile }, o.id) });
  if (kind === "download") downloadBlob(blob, `Invoice_${name}.pdf`); else openBlob(blob);
}
