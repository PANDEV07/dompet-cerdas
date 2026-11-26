-- =============================================================================
-- MYFINANCE — TAHAP B FASE 1 (4A) — REVISI 1
-- DRAFT SQL INTEGRITAS SALDO ATOMIK (ALTERNATIF C+) + BAGIAN 5B ATOMIK
-- =============================================================================
-- File       : docs/migrations/20261126_atomic_balance_c_plus_phase1_draft.sql
-- Status     : DRAFT REVISI 1 — JANGAN DIJALANKAN OTOMATIS TANPA VALIDASI PG 17
--              DAN PERSETUJUAN EKSPLISIT USER
-- Target DB  : Supabase Production (`nxjwqqyuzktrhliaibbn`), PostgreSQL 17.11
-- Referensi  : docs/DESIGN_ATOMIC_BALANCE_C_PLUS_AND_MIGRATION_MAP.md (Revisi 2)
--              docs/pay_credit_installment_baseline.sql (113 baris)
--
-- Ruang Lingkup Fase 1 (4A):
--   1. Helper internal:
--      - `public._lock_user_balance(uuid)` (advisory xact lock + guard read committed)
--      - `public._calculate_user_balance(uuid)` (rumus tunggal opening_balances + tx)
--   2. 6 RPC user-facing `SECURITY DEFINER`, `VOLATILE`, `SET search_path = ''`:
--      - `public.create_transaction(...)`
--      - `public.update_transaction(...)`
--      - `public.delete_transaction(...)`
--      - `public.update_transaction_receipt(...)`
--      - `public.upsert_opening_balance(...)`
--      - `public.pay_credit_installment(...)` (upgrade ke SECURITY DEFINER + lock
--        saldo + cek `profiles.is_active IS TRUE` + rumus `opening_balances` +
--        tolak `p_payment_date < effective_date` + kategori `is_system IS TRUE`)
--   3. Perkerasan trigger eksisting `public.set_opening_balance_updated_at()`.
--   4. Lapisan 2 (Defense-in-Depth): 6 trigger `AFTER STATEMENT VOLATILE` dengan
--      transition tables (`REFERENCING NEW/OLD TABLE`) pada `public.transactions`
--      dan `public.opening_balances` (pengecualian `ON DELETE CASCADE` dari
--      `auth.users`, early-exit non-finansial pada `UPDATE`).
--   5. Pengaturan privilege eksplisit (Keputusan Terkunci #1, #2, #5):
--      - 6 RPC user-facing: `EXECUTE` HANYA untuk `authenticated` (cabut dari
--        `PUBLIC, anon, service_role`).
--      - 2 helper + 7 fungsi trigger: cabut `EXECUTE` dari `PUBLIC, anon,
--        authenticated, service_role`.
--      - Bagian 5B atomik: `REVOKE UPDATE ON TABLE public.credit_installments
--        FROM authenticated, anon, PUBLIC, service_role;`
--      - Tutup DML langsung `service_role`, `anon`, `PUBLIC` pada
--        `public.transactions` & `public.opening_balances` (`authenticated` tetap
--        memiliki DML sementara hingga Deploy 4B & Fase 2 / 4C selesai).
--   6. Index komposit non-transaksional (DI LUAR BEGIN..COMMIT):
--      - `CREATE INDEX CONCURRENTLY IF NOT EXISTS transactions_user_date_idx
--        ON public.transactions (user_id, transaction_date);`
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: PREFLIGHT READ-ONLY (WAJIB LULUS SEBELUM EKSEKUSI)
-- =============================================================================
/*
-- 0.1 Verifikasi prasyarat Tahap 0A, 1B, 2B, 3B sudah aktif
SELECT
  (SELECT count(*) FROM public.categories WHERE name = 'Cicilan Kredit' AND type = 'PENGELUARAN' AND is_system IS TRUE) AS cicilan_sys_cat,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name LIKE 'receipt_%') AS receipt_cols,
  (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('create_credit_simulation', 'update_credit_simulation', 'delete_credit_simulation')) AS credit_rpcs,
  (SELECT count(*) FROM public.credit_installments ci JOIN public.transactions t ON t.id = ci.transaction_id
   JOIN public.opening_balances ob ON ob.user_id = ci.user_id WHERE t.transaction_date < ob.effective_date) AS paid_before_eff;

-- 0.2 Pastikan tidak ada konflik nama fungsi baru
SELECT p.proname
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    '_lock_user_balance',
    '_calculate_user_balance',
    'create_transaction',
    'update_transaction',
    'delete_transaction',
    'update_transaction_receipt',
    'upsert_opening_balance',
    'transactions_balance_guard_after_insert',
    'transactions_balance_guard_after_update',
    'transactions_balance_guard_after_delete',
    'opening_balances_balance_guard_after_insert',
    'opening_balances_balance_guard_after_update',
    'opening_balances_balance_guard_after_delete'
  );
*/


-- =============================================================================
-- MULAI TRANSAKSI MIGRASI UTAMA FASE 1 (ATOMIK)
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- BAGIAN 1: HELPER INTERNAL (LOCK & KALKULASI SALDO TUNGGAL)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lock_user_balance(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID tidak boleh kosong saat mengunci saldo.'
      USING ERRCODE = '22004';
  END IF;

  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Operasi integritas saldo wajib berjalan pada tingkat isolasi READ COMMITTED.'
      USING ERRCODE = '25001';
  END IF;

  -- Namespace 1-argumen bigint terpisah 100% dari lock 2-argumen Tahap 1B
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('myfinance:balance:' || p_user_id::text, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._calculate_user_balance(p_user_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_ob_amount numeric;
  v_effective_date date;
  v_has_ob boolean;
  v_tx_net numeric;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID tidak boleh kosong saat menghitung saldo.'
      USING ERRCODE = '22004';
  END IF;

  SELECT ob.amount, ob.effective_date
  INTO v_ob_amount, v_effective_date
  FROM public.opening_balances ob
  WHERE ob.user_id = p_user_id;

  v_has_ob := FOUND;

  IF v_has_ob THEN
    SELECT COALESCE(
      pg_catalog.sum(
        CASE
          WHEN t.type = 'PEMASUKAN' THEN t.amount
          WHEN t.type = 'PENGELUARAN' THEN -t.amount
          ELSE 0::numeric
        END
      ),
      0::numeric
    )
    INTO v_tx_net
    FROM public.transactions t
    WHERE t.user_id = p_user_id
      AND t.transaction_date >= v_effective_date;

    RETURN v_ob_amount + v_tx_net;
  END IF;

  SELECT COALESCE(
    pg_catalog.sum(
      CASE
        WHEN t.type = 'PEMASUKAN' THEN t.amount
        WHEN t.type = 'PENGELUARAN' THEN -t.amount
        ELSE 0::numeric
      END
    ),
    0::numeric
  )
  INTO v_tx_net
  FROM public.transactions t
  WHERE t.user_id = p_user_id;

  RETURN v_tx_net;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 2: 6 RPC USER-FACING (`SECURITY DEFINER`, `VOLATILE`, `search_path = ''`)
-- -----------------------------------------------------------------------------

-- 2.1 public.create_transaction
CREATE OR REPLACE FUNCTION public.create_transaction(
  p_type text,
  p_amount numeric,
  p_transaction_date date,
  p_category_id uuid DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_payment_method text DEFAULT NULL,
  p_receipt_path text DEFAULT NULL,
  p_receipt_mime_type text DEFAULT NULL,
  p_receipt_size integer DEFAULT NULL,
  p_receipt_uploaded_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_is_active boolean;
  v_cat_type text;
  v_effective_date date;
  v_has_ob boolean;
  v_balance_before numeric;
  v_delta numeric;
  v_balance_after numeric;
  v_tx_id uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk mencatat transaksi.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.is_active
  INTO v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun pengguna tidak aktif atau tidak memiliki izin.'
      USING ERRCODE = '42501';
  END IF;

  IF p_type IS NULL OR p_type NOT IN ('PEMASUKAN', 'PENGELUARAN') THEN
    RAISE EXCEPTION 'Jenis transaksi tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF p_amount IS NULL
     OR p_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal transaksi harus berupa angka finite lebih dari 0.'
      USING ERRCODE = '23514';
  END IF;

  IF p_transaction_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal transaksi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  -- Lock saldo pengguna di baris paling awal sebelum baca/tulis tabel finansial
  PERFORM public._lock_user_balance(v_uid);

  IF p_category_id IS NOT NULL THEN
    SELECT c.type
    INTO v_cat_type
    FROM public.categories c
    WHERE c.id = p_category_id
      AND (c.is_system IS TRUE OR c.user_id = v_uid);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kategori tidak ditemukan atau bukan milik pengguna.'
        USING ERRCODE = '23514';
    END IF;

    IF v_cat_type <> p_type THEN
      RAISE EXCEPTION 'Kategori tidak sesuai dengan jenis transaksi.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT ob.effective_date
  INTO v_effective_date
  FROM public.opening_balances ob
  WHERE ob.user_id = v_uid;
  v_has_ob := FOUND;

  v_balance_before := public._calculate_user_balance(v_uid);

  IF v_has_ob AND p_transaction_date < v_effective_date THEN
    v_delta := 0::numeric;
  ELSIF p_type = 'PEMASUKAN' THEN
    v_delta := p_amount;
  ELSE
    v_delta := -p_amount;
  END IF;

  v_balance_after := v_balance_before + v_delta;

  IF v_delta < 0 AND v_balance_after < 0 THEN
    RAISE EXCEPTION 'Saldo tidak mencukupi. Saldo tersedia: Rp%, nominal pengeluaran: Rp%.',
      v_balance_before, p_amount
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.transactions (
    user_id,
    type,
    amount,
    category_id,
    description,
    payment_method,
    transaction_date,
    receipt_path,
    receipt_mime_type,
    receipt_size,
    receipt_uploaded_at
  )
  VALUES (
    v_uid,
    p_type,
    p_amount,
    p_category_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), ''),
    p_payment_method,
    p_transaction_date,
    p_receipt_path,
    p_receipt_mime_type,
    p_receipt_size,
    p_receipt_uploaded_at
  )
  RETURNING id INTO v_tx_id;

  RETURN v_tx_id;
END;
$$;


-- 2.2 public.update_transaction
CREATE OR REPLACE FUNCTION public.update_transaction(
  p_transaction_id uuid,
  p_type text,
  p_amount numeric,
  p_transaction_date date,
  p_category_id uuid DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_payment_method text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_is_active boolean;
  v_old record;
  v_cat_type text;
  v_effective_date date;
  v_has_ob boolean;
  v_balance_before numeric;
  v_old_impact numeric;
  v_new_impact numeric;
  v_net_delta numeric;
  v_balance_after numeric;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk memperbarui transaksi.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.is_active
  INTO v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun pengguna tidak aktif atau tidak memiliki izin.'
      USING ERRCODE = '42501';
  END IF;

  IF p_transaction_id IS NULL THEN
    RAISE EXCEPTION 'ID transaksi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF p_type IS NULL OR p_type NOT IN ('PEMASUKAN', 'PENGELUARAN') THEN
    RAISE EXCEPTION 'Jenis transaksi tidak valid.'
      USING ERRCODE = '23514';
  END IF;

  IF p_amount IS NULL
     OR p_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal transaksi harus berupa angka finite lebih dari 0.'
      USING ERRCODE = '23514';
  END IF;

  IF p_transaction_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal transaksi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  PERFORM public._lock_user_balance(v_uid);

  SELECT *
  INTO v_old
  FROM public.transactions t
  WHERE t.id = p_transaction_id
    AND t.user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi tidak ditemukan atau bukan milik pengguna.'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.credit_installments ci
    WHERE ci.transaction_id = p_transaction_id
  ) THEN
    RAISE EXCEPTION 'Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat diubah.'
      USING ERRCODE = '23514';
  END IF;

  IF p_type = 'PEMASUKAN' AND v_old.receipt_path IS NOT NULL THEN
    RAISE EXCEPTION 'Hapus nota terlebih dahulu sebelum mengubah transaksi menjadi pemasukan.'
      USING ERRCODE = '23514';
  END IF;

  IF p_category_id IS NOT NULL THEN
    SELECT c.type
    INTO v_cat_type
    FROM public.categories c
    WHERE c.id = p_category_id
      AND (c.is_system IS TRUE OR c.user_id = v_uid);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kategori tidak ditemukan atau bukan milik pengguna.'
        USING ERRCODE = '23514';
    END IF;

    IF v_cat_type <> p_type THEN
      RAISE EXCEPTION 'Kategori tidak sesuai dengan jenis transaksi.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT ob.effective_date
  INTO v_effective_date
  FROM public.opening_balances ob
  WHERE ob.user_id = v_uid;
  v_has_ob := FOUND;

  v_balance_before := public._calculate_user_balance(v_uid);

  IF v_has_ob AND v_old.transaction_date < v_effective_date THEN
    v_old_impact := 0::numeric;
  ELSIF v_old.type = 'PEMASUKAN' THEN
    v_old_impact := v_old.amount;
  ELSE
    v_old_impact := -v_old.amount;
  END IF;

  IF v_has_ob AND p_transaction_date < v_effective_date THEN
    v_new_impact := 0::numeric;
  ELSIF p_type = 'PEMASUKAN' THEN
    v_new_impact := p_amount;
  ELSE
    v_new_impact := -p_amount;
  END IF;

  v_net_delta := v_new_impact - v_old_impact;
  v_balance_after := v_balance_before + v_net_delta;

  IF v_net_delta < 0 AND v_balance_after < 0 THEN
    RAISE EXCEPTION 'Saldo tidak mencukupi untuk perubahan transaksi ini. Saldo setelah perubahan akan menjadi negatif (Rp%).',
      v_balance_after
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.transactions
  SET
    type = p_type,
    amount = p_amount,
    category_id = p_category_id,
    description = NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), ''),
    payment_method = COALESCE(p_payment_method, payment_method),
    transaction_date = p_transaction_date
  WHERE id = p_transaction_id
    AND user_id = v_uid;

  RETURN p_transaction_id;
END;
$$;


-- 2.3 public.delete_transaction
CREATE OR REPLACE FUNCTION public.delete_transaction(
  p_transaction_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_is_active boolean;
  v_old record;
  v_effective_date date;
  v_has_ob boolean;
  v_balance_before numeric;
  v_old_impact numeric;
  v_net_delta numeric;
  v_balance_after numeric;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk menghapus transaksi.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.is_active
  INTO v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun pengguna tidak aktif atau tidak memiliki izin.'
      USING ERRCODE = '42501';
  END IF;

  IF p_transaction_id IS NULL THEN
    RAISE EXCEPTION 'ID transaksi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  PERFORM public._lock_user_balance(v_uid);

  SELECT *
  INTO v_old
  FROM public.transactions t
  WHERE t.id = p_transaction_id
    AND t.user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi tidak ditemukan atau bukan milik pengguna.'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.credit_installments ci
    WHERE ci.transaction_id = p_transaction_id
  ) THEN
    RAISE EXCEPTION 'Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat dihapus langsung.'
      USING ERRCODE = '23514';
  END IF;

  SELECT ob.effective_date
  INTO v_effective_date
  FROM public.opening_balances ob
  WHERE ob.user_id = v_uid;
  v_has_ob := FOUND;

  v_balance_before := public._calculate_user_balance(v_uid);

  IF v_has_ob AND v_old.transaction_date < v_effective_date THEN
    v_old_impact := 0::numeric;
  ELSIF v_old.type = 'PEMASUKAN' THEN
    v_old_impact := v_old.amount;
  ELSE
    v_old_impact := -v_old.amount;
  END IF;

  v_net_delta := -v_old_impact;
  v_balance_after := v_balance_before + v_net_delta;

  IF v_net_delta < 0 AND v_balance_after < 0 THEN
    RAISE EXCEPTION 'Transaksi pemasukan ini tidak dapat dihapus karena akan membuat saldo menjadi negatif (Rp%).',
      v_balance_after
      USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.transactions
  WHERE id = p_transaction_id
    AND user_id = v_uid;

  RETURN p_transaction_id;
END;
$$;


-- 2.4 public.update_transaction_receipt
--     Mengubah HANYA 4 kolom `receipt_*`; diizinkan pada transaksi pengeluaran
--     termasuk transaksi cicilan kredit `PAID`.
CREATE OR REPLACE FUNCTION public.update_transaction_receipt(
  p_transaction_id uuid,
  p_receipt_path text DEFAULT NULL,
  p_receipt_mime_type text DEFAULT NULL,
  p_receipt_size integer DEFAULT NULL,
  p_receipt_uploaded_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_is_active boolean;
  v_old_type text;
  v_is_clearing boolean;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk memperbarui nota transaksi.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.is_active
  INTO v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun pengguna tidak aktif atau tidak memiliki izin.'
      USING ERRCODE = '42501';
  END IF;

  IF p_transaction_id IS NULL THEN
    RAISE EXCEPTION 'ID transaksi wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  PERFORM public._lock_user_balance(v_uid);

  SELECT t.type
  INTO v_old_type
  FROM public.transactions t
  WHERE t.id = p_transaction_id
    AND t.user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi tidak ditemukan atau bukan milik pengguna.'
      USING ERRCODE = '42501';
  END IF;

  v_is_clearing := (
    p_receipt_path IS NULL
    AND p_receipt_mime_type IS NULL
    AND p_receipt_size IS NULL
    AND p_receipt_uploaded_at IS NULL
  );

  IF NOT v_is_clearing AND v_old_type <> 'PENGELUARAN' THEN
    RAISE EXCEPTION 'Upload nota hanya tersedia untuk transaksi pengeluaran.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.transactions
  SET
    receipt_path = p_receipt_path,
    receipt_mime_type = p_receipt_mime_type,
    receipt_size = p_receipt_size,
    receipt_uploaded_at = p_receipt_uploaded_at
  WHERE id = p_transaction_id
    AND user_id = v_uid;

  RETURN p_transaction_id;
END;
$$;


-- 2.5 public.upsert_opening_balance
CREATE OR REPLACE FUNCTION public.upsert_opening_balance(
  p_amount numeric,
  p_effective_date date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_is_active boolean;
  v_tx_net numeric;
  v_new_balance numeric;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk mengatur saldo awal.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.is_active
  INTO v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun pengguna tidak aktif atau tidak memiliki izin.'
      USING ERRCODE = '42501';
  END IF;

  IF p_amount IS NULL
     OR p_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_amount < 0 THEN
    RAISE EXCEPTION 'Saldo awal harus berupa angka finite >= 0.'
      USING ERRCODE = '23514';
  END IF;

  IF p_effective_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal efektif saldo awal wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  PERFORM public._lock_user_balance(v_uid);

  SELECT COALESCE(
    pg_catalog.sum(
      CASE
        WHEN t.type = 'PEMASUKAN' THEN t.amount
        WHEN t.type = 'PENGELUARAN' THEN -t.amount
        ELSE 0::numeric
      END
    ),
    0::numeric
  )
  INTO v_tx_net
  FROM public.transactions t
  WHERE t.user_id = v_uid
    AND t.transaction_date >= p_effective_date;

  v_new_balance := p_amount + v_tx_net;

  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'Saldo awal dan tanggal efektif tersebut menghasilkan saldo akhir negatif (Rp%).',
      v_new_balance
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.opening_balances (user_id, amount, effective_date)
  VALUES (v_uid, p_amount, p_effective_date)
  ON CONFLICT (user_id) DO UPDATE
  SET
    amount = EXCLUDED.amount,
    effective_date = EXCLUDED.effective_date;
END;
$$;


-- 2.6 public.pay_credit_installment (UPGRADE ATOMIK + BAGIAN 5B + KEPUTUSAN #1 & #3)
CREATE OR REPLACE FUNCTION public.pay_credit_installment(
  p_installment_id uuid,
  p_payment_date date DEFAULT CURRENT_DATE,
  p_payment_method text DEFAULT 'TRANSFER'::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_is_active boolean;
  v_installment record;
  v_effective_date date;
  v_has_ob boolean;
  v_category_id uuid;
  v_transaction_id uuid;
  v_balance numeric;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Silakan login terlebih dahulu.'
      USING ERRCODE = '42501';
  END IF;

  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal pembayaran cicilan wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  -- Hierarki Lock Global #1: kunci saldo pengguna sebelum profiles & credit_installments
  PERFORM public._lock_user_balance(v_user_id);

  -- Hierarki Lock Global #2: kunci profil & pastikan akun aktif
  SELECT p.is_active
  INTO v_is_active
  FROM public.profiles p
  WHERE p.id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profil pengguna tidak ditemukan.'
      USING ERRCODE = '42501';
  END IF;

  IF v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun pengguna tidak aktif atau tidak memiliki izin.'
      USING ERRCODE = '42501';
  END IF;

  -- Hierarki Lock Global #4: kunci angsuran milik pengguna
  SELECT *
  INTO v_installment
  FROM public.credit_installments ci
  WHERE ci.id = p_installment_id
    AND ci.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Angsuran tidak ditemukan.'
      USING ERRCODE = '42501';
  END IF;

  IF v_installment.status = 'PAID'
     OR v_installment.transaction_id IS NOT NULL THEN
    RAISE EXCEPTION 'Angsuran ini sudah dibayar.'
      USING ERRCODE = '23514';
  END IF;

  -- Keputusan Terkunci #3: tolak pembayaran cicilan bertanggal < effective_date
  SELECT ob.effective_date
  INTO v_effective_date
  FROM public.opening_balances ob
  WHERE ob.user_id = v_user_id;
  v_has_ob := FOUND;

  IF v_has_ob AND p_payment_date < v_effective_date THEN
    RAISE EXCEPTION 'Tanggal pembayaran cicilan (%) tidak boleh lebih awal dari tanggal efektif saldo awal (%).',
      p_payment_date, v_effective_date
      USING ERRCODE = '23514';
  END IF;

  -- Hitung saldo aktual memakai rumus tunggal (_calculate_user_balance)
  v_balance := public._calculate_user_balance(v_user_id);

  IF v_balance < v_installment.installment_amount THEN
    RAISE EXCEPTION 'Saldo tidak mencukupi. Saldo tersedia: Rp%, cicilan: Rp%',
      v_balance,
      v_installment.installment_amount
      USING ERRCODE = '23514';
  END IF;

  -- Cari kategori sistem Cicilan Kredit
  SELECT c.id
  INTO v_category_id
  FROM public.categories c
  WHERE c.name = 'Cicilan Kredit'
    AND c.type = 'PENGELUARAN'
    AND c.is_system IS TRUE
  LIMIT 1;

  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'Kategori Cicilan Kredit belum tersedia.'
      USING ERRCODE = '23514';
  END IF;

  -- Catat pengeluaran
  INSERT INTO public.transactions (
    user_id,
    category_id,
    transaction_date,
    type,
    description,
    payment_method,
    amount
  )
  VALUES (
    v_user_id,
    v_category_id,
    p_payment_date,
    'PENGELUARAN',
    'Pembayaran cicilan kredit ke-' || v_installment.installment_number,
    p_payment_method,
    v_installment.installment_amount
  )
  RETURNING id INTO v_transaction_id;

  -- Tandai angsuran sudah dibayar
  UPDATE public.credit_installments
  SET
    status = 'PAID',
    paid_at = pg_catalog.now(),
    transaction_id = v_transaction_id
  WHERE id = p_installment_id
    AND user_id = v_user_id;

  RETURN v_transaction_id;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 3: PERKERASAN TRIGGER EKSISTING `set_opening_balance_updated_at`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_opening_balance_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 4: LAPISAN 2 (DEFENSE-IN-DEPTH) — 6 TRIGGER AFTER STATEMENT VOLATILE
-- -----------------------------------------------------------------------------

-- 4.1 transactions AFTER INSERT
CREATE OR REPLACE FUNCTION public.transactions_balance_guard_after_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_effective_date date;
  v_has_ob boolean;
  v_delta numeric;
  v_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM new_rows) THEN
    RETURN NULL;
  END IF;

  FOR v_uid IN
    SELECT DISTINCT nr.user_id
    FROM new_rows nr
    ORDER BY nr.user_id ASC
  LOOP
    PERFORM public._lock_user_balance(v_uid);

    SELECT ob.effective_date
    INTO v_effective_date
    FROM public.opening_balances ob
    WHERE ob.user_id = v_uid;
    v_has_ob := FOUND;

    SELECT COALESCE(
      pg_catalog.sum(
        CASE
          WHEN v_has_ob AND nr.transaction_date < v_effective_date THEN 0::numeric
          WHEN nr.type = 'PEMASUKAN' THEN nr.amount
          WHEN nr.type = 'PENGELUARAN' THEN -nr.amount
          ELSE 0::numeric
        END
      ),
      0::numeric
    )
    INTO v_delta
    FROM new_rows nr
    WHERE nr.user_id = v_uid;

    IF v_delta < 0 THEN
      v_balance := public._calculate_user_balance(v_uid);
      IF v_balance < 0 THEN
        RAISE EXCEPTION 'Saldo tidak mencukupi. Operasi menyebabkan saldo akhir menjadi negatif (Rp%).',
          v_balance
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER trg_transactions_balance_guard_after_insert
  AFTER INSERT ON public.transactions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.transactions_balance_guard_after_insert();


-- 4.2 transactions AFTER UPDATE (early-exit bila hanya metadata non-finansial yang berubah)
CREATE OR REPLACE FUNCTION public.transactions_balance_guard_after_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_effective_date date;
  v_has_ob boolean;
  v_old_impact numeric;
  v_new_impact numeric;
  v_net_delta numeric;
  v_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM new_rows) AND NOT EXISTS (SELECT 1 FROM old_rows) THEN
    RETURN NULL;
  END IF;

  -- Early-exit cepat untuk update non-finansial (mis. receipt_*, description, category_id, payment_method)
  IF NOT EXISTS (
    SELECT 1 FROM (
      SELECT id, user_id, type, amount, transaction_date FROM new_rows
      EXCEPT
      SELECT id, user_id, type, amount, transaction_date FROM old_rows
    ) diff
  ) THEN
    RETURN NULL;
  END IF;

  FOR v_uid IN
    SELECT DISTINCT u.user_id
    FROM (
      SELECT user_id FROM old_rows
      UNION
      SELECT user_id FROM new_rows
    ) u
    ORDER BY u.user_id ASC
  LOOP
    PERFORM public._lock_user_balance(v_uid);

    SELECT ob.effective_date
    INTO v_effective_date
    FROM public.opening_balances ob
    WHERE ob.user_id = v_uid;
    v_has_ob := FOUND;

    SELECT COALESCE(
      pg_catalog.sum(
        CASE
          WHEN v_has_ob AND r.transaction_date < v_effective_date THEN 0::numeric
          WHEN r.type = 'PEMASUKAN' THEN r.amount
          WHEN r.type = 'PENGELUARAN' THEN -r.amount
          ELSE 0::numeric
        END
      ),
      0::numeric
    )
    INTO v_old_impact
    FROM old_rows r
    WHERE r.user_id = v_uid;

    SELECT COALESCE(
      pg_catalog.sum(
        CASE
          WHEN v_has_ob AND r.transaction_date < v_effective_date THEN 0::numeric
          WHEN r.type = 'PEMASUKAN' THEN r.amount
          WHEN r.type = 'PENGELUARAN' THEN -r.amount
          ELSE 0::numeric
        END
      ),
      0::numeric
    )
    INTO v_new_impact
    FROM new_rows r
    WHERE r.user_id = v_uid;

    v_net_delta := v_new_impact - v_old_impact;

    IF v_net_delta < 0 THEN
      v_balance := public._calculate_user_balance(v_uid);
      IF v_balance < 0 THEN
        RAISE EXCEPTION 'Saldo tidak mencukupi. Perubahan transaksi menyebabkan saldo akhir menjadi negatif (Rp%).',
          v_balance
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER trg_transactions_balance_guard_after_update
  AFTER UPDATE ON public.transactions
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.transactions_balance_guard_after_update();


-- 4.3 transactions AFTER DELETE (pengecualian ON DELETE CASCADE dari auth.users)
CREATE OR REPLACE FUNCTION public.transactions_balance_guard_after_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_effective_date date;
  v_has_ob boolean;
  v_old_impact numeric;
  v_net_delta numeric;
  v_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM old_rows) THEN
    RETURN NULL;
  END IF;

  FOR v_uid IN
    SELECT DISTINCT r.user_id
    FROM old_rows r
    ORDER BY r.user_id ASC
  LOOP
    -- Kecualikan ON DELETE CASCADE saat akun di auth.users dihapus
    IF NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = v_uid) THEN
      CONTINUE;
    END IF;

    PERFORM public._lock_user_balance(v_uid);

    SELECT ob.effective_date
    INTO v_effective_date
    FROM public.opening_balances ob
    WHERE ob.user_id = v_uid;
    v_has_ob := FOUND;

    SELECT COALESCE(
      pg_catalog.sum(
        CASE
          WHEN v_has_ob AND r.transaction_date < v_effective_date THEN 0::numeric
          WHEN r.type = 'PEMASUKAN' THEN r.amount
          WHEN r.type = 'PENGELUARAN' THEN -r.amount
          ELSE 0::numeric
        END
      ),
      0::numeric
    )
    INTO v_old_impact
    FROM old_rows r
    WHERE r.user_id = v_uid;

    v_net_delta := -v_old_impact;

    IF v_net_delta < 0 THEN
      v_balance := public._calculate_user_balance(v_uid);
      IF v_balance < 0 THEN
        RAISE EXCEPTION 'Penghapusan transaksi pemasukan ditolak karena menyebabkan saldo akhir menjadi negatif (Rp%).',
          v_balance
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER trg_transactions_balance_guard_after_delete
  AFTER DELETE ON public.transactions
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.transactions_balance_guard_after_delete();


-- 4.4 opening_balances AFTER INSERT
CREATE OR REPLACE FUNCTION public.opening_balances_balance_guard_after_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM new_rows) THEN
    RETURN NULL;
  END IF;

  FOR v_uid IN
    SELECT DISTINCT nr.user_id
    FROM new_rows nr
    ORDER BY nr.user_id ASC
  LOOP
    PERFORM public._lock_user_balance(v_uid);
    v_balance := public._calculate_user_balance(v_uid);
    IF v_balance < 0 THEN
      RAISE EXCEPTION 'Saldo awal dan tanggal efektif tersebut menghasilkan saldo akhir negatif (Rp%).',
        v_balance
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER trg_opening_balances_balance_guard_after_insert
  AFTER INSERT ON public.opening_balances
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.opening_balances_balance_guard_after_insert();


-- 4.5 opening_balances AFTER UPDATE
CREATE OR REPLACE FUNCTION public.opening_balances_balance_guard_after_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM new_rows) AND NOT EXISTS (SELECT 1 FROM old_rows) THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM (
      SELECT user_id, amount, effective_date FROM new_rows
      EXCEPT
      SELECT user_id, amount, effective_date FROM old_rows
    ) diff
  ) THEN
    RETURN NULL;
  END IF;

  FOR v_uid IN
    SELECT DISTINCT u.user_id
    FROM (
      SELECT user_id FROM old_rows
      UNION
      SELECT user_id FROM new_rows
    ) u
    ORDER BY u.user_id ASC
  LOOP
    PERFORM public._lock_user_balance(v_uid);
    v_balance := public._calculate_user_balance(v_uid);
    IF v_balance < 0 THEN
      RAISE EXCEPTION 'Perubahan saldo awal menghasilkan saldo akhir negatif (Rp%).',
        v_balance
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER trg_opening_balances_balance_guard_after_update
  AFTER UPDATE ON public.opening_balances
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.opening_balances_balance_guard_after_update();


-- 4.6 opening_balances AFTER DELETE (pengecualian ON DELETE CASCADE dari auth.users)
CREATE OR REPLACE FUNCTION public.opening_balances_balance_guard_after_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM old_rows) THEN
    RETURN NULL;
  END IF;

  FOR v_uid IN
    SELECT DISTINCT r.user_id
    FROM old_rows r
    ORDER BY r.user_id ASC
  LOOP
    IF NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = v_uid) THEN
      CONTINUE;
    END IF;

    PERFORM public._lock_user_balance(v_uid);
    v_balance := public._calculate_user_balance(v_uid);
    IF v_balance < 0 THEN
      RAISE EXCEPTION 'Penghapusan saldo awal ditolak karena menyebabkan saldo akhir menjadi negatif (Rp%).',
        v_balance
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER trg_opening_balances_balance_guard_after_delete
  AFTER DELETE ON public.opening_balances
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.opening_balances_balance_guard_after_delete();


-- -----------------------------------------------------------------------------
-- BAGIAN 5: PRIVILEGE FUNGSI & TABEL (KEPUTUSAN TERKUNCI #1, #2, #5)
-- -----------------------------------------------------------------------------

-- 5.1 Helper internal & seluruh fungsi trigger: cabut EXECUTE dari seluruh role
REVOKE ALL ON FUNCTION public._lock_user_balance(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._calculate_user_balance(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_opening_balance_updated_at() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.transactions_balance_guard_after_insert() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.transactions_balance_guard_after_update() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.transactions_balance_guard_after_delete() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.opening_balances_balance_guard_after_insert() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.opening_balances_balance_guard_after_update() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.opening_balances_balance_guard_after_delete() FROM PUBLIC, anon, authenticated, service_role;

-- 5.2 6 RPC user-facing: EXECUTE HANYA untuk `authenticated`
REVOKE ALL ON FUNCTION public.create_transaction(text, numeric, date, uuid, text, text, text, text, integer, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_transaction(text, numeric, date, uuid, text, text, text, text, integer, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.update_transaction(uuid, text, numeric, date, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_transaction(uuid, text, numeric, date, uuid, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_transaction(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_transaction(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.update_transaction_receipt(uuid, text, text, integer, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_transaction_receipt(uuid, text, text, integer, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_opening_balance(numeric, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_opening_balance(numeric, date) TO authenticated;

REVOKE ALL ON FUNCTION public.pay_credit_installment(uuid, date, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pay_credit_installment(uuid, date, text) TO authenticated;

-- 5.3 Bagian 5B (Atomik dalam Fase 1): cabut UPDATE langsung pada credit_installments
REVOKE UPDATE ON TABLE public.credit_installments FROM authenticated, anon, PUBLIC, service_role;

-- 5.4 Cabut DML & DDL-adjacent `service_role`, `anon`, `PUBLIC` pada transactions & opening_balances
--     (`authenticated` tetap menyimpan SELECT/INSERT/UPDATE/DELETE sementara sampai Fase 2 / 4C!)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.transactions, public.opening_balances
  FROM service_role, anon, PUBLIC;

COMMIT;


-- =============================================================================
-- BAGIAN 6: INDEX KOMPOSIT NON-TRANSAKSIONAL (JALANKAN TERPISAH — 1 STATEMENT TUNGGAL)
-- =============================================================================
-- PENTING PostgreSQL 17: JANGAN gabungkan dengan `SET lock_timeout` dalam satu
-- multi-statement query karena PostgreSQL membungkus multi-statement ke dalam
-- blok transaksi implisit yang menolak `CREATE INDEX CONCURRENTLY`.
/*
CREATE INDEX CONCURRENTLY IF NOT EXISTS transactions_user_date_idx
  ON public.transactions (user_id, transaction_date);
*/


-- =============================================================================
-- BAGIAN 7: VERIFIKASI PASCA-MIGRASI FASE 1 (READ-ONLY)
-- =============================================================================
/*
-- 7.1 Verifikasi seluruh 15 fungsi (6 RPC SECURITY DEFINER + 2 helper + 7 trigger fn)
SELECT
  p.proname,
  p.prosecdef AS security_definer,
  p.provolatile AS volatility,
  p.proconfig AS config,
  EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))) a
    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) AS public_direct_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'), p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'), p.oid, 'EXECUTE') AS authenticated_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role'), p.oid, 'EXECUTE') AS service_role_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    '_lock_user_balance',
    '_calculate_user_balance',
    'create_transaction',
    'update_transaction',
    'delete_transaction',
    'update_transaction_receipt',
    'upsert_opening_balance',
    'pay_credit_installment',
    'set_opening_balance_updated_at',
    'transactions_balance_guard_after_insert',
    'transactions_balance_guard_after_update',
    'transactions_balance_guard_after_delete',
    'opening_balances_balance_guard_after_insert',
    'opening_balances_balance_guard_after_update',
    'opening_balances_balance_guard_after_delete'
  )
ORDER BY p.proname;

-- 7.2 Verifikasi seluruh 6 trigger saldo aktif (tgenabled = 'O')
SELECT c.relname AS table_name, t.tgname, t.tgenabled, pg_catalog.pg_get_triggerdef(t.oid) AS def
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND n.nspname = 'public'
  AND c.relname IN ('transactions', 'opening_balances')
ORDER BY c.relname, t.tgname;

-- 7.3 Verifikasi table grants pasca-Fase 1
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

-- 7.4 Verifikasi index CONCURRENTLY valid (indisvalid = true)
SELECT c.relname AS index_name, i.indisvalid, i.indisready
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'transactions_user_date_idx';
*/


-- =============================================================================
-- BAGIAN 8: PROSEDUR ROLLBACK FASE 1 (NON-DESTRUKTIF, 0 DATA HILANG)
-- =============================================================================
-- CATATAN: Bila melakukan rollback Fase 1, kembalikan pula definisi verbatim
-- `public.pay_credit_installment` dari `docs/pay_credit_installment_baseline.sql`
-- (SECURITY INVOKER) SEBELUM/BERSAMAAN mengembalikan GRANT UPDATE credit_installments.
/*
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DROP TRIGGER IF EXISTS trg_transactions_balance_guard_after_insert ON public.transactions;
DROP TRIGGER IF EXISTS trg_transactions_balance_guard_after_update ON public.transactions;
DROP TRIGGER IF EXISTS trg_transactions_balance_guard_after_delete ON public.transactions;
DROP TRIGGER IF EXISTS trg_opening_balances_balance_guard_after_insert ON public.opening_balances;
DROP TRIGGER IF EXISTS trg_opening_balances_balance_guard_after_update ON public.opening_balances;
DROP TRIGGER IF EXISTS trg_opening_balances_balance_guard_after_delete ON public.opening_balances;

DROP FUNCTION IF EXISTS public.transactions_balance_guard_after_insert();
DROP FUNCTION IF EXISTS public.transactions_balance_guard_after_update();
DROP FUNCTION IF EXISTS public.transactions_balance_guard_after_delete();
DROP FUNCTION IF EXISTS public.opening_balances_balance_guard_after_insert();
DROP FUNCTION IF EXISTS public.opening_balances_balance_guard_after_update();
DROP FUNCTION IF EXISTS public.opening_balances_balance_guard_after_delete();

DROP FUNCTION IF EXISTS public.create_transaction(text, numeric, date, uuid, text, text, text, text, integer, timestamptz);
DROP FUNCTION IF EXISTS public.update_transaction(uuid, text, numeric, date, uuid, text, text);
DROP FUNCTION IF EXISTS public.delete_transaction(uuid);
DROP FUNCTION IF EXISTS public.update_transaction_receipt(uuid, text, text, integer, timestamptz);
DROP FUNCTION IF EXISTS public.upsert_opening_balance(numeric, date);

-- Catatan: jalankan ulang isi verbatim docs/pay_credit_installment_baseline.sql di sini
-- sebelum mengembalikan GRANT UPDATE credit_installments TO authenticated;
GRANT UPDATE ON TABLE public.credit_installments TO authenticated, service_role;

DROP FUNCTION IF EXISTS public._calculate_user_balance(uuid);
DROP FUNCTION IF EXISTS public._lock_user_balance(uuid);

COMMIT;
*/
