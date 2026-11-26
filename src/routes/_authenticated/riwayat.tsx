import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  ExternalLink,
  FileText,
  History,
  Paperclip,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import { buildTransactionsCsv, downloadCsv } from "@/lib/csv";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatRupiah,
  formatRupiahInput,
  formatTanggal,
  isValidDateISO,
  parseRupiahInput,
  summarize,
  type Category,
  type Transaction,
  type TxType,
} from "@/lib/finance";
import { formatFileSize, isReceiptImage, isReceiptPdf, validateReceiptFile } from "@/lib/receipts";
import {
  useCategories,
  useCreateReceiptSignedUrl,
  useCreditInstallments,
  useDeleteTransaction,
  useDeleteTransactionReceipt,
  useReplaceTransactionReceipt,
  useTransactionsWithMeta,
  useUpdateTransaction,
} from "@/lib/db";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/riwayat")({
  head: () => ({
    meta: [
      { title: "Riwayat Transaksi — MyFinance" },
      { name: "description", content: "Lihat dan cari seluruh riwayat transaksi Anda." },
      { property: "og:title", content: "Riwayat Transaksi — MyFinance" },
      { property: "og:description", content: "Lihat dan cari seluruh riwayat transaksi Anda." },
    ],
  }),
  component: Riwayat,
});

export function Riwayat() {
  const { data: txMeta, isLoading } = useTransactionsWithMeta();
  const transactions = useMemo(() => txMeta?.transactions ?? [], [txMeta?.transactions]);
  const isReceiptSchemaReady = txMeta?.isReceiptSchemaReady ?? true;
  const { data: categories = [] } = useCategories();
  const { data: creditInstallments = [] } = useCreditInstallments();
  const del = useDeleteTransaction();
  const [q, setQ] = useState("");
  const [type, setType] = useState("semua");
  const [categoryFilter, setCategoryFilter] = useState("semua");
  const [receiptFilter, setReceiptFilter] = useState<"semua" | "dengan-nota" | "tanpa-nota">(
    "semua",
  );
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [receiptTxId, setReceiptTxId] = useState<string | null>(null);

  const hasActiveFilter =
    Boolean(q.trim()) ||
    type !== "semua" ||
    categoryFilter !== "semua" ||
    receiptFilter !== "semua" ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const resetFilters = () => {
    setQ("");
    setType("semua");
    setCategoryFilter("semua");
    setReceiptFilter("semua");
    setDateFrom("");
    setDateTo("");
  };

  const linkedCreditTxIds = useMemo(
    () =>
      new Set(
        creditInstallments
          .map((item) => item.transaction_id)
          .filter((id): id is string => Boolean(id)),
      ),
    [creditInstallments],
  );

  const activeReceiptTx = useMemo(
    () => (receiptTxId ? (transactions.find((t) => t.id === receiptTxId) ?? null) : null),
    [receiptTxId, transactions],
  );

  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "Tanpa kategori";
  const list = [...transactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((t) => {
      if (type !== "semua" && t.type !== type) return false;
      if (categoryFilter === "tanpa-kategori" && t.categoryId) return false;
      if (
        categoryFilter !== "semua" &&
        categoryFilter !== "tanpa-kategori" &&
        t.categoryId !== categoryFilter
      ) {
        return false;
      }
      if (receiptFilter === "dengan-nota" && !t.receiptPath) return false;
      if (receiptFilter === "tanpa-nota" && t.receiptPath) return false;
      if (dateFrom && t.date < dateFrom) return false;
      if (dateTo && t.date > dateTo) return false;
      if (
        q.trim() &&
        !(t.note + " " + catName(t.categoryId)).toLowerCase().includes(q.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  const filteredSummary = summarize(list);

  const handleExportCsv = () => {
    if (list.length === 0) {
      toast.error("Tidak ada data transaksi untuk diekspor.");
      return;
    }
    const csv = buildTransactionsCsv(list, catName);
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`myfinance-riwayat-${today}.csv`, csv);
    toast.success(`Berhasil mengekspor ${list.length} transaksi ke CSV`);
  };

  return (
    <AppShell
      title="Riwayat Transaksi"
      subtitle="Mutasi lengkap pemasukan, pengeluaran, cicilan kredit, dan arsip nota."
    >
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Memuat data…</p>
      ) : transactions.length === 0 ? (
        <Empty
          icon={History}
          title="Riwayat masih kosong"
          text="Semua transaksi yang Anda catat akan tampil di sini."
          action={
            <Link to="/transaksi" className={btnCls}>
              Catat transaksi
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          {/* Summary KPI Strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Transaksi Ditampilkan</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
                {list.length} transaksi
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Pemasukan Terfilter</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-income">
                +{formatRupiah(filteredSummary.income)}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Pengeluaran Terfilter</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-expense">
                −{formatRupiah(filteredSummary.expense)}
              </p>
            </Card>
          </div>

          {/* Advanced Filter & Export Toolbar */}
          <Card className="space-y-3 p-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Cari catatan atau kategori…"
                  className={`${inputCls} pl-10`}
                />
              </div>
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                aria-label="Filter jenis transaksi"
                className={`${inputCls} sm:w-44`}
              >
                <option value="semua">Semua jenis</option>
                <option value="pemasukan">Pemasukan</option>
                <option value="pengeluaran">Pengeluaran</option>
              </select>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={list.length === 0}
                className={`${secondaryBtnCls} shrink-0`}
              >
                <Download className="h-4 w-4" />
                Ekspor CSV
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filter kategori"
                className={inputCls}
              >
                <option value="semua">Semua kategori</option>
                <option value="tanpa-kategori">Tanpa kategori</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type === "pemasukan" ? "Masuk" : "Keluar"})
                  </option>
                ))}
              </select>

              <select
                value={receiptFilter}
                onChange={(e) =>
                  setReceiptFilter(e.target.value as "semua" | "dengan-nota" | "tanpa-nota")
                }
                aria-label="Filter status nota"
                className={inputCls}
              >
                <option value="semua">Semua status nota</option>
                <option value="dengan-nota">Dengan nota saja</option>
                <option value="tanpa-nota">Tanpa nota</option>
              </select>

              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Dari tanggal"
                title="Dari tanggal"
                className={inputCls}
              />

              <div className="flex gap-2">
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="Sampai tanggal"
                  title="Sampai tanggal"
                  className={inputCls}
                />
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    aria-label="Reset filter"
                    title="Reset filter"
                    className={`${secondaryBtnCls} px-3`}
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </Card>

          {/* Ledger List */}
          <Card className="overflow-hidden p-0">
            {list.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                Tidak ada transaksi yang cocok.
              </p>
            ) : (
              <ul className="divide-y divide-border/70">
                {list.map((t) => {
                  const isCreditTx = linkedCreditTxIds.has(t.id);
                  const hasReceipt = Boolean(t.receiptPath);
                  const isIncome = t.type === "pemasukan";
                  return (
                    <li
                      key={t.id}
                      className="flex items-center gap-3 px-4 py-4 transition hover:bg-muted/30 sm:px-5"
                    >
                      <span
                        className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${
                          isIncome ? "bg-income-soft text-income" : "bg-expense-soft text-expense"
                        }`}
                      >
                        {isIncome ? (
                          <ArrowDownLeft className="h-5 w-5" />
                        ) : (
                          <ArrowUpRight className="h-5 w-5" />
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">
                          {t.note || catName(t.categoryId)}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>
                            {catName(t.categoryId)} · {formatTanggal(t.date)}
                          </span>
                          {isCreditTx && (
                            <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">
                              Cicilan kredit
                            </span>
                          )}
                          {t.type === "pengeluaran" && hasReceipt && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary">
                              <Paperclip className="h-3 w-3" />
                              Nota
                            </span>
                          )}
                        </p>
                      </div>

                      <span
                        className={`whitespace-nowrap font-display text-sm font-bold tabular-nums sm:text-base ${
                          isIncome ? "text-income" : "text-expense"
                        }`}
                      >
                        {isIncome ? "+" : "−"}
                        {formatRupiah(t.amount)}
                      </span>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {t.type === "pengeluaran" && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!isReceiptSchemaReady) {
                                toast.error(
                                  "Fitur nota belum aktif karena migrasi database nota transaksi belum dijalankan.",
                                );
                                return;
                              }
                              setReceiptTxId(t.id);
                            }}
                            aria-label={hasReceipt ? "Lihat nota" : "Upload nota"}
                            title={hasReceipt ? "Lihat / kelola nota" : "Upload nota pengeluaran"}
                            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                              hasReceipt
                                ? "border-primary/30 bg-primary-soft text-primary hover:bg-primary/15"
                                : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                            }`}
                          >
                            {hasReceipt ? (
                              <>
                                <FileText className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">Nota</span>
                              </>
                            ) : (
                              <>
                                <Upload className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">Nota</span>
                              </>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (isCreditTx) {
                              toast.error(
                                "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat diubah.",
                              );
                              return;
                            }
                            setEditingTx(t);
                          }}
                          aria-label="Edit"
                          className="grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition hover:bg-primary-soft hover:text-primary disabled:opacity-50"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={del.isPending}
                          onClick={() => {
                            if (isCreditTx) {
                              toast.error(
                                "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat dihapus langsung.",
                              );
                              return;
                            }
                            if (confirm("Hapus transaksi ini?"))
                              del.mutate(
                                { id: t.id, receiptPath: t.receiptPath ?? null },
                                {
                                  onError: (e) => toast.error(e.message),
                                  onSuccess: (res) => {
                                    toast.success("Transaksi dihapus");
                                    if (res?.cleanupWarning) {
                                      toast.error(res.cleanupWarning);
                                    }
                                  },
                                },
                              );
                          }}
                          aria-label="Hapus"
                          className="grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition hover:bg-expense-soft hover:text-destructive disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}

      {editingTx && (
        <EditTransactionDialog
          key={editingTx.id}
          transaction={editingTx}
          categories={categories}
          onClose={() => setEditingTx(null)}
        />
      )}

      {activeReceiptTx && (
        <ReceiptDialog
          key={activeReceiptTx.id}
          transaction={activeReceiptTx}
          isCreditTx={linkedCreditTxIds.has(activeReceiptTx.id)}
          onClose={() => setReceiptTxId(null)}
        />
      )}
    </AppShell>
  );
}

function ReceiptDialog({
  transaction,
  isCreditTx,
  onClose,
}: {
  transaction: Transaction;
  isCreditTx: boolean;
  onClose: () => void;
}) {
  const createSignedUrl = useCreateReceiptSignedUrl();
  const replaceReceipt = useReplaceTransactionReceipt();
  const deleteReceipt = useDeleteTransactionReceipt();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isActionRef = useRef(false);

  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [signedUrlExpiresAt, setSignedUrlExpiresAt] = useState<number | null>(null);
  const [signedUrlError, setSignedUrlError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const receiptPath = transaction.receiptPath ?? null;
  const isBusy = replaceReceipt.isPending || deleteReceipt.isPending;

  const loadSignedUrl = async (path: string) => {
    setSignedUrlError(null);
    try {
      const res = await createSignedUrl.mutateAsync(path);
      setSignedUrl(res.signedUrl);
      setSignedUrlExpiresAt(res.expiresAt);
    } catch (err) {
      setSignedUrl(null);
      setSignedUrlExpiresAt(null);
      setSignedUrlError(err instanceof Error ? err.message : "Gagal memuat nota.");
    }
  };

  useEffect(() => {
    if (receiptPath) {
      void loadSignedUrl(receiptPath);
    } else {
      setSignedUrl(null);
      setSignedUrlExpiresAt(null);
      setSignedUrlError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiptPath]);

  const isExpired = signedUrlExpiresAt !== null && Date.now() >= signedUrlExpiresAt;
  const pdf = isReceiptPdf(transaction.receiptMimeType, receiptPath);
  const image = isReceiptImage(transaction.receiptMimeType, receiptPath);

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;
    if (isActionRef.current || isBusy) return;

    isActionRef.current = true;
    try {
      await validateReceiptFile(file);
      const result = await replaceReceipt.mutateAsync({
        transactionId: transaction.id,
        file,
      });
      setConfirmingDelete(false);
      toast.success(receiptPath ? "Nota berhasil diganti" : "Nota berhasil diunggah");
      if (result.cleanupWarning) {
        toast.error(result.cleanupWarning);
      }
      await loadSignedUrl(result.receiptPath);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengunggah nota.");
    } finally {
      isActionRef.current = false;
    }
  };

  const handleConfirmDeleteReceipt = async () => {
    if (isActionRef.current || isBusy) return;

    isActionRef.current = true;
    try {
      await deleteReceipt.mutateAsync({ transactionId: transaction.id });
      setConfirmingDelete(false);
      setSignedUrl(null);
      setSignedUrlExpiresAt(null);
      toast.success("Nota dihapus. Transaksi tetap tersimpan.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus nota.");
    } finally {
      isActionRef.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !isBusy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{receiptPath ? "Nota Pengeluaran" : "Upload Nota Pengeluaran"}</DialogTitle>
          <DialogDescription>
            {isCreditTx
              ? "Transaksi cicilan kredit: Anda dapat melampirkan, mengganti, atau menghapus nota tanpa mengubah data inti cicilan."
              : "Kelola bukti nota untuk transaksi pengeluaran ini (JPG, JPEG, PNG, atau PDF maks. 5 MB)."}
          </DialogDescription>
        </DialogHeader>

        <input
          ref={fileInputRef}
          type="file"
          accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
          className="hidden"
          aria-label="Pilih file nota"
          disabled={isBusy}
          onChange={handleFileChosen}
        />

        {receiptPath ? (
          <div className="space-y-4">
            <div className="rounded-2xl border bg-muted/35 p-3">
              {createSignedUrl.isPending ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Memuat tautan nota…
                </p>
              ) : signedUrlError ? (
                <div className="space-y-2 py-4 text-center">
                  <p className="text-sm text-expense">{signedUrlError}</p>
                  <button
                    type="button"
                    onClick={() => void loadSignedUrl(receiptPath)}
                    className={secondaryBtnCls}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Coba lagi
                  </button>
                </div>
              ) : isExpired ? (
                <div className="space-y-2 py-4 text-center">
                  <p className="text-sm text-muted-foreground">
                    Tautan sementara nota sudah kedaluwarsa.
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadSignedUrl(receiptPath)}
                    className={secondaryBtnCls}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Buat tautan baru
                  </button>
                </div>
              ) : signedUrl && image ? (
                <div className="space-y-2">
                  <img
                    src={signedUrl}
                    alt="Preview nota pengeluaran"
                    className="max-h-72 w-full rounded-xl bg-background object-contain"
                  />
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {transaction.receiptSize
                        ? formatFileSize(transaction.receiptSize)
                        : "Gambar nota"}{" "}
                      · Tautan sementara (2 menit)
                    </span>
                    <a
                      href={signedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      Buka gambar
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              ) : signedUrl && pdf ? (
                <div className="flex flex-col items-center gap-3 py-6 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary-soft text-primary">
                    <FileText className="h-6 w-6" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Dokumen PDF Nota</p>
                    <p className="text-xs text-muted-foreground">
                      {transaction.receiptSize ? formatFileSize(transaction.receiptSize) : "PDF"} ·
                      Tautan sementara berlaku 2 menit
                    </p>
                  </div>
                  <a href={signedUrl} target="_blank" rel="noopener noreferrer" className={btnCls}>
                    <ExternalLink className="h-4 w-4" />
                    Buka PDF di tab baru
                  </a>
                </div>
              ) : null}
            </div>

            {confirmingDelete ? (
              <div className="space-y-3 rounded-2xl border border-destructive/30 bg-expense-soft p-3.5">
                <p className="text-sm font-medium text-expense">
                  Hapus nota ini? Transaksi pengeluaran tidak akan dihapus.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleConfirmDeleteReceipt}
                    className="inline-flex flex-1 items-center justify-center rounded-xl bg-destructive px-4 py-2.5 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50"
                  >
                    {deleteReceipt.isPending ? "Menghapus…" : "Ya, hapus nota"}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmingDelete(false)}
                    className={secondaryBtnCls}
                  >
                    Batal
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className={`${btnCls} flex-1`}
                >
                  <Upload className="h-4 w-4" />
                  {replaceReceipt.isPending ? "Mengunggah…" : "Ganti nota"}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmingDelete(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-destructive/35 px-4 py-2.5 text-sm font-semibold text-destructive hover:bg-expense-soft disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Hapus nota
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-primary/30 bg-primary-soft/25 p-6 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary-soft text-primary">
              <Upload className="h-6 w-6" />
            </span>
            <p className="mt-3 text-sm font-semibold">Belum ada nota untuk transaksi ini</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Pilih file JPG, JPEG, PNG, atau PDF maksimal 5 MB.
            </p>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => fileInputRef.current?.click()}
              className={`${btnCls} mt-4`}
            >
              <Upload className="h-4 w-4" />
              {replaceReceipt.isPending ? "Mengunggah…" : "Pilih & upload nota"}
            </button>
          </div>
        )}

        <div className="flex justify-end">
          <DialogClose asChild>
            <button type="button" disabled={isBusy} className={secondaryBtnCls}>
              Tutup
            </button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditTransactionDialog({
  transaction,
  categories,
  onClose,
}: {
  transaction: Transaction;
  categories: Category[];
  onClose: () => void;
}) {
  const update = useUpdateTransaction();
  const isSubmittingRef = useRef(false);
  const [type, setType] = useState<TxType>(transaction.type);
  const [amount, setAmount] = useState(() => formatRupiahInput(String(transaction.amount)));
  const [categoryId, setCategoryId] = useState(() => {
    const valid = categories.some(
      (c) => c.id === transaction.categoryId && c.type === transaction.type,
    );
    return valid ? transaction.categoryId : "";
  });
  const [date, setDate] = useState(transaction.date);
  const [note, setNote] = useState(transaction.note);

  const cats = categories.filter((c) => c.type === type);

  const handleTypeChange = (nextType: TxType) => {
    if (nextType === "pemasukan" && transaction.receiptPath) {
      toast.error("Hapus nota terlebih dahulu sebelum mengubah transaksi menjadi pemasukan.");
      return;
    }
    setType(nextType);
    const stillValid = categories.some((c) => c.id === categoryId && c.type === nextType);
    if (!stillValid) {
      setCategoryId("");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || update.isPending) return;

    const n = parseRupiahInput(amount);
    if (!n || n <= 0) {
      toast.error("Nominal transaksi harus lebih dari Rp 0.");
      return;
    }
    if (!date || !isValidDateISO(date)) {
      toast.error("Tanggal transaksi tidak valid.");
      return;
    }
    if (categoryId && !cats.some((c) => c.id === categoryId)) {
      toast.error("Kategori tidak sesuai dengan jenis transaksi.");
      return;
    }

    isSubmittingRef.current = true;
    try {
      await update.mutateAsync({
        id: transaction.id,
        type,
        amount: n,
        categoryId,
        date,
        note: note.trim(),
        receiptPath: transaction.receiptPath ?? null,
      });
      toast.success("Transaksi diperbarui");
      onClose();
    } catch (err) {
      toast.error("Gagal memperbarui: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      isSubmittingRef.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !update.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Transaksi</DialogTitle>
          <DialogDescription>Perbarui detail pemasukan atau pengeluaran Anda.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            {(["pengeluaran", "pemasukan"] as const).map((t) => (
              <button
                type="button"
                key={t}
                onClick={() => handleTypeChange(t)}
                className={`rounded-lg py-2 text-sm font-semibold capitalize transition ${
                  type === t
                    ? t === "pemasukan"
                      ? "bg-income text-white shadow-xs"
                      : "bg-expense text-white shadow-xs"
                    : "text-muted-foreground"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {transaction.receiptPath && (
            <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
              Transaksi ini memiliki nota. Hapus nota terlebih dahulu jika ingin mengubah jenis ke
              pemasukan.
            </p>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Jumlah</span>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
                Rp
              </span>
              <input
                inputMode="numeric"
                required
                value={amount}
                onChange={(e) => setAmount(formatRupiahInput(e.target.value))}
                className={`${inputCls} pl-10 font-semibold tabular-nums`}
                placeholder="0"
              />
            </div>
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Kategori</span>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className={inputCls}
            >
              <option value="">Tanpa kategori</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Tanggal</span>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Catatan (opsional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
          </label>

          <div className="flex gap-2">
            <button type="submit" disabled={update.isPending} className={`${btnCls} flex-1`}>
              {update.isPending ? "Menyimpan…" : "Simpan perubahan"}
            </button>
            <DialogClose asChild>
              <button type="button" disabled={update.isPending} className={secondaryBtnCls}>
                Batal
              </button>
            </DialogClose>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
