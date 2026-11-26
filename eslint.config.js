import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // ignore build output & generated route tree
  { ignores: ["dist", ".output", ".vinxi", "src/routeTree.gen.ts"] },

  // main config for .ts/.tsx files
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
            {
              name: "@/integrations/supabase/client.server",
              importNames: ["supabaseAdmin"],
              message: "supabaseAdmin is server‑only; do not import in client code.",
            },
          ],
          patterns: [
            {
              group: ["**/client.server"],
              message: "Importing from client.server is prohibited in client code.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },

  // allow server-only files to import supabaseAdmin freely
  {
    files: ["**/*.server.ts", "**/*.server.tsx"],
    rules: {
      "no-restricted-imports": "off",
    },
  },

  // allow flexible mock typing in test files
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },

  // shadcn/ui primitives intentionally export helper variants alongside components
  {
    files: ["src/components/ui/**/*.{ts,tsx}"],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },

  // Prettier plugin
  eslintPluginPrettier,
);
