-- =============================================================================
-- MYFINANCE — TAHAP 2B (REVISI 3): DRAFT SQL MIGRASI UPLOAD NOTA PENGELUARAN
-- =============================================================================
-- File       : docs/migrations/20261122_transaction_receipts_draft.sql
-- Status     : DRAFT REVISI 3 — BELUM DIEKSEKUSI (JANGAN DIJALANKAN OTOMATIS TANPA PRA-AUDIT & PERSETUJUAN)
-- Target DB  : Supabase PostgreSQL 17.11 (schema public & storage)
-- Catatan    : Migrasi ini TERPISAH dari migrasi kategori hybrid Stage 1B
--              (docs/migrations/20261121_categories_hybrid_draft.sql).
--
-- Catatan Perubahan Revisi 3 (Perbaikan Syntax Error PG 17 — 24 November 2026):
--   1. Mengganti 3 pasangan `pg_catalog.position(substr in str)` menjadi
--      `pg_catalog.strpos(str, substr)` pada CHECK constraint
--      `transactions_receipt_path_owner_check` serta cabang `CREATE POLICY` dan
--      `ALTER POLICY` milik `transaction_receipts_insert_own`. Di grammar SQL
--      PostgreSQL 17, `POSITION(substr IN str)` adalah sintaks keyword standar SQL
--      yang tidak boleh diberi prefix `pg_catalog.` (ERROR 42601), sedangkan
--      `pg_catalog.strpos(str, substr)` adalah fungsi schema-qualified yang valid.
--   2. Tidak mengubah ruang lingkup migrasi, aturan validasi path (`..` dan `\`),
--      regex nama file, konfigurasi bucket, Storage RLS policies, maupun rollback.
--
-- Catatan Perubahan Revisi 2 (Audit Kesiapan Stage 2B — 24 November 2026):
--   1. Menambahkan `SET LOCAL lock_timeout = '5s'` dan `SET LOCAL statement_timeout = '30s'`
--      pada transaksi migrasi utama serta kedua blok rollback (Opsi A & Opsi B).
--   2. Menambahkan assertion eksplisit bahwa `storage.objects.relrowsecurity = true`
--      sebelum pembuatan/penyelarasan Storage RLS policies.
--   3. Menyelaraskan ketiga Storage RLS policies (`SELECT`, `INSERT`, `DELETE`) dengan
--      pola produksi (`(SELECT auth.uid())::text` dan wajib `profiles.is_active IS TRUE`).
--   4. Memperketat policy `INSERT` pada `storage.objects` dengan regex eksak
--      `{uid}/{uuid}.(jpg|jpeg|png|pdf)` yang konsisten dengan `transactions_receipt_path_owner_check`.
--   5. Memperbaiki Rollback Opsi A: menghapus `DELETE FROM storage.buckets` langsung yang
--      diblokir trigger `storage.buckets.protect_buckets_delete` (ERRCODE 42501) di PG 17,
--      dan mendokumentasikan penghapusan bucket kosong via Supabase Storage API / Dashboard UI.
--   6. Melengkapi query verifikasi Bagian 5 (cek `storage.objects.relrowsecurity = true`
--      dan 0 policy `UPDATE`/`anon`/`PUBLIC` pada bucket `transaction-receipts`).
--
-- Ringkasan Keputusan Bisnis:
--   1. Private bucket  : `transaction-receipts` (`public = false`).
--   2. Batas ukuran    : 5 MB (5.242.880 byte).
--   3. Format file     : JPG/JPEG (`image/jpeg`), PNG (`image/png`), PDF (`application/pdf`).
--   4. Metadata nota   : 4 kolom nullable pada `public.transactions`
--                        (`receipt_path`, `receipt_mime_type`, `receipt_size`, `receipt_uploaded_at`).
--   5. Transaksi `PEMASUKAN` dilarang memiliki nota (CHECK constraint DB).
--   6. `receipt_path` wajib berada di folder `user_id` pemilik transaksi dengan format
--      `{user_id}/{uuid}.{ext}` (mencegah path traversal & cross-user linking).
--   7. Storage RLS hanya memberi SELECT, INSERT, DELETE untuk role `authenticated`
--      dengan `profiles.is_active IS TRUE` pada bucket `transaction-receipts`, folder
--      pertama = `(SELECT auth.uid())::text`, dan format path eksak saat INSERT.
--   8. Policy UPDATE pada `storage.objects` SENGAJA TIDAK DIBERIKAN karena penggantian
--      nota memakai pola objek immutable: upload UUID baru -> update DB -> hapus file lama.
--   9. Transaksi cicilan kredit (`PENGELUARAN`) boleh dilampiri nota; kolom inti cicilan
--      tetap tidak tersentuh oleh migrasi ini.
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: QUERY PRA-MIGRASI (READ-ONLY — JALANKAN LEBIH DULU SEBELUM MIGRASI)
-- =============================================================================
/*
-- 0.1 Cek kolom & constraint existing pada public.transactions
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'transactions'
ORDER BY ordinal_position;

SELECT conname, contype, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.transactions'::regclass
ORDER BY conname;

-- 0.2 Cek apakah bucket `transaction-receipts` sudah ada
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'transaction-receipts';

-- 0.3 Pastikan RLS aktif pada storage.objects & catat policy existing untuk bucket ini
SELECT c.relname, c.relrowsecurity AS rls_enabled
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'storage' AND c.relname = 'objects';

SELECT policyname, permissive, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND (
    qual ILIKE '%transaction-receipts%'
    OR with_check ILIKE '%transaction-receipts%'
  )
ORDER BY cmd, policyname;
*/


-- =============================================================================
-- MULAI TRANSAKSI MIGRASI UTAMA (ATOMIK)
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- BAGIAN 1: TAMBAH 4 KOLOM METADATA NOTA PADA public.transactions (IDEMPOTENT)
-- -----------------------------------------------------------------------------
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS receipt_path text NULL,
  ADD COLUMN IF NOT EXISTS receipt_mime_type text NULL,
  ADD COLUMN IF NOT EXISTS receipt_size integer NULL,
  ADD COLUMN IF NOT EXISTS receipt_uploaded_at timestamptz NULL;


-- -----------------------------------------------------------------------------
-- BAGIAN 2: CHECK CONSTRAINTS INTEGRITAS NOTA PADA public.transactions
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- 2.1 Aturan all-or-null: keempat kolom metadata nota harus semuanya NULL
  --     atau semuanya terisi bersama-sama.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND conname = 'transactions_receipt_all_or_null_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_receipt_all_or_null_check CHECK (
        (
          receipt_path IS NULL
          AND receipt_mime_type IS NULL
          AND receipt_size IS NULL
          AND receipt_uploaded_at IS NULL
        )
        OR
        (
          receipt_path IS NOT NULL
          AND receipt_mime_type IS NOT NULL
          AND receipt_size IS NOT NULL
          AND receipt_uploaded_at IS NOT NULL
        )
      );
  END IF;

  -- 2.2 Transaksi PEMASUKAN tidak dapat memiliki nota (hanya PENGELUARAN).
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND conname = 'transactions_receipt_expense_only_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_receipt_expense_only_check CHECK (
        receipt_path IS NULL OR type = 'PENGELUARAN'
      );
  END IF;

  -- 2.3 Path nota wajib berada di folder user_id transaksi dengan pola
  --     `{user_id}/{uuid}.{ext}` (tanpa path traversal `..` atau backslash).
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND conname = 'transactions_receipt_path_owner_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_receipt_path_owner_check CHECK (
        receipt_path IS NULL
        OR (
          pg_catalog.strpos(receipt_path, '..') = 0
          AND pg_catalog.strpos(receipt_path, '\') = 0
          AND receipt_path ~ (
            '^' || user_id::text ||
            '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(jpg|jpeg|png|pdf)$'
          )
        )
      );
  END IF;

  -- 2.4 MIME type yang diizinkan: image/jpeg, image/png, application/pdf.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND conname = 'transactions_receipt_mime_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_receipt_mime_check CHECK (
        receipt_mime_type IS NULL
        OR receipt_mime_type IN ('image/jpeg', 'image/png', 'application/pdf')
      );
  END IF;

  -- 2.5 Ukuran file wajib antara 1 byte sampai 5 MB (5.242.880 byte).
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.transactions'::regclass
      AND conname = 'transactions_receipt_size_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_receipt_size_check CHECK (
        receipt_size IS NULL
        OR receipt_size BETWEEN 1 AND 5242880
      );
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- BAGIAN 3: PRIVATE BUCKET `transaction-receipts` (IDEMPOTENT)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'transaction-receipts',
  'transaction-receipts',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;


-- -----------------------------------------------------------------------------
-- BAGIAN 4: STORAGE RLS POLICIES PADA storage.objects (SELECT, INSERT, DELETE)
-- -----------------------------------------------------------------------------
-- CATATAN KEAMANAN:
--   - Assertion Bagian 4.0 memastikan `storage.objects.relrowsecurity = true`
--     sebelum policy dibuat/diperbarui (menghentikan migrasi jika RLS tidak aktif).
--   - Policy `UPDATE` SENGAJA TIDAK DIBERIKAN karena penggantian nota memakai
--     alur immutable: upload file UUID baru -> update metadata DB -> hapus file lama.
--   - Seluruh 3 policy membatasi bucket = 'transaction-receipts', folder pertama
--     `(storage.foldername(name))[1]` = `(SELECT auth.uid())::text`, dan mewajibkan
--     `profiles.is_active IS TRUE` (selaras dengan RLS `transactions`,
--     `opening_balances`, dan `categories`).
--   - Khusus `INSERT`, nama objek dibatasi ketat dengan regex eksak
--     `{uid}/{uuid}.(jpg|jpeg|png|pdf)` agar konsisten dengan
--     `transactions_receipt_path_owner_check` dan mencegah path traversal maupun
--     subfolder liar.
--   - Role `anon` dan `PUBLIC` tidak diberi akses policy apa pun.

-- 4.0 Assertion eksplisit: pastikan RLS aktif pada storage.objects
DO $$
DECLARE
  v_rls_enabled boolean;
BEGIN
  SELECT c.relrowsecurity
  INTO v_rls_enabled
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage'
    AND c.relname = 'objects';

  IF v_rls_enabled IS DISTINCT FROM true THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: Row Level Security (RLS) pada storage.objects tidak aktif (relrowsecurity=%). '
      'Pastikan RLS aktif pada storage.objects sebelum membuat policy bucket transaction-receipts.',
      COALESCE(v_rls_enabled::text, '<NOT FOUND>');
  END IF;
END $$;

DO $$
BEGIN
  -- 4.1 SELECT: hanya objek milik sendiri (profil aktif; dibutuhkan untuk createSignedUrl)
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'transaction_receipts_select_own'
  ) THEN
    CREATE POLICY transaction_receipts_select_own
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'transaction-receipts'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY transaction_receipts_select_own
      ON storage.objects
      TO authenticated
      USING (
        bucket_id = 'transaction-receipts'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;

  -- 4.2 INSERT: hanya boleh upload ke folder auth.uid() sendiri (profil aktif)
  --             dengan format nama eksak `{uid}/{uuid}.(jpg|jpeg|png|pdf)`
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'transaction_receipts_insert_own'
  ) THEN
    CREATE POLICY transaction_receipts_insert_own
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'transaction-receipts'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
        AND pg_catalog.strpos(name, '..') = 0
        AND pg_catalog.strpos(name, '\') = 0
        AND name ~ (
          '^' || (SELECT auth.uid())::text ||
          '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(jpg|jpeg|png|pdf)$'
        )
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY transaction_receipts_insert_own
      ON storage.objects
      TO authenticated
      WITH CHECK (
        bucket_id = 'transaction-receipts'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
        AND pg_catalog.strpos(name, '..') = 0
        AND pg_catalog.strpos(name, '\') = 0
        AND name ~ (
          '^' || (SELECT auth.uid())::text ||
          '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(jpg|jpeg|png|pdf)$'
        )
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;

  -- 4.3 DELETE: hanya boleh menghapus objek di folder auth.uid() sendiri (profil aktif)
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'transaction_receipts_delete_own'
  ) THEN
    CREATE POLICY transaction_receipts_delete_own
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'transaction-receipts'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY transaction_receipts_delete_own
      ON storage.objects
      TO authenticated
      USING (
        bucket_id = 'transaction-receipts'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;
END $$;

COMMIT;


-- =============================================================================
-- BAGIAN 5: VERIFIKASI PASCA-MIGRASI (READ-ONLY)
-- =============================================================================
/*
-- 5.1 Pastikan 4 kolom metadata nota ada pada public.transactions dan nullable
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'transactions'
  AND column_name IN (
    'receipt_path',
    'receipt_mime_type',
    'receipt_size',
    'receipt_uploaded_at'
  )
ORDER BY column_name;

-- 5.2 Pastikan 5 CHECK constraint nota terpasang pada public.transactions
SELECT conname, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.transactions'::regclass
  AND conname IN (
    'transactions_receipt_all_or_null_check',
    'transactions_receipt_expense_only_check',
    'transactions_receipt_path_owner_check',
    'transactions_receipt_mime_check',
    'transactions_receipt_size_check'
  )
ORDER BY conname;

-- 5.3 Pastikan bucket private dengan limit 5 MB dan 3 MIME yang diizinkan
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'transaction-receipts';

-- 5.4 Pastikan hanya ada 3 policy (SELECT, INSERT, DELETE) untuk {authenticated}
--     yang memuat cek `profiles.is_active`, `(SELECT auth.uid())`, dan regex eksak pada INSERT
SELECT policyname, permissive, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname IN (
    'transaction_receipts_select_own',
    'transaction_receipts_insert_own',
    'transaction_receipts_delete_own'
  )
ORDER BY cmd, policyname;

-- 5.4b Pastikan RLS aktif pada storage.objects dan 0 policy UPDATE / anon / PUBLIC
--      atau policy tak terduga lain pada bucket `transaction-receipts`
SELECT c.relname, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'storage' AND c.relname = 'objects';

SELECT policyname, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND (
    qual ILIKE '%transaction-receipts%'
    OR with_check ILIKE '%transaction-receipts%'
  )
  AND (
    cmd = 'UPDATE'
    OR roles && ARRAY['anon', 'public']::name[]
    OR policyname NOT IN (
      'transaction_receipts_select_own',
      'transaction_receipts_insert_own',
      'transaction_receipts_delete_own'
    )
  )
ORDER BY cmd, policyname;

-- 5.5 Pastikan seluruh transaksi lama tetap utuh (tidak ada perubahan jumlah/saldo)
SELECT type, COUNT(*) AS total_rows, SUM(amount) AS total_amount
FROM public.transactions
GROUP BY type
ORDER BY type;
*/


-- =============================================================================
-- BAGIAN 6: PROSEDUR ROLLBACK TERKONTROL
-- =============================================================================
-- PERINGATAN PENTING:
--   - Rollback PENUH (Opsi A) TIDAK BOLEH menghapus file nota pengguna secara
--     massal. Hard guard akan MEMBATALKAN rollback penuh jika ditemukan >= 1
--     baris transaksi dengan `receipt_path IS NOT NULL` ATAU >= 1 objek file di
--     bucket `transaction-receipts`.
--   - Pada Supabase PostgreSQL 17, trigger `storage.buckets.protect_buckets_delete`
--     (`storage.protect_delete()`) secara eksplisit memblokir `DELETE FROM storage.buckets`
--     langsung melalui SQL (ERRCODE 42501). Oleh karena itu, transaksi SQL Opsi A
--     hanya mencabut 3 Storage RLS policies, 5 CHECK constraint, dan 4 kolom DB;
--     penghapusan bucket kosong `transaction-receipts` dilakukan terpisah melalui
--     Supabase Storage API (`deleteBucket('transaction-receipts')`) atau
--     Supabase Dashboard -> Storage UI setelah transaksi SQL berhasil di-commit.
--   - Jika sudah ada nota pengguna, gunakan Opsi B (Feature Freeze Non-Destruktif)
--     untuk menghentikan upload/hapus baru sambil mempertahankan akses lihat nota
--     dan seluruh file pengguna secara utuh.
-- =============================================================================

/*
-- ---------------------------------------------------------------------------
-- OPSI A: ROLLBACK PENUH (HANYA JIKA BELUM ADA NOTA DI DB MAUPUN STORAGE)
-- Langkah 1: Jalankan transaksi SQL ini untuk mencabut policy, constraint, dan kolom.
-- Langkah 2 (pasca-COMMIT): Hapus bucket kosong `transaction-receipts` melalui
--            Supabase Dashboard -> Storage -> `transaction-receipts` -> Delete bucket
--            atau Storage API `supabase.storage.deleteBucket('transaction-receipts')`.
--            JANGAN menjalankan `DELETE FROM storage.buckets` langsung lewat SQL.
-- ---------------------------------------------------------------------------
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_has_receipt_col boolean;
  v_tx_receipt_count bigint := 0;
  v_storage_obj_count bigint := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.transactions'::regclass
      AND attname = 'receipt_path'
      AND NOT attisdropped
  ) INTO v_has_receipt_col;

  IF v_has_receipt_col THEN
    EXECUTE 'SELECT COUNT(*) FROM public.transactions WHERE receipt_path IS NOT NULL'
      INTO v_tx_receipt_count;
  END IF;

  SELECT COUNT(*)
  INTO v_storage_obj_count
  FROM storage.objects
  WHERE bucket_id = 'transaction-receipts';

  IF v_tx_receipt_count > 0 OR v_storage_obj_count > 0 THEN
    RAISE EXCEPTION
      'Rollback penuh DIBATALKAN: ditemukan % transaksi bernota dan % objek file pada bucket transaction-receipts. '
      'Rollback otomatis tidak akan menghapus file pengguna. Gunakan Opsi B (Feature Freeze) atau arsipkan file secara manual terlebih dahulu.',
      v_tx_receipt_count, v_storage_obj_count;
  END IF;
END $$;

-- 1. Hapus 3 Storage RLS policies (idempotent)
DROP POLICY IF EXISTS transaction_receipts_select_own ON storage.objects;
DROP POLICY IF EXISTS transaction_receipts_insert_own ON storage.objects;
DROP POLICY IF EXISTS transaction_receipts_delete_own ON storage.objects;

-- 2. Hapus 5 CHECK constraint nota pada public.transactions
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_receipt_all_or_null_check,
  DROP CONSTRAINT IF EXISTS transactions_receipt_expense_only_check,
  DROP CONSTRAINT IF EXISTS transactions_receipt_path_owner_check,
  DROP CONSTRAINT IF EXISTS transactions_receipt_mime_check,
  DROP CONSTRAINT IF EXISTS transactions_receipt_size_check;

-- 3. Hapus 4 kolom metadata nota pada public.transactions
ALTER TABLE public.transactions
  DROP COLUMN IF EXISTS receipt_uploaded_at,
  DROP COLUMN IF EXISTS receipt_size,
  DROP COLUMN IF EXISTS receipt_mime_type,
  DROP COLUMN IF EXISTS receipt_path;

-- Catatan: Penghapusan bucket kosong `transaction-receipts` TIDAK dilakukan via
-- `DELETE FROM storage.buckets` karena diblokir trigger `storage.buckets.protect_buckets_delete`
-- (ERRCODE 42501). Lakukan penghapusan bucket melalui Supabase Storage API / Dashboard Storage UI
-- setelah transaksi ini berhasil di-COMMIT.

COMMIT;
*/

/*
-- ---------------------------------------------------------------------------
-- OPSI B: ROLLBACK NON-DESTRUKTIF / FEATURE FREEZE
-- Gunakan jika SUDAH ADA nota pengguna di produksi.
--   - Menghentikan upload & penghapusan file baru (drop INSERT & DELETE policy).
--   - Mempertahankan SELECT policy, kolom metadata, constraint, dan seluruh file.
-- ---------------------------------------------------------------------------
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DROP POLICY IF EXISTS transaction_receipts_insert_own ON storage.objects;
DROP POLICY IF EXISTS transaction_receipts_delete_own ON storage.objects;

COMMIT;
*/
