import { formatRupiah, formatTanggal } from "./finance";

export type InvoiceLineItem = {
  id: string;
  description: string;
  qty: number;
  unitPrice: number;
};

export type InvoiceDraft = {
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  senderName: string;
  senderContact: string;
  recipientName: string;
  recipientPhone: string;
  items: InvoiceLineItem[];
  discountAmount: number;
  taxPercent: number;
  notes: string;
};

export type InvoiceTotals = {
  subtotal: number;
  discount: number;
  taxableBase: number;
  taxAmount: number;
  grandTotal: number;
};

export function generateInvoiceNumber(dateIso: string): string {
  const compact = dateIso.replace(/-/g, "").slice(0, 8) || "20261126";
  const rand = String(Math.floor(100 + Math.random() * 900));
  return `INV-${compact}-${rand}`;
}

export function calculateInvoiceTotals(
  items: InvoiceLineItem[],
  discountAmount: number,
  taxPercent: number,
): InvoiceTotals {
  const subtotal = items.reduce((sum, item) => {
    const qty = Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 0;
    const price = Number.isFinite(item.unitPrice) && item.unitPrice >= 0 ? item.unitPrice : 0;
    return sum + qty * price;
  }, 0);

  const safeDiscount =
    Number.isFinite(discountAmount) && discountAmount > 0 ? Math.min(discountAmount, subtotal) : 0;
  const taxableBase = Math.max(0, subtotal - safeDiscount);
  const safeTaxPct = Number.isFinite(taxPercent) && taxPercent > 0 ? Math.min(taxPercent, 100) : 0;
  const taxAmount = Math.round((taxableBase * safeTaxPct) / 100);
  const grandTotal = taxableBase + taxAmount;

  return { subtotal, discount: safeDiscount, taxableBase, taxAmount, grandTotal };
}

/**
 * Normalizes Indonesian phone numbers (08xx -> 628xx) for wa.me links.
 */
export function normalizeWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("62")) return digits;
  return digits;
}

export function buildWhatsAppInvoiceUrl(draft: InvoiceDraft, totals: InvoiceTotals): string {
  const phone = normalizeWhatsAppPhone(draft.recipientPhone);
  const itemLines = draft.items
    .filter((i) => i.description.trim() && i.qty > 0)
    .map(
      (i, idx) =>
        `${idx + 1}. ${i.description.trim()} (${i.qty} x ${formatRupiah(i.unitPrice)}) = ${formatRupiah(i.qty * i.unitPrice)}`,
    )
    .join("\n");

  const parts = [
    `Halo ${draft.recipientName.trim() || "Pelanggan"},`,
    `Berikut rincian tagihan *${draft.invoiceNumber}* dari *${draft.senderName.trim() || "MyFinance"}*:`,
    "",
    itemLines || "-",
    "",
    ...(totals.discount > 0 ? [`Diskon: -${formatRupiah(totals.discount)}`] : []),
    ...(totals.taxAmount > 0
      ? [`Pajak (${draft.taxPercent}%): ${formatRupiah(totals.taxAmount)}`]
      : []),
    `*Total Tagihan: ${formatRupiah(totals.grandTotal)}*`,
    `Jatuh Tempo: ${draft.dueDate ? formatTanggal(draft.dueDate) : "-"}`,
    ...(draft.notes.trim() ? ["", `Catatan: ${draft.notes.trim()}`] : []),
    "",
    "Terima kasih.",
  ];

  const text = encodeURIComponent(parts.join("\n"));
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}
