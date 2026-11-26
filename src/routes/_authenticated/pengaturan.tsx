import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { KeyRound, Moon, ShieldCheck, Sun, User } from "lucide-react";
import { AppShell, Card, btnCls, inputCls } from "@/components/AppShell";
import { useChangePassword, useProfile, useUpdateProfileName } from "@/lib/db";
import { applyTheme, getSavedTheme, type ThemeMode } from "@/lib/theme";
import { formatTanggal } from "@/lib/finance";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/pengaturan")({
  head: () => ({
    meta: [
      { title: "Pengaturan — MyFinance" },
      {
        name: "description",
        content: "Kelola profil akun, tema tampilan, dan keamanan kata sandi.",
      },
    ],
  }),
  component: Pengaturan,
});

export function Pengaturan() {
  const { data: profile, isLoading } = useProfile();
  const updateName = useUpdateProfileName();
  const changePassword = useChangePassword();

  const [fullName, setFullName] = useState("");
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    setTheme(getSavedTheme());
  }, []);

  useEffect(() => {
    if (profile) {
      setFullName(profile.fullName);
    }
  }, [profile]);

  const handleThemeSelect = (next: ThemeMode) => {
    setTheme(next);
    applyTheme(next);
    toast.success(next === "dark" ? "Mode gelap diaktifkan" : "Mode terang diaktifkan");
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateName.mutate(fullName, {
      onSuccess: () => toast.success("Nama profil diperbarui"),
      onError: (err) => toast.error(err.message),
    });
  };

  const handleSavePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error("Kata sandi baru minimal 8 karakter.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Konfirmasi kata sandi tidak cocok.");
      return;
    }
    changePassword.mutate(newPassword, {
      onSuccess: () => {
        setNewPassword("");
        setConfirmPassword("");
        toast.success("Kata sandi berhasil diperbarui");
      },
      onError: (err) => toast.error(err.message),
    });
  };

  return (
    <AppShell
      title="Pengaturan Akun"
      subtitle="Kelola profil pengguna, preferensi tampilan, dan keamanan akun MyFinance."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Profile Card */}
        <Card>
          <div className="mb-4 flex items-center gap-2.5 border-b border-border/70 pb-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-soft text-primary">
              <User className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-foreground">Profil Pengguna</h2>
              <p className="text-xs text-muted-foreground">Informasi identitas akun dompet Anda</p>
            </div>
          </div>

          {isLoading ? (
            <p className="text-sm text-muted-foreground">Memuat profil…</p>
          ) : (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Email</span>
                <input
                  value={profile?.email ?? ""}
                  disabled
                  className={`${inputCls} cursor-not-allowed opacity-70`}
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Nama Lengkap</span>
                <input
                  required
                  maxLength={80}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Masukkan nama lengkap Anda"
                  className={inputCls}
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/50 px-3.5 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-income">
                  <ShieldCheck className="h-4 w-4" />
                  {profile?.isActive ? "Akun aktif & terverifikasi" : "Akun nonaktif"}
                </span>
                {profile?.createdAt && (
                  <span className="text-muted-foreground">
                    Bergabung {formatTanggal(profile.createdAt.slice(0, 10))}
                  </span>
                )}
              </div>

              <button type="submit" disabled={updateName.isPending} className={btnCls}>
                {updateName.isPending ? "Menyimpan…" : "Simpan Profil"}
              </button>
            </form>
          )}
        </Card>

        {/* Theme & Security Column */}
        <div className="space-y-6">
          <Card>
            <div className="mb-4 flex items-center gap-2.5 border-b border-border/70 pb-3">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-soft text-primary">
                {theme === "dark" ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
              </span>
              <div>
                <h2 className="text-base font-bold text-foreground">Tampilan Aplikasi</h2>
                <p className="text-xs text-muted-foreground">
                  Pilih tema terang atau gelap yang paling nyaman untuk Anda
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleThemeSelect("light")}
                className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                  theme === "light"
                    ? "border-primary bg-primary-soft/50 ring-2 ring-primary/20"
                    : "border-border hover:bg-muted/50"
                }`}
              >
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-100 text-amber-600">
                  <Sun className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-bold text-foreground">Mode Terang</p>
                  <p className="text-[11px] text-muted-foreground">Bersih ala Kledo</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleThemeSelect("dark")}
                className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                  theme === "dark"
                    ? "border-primary bg-primary-soft/50 ring-2 ring-primary/20"
                    : "border-border hover:bg-muted/50"
                }`}
              >
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-800 text-sky-300">
                  <Moon className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-bold text-foreground">Mode Gelap</p>
                  <p className="text-[11px] text-muted-foreground">Nyaman malam hari</p>
                </div>
              </button>
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex items-center gap-2.5 border-b border-border/70 pb-3">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-warning-soft text-warning">
                <KeyRound className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-foreground">Keamanan & Kata Sandi</h2>
                <p className="text-xs text-muted-foreground">
                  Gunakan kombinasi minimal 8 karakter untuk menjaga keamanan akun
                </p>
              </div>
            </div>

            <form onSubmit={handleSavePassword} className="space-y-3.5">
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Kata Sandi Baru</span>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Konfirmasi Kata Sandi Baru</span>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className={inputCls}
                />
              </label>

              <button type="submit" disabled={changePassword.isPending} className={btnCls}>
                {changePassword.isPending ? "Memperbarui…" : "Perbarui Kata Sandi"}
              </button>
            </form>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
