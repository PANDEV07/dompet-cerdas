import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, renderHook, act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import {
  addMonthsSafeISO,
  buildCreditInstallments,
  calculateSchedule,
  hasPaidInstallments,
  validateCreditSimulationInput,
  type CreditSimulationInput,
} from "./credit";

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: unknown) => opts,
  Link: ({
    children,
    to,
    activeProps: _activeProps,
    ...props
  }: {
    children?: React.ReactNode;
    to?: string;
    activeProps?: unknown;
    [k: string]: unknown;
  }) => React.createElement("a", { href: to, ...props }, children),
  useNavigate: () => vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

const mockRpc = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(),
    rpc: (...args: unknown[]) => mockRpc(...args),
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-a" } }, error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  },
}));

import { supabase } from "@/integrations/supabase/client";
import {
  useAddCreditSimulation,
  useDeleteCreditSimulation,
  usePayCreditInstallment,
  useUpdateCreditSimulation,
} from "./db";
import { Kredit } from "@/routes/_authenticated/kredit";

function createTestWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return {
    queryClient: qc,
    Wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    ),
  };
}

function makeValidSimulationInput(
  overrides?: Partial<CreditSimulationInput>,
): CreditSimulationInput {
  const periods = overrides?.periods ?? [
    { period_order: 1, period_type: "FIXED" as const, duration_months: 6, annual_rate: 12 },
  ];
  const assetPrice = overrides?.asset_price ?? 12000000;
  const downPayment = overrides?.down_payment ?? 2000000;
  const principal = overrides?.principal_amount ?? assetPrice - downPayment;
  const tenor = overrides?.tenor_months ?? 6;
  const method = overrides?.calculation_method ?? "FLAT";
  const startDate = overrides?.start_date ?? "2026-01-31";
  const schedule = calculateSchedule(principal, method, periods, tenor);

  return {
    name: "Kredit Motor",
    credit_type: "KENDARAAN",
    asset_price: assetPrice,
    down_payment: downPayment,
    principal_amount: principal,
    tenor_months: tenor,
    calculation_method: method,
    start_date: startDate,
    periods,
    installments: overrides?.installments ?? buildCreditInstallments(startDate, schedule),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { user: { id: "user-a" } },
    error: null,
  });
});

describe("Credit schedule calculation, safe date math, and validation (credit.ts)", () => {
  it("calculates FLAT, ANNUITY, and EFFECTIVE schedules with final balance 0", () => {
    const periods = [{ period_type: "FIXED" as const, duration_months: 12, annual_rate: 12 }];

    const flat = calculateSchedule(12000000, "FLAT", periods, 12);
    expect(flat).toHaveLength(12);
    expect(flat[0]!.principal).toBeCloseTo(1000000, 2);
    expect(flat[0]!.interest).toBeCloseTo(120000, 2);
    expect(flat[11]!.balance).toBe(0);

    const annuity = calculateSchedule(12000000, "ANNUITY", periods, 12);
    expect(annuity).toHaveLength(12);
    expect(annuity[0]!.payment).toBeCloseTo(annuity[5]!.payment, 2);
    expect(annuity[11]!.balance).toBe(0);

    const effective = calculateSchedule(12000000, "EFFECTIVE", periods, 12);
    expect(effective).toHaveLength(12);
    expect(effective[0]!.interest).toBeGreaterThan(effective[11]!.interest);
    expect(effective[11]!.balance).toBe(0);
  });

  it("handles 0% interest and multi-period FIXED + FLOATING cleanly", () => {
    const zeroRate = calculateSchedule(
      6000000,
      "ANNUITY",
      [{ period_type: "FIXED", duration_months: 6, annual_rate: 0 }],
      6,
    );
    expect(zeroRate).toHaveLength(6);
    expect(zeroRate.every((r) => r.interest === 0)).toBe(true);
    expect(zeroRate[0]!.payment).toBeCloseTo(1000000, 2);
    expect(zeroRate[5]!.balance).toBe(0);

    const mixed = calculateSchedule(
      12000000,
      "ANNUITY",
      [
        { period_type: "FIXED", duration_months: 6, annual_rate: 6 },
        { period_type: "FLOATING", duration_months: 6, annual_rate: 12 },
      ],
      12,
    );
    expect(mixed).toHaveLength(12);
    expect(mixed[0]!.rate).toBe(6);
    expect(mixed[6]!.rate).toBe(12);
    expect(mixed[11]!.balance).toBe(0);
  });

  it("handles day 31, February, and leap year without month rollover bugs", () => {
    expect(addMonthsSafeISO("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsSafeISO("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsSafeISO("2026-01-31", 3)).toBe("2026-04-30");
    expect(addMonthsSafeISO("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsSafeISO("2028-02-29", 12)).toBe("2029-02-28");
  });

  it("rejects invalid inputs including duration mismatch with tenor", () => {
    expect(() => validateCreditSimulationInput(makeValidSimulationInput({ name: "   " }))).toThrow(
      "Nama simulasi wajib diisi.",
    );
    expect(() =>
      validateCreditSimulationInput(makeValidSimulationInput({ asset_price: 0 })),
    ).toThrow("Harga aset harus lebih dari 0.");
    expect(() =>
      validateCreditSimulationInput(
        makeValidSimulationInput({ asset_price: 1000000, down_payment: -1 }),
      ),
    ).toThrow("Uang muka (DP) tidak boleh negatif.");
    expect(() =>
      validateCreditSimulationInput(
        makeValidSimulationInput({ asset_price: 1000000, down_payment: 1000000 }),
      ),
    ).toThrow("Uang muka (DP) harus lebih kecil dari harga aset.");
    expect(() =>
      validateCreditSimulationInput(makeValidSimulationInput({ tenor_months: 601 })),
    ).toThrow("Tenor kredit harus antara 1 sampai 600 bulan.");
    expect(() =>
      validateCreditSimulationInput(
        makeValidSimulationInput({
          periods: [
            { period_order: 1, period_type: "FIXED", duration_months: 6, annual_rate: 101 },
          ],
        }),
      ),
    ).toThrow("Bunga per tahun pada periode 1 harus antara 0% sampai 100%.");
    expect(() =>
      validateCreditSimulationInput(makeValidSimulationInput({ start_date: "2026-02-30" })),
    ).toThrow("Tanggal mulai kredit tidak valid.");
    expect(() =>
      validateCreditSimulationInput(
        makeValidSimulationInput({
          tenor_months: 12,
          periods: [{ period_order: 1, period_type: "FIXED", duration_months: 6, annual_rate: 10 }],
        }),
      ),
    ).toThrow(
      "Total durasi periode bunga (6 bulan) harus sama persis dengan tenor kredit (12 bulan).",
    );
  });

  it("detects PAID installments via status or transaction_id", () => {
    expect(hasPaidInstallments([{ status: "PENDING", transaction_id: null }])).toBe(false);
    expect(hasPaidInstallments([{ status: "PAID", transaction_id: null }])).toBe(true);
    expect(hasPaidInstallments([{ status: "PENDING", transaction_id: "tx-1" }])).toBe(true);
  });
});

describe("Credit simulation RPC hooks (Create, Update, Delete, Pay)", () => {
  it("useAddCreditSimulation calls create_credit_simulation RPC once and invalidates both caches", async () => {
    mockRpc.mockResolvedValue({ data: "sim-new-1", error: null });
    const { queryClient, Wrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useAddCreditSimulation(), { wrapper: Wrapper });

    const input = makeValidSimulationInput();
    await act(async () => {
      const created = await result.current.mutateAsync(input);
      expect(created).toEqual({ id: "sim-new-1" });
    });

    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith(
      "create_credit_simulation",
      expect.objectContaining({
        p_name: "Kredit Motor",
        p_tenor_months: 6,
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_simulations"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_installments"] });
  });

  it("propagates RPC failure without invalidating caches", async () => {
    mockRpc.mockResolvedValue({ data: null, error: new Error("RPC gagal") });
    const { queryClient, Wrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useAddCreditSimulation(), { wrapper: Wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync(makeValidSimulationInput())).rejects.toThrow(
        "RPC gagal",
      );
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("useUpdateCreditSimulation sends metadata-only payload when PAID and full payload when unpaid, invalidating both caches", async () => {
    mockRpc.mockResolvedValue({ data: "sim-1", error: null });
    const { queryClient, Wrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useUpdateCreditSimulation(), { wrapper: Wrapper });

    const input = makeValidSimulationInput({ name: "  Nama Baru  ", credit_type: "RUMAH" });

    // Metadata-only mode (PAID simulation)
    await act(async () => {
      await result.current.mutateAsync({ id: "sim-1", metadataOnly: true, input });
    });
    expect(mockRpc).toHaveBeenLastCalledWith("update_credit_simulation", {
      p_simulation_id: "sim-1",
      p_name: "Nama Baru",
      p_credit_type: "RUMAH",
    });

    // Full update mode (unpaid simulation)
    await act(async () => {
      await result.current.mutateAsync({ id: "sim-1", metadataOnly: false, input });
    });
    expect(mockRpc).toHaveBeenLastCalledWith(
      "update_credit_simulation",
      expect.objectContaining({
        p_simulation_id: "sim-1",
        p_name: "Nama Baru",
        p_tenor_months: 6,
      }),
    );

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_simulations"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_installments"] });
  });

  it("useDeleteCreditSimulation blocks PAID simulations, deletes unpaid simulations via RPC, and invalidates both caches", async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });
    const { queryClient, Wrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useDeleteCreditSimulation(), { wrapper: Wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ id: "sim-paid", hasPaid: true })).rejects.toThrow(
        "Simulasi kredit tidak dapat dihapus karena sudah memiliki cicilan yang dibayar (PAID).",
      );
    });
    expect(mockRpc).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.mutateAsync({ id: "sim-unpaid", hasPaid: false });
    });
    expect(mockRpc).toHaveBeenCalledWith("delete_credit_simulation", {
      p_simulation_id: "sim-unpaid",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_simulations"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_installments"] });
  });

  it("usePayCreditInstallment continues calling pay_credit_installment normally", async () => {
    mockRpc.mockResolvedValue({ data: "tx-pay-1", error: null });
    const { queryClient, Wrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => usePayCreditInstallment(), { wrapper: Wrapper });

    await act(async () => {
      const txId = await result.current.mutateAsync({ installmentId: "inst-1" });
      expect(txId).toBe("tx-pay-1");
    });

    expect(mockRpc).toHaveBeenCalledWith(
      "pay_credit_installment",
      expect.objectContaining({ p_installment_id: "inst-1" }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_installments"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_simulations"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });
});

describe("Kredit page UI (Edit vs Create, PAID protection, Save as Copy, double-click guard)", () => {
  const unpaidSim = {
    id: "sim-unpaid",
    user_id: "user-a",
    name: "Kredit Motor Baru",
    credit_type: "KENDARAAN",
    asset_price: 12000000,
    down_payment: 2000000,
    principal_amount: 10000000,
    tenor_months: 2,
    calculation_method: "FLAT",
    start_date: "2026-01-31",
    created_at: "2026-01-01T00:00:00Z",
    credit_rate_periods: [
      { id: "p-1", period_order: 1, period_type: "FIXED", duration_months: 2, annual_rate: 12 },
    ],
    credit_installments: [
      {
        id: "i-2",
        installment_number: 2,
        due_date: "2026-03-31",
        principal_amount: 5000000,
        interest_amount: 100000,
        installment_amount: 5100000,
        status: "PENDING",
        transaction_id: null,
      },
      {
        id: "i-1",
        installment_number: 1,
        due_date: "2026-02-28",
        principal_amount: 5000000,
        interest_amount: 100000,
        installment_amount: 5100000,
        status: "PENDING",
        transaction_id: null,
      },
    ],
  };

  const paidSim = {
    ...unpaidSim,
    id: "sim-paid",
    name: "KPR Rumah",
    credit_type: "RUMAH",
    credit_installments: [
      {
        ...unpaidSim.credit_installments[1]!,
        id: "ip-1",
        status: "PAID",
        transaction_id: "tx-paid-1",
      },
      {
        ...unpaidSim.credit_installments[0]!,
        id: "ip-2",
        status: "PENDING",
        transaction_id: null,
      },
    ],
  };

  function setupSimulationsMock(simulations = [unpaidSim, paidSim]) {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "credit_simulations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: simulations, error: null }),
        };
      }
      return {};
    });
  }

  it("editing an existing simulation calls Update (not Create), allows intentional Save as New, and prevents rapid double-click", async () => {
    let resolveCreate!: (v: { data: string; error: null }) => void;
    mockRpc.mockImplementation((fnName: string) => {
      if (fnName === "update_credit_simulation") {
        return Promise.resolve({ data: "sim-unpaid", error: null });
      }
      if (fnName === "create_credit_simulation") {
        return new Promise<{ data: string; error: null }>((resolve) => {
          resolveCreate = resolve;
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    setupSimulationsMock();
    const { Wrapper } = createTestWrapper();
    render(
      <Wrapper>
        <Kredit />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Kredit Motor Baru")).toBeTruthy();
    });

    // Click saved simulation -> enters Edit mode
    fireEvent.click(screen.getByText("Kredit Motor Baru"));
    expect(screen.getByText("Mode Edit")).toBeTruthy();

    // Update calls update_credit_simulation (NOT create_credit_simulation)
    fireEvent.change(screen.getByLabelText("Nama simulasi"), {
      target: { value: "Kredit Motor Revisi" },
    });
    fireEvent.click(screen.getByRole("button", { name: /simpan perubahan/i }));

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith(
        "update_credit_simulation",
        expect.objectContaining({
          p_simulation_id: "sim-unpaid",
          p_name: "Kredit Motor Revisi",
        }),
      );
    });

    // Explicit "Simpan sebagai Simulasi Baru" with identical parameters calls create_credit_simulation ONCE even on rapid double-click
    const saveAsNewBtn = screen.getByRole("button", { name: /simpan sebagai simulasi baru/i });
    act(() => {
      fireEvent.click(saveAsNewBtn);
      fireEvent.click(saveAsNewBtn);
    });

    await waitFor(() => {
      const createCalls = mockRpc.mock.calls.filter((c) => c[0] === "create_credit_simulation");
      expect(createCalls).toHaveLength(1);
    });

    await act(async () => {
      resolveCreate({ data: "sim-copy-2", error: null });
    });
    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith("Simulasi baru berhasil dibuat dari salinan!");
    });
  });

  it("locks financial fields & delete button for PAID simulation while allowing name/credit_type update", async () => {
    mockRpc.mockResolvedValue({ data: "sim-paid", error: null });
    setupSimulationsMock();
    const { Wrapper } = createTestWrapper();
    render(
      <Wrapper>
        <Kredit />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("KPR Rumah")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("KPR Rumah"));

    expect(screen.getByRole("status").textContent).toContain("PAID");
    expect(screen.getByLabelText("Harga barang")).toBeDisabled();
    expect(screen.getByLabelText("Tenor bulan")).toBeDisabled();
    expect(screen.getByRole("button", { name: /hapus simulasi/i })).toBeDisabled();

    // Name & credit type remain editable
    expect(screen.getByLabelText("Nama simulasi")).not.toBeDisabled();
    expect(screen.getByLabelText("Jenis kredit")).not.toBeDisabled();

    fireEvent.change(screen.getByLabelText("Nama simulasi"), {
      target: { value: "KPR Rumah Utama" },
    });
    fireEvent.click(screen.getByRole("button", { name: /simpan perubahan/i }));

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("update_credit_simulation", {
        p_simulation_id: "sim-paid",
        p_name: "KPR Rumah Utama",
        p_credit_type: "RUMAH",
      });
    });
  });

  it("deletes unpaid simulation via confirmation dialog", async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });
    setupSimulationsMock();
    const { Wrapper } = createTestWrapper();
    render(
      <Wrapper>
        <Kredit />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Kredit Motor Baru")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Kredit Motor Baru"));
    fireEvent.click(screen.getByRole("button", { name: /hapus simulasi/i }));
    expect(screen.getByText("Hapus Simulasi Kredit")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /ya, hapus simulasi/i }));
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("delete_credit_simulation", {
        p_simulation_id: "sim-unpaid",
      });
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("Simulasi kredit berhasil dihapus.");
  });
});
