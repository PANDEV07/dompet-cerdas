import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Wallet, Receipt } from "lucide-react";
import { AppShell, Card, Empty, btnCls } from "@/components/AppShell";
import { formatRupiah, formatTanggal, inPeriod, summarize, type Period } from "@/lib/finance";
import {
  useCategories,
  useTransactions,
  useCreditSimulations,
  useCreditInstallments,
} from "@/lib/db";

export const Route = createFileRoute("/_authenticated/dasbor")({
  head: () => ({
    meta: [
      { title: "Dasbor — MyFinance" },
      { name: "description", content: "Ringkasan pemasukan, pengeluaran, dan saldo Anda." },
      { property: "og:title", content: "Dasbor — MyFinance" },
      { property: "og:description", content: "Ringkasan pemasukan, pengeluaran, dan saldo Anda." },
    ],
  }),
  component: Dasbor,
});

const periods: { id: Period; label: string }[] = [
  { id: "harian", label: "Harian" },
  { id: "mingguan", label: "Mingguan" },
  { id: "bulanan", label: "Bulanan" },
];

function Dasbor() {
  const { data: transactions = [], isLoading, error } = useTransactions();
  const { data: categories = [] } = useCategories();
  const { data: creditSimulations = [] } = useCreditSimulations();
  const { data: creditInstallments = [] } = useCreditInstallments();
  const [period, setPeriod] = useState<Period>("bulanan");
  const total = summarize(transactions);
  const filtered = transactions.filter((t) => inPeriod(t.date, period));
  const p = summarize(filtered);
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "Tanpa kategori";

  const byCat = Object.entries(
    filtered
      .filter((t) => t.type === "pengeluaran")
      .reduce<Record<string, number>>((a, t) => {
        a[t.categoryId] = (a[t.categoryId] ?? 0) + t.amount;
        return a;
      }, {}),
  ).sort((a, b) => b[1] - a[1]);

  return (
    <AppShell title="Dasbor">
      <div className="rounded-3xl bg-hero p-6 text-primary-foreground shadow-soft md:p-8">
        <p className="text-sm text-primary-foreground/80">Total saldo</p>
        <p className="mt-1 font-display text-3xl font-bold md:text-4xl">
          {formatRupiah(total.balance)}
        </p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-primary-foreground/10 p-3">
            <p className="text-xs text-primary-foreground/75">Pemasukan</p>
            <p className="font-semibold">{formatRupiah(total.income)}</p>
          </div>
          <div className="rounded-2xl bg-primary-foreground/10 p-3">
            <p className="text-xs text-primary-foreground/75">Pengeluaran</p>
            <p className="font-semibold">{formatRupiah(total.expense)}</p>
          </div>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Laporan</h2>
        <div className="flex rounded-xl bg-muted p-1">
          {periods.map((x) => (
            <button
              key={x.id}
              onClick={() => setPeriod(x.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition md:text-sm ${period === x.id ? "bg-card text-primary shadow-soft" : "text-muted-foreground"}`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Stat
          icon={ArrowDownCircle}
          label="Pemasukan"
          value={p.income}
          tone="text-income bg-primary-soft"
        />
        <Stat
          icon={ArrowUpCircle}
          label="Pengeluaran"
          value={p.expense}
          tone="text-expense bg-expense-soft"
        />
        <Stat icon={Wallet} label="Selisih" value={p.balance} tone="text-primary-deep bg-accent" />
      </div>

      {creditSimulations.length > 0 && (
        <Card className="mt-6">
          <h3 className="mb-4 font-semibold">Kredit Berjalan</h3>

          <div className="space-y-3">
            {creditSimulations.map((simulation) => {
              const installments = creditInstallments
                .filter((item) => item.simulation_id === simulation.id)
                .sort((a, b) => a.installment_number - b.installment_number);

              const pending = installments.filter((item) => item.status === "PENDING");

              const paid = installments.filter((item) => item.status === "PAID");

              const nextInstallment = pending[0];

              return (
                <div key={simulation.id} className="rounded-xl border p-4">
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <p className="font-semibold">{simulation.name}</p>
                      <p className="text-sm text-muted-foreground">
                        Pokok pinjaman: {formatRupiah(simulation.principal_amount)}
                      </p>
                    </div>

                    <span className="text-sm font-medium">
                      {paid.length}/{installments.length} cicilan lunas
                    </span>
                  </div>

                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${
                          installments.length > 0 ? (paid.length / installments.length) * 100 : 0
                        }%`,
                      }}
                    />
                  </div>

                  {nextInstallment ? (
                    <div className="mt-3 text-sm">
                      <p>
                        Cicilan berikutnya:{" "}
                        <strong>{formatRupiah(nextInstallment.installment_amount)}</strong>
                      </p>
                      <p className="text-muted-foreground">
                        Jatuh tempo: {formatTanggal(nextInstallment.due_date)}
                      </p>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm font-medium text-income">
                      Semua cicilan sudah lunas.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {error ? (
        <p className="mt-6 rounded-xl bg-expense-soft p-4 text-sm text-expense">
          Gagal memuat data: {error.message}
        </p>
      ) : isLoading ? (
        <p className="mt-6 text-sm text-muted-foreground">Memuat data…</p>
      ) : filtered.length === 0 ? (
        <div className="mt-6">
          <Empty
            icon={Receipt}
            title="Belum ada transaksi pada periode ini"
            text="Laporan akan muncul setelah Anda mencatat pemasukan atau pengeluaran."
            action={
              <Link to="/transaksi" className={btnCls}>
                Catat transaksi
              </Link>
            }
          />
        </div>
      ) : (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Card>
            <h3 className="font-semibold">Pengeluaran per kategori</h3>
            {byCat.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">Tidak ada pengeluaran.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {byCat.map(([id, amt]) => (
                  <li key={id}>
                    <div className="flex justify-between text-sm">
                      <span>{catName(id)}</span>
                      <span className="font-medium">{formatRupiah(amt)}</span>
                    </div>
                    <div className="mt-1.5 h-2 rounded-full bg-muted">
                      <div
                        className="h-2 rounded-full bg-primary"
                        style={{ width: `${(amt / p.expense) * 100}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">Transaksi terbaru</h3>
              <Link to="/riwayat" className="text-sm font-medium text-primary">
                Lihat semua
              </Link>
            </div>
            <ul className="mt-3 divide-y">
              {filtered.slice(0, 5).map((t) => (
                <li key={t.id} className="flex justify-between py-3 text-sm">
                  <div>
                    <p className="font-medium">{t.note || catName(t.categoryId)}</p>
                    <p className="text-xs text-muted-foreground">{formatTanggal(t.date)}</p>
                  </div>
                  <span
                    className={`font-semibold ${t.type === "pemasukan" ? "text-income" : "text-expense"}`}
                  >
                    {t.type === "pemasukan" ? "+" : "−"}
                    {formatRupiah(t.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Wallet;
  label: string;
  value: number;
  tone: string;
}) {
  return (
    <Card className="flex items-center gap-4">
      <span className={`grid h-11 w-11 place-items-center rounded-xl ${tone}`}>
        <Icon className="h-6 w-6" />
      </span>
      <div>
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="font-display text-lg font-bold">{formatRupiah(value)}</p>
      </div>
    </Card>
  );
}
