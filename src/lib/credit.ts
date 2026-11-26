import { isValidDateISO } from "./finance";

export type CreditType = "KENDARAAN" | "RUMAH" | "PRIBADI" | "LAINNYA";
export type CreditMethod = "FLAT" | "ANNUITY" | "EFFECTIVE";
export type CreditRateType = "FIXED" | "FLOATING";

export const VALID_CREDIT_TYPES: readonly CreditType[] = [
  "KENDARAAN",
  "RUMAH",
  "PRIBADI",
  "LAINNYA",
];
export const VALID_CREDIT_METHODS: readonly CreditMethod[] = ["FLAT", "ANNUITY", "EFFECTIVE"];
export const VALID_CREDIT_RATE_TYPES: readonly CreditRateType[] = ["FIXED", "FLOATING"];

export const CREDIT_MIN_TENOR_MONTHS = 1;
export const CREDIT_MAX_TENOR_MONTHS = 600;
export const CREDIT_MIN_ANNUAL_RATE = 0;
export const CREDIT_MAX_ANNUAL_RATE = 100;

export type CreditRatePeriodInput = {
  period_order: number;
  period_type: CreditRateType;
  duration_months: number;
  annual_rate: number;
};

export type CreditInstallmentInput = {
  installment_number: number;
  due_date: string;
  principal_amount: number;
  interest_amount: number;
  installment_amount: number;
};

export type CreditScheduleRow = {
  month: number;
  rate: number;
  principal: number;
  interest: number;
  payment: number;
  balance: number;
};

export type CreditSimulationInput = {
  name: string;
  credit_type: CreditType;
  asset_price: number;
  down_payment: number;
  principal_amount: number;
  tenor_months: number;
  calculation_method: CreditMethod;
  start_date: string;
  periods: CreditRatePeriodInput[];
  installments: CreditInstallmentInput[];
};

export type CreditInstallmentLike = {
  status?: string | null;
  transaction_id?: string | null;
};

/**
 * Add whole calendar months to an ISO YYYY-MM-DD date without day-of-month rollover bugs.
 * Examples:
 * - addMonthsSafeISO("2026-01-31", 1) -> "2026-02-28"
 * - addMonthsSafeISO("2028-01-31", 1) -> "2028-02-29" (leap year)
 */
export function addMonthsSafeISO(startDateISO: string, monthsToAdd: number): string {
  if (!isValidDateISO(startDateISO)) {
    throw new Error("Tanggal mulai kredit tidak valid.");
  }
  if (!Number.isInteger(monthsToAdd) || monthsToAdd < 0) {
    throw new Error("Jumlah bulan penambahan tanggal jatuh tempo tidak valid.");
  }

  const parts = startDateISO.split("-").map(Number);
  const year = parts[0]!;
  const month = parts[1]!; // 1..12
  const day = parts[2]!;

  const totalMonths = year * 12 + (month - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12; // 0..11
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0),
  ).getUTCDate();
  const targetDay = Math.min(day, lastDayOfTargetMonth);

  return [
    String(targetYear).padStart(4, "0"),
    String(targetMonthIndex + 1).padStart(2, "0"),
    String(targetDay).padStart(2, "0"),
  ].join("-");
}

/**
 * Calculate installment schedule for FLAT, ANNUITY, and EFFECTIVE credit methods
 * across FIXED/FLOATING rate periods.
 */
export function calculateSchedule(
  principal: number,
  method: CreditMethod,
  periods: Array<{
    period_type: CreditRateType;
    duration_months: number;
    annual_rate: number;
  }>,
  tenor: number,
): CreditScheduleRow[] {
  if (
    !Number.isFinite(principal) ||
    principal <= 0 ||
    !Number.isInteger(tenor) ||
    tenor < CREDIT_MIN_TENOR_MONTHS ||
    tenor > CREDIT_MAX_TENOR_MONTHS ||
    periods.length === 0
  ) {
    return [];
  }

  const schedule: CreditScheduleRow[] = [];
  let balance = principal;
  let month = 0;

  for (const period of periods) {
    if (month >= tenor || balance <= 0) break;
    if (
      !Number.isInteger(period.duration_months) ||
      period.duration_months < 1 ||
      !Number.isFinite(period.annual_rate) ||
      period.annual_rate < CREDIT_MIN_ANNUAL_RATE ||
      period.annual_rate > CREDIT_MAX_ANNUAL_RATE
    ) {
      return [];
    }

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
        principalPart = remaining === 1 ? balance : principal / tenor;
        interest = principal * monthlyRate;
        payment = principalPart + interest;
      } else if (method === "ANNUITY") {
        payment =
          monthlyRate === 0
            ? balance / remaining
            : (balance * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -remaining));

        interest = balance * monthlyRate;
        principalPart = remaining === 1 ? balance : payment - interest;
      } else {
        principalPart = remaining === 1 ? balance : principal / tenor;
        interest = balance * monthlyRate;
        payment = principalPart + interest;
      }

      principalPart = Math.min(principalPart, balance);
      payment = principalPart + interest;
      balance = remaining === 1 ? 0 : Math.max(0, balance - principalPart);

      if (
        !Number.isFinite(principalPart) ||
        !Number.isFinite(interest) ||
        !Number.isFinite(payment) ||
        !Number.isFinite(balance)
      ) {
        return [];
      }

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

/** Build installment records with safe calendar due dates from a calculated schedule. */
export function buildCreditInstallments(
  startDateISO: string,
  schedule: CreditScheduleRow[],
): CreditInstallmentInput[] {
  return schedule.map((row) => ({
    installment_number: row.month,
    due_date: addMonthsSafeISO(startDateISO, row.month),
    principal_amount: row.principal,
    interest_amount: row.interest,
    installment_amount: row.payment,
  }));
}

/** Returns true if any installment is PAID or linked to a payment transaction. */
export function hasPaidInstallments(
  installments: ReadonlyArray<CreditInstallmentLike> | null | undefined,
): boolean {
  if (!installments || installments.length === 0) return false;
  return installments.some(
    (item) =>
      String(item.status ?? "").toUpperCase() === "PAID" ||
      (item.transaction_id !== null &&
        item.transaction_id !== undefined &&
        String(item.transaction_id).trim() !== ""),
  );
}

/** Validate simulation inputs. When `metadataOnly` is true, validates only name and credit_type. */
export function validateCreditSimulationInput(
  input: CreditSimulationInput,
  options?: { metadataOnly?: boolean },
): void {
  if (!input.name || input.name.trim().length === 0) {
    throw new Error("Nama simulasi wajib diisi.");
  }

  if (!VALID_CREDIT_TYPES.includes(input.credit_type)) {
    throw new Error("Jenis kredit tidak valid.");
  }

  if (options?.metadataOnly) {
    return;
  }

  if (!Number.isFinite(input.asset_price) || input.asset_price <= 0) {
    throw new Error("Harga aset harus lebih dari 0.");
  }

  if (!Number.isFinite(input.down_payment) || input.down_payment < 0) {
    throw new Error("Uang muka (DP) tidak boleh negatif.");
  }

  if (input.down_payment >= input.asset_price) {
    throw new Error("Uang muka (DP) harus lebih kecil dari harga aset.");
  }

  const expectedPrincipal = input.asset_price - input.down_payment;
  if (
    !Number.isFinite(input.principal_amount) ||
    input.principal_amount <= 0 ||
    Math.abs(input.principal_amount - expectedPrincipal) > 0.01
  ) {
    throw new Error("Pokok pinjaman harus sama dengan harga aset dikurangi uang muka.");
  }

  if (
    !Number.isInteger(input.tenor_months) ||
    input.tenor_months < CREDIT_MIN_TENOR_MONTHS ||
    input.tenor_months > CREDIT_MAX_TENOR_MONTHS
  ) {
    throw new Error(
      `Tenor kredit harus antara ${CREDIT_MIN_TENOR_MONTHS} sampai ${CREDIT_MAX_TENOR_MONTHS} bulan.`,
    );
  }

  if (!VALID_CREDIT_METHODS.includes(input.calculation_method)) {
    throw new Error("Metode perhitungan kredit tidak valid.");
  }

  if (!input.start_date || !isValidDateISO(input.start_date)) {
    throw new Error("Tanggal mulai kredit tidak valid.");
  }

  if (!Array.isArray(input.periods) || input.periods.length === 0) {
    throw new Error("Minimal satu periode bunga harus diisi.");
  }

  let totalDuration = 0;
  for (let i = 0; i < input.periods.length; i += 1) {
    const p = input.periods[i]!;
    if (!VALID_CREDIT_RATE_TYPES.includes(p.period_type)) {
      throw new Error(`Jenis bunga pada periode ${i + 1} tidak valid.`);
    }
    if (!Number.isInteger(p.duration_months) || p.duration_months < 1) {
      throw new Error(`Durasi pada periode ${i + 1} minimal 1 bulan.`);
    }
    if (
      !Number.isFinite(p.annual_rate) ||
      p.annual_rate < CREDIT_MIN_ANNUAL_RATE ||
      p.annual_rate > CREDIT_MAX_ANNUAL_RATE
    ) {
      throw new Error(
        `Bunga per tahun pada periode ${i + 1} harus antara ${CREDIT_MIN_ANNUAL_RATE}% sampai ${CREDIT_MAX_ANNUAL_RATE}%.`,
      );
    }
    totalDuration += p.duration_months;
  }

  if (totalDuration !== input.tenor_months) {
    throw new Error(
      `Total durasi periode bunga (${totalDuration} bulan) harus sama persis dengan tenor kredit (${input.tenor_months} bulan).`,
    );
  }

  if (!Array.isArray(input.installments) || input.installments.length !== input.tenor_months) {
    throw new Error("Jumlah jadwal angsuran harus sama dengan tenor kredit.");
  }

  for (let i = 0; i < input.installments.length; i += 1) {
    const inst = input.installments[i]!;
    if (inst.installment_number !== i + 1) {
      throw new Error("Urutan nomor angsuran tidak valid.");
    }
    if (!isValidDateISO(inst.due_date)) {
      throw new Error(`Tanggal jatuh tempo angsuran ke-${inst.installment_number} tidak valid.`);
    }
    if (
      !Number.isFinite(inst.principal_amount) ||
      inst.principal_amount < 0 ||
      !Number.isFinite(inst.interest_amount) ||
      inst.interest_amount < 0 ||
      !Number.isFinite(inst.installment_amount) ||
      inst.installment_amount <= 0
    ) {
      throw new Error(`Nominal angsuran ke-${inst.installment_number} tidak valid.`);
    }
  }
}
