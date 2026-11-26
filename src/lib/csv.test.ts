import { describe, expect, it } from "vitest";
import { buildTransactionsCsv, escapeCsvCell } from "./csv";
import type { Transaction } from "./finance";

describe("CSV export utility", () => {
  it("escapes commas, quotes, newlines, and neutralizes spreadsheet formula injection", () => {
    expect(escapeCsvCell("Makan, siang")).toBe('"Makan, siang"');
    expect(escapeCsvCell('Beli "Kopi"')).toBe('"Beli ""Kopi"""');
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("+1+2")).toBe("'+1+2");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
  });

  it("builds UTF-8 BOM CSV with signed amounts, categories, and receipt status", () => {
    const txs: Transaction[] = [
      {
        id: "1",
        type: "pemasukan",
        amount: 5000000,
        categoryId: "c1",
        note: "Gaji bulanan",
        date: "2026-11-01",
        receiptPath: null,
      },
      {
        id: "2",
        type: "pengeluaran",
        amount: 75000,
        categoryId: "c2",
        note: "Makan, kopi",
        date: "2026-11-02",
        receiptPath: "u1/11111111-1111-4111-8111-111111111111.jpg",
      },
    ];
    const csv = buildTransactionsCsv(txs, (id) => (id === "c1" ? "Gaji" : "Makan"));
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Tanggal,Jenis,Kategori,Catatan,Nominal (IDR),Nota");
    expect(lines[1]).toBe("2026-11-01,Pemasukan,Gaji,Gaji bulanan,5000000,Tidak");
    expect(lines[2]).toBe('2026-11-02,Pengeluaran,Makan,"Makan, kopi",\'-75000,Ada');
  });
});
