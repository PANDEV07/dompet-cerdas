import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PiggyBank, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppShell, Card, Empty, btnCls, inputCls } from "@/components/AppShell";
import { formatRupiah, formatRupiahInput, formatTanggal, parseRupiahInput, type Goal } from "@/lib/finance";
import { useAddGoal, useDeleteGoal, useGoals } from "@/lib/db";

export const Route = createFileRoute("/_authenticated/tabungan")({
  head: () => ({
    meta: [
      { title: "Target Tabungan — MyFinance" },
      { name: "description", content: "Tetapkan dan pantau target tabungan Anda." },
      { property: "og:title", content: "Target Tabungan — MyFinance" },
      { property: "og:description", content: "Tetapkan dan pantau target tabungan Anda." },
    ],
  }),
  component: Tabungan,
});

function Tabungan() {
  const { data: goals = [], isLoading, error } = useGoals();
  const add = useAddGoal();
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [deadline, setDeadline] = useState("");

  return (
    <AppShell title="Target Tabungan">
      <Card>
        <form
          className="grid gap-3 md:grid-cols-[1fr_1fr_auto_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            const t = parseRupiahInput(target);
            if (!name.trim() || !t) return;
            add.mutate(
              { name: name.trim(), target: t, deadline: deadline || undefined },
              {
                onSuccess: () => { toast.success("Target tersimpan"); setName(""); setTarget(""); setDeadline(""); },
                onError: (err) => toast.error("Gagal menyimpan: " + err.message),
              },
            );
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama target, mis. Dana darurat" className={inputCls} />
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">Rp</span>
            <input inputMode="numeric" value={target} onChange={(e) => setTarget(formatRupiahInput(e.target.value))} placeholder="Target" className={`${inputCls} pl-11`} />
          </div>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputCls} aria-label="Tanggal target" />
          <button disabled={add.isPending} className={btnCls}>Tambah</button>
        </form>
      </Card>

      {error ? (
        <p className="mt-6 rounded-xl bg-expense-soft p-4 text-sm text-expense">Gagal memuat data: {error.message}</p>
      ) : isLoading ? (
        <p className="mt-6 text-sm text-muted-foreground">Memuat data…</p>
      ) : goals.length === 0 ? (
        <div className="mt-6"><Empty icon={PiggyBank} title="Belum ada target tabungan" text="Tetapkan target pertama Anda dan pantau di sini." /></div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {goals.map((g) => <GoalCard key={g.id} goal={g} />)}
        </div>
      )}
    </AppShell>
  );
}

function GoalCard({ goal }: { goal: Goal }) {
  const del = useDeleteGoal();
  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="font-semibold">{goal.name}</h3>
          {goal.deadline && <p className="text-xs text-muted-foreground">Target {formatTanggal(goal.deadline)}</p>}
        </div>
        <button
          onClick={() => { if (confirm("Hapus target ini?")) del.mutate(goal.id, { onError: (e) => toast.error(e.message) }); }}
          aria-label="Hapus"
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Target dana</p>
      <p className="font-display text-xl font-bold">{formatRupiah(goal.target)}</p>
      {goal.status && (
        <span className="mt-3 inline-block rounded-full bg-primary-soft px-3 py-1 text-xs font-semibold text-primary-deep">{goal.status}</span>
      )}
    </Card>
  );
}
