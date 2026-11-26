-- =============================================================================
-- MYFINANCE — MODUL UTANG & PIUTANG (BUKUWARUNG + AKUNTANSIKU) — REVISI 1
-- DRAFT SQL TABEL `debts` & `debt_payments` + RLS + RPC PELUNASAN ATOMIK
-- =============================================================================
-- File       : docs/migrations/20261126_debts_receivables_draft.sql
-- Status     : DRAFT REVISI 1 — JANGAN DIJALANKAN OTOMATIS TANPA VALIDASI PG 17
--              DAN PERSETUJUAN EKSPLISIT USER
-- Target DB  : Supabase Production (`nxjwqqyuzktrhliaibbn`), PostgreSQL 17.11
-- Prasyarat  : Stage B (Alternatif C+) sudah aktif (`_lock_user_balance` &
--              `_calculate_user_balance` tersedia di schema `public`).
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: PREFLIGHT READ-ONLY
-- =============================================================================
/*
SELECT
  to_regclass('public.debts') AS existing_debts,
  to_regclass('public.debt_payments') AS existing_debt_payments,
  (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('_lock_user_balance', '_calculate_user_balance')) AS stage_b_helpers;
*/


-- =============================================================================
-- MULAI TRANSAKSI MIGRASI UTAMA (ATOMIK)
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- BAGIAN 1: TABEL `public.debts` & `public.debt_payments`
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.debts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('UTANG', 'PIUTANG')),
  counterparty_name text NOT NULL CHECK (
    pg_catalog.char_length(pg_catalog.btrim(counterparty_name)) BETWEEN 1 AND 100
  ),
  counterparty_phone text CHECK (
    counterparty_phone IS NULL OR pg_catalog.char_length(counterparty_phone) <= 30
  ),
  description text CHECK (
    description IS NULL OR pg_catalog.char_length(description) <= 300
  ),
  total_amount numeric(15,2) NOT NULL CHECK (total_amount > 0),
  paid_amount numeric(15,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0 AND paid_amount <= total_amount),
  due_date date,
  status text NOT NULL DEFAULT 'BELUM_LUNAS' CHECK (status IN ('BELUM_LUNAS', 'CICILAN', 'LUNAS')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT debts_status_paid_consistency_check CHECK (
    (status = 'BELUM_LUNAS' AND paid_amount = 0)
    OR (status = 'CICILAN' AND paid_amount > 0 AND paid_amount < total_amount)
    OR (status = 'LUNAS' AND paid_amount = total_amount)
  )
);

CREATE INDEX IF NOT EXISTS debts_user_status_due_idx
  ON public.debts (user_id, status, due_date);

CREATE TABLE IF NOT EXISTS public.debt_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_id uuid NOT NULL REFERENCES public.debts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount numeric(15,2) NOT NULL CHECK (amount > 0),
  payment_date date NOT NULL DEFAULT CURRENT_DATE,
  note text CHECK (note IS NULL OR pg_catalog.char_length(note) <= 300),
  transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS debt_payments_debt_date_idx
  ON public.debt_payments (debt_id, payment_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS debt_payments_transaction_id_unique
  ON public.debt_payments (transaction_id)
  WHERE transaction_id IS NOT NULL;


-- -----------------------------------------------------------------------------
-- BAGIAN 2: TRIGGER PELINDUNG `public.debts` (CEGAH MANIPULASI LANGSUNG PAID/STATUS)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.debts_guard_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
BEGIN
  NEW.counterparty_name := pg_catalog.btrim(NEW.counterparty_name);
  IF NEW.counterparty_phone IS NOT NULL THEN
    NEW.counterparty_phone := NULLIF(pg_catalog.btrim(NEW.counterparty_phone), '');
  END IF;
  IF NEW.description IS NOT NULL THEN
    NEW.description := NULLIF(pg_catalog.btrim(NEW.description), '');
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND (NEW.paid_amount <> 0 OR NEW.status <> 'BELUM_LUNAS') THEN
      RAISE EXCEPTION 'Catatan utang/piutang baru harus dimulai dengan status BELUM_LUNAS dan paid_amount = 0.'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  NEW.updated_at := pg_catalog.now();

  -- Saat dipanggil oleh authenticated secara langsung (bukan via RPC SECURITY DEFINER),
  -- tolak manipulasi paid_amount/status/user_id/kind atau total_amount jika sudah ada pembayaran
  IF current_user = 'authenticated' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Kepemilikan catatan utang/piutang tidak dapat diubah.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Status pembayaran hanya dapat diperbarui melalui proses catat pembayaran resmi.'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.paid_amount > 0
       AND (NEW.total_amount IS DISTINCT FROM OLD.total_amount
            OR NEW.kind IS DISTINCT FROM OLD.kind) THEN
      RAISE EXCEPTION 'Nominal total atau jenis utang/piutang yang sudah memiliki cicilan tidak dapat diubah.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_debts_guard_before_write
  BEFORE INSERT OR UPDATE ON public.debts
  FOR EACH ROW
  EXECUTE FUNCTION public.debts_guard_before_write();

CREATE OR REPLACE FUNCTION public.debts_guard_before_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
VOLATILE
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'authenticated' AND OLD.paid_amount > 0 THEN
    RAISE EXCEPTION 'Catatan utang/piutang yang sudah memiliki riwayat pembayaran tidak dapat dihapus.'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER trg_debts_guard_before_delete
  BEFORE DELETE ON public.debts
  FOR EACH ROW
  EXECUTE FUNCTION public.debts_guard_before_delete();


-- -----------------------------------------------------------------------------
-- BAGIAN 3: ROW LEVEL SECURITY (RLS) PADA `debts` & `debt_payments`
-- -----------------------------------------------------------------------------
ALTER TABLE public.debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_payments ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'debts' AND policyname = 'debts_select_own'
  ) THEN
    CREATE POLICY debts_select_own ON public.debts
      FOR SELECT TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND ((SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'debts' AND policyname = 'debts_insert_own'
  ) THEN
    CREATE POLICY debts_insert_own ON public.debts
      FOR INSERT TO authenticated
      WITH CHECK (
        user_id = (SELECT auth.uid())
        AND ((SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'debts' AND policyname = 'debts_update_own'
  ) THEN
    CREATE POLICY debts_update_own ON public.debts
      FOR UPDATE TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND ((SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE)
      )
      WITH CHECK (
        user_id = (SELECT auth.uid())
        AND ((SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'debts' AND policyname = 'debts_delete_own'
  ) THEN
    CREATE POLICY debts_delete_own ON public.debts
      FOR DELETE TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND ((SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'debt_payments' AND policyname = 'debt_payments_select_own'
  ) THEN
    CREATE POLICY debt_payments_select_own ON public.debt_payments
      FOR SELECT TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND ((SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE)
      );
  END IF;
END
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 4: RPC ATOMIK PELUNASAN — public.record_debt_payment (`SECURITY DEFINER`)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_debt_payment(
  p_debt_id uuid,
  p_amount numeric,
  p_payment_date date DEFAULT CURRENT_DATE,
  p_note text DEFAULT NULL,
  p_sync_transaction boolean DEFAULT true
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
  v_debt record;
  v_remaining numeric;
  v_new_paid numeric;
  v_new_status text;
  v_effective_date date;
  v_has_ob boolean;
  v_balance numeric;
  v_tx_id uuid;
  v_payment_id uuid;
  v_tx_type text;
  v_tx_desc text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk mencatat pembayaran utang/piutang.'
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

  IF p_debt_id IS NULL THEN
    RAISE EXCEPTION 'ID catatan utang/piutang wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  IF p_amount IS NULL
     OR p_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal pembayaran harus berupa angka finite lebih dari 0.'
      USING ERRCODE = '23514';
  END IF;

  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal pembayaran wajib diisi.'
      USING ERRCODE = '23514';
  END IF;

  -- Hierarki Lock Global #1: kunci saldo pengguna sebelum mutasi debts/transactions
  PERFORM public._lock_user_balance(v_uid);

  SELECT *
  INTO v_debt
  FROM public.debts d
  WHERE d.id = p_debt_id
    AND d.user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catatan utang/piutang tidak ditemukan atau bukan milik pengguna.'
      USING ERRCODE = '42501';
  END IF;

  IF v_debt.status = 'LUNAS' THEN
    RAISE EXCEPTION 'Catatan utang/piutang ini sudah berstatus LUNAS.'
      USING ERRCODE = '23514';
  END IF;

  v_remaining := v_debt.total_amount - v_debt.paid_amount;
  IF p_amount > v_remaining THEN
    RAISE EXCEPTION 'Nominal pembayaran (Rp%) melebihi sisa tagihan (Rp%).',
      p_amount, v_remaining
      USING ERRCODE = '23514';
  END IF;

  v_tx_id := NULL;
  IF COALESCE(p_sync_transaction, true) IS TRUE THEN
    SELECT ob.effective_date
    INTO v_effective_date
    FROM public.opening_balances ob
    WHERE ob.user_id = v_uid;
    v_has_ob := FOUND;

    IF v_debt.kind = 'UTANG' THEN
      v_tx_type := 'PENGELUARAN';
      v_tx_desc := 'Pembayaran utang ke ' || v_debt.counterparty_name;
      IF v_has_ob AND p_payment_date < v_effective_date THEN
        RAISE EXCEPTION 'Tanggal pembayaran utang (%) tidak boleh lebih awal dari tanggal efektif saldo awal (%).',
          p_payment_date, v_effective_date
          USING ERRCODE = '23514';
      END IF;
      v_balance := public._calculate_user_balance(v_uid);
      IF v_balance < p_amount THEN
        RAISE EXCEPTION 'Saldo tidak mencukupi untuk membayar utang. Saldo tersedia: Rp%, nominal: Rp%.',
          v_balance, p_amount
          USING ERRCODE = '23514';
      END IF;
    ELSE
      v_tx_type := 'PEMASUKAN';
      v_tx_desc := 'Penerimaan piutang dari ' || v_debt.counterparty_name;
    END IF;

    IF NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '') IS NOT NULL THEN
      v_tx_desc := v_tx_desc || ' — ' || pg_catalog.btrim(p_note);
    END IF;

    INSERT INTO public.transactions (
      user_id,
      type,
      amount,
      transaction_date,
      description
    )
    VALUES (
      v_uid,
      v_tx_type,
      p_amount,
      p_payment_date,
      v_tx_desc
    )
    RETURNING id INTO v_tx_id;
  END IF;

  v_new_paid := v_debt.paid_amount + p_amount;
  IF v_new_paid >= v_debt.total_amount THEN
    v_new_paid := v_debt.total_amount;
    v_new_status := 'LUNAS';
  ELSE
    v_new_status := 'CICILAN';
  END IF;

  INSERT INTO public.debt_payments (
    debt_id,
    user_id,
    amount,
    payment_date,
    note,
    transaction_id
  )
  VALUES (
    p_debt_id,
    v_uid,
    p_amount,
    p_payment_date,
    NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''),
    v_tx_id
  )
  RETURNING id INTO v_payment_id;

  UPDATE public.debts
  SET
    paid_amount = v_new_paid,
    status = v_new_status,
    updated_at = pg_catalog.now()
  WHERE id = p_debt_id
    AND user_id = v_uid;

  RETURN v_payment_id;
END;
$$;


-- -----------------------------------------------------------------------------
-- BAGIAN 5: PRIVILEGE TABEL & FUNGSI (KEPUTUSAN TERKUNCI #2 & #5)
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.debts FROM PUBLIC, anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.debts FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.debts TO authenticated;

REVOKE ALL ON TABLE public.debt_payments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.debt_payments TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.debts_guard_before_write() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.debts_guard_before_delete() FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_debt_payment(uuid, numeric, date, text, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_debt_payment(uuid, numeric, date, text, boolean) TO authenticated;

COMMIT;


-- =============================================================================
-- BAGIAN 6: VERIFIKASI PASCA-MIGRASI (READ-ONLY)
-- =============================================================================
/*
SELECT tablename, rowsecurity
FROM pg_catalog.pg_tables
WHERE schemaname = 'public' AND tablename IN ('debts', 'debt_payments')
ORDER BY tablename;

SELECT
  p.proname,
  p.prosecdef AS security_definer,
  EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))) a
    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) AS public_direct_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'), p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'), p.oid, 'EXECUTE') AS authenticated_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role'), p.oid, 'EXECUTE') AS service_role_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('debts_guard_before_write', 'debts_guard_before_delete', 'record_debt_payment')
ORDER BY p.proname;
*/


-- =============================================================================
-- BAGIAN 7: ROLLBACK (HANYA JIKA 0 DATA UTANG/PIUTANG)
-- =============================================================================
/*
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DROP FUNCTION IF EXISTS public.record_debt_payment(uuid, numeric, date, text, boolean);
DROP TABLE IF EXISTS public.debt_payments;
DROP TABLE IF EXISTS public.debts;
DROP FUNCTION IF EXISTS public.debts_guard_before_write();
DROP FUNCTION IF EXISTS public.debts_guard_before_delete();
COMMIT;
*/
