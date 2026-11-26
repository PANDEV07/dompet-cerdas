import { createFileRoute, Link } from "@tanstack/react-router";
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Calculator,
  ChartLine,
  ChevronRight,
  Clock,
  Compass,
  History,
  PiggyBank,
  Plus,
  Receipt,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell, Card, Empty, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import {
  formatRupiah,
  formatTanggal,
  todayISO,
  inPeriod,
  summarize,
  type Period,
} from "@/lib/finance";
import {
  useCategories,
  useTransactions,
  useCreditSimulations,
  useCreditInstallments,
  useGoals,
  useOpeningBalance,
} from "@/lib/db";
import { calculateProjection, type ProjectionInput, type CreditInstallment } from "@/lib/gps";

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

const quickMenus = [
  {
    to: "/transaksi",
    label: "Catat Transaksi",
    desc: "Input pemasukan / nota",
    icon: Plus,
    tone: "bg-primary-soft text-primary",
  },
  {
    to: "/riwayat",
    label: "Mutasi & Nota",
    desc: "Cek riwayat lengkap",
    icon: History,
    tone: "bg-sky-50 text-sky-600",
  },
  {
    to: "/tabungan",
    label: "Kantong Target",
    desc: "Pantau dana tabungan",
    icon: PiggyBank,
    tone: "bg-income-soft text-income",
  },
  {
    to: "/kredit",
    label: "Simulasi Kredit",
    desc: "Hitung & bayar cicilan",
    icon: Calculator,
    tone: "bg-warning-soft text-warning",
  },
] as const;

function Dasbor() {
  const { data: transactions = [], isLoading, error } = useTransactions();
  const { data: categories = [] } = useCategories();
  const { data: creditSimulations = [] } = useCreditSimulations();
  const { data: creditInstallments = [] } = useCreditInstallments();
  const { data: goals = [] } = useGoals();
  const {
    openingBalance,
    setOpeningBalance,
    isSaving: openingSaving,
    saveError: openingSaveError,
  } = useOpeningBalance();
  const [period, setPeriod] = useState<Period>("bulanan");
  const total = summarize(transactions);
  const filtered = transactions.filter((t) => inPeriod(t.date, period));
  const p = summarize(filtered);
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "Tanpa kategori";

  // --- Opening balance UI state ---
  const [showForm, setShowForm] = useState(false);
  const [amount, setAmount] = useState<number>(openingBalance?.amount ?? 0);
  const [dateStr, setDateStr] = useState<string>(openingBalance?.effectiveDate ?? todayISO());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setOpeningBalance({ amount, effectiveDate: dateStr });
      setShowForm(false);
    } catch {
      // error captured via openingSaveError
    }
  };

  // Transform installments for GPS engine
  const transformedInstallments: CreditInstallment[] = creditInstallments.map((i) => ({
    id: i.id,
    simulation_id: i.simulation_id,
    user_id: i.user_id,
    amount: i.installment_amount ?? 0,
    due_date: i.due_date,
    status: i.status,
  }));

  const projectionInput: ProjectionInput = {
    transactions,
    installments: transformedInstallments,
    goals,
    ...(openingBalance !== null && openingBalance !== undefined
      ? {
          openingBalance: openingBalance.amount,
          openingBalanceDate: openingBalance.effectiveDate,
        }
      : {}),
  };

  let projectionResult;
  try {
    projectionResult = calculateProjection(projectionInput);
  } catch (e) {
    console.error("Projection error", e);
    projectionResult = undefined;
  }

  const now = new Date();
  const pendingInstallments = creditInstallments.filter(
    (i) => i.status === "PENDING" && new Date(i.due_date) >= now,
  );
  const totalPending = pendingInstallments.reduce((sum, i) => sum + (i.installment_amount ?? 0), 0);

  const lateCount = projectionResult?.lateInstallments.lateCount ?? 0;
  const lateTotal = projectionResult?.lateInstallments.lateTotal ?? 0;

  const projectionMonths = projectionResult
    ? Object.entries(projectionResult.monthlyProjection)
        .filter(([month]) => month >= todayISO().slice(0, 7))
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(0, 6)
    : [];

  const projectionChartData = projectionMonths.map(([month, bal]) => ({
    month,
    label: formatShortMonth(month),
    saldo: Number(bal ?? 0),
  }));

  // 6-Month Cashflow Bar Chart Data (Income vs Expense)
  const cashflow6Months = useMemo(() => {
    const today = new Date();
    const months: { key: string; label: string; pemasukan: number; pengeluaran: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      months.push({
        key,
        label: formatShortMonth(key),
        pemasukan: 0,
        pengeluaran: 0,
      });
    }
    const byKey = new Map(months.map((m) => [m.key, m]));
    for (const t of transactions) {
      const bucket = byKey.get(t.date.slice(0, 7));
      if (!bucket) continue;
      if (t.type === "pemasukan") bucket.pemasukan += t.amount;
      else bucket.pengeluaran += t.amount;
    }
    return months;
  }, [transactions]);

  // Credit due-date reminders: PENDING installments due within 7 days or already overdue
  const urgentInstallments = useMemo(() => {
    const todayStr = todayISO();
    const in7Days = new Date();
    in7Days.setDate(in7Days.getDate() + 7);
    const limitStr = `${in7Days.getFullYear()}-${String(in7Days.getMonth() + 1).padStart(2, "0")}-${String(in7Days.getDate()).padStart(2, "0")}`;
    return creditInstallments
      .filter((i) => i.status === "PENDING" && i.due_date <= limitStr)
      .sort((a, b) => a.due_date.localeCompare(b.due_date))
      .map((i) => ({ ...i, isOverdue: i.due_date < todayStr }));
  }, [creditInstallments]);
  const urgentTotal = urgentInstallments.reduce((s, i) => s + (i.installment_amount ?? 0), 0);

  const byCat = Object.entries(
    filtered
      .filter((t) => t.type === "pengeluaran")
      .reduce<Record<string, number>>((a, t) => {
        a[t.categoryId] = (a[t.categoryId] ?? 0) + t.amount;
        return a;
      }, {}),
  ).sort((a, b) => b[1] - a[1]);

  return (
    <AppShell
      title="Dasbor Keuangan"
      subtitle="Ringkasan arus kas, saldo awal, target tabungan, dan kewajiban kredit Anda."
    >
      {/* Digital Wallet Hero Card — Kledo Style */}
      <section className="relative overflow-hidden rounded-3xl bg-hero p-6 text-white shadow-card-hover md:p-8">
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-sky-300/20 blur-3xl" />

        <div className="relative flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-sky-100 backdrop-blur-sm">
              <Wallet className="h-3.5 w-3.5" />
              Akumulasi Kas Tercatat
            </div>
            <p className="mt-3 font-display text-3xl font-bold tracking-tight tabular-nums md:text-4xl">
              {formatRupiah(total.balance)}
            </p>
            <p className="mt-1.5 max-w-lg text-xs text-blue-100/80">
              Akumulasi pemasukan dikurangi pengeluaran dari seluruh transaksi tercatat. Bukan saldo
              aktual.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:min-w-[340px]">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1.5 text-xs text-blue-100/85">
                <span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-400/25 text-emerald-200">
                  <ArrowDownLeft className="h-3.5 w-3.5" />
                </span>
                Total Pemasukan
              </div>
              <p className="mt-1.5 font-display text-base font-bold tabular-nums sm:text-lg">
                {formatRupiah(total.income)}
              </p>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1.5 text-xs text-blue-100/85">
                <span className="grid h-5 w-5 place-items-center rounded-full bg-rose-400/25 text-rose-200">
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </span>
                Total Pengeluaran
              </div>
              <p className="mt-1.5 font-display text-base font-bold tabular-nums sm:text-lg">
                {formatRupiah(total.expense)}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Digital Wallet Quick Action Shortcuts */}
      <section className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {quickMenus.map(({ to, label, desc, icon: Icon, tone }) => (
          <Link
            key={to}
            to={to}
            className="group flex items-center gap-3 rounded-2xl border border-border/80 bg-card p-3.5 shadow-soft transition hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-card-hover"
          >
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tone}`}>
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                {label}
              </p>
              <p className="truncate text-xs text-muted-foreground">{desc}</p>
            </div>
            <ChevronRight className="hidden h-4 w-4 shrink-0 text-muted-foreground/60 transition group-hover:translate-x-0.5 group-hover:text-primary sm:block" />
          </Link>
        ))}
      </section>

      {/* Credit Due-Date Reminder Banner (overdue or due within 7 days) */}
      {urgentInstallments.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/70 bg-warning-soft px-4 py-3.5 text-sm shadow-soft">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-warning">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <p className="font-bold text-foreground">
                Pengingat Jatuh Tempo Cicilan ({urgentInstallments.length} angsuran)
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Total{" "}
                <strong className="text-foreground tabular-nums">
                  {formatRupiah(urgentTotal)}
                </strong>{" "}
                · Jatuh tempo terdekat{" "}
                <strong className="text-foreground">
                  {formatTanggal(urgentInstallments[0]!.due_date)}
                </strong>
                {urgentInstallments[0]!.isOverdue
                  ? " (sudah lewat jatuh tempo)"
                  : " (dalam 7 hari)"}
              </p>
            </div>
          </div>
          <Link to="/kredit" className={btnCls}>
            Bayar di Kredit
          </Link>
        </div>
      )}

      {/* Period Report Toolbar + 3 KPI Cards */}
      <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-bold text-foreground">Laporan Arus Kas</h2>
            <Link to="/laporan" className="text-xs font-semibold text-primary hover:underline">
              Laporan lengkap →
            </Link>
            <Link
              to="/utang-piutang"
              className="text-xs font-semibold text-muted-foreground hover:text-primary"
            >
              Utang & Piutang →
            </Link>
            <Link
              to="/invoice"
              className="text-xs font-semibold text-muted-foreground hover:text-primary"
            >
              Buat Invoice →
            </Link>
          </div>
          <p className="text-xs text-muted-foreground">
            Ringkasan pemasukan dan pengeluaran berdasarkan periode aktif.
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-border/80 bg-card p-1 shadow-soft">
          {periods.map((x) => (
            <button
              type="button"
              key={x.id}
              onClick={() => setPeriod(x.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition md:text-sm ${
                period === x.id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Stat
          icon={ArrowDownLeft}
          label="Pemasukan"
          value={p.income}
          tone="bg-income-soft text-income"
          valueTone="text-income"
        />
        <Stat
          icon={ArrowUpRight}
          label="Pengeluaran"
          value={p.expense}
          tone="bg-expense-soft text-expense"
          valueTone="text-expense"
        />
        <Stat
          icon={Wallet}
          label="Selisih Periode"
          value={p.balance}
          tone="bg-primary-soft text-primary"
          valueTone={p.balance >= 0 ? "text-foreground" : "text-expense"}
        />
      </div>

      {/* Interactive 6-Month Cashflow Bar Chart (Recharts) */}
      <Card className="mt-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-soft text-primary">
              <BarChart3 className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-base font-bold text-foreground">Tren Arus Kas 6 Bulan</h3>
              <p className="text-xs text-muted-foreground">
                Perbandingan pemasukan dan pengeluaran bulanan secara interaktif
              </p>
            </div>
          </div>
        </div>
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={cashflow6Months} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 12, fill: "var(--color-muted-foreground)" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactRupiah}
                tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                axisLine={false}
                tickLine={false}
                width={64}
              />
              <Tooltip
                formatter={(value: number, name: string) => [
                  formatRupiah(Number(value)),
                  name === "pemasukan" ? "Pemasukan" : "Pengeluaran",
                ]}
                contentStyle={{
                  backgroundColor: "var(--color-card)",
                  borderColor: "var(--color-border)",
                  borderRadius: "12px",
                  fontSize: "12px",
                }}
              />
              <Legend
                formatter={(value) => (value === "pemasukan" ? "Pemasukan" : "Pengeluaran")}
                wrapperStyle={{ fontSize: "12px" }}
              />
              <Bar dataKey="pemasukan" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={32} />
              <Bar dataKey="pengeluaran" fill="#f43f5e" radius={[6, 6, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Financial GPS — Kledo Modular Widget Grid */}
      <Card className="mt-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-soft text-primary">
              <Compass className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-base font-bold text-foreground">Financial GPS</h3>
              <p className="text-xs text-muted-foreground">
                Saldo aktual, proyeksi arus kas 6 bulan, dan kewajiban mendatang
              </p>
            </div>
          </div>

          {lateCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">
              <Clock className="h-3.5 w-3.5" />
              {lateCount} cicilan terlambat
            </span>
          ) : projectionResult?.balanceKnown ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-income-soft px-3 py-1 text-xs font-semibold text-income">
              <ShieldCheck className="h-3.5 w-3.5" />
              Arus kas terpantau
            </span>
          ) : null}
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          {/* Left column: Saldo aktual + Kewajiban + Target + Rekomendasi */}
          <div className="space-y-4">
            <div className="rounded-2xl border border-border/70 bg-muted/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Saldo Aktual
                </p>
                {projectionResult?.balanceKnown && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmount(openingBalance?.amount ?? 0);
                      setDateStr(openingBalance?.effectiveDate ?? todayISO());
                      setShowForm((prev) => !prev);
                    }}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {showForm ? "Tutup" : "Ubah saldo awal"}
                  </button>
                )}
              </div>

              {projectionResult?.balanceKnown ? (
                <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-foreground">
                  {formatRupiah(projectionResult.initialBalance ?? 0)}
                </p>
              ) : (
                <div className="mt-2">
                  <p className="text-sm text-muted-foreground">Saldo awal belum tersedia.</p>
                  {!showForm && (
                    <button
                      type="button"
                      className={`${btnCls} mt-3`}
                      onClick={() => setShowForm(true)}
                    >
                      Atur Saldo Awal
                    </button>
                  )}
                </div>
              )}

              {showForm && (
                <form
                  onSubmit={handleSubmit}
                  className="mt-4 space-y-3 border-t border-border/70 pt-3"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        Nominal saldo awal (Rp)
                      </span>
                      <input
                        type="number"
                        min="0"
                        value={amount}
                        onChange={(e) => setAmount(Number(e.target.value))}
                        className={inputCls}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        Tanggal berlaku
                      </span>
                      <input
                        type="date"
                        value={dateStr}
                        onChange={(e) => setDateStr(e.target.value)}
                        className={inputCls}
                      />
                    </label>
                  </div>
                  {openingSaveError && (
                    <p className="text-xs text-expense">
                      {openingSaveError.message ?? String(openingSaveError)}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button type="submit" className={btnCls} disabled={openingSaving}>
                      {openingSaving ? "Menyimpan…" : "Simpan"}
                    </button>
                    <button
                      type="button"
                      className={secondaryBtnCls}
                      onClick={() => setShowForm(false)}
                      disabled={openingSaving}
                    >
                      Batal
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-border/70 bg-card p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Kewajiban Mendatang
                </p>
                <p className="mt-1.5 font-display text-lg font-bold tabular-nums text-foreground">
                  {formatRupiah(totalPending)}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Total cicilan pending ({pendingInstallments.length})
                </p>
                {lateCount > 0 && (
                  <p className="mt-2 rounded-lg bg-warning-soft px-2.5 py-1 text-xs font-medium text-warning">
                    Terlambat: {formatRupiah(lateTotal)} ({lateCount} cicilan)
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-border/70 bg-card p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Target Tabungan
                  </p>
                  <Link
                    to="/tabungan"
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Kelola
                  </Link>
                </div>
                {goals.length > 0 ? (
                  <ul className="mt-2 space-y-1.5">
                    {goals.slice(0, 3).map((g) => (
                      <li key={g.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-foreground">{g.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatRupiah(g.target)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Belum ada data target tabungan.
                  </p>
                )}
              </div>
            </div>

            <div
              className={`rounded-2xl border px-4 py-3 text-sm ${
                lateCount > 0
                  ? "border-amber-200 bg-warning-soft text-amber-900"
                  : projectionResult?.balanceKnown
                    ? "border-emerald-200 bg-income-soft text-emerald-900"
                    : "border-border/70 bg-muted/40 text-muted-foreground"
              }`}
            >
              <p className="text-xs font-semibold uppercase tracking-wide opacity-80">
                Rekomendasi Keuangan
              </p>
              <p className="mt-1 text-sm font-medium">
                {lateCount > 0
                  ? "Perhatikan cicilan yang telah lewat jatuh tempo."
                  : projectionResult?.balanceKnown
                    ? "Data cukup untuk perencanaan keuangan."
                    : "Data belum cukup untuk memberikan rekomendasi."}
              </p>
            </div>
          </div>

          {/* Right column: 6-Month Cashflow Projection Chart */}
          <div className="flex flex-col justify-between rounded-2xl border border-border/70 bg-muted/25 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-primary" />
                <p className="text-sm font-bold text-foreground">Proyeksi Saldo 6 Bulan</p>
              </div>
              <span className="text-[11px] font-medium text-muted-foreground">
                Estimasi bulanan
              </span>
            </div>

            {projectionResult?.balanceKnown ? (
              projectionMonths.length > 0 ? (
                <div>
                  <div className="h-44 rounded-xl border border-border/60 bg-card p-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={projectionChartData}
                        margin={{ top: 6, right: 6, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="kledoProjGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#1d5bff" stopOpacity={0.28} />
                            <stop offset="100%" stopColor="#1d5bff" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          stroke="var(--color-border)"
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={formatCompactRupiah}
                          tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
                          axisLine={false}
                          tickLine={false}
                          width={58}
                        />
                        <Tooltip
                          formatter={(value: number) => [
                            formatRupiah(Number(value)),
                            "Proyeksi Saldo",
                          ]}
                          contentStyle={{
                            backgroundColor: "var(--color-card)",
                            borderColor: "var(--color-border)",
                            borderRadius: "12px",
                            fontSize: "12px",
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="saldo"
                          stroke="#1d5bff"
                          strokeWidth={2.5}
                          fill="url(#kledoProjGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {projectionMonths.map(([month, bal]) => (
                      <li
                        key={month}
                        className="rounded-xl border border-border/60 bg-card px-3 py-2"
                      >
                        <span className="block text-[11px] font-medium text-muted-foreground">
                          {month}
                        </span>
                        <span className="mt-0.5 block truncate text-xs font-bold tabular-nums text-foreground">
                          {bal !== null ? formatRupiah(bal) : "-"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Tidak ada data proyeksi.
                </p>
              )
            ) : (
              <Empty
                icon={ChartLine}
                title="Grafik belum tersedia"
                text="Tambahkan saldo awal untuk mengaktifkan proyeksi saldo."
              />
            )}
          </div>
        </div>
      </Card>

      {/* Active Credit Simulations */}
      {creditSimulations.length > 0 && (
        <Card className="mt-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-foreground">Kredit Berjalan</h3>
              <p className="text-xs text-muted-foreground">
                Progres pelunasan dan jadwal angsuran berikutnya
              </p>
            </div>
            <Link to="/kredit" className="text-xs font-semibold text-primary hover:underline">
              Kelola kredit
            </Link>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {creditSimulations.map((simulation) => {
              const installments = creditInstallments
                .filter((item) => item.simulation_id === simulation.id)
                .sort((a, b) => a.installment_number - b.installment_number);
              const pending = installments.filter((item) => item.status === "PENDING");
              const paid = installments.filter((item) => item.status === "PAID");
              const nextInstallment = pending[0];
              const pct =
                installments.length > 0 ? Math.round((paid.length / installments.length) * 100) : 0;

              return (
                <div
                  key={simulation.id}
                  className="rounded-2xl border border-border/80 bg-muted/20 p-4 transition hover:border-primary/30"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-foreground">{simulation.name}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Pokok pinjaman: {formatRupiah(simulation.principal_amount)}
                      </p>
                    </div>
                    <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary tabular-nums">
                      {paid.length}/{installments.length} lunas ({pct}%)
                    </span>
                  </div>

                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-blue-600 to-sky-400 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {nextInstallment ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-1 text-xs">
                      <span className="text-muted-foreground">
                        Cicilan berikutnya:{" "}
                        <strong className="text-foreground tabular-nums">
                          {formatRupiah(nextInstallment.installment_amount)}
                        </strong>
                      </span>
                      <span className="rounded-lg bg-card px-2 py-0.5 text-muted-foreground">
                        Jatuh tempo {formatTanggal(nextInstallment.due_date)}
                      </span>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs font-semibold text-income">
                      Semua cicilan sudah lunas.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Breakdown & Recent Transactions */}
      {error ? (
        <p className="mt-6 rounded-2xl border border-rose-200 bg-expense-soft p-4 text-sm text-expense">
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
        <div className="mt-6 grid gap-5 lg:grid-cols-2">
          <Card>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-foreground">Pengeluaran per Kategori</h3>
              <span className="text-xs font-medium text-muted-foreground">
                {byCat.length} pos aktif
              </span>
            </div>
            {byCat.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">Tidak ada pengeluaran.</p>
            ) : (
              <ul className="mt-4 space-y-3.5">
                {byCat.map(([id, amt]) => {
                  const share = p.expense > 0 ? Math.round((amt / p.expense) * 100) : 0;
                  return (
                    <li key={id}>
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate font-medium text-foreground">{catName(id)}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-foreground">
                          {formatRupiah(amt)}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            ({share}%)
                          </span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-blue-600 to-sky-400"
                          style={{ width: `${share}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-foreground">Transaksi Terbaru</h3>
              <Link to="/riwayat" className="text-xs font-semibold text-primary hover:underline">
                Lihat semua
              </Link>
            </div>
            <ul className="mt-3 divide-y divide-border/70">
              {filtered.slice(0, 5).map((t) => {
                const isIncome = t.type === "pemasukan";
                return (
                  <li key={t.id} className="flex items-center gap-3 py-3 text-sm">
                    <span
                      className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                        isIncome ? "bg-income-soft text-income" : "bg-expense-soft text-expense"
                      }`}
                    >
                      {isIncome ? (
                        <ArrowDownLeft className="h-4 w-4" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-foreground">
                        {t.note || catName(t.categoryId)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {catName(t.categoryId)} · {formatTanggal(t.date)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-bold tabular-nums ${
                        isIncome ? "text-income" : "text-expense"
                      }`}
                    >
                      {isIncome ? "+" : "−"}
                      {formatRupiah(t.amount)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

function formatShortMonth(ym: string): string {
  const [y, m] = ym.split("-");
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Mei",
    "Jun",
    "Jul",
    "Agu",
    "Sep",
    "Okt",
    "Nov",
    "Des",
  ];
  const idx = Number(m) - 1;
  return `${names[idx] ?? m} ${(y ?? "").slice(-2)}`;
}

function formatCompactRupiah(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}M`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}rb`;
  return `${sign}${abs}`;
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
  valueTone = "text-foreground",
}: {
  icon: typeof Wallet;
  label: string;
  value: number;
  tone: string;
  valueTone?: string;
}) {
  return (
    <Card className="flex items-center gap-4">
      <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${tone}`}>
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className={`mt-0.5 truncate font-display text-lg font-bold tabular-nums ${valueTone}`}>
          {formatRupiah(value)}
        </p>
      </div>
    </Card>
  );
}
