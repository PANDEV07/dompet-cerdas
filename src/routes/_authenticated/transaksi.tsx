import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileCheck2,
  Paperclip,
  ShieldCheck,
  UploadCloud,
  X,
} from "lucide-react";
import { AppShell, Card, btnCls, inputCls } from "@/components/AppShell";
import {
  formatRupiahInput,
  isValidDateISO,
  parseRupiahInput,
  todayISO,
  type TxType,
} from "@/lib/finance";
import { formatFileSize, validateReceiptFile } from "@/lib/receipts";
import { useAddTransaction, useCategories } from "@/lib/db";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/transaksi")({
  head: () => ({
    meta: [
      { title: "Catat Transaksi — MyFinance" },
      { name: "description", content: "Catat pemasukan atau pengeluaran baru." },
      { property: "og:title", content: "Catat Transaksi — MyFinance" },
      { property: "og:description", content: "Catat pemasukan atau pengeluaran baru." },
    ],
  }),
  component: Transaksi,
});

export function Transaksi() {
  const { data: categories = [] } = useCategories();
  const add = useAddTransaction();
  const navigate = useNavigate();
  const isSubmittingRef = useRef(false);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const [type, setType] = useState<TxType>("pengeluaran");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const cats = categories.filter((c) => c.type === type);

  const clearReceiptSelection = () => {
    setReceiptFile(null);
    if (receiptInputRef.current) {
      receiptInputRef.current.value = "";
    }
  };

  const handleReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      clearReceiptSelection();
      return;
    }
    try {
      await validateReceiptFile(file);
      setReceiptFile(file);
    } catch (err) {
      clearReceiptSelection();
      toast.error(err instanceof Error ? err.message : "File nota tidak valid.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || add.isPending) return;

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

    const attachedReceipt = type === "pengeluaran" ? receiptFile : null;

    isSubmittingRef.current = true;
    try {
      if (attachedReceipt) {
        await validateReceiptFile(attachedReceipt);
      }
      await add.mutateAsync({
        type,
        amount: n,
        categoryId,
        date,
        note: note.trim(),
        ...(attachedReceipt ? { receiptFile: attachedReceipt } : {}),
      });
      toast.success("Transaksi tersimpan");
      navigate({ to: "/riwayat" });
    } catch (err) {
      toast.error("Gagal menyimpan: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      isSubmittingRef.current = false;
    }
  };

  return (
    <AppShell
      title="Catat Transaksi"
      subtitle="Input pemasukan atau pengeluaran baru beserta bukti nota digital Anda."
    >
      <div className="grid gap-6 lg:grid-cols-[1fr_320px] lg:items-start">
        <Card className="p-6">
          <form className="space-y-5" onSubmit={handleSubmit}>
            {/* Segmented Type Toggle — Digital Wallet Style */}
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-muted p-1.5">
              {(["pengeluaran", "pemasukan"] as const).map((t) => {
                const active = type === t;
                return (
                  <button
                    type="button"
                    key={t}
                    onClick={() => {
                      setType(t);
                      setCategoryId("");
                      if (t === "pemasukan") {
                        clearReceiptSelection();
                      }
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold capitalize transition ${
                      active
                        ? t === "pemasukan"
                          ? "bg-income text-white shadow-sm"
                          : "bg-expense text-white shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t === "pemasukan" ? (
                      <ArrowDownLeft className="h-4 w-4" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4" />
                    )}
                    {t}
                  </button>
                );
              })}
            </div>

            {/* Amount Highlight Input */}
            <label className="block space-y-1.5">
              <span className="text-sm font-semibold text-foreground">Jumlah Nominal</span>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-base font-bold text-muted-foreground">
                  Rp
                </span>
                <input
                  inputMode="numeric"
                  required
                  value={amount}
                  onChange={(e) => setAmount(formatRupiahInput(e.target.value))}
                  className={`${inputCls} py-3.5 pl-12 font-display text-2xl font-bold tabular-nums`}
                  placeholder="0"
                />
              </div>
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold text-foreground">Kategori</span>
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
                {cats.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Belum ada kategori {type} di database.{" "}
                    <Link to="/kategori" className="font-semibold text-primary hover:underline">
                      Lihat kategori
                    </Link>
                  </p>
                )}
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-semibold text-foreground">Tanggal</span>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className={inputCls}
                />
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-semibold text-foreground">Catatan (opsional)</span>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Mis. Makan siang, gaji bulanan, atau tagihan listrik"
                className={inputCls}
              />
            </label>

            {type === "pengeluaran" && (
              <div className="space-y-2.5 rounded-2xl border border-dashed border-primary/30 bg-primary-soft/35 p-4">
                <label className="block space-y-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <UploadCloud className="h-4 w-4 text-primary" />
                    Nota pengeluaran (opsional)
                  </span>
                  <input
                    ref={receiptInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                    disabled={add.isPending}
                    onChange={handleReceiptChange}
                    aria-label="Upload nota pengeluaran"
                    className={`${inputCls} bg-card file:mr-3 file:rounded-lg file:border-0 file:bg-primary-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary`}
                  />
                </label>
                <p className="text-xs text-muted-foreground">
                  Format JPG, JPEG, PNG, atau PDF. Maksimal 5 MB.
                </p>
                {receiptFile && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-card px-3.5 py-2.5 text-sm shadow-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <Paperclip className="h-4 w-4 shrink-0 text-primary" />
                      <span className="truncate font-medium">{receiptFile.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        ({formatFileSize(receiptFile.size)})
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={add.isPending}
                      onClick={clearReceiptSelection}
                      aria-label="Batal pilih nota"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      Batal
                    </button>
                  </div>
                )}
              </div>
            )}

            <button type="submit" disabled={add.isPending} className={`${btnCls} w-full py-3`}>
              {add.isPending
                ? receiptFile
                  ? "Mengunggah & menyimpan…"
                  : "Menyimpan…"
                : "Simpan transaksi"}
            </button>
          </form>
        </Card>

        {/* Side Info Panel — Kledo Helper Card */}
        <div className="space-y-4">
          <Card className="bg-gradient-to-br from-primary-soft/60 to-card">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground">
                <FileCheck2 className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-foreground">Arsip Nota Digital</h3>
                <p className="text-xs text-muted-foreground">Khusus transaksi pengeluaran</p>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Lampirkan foto struk atau PDF tagihan agar riwayat pengeluaran Anda mudah diaudit
              kapan saja langsung dari menu Riwayat Mutasi.
            </p>
          </Card>

          <Card>
            <div className="flex items-center gap-2 text-sm font-bold text-foreground">
              <ShieldCheck className="h-4 w-4 text-income" />
              Tips Pencatatan Rapi
            </div>
            <ul className="mt-3 space-y-2 text-xs text-muted-foreground">
              <li>• Pilih kategori yang sesuai agar grafik laporan dasbor akurat.</li>
              <li>• Anda dapat menambah kategori pribadi baru di menu Kategori.</li>
              <li>• Nota disimpan di bucket privat dengan tautan sementara aman.</li>
            </ul>
            <Link
              to="/kategori"
              className="mt-4 inline-flex text-xs font-semibold text-primary hover:underline"
            >
              Kelola kategori pribadi →
            </Link>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
