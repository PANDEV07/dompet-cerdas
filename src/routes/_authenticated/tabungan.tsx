import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Calendar, Pencil, PiggyBank, Plus, Target, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppShell, Card, Empty, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "@/components/ui/dialog";
import {
  formatRupiah,
  formatRupiahInput,
  formatTanggal,
  parseRupiahInput,
  type Goal,
} from "@/lib/finance";
import { useAddGoal, useDeleteGoal, useGoals, useUpdateGoal } from "@/lib/db";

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

  const totalTarget = goals.reduce((sum, g) => sum + g.target, 0);

  return (
    <AppShell
      title="Target Tabungan"
      subtitle="Rencanakan kantong tabungan dan pantau pencapaian dana impian Anda."
    >
      <div className="space-y-6">
        {/* KPI Strip */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Card className="flex items-center gap-4 p-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary-soft text-primary">
              <Target className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Jumlah Kantong Target</p>
              <p className="mt-0.5 font-display text-xl font-bold tabular-nums text-foreground">
                {goals.length} target aktif
              </p>
            </div>
          </Card>

          <Card className="flex items-center gap-4 p-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-income-soft text-income">
              <PiggyBank className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Akumulasi Nominal Target</p>
              <p className="mt-0.5 font-display text-xl font-bold tabular-nums text-foreground">
                {formatRupiah(totalTarget)}
              </p>
            </div>
          </Card>
        </div>

        {/* Add Form Card */}
        <Card>
          <div className="mb-4">
            <h2 className="text-base font-bold text-foreground">Buat Target Tabungan Baru</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Tentukan nama kantong, nominal target, dan tanggal pencapaian (opsional).
            </p>
          </div>
          <form
            className="grid gap-3 md:grid-cols-[1fr_1fr_auto_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              const t = parseRupiahInput(target);
              if (!name.trim() || !t) return;
              add.mutate(
                { name: name.trim(), target: t, deadline: deadline || undefined },
                {
                  onSuccess: () => {
                    toast.success("Target tersimpan");
                    setName("");
                    setTarget("");
                    setDeadline("");
                  },
                  onError: (err) => toast.error("Gagal menyimpan: " + err.message),
                },
              );
            }}
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama target, mis. Dana darurat"
              className={inputCls}
            />
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
                Rp
              </span>
              <input
                inputMode="numeric"
                value={target}
                onChange={(e) => setTarget(formatRupiahInput(e.target.value))}
                placeholder="Target"
                className={`${inputCls} pl-10 tabular-nums`}
              />
            </div>
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className={inputCls}
              aria-label="Tanggal target"
            />
            <button type="submit" disabled={add.isPending} className={btnCls}>
              <Plus className="h-4 w-4" />
              Tambah
            </button>
          </form>
        </Card>

        {error ? (
          <p className="rounded-2xl border border-rose-200 bg-expense-soft p-4 text-sm text-expense">
            Gagal memuat data: {error.message}
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Memuat data…</p>
        ) : goals.length === 0 ? (
          <Empty
            icon={PiggyBank}
            title="Belum ada target tabungan"
            text="Tetapkan target pertama Anda dan pantau di sini."
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {goals.map((g) => (
              <GoalCard key={g.id} goal={g} />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

function GoalCard({ goal }: { goal: Goal }) {
  const del = useDeleteGoal();
  const update = useUpdateGoal();
  const [open, setOpen] = useState(false);

  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(formatRupiahInput(goal.target.toString()));
  const [deadline, setDeadline] = useState(goal.deadline ?? "");

  const isValidDate = (s: string) => {
    if (!s) return true;
    const d = new Date(s);
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    const parsedTarget = Number(target.replace(/[^0-9]/g, ""));
    if (!trimmedName) {
      toast.error("Nama tidak boleh kosong");
      return;
    }
    if (isNaN(parsedTarget) || parsedTarget <= 0) {
      toast.error("Target harus angka positif");
      return;
    }
    if (!isValidDate(deadline)) {
      toast.error("Tanggal deadline tidak valid");
      return;
    }
    const payload: { id: string; name?: string; target?: number; deadline?: string | null } = {
      id: goal.id,
    };
    if (trimmedName !== goal.name) payload.name = trimmedName;
    if (parsedTarget !== goal.target) payload.target = parsedTarget;
    payload.deadline = deadline ? deadline : null;
    update.mutate(payload, { onError: (e) => toast.error(e.message) });
    setOpen(false);
  };

  return (
    <>
      <Card className="flex flex-col justify-between transition hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-card-hover">
        <div>
          <div className="flex items-start justify-between gap-2">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-soft text-primary">
              <PiggyBank className="h-5 w-5" />
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label="Edit"
                className="grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition hover:bg-primary-soft hover:text-primary"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirm("Hapus target ini?"))
                    del.mutate(goal.id, { onError: (e) => toast.error(e.message) });
                }}
                aria-label="Hapus"
                className="grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition hover:bg-expense-soft hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          <h3 className="mt-4 text-base font-bold text-foreground">{goal.name}</h3>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-primary">
            {formatRupiah(goal.target)}
          </p>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3 text-xs text-muted-foreground">
          {goal.deadline ? (
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-primary" />
              Target {formatTanggal(goal.deadline)}
            </span>
          ) : (
            <span>Tanpa tenggat waktu</span>
          )}
          <span className="rounded-full bg-income-soft px-2 py-0.5 font-semibold text-income">
            Aktif
          </span>
        </div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Target Tabungan</DialogTitle>
            <DialogDescription>Ubah informasi target tabungan Anda.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama target"
              className={inputCls}
            />
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
                Rp
              </span>
              <input
                value={target}
                onChange={(e) => setTarget(formatRupiahInput(e.target.value))}
                placeholder="Target"
                className={`${inputCls} pl-10 tabular-nums`}
              />
            </div>
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className={inputCls}
            />
            <div className="mt-2 flex gap-2">
              <button type="button" className={`${btnCls} flex-1`} onClick={handleSave}>
                Simpan
              </button>
              <DialogClose asChild>
                <button type="button" className={secondaryBtnCls}>
                  Batal
                </button>
              </DialogClose>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
