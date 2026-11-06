import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/masuk" });
  },
  head: () => ({
    meta: [
      { title: "MyFinance — Keuangan Pribadi" },
      { name: "description", content: "Aplikasi pengelola keuangan pribadi berbahasa Indonesia." },
      { property: "og:title", content: "MyFinance — Keuangan Pribadi" },
      {
        property: "og:description",
        content: "Aplikasi pengelola keuangan pribadi berbahasa Indonesia.",
      },
    ],
  }),
});
