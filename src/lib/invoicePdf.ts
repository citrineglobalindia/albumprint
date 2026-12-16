import type { InvoiceSnapshot } from "./orders2";
import type { PricedLine } from "./orderPricing";
import { logoDataUrl } from "./brand";
import { loadSettings } from "./localState";

// The invoice PDF (A5, the shop's own format): Invoice No. / Date / Event / Name / Size, Bill To, one row per item,
// the amount in words, Sub Total → Total → Received → Balance → Previous Balance → Current Balance, and the terms.
// Drawn only from the snapshot, so a re-download later shows exactly what was issued. ₹ comes from an embedded font.

export const DEFAULT_INVOICE_TERMS = "BEFORE PRINTING THE ORDER , FULL PAYMENT SHOULD BE DONE";
const SETTINGS_SAMPLE_TERMS = "Advance is non-refundable once design work starts. Goods once delivered are not returnable.";
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtDate = (iso?: string) => { if (!iso) return ""; const [y, m, d] = iso.slice(0, 10).split("-"); return `${d}-${m}-${y}`; };

/* ───────── amount in words (Indian system: thousand, lakh, crore) ───────── */
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const two = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`);
const three = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : "", n % 100 ? two(n % 100) : ""].filter(Boolean).join(" ");
function intWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${intWords(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  return parts.join(" ");
}
export function amountInWords(amount: number): string {
  const a = Math.abs(r2(amount)), rupees = Math.floor(a), paise = Math.round((a - rupees) * 100);
  return `${intWords(rupees)} Rupees${paise ? ` and ${two(paise)} Paise` : ""} only`;
}

/* ───────── rows: one per item, as on the shop's invoice ───────── */
export interface InvoiceRow { name: string; qty: number; rate: number; amount: number; group?: string }
export function invoiceRows(s: InvoiceSnapshot): InvoiceRow[] {
  const rows: InvoiceRow[] = [];
  const many = s.albums.length > 1;
  const push = (l: PricedLine, copies: number, group?: string) => {
    const perCopy = l.scope === "copy";
    const amount = r2(l.amount);                       // already for every copy
    if (!amount && !l.qty) return;
    const qty = perCopy ? Math.max(1, l.qty || 1) * copies : l.method === "per_sheet" || l.unit === "sheet" ? Math.max(1, l.qty || 1) : 1;
    rows.push({ name: l.name + (l.note ? ` (${l.note})` : ""), qty, rate: qty ? r2(amount / qty) : amount, amount, group });
  };
  for (const a of s.albums) {
    const group = many ? [a.name || `Album ${a.index + 1}`, a.size, `${a.sheets} sheets`, a.copies > 1 ? `${a.copies} copies` : ""].filter(Boolean).join(" · ") : undefined;
    for (const l of a.lines) push(l, a.copies, group);
  }
  for (const l of s.orderLines) push(l, 1, many ? "Order charges" : undefined);
  return rows;
}

let fontCache: Promise<{ regular: string; bold: string } | null> | null = null;
function loadFonts() {
  fontCache ??= (async () => {
    try {
      const get = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
      const [regular, bold] = await Promise.all([get("/fonts/DejaVuSans-inv.ttf"), get("/fonts/DejaVuSans-Bold-inv.ttf")]);
      return { regular, bold };
    } catch { fontCache = null; return null; }
  })();
  return fontCache;
}
function termsText() {
  const s = loadSettings();
  const t = typeof s.inv_tc === "string" ? s.inv_tc.trim() : "";
  return t && t !== SETTINGS_SAMPLE_TERMS ? t : DEFAULT_INVOICE_TERMS;
}

export interface InvoicePdfOpts {
  /** Not issued yet (draft / order being edited): marked "Draft" with no final number. */
  preview?: boolean;
  /** Payments received on this order. */
  paid?: number;
  /** What the customer owed before this invoice (other orders + old balance). */
  previousBalance?: number;
}

export async function invoicePdf(s: InvoiceSnapshot, opts: InvoicePdfOpts = {}): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }, logo, fonts] = await Promise.all([import("jspdf"), import("jspdf-autotable"), logoDataUrl(), loadFonts()]);
  const doc = new jsPDF({ unit: "pt", format: "a5" });
  let F = "helvetica";
  if (fonts) {
    doc.addFileToVFS("DejaVuSans.ttf", fonts.regular); doc.addFont("DejaVuSans.ttf", "DejaVu", "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold); doc.addFont("DejaVuSans-Bold.ttf", "DejaVu", "bold");
    F = "DejaVu";
  }
  const money = (n: number) => `${fonts ? "₹" : "Rs."} ${r2(n).toFixed(2)}`;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), L = 24, Rx = W - 24, CW = Rx - L;
  const after = () => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 0;
  const base = { font: F, fontSize: 7.5, cellPadding: { top: 3.5, bottom: 3.5, left: 4, right: 4 }, lineColor: [150, 150, 150] as [number, number, number], lineWidth: 0.5, textColor: [20, 20, 20] as [number, number, number] };
  const b = s.business ?? {}, c = s.customer ?? { name: "" }, ev = s.event ?? { type: "", name: "", date: "", delivery: "", notes: "" };
  const sizes = [...new Set(s.albums.map((a) => a.size).filter(Boolean))].join(", ");

  // title
  doc.setFont(F, "bold"); doc.setFontSize(12); doc.setTextColor(20); doc.text("Invoice", W / 2, 30, { align: "center" });
  if (opts.preview) { doc.setFont(F, "normal"); doc.setFontSize(6.5); doc.setTextColor(150, 90, 0); doc.text("DRAFT – prices are final once the order is finalized", W / 2, 39, { align: "center" }); }

  // header grid: business (left), invoice identity (right)
  const half = CW / 2, cell = half / 2;
  const startY = 44;
  const ident: [string, string][] = [
    ["Invoice No.", opts.preview ? "Draft" : s.invoiceNumber || s.orderCode || "—"], ["Date", fmtDate(s.invoiceDate || s.orderDate) || fmtDate(new Date().toISOString())],
    ["EVENT NAME", ev.name || ev.type || "—"], ["NAME", ev.couple || "—"],
    ["SIZE", sizes || "—"], [s.orderCode && s.orderCode !== s.invoiceNumber && !(!opts.preview && !s.invoiceNumber) ? "ORDER" : "", s.orderCode ?? ""],
  ];
  const identBody = [0, 2, 4].map((i) => [ident[i]!, ident[i + 1]!].map(([k, v]) => ({ content: k ? `${k}\n${v}` : "", styles: {} })));
  autoTable(doc, { body: identBody, startY, theme: "grid", margin: { left: L + half }, tableWidth: half, styles: { ...base, minCellHeight: 26 }, columnStyles: { 0: { cellWidth: cell }, 1: { cellWidth: cell } },
    didParseCell: (h) => { h.cell.text = ["", ""]; },
    didDrawCell: (h) => { // bold the value line
      const raw = String((h.cell.raw as { content?: string })?.content ?? ""); const [k, v] = raw.split("\n");
      if (!k) return;
      doc.setFont(F, "normal"); doc.setFontSize(6.8); doc.setTextColor(60); doc.text(k, h.cell.x + 4, h.cell.y + 10);
      doc.setFont(F, "bold"); doc.setFontSize(7.8); doc.setTextColor(15); doc.text(doc.splitTextToSize(v ?? "", h.cell.width - 8).slice(0, 2), h.cell.x + 4, h.cell.y + 20);
    } });
  const identEnd = after();
  // business box (left), same height
  doc.setDrawColor(150); doc.setLineWidth(0.5); doc.rect(L, startY, half, identEnd - startY);
  let by = startY + 8;
  if (logo) { try { doc.addImage(logo, "JPEG", L + 6, by, 92, 24); by += 30; } catch { /* no logo */ } }
  doc.setTextColor(20);
  if (s.showBusinessName !== false) { doc.setFont(F, "bold"); doc.setFontSize(8.5); doc.text(doc.splitTextToSize(b.name || "Innovative Photo Designers", half - 12), L + 6, by + 4); by += 12; }
  doc.setFont(F, "normal"); doc.setFontSize(6.5); doc.setTextColor(70);
  const bl = [b.address, b.phone ? `Ph: ${b.phone}` : "", b.email, b.gstin ? `GSTIN: ${b.gstin}` : ""].filter(Boolean) as string[];
  doc.text(doc.splitTextToSize(bl.join("\n"), half - 12).slice(0, 6), L + 6, by + 3);

  // bill to
  const billLines = [c.phone ? `Contact No. : ${c.phone}` : "", c.address ?? ""].filter(Boolean);
  doc.setFont(F, "normal"); doc.setFontSize(7.5); doc.setTextColor(60); doc.text("Bill To", L + 5, identEnd + 11);
  doc.setFont(F, "bold"); doc.setFontSize(8.5); doc.setTextColor(15);
  const nameLines = doc.splitTextToSize(c.name || "—", CW - 10).slice(0, 2) as string[];
  doc.text(nameLines, L + 5, identEnd + 24);
  doc.setFont(F, "normal"); doc.setFontSize(7.5); doc.setTextColor(20);
  const extra = billLines.flatMap((x) => doc.splitTextToSize(x, CW - 10) as string[]).slice(0, 3);
  if (extra.length) doc.text(extra, L + 5, identEnd + 24 + nameLines.length * 10 + 2);
  const billEnd = identEnd + 26 + nameLines.length * 10 + extra.length * 9;
  doc.setDrawColor(150); doc.rect(L, identEnd, CW, billEnd - identEnd);

  // items
  const rows = invoiceRows(s);
  const body: (string | { content: string; colSpan?: number; styles?: object })[][] = [];
  let n = 0, lastGroup: string | undefined;
  for (const r of rows) {
    if (r.group && r.group !== lastGroup) { body.push([{ content: r.group, colSpan: 5, styles: { fontStyle: "bold", fillColor: [243, 244, 248] } }]); lastGroup = r.group; }
    body.push([String(++n), r.name, String(r.qty), money(r.rate), money(r.amount)]);
  }
  if (!rows.length) body.push([{ content: "No items yet", colSpan: 5, styles: { halign: "center", textColor: [130, 130, 130] } }]);
  autoTable(doc, { head: [["#", "Item name", "Quantity", "Price/ Unit", "Amount"]], body, startY: billEnd, theme: "grid", margin: { left: L, right: W - Rx }, tableWidth: CW,
    styles: base, headStyles: { font: F, fontStyle: "bold", fillColor: [255, 255, 255], textColor: [20, 20, 20], lineColor: [150, 150, 150], lineWidth: 0.5 },
    columnStyles: { 0: { cellWidth: 18 }, 1: { fontStyle: "bold" }, 2: { cellWidth: 48, halign: "right" }, 3: { cellWidth: 62, halign: "right" }, 4: { cellWidth: 66, halign: "right" } },
    didParseCell: (h) => { if (h.section === "head" && h.column.index >= 2) h.cell.styles.halign = "right"; } });
  let y = after();

  // amounts
  const paid = r2(opts.paid ?? 0), prev = r2(Math.max(0, opts.previousBalance ?? 0));
  const balance = r2(s.total - paid);
  const amt: [string, string, boolean?][] = [["Sub Total", money(s.subtotal)]];
  if (s.discountAmount) amt.push([`Discount${s.discountType === "percent" ? ` (${s.discountValue}%)` : ""}`, `− ${money(s.discountAmount)}`]);
  if (s.taxEnabled && s.tax) amt.push([`${s.taxLabel} @ ${s.taxRate}%`, money(s.tax)]);
  amt.push(["Total", money(s.total), true], ["Received", money(paid)], ["Balance", money(balance)], ["Previous Balance", money(prev)], ["Current Balance", money(r2(balance + prev))]);
  if (y + 14 * amt.length + 90 > H - 20) { doc.addPage(); y = 30; }
  const leftW = CW / 2;
  autoTable(doc, { head: [["Amounts", ""]], body: amt.map(([k, v]) => [k, v]), startY: y, theme: "plain", margin: { left: L + leftW, right: W - Rx }, tableWidth: CW - leftW,
    styles: { ...base, lineWidth: 0, cellPadding: { top: 2.5, bottom: 2.5, left: 4, right: 4 } }, headStyles: { font: F, fontStyle: "bold", textColor: [20, 20, 20] }, columnStyles: { 1: { halign: "right" } },
    didParseCell: (h) => { if (h.section === "body" && amt[h.row.index]?.[2]) h.cell.styles.fontStyle = "bold"; if (h.section === "body" && amt[h.row.index]?.[0] === "Previous Balance") h.cell.styles.cellPadding = { top: 7, bottom: 2.5, left: 4, right: 4 }; } });
  const amtEnd = after();
  doc.setDrawColor(150); doc.rect(L, y, CW, amtEnd - y + 4); doc.line(L + leftW, y, L + leftW, amtEnd + 4);
  doc.setFont(F, "normal"); doc.setFontSize(7.5); doc.setTextColor(20); doc.text("Invoice Amount in Words", L + 4, y + 11);
  doc.setFont(F, "bold"); doc.text(doc.splitTextToSize(amountInWords(s.total), leftW - 10), L + 4, y + 24);
  y = amtEnd + 4;

  // terms
  const terms = termsText(), notes = ev.notes?.trim();
  const tLines = [...doc.splitTextToSize(terms, CW - 10) as string[]];
  const boxH = 34 + tLines.length * 9 + (notes ? 12 : 0);
  if (y + boxH > H - 16) { doc.addPage(); y = 30; }
  doc.rect(L, y, CW, boxH);
  doc.setFont(F, "bold"); doc.setFontSize(7.5); doc.text("Terms and conditions", L + 5, y + 12);
  doc.setFont(F, "normal"); doc.setFontSize(7); doc.text(tLines, L + 5, y + 23);
  let ty = y + 23 + tLines.length * 9;
  if (notes) { doc.setTextColor(80); doc.text(doc.splitTextToSize(`Note: ${notes}`, CW - 10).slice(0, 1), L + 5, ty + 2); ty += 12; doc.setTextColor(20); }
  doc.text("Thanks for doing business with us!", L + 5, ty + 6);

  const pages = doc.getNumberOfPages();
  if (pages > 1) for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFont(F, "normal"); doc.setFontSize(6.5); doc.setTextColor(150); doc.text(`Page ${i} of ${pages}`, Rx, H - 10, { align: "right" }); }
  return doc.output("blob");
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
/** Open the PDF in a new tab to view or print it. */
export function openBlob(blob: Blob) {
  const url = URL.createObjectURL(blob); const w = window.open(url, "_blank");
  if (!w) downloadBlob(blob, "invoice.pdf");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
