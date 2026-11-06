import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "@/components/AuthLayout";
import { btnCls, inputCls } from "@/components/AppShell";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/daftar")({
  head: () => ({
    meta: [
      { title: "Daftar — MyFinance" },
      { name: "description", content: "Buat akun MyFinance gratis." },
      { property: "og:title", content: "Daftar — MyFinance" },
      { property: "og:description", content: "Buat akun MyFinance gratis." },
    ],
  }),
  component: Daftar,
});

function Daftar() {
  const navigate = useNavigate();
  const [f, setF] = useState({ name: "", email: "", password: "", confirm: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });
  return (
    <AuthLayout title="Buat akun" subtitle="Mulai kelola keuangan pribadi Anda hari ini.">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr("");
          if (f.password.length < 6) return setErr("Kata sandi minimal 6 karakter.");
          if (f.password !== f.confirm) return setErr("Konfirmasi kata sandi tidak cocok.");
          setBusy(true);
          const { data, error } = await supabase.auth.signUp({
            email: f.email,
            password: f.password,
            options: {
              data: { full_name: f.name.trim() },
              emailRedirectTo: window.location.origin + "/dasbor",
            },
          });
          setBusy(false);
          if (error) return setErr(error.message);
          if (data.session) navigate({ to: "/dasbor", replace: true });
          else setSent(true);
        }}
      >
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Nama lengkap</span>
          <input required value={f.name} onChange={up("name")} className={inputCls} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Email</span>
          <input
            type="email"
            required
            value={f.email}
            onChange={up("email")}
            className={inputCls}
            placeholder="nama@email.com"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Kata sandi</span>
          <input
            type="password"
            required
            value={f.password}
            onChange={up("password")}
            className={inputCls}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Konfirmasi kata sandi</span>
          <input
            type="password"
            required
            value={f.confirm}
            onChange={up("confirm")}
            className={inputCls}
          />
        </label>
        {err && <p className="text-sm text-destructive">{err}</p>}
        {sent && (
          <p className="rounded-xl bg-primary-soft p-3 text-sm text-primary-deep">
            Pendaftaran berhasil. Silakan cek email Anda untuk mengonfirmasi akun, lalu masuk.
          </p>
        )}
        <button type="submit" disabled={busy} className={`${btnCls} w-full`}>
          {busy ? "Memproses…" : "Daftar"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Sudah punya akun?{" "}
        <Link to="/masuk" className="font-semibold text-primary">
          Masuk
        </Link>
      </p>
    </AuthLayout>
  );
}
