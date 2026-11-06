import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "@/components/AuthLayout";
import { btnCls, inputCls } from "@/components/AppShell";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/masuk")({
  head: () => ({
    meta: [
      { title: "Masuk — MyFinance" },
      { name: "description", content: "Masuk ke akun MyFinance Anda." },
      { property: "og:title", content: "Masuk — MyFinance" },
      { property: "og:description", content: "Masuk ke akun MyFinance Anda." },
    ],
  }),
  component: Masuk,
});

function Masuk() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <AuthLayout title="Selamat datang" subtitle="Masuk untuk melanjutkan ke dasbor keuangan Anda.">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr("");
          setBusy(true);
          const { error } = await supabase.auth.signInWithPassword({ email, password });
          setBusy(false);
          if (error) {
            setErr(
              error.message === "Invalid login credentials"
                ? "Email atau kata sandi salah."
                : error.message,
            );
            return;
          }
          navigate({ to: "/dasbor", replace: true });
        }}
      >
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Email</span>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputCls}
            placeholder="nama@email.com"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Kata sandi</span>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputCls}
            placeholder="••••••••"
          />
        </label>
        {err && <p className="text-sm text-destructive">{err}</p>}
        <button type="submit" disabled={busy} className={`${btnCls} w-full`}>
          {busy ? "Memproses…" : "Masuk"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Belum punya akun?{" "}
        <Link to="/daftar" className="font-semibold text-primary">
          Daftar sekarang
        </Link>
      </p>
    </AuthLayout>
  );
}
