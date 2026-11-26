import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Download,
  FileSpreadsheet,
  Printer,
  Scale,
  TrendingUp,
} from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import {
  useCategories,
  useCreditInstallments,
  useDebts,
  useOpeningBalance,
  useTransactions,
} from "@/lib/db";
import { summarizeDebts } from "@/lib/debts";
import { formatRupiah, formatTanggal, todayISO } from "@/lib/finance";
import {
  buildBalanceSheetReport,
  buildCashFlowReport,
  buildLedgerReport,
  buildProfitLossReport,
} from "@/lib/reports";
import { downloadCsv, escapeCsvCell } from "@/lib/csv";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/laporan")({
  head: () => ({
    meta: [
      { title: "Laporan Keuangan — MyFinance" },
      {
        name: "description",
        content: "Laporan Laba Rugi, Arus Kas, Neraca, dan Buku Besar bergaya AkuntansiKu.",
      },
    ],
  }),
  component: Laporan,
});

type ReportTab = "laba-rugi" | "arus-kas" | "neraca" | "buku-besar";
type PresetKey = "bulan-ini" | "bulan-lalu" | "3-bulan" | "tahun-ini" | "kustom";

function getPresetRange(preset: Exclude<PresetKey, "kustom">): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  if (preset === "bulan-ini") {
    return { from: fmt(new Date(y, m, 1)), to: fmt(new Date(y, m + 1, 0)) };
  }
  if (preset === "bulan-lalu") {
    return { from: fmt(new Date(y, m - 1, 1)), to: fmt(new Date(y, m, 0)) };
  }
  if (preset === "3-bulan") {
    return { from: fmt(new Date(y, m - 2, 1)), to: fmt(new Date(y, m + 1, 0)) };
  }
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

export function Laporan() {
  const { data: transactions = [], isLoading } = useTransactions();
  const { data: categories = [] } = useCategories();
  const { data: creditInstallments = [] } = useCreditInstallments();
  const { data: debts = [] } = useDebts();
  const { openingBalance } = useOpeningBalance();

  const initial = getPresetRange("bulan-ini");
  const [tab, setTab] = useState<ReportTab>("laba-rugi");
  const [preset, setPreset] = useState<PresetKey>("bulan-ini");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [ledgerCat, setLedgerCat] = useState("semua");

  const handlePreset = (next: Exclude<PresetKey, "kustom">) => {
    setPreset(next);
    const r = getPresetRange(next);
    setFrom(r.from);
    setTo(r.to);
  };

  const linkedCreditTxIds = useMemo(
    () =>
      new Set(
        creditInstallments.map((i) => i.transaction_id).filter((id): id is string => Boolean(id)),
      ),
    [creditInstallments],
  );

  const range = useMemo(() => ({ from, to }), [from, to]);

  const profitLoss = useMemo(
    () => buildProfitLossReport(transactions, categories, range),
    [transactions, categories, range],
  );

  const cashFlow = useMemo(
    () => buildCashFlowReport(transactions, openingBalance, linkedCreditTxIds, range),
    [transactions, openingBalance, linkedCreditTxIds, range],
  );

  const debtsSummary = useMemo(() => summarizeDebts(debts, to || todayISO()), [debts, to]);

  const balanceSheet = useMemo(
    () =>
      buildBalanceSheetReport(
        transactions,
        openingBalance,
        creditInstallments.map((i) => ({
          id: i.id,
          status: i.status,
          due_date: i.due_date,
          installment_amount: i.installment_amount ?? 0,
          transaction_id: i.transaction_id,
        })),
        to || todayISO(),
        {
          receivableAsset: debtsSummary.totalReceivableRemaining,
          payableLiability: debtsSummary.totalPayableRemaining,
        },
      ),
    [transactions, openingBalance, creditInstallments, to, debtsSummary],
  );

  const ledger = useMemo(
    () => buildLedgerReport(transactions, categories, range, ledgerCat),
    [transactions, categories, range, ledgerCat],
  );

  const handleExportReportCsv = () => {
    const lines: string[] = [];
    if (tab === "laba-rugi") {
      lines.push("Bagian,Kategori,Jumlah Transaksi,Nominal (IDR),Porsi (%)");
      for (const r of profitLoss.incomeRows) {
        lines.push(
          ["Pemasukan", r.categoryName, r.count, r.amount, r.sharePct].map(escapeCsvCell).join(","),
        );
      }
      for (const r of profitLoss.expenseRows) {
        lines.push(
          ["Pengeluaran", r.categoryName, r.count, -r.amount, r.sharePct]
            .map(escapeCsvCell)
            .join(","),
        );
      }
      lines.push(
        [
          "Ringkasan",
          "Surplus / Defisit Bersih",
          "",
          profitLoss.netSurplus,
          profitLoss.savingsRatePct,
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    } else if (tab === "arus-kas") {
      lines.push("Pos Arus Kas,Nominal (IDR)");
      lines.push(["Kas Awal Periode", cashFlow.openingCash].map(escapeCsvCell).join(","));
      lines.push(
        ["Arus Kas Masuk (Pemasukan)", cashFlow.operatingInflow].map(escapeCsvCell).join(","),
      );
      lines.push(
        ["Arus Kas Keluar Operasional", -cashFlow.operatingOutflow].map(escapeCsvCell).join(","),
      );
      lines.push(
        ["Pembayaran Cicilan Kredit", -cashFlow.financingOutflow].map(escapeCsvCell).join(","),
      );
      lines.push(["Perubahan Kas Bersih", cashFlow.netCashChange].map(escapeCsvCell).join(","));
      lines.push(["Kas Akhir Periode", cashFlow.closingCash].map(escapeCsvCell).join(","));
    } else if (tab === "neraca") {
      lines.push("Komponen Neraca,Nominal (IDR)");
      lines.push(
        ["Aset - Kas & Saldo Tersedia", balanceSheet.cashAsset].map(escapeCsvCell).join(","),
      );
      lines.push(
        ["Aset - Piutang Aktif", balanceSheet.receivableAsset].map(escapeCsvCell).join(","),
      );
      lines.push(["Total Aset", balanceSheet.totalAssets].map(escapeCsvCell).join(","));
      lines.push(
        ["Kewajiban - Sisa Angsuran Kredit Pending", balanceSheet.pendingCreditLiability]
          .map(escapeCsvCell)
          .join(","),
      );
      lines.push(
        ["Kewajiban - Utang Aktif", balanceSheet.payableLiability].map(escapeCsvCell).join(","),
      );
      lines.push(["Total Kewajiban", balanceSheet.totalLiabilities].map(escapeCsvCell).join(","));
      lines.push(["Ekuitas - Kekayaan Bersih", balanceSheet.netWorth].map(escapeCsvCell).join(","));
    } else {
      lines.push("Tanggal,Keterangan,Debit (Masuk),Kredit (Keluar),Saldo Berjalan");
      for (const e of ledger.entries) {
        lines.push(
          [e.date, e.description, e.debit, e.credit, e.runningBalance].map(escapeCsvCell).join(","),
        );
      }
    }

    downloadCsv(`myfinance-laporan-${tab}-${from}_sd_${to}.csv`, "\uFEFF" + lines.join("\r\n"));
    toast.success("Laporan berhasil diekspor ke CSV");
  };

  return (
    <AppShell
      title="Laporan Keuangan"
      subtitle="Laba Rugi (Surplus/Defisit), Arus Kas, Neraca, dan Buku Besar siap cetak PDF & CSV."
      action={
        <div className="no-print flex items-center gap-2">
          <button type="button" onClick={handleExportReportCsv} className={secondaryBtnCls}>
            <Download className="h-4 w-4" />
            <span className="hidden sm:inline">Ekspor CSV</span>
          </button>
          <button type="button" onClick={() => window.print()} className={btnCls}>
            <Printer className="h-4 w-4" />
            <span className="hidden sm:inline">Cetak / PDF</span>
          </button>
        </div>
      }
    >
      {/* Tabs & Period Filter Bar */}
      <Card className="no-print mb-6 space-y-4 p-4">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted p-1 sm:grid-cols-4">
          {(
            [
              { id: "laba-rugi", label: "Laba Rugi", icon: TrendingUp },
              { id: "arus-kas", label: "Arus Kas", icon: FileSpreadsheet },
              { id: "neraca", label: "Neraca", icon: Scale },
              { id: "buku-besar", label: "Buku Besar", icon: BookOpen },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition sm:text-sm ${
                tab === id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "bulan-ini", label: "Bulan Ini" },
                { id: "bulan-lalu", label: "Bulan Lalu" },
                { id: "3-bulan", label: "3 Bulan" },
                { id: "tahun-ini", label: "Tahun Ini" },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePreset(p.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  preset === p.id
                    ? "border-primary bg-primary-soft text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={from}
              aria-label="Periode mulai"
              onChange={(e) => {
                setFrom(e.target.value);
                setPreset("kustom");
              }}
              className={`${inputCls} w-auto py-1.5 text-xs`}
            />
            <span className="text-xs text-muted-foreground">s/d</span>
            <input
              type="date"
              value={to}
              aria-label="Periode selesai"
              onChange={(e) => {
                setTo(e.target.value);
                setPreset("kustom");
              }}
              className={`${inputCls} w-auto py-1.5 text-xs`}
            />
          </div>
        </div>
      </Card>

      {/* Print Header */}
      <div className="mb-4 hidden print:block">
        <h2 className="text-xl font-bold">MyFinance — Laporan Keuangan</h2>
        <p className="text-xs text-slate-600">
          Periode: {formatTanggal(from)} s/d {formatTanggal(to)}
        </p>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Memuat laporan keuangan…</p>
      ) : tab === "laba-rugi" ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Total Pendapatan</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-income">
                {formatRupiah(profitLoss.totalIncome)}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Total Beban / Pengeluaran</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-expense">
                {formatRupiah(profitLoss.totalExpense)}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Surplus / Defisit Bersih ({profitLoss.savingsRatePct}%)
              </p>
              <p
                className={`mt-1 font-display text-2xl font-bold tabular-nums ${
                  profitLoss.netSurplus >= 0 ? "text-primary" : "text-expense"
                }`}
              >
                {profitLoss.netSurplus >= 0 ? "+" : ""}
                {formatRupiah(profitLoss.netSurplus)}
              </p>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <div className="mb-3 flex items-center gap-2 border-b border-border/70 pb-3">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-income-soft text-income">
                  <ArrowDownLeft className="h-4 w-4" />
                </span>
                <h3 className="text-base font-bold">Pendapatan / Pemasukan</h3>
              </div>
              {profitLoss.incomeRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Tidak ada pemasukan pada periode ini.
                </p>
              ) : (
                <ul className="divide-y divide-border/70 text-sm">
                  {profitLoss.incomeRows.map((r) => (
                    <li
                      key={r.categoryId || "none"}
                      className="flex items-center justify-between py-2.5"
                    >
                      <div>
                        <p className="font-semibold text-foreground">{r.categoryName}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.count} transaksi · {r.sharePct}%
                        </p>
                      </div>
                      <span className="font-bold tabular-nums text-income">
                        +{formatRupiah(r.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <div className="mb-3 flex items-center gap-2 border-b border-border/70 pb-3">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-expense-soft text-expense">
                  <ArrowUpRight className="h-4 w-4" />
                </span>
                <h3 className="text-base font-bold">Beban / Pengeluaran</h3>
              </div>
              {profitLoss.expenseRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Tidak ada pengeluaran pada periode ini.
                </p>
              ) : (
                <ul className="divide-y divide-border/70 text-sm">
                  {profitLoss.expenseRows.map((r) => (
                    <li
                      key={r.categoryId || "none"}
                      className="flex items-center justify-between py-2.5"
                    >
                      <div>
                        <p className="font-semibold text-foreground">{r.categoryName}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.count} transaksi · {r.sharePct}%
                        </p>
                      </div>
                      <span className="font-bold tabular-nums text-expense">
                        −{formatRupiah(r.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      ) : tab === "arus-kas" ? (
        <Card className="space-y-4">
          <div className="border-b border-border/70 pb-3">
            <h3 className="text-base font-bold">Laporan Arus Kas (Cash Flow Statement)</h3>
            <p className="text-xs text-muted-foreground">
              Periode {formatTanggal(from)} – {formatTanggal(to)}
              {!cashFlow.openingBalanceKnown && " · Saldo awal belum diatur di Dasbor"}
            </p>
          </div>

          <div className="divide-y divide-border/70 text-sm">
            <ReportRow label="Kas Awal Periode" value={cashFlow.openingCash} bold />
            <ReportRow
              label="Arus Kas Masuk (Aktivitas Operasional / Pemasukan)"
              value={cashFlow.operatingInflow}
              tone="income"
              signed
            />
            <ReportRow
              label="Arus Kas Keluar (Pengeluaran Harian & Operasional)"
              value={-cashFlow.operatingOutflow}
              tone="expense"
              signed
            />
            <ReportRow
              label="Arus Kas Pendanaan (Pembayaran Cicilan Kredit)"
              value={-cashFlow.financingOutflow}
              tone="expense"
              signed
            />
            <ReportRow
              label="Perubahan Kas Bersih Periode Ini"
              value={cashFlow.netCashChange}
              tone={cashFlow.netCashChange >= 0 ? "income" : "expense"}
              bold
              signed
            />
            <ReportRow
              label="Kas Akhir Periode"
              value={cashFlow.closingCash}
              tone="primary"
              bold
              highlight
            />
          </div>
        </Card>
      ) : tab === "neraca" ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Total Aset (Kas + Piutang)
              </p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-income">
                {formatRupiah(balanceSheet.totalAssets)}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Total Kewajiban (Kredit + Utang)
              </p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-expense">
                {formatRupiah(balanceSheet.totalLiabilities)}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Kekayaan Bersih (Ekuitas / Net Worth)
              </p>
              <p
                className={`mt-1 font-display text-2xl font-bold tabular-nums ${
                  balanceSheet.netWorth >= 0 ? "text-primary" : "text-expense"
                }`}
              >
                {formatRupiah(balanceSheet.netWorth)}
              </p>
            </Card>
          </div>

          <Card className="space-y-4">
            <div className="border-b border-border/70 pb-3">
              <h3 className="text-base font-bold">
                Neraca Posisi Keuangan (Per {formatTanggal(to)})
              </h3>
              <p className="text-xs text-muted-foreground">
                Persamaan akuntansi: Kekayaan Bersih = Total Aset − Total Kewajiban
              </p>
            </div>
            <div className="divide-y divide-border/70 text-sm">
              <ReportRow
                label="ASET — Kas & Saldo Tersedia"
                value={balanceSheet.cashAsset}
                tone="income"
              />
              <ReportRow
                label={`ASET — Piutang Aktif (${debtsSummary.activeReceivableCount} catatan)`}
                value={balanceSheet.receivableAsset}
                tone="income"
              />
              <ReportRow label="Total Aset" value={balanceSheet.totalAssets} tone="income" bold />
              <ReportRow
                label={`KEWAJIBAN — Sisa Angsuran Kredit Pending (${balanceSheet.pendingInstallmentCount} angsuran)`}
                value={balanceSheet.pendingCreditLiability}
                tone="expense"
              />
              <ReportRow
                label={`KEWAJIBAN — Utang Aktif (${debtsSummary.activePayableCount} catatan)`}
                value={balanceSheet.payableLiability}
                tone="expense"
              />
              {balanceSheet.overdueCreditLiability > 0 && (
                <ReportRow
                  label="  └ termasuk cicilan lewat jatuh tempo"
                  value={balanceSheet.overdueCreditLiability}
                  tone="expense"
                />
              )}
              <ReportRow
                label="Total Kewajiban"
                value={balanceSheet.totalLiabilities}
                tone="expense"
                bold
              />
              <ReportRow
                label="EKUITAS — Kekayaan Bersih (Net Worth)"
                value={balanceSheet.netWorth}
                tone={balanceSheet.netWorth >= 0 ? "primary" : "expense"}
                bold
                highlight
              />
            </div>
          </Card>
        </div>
      ) : (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
            <div>
              <h3 className="text-base font-bold">Buku Besar (General Ledger)</h3>
              <p className="text-xs text-muted-foreground">
                Mutasi kronologis Debit (Masuk), Kredit (Keluar), dan saldo berjalan
              </p>
            </div>
            <select
              value={ledgerCat}
              onChange={(e) => setLedgerCat(e.target.value)}
              aria-label="Pilih akun kategori buku besar"
              className={`${inputCls} no-print w-full sm:w-60`}
            >
              <option value="semua">Semua akun / kategori</option>
              <option value="tanpa-kategori">Tanpa kategori</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.type === "pemasukan" ? "Masuk" : "Keluar"})
                </option>
              ))}
            </select>
          </div>

          {ledger.entries.length === 0 ? (
            <Empty
              icon={BookOpen}
              title="Belum ada entri buku besar"
              text="Tidak ada mutasi yang tercatat pada periode dan kategori terpilih."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="py-2.5 pr-3">Tanggal</th>
                    <th className="py-2.5 pr-3">Keterangan</th>
                    <th className="py-2.5 pr-3 text-right">Debit (Masuk)</th>
                    <th className="py-2.5 pr-3 text-right">Kredit (Keluar)</th>
                    <th className="py-2.5 text-right">Saldo Berjalan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {ledger.entries.map((e) => (
                    <tr key={e.id} className="hover:bg-muted/30">
                      <td className="whitespace-nowrap py-2.5 pr-3 text-xs text-muted-foreground">
                        {formatTanggal(e.date)}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-foreground">{e.description}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right font-semibold tabular-nums text-income">
                        {e.debit > 0 ? formatRupiah(e.debit) : "—"}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right font-semibold tabular-nums text-expense">
                        {e.credit > 0 ? formatRupiah(e.credit) : "—"}
                      </td>
                      <td className="whitespace-nowrap py-2.5 text-right font-bold tabular-nums text-foreground">
                        {formatRupiah(e.runningBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border font-bold">
                    <td colSpan={2} className="py-3 pr-3">
                      Total Mutasi ({ledger.entries.length} entri)
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums text-income">
                      {formatRupiah(ledger.totalDebit)}
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums text-expense">
                      {formatRupiah(ledger.totalCredit)}
                    </td>
                    <td className="py-3 text-right tabular-nums text-primary">
                      {formatRupiah(ledger.netMovement)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Card>
      )}
    </AppShell>
  );
}

function ReportRow({
  label,
  value,
  tone = "default",
  bold = false,
  signed = false,
  highlight = false,
}: {
  label: string;
  value: number;
  tone?: "default" | "income" | "expense" | "primary";
  bold?: boolean;
  signed?: boolean;
  highlight?: boolean;
}) {
  const color =
    tone === "income"
      ? "text-income"
      : tone === "expense"
        ? "text-expense"
        : tone === "primary"
          ? "text-primary"
          : "text-foreground";
  const prefix = signed && value > 0 ? "+" : "";
  return (
    <div
      className={`flex items-center justify-between gap-4 py-3 ${
        highlight ? "rounded-xl bg-primary-soft/45 px-3" : ""
      }`}
    >
      <span className={bold ? "font-bold text-foreground" : "text-muted-foreground"}>{label}</span>
      <span
        className={`whitespace-nowrap tabular-nums ${bold ? "font-bold" : "font-semibold"} ${color}`}
      >
        {prefix}
        {formatRupiah(value)}
      </span>
    </div>
  );
}
