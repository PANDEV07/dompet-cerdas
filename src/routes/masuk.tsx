import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AuthLayout } from "@/components/AuthLayout";
import { btnCls, inputCls } from "@/components/AppShell";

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
  return (
    <AuthLayout title="Selamat datang" subtitle="Masuk untuk melanjutkan ke dasbor keuangan Anda.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          // TODO: hubungkan ke autentikasi Supabase
          navigate({ to: "/dasbor" });
        }}
      >
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} placeholder="nama@email.com" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Kata sandi</span>
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} placeholder="••••••••" />
        </label>
        <button type="submit" className={`${btnCls} w-full`}>Masuk</button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Belum punya akun?{" "}
        <Link to="/daftar" className="font-semibold text-primary">Daftar sekarang</Link>
      </p>
    </AuthLayout>
  );
}
