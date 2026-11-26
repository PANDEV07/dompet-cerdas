import { formatRupiah, formatTanggal, todayISO } from "./finance";
import { normalizeWhatsAppPhone } from "./invoice";

export type DebtKind = "UTANG" | "PIUTANG";
export type DebtStatus = "BELUM_LUNAS" | "CICILAN" | "LUNAS";

export type DebtPayment = {
  id: string;
  debtId: string;
  amount: number;
  paymentDate: string;
  note: string;
  transactionId: string | null;
  createdAt: string;
};

export type DebtRecord = {
  id: string;
  kind: DebtKind;
  counterpartyName: string;
  counterpartyPhone: string;
  description: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  dueDate: string | null;
  status: DebtStatus;
  createdAt: string;
  payments: DebtPayment[];
};

export type DebtsSummary = {
  totalReceivableRemaining: number;
  totalPayableRemaining: number;
  activeReceivableCount: number;
  activePayableCount: number;
  overdueCount: number;
};

export function summarizeDebts(debts: DebtRecord[], today: string = todayISO()): DebtsSummary {
  let totalReceivableRemaining = 0;
  let totalPayableRemaining = 0;
  let activeReceivableCount = 0;
  let activePayableCount = 0;
  let overdueCount = 0;

  for (const d of debts) {
    if (d.status === "LUNAS" || d.remainingAmount <= 0) continue;
    if (d.kind === "PIUTANG") {
      totalReceivableRemaining += d.remainingAmount;
      activeReceivableCount += 1;
    } else {
      totalPayableRemaining += d.remainingAmount;
      activePayableCount += 1;
    }
    if (d.dueDate && d.dueDate < today) {
      overdueCount += 1;
    }
  }

  return {
    totalReceivableRemaining,
    totalPayableRemaining,
    activeReceivableCount,
    activePayableCount,
    overdueCount,
  };
}

export function buildDebtWhatsAppReminderUrl(debt: DebtRecord, senderName?: string): string {
  const phone = normalizeWhatsAppPhone(debt.counterpartyPhone);
  const dueText = debt.dueDate ? formatTanggal(debt.dueDate) : "secepatnya";
  const fromLabel = senderName?.trim() || "MyFinance";

  const lines =
    debt.kind === "PIUTANG"
      ? [
          `Halo ${debt.counterpartyName},`,
          `Sekadar mengingatkan catatan tagihan dari *${fromLabel}*:`,
          "",
          ...(debt.description ? [`Keterangan: ${debt.description}`] : []),
          `Total Awal: ${formatRupiah(debt.totalAmount)}`,
          ...(debt.paidAmount > 0 ? [`Sudah Dibayar: ${formatRupiah(debt.paidAmount)}`] : []),
          `*Sisa Tagihan: ${formatRupiah(debt.remainingAmount)}*`,
          `Jatuh Tempo: ${dueText}`,
          "",
          "Mohon konfirmasinya bila sudah melakukan pembayaran. Terima kasih.",
        ]
      : [
          `Halo ${debt.counterpartyName},`,
          `Konfirmasi catatan utang dari *${fromLabel}*:`,
          "",
          ...(debt.description ? [`Keterangan: ${debt.description}`] : []),
          `*Sisa Utang: ${formatRupiah(debt.remainingAmount)}* (dari ${formatRupiah(debt.totalAmount)})`,
          `Jatuh Tempo: ${dueText}`,
          "",
          "Terima kasih.",
        ];

  const text = encodeURIComponent(lines.join("\n"));
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}
