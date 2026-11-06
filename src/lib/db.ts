import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Category, Goal, Transaction, TxType } from "./finance";

// Values stored in the `type` columns. Change here if the database uses different ones.
export const DB_TYPE: Record<TxType, string> = {
  pemasukan: "PEMASUKAN",
  pengeluaran: "PENGELUARAN",
};
const toTxType = (v: string): TxType =>
  ["pemasukan", "income", "masuk"].includes(v.toLowerCase()) ? "pemasukan" : "pengeluaran";

async function uid() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error("Sesi berakhir, silakan masuk kembali.");
  return data.user.id;
}

export function useTransactions() {
  return useQuery({
    queryKey: ["transactions"],
    queryFn: async (): Promise<Transaction[]> => {
      const { data, error } = await supabase
        .from("transactions")
        .select("id,type,amount,category_id,description,transaction_date")
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map((r) => ({
        id: r.id,
        type: toTxType(r.type),
        amount: Number(r.amount),
        categoryId: r.category_id ?? "",
        note: r.description ?? "",
        date: r.transaction_date,
      }));
    },
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: async (): Promise<Category[]> => {
      const { data, error } = await supabase
        .from("categories")
        .select("id,name,type")
        .order("name");
      if (error) throw error;
      return data.map((c) => ({ id: c.id, name: c.name, type: toTxType(c.type) }));
    },
  });
}

export function useGoals() {
  return useQuery({
    queryKey: ["savings_goals"],
    queryFn: async (): Promise<Goal[]> => {
      const { data, error } = await supabase
        .from("savings_goals")
        .select("id,name,target_amount,target_date,status")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map((g) => ({
        id: g.id,
        name: g.name,
        target: Number(g.target_amount),
        saved: 0,
        deadline: g.target_date ?? undefined,
        status: g.status,
      }));
    },
  });
}

function useInvalidate(key: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: [key] });
}

export function useAddTransaction() {
  const done = useInvalidate("transactions");
  return useMutation({
    mutationFn: async (t: Omit<Transaction, "id">) => {
      const { error } = await supabase.from("transactions").insert({
        user_id: await uid(),
        type: DB_TYPE[t.type],
        amount: t.amount,
        category_id: t.categoryId || null,
        description: t.note || null,
        transaction_date: t.date,
      });
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useDeleteTransaction() {
  const done = useInvalidate("transactions");
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("transactions").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useAddGoal() {
  const done = useInvalidate("savings_goals");
  return useMutation({
    mutationFn: async (g: { name: string; target: number; deadline?: string | undefined }) => {
      const { error } = await supabase.from("savings_goals").insert({
        user_id: await uid(),
        name: g.name,
        target_amount: g.target,
        target_date: g.deadline ?? null,
      });
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useDeleteGoal() {
  const done = useInvalidate("savings_goals");
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("savings_goals").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useUpdateGoal() {
  const done = useInvalidate("savings_goals");
  return useMutation({
    mutationFn: async (g: {
      id: string;
      name?: string;
      target?: number;
      deadline?: string | null;
    }) => {
      const { error } = await supabase
        .from("savings_goals")
        .update({
          ...(g.name !== undefined ? { name: g.name } : {}),
          ...(g.target !== undefined ? { target_amount: g.target } : {}),
          ...(g.deadline !== undefined ? { target_date: g.deadline } : {}),
        })
        .eq("id", g.id)
        .eq("user_id", await uid());
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export type CreditType = "KENDARAAN" | "RUMAH" | "PRIBADI" | "LAINNYA";
export type CreditMethod = "FLAT" | "ANNUITY" | "EFFECTIVE";
export type CreditRateType = "FIXED" | "FLOATING";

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

export function useCreditSimulations() {
  return useQuery({
    queryKey: ["credit_simulations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("credit_simulations")
        .select(
          `
  *,
  credit_rate_periods (*),
  credit_installments (*)
`,
        )
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data;
    },
  });
}

export function useAddCreditSimulation() {
  const done = useInvalidate("credit_simulations");

  return useMutation({
    mutationFn: async (input: CreditSimulationInput) => {
      const userId = await uid();

      // 1. Simpan simulasi kredit
      const { data, error } = await supabase
        .from("credit_simulations")
        .insert({
          user_id: userId,
          name: input.name,
          credit_type: input.credit_type,
          asset_price: input.asset_price,
          down_payment: input.down_payment,
          principal_amount: input.principal_amount,
          tenor_months: input.tenor_months,
          calculation_method: input.calculation_method,
          start_date: input.start_date,
        })
        .select("id")
        .single();

      if (error) throw error;

      // 2. Simpan periode bunga
      const { error: periodError } = await supabase.from("credit_rate_periods").insert(
        input.periods.map((period) => ({
          ...period,
          simulation_id: data.id,
          user_id: userId,
        })),
      );

      if (periodError) {
        await supabase.from("credit_simulations").delete().eq("id", data.id);
        throw periodError;
      }

      // 3. Simpan jadwal angsuran
      const { error: installmentError } = await supabase.from("credit_installments").insert(
        input.installments.map((installment) => ({
          ...installment,
          simulation_id: data.id,
          user_id: userId,
          status: "PENDING",
        })),
      );

      if (installmentError) {
        await supabase.from("credit_simulations").delete().eq("id", data.id);
        throw installmentError;
      }

      return data;
    },
    onSuccess: done,
  });
}

export function useDeleteCreditSimulation() {
  const done = useInvalidate("credit_simulations");

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("credit_simulations").delete().eq("id", id);

      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function usePayCreditInstallment() {
  const done = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      installmentId: string;
      paymentDate?: string;
      paymentMethod?: string;
    }) => {
      const { data, error } = await supabase.rpc("pay_credit_installment", {
        p_installment_id: input.installmentId,
        p_payment_date: input.paymentDate ?? new Date().toISOString().slice(0, 10),
        p_payment_method: input.paymentMethod ?? "TRANSFER",
      });

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      done.invalidateQueries({ queryKey: ["credit_installments"] });
      done.invalidateQueries({ queryKey: ["credit_simulations"] });
      done.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useCreditInstallments() {
  return useQuery({
    queryKey: ["credit_installments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("credit_installments")
        .select("*")
        .order("due_date", { ascending: true });

      if (error) throw error;
      return data;
    },
  });
}
