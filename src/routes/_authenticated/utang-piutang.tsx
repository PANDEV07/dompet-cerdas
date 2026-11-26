import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookUser,
  CheckCircle2,
  Clock,
  MessageCircle,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAddDebt, useDebts, useDeleteDebt, useProfile, useRecordDebtPayment } from "@/lib/db";
import {
  buildDebtWhatsAppReminderUrl,
  summarizeDebts,
  type DebtKind,
  type DebtRecord,
} from "@/lib/debts";
import {
  formatRupiah,
  formatRupiahInput,
  formatTanggal,
  parseRupiahInput,
  todayISO,
} from "@/lib/finance";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/utang-piutang")({
  head: () => ({
    meta: [
      { title: "Utang & Piutang — MyFinance" },
      {
        name: "description",
        content: "Catat utang, piutang, cicilan pelunasan, dan pengingat WhatsApp ala BukuWarung.",
      },
    ],
  }),
  component: UtangPiutangPage,
});

export function UtangPiutangPage() {
  const { data: debts = [], isLoading } = useDebts();
  const { data: profile } = useProfile();
  const addDebt = useAddDebt();
  const deleteDebt = useDeleteDebt();

  const [kind, setKind] = useState<DebtKind>("PIUTANG");
  const [counterpartyName, setCounterpartyName] = useState("");
  const [counterpartyPhone, setCounterpartyPhone] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [description, setDescription] = useState("");

  const [kindFilter, setKindFilter] = useState<"SEMUA" | DebtKind>("SEMUA");
  const [statusFilter, setStatusFilter] = useState<"AKTIF" | "LUNAS" | "SEMUA">("AKTIF");
  const [query, setQuery] = useState("");
  const [payingDebt, setPayingDebt] = useState<DebtRecord | null>(null);

  const today = todayISO();
  const summary = useMemo(() => summarizeDebts(debts, today), [debts, today]);

  const filtered = useMemo(
    () =>
      debts.filter((d) => {
        if (kindFilter !== "SEMUA" && d.kind !== kindFilter) return false;
        if (statusFilter === "AKTIF" && d.status === "LUNAS") return false;
        if (statusFilter === "LUNAS" && d.status !== "LUNAS") return false;
        if (
          query.trim() &&
          !(d.counterpartyName + " " + d.description + " " + d.counterpartyPhone)
            .toLowerCase()
            .includes(query.toLowerCase())
        ) {
          return false;
        }
        return true;
      }),
    [debts, kindFilter, statusFilter, query],
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const totalAmount = parseRupiahInput(amountInput);
    if (!totalAmount || totalAmount <= 0) {
      toast.error("Nominal harus lebih dari Rp 0.");
      return;
    }
    addDebt.mutate(
      {
        kind,
        counterpartyName,
        counterpartyPhone,
        description,
        totalAmount,
        ...(dueDate ? { dueDate } : {}),
      },
      {
        onSuccess: () => {
          setCounterpartyName("");
          setCounterpartyPhone("");
          setAmountInput("");
          setDueDate("");
          setDescription("");
          toast.success(kind === "PIUTANG" ? "Piutang dicatat" : "Utang dicatat");
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <AppShell
      title="Buku Utang & Piutang"
      subtitle="Pantau tagihan pelanggan (piutang), utang Anda, cicilan pelunasan, dan pengingat WhatsApp."
    >
      {/* KPI Summary Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Total Piutang Aktif ({summary.activeReceivableCount})
          </p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-income">
            {formatRupiah(summary.totalReceivableRemaining)}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Uang yang masih harus ditagih</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Total Utang Aktif ({summary.activePayableCount})
          </p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-expense">
            {formatRupiah(summary.totalPayableRemaining)}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Kewajiban yang harus dibayar</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-muted-foreground">Lewat Jatuh Tempo</p>
          <p
            className={`mt-1 font-display text-2xl font-bold tabular-nums ${
              summary.overdueCount > 0 ? "text-warning" : "text-foreground"
            }`}
          >
            {summary.overdueCount} catatan
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Otomatis masuk hitungan Neraca di Laporan
          </p>
        </Card>
      </div>

      {/* Add Debt / Receivable Form */}
      <Card className="mt-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-foreground">Tambah Catatan Baru</h2>
            <p className="text-xs text-muted-foreground">
              Pilih Piutang (orang berutang ke Anda) atau Utang (Anda berutang ke pihak lain).
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            {(
              [
                { id: "PIUTANG", label: "Piutang (Tagih)" },
                { id: "UTANG", label: "Utang (Bayar)" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKind(opt.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  kind === opt.id
                    ? opt.id === "PIUTANG"
                      ? "bg-income text-white shadow-xs"
                      : "bg-expense text-white shadow-xs"
                    : "text-muted-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <input
            required
            maxLength={100}
            value={counterpartyName}
            onChange={(e) => setCounterpartyName(e.target.value)}
            placeholder={
              kind === "PIUTANG" ? "Nama peminjam / klien" : "Nama pemberi utang / supplier"
            }
            className={`${inputCls} lg:col-span-2`}
          />
          <input
            maxLength={30}
            value={counterpartyPhone}
            onChange={(e) => setCounterpartyPhone(e.target.value)}
            placeholder="No. WhatsApp (opsional)"
            className={inputCls}
          />
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">
              Rp
            </span>
            <input
              required
              inputMode="numeric"
              value={amountInput}
              onChange={(e) => setAmountInput(formatRupiahInput(e.target.value))}
              placeholder="Nominal"
              className={`${inputCls} pl-9 font-semibold tabular-nums`}
            />
          </div>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            aria-label="Tanggal jatuh tempo"
            title="Tanggal jatuh tempo (opsional)"
            className={inputCls}
          />
          <button type="submit" disabled={addDebt.isPending} className={btnCls}>
            <Plus className="h-4 w-4" />
            {addDebt.isPending ? "Menyimpan…" : "Simpan"}
          </button>
          <input
            maxLength={300}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Keterangan / rincian barang atau pinjaman (opsional)"
            className={`${inputCls} sm:col-span-2 lg:col-span-6`}
          />
        </form>
      </Card>

      {/* Filter Bar */}
      <Card className="mt-6 flex flex-col gap-3 p-4 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama, nomor WA, atau keterangan…"
            className={`${inputCls} pl-10`}
          />
        </div>
        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as "SEMUA" | DebtKind)}
          aria-label="Filter jenis utang piutang"
          className={`${inputCls} sm:w-44`}
        >
          <option value="SEMUA">Semua jenis</option>
          <option value="PIUTANG">Piutang saja</option>
          <option value="UTANG">Utang saja</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "AKTIF" | "LUNAS" | "SEMUA")}
          aria-label="Filter status pelunasan"
          className={`${inputCls} sm:w-40`}
        >
          <option value="AKTIF">Belum lunas</option>
          <option value="LUNAS">Sudah lunas</option>
          <option value="SEMUA">Semua status</option>
        </select>
      </Card>

      {/* List */}
      <div className="mt-5">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Memuat catatan utang & piutang…</p>
        ) : filtered.length === 0 ? (
          <Empty
            icon={BookUser}
            title="Belum ada catatan utang atau piutang"
            text="Tambahkan catatan di formulir atas untuk memantau tagihan, cicilan, dan pengingat WhatsApp."
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {filtered.map((d) => {
              const isPiutang = d.kind === "PIUTANG";
              const isPaidOff = d.status === "LUNAS";
              const isOverdue = !isPaidOff && Boolean(d.dueDate && d.dueDate < today);
              const pct =
                d.totalAmount > 0
                  ? Math.min(100, Math.round((d.paidAmount / d.totalAmount) * 100))
                  : 0;

              return (
                <Card key={d.id} className="flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                            isPiutang
                              ? "bg-income-soft text-income"
                              : "bg-expense-soft text-expense"
                          }`}
                        >
                          {isPiutang ? (
                            <ArrowDownLeft className="h-4 w-4" />
                          ) : (
                            <ArrowUpRight className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-bold text-foreground">{d.counterpartyName}</p>
                          <p className="text-xs text-muted-foreground">
                            {isPiutang ? "Piutang" : "Utang"}
                            {d.counterpartyPhone ? ` · ${d.counterpartyPhone}` : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap justify-end gap-1">
                        {isPaidOff ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-income-soft px-2.5 py-0.5 text-[11px] font-semibold text-income">
                            <CheckCircle2 className="h-3 w-3" />
                            Lunas
                          </span>
                        ) : isOverdue ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-semibold text-warning">
                            <Clock className="h-3 w-3" />
                            Lewat tempo
                          </span>
                        ) : (
                          <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                            {d.status === "CICILAN" ? "Cicilan" : "Belum lunas"}
                          </span>
                        )}
                      </div>
                    </div>

                    {d.description && (
                      <p className="mt-2.5 text-xs text-muted-foreground">{d.description}</p>
                    )}

                    <div className="mt-3 flex items-baseline justify-between gap-2">
                      <div>
                        <p className="text-[11px] text-muted-foreground">Sisa Tagihan</p>
                        <p
                          className={`font-display text-xl font-bold tabular-nums ${
                            isPaidOff
                              ? "text-income"
                              : isPiutang
                                ? "text-foreground"
                                : "text-expense"
                          }`}
                        >
                          {formatRupiah(d.remainingAmount)}
                        </p>
                      </div>
                      <div className="text-right text-xs text-muted-foreground tabular-nums">
                        <p>Total: {formatRupiah(d.totalAmount)}</p>
                        <p>
                          Terbayar: {formatRupiah(d.paidAmount)} ({pct}%)
                        </p>
                      </div>
                    </div>

                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full transition-all ${
                          isPaidOff ? "bg-income" : "bg-gradient-to-r from-blue-600 to-sky-400"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {d.dueDate && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Jatuh tempo:{" "}
                        <strong className={isOverdue ? "text-warning" : "text-foreground"}>
                          {formatTanggal(d.dueDate)}
                        </strong>
                      </p>
                    )}

                    {d.payments.length > 0 && (
                      <div className="mt-3 rounded-xl bg-muted/40 p-2.5">
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          Riwayat Pembayaran ({d.payments.length})
                        </p>
                        <ul className="mt-1 space-y-1 text-xs">
                          {d.payments.slice(0, 3).map((p) => (
                            <li key={p.id} className="flex justify-between gap-2">
                              <span className="truncate text-muted-foreground">
                                {formatTanggal(p.paymentDate)}
                                {p.note ? ` · ${p.note}` : ""}
                              </span>
                              <span className="shrink-0 font-semibold tabular-nums text-foreground">
                                {formatRupiah(p.amount)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
                    {!isPaidOff && (
                      <button
                        type="button"
                        onClick={() => setPayingDebt(d)}
                        className={`${btnCls} flex-1 py-2 text-xs`}
                      >
                        {isPiutang ? "Catat Penerimaan" : "Catat Pembayaran"}
                      </button>
                    )}
                    {!isPaidOff && (
                      <a
                        href={buildDebtWhatsAppReminderUrl(d, profile?.fullName)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${secondaryBtnCls} py-2 text-xs`}
                      >
                        <MessageCircle className="h-3.5 w-3.5 text-income" />
                        WhatsApp
                      </a>
                    )}
                    {d.paidAmount === 0 && (
                      <button
                        type="button"
                        disabled={deleteDebt.isPending}
                        onClick={() => {
                          if (confirm("Hapus catatan utang/piutang ini?")) {
                            deleteDebt.mutate(d.id, {
                              onSuccess: () => toast.success("Catatan dihapus"),
                              onError: (err) => toast.error(err.message),
                            });
                          }
                        }}
                        aria-label="Hapus catatan"
                        className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground transition hover:bg-expense-soft hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {payingDebt && (
        <RecordPaymentDialog
          key={payingDebt.id}
          debt={payingDebt}
          onClose={() => setPayingDebt(null)}
        />
      )}
    </AppShell>
  );
}

function RecordPaymentDialog({ debt, onClose }: { debt: DebtRecord; onClose: () => void }) {
  const recordPayment = useRecordDebtPayment();
  const [amountInput, setAmountInput] = useState(() =>
    formatRupiahInput(String(debt.remainingAmount)),
  );
  const [paymentDate, setPaymentDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [syncTransaction, setSyncTransaction] = useState(true);

  const isPiutang = debt.kind === "PIUTANG";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseRupiahInput(amountInput);
    if (!amount || amount <= 0) {
      toast.error("Nominal pembayaran harus lebih dari Rp 0.");
      return;
    }
    if (amount > debt.remainingAmount) {
      toast.error(`Nominal tidak boleh melebihi sisa ${formatRupiah(debt.remainingAmount)}.`);
      return;
    }
    recordPayment.mutate(
      {
        debtId: debt.id,
        amount,
        paymentDate,
        note,
        syncTransaction,
      },
      {
        onSuccess: () => {
          toast.success(
            amount >= debt.remainingAmount
              ? "Pelunasan berhasil dicatat (LUNAS)"
              : "Pembayaran cicilan berhasil dicatat",
          );
          onClose();
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !recordPayment.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isPiutang
              ? `Terima Piutang — ${debt.counterpartyName}`
              : `Bayar Utang — ${debt.counterpartyName}`}
          </DialogTitle>
          <DialogDescription>
            Sisa tagihan saat ini: <strong>{formatRupiah(debt.remainingAmount)}</strong>. Anda dapat
            mencatat pembayaran sebagian (cicilan) atau langsung lunas.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Nominal Pembayaran</span>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
                Rp
              </span>
              <input
                required
                inputMode="numeric"
                value={amountInput}
                onChange={(e) => setAmountInput(formatRupiahInput(e.target.value))}
                className={`${inputCls} pl-10 font-semibold tabular-nums`}
              />
            </div>
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Tanggal Pembayaran</span>
            <input
              type="date"
              required
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Catatan (opsional)</span>
            <input
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Misal: Transfer BCA tahap 1"
              className={inputCls}
            />
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/80 bg-muted/35 p-3 text-xs">
            <input
              type="checkbox"
              checked={syncTransaction}
              onChange={(e) => setSyncTransaction(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-primary"
            />
            <span>
              <strong className="block text-foreground">
                Catat otomatis ke Riwayat Transaksi & Saldo
              </strong>
              <span className="text-muted-foreground">
                {isPiutang
                  ? "Menambah Pemasukan secara atomik ke saldo dompet Anda."
                  : "Mengurangi Saldo sebagai Pengeluaran (divalidasi agar saldo tidak negatif)."}
              </span>
            </span>
          </label>

          <div className="flex gap-2">
            <button type="submit" disabled={recordPayment.isPending} className={`${btnCls} flex-1`}>
              {recordPayment.isPending ? "Memproses…" : "Simpan Pembayaran"}
            </button>
            <DialogClose asChild>
              <button type="button" disabled={recordPayment.isPending} className={secondaryBtnCls}>
                Batal
              </button>
            </DialogClose>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
