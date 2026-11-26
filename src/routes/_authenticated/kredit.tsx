import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Calculator, CheckCircle2, CopyPlus, FilePlus2, Lock, Plus, Trash2 } from "lucide-react";
import { AppShell, Card, inputCls, btnCls, secondaryBtnCls } from "@/components/AppShell";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  addMonthsSafeISO,
  buildCreditInstallments,
  calculateSchedule,
  hasPaidInstallments,
  validateCreditSimulationInput,
  type CreditMethod,
  type CreditRateType,
  type CreditSimulationInput,
  type CreditType,
} from "@/lib/credit";
import { isValidDateISO } from "@/lib/finance";
import {
  useAddCreditSimulation,
  useCreditSimulations,
  useDeleteCreditSimulation,
  usePayCreditInstallment,
  useUpdateCreditSimulation,
} from "@/lib/db";
import { toast } from "sonner";

type PeriodFormRow = {
  period_type: CreditRateType;
  duration_months: number;
  annual_rate: number;
};

type SavedInstallmentRow = {
  id: string;
  installment_number: number;
  due_date: string;
  principal_amount: number;
  interest_amount: number;
  installment_amount: number;
  status: string;
  transaction_id: string | null;
};

const money = (value: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);

const formatNominalInput = (value: string) => {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  return new Intl.NumberFormat("id-ID").format(Number(digits));
};

const parseNominalInput = (value: string) => {
  return Number(value.replace(/\D/g, "")) || 0;
};

export const Route = createFileRoute("/_authenticated/kredit")({
  head: () => ({
    meta: [
      { title: "Simulasi Kredit — MyFinance" },
      {
        name: "description",
        content: "Simulasi cicilan kredit MyFinance.",
      },
    ],
  }),
  component: Kredit,
});

export function Kredit() {
  const addCreditSimulation = useAddCreditSimulation();
  const updateCreditSimulation = useUpdateCreditSimulation();
  const deleteCreditSimulation = useDeleteCreditSimulation();
  const payCreditInstallment = usePayCreditInstallment();
  const {
    data: savedSimulations = [],
    isLoading: isLoadingSimulations,
    error: simulationsError,
  } = useCreditSimulations();

  // Synchronous submit/action guards (activated BEFORE first await, released in finally)
  const isSubmittingRef = useRef(false);
  const isDeletingRef = useRef(false);
  const isPayingRef = useRef(false);

  const [selectedSimulationId, setSelectedSimulationId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creditType, setCreditType] = useState<CreditType>("KENDARAAN");
  const [assetPrice, setAssetPrice] = useState("");
  const [downPayment, setDownPayment] = useState("");
  const [tenor, setTenor] = useState("");
  const [method, setMethod] = useState<CreditMethod>("ANNUITY");
  const [startDate, setStartDate] = useState("");
  const [periods, setPeriods] = useState<PeriodFormRow[]>([]);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [payingInstallment, setPayingInstallment] = useState<SavedInstallmentRow | null>(null);

  const selectedSimulation = useMemo(
    () =>
      selectedSimulationId
        ? (savedSimulations.find((s) => s.id === selectedSimulationId) ?? null)
        : null,
    [savedSimulations, selectedSimulationId],
  );

  const isEditMode = selectedSimulationId !== null;
  const savedInstallments = useMemo<SavedInstallmentRow[]>(
    () =>
      selectedSimulation
        ? [...(selectedSimulation.credit_installments ?? [])].sort(
            (a, b) => a.installment_number - b.installment_number,
          )
        : [],
    [selectedSimulation],
  );

  const hasPaid = useMemo(() => hasPaidInstallments(savedInstallments), [savedInstallments]);
  const lockFinancialFields = isEditMode && hasPaid;

  const isSaving = addCreditSimulation.isPending || updateCreditSimulation.isPending;

  const handleNewSimulation = () => {
    setSelectedSimulationId(null);
    setName("");
    setCreditType("KENDARAAN");
    setAssetPrice("");
    setDownPayment("");
    setTenor("");
    setMethod("ANNUITY");
    setStartDate("");
    setPeriods([]);
    setConfirmDeleteOpen(false);
  };

  const handleLoadSimulation = (simulation: (typeof savedSimulations)[number]) => {
    setSelectedSimulationId(simulation.id);
    setName(simulation.name);
    setCreditType(simulation.credit_type as CreditType);
    setAssetPrice(String(Math.round(Number(simulation.asset_price))));
    setDownPayment(String(Math.round(Number(simulation.down_payment))));
    setTenor(String(simulation.tenor_months));
    setMethod(simulation.calculation_method as CreditMethod);
    setStartDate(simulation.start_date);

    const savedPeriods = [...(simulation.credit_rate_periods ?? [])]
      .sort((a, b) => a.period_order - b.period_order)
      .map((period) => ({
        period_type: period.period_type as CreditRateType,
        duration_months: Number(period.duration_months),
        annual_rate: Number(period.annual_rate),
      }));

    setPeriods(savedPeriods);
  };

  const price = Math.max(0, parseNominalInput(assetPrice));
  const dp = Math.max(0, parseNominalInput(downPayment));
  const principal = Math.max(0, price - dp);
  const parsedTenor = Number(tenor);
  const months = Number.isInteger(parsedTenor) && parsedTenor > 0 ? parsedTenor : 0;

  const totalPeriodDuration = periods.reduce(
    (sum, period) => sum + (Number.isFinite(period.duration_months) ? period.duration_months : 0),
    0,
  );

  const schedule = useMemo(
    () => (months > 0 ? calculateSchedule(principal, method, periods, months) : []),
    [principal, method, periods, months],
  );

  const totalInterest = schedule.reduce((sum, item) => sum + item.interest, 0);
  const totalPayment = schedule.reduce((sum, item) => sum + item.payment, 0);

  const savedInstallmentRowsWithBalance = useMemo(() => {
    let runningBalance = Number(selectedSimulation?.principal_amount ?? principal);
    return savedInstallments.map((inst) => {
      runningBalance = Math.max(0, runningBalance - Number(inst.principal_amount));
      return {
        ...inst,
        remaining_balance: runningBalance < 0.01 ? 0 : runningBalance,
      };
    });
  }, [savedInstallments, selectedSimulation, principal]);

  const buildPayload = (): CreditSimulationInput => {
    const normalizedPeriods = periods.map((period, index) => ({
      period_order: index + 1,
      period_type: period.period_type,
      duration_months: Number(period.duration_months),
      annual_rate: Number(period.annual_rate),
    }));

    const installments =
      startDate && isValidDateISO(startDate) && schedule.length > 0
        ? buildCreditInstallments(startDate, schedule)
        : [];

    return {
      name: name.trim(),
      credit_type: creditType,
      asset_price: price,
      down_payment: dp,
      principal_amount: principal,
      tenor_months: months,
      calculation_method: method,
      start_date: startDate,
      periods: normalizedPeriods,
      installments,
    };
  };

  const handleCreateSimulation = async (explicitCopy = false) => {
    if (isSubmittingRef.current || isSaving) return;

    const payload = buildPayload();
    try {
      validateCreditSimulationInput(payload);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Data simulasi belum valid.");
      return;
    }

    isSubmittingRef.current = true;
    try {
      const created = await addCreditSimulation.mutateAsync(payload);
      setSelectedSimulationId(created.id);
      toast.success(
        explicitCopy
          ? "Simulasi baru berhasil dibuat dari salinan!"
          : "Simulasi kredit berhasil disimpan!",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan simulasi kredit.");
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleUpdateSimulation = async () => {
    if (!selectedSimulationId) return;
    if (isSubmittingRef.current || isSaving) return;

    const payload = buildPayload();
    try {
      validateCreditSimulationInput(payload, { metadataOnly: lockFinancialFields });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Data simulasi belum valid.");
      return;
    }

    isSubmittingRef.current = true;
    try {
      await updateCreditSimulation.mutateAsync({
        id: selectedSimulationId,
        metadataOnly: lockFinancialFields,
        input: payload,
      });
      toast.success(
        lockFinancialFields
          ? "Nama dan jenis kredit berhasil diperbarui!"
          : "Perubahan simulasi kredit berhasil disimpan!",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal memperbarui simulasi kredit.");
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleConfirmDeleteSimulation = async () => {
    if (!selectedSimulationId) return;
    if (hasPaid) {
      toast.error(
        "Simulasi kredit tidak dapat dihapus karena sudah memiliki cicilan yang dibayar (PAID).",
      );
      setConfirmDeleteOpen(false);
      return;
    }
    if (isDeletingRef.current || deleteCreditSimulation.isPending) return;

    isDeletingRef.current = true;
    try {
      await deleteCreditSimulation.mutateAsync({ id: selectedSimulationId, hasPaid });
      toast.success("Simulasi kredit berhasil dihapus.");
      handleNewSimulation();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus simulasi kredit.");
    } finally {
      isDeletingRef.current = false;
    }
  };

  const handleConfirmPayInstallment = async () => {
    if (!payingInstallment) return;
    if (isPayingRef.current || payCreditInstallment.isPending) return;

    isPayingRef.current = true;
    try {
      await payCreditInstallment.mutateAsync({
        installmentId: payingInstallment.id,
      });
      setPayingInstallment(null);
      toast.success("Angsuran berhasil dibayar!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membayar angsuran.");
    } finally {
      isPayingRef.current = false;
    }
  };

  const addPeriod = () => {
    if (lockFinancialFields) return;
    setPeriods((old) => [
      ...old,
      {
        period_type: old.length === 0 ? "FIXED" : "FLOATING",
        duration_months: 12,
        annual_rate: 9,
      },
    ]);
  };

  const updatePeriod = (index: number, changes: Partial<PeriodFormRow>) => {
    if (lockFinancialFields) return;
    setPeriods((old) => old.map((period, i) => (i === index ? { ...period, ...changes } : period)));
  };

  return (
    <AppShell
      title="Simulasi Kredit"
      subtitle="Hitung jadwal cicilan, kelola bunga fixed/floating, dan bayar angsuran bulanan."
    >
      <Card className="mb-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-foreground">Simulasi Kredit Tersimpan</h2>
            <span className="text-xs text-muted-foreground">
              {savedSimulations.length} simulasi
            </span>
          </div>
          <button
            type="button"
            onClick={handleNewSimulation}
            disabled={isSaving || deleteCreditSimulation.isPending}
            className={secondaryBtnCls}
          >
            <FilePlus2 className="h-4 w-4" />
            Simulasi Baru
          </button>
        </div>

        {isLoadingSimulations ? (
          <p className="text-sm text-muted-foreground">Memuat simulasi...</p>
        ) : simulationsError ? (
          <p className="text-sm text-expense">Gagal memuat simulasi: {simulationsError.message}</p>
        ) : savedSimulations.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada simulasi kredit tersimpan.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {savedSimulations.map((simulation) => {
              const simHasPaid = hasPaidInstallments(simulation.credit_installments);
              const isSelected = simulation.id === selectedSimulationId;
              return (
                <div
                  key={simulation.id}
                  onClick={() => handleLoadSimulation(simulation)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleLoadSimulation(simulation);
                    }
                  }}
                  className={`cursor-pointer rounded-2xl border p-4 transition ${
                    isSelected
                      ? "border-primary bg-primary-soft/45 ring-2 ring-primary/15"
                      : "border-border/80 bg-muted/15 hover:border-primary/35 hover:bg-muted/35"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold text-foreground">{simulation.name}</p>
                    {isSelected && (
                      <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
                        Sedang diedit
                      </span>
                    )}
                    {simHasPaid && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">
                        <Lock className="h-3 w-3" />
                        Ada cicilan PAID
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {simulation.credit_type} · {simulation.tenor_months} bulan
                  </p>
                  <p className="mt-1.5 text-sm font-semibold tabular-nums text-foreground">
                    Pokok pinjaman: {money(Number(simulation.principal_amount))}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {lockFinancialFields && (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-2xl border border-amber-300/70 bg-warning-soft p-4 text-sm text-amber-900"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p>
            Simulasi ini sudah memiliki cicilan yang dibayar (<strong>PAID</strong>). Hanya{" "}
            <strong>nama simulasi</strong> dan <strong>jenis kredit</strong> yang dapat diubah;
            parameter finansial, periode bunga, dan jadwal angsuran dikunci serta simulasi tidak
            dapat dihapus.
          </p>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <Card>
          <div className="mb-5 flex items-center justify-between gap-2 border-b border-border/70 pb-4">
            <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary-soft text-primary">
                <Calculator className="h-4 w-4" />
              </span>
              {isEditMode ? "Edit Simulasi Kredit" : "Simulasi Kredit Baru"}
            </h2>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                isEditMode
                  ? "bg-primary-soft text-primary"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {isEditMode ? "Mode Edit" : "Mode Buat Baru"}
            </span>
          </div>

          <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
            <div>
              <label className="mb-1.5 block text-sm font-semibold">Nama simulasi</label>
              <input
                className={inputCls}
                aria-label="Nama simulasi"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Kredit Mobil"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-semibold">Jenis kredit</label>
              <select
                className={inputCls}
                aria-label="Jenis kredit"
                value={creditType}
                onChange={(e) => setCreditType(e.target.value as CreditType)}
              >
                <option value="KENDARAAN">Kendaraan</option>
                <option value="RUMAH">Rumah / KPR</option>
                <option value="PRIBADI">Pinjaman pribadi</option>
                <option value="LAINNYA">Lainnya</option>
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-semibold">
                  Harga barang / pinjaman (Rp)
                </label>
                <input
                  className={`${inputCls} tabular-nums disabled:cursor-not-allowed disabled:opacity-60`}
                  aria-label="Harga barang"
                  type="text"
                  inputMode="numeric"
                  disabled={lockFinancialFields}
                  value={formatNominalInput(assetPrice)}
                  onChange={(e) => setAssetPrice(e.target.value.replace(/\D/g, ""))}
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-semibold">Uang muka / DP (Rp)</label>
                <input
                  className={`${inputCls} tabular-nums disabled:cursor-not-allowed disabled:opacity-60`}
                  aria-label="Uang muka"
                  type="text"
                  inputMode="numeric"
                  disabled={lockFinancialFields}
                  value={formatNominalInput(downPayment)}
                  onChange={(e) => setDownPayment(e.target.value.replace(/\D/g, ""))}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-semibold">Tenor (bulan)</label>
                <input
                  className={`${inputCls} tabular-nums disabled:cursor-not-allowed disabled:opacity-60`}
                  aria-label="Tenor bulan"
                  type="number"
                  min="1"
                  max="600"
                  disabled={lockFinancialFields}
                  value={tenor}
                  onChange={(e) => setTenor(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-semibold">Metode perhitungan</label>
                <select
                  className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
                  aria-label="Metode perhitungan"
                  disabled={lockFinancialFields}
                  value={method}
                  onChange={(e) => setMethod(e.target.value as CreditMethod)}
                >
                  <option value="FLAT">Flat</option>
                  <option value="ANNUITY">Anuitas</option>
                  <option value="EFFECTIVE">Efektif</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-semibold">Tanggal mulai kredit</label>
              <input
                className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
                aria-label="Tanggal mulai kredit"
                type="date"
                disabled={lockFinancialFields}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
          </form>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-4">
              <h2 className="text-base font-bold text-foreground">Periode Bunga</h2>
              <button
                type="button"
                disabled={lockFinancialFields}
                className={btnCls}
                onClick={addPeriod}
              >
                <Plus className="h-4 w-4" />
                Tambah
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {periods.length === 0 && (
                <p className="rounded-xl border border-dashed bg-muted/25 py-6 text-center text-xs text-muted-foreground">
                  Klik &ldquo;Tambah&rdquo; untuk menambahkan periode bunga Fixed atau Floating.
                </p>
              )}
              {periods.map((period, index) => (
                <div
                  key={index}
                  className="space-y-3 rounded-2xl border border-border/80 bg-muted/20 p-4"
                >
                  <div className="flex items-center justify-between">
                    <strong className="text-sm text-foreground">Periode {index + 1}</strong>
                    {periods.length > 1 && !lockFinancialFields && (
                      <button
                        type="button"
                        onClick={() => setPeriods((old) => old.filter((_, i) => i !== index))}
                        className="grid h-7 w-7 place-items-center rounded-lg text-destructive hover:bg-expense-soft"
                        aria-label={`Hapus periode ${index + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <select
                    className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
                    aria-label={`Jenis bunga periode ${index + 1}`}
                    disabled={lockFinancialFields}
                    value={period.period_type}
                    onChange={(e) =>
                      updatePeriod(index, {
                        period_type: e.target.value as CreditRateType,
                      })
                    }
                  >
                    <option value="FIXED">Fixed</option>
                    <option value="FLOATING">Floating</option>
                  </select>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Durasi (bulan)
                      </label>
                      <input
                        className={`${inputCls} tabular-nums disabled:cursor-not-allowed disabled:opacity-60`}
                        aria-label={`Durasi periode ${index + 1}`}
                        type="number"
                        min="1"
                        disabled={lockFinancialFields}
                        value={period.duration_months}
                        onChange={(e) =>
                          updatePeriod(index, {
                            duration_months: Number(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Bunga per tahun (%)
                      </label>
                      <input
                        className={`${inputCls} tabular-nums disabled:cursor-not-allowed disabled:opacity-60`}
                        aria-label={`Bunga periode ${index + 1}`}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        disabled={lockFinancialFields}
                        value={period.annual_rate}
                        onChange={(e) =>
                          updatePeriod(index, {
                            annual_rate: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="bg-gradient-to-br from-primary-soft/50 to-card">
            <h2 className="text-base font-bold text-foreground">Ringkasan Simulasi</h2>
            <p className="mt-3 text-xs font-medium text-muted-foreground">Pokok pinjaman</p>
            <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-primary">
              {money(principal)}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-border/70 bg-card p-3">
                <p className="text-xs text-muted-foreground">Total bunga</p>
                <p className="mt-1 font-display text-base font-bold tabular-nums text-foreground">
                  {money(totalInterest)}
                </p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card p-3">
                <p className="text-xs text-muted-foreground">Total pembayaran</p>
                <p className="mt-1 font-display text-base font-bold tabular-nums text-foreground">
                  {money(totalPayment)}
                </p>
              </div>
            </div>

            <p
              className={`mt-4 text-xs ${
                months > 0 && totalPeriodDuration !== months
                  ? "font-semibold text-expense"
                  : "text-muted-foreground"
              }`}
            >
              Total durasi periode bunga: {totalPeriodDuration} bulan. Tenor kredit: {months} bulan.
              {months > 0 &&
                totalPeriodDuration !== months &&
                " Total durasi periode bunga harus sama persis dengan tenor."}
            </p>
          </Card>
        </div>
      </div>

      <Card className="mt-5 overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-5 py-4">
          <h2 className="text-base font-bold text-foreground">
            {isEditMode ? "Tabel Angsuran Tersimpan" : "Preview Tabel Angsuran"}
          </h2>
          {!isEditMode && schedule.length > 0 && (
            <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary">
              Preview sebelum disimpan ({schedule.length} bulan)
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">Bulan</th>
                <th className="px-4 py-3">Jatuh tempo</th>
                <th className="px-4 py-3">Pokok</th>
                <th className="px-4 py-3">Bunga</th>
                <th className="px-4 py-3">Cicilan</th>
                <th className="px-4 py-3">Sisa pinjaman</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {isEditMode
                ? savedInstallmentRowsWithBalance.map((installment) => (
                    <tr key={installment.id} className="transition hover:bg-muted/25">
                      <td className="px-4 py-3 font-semibold tabular-nums">
                        {installment.installment_number}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {new Date(`${installment.due_date}T00:00:00`).toLocaleDateString("id-ID")}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {money(Number(installment.principal_amount))}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {money(Number(installment.interest_amount))}
                      </td>
                      <td className="px-4 py-3 font-bold tabular-nums text-foreground">
                        {money(Number(installment.installment_amount))}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {money(installment.remaining_balance)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            installment.status === "PAID"
                              ? "bg-income-soft text-income"
                              : "bg-warning-soft text-warning"
                          }`}
                        >
                          {installment.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {installment.status === "PENDING" ? (
                          <button
                            type="button"
                            onClick={() => setPayingInstallment(installment)}
                            disabled={payCreditInstallment.isPending}
                            className={`${btnCls} px-3.5 py-1.5 text-xs`}
                          >
                            Bayar
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-income">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Lunas
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                : schedule.map((row) => (
                    <tr key={row.month} className="transition hover:bg-muted/25">
                      <td className="px-4 py-3 font-semibold tabular-nums">{row.month}</td>
                      <td className="px-4 py-3 tabular-nums">
                        {startDate && isValidDateISO(startDate)
                          ? new Date(
                              `${addMonthsSafeISO(startDate, row.month)}T00:00:00`,
                            ).toLocaleDateString("id-ID")
                          : "—"}
                      </td>
                      <td className="px-4 py-3 tabular-nums">{money(row.principal)}</td>
                      <td className="px-4 py-3 tabular-nums">{money(row.interest)}</td>
                      <td className="px-4 py-3 font-bold tabular-nums">{money(row.payment)}</td>
                      <td className="px-4 py-3 tabular-nums">{money(row.balance)}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">Preview</td>
                      <td className="px-4 py-3 text-muted-foreground">—</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>

        {(isEditMode ? savedInstallmentRowsWithBalance.length === 0 : schedule.length === 0) && (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            Masukkan jumlah pinjaman, tenor, dan periode bunga untuk melihat angsuran.
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-border/70 bg-muted/20 px-5 py-4">
          {isEditMode ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={hasPaid || isSaving || deleteCreditSimulation.isPending}
                title={
                  hasPaid
                    ? "Simulasi dengan cicilan PAID tidak dapat dihapus"
                    : "Hapus simulasi kredit ini"
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-destructive/35 bg-card px-4 py-2.5 text-sm font-semibold text-destructive transition hover:bg-expense-soft disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                Hapus Simulasi
              </button>

              <button
                type="button"
                onClick={() => void handleCreateSimulation(true)}
                disabled={isSaving || schedule.length === 0}
                className={secondaryBtnCls}
              >
                <CopyPlus className="h-4 w-4" />
                Simpan sebagai Simulasi Baru
              </button>

              <button
                type="button"
                onClick={() => void handleUpdateSimulation()}
                disabled={isSaving || (!lockFinancialFields && schedule.length === 0)}
                className={btnCls}
              >
                {updateCreditSimulation.isPending ? "Menyimpan..." : "Simpan Perubahan"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleCreateSimulation(false)}
              disabled={isSaving || schedule.length === 0}
              className={btnCls}
            >
              {addCreditSimulation.isPending ? "Menyimpan..." : "Simpan Simulasi"}
            </button>
          )}
        </div>
      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Hasil ini merupakan estimasi simulasi, bukan penawaran kredit. Belum termasuk biaya
        administrasi, provisi, asuransi, dan biaya lainnya. Untuk bunga floating, hasil menggunakan
        asumsi bunga yang dimasukkan pengguna.
      </p>

      {confirmDeleteOpen && selectedSimulation && (
        <Dialog
          open
          onOpenChange={(open) =>
            !open && !deleteCreditSimulation.isPending && setConfirmDeleteOpen(false)
          }
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Hapus Simulasi Kredit</DialogTitle>
              <DialogDescription>
                Anda yakin ingin menghapus simulasi{" "}
                <span className="font-semibold text-foreground">{selectedSimulation.name}</span>{" "}
                beserta seluruh periode bunga dan jadwal angsurannya? Tindakan ini tidak dapat
                dibatalkan.
              </DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={deleteCreditSimulation.isPending}
                onClick={() => void handleConfirmDeleteSimulation()}
                className="inline-flex flex-1 items-center justify-center rounded-xl bg-destructive px-5 py-2.5 text-sm font-semibold text-destructive-foreground transition hover:bg-destructive/90 disabled:opacity-50"
              >
                {deleteCreditSimulation.isPending ? "Menghapus..." : "Ya, hapus simulasi"}
              </button>
              <DialogClose asChild>
                <button
                  type="button"
                  disabled={deleteCreditSimulation.isPending}
                  className={secondaryBtnCls}
                >
                  Batal
                </button>
              </DialogClose>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {payingInstallment && (
        <Dialog
          open
          onOpenChange={(open) =>
            !open && !payCreditInstallment.isPending && setPayingInstallment(null)
          }
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Konfirmasi Pembayaran Angsuran</DialogTitle>
              <DialogDescription>
                Bayar angsuran bulan ke-{payingInstallment.installment_number} sebesar{" "}
                <span className="font-semibold text-foreground">
                  {money(Number(payingInstallment.installment_amount))}
                </span>
                ? Transaksi pengeluaran akan dicatat secara otomatis.
              </DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={payCreditInstallment.isPending}
                onClick={() => void handleConfirmPayInstallment()}
                className={`${btnCls} flex-1`}
              >
                {payCreditInstallment.isPending ? "Memproses..." : "Ya, bayar sekarang"}
              </button>
              <DialogClose asChild>
                <button
                  type="button"
                  disabled={payCreditInstallment.isPending}
                  className={secondaryBtnCls}
                >
                  Batal
                </button>
              </DialogClose>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </AppShell>
  );
}
