import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PiggyBank, Trash2 } from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls } from "@/components/AppShell";
import { actions, formatRupiah, formatRupiahInput, formatTanggal, parseRupiahInput, useFinance } from "@/lib/finance";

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
  const { goals } = useFinance();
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
            actions.addGoal({ name: name.trim(), target: t, saved: 0, deadline: deadline || undefined });
            setName(""); setTarget(""); setDeadline("");
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama target, mis. Dana darurat" className={inputCls} />
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">Rp</span>
            <input inputMode="numeric" value={target} onChange={(e) => setTarget(formatRupiahInput(e.target.value))} placeholder="Target" className={`${inputCls} pl-11`} />
          </div>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputCls} aria-label="Tenggat" />
          <button className={btnCls}>Tambah</button>
        </form>
      </Card>

      {goals.length === 0 ? (
        <div className="mt-6"><Empty icon={PiggyBank} title="Belum ada target tabungan" text="Tetapkan target pertama Anda dan pantau kemajuannya di sini." /></div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {goals.map((g) => <GoalCard key={g.id} {...g} />)}
        </div>
      )}
    </AppShell>
  );
}

function GoalCard({ id, name, target, saved, deadline }: { id: string; name: string; target: number; saved: number; deadline?: string | undefined }) {
  const [add, setAdd] = useState("");
  const pct = Math.min(100, Math.round((saved / target) * 100));
  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="font-semibold">{name}</h3>
          {deadline && <p className="text-xs text-muted-foreground">Tenggat {formatTanggal(deadline)}</p>}
        </div>
        <button onClick={() => actions.removeGoal(id)} aria-label="Hapus" className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
      </div>
      <p className="mt-4 font-display text-xl font-bold">{formatRupiah(saved)}</p>
      <p className="text-xs text-muted-foreground">dari {formatRupiah(target)}</p>
      <div className="mt-3 h-2.5 rounded-full bg-muted"><div className="h-2.5 rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
      <p className="mt-1 text-right text-xs font-semibold text-primary">{pct}%</p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const n = parseRupiahInput(add);
          if (n) { actions.depositGoal(id, n); setAdd(""); }
        }}
      >
        <input inputMode="numeric" value={add} onChange={(e) => setAdd(formatRupiahInput(e.target.value))} placeholder="Tambah setoran" className={`${inputCls} py-2`} />
        <button className={`${btnCls} py-2`}>Setor</button>
      </form>
    </Card>
  );
}
