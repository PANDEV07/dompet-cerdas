import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell, Card, btnCls, inputCls } from "@/components/AppShell";
import { formatRupiahInput, parseRupiahInput, todayISO, type TxType } from "@/lib/finance";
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

function Transaksi() {
  const { data: categories = [] } = useCategories();
  const add = useAddTransaction();
  const navigate = useNavigate();
  const [type, setType] = useState<TxType>("pengeluaran");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const cats = categories.filter((c) => c.type === type);

  return (
    <AppShell title="Catat Transaksi">
      <Card className="mx-auto max-w-xl">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            const n = parseRupiahInput(amount);
            if (!n) return;
            add.mutate(
              { type, amount: n, categoryId, date, note: note.trim() },
              {
                onSuccess: () => {
                  toast.success("Transaksi tersimpan");
                  navigate({ to: "/riwayat" });
                },
                onError: (err) => toast.error("Gagal menyimpan: " + err.message),
              },
            );
          }}
        >
          <div className="grid grid-cols-2 rounded-xl bg-muted p-1">
            {(["pengeluaran", "pemasukan"] as const).map((t) => (
              <button
                type="button"
                key={t}
                onClick={() => {
                  setType(t);
                  setCategoryId("");
                }}
                className={`rounded-lg py-2.5 text-sm font-semibold capitalize transition ${type === t ? (t === "pemasukan" ? "bg-primary text-primary-foreground" : "bg-expense text-primary-foreground") : "text-muted-foreground"}`}
              >
                {t}
              </button>
            ))}
          </div>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Jumlah</span>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
                Rp
              </span>
              <input
                inputMode="numeric"
                required
                value={amount}
                onChange={(e) => setAmount(formatRupiahInput(e.target.value))}
                className={`${inputCls} pl-11 text-lg font-semibold`}
                placeholder="0"
              />
            </div>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Kategori</span>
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
                <Link to="/kategori" className="font-medium text-primary">
                  Lihat kategori
                </Link>
              </p>
            )}
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Tanggal</span>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Catatan (opsional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
          </label>
          <button type="submit" disabled={add.isPending} className={`${btnCls} w-full`}>
            {add.isPending ? "Menyimpan…" : "Simpan transaksi"}
          </button>
        </form>
      </Card>
    </AppShell>
  );
}
