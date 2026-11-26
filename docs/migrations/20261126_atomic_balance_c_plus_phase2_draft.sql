-- =============================================================================
-- MYFINANCE — TAHAP B FASE 2 (4C) — REVISI 1
-- PENUTUPAN DML LANGSUNG `authenticated` PADA `transactions` & `opening_balances`
-- =============================================================================
-- File       : docs/migrations/20261126_atomic_balance_c_plus_phase2_draft.sql
-- Status     : DRAFT REVISI 1 — HANYA BOLEH DIJALANKAN SETELAH:
--              (1) Tahap B Fase 1 (4A) lulus postflight di Production, DAN
--              (2) Kode frontend (Deploy 4B: 6 hook `src/lib/db.ts` via RPC)
--                  sudah ter-deploy dan terverifikasi di Production!
-- Target DB  : Supabase Production (`nxjwqqyuzktrhliaibbn`), PostgreSQL 17.11
-- Referensi  : docs/DESIGN_ATOMIC_BALANCE_C_PLUS_AND_MIGRATION_MAP.md (Bagian 4.2 & 6.2)
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: PREFLIGHT READ-ONLY (WAJIB LULUS SEBELUM EKSEKUSI FASE 2)
-- =============================================================================
/*
-- 0.1 Pastikan seluruh 6 RPC Tahap B aktif dengan SECURITY DEFINER & EXECUTE hanya `authenticated`
SELECT
  p.proname,
  p.prosecdef AS security_definer,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'), p.oid, 'EXECUTE') AS authenticated_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'create_transaction',
    'update_transaction',
    'delete_transaction',
    'update_transaction_receipt',
    'upsert_opening_balance',
    'pay_credit_installment'
  )
ORDER BY p.proname;
*/


-- =============================================================================
-- MULAI TRANSAKSI MIGRASI FASE 2 (ATOMIK)
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

REVOKE INSERT, UPDATE, DELETE
  ON TABLE public.transactions, public.opening_balances
  FROM authenticated;

COMMIT;


-- =============================================================================
-- BAGIAN 2: VERIFIKASI PASCA-MIGRASI FASE 2 (READ-ONLY)
-- =============================================================================
/*
-- Ekspektasi:
--   - `transactions` & `opening_balances`: `authenticated` & `service_role` = SELECT saja (`ins/upd/del/trn = false`)
--   - `credit_installments`: `authenticated` & `service_role` = `upd = false`
--   - `anon` & `PUBLIC`: seluruhnya false
SELECT
  c.relname AS table_name,
  r.rolname AS role_name,
  pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT') AS sel,
  pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT') AS ins,
  pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE') AS upd,
  pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE') AS del,
  pg_catalog.has_table_privilege(r.oid, c.oid, 'TRUNCATE') AS trn
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN pg_catalog.pg_roles r
WHERE n.nspname = 'public'
  AND c.relname IN ('transactions', 'opening_balances', 'credit_installments')
  AND r.rolname IN ('anon', 'authenticated', 'service_role')
ORDER BY c.relname, r.rolname;
*/


-- =============================================================================
-- BAGIAN 3: ROLLBACK DARURAT FASE 2 (< 1 DETIK, NON-DESTRUKTIF)
-- =============================================================================
-- Tetap JANGAN kembalikan TRUNCATE maupun privilege tulis service_role!
/*
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

GRANT INSERT, UPDATE, DELETE
  ON TABLE public.transactions, public.opening_balances
  TO authenticated;

COMMIT;
*/
