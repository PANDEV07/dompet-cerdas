import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PiggyBank, Trash2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { AppShell, Card, Empty, btnCls, inputCls } from "@/components/AppShell";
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
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
              Rp
            </span>
            <input
              inputMode="numeric"
              value={target}
              onChange={(e) => setTarget(formatRupiahInput(e.target.value))}
              placeholder="Target"
              className={`${inputCls} pl-11`}
            />
          </div>
          <input
            type="date"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            className={inputCls}
            aria-label="Tanggal target"
          />
          <button disabled={add.isPending} className={btnCls}>
            Tambah
          </button>
        </form>
      </Card>

      {error ? (
        <p className="mt-6 rounded-xl bg-expense-soft p-4 text-sm text-expense">
          Gagal memuat data: {error.message}
        </p>
      ) : isLoading ? (
        <p className="mt-6 text-sm text-muted-foreground">Memuat data…</p>
      ) : goals.length === 0 ? (
        <div className="mt-6">
          <Empty
            icon={PiggyBank}
            title="Belum ada target tabungan"
            text="Tetapkan target pertama Anda dan pantau di sini."
          />
        </div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {goals.map((g) => (
            <GoalCard key={g.id} goal={g} />
          ))}
        </div>
      )}
    </AppShell>
  );
}

function GoalCard({ goal }: { goal: Goal }) {
  const del = useDeleteGoal();
  const update = useUpdateGoal();
  const [open, setOpen] = useState(false);

  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(goal.target.toString());
  const [deadline, setDeadline] = useState(goal.deadline ?? "");

  const isValidDate = (s: string) => {
    if (!s) return true; // allow empty for clearing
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
    // Build payload without undefined values to satisfy exactOptionalPropertyTypes
    const payload: { id: string; name?: string; target?: number; deadline?: string | null } = {
      id: goal.id,
    };
    if (trimmedName !== goal.name) payload.name = trimmedName;
    if (parsedTarget !== goal.target) payload.target = parsedTarget;
    // Always include deadline (null clears the date)
    payload.deadline = deadline ? deadline : null;
    update.mutate(payload, { onError: (e) => toast.error(e.message) });
    setOpen(false);
  };

  return (
    <>
      <Card>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-semibold">{goal.name}</h3>
            <p className="text-sm text-muted-foreground">{formatRupiah(goal.target)}</p>
            {goal.deadline && (
              <p className="text-xs text-muted-foreground">Target {formatTanggal(goal.deadline)}</p>
            )}
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={() => {
                if (confirm("Hapus target ini?"))
                  del.mutate(goal.id, { onError: (e) => toast.error(e.message) });
              }}
              aria-label="Hapus"
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              onClick={() => setOpen(true)}
              aria-label="Edit"
              className="text-muted-foreground hover:text-primary"
            >
              <Pencil className="h-4 w-4" />
            </button>
          </div>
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
            <input
              value={target}
              onChange={(e) => setTarget(formatRupiahInput(e.target.value))}
              placeholder="Target"
              className={`${inputCls} pl-11`}
            />
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className={inputCls}
            />
            <button className={btnCls} onClick={handleSave}>
              Simpan
            </button>
            <DialogClose asChild>
              <button className={btnCls}>Batal</button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
