import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { History, Trash2 } from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls } from "@/components/AppShell";
import { formatRupiah, formatTanggal } from "@/lib/finance";
import { useCategories, useDeleteTransaction, useTransactions } from "@/lib/db";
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

function Riwayat() {
  const { data: transactions = [], isLoading } = useTransactions();
  const { data: categories = [] } = useCategories();
  const del = useDeleteTransaction();
  const [q, setQ] = useState("");
  const [type, setType] = useState("semua");
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "Tanpa kategori";
  const list = [...transactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter(
      (t) =>
        (type === "semua" || t.type === type) &&
        (t.note + catName(t.categoryId)).toLowerCase().includes(q.toLowerCase()),
    );

  return (
    <AppShell title="Riwayat Transaksi">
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
        <>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari catatan atau kategori…"
              className={inputCls}
            />
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className={`${inputCls} sm:w-48`}
            >
              <option value="semua">Semua</option>
              <option value="pemasukan">Pemasukan</option>
              <option value="pengeluaran">Pengeluaran</option>
            </select>
          </div>
          <Card className="p-0">
            {list.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                Tidak ada transaksi yang cocok.
              </p>
            ) : (
              <ul className="divide-y">
                {list.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{t.note || catName(t.categoryId)}</p>
                      <p className="text-xs text-muted-foreground">
                        {catName(t.categoryId)} · {formatTanggal(t.date)}
                      </p>
                    </div>
                    <span
                      className={`whitespace-nowrap font-semibold ${t.type === "pemasukan" ? "text-income" : "text-expense"}`}
                    >
                      {t.type === "pemasukan" ? "+" : "−"}
                      {formatRupiah(t.amount)}
                    </span>
                    <button
                      onClick={() => {
                        if (confirm("Hapus transaksi ini?"))
                          del.mutate(t.id, {
                            onError: (e) => toast.error(e.message),
                            onSuccess: () => toast.success("Transaksi dihapus"),
                          });
                      }}
                      aria-label="Hapus"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </AppShell>
  );
}
