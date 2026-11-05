import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Category, Goal, Transaction, TxType } from "./finance";

// Values stored in the `type` columns. Change here if the database uses different ones.
export const DB_TYPE: Record<TxType, string> = { pemasukan: "PEMASUKAN", pengeluaran: "PENGELUARAN" };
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
      const { data, error } = await supabase.from("categories").select("id,name,type").order("name");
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
