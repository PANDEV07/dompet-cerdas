-- =============================================================================
-- MYFINANCE — TAHAP 3B (REVISI 4 — SIAP VALIDASI PG 17 & PERSETUJUAN EKSEKUSI)
-- DRAFT SQL CRUD SIMULASI KREDIT ATOMIK & PROTEKSI CICILAN PAID
-- =============================================================================
-- File       : docs/migrations/20261122_credit_simulations_crud_draft.sql
-- Status     : DRAFT REVISI 4 — JANGAN DIJALANKAN OTOMATIS TANPA PERSETUJUAN
--              EKSPLISIT USER
-- Target DB  : Supabase Production (`nxjwqqyuzktrhliaibbn`), PostgreSQL 17.11
-- Catatan    : Migrasi ini TERPISAH dari Tahap 1B (Kategori Hybrid — DONE) dan
--              Tahap 2B (Receipt Upload — DONE).
--
-- Catatan Perubahan Revisi 3 -> Revisi 4 (2026-11-26):
--   1. Menambahkan `SET LOCAL lock_timeout = '5s';` dan
--      `SET LOCAL statement_timeout = '30s';` setelah `BEGIN;` pada transaksi
--      utama maupun blok rollback Bagian 7.
--   2. Menyelaraskan hak EXECUTE pada Bagian 5 dengan Keputusan Terkunci #2 & #5:
--      - 3 RPC user-facing (`create_credit_simulation`, `update_credit_simulation`,
--        `delete_credit_simulation`) -> `REVOKE ALL FROM PUBLIC, anon, service_role`
--        dan `GRANT EXECUTE TO authenticated` SAJA.
--      - 2 fungsi trigger (`credit_installments_guard_before_delete`,
--        `credit_installments_guard_before_update`) ->
--        `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role`.
--   3. Memperbarui catatan Bagian 5B sesuai Keputusan Terkunci #1: baseline
--      113 baris `pay_credit_installment` (`docs/pay_credit_installment_baseline.sql`)
--      telah diaudit penuh dan urutan lock terkonfirmasi bebas deadlock;
--      konversi `SECURITY DEFINER` + `REVOKE UPDATE ON credit_installments`
--      dipindahkan atomik ke Tahap B Fase 1.
--   4. Memperkuat query verifikasi Bagian 6.2 dengan `aclexplode` + `acldefault`
--      untuk `PUBLIC` dan `has_function_privilege(r.oid, p.oid, 'EXECUTE')`
--      (kompatibel PG 17) mencakup ke-5 fungsi baru + `pay_credit_installment`.
--
-- Fakta Database Aktual yang Sudah Diverifikasi (Preflight READ-ONLY 2026-11-26):
--   - PostgreSQL 17.11 (mendukung `CREATE OR REPLACE TRIGGER` & numeric Infinity).
--   - `credit_installments_transaction_id_unique` (`UNIQUE (transaction_id)
--     WHERE transaction_id IS NOT NULL`), `unique_simulation_installment`,
--     `unique_period_order`, dan `credit_installments_user_due_idx` SUDAH ADA.
--   - Integritas data existing: 4 simulasi, 4 periode bunga, 96 angsuran
--     (39 PAID, 57 PENDING), 0 duplikat `transaction_id`, `paid_without_tx = 0`,
--     `unpaid_with_tx = 0`, `sim_zero_periods = 0`, `sim_zero_installments = 0`.
--   - 0 trigger non-internal pada 3 tabel kredit; 0 konflik nama fungsi.
--   - Seluruh 12 RLS policy (4/tabel: SELECT/INSERT/UPDATE/DELETE untuk
--     `authenticated`) SUDAH AKTIF dan menegakkan `user_id = (SELECT auth.uid())`
--     serta `profiles.is_active IS TRUE`.
--   - Table grants `authenticated`: SELECT/INSERT/UPDATE/DELETE = true,
--     TRUNCATE = false; `anon`: seluruhnya false.
--   - `pay_credit_installment` (113 baris): `SECURITY INVOKER`, `search_path = ''`,
--     urutan lock `profiles -> credit_installments` (tidak pernah mengunci
--     `credit_simulations` -> bebas deadlock dengan `update/delete_credit_simulation`).
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: PEMERIKSAAN PRASYARAT DATABASE (READ-ONLY — WAJIB DIJALANKAN DULU)
-- =============================================================================
/*
-- 0.1 Versi PostgreSQL (WAJIB >= 14 untuk `CREATE OR REPLACE TRIGGER` dan
--     literal `'Infinity'::numeric` / `'-Infinity'::numeric`)
SELECT pg_catalog.version();

-- 0.2 Struktur kolom aktual 3 tabel kredit
SELECT table_name, ordinal_position, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('credit_simulations', 'credit_rate_periods', 'credit_installments')
ORDER BY table_name, ordinal_position;

-- 0.3 Seluruh constraint & FK (periksa confdeltype: 'a'=NO ACTION, 'r'=RESTRICT, 'c'=CASCADE)
SELECT
  c.relname AS table_name,
  con.conname AS constraint_name,
  con.contype AS constraint_type,
  con.confdeltype,
  pg_catalog.pg_get_constraintdef(con.oid, true) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('credit_simulations', 'credit_rate_periods', 'credit_installments')
ORDER BY c.relname, con.contype, con.conname;

-- 0.4 WAJIB untuk SECURITY INVOKER: periksa RLS policy SELECT/INSERT/UPDATE/DELETE
--     serta privilege tabel pada 3 tabel kredit. Jika policy DELETE/UPDATE belum
--     ada untuk `authenticated`, `update_credit_simulation` / `delete_credit_simulation`
--     akan gagal dengan guard ROW_COUNT (tidak pernah diam-diam menggandakan data).
SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('credit_simulations', 'credit_rate_periods', 'credit_installments')
ORDER BY tablename, cmd, policyname;

SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('credit_simulations', 'credit_rate_periods', 'credit_installments')
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
ORDER BY table_name, grantee, privilege_type;

-- 0.5 Trigger existing & definisi lengkap `pay_credit_installment` (WAJIB untuk
--     memverifikasi urutan lock aktual dan memastikan bebas deadlock!)
SELECT tgrelid::regclass AS table_name, tgname, pg_catalog.pg_get_triggerdef(oid) AS definition
FROM pg_catalog.pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN (
    'public.credit_simulations'::regclass,
    'public.credit_rate_periods'::regclass,
    'public.credit_installments'::regclass
  )
ORDER BY table_name, tgname;

SELECT pg_catalog.pg_get_functiondef(p.oid) AS pay_credit_installment_def
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'pay_credit_installment';
*/


-- =============================================================================
-- MULAI TRANSAKSI MIGRASI UTAMA (ATOMIK)
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- BAGIAN 1: RPC ATOMIK CREATE — public.create_credit_simulation
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_credit_simulation(
  p_name text,
  p_credit_type text,
  p_asset_price numeric,
  p_down_payment numeric,
  p_principal_amount numeric,
  p_tenor_months integer,
  p_calculation_method text,
  p_start_date date,
  p_periods jsonb,
  p_installments jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_clean_name text;
  v_total_duration bigint;
  v_period_count integer;
  v_installment_count integer;
  v_invalid_period boolean;
  v_invalid_installment boolean;
  v_bad_date_order boolean;
  v_sum_principal numeric;
  v_simulation_id uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk membuat simulasi kredit.'
      USING ERRCODE = '42501';
  END IF;

  v_clean_name := pg_catalog.btrim(COALESCE(p_name, ''));
  IF pg_catalog.char_length(v_clean_name) = 0 THEN
    RAISE EXCEPTION 'Nama simulasi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF p_credit_type IS NULL OR p_credit_type NOT IN ('KENDARAAN', 'RUMAH', 'PRIBADI', 'LAINNYA') THEN
    RAISE EXCEPTION 'Jenis kredit tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  -- Tolak NULL dan seluruh nilai numeric non-finite ('NaN', 'Infinity', '-Infinity')
  IF p_asset_price IS NULL
     OR p_asset_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_asset_price <= 0 THEN
    RAISE EXCEPTION 'Harga aset harus berupa angka finite lebih dari 0.'
      USING ERRCODE = '23514';
  END IF;

  IF p_down_payment IS NULL
     OR p_down_payment IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_down_payment < 0
     OR p_down_payment >= p_asset_price THEN
    RAISE EXCEPTION 'Uang muka (DP) harus finite, >= 0, dan lebih kecil dari harga aset.'
      USING ERRCODE = '23514';
  END IF;

  IF p_principal_amount IS NULL
     OR p_principal_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_principal_amount <= 0
     OR pg_catalog.abs(p_principal_amount - (p_asset_price - p_down_payment)) > 0.01 THEN
    RAISE EXCEPTION 'Pokok pinjaman harus finite dan sama dengan harga aset dikurangi uang muka.'
      USING ERRCODE = '23514';
  END IF;

  IF p_tenor_months IS NULL OR p_tenor_months < 1 OR p_tenor_months > 600 THEN
    RAISE EXCEPTION 'Tenor kredit harus antara 1 sampai 600 bulan.'
      USING ERRCODE = '23514';
  END IF;

  IF p_calculation_method IS NULL OR p_calculation_method NOT IN ('FLAT', 'ANNUITY', 'EFFECTIVE') THEN
    RAISE EXCEPTION 'Metode perhitungan kredit tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF p_start_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal mulai kredit wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  -- Validasi array periode bunga (elemen wajib object, period_order ketat 1..N,
  -- durasi valid, suku bunga finite 0..100, total durasi bigint = tenor)
  IF p_periods IS NULL OR pg_catalog.jsonb_typeof(p_periods) <> 'array' THEN
    RAISE EXCEPTION 'Daftar periode bunga harus berupa array yang valid.'
      USING ERRCODE = '23514';
  END IF;

  v_period_count := pg_catalog.jsonb_array_length(p_periods);
  IF v_period_count < 1 THEN
    RAISE EXCEPTION 'Minimal satu periode bunga harus diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_periods) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) <> 'object'
  ) THEN
    RAISE EXCEPTION 'Setiap elemen periode bunga harus berupa objek JSON yang valid.'
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COALESCE(pg_catalog.sum(
      CASE
        WHEN (t.elem->>'duration_months') ~ '^[0-9]+$'
          AND pg_catalog.char_length(t.elem->>'duration_months') <= 9
        THEN (t.elem->>'duration_months')::bigint
        ELSE 0::bigint
      END
    ), 0::bigint),
    COALESCE(pg_catalog.bool_or(
      (t.elem->>'period_type') IS NULL
      OR (t.elem->>'period_type') NOT IN ('FIXED', 'FLOATING')
      OR (t.elem->>'duration_months') IS NULL
      OR (t.elem->>'duration_months') !~ '^[0-9]+$'
      OR pg_catalog.char_length(t.elem->>'duration_months') > 9
      OR CASE
           WHEN (t.elem->>'duration_months') ~ '^[0-9]+$'
             AND pg_catalog.char_length(t.elem->>'duration_months') <= 9
           THEN (t.elem->>'duration_months')::bigint < 1
                OR (t.elem->>'duration_months')::bigint > 600
           ELSE true
         END
      OR (t.elem->>'annual_rate') IS NULL
      OR (t.elem->>'annual_rate')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'annual_rate')::numeric < 0
      OR (t.elem->>'annual_rate')::numeric > 100
      OR (t.elem->>'period_order') IS NULL
      OR (t.elem->>'period_order') !~ '^[0-9]+$'
      OR pg_catalog.char_length(t.elem->>'period_order') > 9
      OR CASE
           WHEN (t.elem->>'period_order') ~ '^[0-9]+$'
             AND pg_catalog.char_length(t.elem->>'period_order') <= 9
           THEN (t.elem->>'period_order')::bigint <> t.ord
           ELSE true
         END
    ), false)
  INTO v_total_duration, v_invalid_period
  FROM pg_catalog.jsonb_array_elements(p_periods) WITH ORDINALITY AS t(elem, ord);

  IF v_invalid_period THEN
    RAISE EXCEPTION 'Terdapat periode bunga dengan jenis, urutan (1..N), durasi, atau suku bunga finite (0-100%%) yang tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF v_total_duration <> p_tenor_months::bigint THEN
    RAISE EXCEPTION 'Total durasi periode bunga (% bulan) harus sama persis dengan tenor kredit (% bulan).',
      v_total_duration, p_tenor_months
      USING ERRCODE = '23514';
  END IF;

  -- Validasi array jadwal angsuran (elemen wajib object, installment_number ketat 1..tenor,
  -- due_date YYYY-MM-DD valid & naik ketat, semua numeric finite, pokok + bunga ≈ cicilan,
  -- dan SUM(pokok) ≈ principal_amount).
  -- Catatan: perhitungan kurva bunga per bulan tetap berasal dari klien, tidak dihitung ulang di SQL.
  IF p_installments IS NULL OR pg_catalog.jsonb_typeof(p_installments) <> 'array' THEN
    RAISE EXCEPTION 'Daftar jadwal angsuran harus berupa array yang valid.'
      USING ERRCODE = '23514';
  END IF;

  v_installment_count := pg_catalog.jsonb_array_length(p_installments);
  IF v_installment_count <> p_tenor_months THEN
    RAISE EXCEPTION 'Jumlah jadwal angsuran (%) harus sama dengan tenor kredit (%).',
      v_installment_count, p_tenor_months
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_installments) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) <> 'object'
  ) THEN
    RAISE EXCEPTION 'Setiap elemen jadwal angsuran harus berupa objek JSON yang valid.'
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COALESCE(pg_catalog.bool_or(
      (t.elem->>'installment_number') IS NULL
      OR (t.elem->>'installment_number') !~ '^[0-9]+$'
      OR pg_catalog.char_length(t.elem->>'installment_number') > 9
      OR CASE
           WHEN (t.elem->>'installment_number') ~ '^[0-9]+$'
             AND pg_catalog.char_length(t.elem->>'installment_number') <= 9
           THEN (t.elem->>'installment_number')::bigint <> t.ord
           ELSE true
         END
      OR (t.elem->>'due_date') IS NULL
      OR (t.elem->>'due_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR (t.elem->>'principal_amount') IS NULL
      OR (t.elem->>'principal_amount')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'principal_amount')::numeric < 0
      OR (t.elem->>'interest_amount') IS NULL
      OR (t.elem->>'interest_amount')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'interest_amount')::numeric < 0
      OR (t.elem->>'installment_amount') IS NULL
      OR (t.elem->>'installment_amount')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'installment_amount')::numeric <= 0
      OR pg_catalog.abs(
           ((t.elem->>'principal_amount')::numeric + (t.elem->>'interest_amount')::numeric)
           - (t.elem->>'installment_amount')::numeric
         ) > 0.01
    ), false),
    COALESCE(pg_catalog.sum((t.elem->>'principal_amount')::numeric), 0::numeric)
  INTO v_invalid_installment, v_sum_principal
  FROM pg_catalog.jsonb_array_elements(p_installments) WITH ORDINALITY AS t(elem, ord);

  IF v_invalid_installment THEN
    RAISE EXCEPTION 'Terdapat jadwal angsuran dengan urutan (1..tenor), tanggal YYYY-MM-DD, atau nominal finite (pokok + bunga = cicilan) yang tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF pg_catalog.abs(v_sum_principal - p_principal_amount) > 1.00 THEN
    RAISE EXCEPTION 'Total pokok pada jadwal angsuran (%) tidak sesuai dengan pokok pinjaman (%).',
      v_sum_principal, p_principal_amount
      USING ERRCODE = '23514';
  END IF;

  -- Validasi tanggal kalender valid & urutan jatuh tempo naik ketat (> start_date & > bulan sebelumnya)
  WITH parsed_dates AS (
    SELECT
      t.ord,
      (t.elem->>'due_date')::date AS due_dt,
      LAG((t.elem->>'due_date')::date) OVER (ORDER BY t.ord) AS prev_dt
    FROM pg_catalog.jsonb_array_elements(p_installments) WITH ORDINALITY AS t(elem, ord)
  )
  SELECT EXISTS (
    SELECT 1
    FROM parsed_dates
    WHERE (ord = 1 AND due_dt <= p_start_date)
       OR (prev_dt IS NOT NULL AND due_dt <= prev_dt)
  )
  INTO v_bad_date_order;

  IF v_bad_date_order THEN
    RAISE EXCEPTION 'Urutan tanggal jatuh tempo angsuran harus valid, setelah tanggal mulai, dan selalu meningkat setiap bulan.'
      USING ERRCODE = '23514';
  END IF;

  -- 1. Insert simulasi induk
  INSERT INTO public.credit_simulations (
    user_id,
    name,
    credit_type,
    asset_price,
    down_payment,
    principal_amount,
    tenor_months,
    calculation_method,
    start_date
  )
  VALUES (
    v_uid,
    v_clean_name,
    p_credit_type,
    p_asset_price,
    p_down_payment,
    p_principal_amount,
    p_tenor_months,
    p_calculation_method,
    p_start_date
  )
  RETURNING id INTO v_simulation_id;

  -- 2. Insert seluruh periode bunga
  INSERT INTO public.credit_rate_periods (
    simulation_id,
    user_id,
    period_order,
    period_type,
    duration_months,
    annual_rate
  )
  SELECT
    v_simulation_id,
    v_uid,
    (elem->>'period_order')::integer,
    elem->>'period_type',
    (elem->>'duration_months')::integer,
    (elem->>'annual_rate')::numeric
  FROM pg_catalog.jsonb_array_elements(p_periods) AS elem;

  -- 3. Insert seluruh jadwal angsuran (status awal selalu PENDING)
  INSERT INTO public.credit_installments (
    simulation_id,
    user_id,
    installment_number,
    due_date,
    principal_amount,
    interest_amount,
    installment_amount,
    status
  )
  SELECT
    v_simulation_id,
    v_uid,
    (elem->>'installment_number')::integer,
    (elem->>'due_date')::date,
    (elem->>'principal_amount')::numeric,
    (elem->>'interest_amount')::numeric,
    (elem->>'installment_amount')::numeric,
    'PENDING'
  FROM pg_catalog.jsonb_array_elements(p_installments) AS elem;

  RETURN v_simulation_id;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 2: RPC ATOMIK UPDATE — public.update_credit_simulation
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_credit_simulation(
  p_simulation_id uuid,
  p_name text,
  p_credit_type text,
  p_asset_price numeric DEFAULT NULL,
  p_down_payment numeric DEFAULT NULL,
  p_principal_amount numeric DEFAULT NULL,
  p_tenor_months integer DEFAULT NULL,
  p_calculation_method text DEFAULT NULL,
  p_start_date date DEFAULT NULL,
  p_periods jsonb DEFAULT NULL,
  p_installments jsonb DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_sim record;
  v_has_paid boolean;
  v_clean_name text;
  v_total_duration bigint;
  v_period_count integer;
  v_installment_count integer;
  v_invalid_period boolean;
  v_invalid_installment boolean;
  v_bad_date_order boolean;
  v_sum_principal numeric;
  v_expected_installments bigint;
  v_expected_periods bigint;
  v_affected_rows bigint;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk memperbarui simulasi kredit.'
      USING ERRCODE = '42501';
  END IF;

  -- Kunci baris simulasi induk terlebih dahulu
  SELECT *
  INTO v_sim
  FROM public.credit_simulations
  WHERE id = p_simulation_id
    AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Simulasi kredit tidak ditemukan atau bukan milik pengguna.'
      USING ERRCODE = '42501';
  END IF;

  -- Kunci seluruh baris angsuran milik simulasi ini secara deterministik (ORDER BY id)
  -- SEBELUM membaca v_has_paid agar tidak terjadi stale read terhadap transaksi pembayaran
  -- cicilan yang sedang berjalan.
  -- Terverifikasi dari `docs/pay_credit_installment_baseline.sql`: `pay_credit_installment`
  -- mengunci `profiles` -> `credit_installments` dan TIDAK mengunci `credit_simulations`
  -- (serta tidak mengubah kolom FK `simulation_id`), sehingga bebas deadlock.
  PERFORM 1
  FROM public.credit_installments ci
  WHERE ci.simulation_id = p_simulation_id
    AND ci.user_id = v_uid
  ORDER BY ci.id
  FOR UPDATE;

  v_clean_name := pg_catalog.btrim(COALESCE(p_name, ''));
  IF pg_catalog.char_length(v_clean_name) = 0 THEN
    RAISE EXCEPTION 'Nama simulasi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF p_credit_type IS NULL OR p_credit_type NOT IN ('KENDARAAN', 'RUMAH', 'PRIBADI', 'LAINNYA') THEN
    RAISE EXCEPTION 'Jenis kredit tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.credit_installments ci
    WHERE ci.simulation_id = p_simulation_id
      AND ci.user_id = v_uid
      AND (ci.status = 'PAID' OR ci.transaction_id IS NOT NULL)
    LIMIT 1
  )
  INTO v_has_paid;

  IF v_has_paid THEN
    -- Simulasi sudah memiliki cicilan PAID / terhubung transaksi:
    -- tolak segala perubahan parameter finansial, periode bunga, maupun jadwal angsuran.
    IF (p_asset_price IS NOT NULL AND p_asset_price IS DISTINCT FROM v_sim.asset_price)
       OR (p_down_payment IS NOT NULL AND p_down_payment IS DISTINCT FROM v_sim.down_payment)
       OR (p_principal_amount IS NOT NULL AND p_principal_amount IS DISTINCT FROM v_sim.principal_amount)
       OR (p_tenor_months IS NOT NULL AND p_tenor_months IS DISTINCT FROM v_sim.tenor_months)
       OR (p_calculation_method IS NOT NULL AND p_calculation_method IS DISTINCT FROM v_sim.calculation_method)
       OR (p_start_date IS NOT NULL AND p_start_date IS DISTINCT FROM v_sim.start_date)
       OR p_periods IS NOT NULL
       OR p_installments IS NOT NULL THEN
      RAISE EXCEPTION 'Simulasi yang sudah memiliki cicilan PAID hanya boleh diubah nama dan jenis kreditnya.'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.credit_simulations
    SET
      name = v_clean_name,
      credit_type = p_credit_type
    WHERE id = p_simulation_id
      AND user_id = v_uid;

    GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
    IF v_affected_rows <> 1 THEN
      RAISE EXCEPTION 'Gagal memperbarui simulasi kredit (baris terubah: %). Periksa policy RLS UPDATE pada credit_simulations.',
        v_affected_rows
        USING ERRCODE = '42501';
    END IF;

    RETURN p_simulation_id;
  END IF;

  -- Belum ada cicilan PAID: validasi seluruh parameter finansial, periode, dan angsuran
  IF p_asset_price IS NULL
     OR p_asset_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_asset_price <= 0 THEN
    RAISE EXCEPTION 'Harga aset harus berupa angka finite lebih dari 0.'
      USING ERRCODE = '23514';
  END IF;

  IF p_down_payment IS NULL
     OR p_down_payment IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_down_payment < 0
     OR p_down_payment >= p_asset_price THEN
    RAISE EXCEPTION 'Uang muka (DP) harus finite, >= 0, dan lebih kecil dari harga aset.'
      USING ERRCODE = '23514';
  END IF;

  IF p_principal_amount IS NULL
     OR p_principal_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_principal_amount <= 0
     OR pg_catalog.abs(p_principal_amount - (p_asset_price - p_down_payment)) > 0.01 THEN
    RAISE EXCEPTION 'Pokok pinjaman harus finite dan sama dengan harga aset dikurangi uang muka.'
      USING ERRCODE = '23514';
  END IF;

  IF p_tenor_months IS NULL OR p_tenor_months < 1 OR p_tenor_months > 600 THEN
    RAISE EXCEPTION 'Tenor kredit harus antara 1 sampai 600 bulan.'
      USING ERRCODE = '23514';
  END IF;

  IF p_calculation_method IS NULL OR p_calculation_method NOT IN ('FLAT', 'ANNUITY', 'EFFECTIVE') THEN
    RAISE EXCEPTION 'Metode perhitungan kredit tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF p_start_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal mulai kredit wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF p_periods IS NULL OR pg_catalog.jsonb_typeof(p_periods) <> 'array' THEN
    RAISE EXCEPTION 'Daftar periode bunga harus berupa array yang valid.'
      USING ERRCODE = '23514';
  END IF;

  v_period_count := pg_catalog.jsonb_array_length(p_periods);
  IF v_period_count < 1 THEN
    RAISE EXCEPTION 'Minimal satu periode bunga harus diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_periods) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) <> 'object'
  ) THEN
    RAISE EXCEPTION 'Setiap elemen periode bunga harus berupa objek JSON yang valid.'
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COALESCE(pg_catalog.sum(
      CASE
        WHEN (t.elem->>'duration_months') ~ '^[0-9]+$'
          AND pg_catalog.char_length(t.elem->>'duration_months') <= 9
        THEN (t.elem->>'duration_months')::bigint
        ELSE 0::bigint
      END
    ), 0::bigint),
    COALESCE(pg_catalog.bool_or(
      (t.elem->>'period_type') IS NULL
      OR (t.elem->>'period_type') NOT IN ('FIXED', 'FLOATING')
      OR (t.elem->>'duration_months') IS NULL
      OR (t.elem->>'duration_months') !~ '^[0-9]+$'
      OR pg_catalog.char_length(t.elem->>'duration_months') > 9
      OR CASE
           WHEN (t.elem->>'duration_months') ~ '^[0-9]+$'
             AND pg_catalog.char_length(t.elem->>'duration_months') <= 9
           THEN (t.elem->>'duration_months')::bigint < 1
                OR (t.elem->>'duration_months')::bigint > 600
           ELSE true
         END
      OR (t.elem->>'annual_rate') IS NULL
      OR (t.elem->>'annual_rate')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'annual_rate')::numeric < 0
      OR (t.elem->>'annual_rate')::numeric > 100
      OR (t.elem->>'period_order') IS NULL
      OR (t.elem->>'period_order') !~ '^[0-9]+$'
      OR pg_catalog.char_length(t.elem->>'period_order') > 9
      OR CASE
           WHEN (t.elem->>'period_order') ~ '^[0-9]+$'
             AND pg_catalog.char_length(t.elem->>'period_order') <= 9
           THEN (t.elem->>'period_order')::bigint <> t.ord
           ELSE true
         END
    ), false)
  INTO v_total_duration, v_invalid_period
  FROM pg_catalog.jsonb_array_elements(p_periods) WITH ORDINALITY AS t(elem, ord);

  IF v_invalid_period THEN
    RAISE EXCEPTION 'Terdapat periode bunga dengan jenis, urutan (1..N), durasi, atau suku bunga finite (0-100%%) yang tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF v_total_duration <> p_tenor_months::bigint THEN
    RAISE EXCEPTION 'Total durasi periode bunga (% bulan) harus sama persis dengan tenor kredit (% bulan).',
      v_total_duration, p_tenor_months
      USING ERRCODE = '23514';
  END IF;

  IF p_installments IS NULL OR pg_catalog.jsonb_typeof(p_installments) <> 'array' THEN
    RAISE EXCEPTION 'Daftar jadwal angsuran harus berupa array yang valid.'
      USING ERRCODE = '23514';
  END IF;

  v_installment_count := pg_catalog.jsonb_array_length(p_installments);
  IF v_installment_count <> p_tenor_months THEN
    RAISE EXCEPTION 'Jumlah jadwal angsuran (%) harus sama dengan tenor kredit (%).',
      v_installment_count, p_tenor_months
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_installments) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) <> 'object'
  ) THEN
    RAISE EXCEPTION 'Setiap elemen jadwal angsuran harus berupa objek JSON yang valid.'
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COALESCE(pg_catalog.bool_or(
      (t.elem->>'installment_number') IS NULL
      OR (t.elem->>'installment_number') !~ '^[0-9]+$'
      OR pg_catalog.char_length(t.elem->>'installment_number') > 9
      OR CASE
           WHEN (t.elem->>'installment_number') ~ '^[0-9]+$'
             AND pg_catalog.char_length(t.elem->>'installment_number') <= 9
           THEN (t.elem->>'installment_number')::bigint <> t.ord
           ELSE true
         END
      OR (t.elem->>'due_date') IS NULL
      OR (t.elem->>'due_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR (t.elem->>'principal_amount') IS NULL
      OR (t.elem->>'principal_amount')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'principal_amount')::numeric < 0
      OR (t.elem->>'interest_amount') IS NULL
      OR (t.elem->>'interest_amount')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'interest_amount')::numeric < 0
      OR (t.elem->>'installment_amount') IS NULL
      OR (t.elem->>'installment_amount')::numeric IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      OR (t.elem->>'installment_amount')::numeric <= 0
      OR pg_catalog.abs(
           ((t.elem->>'principal_amount')::numeric + (t.elem->>'interest_amount')::numeric)
           - (t.elem->>'installment_amount')::numeric
         ) > 0.01
    ), false),
    COALESCE(pg_catalog.sum((t.elem->>'principal_amount')::numeric), 0::numeric)
  INTO v_invalid_installment, v_sum_principal
  FROM pg_catalog.jsonb_array_elements(p_installments) WITH ORDINALITY AS t(elem, ord);

  IF v_invalid_installment THEN
    RAISE EXCEPTION 'Terdapat jadwal angsuran dengan urutan (1..tenor), tanggal YYYY-MM-DD, atau nominal finite (pokok + bunga = cicilan) yang tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF pg_catalog.abs(v_sum_principal - p_principal_amount) > 1.00 THEN
    RAISE EXCEPTION 'Total pokok pada jadwal angsuran (%) tidak sesuai dengan pokok pinjaman (%).',
      v_sum_principal, p_principal_amount
      USING ERRCODE = '23514';
  END IF;

  WITH parsed_dates AS (
    SELECT
      t.ord,
      (t.elem->>'due_date')::date AS due_dt,
      LAG((t.elem->>'due_date')::date) OVER (ORDER BY t.ord) AS prev_dt
    FROM pg_catalog.jsonb_array_elements(p_installments) WITH ORDINALITY AS t(elem, ord)
  )
  SELECT EXISTS (
    SELECT 1
    FROM parsed_dates
    WHERE (ord = 1 AND due_dt <= p_start_date)
       OR (prev_dt IS NOT NULL AND due_dt <= prev_dt)
  )
  INTO v_bad_date_order;

  IF v_bad_date_order THEN
    RAISE EXCEPTION 'Urutan tanggal jatuh tempo angsuran harus valid, setelah tanggal mulai, dan selalu meningkat setiap bulan.'
      USING ERRCODE = '23514';
  END IF;

  -- Hitung ekspektasi baris anak sebelum DELETE untuk mencegah silent 0-row DELETE akibat RLS
  SELECT COUNT(*)
  INTO v_expected_installments
  FROM public.credit_installments
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  SELECT COUNT(*)
  INTO v_expected_periods
  FROM public.credit_rate_periods
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  -- Update induk + verifikasi ROW_COUNT
  UPDATE public.credit_simulations
  SET
    name = v_clean_name,
    credit_type = p_credit_type,
    asset_price = p_asset_price,
    down_payment = p_down_payment,
    principal_amount = p_principal_amount,
    tenor_months = p_tenor_months,
    calculation_method = p_calculation_method,
    start_date = p_start_date
  WHERE id = p_simulation_id
    AND user_id = v_uid;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  IF v_affected_rows <> 1 THEN
    RAISE EXCEPTION 'Gagal memperbarui simulasi kredit (baris terubah: %). Periksa policy RLS UPDATE pada credit_simulations.',
      v_affected_rows
      USING ERRCODE = '42501';
  END IF;

  -- Hapus jadwal angsuran lama + verifikasi ROW_COUNT (cegah jadwal ganda!)
  DELETE FROM public.credit_installments
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  IF v_affected_rows <> v_expected_installments THEN
    RAISE EXCEPTION 'Gagal menghapus seluruh jadwal angsuran lama (diharapkan %, terhapus %). Periksa policy RLS DELETE dan privilege tabel credit_installments.',
      v_expected_installments, v_affected_rows
      USING ERRCODE = '42501';
  END IF;

  -- Hapus periode bunga lama + verifikasi ROW_COUNT (cegah periode ganda!)
  DELETE FROM public.credit_rate_periods
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  IF v_affected_rows <> v_expected_periods THEN
    RAISE EXCEPTION 'Gagal menghapus seluruh periode bunga lama (diharapkan %, terhapus %). Periksa policy RLS DELETE dan privilege tabel credit_rate_periods.',
      v_expected_periods, v_affected_rows
      USING ERRCODE = '42501';
  END IF;

  -- Insert periode & angsuran baru secara atomik
  INSERT INTO public.credit_rate_periods (
    simulation_id,
    user_id,
    period_order,
    period_type,
    duration_months,
    annual_rate
  )
  SELECT
    p_simulation_id,
    v_uid,
    (elem->>'period_order')::integer,
    elem->>'period_type',
    (elem->>'duration_months')::integer,
    (elem->>'annual_rate')::numeric
  FROM pg_catalog.jsonb_array_elements(p_periods) AS elem;

  INSERT INTO public.credit_installments (
    simulation_id,
    user_id,
    installment_number,
    due_date,
    principal_amount,
    interest_amount,
    installment_amount,
    status
  )
  SELECT
    p_simulation_id,
    v_uid,
    (elem->>'installment_number')::integer,
    (elem->>'due_date')::date,
    (elem->>'principal_amount')::numeric,
    (elem->>'interest_amount')::numeric,
    (elem->>'installment_amount')::numeric,
    'PENDING'
  FROM pg_catalog.jsonb_array_elements(p_installments) AS elem;

  RETURN p_simulation_id;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 3: RPC ATOMIK DELETE — public.delete_credit_simulation
-- -----------------------------------------------------------------------------
-- Urutan penghapusan eksplisit anak -> induk (`credit_installments` ->
-- `credit_rate_periods` -> `credit_simulations`) dilengkapi pemeriksaan
-- `GET DIAGNOSTICS ... ROW_COUNT` agar kegagalan RLS DELETE tidak pernah
-- diam-diam menghapus 0 baris.
CREATE OR REPLACE FUNCTION public.delete_credit_simulation(
  p_simulation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_sim_id uuid;
  v_has_paid boolean;
  v_expected_installments bigint;
  v_expected_periods bigint;
  v_affected_rows bigint;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk menghapus simulasi kredit.'
      USING ERRCODE = '42501';
  END IF;

  -- Kunci baris simulasi induk
  SELECT id
  INTO v_sim_id
  FROM public.credit_simulations
  WHERE id = p_simulation_id
    AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Simulasi kredit tidak ditemukan atau bukan milik pengguna.'
      USING ERRCODE = '42501';
  END IF;

  -- Kunci baris angsuran secara deterministik (ORDER BY id) sebelum cek v_has_paid
  PERFORM 1
  FROM public.credit_installments ci
  WHERE ci.simulation_id = p_simulation_id
    AND ci.user_id = v_uid
  ORDER BY ci.id
  FOR UPDATE;

  SELECT EXISTS (
    SELECT 1
    FROM public.credit_installments ci
    WHERE ci.simulation_id = p_simulation_id
      AND ci.user_id = v_uid
      AND (ci.status = 'PAID' OR ci.transaction_id IS NOT NULL)
    LIMIT 1
  )
  INTO v_has_paid;

  IF v_has_paid THEN
    RAISE EXCEPTION 'Simulasi kredit tidak dapat dihapus karena sudah memiliki cicilan yang dibayar (PAID).'
      USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*)
  INTO v_expected_installments
  FROM public.credit_installments
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  SELECT COUNT(*)
  INTO v_expected_periods
  FROM public.credit_rate_periods
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  DELETE FROM public.credit_installments
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  IF v_affected_rows <> v_expected_installments THEN
    RAISE EXCEPTION 'Gagal menghapus seluruh jadwal angsuran (diharapkan %, terhapus %). Periksa policy RLS DELETE pada credit_installments.',
      v_expected_installments, v_affected_rows
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.credit_rate_periods
  WHERE simulation_id = p_simulation_id
    AND user_id = v_uid;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  IF v_affected_rows <> v_expected_periods THEN
    RAISE EXCEPTION 'Gagal menghapus seluruh periode bunga (diharapkan %, terhapus %). Periksa policy RLS DELETE pada credit_rate_periods.',
      v_expected_periods, v_affected_rows
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.credit_simulations
  WHERE id = p_simulation_id
    AND user_id = v_uid;

  GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
  IF v_affected_rows <> 1 THEN
    RAISE EXCEPTION 'Gagal menghapus simulasi kredit (baris terhapus: %). Periksa policy RLS DELETE pada credit_simulations.',
      v_affected_rows
      USING ERRCODE = '42501';
  END IF;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 4: TRIGGER PELINDUNG CICILAN PAID (BEFORE DELETE & BEFORE UPDATE)
-- -----------------------------------------------------------------------------
-- 4.1 BEFORE DELETE: menolak penghapusan cicilan PAID / terhubung transaksi
--     oleh role `authenticated` (termasuk via jalur langsung PostgREST maupun
--     CASCADE). Tidak memengaruhi `pay_credit_installment` (tidak melakukan DELETE).
CREATE OR REPLACE FUNCTION public.credit_installments_guard_before_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (OLD.status = 'PAID' OR OLD.transaction_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Cicilan kredit yang sudah dibayar (PAID) tidak dapat dihapus.'
      USING ERRCODE = '42501';
  END IF;

  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER trg_credit_installments_guard_before_delete
  BEFORE DELETE ON public.credit_installments
  FOR EACH ROW
  EXECUTE FUNCTION public.credit_installments_guard_before_delete();


-- 4.2 BEFORE UPDATE: melindungi cicilan yang SUDAH PAID atau sudah terhubung
--     transaksi (`OLD.status = 'PAID' OR OLD.transaction_id IS NOT NULL`) dari
--     modifikasi langsung oleh `authenticated`:
--       - Menolak perubahan mundur dari PAID ke PENDING/OVERDUE/status lain.
--       - Menolak pengosongan/perubahan `transaction_id` & `paid_at`.
--       - Menolak perubahan `principal_amount`, `interest_amount`,
--         `installment_amount`, `due_date`, `installment_number`,
--         `simulation_id`, dan `user_id`.
--     Tetap mengizinkan transisi pembayaran normal PENDING -> PAID oleh
--     `pay_credit_installment` karena saat pembayaran berlangsung kondisi
--     `OLD.status = 'PAID' OR OLD.transaction_id IS NOT NULL` bernilai FALSE,
--     dan tanpa bergantung pada pemeriksaan nama fungsi pemanggil.
CREATE OR REPLACE FUNCTION public.credit_installments_guard_before_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    -- Cegah pemindahan kepemilikan atau induk simulasi pada cicilan apa pun
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.simulation_id IS DISTINCT FROM OLD.simulation_id THEN
      RAISE EXCEPTION 'Kepemilikan atau relasi simulasi pada cicilan kredit tidak dapat diubah.'
        USING ERRCODE = '42501';
    END IF;

    -- Setelah cicilan berstatus PAID atau terhubung dengan transaksi, seluruh
    -- data inti cicilan dan status pembayaran menjadi immutable bagi authenticated
    IF OLD.status = 'PAID' OR OLD.transaction_id IS NOT NULL THEN
      IF NEW.status IS DISTINCT FROM OLD.status
         OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
         OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
         OR NEW.principal_amount IS DISTINCT FROM OLD.principal_amount
         OR NEW.interest_amount IS DISTINCT FROM OLD.interest_amount
         OR NEW.installment_amount IS DISTINCT FROM OLD.installment_amount
         OR NEW.due_date IS DISTINCT FROM OLD.due_date
         OR NEW.installment_number IS DISTINCT FROM OLD.installment_number THEN
        RAISE EXCEPTION 'Cicilan kredit yang sudah dibayar (PAID) atau terhubung transaksi tidak dapat diubah.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_credit_installments_guard_before_update
  BEFORE UPDATE ON public.credit_installments
  FOR EACH ROW
  EXECUTE FUNCTION public.credit_installments_guard_before_update();


-- -----------------------------------------------------------------------------
-- BAGIAN 5: HAK EXECUTE FUNGSI RPC & TRIGGER (KEPUTUSAN TERKUNCI #2 & #5)
-- -----------------------------------------------------------------------------
-- User-facing RPCs: HANYA `authenticated` (cabut dari PUBLIC, anon, service_role)
REVOKE ALL ON FUNCTION public.create_credit_simulation(text, text, numeric, numeric, numeric, integer, text, date, jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_credit_simulation(text, text, numeric, numeric, numeric, integer, text, date, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.update_credit_simulation(uuid, text, text, numeric, numeric, numeric, integer, text, date, jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_credit_simulation(uuid, text, text, numeric, numeric, numeric, integer, text, date, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_credit_simulation(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_credit_simulation(uuid) TO authenticated;

-- Trigger functions: cabut EXECUTE dari seluruh role (mencegah `pg_default_acl`
-- memberi hak EXECUTE ke `authenticated`/`service_role`)
REVOKE ALL ON FUNCTION public.credit_installments_guard_before_delete() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.credit_installments_guard_before_update() FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- BAGIAN 5B (DIPINDAHKAN KE TAHAP B FASE 1 — KEPUTUSAN TERKUNCI #1)
-- -----------------------------------------------------------------------------
-- Definisi 113 baris `public.pay_credit_installment` telah diaudit penuh
-- (`docs/pay_credit_installment_baseline.sql`) dan urutan lock terkonfirmasi
-- bebas deadlock (`profiles -> credit_installments` vs `credit_simulations ->
-- credit_installments`).
-- Sesuai Keputusan Arsitektur Terkunci #1 (`docs/DESIGN_ATOMIC_BALANCE_C_PLUS_AND_MIGRATION_MAP.md`),
-- konversi `pay_credit_installment` ke `SECURITY DEFINER`, validasi
-- `p_payment_date >= opening_balances.effective_date`, dan
-- `REVOKE UPDATE ON TABLE public.credit_installments FROM authenticated`
-- digabungkan atomik pada Tahap B Fase 1 — TIDAK dieksekusi pada Tahap 3B.

COMMIT;


-- =============================================================================
-- BAGIAN 6: VERIFIKASI PASCA-MIGRASI (READ-ONLY)
-- =============================================================================
/*
-- 6.1 Pastikan 3 RPC + 2 fungsi trigger terpasang DAN `pay_credit_installment` tetap utuh
SELECT
  p.proname,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS security_definer,
  p.proconfig AS config
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'create_credit_simulation',
    'update_credit_simulation',
    'delete_credit_simulation',
    'credit_installments_guard_before_delete',
    'credit_installments_guard_before_update',
    'pay_credit_installment'
  )
ORDER BY p.proname;

-- 6.2 Verifikasi hak EXECUTE (PG 17-safe: pisahkan PUBLIC direct ACL vs pg_roles.oid)
--     Ekspektasi:
--       - 3 RPC baru: public_direct_exec=false, anon=false, authenticated=true, service_role=false
--       - 2 trigger fn: seluruhnya false
--       - pay_credit_installment: tidak tersentuh oleh Tahap 3B
SELECT
  p.proname,
  EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))) a
    WHERE a.grantee = 0
      AND a.privilege_type = 'EXECUTE'
  ) AS public_direct_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'), p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'), p.oid, 'EXECUTE') AS authenticated_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role'), p.oid, 'EXECUTE') AS service_role_exec,
  p.proacl::text AS raw_proacl
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'create_credit_simulation',
    'update_credit_simulation',
    'delete_credit_simulation',
    'credit_installments_guard_before_delete',
    'credit_installments_guard_before_update',
    'pay_credit_installment'
  )
ORDER BY p.proname;

-- 6.3 Verifikasi kedua trigger pelindung aktif pada public.credit_installments
SELECT tgrelid::regclass AS table_name, tgname, tgenabled, pg_catalog.pg_get_triggerdef(oid) AS definition
FROM pg_catalog.pg_trigger
WHERE NOT tgisinternal
  AND tgrelid = 'public.credit_installments'::regclass
ORDER BY tgname;

-- 6.3b Verifikasi index existing (`credit_installments_transaction_id_unique` &
--      `unique_simulation_installment`) tetap utuh dan TIDAK ada unique index
--      duplikat pada `transaction_id`
SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'credit_installments'
ORDER BY indexname;

-- 6.4 Pastikan seluruh data simulasi, cicilan, dan transaksi lama tetap utuh
SELECT COUNT(*) AS total_simulations FROM public.credit_simulations;
SELECT status, COUNT(*) AS total_installments FROM public.credit_installments GROUP BY status ORDER BY status;
*/


-- =============================================================================
-- BAGIAN 7: PROSEDUR ROLLBACK AMAN (NON-DESTRUKTIF)
-- =============================================================================
-- PERINGATAN PENTING:
--   - Rollback ini TIDAK menghapus satu pun baris `credit_simulations`,
--     `credit_rate_periods`, `credit_installments`, atau `transactions`.
--   - Menghapus 3 RPC & 2 trigger di bawah ini akan membuat tombol Create/Update/
--     Delete pada frontend Tahap 3B berhenti berfungsi sampai frontend juga
--     di-rollback atau fitur dihentikan sementara, serta mencabut proteksi
--     trigger BEFORE DELETE/UPDATE untuk cicilan PAID.
--   - Fungsi `public.pay_credit_installment` TIDAK disentuh oleh rollback ini.
-- =============================================================================
/*
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DROP TRIGGER IF EXISTS trg_credit_installments_guard_before_update ON public.credit_installments;
DROP FUNCTION IF EXISTS public.credit_installments_guard_before_update();

DROP TRIGGER IF EXISTS trg_credit_installments_guard_before_delete ON public.credit_installments;
DROP FUNCTION IF EXISTS public.credit_installments_guard_before_delete();

DROP FUNCTION IF EXISTS public.delete_credit_simulation(uuid);
DROP FUNCTION IF EXISTS public.update_credit_simulation(uuid, text, text, numeric, numeric, numeric, integer, text, date, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.create_credit_simulation(text, text, numeric, numeric, numeric, integer, text, date, jsonb, jsonb);

COMMIT;
*/
