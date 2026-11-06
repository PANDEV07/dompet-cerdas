
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Calculator, Plus, Trash2 } from "lucide-react";
import { AppShell, Card, inputCls, btnCls } from "@/components/AppShell";
import {
  CreditType,
  useAddCreditSimulation,
  useCreditInstallments,
  useCreditSimulations,
  usePayCreditInstallment,
} from "@/lib/db";

type CreditMethod = "FLAT" | "ANNUITY" | "EFFECTIVE";
type Period = {
  period_type: "FIXED" | "FLOATING";
  duration_months: number;
  annual_rate: number;
};

type Installment = {
  month: number;
  rate: number;
  principal: number;
  interest: number;
  payment: number;
  balance: number;
};

const money = (value: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);

// TEMPEL DUA FUNGSI BARU DI SINI

const formatNominalInput = (value: string) => {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  return new Intl.NumberFormat("id-ID").format(Number(digits));
};

const parseNominalInput = (value: string) => {
  return Number(value.replace(/\D/g, "")) || 0;
};

function calculateSchedule(
  principal: number,
  method: CreditMethod,
  periods: Period[],
  tenor: number,
): Installment[] {
  const schedule: Installment[] = [];
  let balance = principal;
  let month = 0;

  for (const period of periods) {
    if (month >= tenor || balance <= 0) break;

    const duration = Math.min(period.duration_months, tenor - month);
    const monthlyRate = period.annual_rate / 1200;

    for (let i = 0; i < duration; i++) {
      if (balance <= 0) break;

      month++;

      let principalPart = 0;
      let interest = 0;
      let payment = 0;

      const remaining = tenor - month + 1;

      if (method === "FLAT") {
        principalPart = principal / tenor;
        interest = principal * monthlyRate;
        payment = principalPart + interest;
      } else if (method === "ANNUITY") {
        payment =
          monthlyRate === 0
            ? balance / remaining
            : balance *
              monthlyRate /
              (1 - Math.pow(1 + monthlyRate, -remaining));

        interest = balance * monthlyRate;
        principalPart = payment - interest;
      } else {
        principalPart = principal / tenor;
        interest = balance * monthlyRate;
        payment = principalPart + interest;
      }

      principalPart = Math.min(principalPart, balance);
      payment = principalPart + interest;
      balance = Math.max(0, balance - principalPart);

      schedule.push({
        month,
        rate: period.annual_rate,
        principal: principalPart,
        interest,
        payment,
        balance,
      });
    }
  }

  return schedule;
}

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

function Kredit() {
  const addCreditSimulation = useAddCreditSimulation();
  const payCreditInstallment = usePayCreditInstallment();
  const {
    data: savedSimulations = [],
    isLoading: isLoadingSimulations,
    error: simulationsError,
  } = useCreditSimulations();
  const [name, setName] = useState("");
  const [creditType, setCreditType] = useState<CreditType>("KENDARAAN");
  const [assetPrice, setAssetPrice] = useState("");
  const [downPayment, setDownPayment] = useState("");
  const [tenor, setTenor] = useState("");
  const [method, setMethod] = useState<CreditMethod>("ANNUITY");
  const [startDate, setStartDate] = useState("");

  const [periods, setPeriods] = useState<Period[]>([]);
  const [savedInstallments, setSavedInstallments] = useState<any[]>([]);

  const handleLoadSimulation = (simulation: any) => {
  setSavedInstallments(simulation.credit_installments ?? []);
  setName(simulation.name);
  setCreditType(simulation.credit_type);
  setAssetPrice(String(simulation.asset_price));
  setDownPayment(String(simulation.down_payment));
  setTenor(String(simulation.tenor_months));
  setMethod(simulation.calculation_method);
  setStartDate(simulation.start_date);

  const savedPeriods = [...(simulation.credit_rate_periods ?? [])]
    .sort((a, b) => a.period_order - b.period_order)
    .map((period) => ({
      period_type: period.period_type,
      duration_months: period.duration_months,
      annual_rate: Number(period.annual_rate),
    }));

  setPeriods(savedPeriods);
};

const price = Math.max(0, parseNominalInput(assetPrice));
const dp = Math.max(0, parseNominalInput(downPayment));
  const principal = Math.max(0, price - dp);
  const months = Math.max(1, Number(tenor) || 1);

  const schedule = useMemo(
    () => calculateSchedule(principal, method, periods, months),
    [principal, method, periods, months],
  );

  const totalInterest = schedule.reduce(
    (sum, item) => sum + item.interest,
    0,
  );
  const totalPayment = schedule.reduce(
    (sum, item) => sum + item.payment,
    0,
  );

  const handleSaveSimulation = async () => {
  if (!name.trim()) {
    alert("Masukkan nama simulasi terlebih dahulu.");
    return;
  }

  if (!startDate || !schedule.length || !periods.length) {
    alert("Lengkapi tanggal mulai, periode bunga, dan tenor kredit.");
    return;
  }

  if (principal <= 0) {
    alert("Pokok pinjaman harus lebih dari nol.");
    return;
  }

  try {
    await addCreditSimulation.mutateAsync({
      name: name.trim(),
      credit_type: creditType,
      asset_price: price,
      down_payment: dp,
      principal_amount: principal,
      tenor_months: months,
      calculation_method: method,
      start_date: startDate,

      periods: periods.map((period, index) => ({
        ...period,
        period_order: index + 1,
      })),

      installments: schedule.map((row) => {
        const dueDate = new Date(`${startDate}T00:00:00`);
        dueDate.setMonth(dueDate.getMonth() + row.month);

        const formattedDate = [
          dueDate.getFullYear(),
          String(dueDate.getMonth() + 1).padStart(2, "0"),
          String(dueDate.getDate()).padStart(2, "0"),
        ].join("-");

        return {
          installment_number: row.month,
          due_date: formattedDate,
          principal_amount: row.principal,
          interest_amount: row.interest,
          installment_amount: row.payment,
        };
      }),
    });

    alert("Simulasi kredit berhasil disimpan!");
  } catch (error) {
    console.error(error);
    alert(
      error instanceof Error
        ? error.message
        : "Gagal menyimpan simulasi kredit.",
    );
  }
};

  const addPeriod = () => {
    setPeriods((old) => [
      ...old,
      {
        period_type: "FLOATING",
        duration_months: 12,
        annual_rate: 9,
      },
    ]);
  };

  const updatePeriod = (
    index: number,
    changes: Partial<Period>,
  ) => {
    setPeriods((old) =>
      old.map((period, i) =>
        i === index ? { ...period, ...changes } : period,
      ),
    );
  };

  return (
    <AppShell title="Simulasi Kredit">
      <Card className="mb-5">
  <div className="flex items-center justify-between mb-4">
    <h2 className="text-lg font-bold">Simulasi Kredit Tersimpan</h2>
    <span className="text-xs text-muted-foreground">
      {savedSimulations.length} simulasi
    </span>
  </div>

  {isLoadingSimulations ? (
    <p className="text-sm text-muted-foreground">
      Memuat simulasi...
    </p>
  ) : simulationsError ? (
    <p className="text-sm text-expense">
      Gagal memuat simulasi: {simulationsError.message}
    </p>
  ) : savedSimulations.length === 0 ? (
    <p className="text-sm text-muted-foreground">
      Belum ada simulasi kredit tersimpan.
    </p>
  ) : (
    <div className="space-y-3">
      {savedSimulations.map((simulation) => (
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
  className="flex items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer hover:bg-muted/50 transition"
>
          <div>
            <p className="font-semibold">{simulation.name}</p>
            <p className="text-sm text-muted-foreground">
              {simulation.credit_type} · {simulation.tenor_months} bulan
            </p>
            <p className="text-sm">
              Pokok pinjaman: {money(Number(simulation.principal_amount))}
            </p>
          </div>
        </div>
      ))}
    </div>
  )}
</Card>
      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <Card>
          <h2 className="mb-5 flex items-center gap-2 text-lg font-bold">
            <Calculator className="h-5 w-5 text-primary" />
            Informasi Kredit
          </h2>

          <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
            <div>
              <label className="mb-1 block text-sm font-medium">
                Nama simulasi
              </label>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Kredit Mobil"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Jenis kredit
              </label>
              <select
                className={inputCls}
                value={creditType}
                onChange={(e) => setCreditType(e.target.value as CreditType)}
              >
                <option value="KENDARAAN">Kendaraan</option>
                <option value="RUMAH">Rumah / KPR</option>
                <option value="PRIBADI">Pinjaman pribadi</option>
                <option value="LAINNYA">Lainnya</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Harga barang / jumlah pinjaman (Rp)
              </label>
                <input
                    className={inputCls}
                    type="text"
                    inputMode="numeric"
                    value={formatNominalInput(assetPrice)}
                    onChange={(e) => setAssetPrice(e.target.value.replace(/\D/g, ""))}
                    />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Uang muka / DP (Rp)
              </label>
              <input
                    className={inputCls}
                    type="text"
                    inputMode="numeric"
                    value={formatNominalInput(downPayment)}
                    onChange={(e) => setDownPayment(e.target.value.replace(/\D/g, ""))}
                    />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Tenor (bulan)
              </label>
              <input
                className={inputCls}
                type="number"
                min="1"
                max="600"
                value={tenor}
                onChange={(e) => setTenor(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Metode perhitungan
              </label>
              <select
                className={inputCls}
                value={method}
                onChange={(e) =>
                  setMethod(e.target.value as CreditMethod)
                }
              >
                <option value="FLAT">Flat</option>
                <option value="ANNUITY">Anuitas</option>
                <option value="EFFECTIVE">Efektif</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Tanggal mulai kredit
              </label>
              <input
                className={inputCls}
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
          </form>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-lg">Periode Bunga</h2>
              <button
                type="button"
                className={btnCls}
                onClick={addPeriod}
              >
                <Plus className="h-4 w-4" />
                Tambah
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {periods.map((period, index) => (
                <div
                  key={index}
                  className="rounded-xl border p-4 space-y-3"
                >
                  <div className="flex justify-between">
                    <strong className="text-sm">
                      Periode {index + 1}
                    </strong>
                    {periods.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPeriods((old) =>
                            old.filter((_, i) => i !== index),
                          )
                        }
                        className="text-destructive"
                        aria-label="Hapus periode"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <select
                    className={inputCls}
                    value={period.period_type}
                    onChange={(e) =>
                      updatePeriod(index, {
                        period_type: e.target.value as Period["period_type"],
                      })
                    }
                  >
                    <option value="FIXED">Fixed</option>
                    <option value="FLOATING">Floating</option>
                  </select>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs">
                        Durasi (bulan)
                      </label>
                      <input
                        className={inputCls}
                        type="number"
                        min="1"
                        value={period.duration_months}
                        onChange={(e) =>
                          updatePeriod(index, {
                            duration_months: Number(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs">
                        Bunga per tahun (%)
                      </label>
                      <input
                        className={inputCls}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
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

          <Card>
            <h2 className="font-bold text-lg">Ringkasan Simulasi</h2>
            <p className="mt-4 text-sm text-muted-foreground">
              Pokok pinjaman
            </p>
            <p className="text-xl font-bold">{money(principal)}</p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-primary-soft p-3">
                <p className="text-xs text-muted-foreground">
                  Total bunga
                </p>
                <p className="mt-1 font-bold">{money(totalInterest)}</p>
              </div>
              <div className="rounded-xl bg-primary-soft p-3">
                <p className="text-xs text-muted-foreground">
                  Total pembayaran
                </p>
                <p className="mt-1 font-bold">{money(totalPayment)}</p>
              </div>
            </div>

            <p className="mt-4 text-xs text-muted-foreground">
              Total durasi periode bunga:{" "}
              {periods.reduce(
                (sum, period) => sum + period.duration_months,
                0,
              )}{" "}
              bulan. Tenor kredit: {months} bulan.
            </p>
          </Card>
        </div>
      </div>

      <Card className="mt-5">
        <h2 className="mb-4 text-lg font-bold">Tabel Angsuran</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="p-3">Bulan</th>
                <th className="p-3">Bunga</th>
                <th className="p-3">Pokok</th>
                <th className="p-3">Bunga</th>
                <th className="p-3">Cicilan</th>
                <th className="p-3">Sisa pinjaman</th>
                <th className="p-3">Status</th>
                <th className="p-3">Aksi</th>
              </tr>
            </thead>
<tbody>
  {savedInstallments.map((installment) => (
    <tr key={installment.id} className="border-b">
      <td className="p-3">
        {installment.installment_number}
      </td>
      <td className="p-3">
        {new Date(installment.due_date).toLocaleDateString("id-ID")}
      </td>
      <td className="p-3">
        {money(Number(installment.principal_amount))}
      </td>
      <td className="p-3">
        {money(Number(installment.interest_amount))}
      </td>
      <td className="p-3 font-semibold">
        {money(Number(installment.installment_amount))}
      </td>
      <td className="p-3">
        {installment.status}
      </td>
      <td className="p-3">
        {installment.status === "PENDING" ? (
          <button
            type="button"
            onClick={async () => {
              if (!confirm("Bayar angsuran ini sekarang?")) return;

              try {
                await payCreditInstallment.mutateAsync({
                  installmentId: installment.id,
                });

                setSavedInstallments((previous) =>
                  previous.map((item) =>
                    item.id === installment.id
                      ? { ...item, status: "PAID" }
                      : item
                  )
                );

                alert("Angsuran berhasil dibayar!");
              } catch (error) {
                alert(
                  error instanceof Error
                    ? error.message
                    : "Gagal membayar angsuran."
                );
              }
            }}
            disabled={payCreditInstallment.isPending}
            className={btnCls}
          >
            Bayar
          </button>
        ) : (
          <span className="text-green-600 font-semibold">
            Lunas
          </span>
        )}
      </td>
    </tr>
  ))}
</tbody>
          </table>
        </div>

        {schedule.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Masukkan jumlah pinjaman untuk melihat angsuran.
          </p>
        )}
<div className="mt-6 flex justify-end">
  <button
    type="button"
    onClick={handleSaveSimulation}
    disabled={addCreditSimulation.isPending || schedule.length === 0}
    className={btnCls}
  >
    {addCreditSimulation.isPending
      ? "Menyimpan..."
      : "Simpan Simulasi"}
  </button>
</div>

      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Hasil ini merupakan estimasi simulasi, bukan penawaran kredit.
        Belum termasuk biaya administrasi, provisi, asuransi, dan biaya
        lainnya. Untuk bunga floating, hasil menggunakan asumsi bunga
        yang dimasukkan pengguna.
      </p>
    </AppShell>
  );
}
