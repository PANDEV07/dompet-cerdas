import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { MessageCircle, Plus, Printer, Trash2, Wallet } from "lucide-react";
import { AppShell, Card, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import { useProfile } from "@/lib/db";
import { formatRupiah, formatTanggal, todayISO } from "@/lib/finance";
import {
  buildWhatsAppInvoiceUrl,
  calculateInvoiceTotals,
  generateInvoiceNumber,
  type InvoiceDraft,
  type InvoiceLineItem,
} from "@/lib/invoice";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/invoice")({
  head: () => ({
    meta: [
      { title: "Buat Invoice — MyFinance" },
      {
        name: "description",
        content: "Buat faktur / tagihan modern siap cetak PDF dan kirim via WhatsApp.",
      },
    ],
  }),
  component: InvoicePage,
});

function addDaysIso(baseIso: string, days: number): string {
  const d = new Date(`${baseIso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return baseIso;
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function InvoicePage() {
  const { data: profile } = useProfile();
  const today = todayISO();

  const [draft, setDraft] = useState<InvoiceDraft>(() => ({
    invoiceNumber: generateInvoiceNumber(today),
    issueDate: today,
    dueDate: addDaysIso(today, 7),
    senderName: "MyFinance",
    senderContact: "",
    recipientName: "",
    recipientPhone: "",
    items: [{ id: "item-1", description: "", qty: 1, unitPrice: 0 }],
    discountAmount: 0,
    taxPercent: 0,
    notes: "Mohon lakukan pembayaran sebelum tanggal jatuh tempo. Terima kasih.",
  }));

  useEffect(() => {
    if (profile?.fullName) {
      setDraft((prev) =>
        prev.senderName === "MyFinance"
          ? { ...prev, senderName: profile.fullName, senderContact: profile.email }
          : prev,
      );
    }
  }, [profile]);

  const totals = useMemo(
    () => calculateInvoiceTotals(draft.items, draft.discountAmount, draft.taxPercent),
    [draft.items, draft.discountAmount, draft.taxPercent],
  );

  const updateItem = (id: string, patch: Partial<InvoiceLineItem>) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const addItem = () => {
    setDraft((prev) => ({
      ...prev,
      items: [...prev.items, { id: `item-${Date.now()}`, description: "", qty: 1, unitPrice: 0 }],
    }));
  };

  const removeItem = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.length > 1 ? prev.items.filter((i) => i.id !== id) : prev.items,
    }));
  };

  const handleShareWhatsApp = () => {
    if (totals.grandTotal <= 0) {
      toast.error("Isi minimal satu item tagihan terlebih dahulu.");
      return;
    }
    const url = buildWhatsAppInvoiceUrl(draft, totals);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <AppShell
      title="Invoice & Tagihan Modern"
      subtitle="Susun nota tagihan profesional siap cetak PDF atau kirim langsung ke WhatsApp klien."
      action={
        <div className="no-print flex items-center gap-2">
          <button type="button" onClick={handleShareWhatsApp} className={secondaryBtnCls}>
            <MessageCircle className="h-4 w-4 text-income" />
            <span className="hidden sm:inline">Kirim WhatsApp</span>
          </button>
          <button type="button" onClick={() => window.print()} className={btnCls}>
            <Printer className="h-4 w-4" />
            <span className="hidden sm:inline">Cetak / PDF</span>
          </button>
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Editor Panel (hidden when printing) */}
        <Card className="no-print space-y-5 lg:col-span-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Nomor Invoice</span>
              <input
                value={draft.invoiceNumber}
                onChange={(e) => setDraft({ ...draft, invoiceNumber: e.target.value })}
                className={inputCls}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Pengirim / Usaha</span>
              <input
                value={draft.senderName}
                onChange={(e) => setDraft({ ...draft, senderName: e.target.value })}
                className={inputCls}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Tanggal Terbit</span>
              <input
                type="date"
                value={draft.issueDate}
                onChange={(e) => setDraft({ ...draft, issueDate: e.target.value })}
                className={inputCls}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Jatuh Tempo</span>
              <input
                type="date"
                value={draft.dueDate}
                onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                className={inputCls}
              />
            </label>
          </div>

          <div className="grid gap-3 border-t border-border/70 pt-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">
                Nama Penerima / Klien
              </span>
              <input
                value={draft.recipientName}
                onChange={(e) => setDraft({ ...draft, recipientName: e.target.value })}
                placeholder="Misal: Budi Santoso"
                className={inputCls}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">
                No. WhatsApp Klien (opsional)
              </span>
              <input
                value={draft.recipientPhone}
                onChange={(e) => setDraft({ ...draft, recipientPhone: e.target.value })}
                placeholder="0812xxxxxxxx"
                className={inputCls}
              />
            </label>
          </div>

          {/* Line Items */}
          <div className="space-y-3 border-t border-border/70 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold">Daftar Item Tagihan</span>
              <button
                type="button"
                onClick={addItem}
                className={`${secondaryBtnCls} px-3 py-1.5 text-xs`}
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Item
              </button>
            </div>

            {draft.items.map((item, idx) => (
              <div
                key={item.id}
                className="grid gap-2 rounded-xl border border-border/70 bg-muted/30 p-3 sm:grid-cols-12"
              >
                <input
                  value={item.description}
                  onChange={(e) => updateItem(item.id, { description: e.target.value })}
                  placeholder={`Deskripsi item #${idx + 1}`}
                  className={`${inputCls} sm:col-span-6`}
                />
                <input
                  type="number"
                  min={1}
                  value={item.qty}
                  onChange={(e) => updateItem(item.id, { qty: Number(e.target.value) })}
                  placeholder="Qty"
                  className={`${inputCls} tabular-nums sm:col-span-2`}
                />
                <input
                  type="number"
                  min={0}
                  value={item.unitPrice}
                  onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) })}
                  placeholder="Harga"
                  className={`${inputCls} tabular-nums sm:col-span-3`}
                />
                <button
                  type="button"
                  onClick={() => removeItem(item.id)}
                  disabled={draft.items.length === 1}
                  aria-label="Hapus item"
                  className="grid h-10 place-items-center rounded-xl text-muted-foreground transition hover:bg-expense-soft hover:text-destructive disabled:opacity-40 sm:col-span-1"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          {/* Discount, Tax, Notes */}
          <div className="grid gap-3 border-t border-border/70 pt-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Diskon (Rp)</span>
              <input
                type="number"
                min={0}
                value={draft.discountAmount}
                onChange={(e) => setDraft({ ...draft, discountAmount: Number(e.target.value) })}
                className={`${inputCls} tabular-nums`}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Pajak / PPN (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={draft.taxPercent}
                onChange={(e) => setDraft({ ...draft, taxPercent: Number(e.target.value) })}
                className={`${inputCls} tabular-nums`}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-muted-foreground">
              Catatan / Info Pembayaran
            </span>
            <textarea
              rows={2}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              className={inputCls}
            />
          </label>
        </Card>

        {/* Right Live Printable Preview */}
        <Card className="lg:col-span-6 print:border-0 print:shadow-none">
          <div className="flex items-start justify-between gap-4 border-b border-border/80 pb-5">
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-hero text-white">
                <Wallet className="h-5 w-5" />
              </span>
              <div>
                <p className="font-display text-lg font-bold text-foreground">
                  {draft.senderName || "MyFinance"}
                </p>
                {draft.senderContact && (
                  <p className="text-xs text-muted-foreground">{draft.senderContact}</p>
                )}
              </div>
            </div>
            <div className="text-right">
              <span className="inline-block rounded-full bg-primary-soft px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary">
                INVOICE
              </span>
              <p className="mt-1.5 text-sm font-bold tabular-nums text-foreground">
                {draft.invoiceNumber}
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4 text-xs">
            <div>
              <p className="font-semibold uppercase text-muted-foreground">Ditagihkan Kepada</p>
              <p className="mt-1 text-sm font-bold text-foreground">
                {draft.recipientName || "Nama Penerima"}
              </p>
              {draft.recipientPhone && (
                <p className="text-muted-foreground">{draft.recipientPhone}</p>
              )}
            </div>
            <div className="text-right">
              <p className="text-muted-foreground">
                Terbit:{" "}
                <strong className="text-foreground">
                  {draft.issueDate ? formatTanggal(draft.issueDate) : "—"}
                </strong>
              </p>
              <p className="mt-1 text-muted-foreground">
                Jatuh Tempo:{" "}
                <strong className="text-foreground">
                  {draft.dueDate ? formatTanggal(draft.dueDate) : "—"}
                </strong>
              </p>
            </div>
          </div>

          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                  <th className="py-2 pr-2">Deskripsi</th>
                  <th className="py-2 px-2 text-right">Qty</th>
                  <th className="py-2 px-2 text-right">Harga</th>
                  <th className="py-2 pl-2 text-right">Jumlah</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {draft.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-2 font-medium text-foreground">
                      {item.description || "Item tagihan"}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-muted-foreground">
                      {item.qty}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-muted-foreground">
                      {formatRupiah(item.unitPrice)}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-semibold tabular-nums text-foreground">
                      {formatRupiah((item.qty || 0) * (item.unitPrice || 0))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-5 ml-auto max-w-xs space-y-2 border-t border-border/80 pt-4 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span className="font-semibold tabular-nums">{formatRupiah(totals.subtotal)}</span>
            </div>
            {totals.discount > 0 && (
              <div className="flex justify-between text-income">
                <span>Diskon</span>
                <span className="font-semibold tabular-nums">−{formatRupiah(totals.discount)}</span>
              </div>
            )}
            {totals.taxAmount > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pajak ({draft.taxPercent}%)</span>
                <span className="font-semibold tabular-nums">{formatRupiah(totals.taxAmount)}</span>
              </div>
            )}
            <div className="flex justify-between rounded-xl bg-primary-soft/50 px-3 py-2.5 text-base font-bold text-primary">
              <span>Total Tagihan</span>
              <span className="tabular-nums">{formatRupiah(totals.grandTotal)}</span>
            </div>
          </div>

          {draft.notes.trim() && (
            <div className="mt-6 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">Catatan Pembayaran</p>
              <p className="mt-1 whitespace-pre-line">{draft.notes}</p>
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
