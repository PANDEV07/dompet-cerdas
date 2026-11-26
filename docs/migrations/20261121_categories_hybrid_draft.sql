-- =============================================================================
-- MYFINANCE / DOMPET CERDAS — TAHAP 1B (REVISI 10)
-- DRAFT SQL MIGRASI: MODEL HYBRID KATEGORI (SISTEM + PRIBADI)
-- =============================================================================
-- File       : docs/migrations/20261121_categories_hybrid_draft.sql
-- Status     : DRAFT REVISI 10 — BELUM DIEKSEKUSI (JANGAN DIJALANKAN OTOMATIS TANPA PRA-AUDIT & PERSETUJUAN)
-- Target DB  : Supabase PostgreSQL 17.11 (schema public)
--
-- Ringkasan Keputusan Bisnis:
--   1. Kategori sistem  : user_id IS NULL, is_system = true (14 kategori lama).
--   2. Kategori pribadi : user_id = auth.uid(), is_system = false.
--   3. ID, nama, tipe, dan relasi seluruh kategori lama & transaksi lama UTUH.
--   4. Kategori sistem tidak boleh diedit/dihapus pengguna (role authenticated).
--   5. Kategori pribadi hanya dapat dilihat, dibuat, diedit, dihapus pemiliknya.
--   6. Kategori yang sudah dipakai transaksi:
--        - TIDAK boleh dihapus (FK RESTRICT/NO ACTION + trigger BEFORE DELETE).
--        - Jenis (type) TIDAK boleh diubah (trigger BEFORE UPDATE + advisory lock).
--        - Nama (name) BOLEH diedit (selama tidak duplikat).
--   7. Aturan keunikan nama (case-insensitive, trimmed, pada tipe yang sama):
--        - Pengguna A dan Pengguna B BOLEH memakai nama kategori pribadi sama.
--        - Pengguna yang sama TIDAK boleh punya 2 kategori pribadi bernama sama.
--        - Kategori pribadi TIDAK boleh bentrok dengan kategori sistem.
--        - Aman pada concurrent INSERT (unique partial indexes + advisory locks).
--   8. Constraint global lama `categories_name_type_key` (UNIQUE (name, type))
--      dihapus secara terkontrol SETELAH validasi penuh unique partial indexes
--      pengganti (definisi, predicate, indisunique, indisvalid, indisready).
--   9. Assertion eksplisit memastikan tersedia tepat 1 kategori sistem wajib
--      `Cicilan Kredit` (type='PENGELUARAN', is_system=true, user_id IS NULL)
--      untuk kompatibilitas RPC `pay_credit_installment`.
--  10. Tidak mengubah data kategori lama maupun transaksi lama secara diam-diam.
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: QUERY PRA-MIGRASI (READ-ONLY — WAJIB DIJALANKAN LEBIH DULU)
-- Jalankan seluruh query di bawah ini secara terpisah di Supabase SQL Editor
-- SEBELUM menjalankan blok migrasi utama. Simpan hasilnya sebagai baseline.
-- =============================================================================
/*
-- 0.1 Tampilkan seluruh nilai aktual `categories.type` dan jumlahnya
--     (JANGAN mengasumsikan nilai type sebelum melihat output query ini!)
SELECT type, COUNT(*) AS total
FROM public.categories
GROUP BY type
ORDER BY type;

-- 0.2 Tampilkan seluruh nilai aktual `transactions.type` untuk membandingkan
--     kompatibilitas nilai type antara categories dan transactions
SELECT type, COUNT(*) AS total
FROM public.transactions
GROUP BY type
ORDER BY type;

-- 0.3 Tampilkan seluruh 14 kategori existing (ID, nama, tipe, created_at)
SELECT id, name, type, created_at
FROM public.categories
ORDER BY type, name;

-- 0.4 Cek duplikat nama case-insensitive pada kategori lama (harus 0 baris)
SELECT type, pg_catalog.lower(pg_catalog.btrim(name)) AS normalized_name, COUNT(*) AS total
FROM public.categories
GROUP BY type, pg_catalog.lower(pg_catalog.btrim(name))
HAVING COUNT(*) > 1;

-- 0.5 Cek nama kosong / NULL / panjang > 60 karakter pada kategori lama (harus 0 baris)
SELECT id, name, type
FROM public.categories
WHERE name IS NULL OR pg_catalog.char_length(pg_catalog.btrim(name)) NOT BETWEEN 1 AND 60;

-- 0.6 Cek apakah ada transaksi lama dengan category_id yatim / tidak ditemukan (harus 0)
SELECT COUNT(*) AS orphan_category_refs
FROM public.transactions t
LEFT JOIN public.categories c ON c.id = t.category_id
WHERE t.category_id IS NOT NULL AND c.id IS NULL;

-- 0.7 Cek apakah ada transaksi lama yang `transactions.type` tidak sama dengan `categories.type`
SELECT COUNT(*) AS mismatched_type_tx
FROM public.transactions t
JOIN public.categories c ON c.id = t.category_id
WHERE t.type IS DISTINCT FROM c.type;

-- 0.8 Catat seluruh constraint & index existing pada public.categories
SELECT conname, contype, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.categories'::regclass
ORDER BY conname;

SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public' AND tablename = 'categories'
ORDER BY indexname;

-- 0.9 Catat seluruh FK existing pada public.transactions -> public.categories
--     confdeltype: 'a' = NO ACTION, 'r' = RESTRICT, 'c' = CASCADE, 'n' = SET NULL
SELECT conname, confdeltype, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.transactions'::regclass
  AND contype = 'f'
ORDER BY conname;

-- 0.10 Catat seluruh RLS policy existing pada public.categories (WAJIB untuk audit & rollback)
SELECT policyname, permissive, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'categories'
ORDER BY cmd, policyname;

-- 0.10b Verifikasi RLS policy existing pada public.transactions (pastikan UPDATE
--       memiliki USING dan WITH CHECK user_id = auth.uid(); jangan berasumsi!)
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'transactions'
ORDER BY cmd, policyname;

-- 0.11 Catat seluruh trigger existing pada public.categories & public.transactions
SELECT tgrelid::regclass AS table_name, tgname, pg_catalog.pg_get_triggerdef(oid) AS definition
FROM pg_catalog.pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('public.categories'::regclass, 'public.transactions'::regclass)
ORDER BY table_name, tgname;
*/


-- =============================================================================
-- MULAI TRANSAKSI MIGRASI UTAMA
-- Seluruh langkah berada dalam satu transaksi atomik. Jika ada satu validasi
-- gagal, seluruh perubahan otomatis di-ROLLBACK tanpa meninggalkan kondisi parsial.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- -----------------------------------------------------------------------------
-- BAGIAN 1: VALIDASI PRA-SYARAT NILAI `type` AKTUAL (TANPA MENGUBAH DATA LAMA)
-- -----------------------------------------------------------------------------
-- Memastikan seluruh baris lama pada public.categories benar-benar hanya berisi
-- nilai yang kompatibel dengan aplikasi (`DB_TYPE` di src/lib/db.ts:
-- 'PEMASUKAN' dan 'PENGELUARAN').
-- Jika ternyata ditemukan nilai lain (mis. huruf kecil atau bahasa Inggris),
-- migrasi BERHENTI (ROLLBACK) tanpa mengubah data lama secara diam-diam.
DO $$
DECLARE
  v_invalid_types text;
BEGIN
  SELECT pg_catalog.string_agg(DISTINCT COALESCE(type, '<NULL>'), ', ' ORDER BY COALESCE(type, '<NULL>'))
  INTO v_invalid_types
  FROM public.categories
  WHERE type IS NULL OR type NOT IN ('PEMASUKAN', 'PENGELUARAN');

  IF v_invalid_types IS NOT NULL THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: ditemukan nilai categories.type di luar (''PEMASUKAN'', ''PENGELUARAN''): [%]. '
      'Periksa hasil Bagian 0.1 dan sesuaikan CHECK constraint tanpa mengubah data lama secara diam-diam.',
      v_invalid_types;
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- BAGIAN 2: TAMBAH KOLOM user_id DAN is_system PADA public.categories
-- -----------------------------------------------------------------------------
-- Idempotent (IF NOT EXISTS).
-- Kolom user_id NULL untuk kategori sistem, dan berisi auth.users(id) untuk
-- kategori pribadi.
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS user_id uuid NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS is_system boolean NOT NULL DEFAULT false;


-- -----------------------------------------------------------------------------
-- BAGIAN 3: TANDAI SELURUH KATEGORI LAMA SEBAGAI KATEGORI SISTEM
-- -----------------------------------------------------------------------------
-- Hanya memperbarui baris yang user_id IS NULL dan is_system = false (yaitu
-- 14 kategori lama saat pertama kali migrasi dijalankan).
-- Idempotent: saat dijalankan ulang, 0 baris terdampak.
-- Tidak mengubah id, name, type, maupun created_at.
UPDATE public.categories
SET is_system = true
WHERE user_id IS NULL
  AND is_system = false;


-- -----------------------------------------------------------------------------
-- BAGIAN 3B: ASSERTION KETERSEDIAAN KATEGORI SISTEM WAJIB ('Cicilan Kredit')
-- -----------------------------------------------------------------------------
-- Memastikan kategori sistem yang dibutuhkan RPC `pay_credit_installment`
-- tersedia tepat 1 baris pasca-backfill (exact match, bukan sekadar asumsi).
-- Tidak membuat kategori baru dan tidak mengubah data kategori secara otomatis:
-- jika jumlah baris yang cocok bukan tepat 1, migrasi BERHENTI (ROLLBACK).
DO $$
DECLARE
  v_credit_cat_count bigint;
BEGIN
  SELECT COUNT(*)
  INTO v_credit_cat_count
  FROM public.categories
  WHERE name = 'Cicilan Kredit'
    AND type = 'PENGELUARAN'
    AND is_system = true
    AND user_id IS NULL;

  IF v_credit_cat_count <> 1 THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: kategori sistem wajib (name=''Cicilan Kredit'', type=''PENGELUARAN'', is_system=true, user_id IS NULL) '
      'harus berjumlah tepat 1 baris, tetapi ditemukan % baris. '
      'Periksa data kategori lama sebelum melanjutkan (tidak dibuat atau diubah secara otomatis).',
      v_credit_cat_count;
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- BAGIAN 4: CHECK CONSTRAINTS PADA public.categories (IDEMPOTENT)
-- -----------------------------------------------------------------------------
-- 4.1 Invarian kepemilikan:
--     - Kategori sistem  -> is_system = true  DAN user_id IS NULL
--     - Kategori pribadi -> is_system = false DAN user_id IS NOT NULL
-- 4.2 Validasi `type` kompatibel dengan aplikasi & hasil verifikasi Bagian 1.
-- 4.3 Validasi `name` tidak kosong dan maksimal 60 karakter setelah trim.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.categories'::regclass
      AND conname = 'categories_ownership_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_ownership_check CHECK (
        (is_system = true  AND user_id IS NULL)
        OR
        (is_system = false AND user_id IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.categories'::regclass
      AND conname = 'categories_type_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_type_check CHECK (
        type IN ('PEMASUKAN', 'PENGELUARAN')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.categories'::regclass
      AND conname = 'categories_name_length_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_name_length_check CHECK (
        pg_catalog.char_length(pg_catalog.btrim(name)) BETWEEN 1 AND 60
      );
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- BAGIAN 5: UNIQUE PARTIAL INDEXES, VALIDASI INDEX PENGGANTI, DAN PENANGANAN
--           CONSTRAINT UNIQUE GLOBAL LAMA (`categories_name_type_key`)
-- -----------------------------------------------------------------------------
-- Urutan aman (zero-gap uniqueness dalam 1 transaksi atomik):
--   5.1 Buat kedua unique partial index pengganti terlebih dahulu.
--   5.2 Validasi penuh kedua index pengganti (eksistensi, indisunique,
--       indisvalid, indisready, definisi kolom/ekspresi, dan predicate).
--   5.3 Setelah index pengganti terverifikasi 100%, hapus constraint global lama
--       `categories_name_type_key` (hanya jika benar UNIQUE (name, type) dan
--       tidak dirujuk FK), verifikasi backing index-nya ikut terhapus, serta
--       pastikan tidak ada unique constraint/index global lain yang menghalangi
--       kategori pribadi dengan nama sama antar pengguna.
--   5.4 Buat performance indexes pendukung.

-- 5.1 Unique partial indexes pengganti
--     - Unik per (user_id, type, lower(trim(name))) untuk kategori pribadi
--       (memungkinkan User A & User B memakai nama kategori pribadi yang sama).
--     - Unik per (type, lower(trim(name))) untuk kategori sistem.
CREATE UNIQUE INDEX IF NOT EXISTS categories_user_type_name_uidx
  ON public.categories (user_id, type, pg_catalog.lower(pg_catalog.btrim(name)))
  WHERE is_system = false AND user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS categories_system_type_name_uidx
  ON public.categories (type, pg_catalog.lower(pg_catalog.btrim(name)))
  WHERE is_system = true;

-- 5.2 Validasi STRUKTURAL menyeluruh kedua index pengganti (BUKAN substring regex!)
--     Memeriksa langsung katalog pg_catalog.pg_index & pg_catalog.pg_am:
--       - indrelid = 'public.categories'::regclass
--       - am.amname = 'btree'
--       - indisunique = true, indisvalid = true, indisready = true
--       - indnkeyatts dan indnatts eksak (menjamin tidak ada key tambahan maupun
--         kolom INCLUDE; jumlah INCLUDE = indnatts - indnkeyatts = 0)
--       - Pemeriksaan NULL eksplisit pada v_col1..3 & v_pred (mencegah bypass
--         akibat three-valued logic PostgreSQL pada operator NOT IN)
--       - Definisi eksak tiap key column melalui pg_catalog.pg_get_indexdef(oid, col_no, false)
--       - indpred IS NOT NULL dan exact match ekspresi penuh pg_catalog.pg_get_expr(...)
--     Kompatibel dengan tipe kolom aktual Supabase: id uuid, name text, type text.
--     Jika salah satu tidak cocok, migrasi BERHENTI (ROLLBACK) sebelum DROP CONSTRAINT.
DO $$
DECLARE
  v_idx record;
  v_col1 text;
  v_col2 text;
  v_col3 text;
  v_pred text;
BEGIN
  -- ---------------------------------------------------------------------------
  -- 5.2a Validasi struktural categories_user_type_name_uidx
  --      Harus btree, tepat 3 key columns: (user_id, type, lower(btrim(name))),
  --      0 INCLUDE, predicate eksak: is_system = false AND user_id IS NOT NULL.
  -- ---------------------------------------------------------------------------
  SELECT
    i.indexrelid,
    i.indrelid,
    am.amname,
    i.indnkeyatts,
    i.indnatts,
    i.indisunique,
    i.indisvalid,
    i.indisready,
    i.indpred,
    pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS pred
  INTO v_idx
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_am am ON am.oid = c.relam
  WHERE n.nspname = 'public'
    AND c.relname = 'categories_user_type_name_uidx';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Migrasi dibatalkan: index pengganti categories_user_type_name_uidx tidak ditemukan.';
  END IF;

  IF v_idx.indrelid <> 'public.categories'::regclass
     OR v_idx.amname IS DISTINCT FROM 'btree'
     OR NOT v_idx.indisunique
     OR NOT v_idx.indisvalid
     OR NOT v_idx.indisready
     OR v_idx.indpred IS NULL THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: metadata index categories_user_type_name_uidx tidak valid '
      '(amname=%, indisunique=%, indisvalid=%, indisready=%, has_pred=%).',
      v_idx.amname, v_idx.indisunique, v_idx.indisvalid, v_idx.indisready, (v_idx.indpred IS NOT NULL);
  END IF;

  -- Tepat 3 key columns dan 3 total columns (0 kolom INCLUDE / key tambahan)
  IF v_idx.indnkeyatts <> 3 OR v_idx.indnatts <> 3 THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: jumlah kolom categories_user_type_name_uidx tidak sesuai '
      '(diharapkan indnkeyatts=3, indnatts=3; aktual indnkeyatts=%, indnatts=%).',
      v_idx.indnkeyatts, v_idx.indnatts;
  END IF;

  v_col1 := pg_catalog.pg_get_indexdef(v_idx.indexrelid, 1, false);
  v_col2 := pg_catalog.pg_get_indexdef(v_idx.indexrelid, 2, false);
  v_col3 := pg_catalog.pg_get_indexdef(v_idx.indexrelid, 3, false);
  v_pred := v_idx.pred;

  -- Pemeriksaan NULL eksplisit mencegah three-valued logic bypass pada NOT IN
  IF v_col1 IS NULL
     OR v_col2 IS NULL
     OR v_col3 IS NULL
     OR v_col1 IS DISTINCT FROM 'user_id'
     OR v_col2 IS DISTINCT FROM 'type'
     OR v_col3 NOT IN (
       'lower(btrim(name))',
       'pg_catalog.lower(pg_catalog.btrim(name))'
     ) THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: definisi key columns categories_user_type_name_uidx tidak sesuai '
      '(diharapkan: [user_id, type, lower(btrim(name))]; aktual: [%, %, %]).',
      v_col1, v_col2, v_col3;
  END IF;

  IF v_pred IS NULL
     OR v_pred NOT IN (
       '((is_system = false) AND (user_id IS NOT NULL))',
       '((user_id IS NOT NULL) AND (is_system = false))'
     ) THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: predicate categories_user_type_name_uidx tidak sesuai '
      '(diharapkan: is_system = false AND user_id IS NOT NULL; aktual: [%]).',
      v_pred;
  END IF;

  -- ---------------------------------------------------------------------------
  -- 5.2b Validasi struktural categories_system_type_name_uidx
  --      Harus btree, tepat 2 key columns: (type, lower(btrim(name))),
  --      0 INCLUDE, predicate eksak: is_system = true.
  -- ---------------------------------------------------------------------------
  SELECT
    i.indexrelid,
    i.indrelid,
    am.amname,
    i.indnkeyatts,
    i.indnatts,
    i.indisunique,
    i.indisvalid,
    i.indisready,
    i.indpred,
    pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS pred
  INTO v_idx
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_am am ON am.oid = c.relam
  WHERE n.nspname = 'public'
    AND c.relname = 'categories_system_type_name_uidx';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Migrasi dibatalkan: index pengganti categories_system_type_name_uidx tidak ditemukan.';
  END IF;

  IF v_idx.indrelid <> 'public.categories'::regclass
     OR v_idx.amname IS DISTINCT FROM 'btree'
     OR NOT v_idx.indisunique
     OR NOT v_idx.indisvalid
     OR NOT v_idx.indisready
     OR v_idx.indpred IS NULL THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: metadata index categories_system_type_name_uidx tidak valid '
      '(amname=%, indisunique=%, indisvalid=%, indisready=%, has_pred=%).',
      v_idx.amname, v_idx.indisunique, v_idx.indisvalid, v_idx.indisready, (v_idx.indpred IS NOT NULL);
  END IF;

  -- Tepat 2 key columns dan 2 total columns (0 kolom INCLUDE / key tambahan)
  IF v_idx.indnkeyatts <> 2 OR v_idx.indnatts <> 2 THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: jumlah kolom categories_system_type_name_uidx tidak sesuai '
      '(diharapkan indnkeyatts=2, indnatts=2; aktual indnkeyatts=%, indnatts=%).',
      v_idx.indnkeyatts, v_idx.indnatts;
  END IF;

  v_col1 := pg_catalog.pg_get_indexdef(v_idx.indexrelid, 1, false);
  v_col2 := pg_catalog.pg_get_indexdef(v_idx.indexrelid, 2, false);
  v_col3 := NULL;
  v_pred := v_idx.pred;

  -- Pemeriksaan NULL eksplisit mencegah three-valued logic bypass pada NOT IN
  IF v_col1 IS NULL
     OR v_col2 IS NULL
     OR v_col1 IS DISTINCT FROM 'type'
     OR v_col2 NOT IN (
       'lower(btrim(name))',
       'pg_catalog.lower(pg_catalog.btrim(name))'
     ) THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: definisi key columns categories_system_type_name_uidx tidak sesuai '
      '(diharapkan: [type, lower(btrim(name))]; aktual: [%, %]).',
      v_col1, v_col2;
  END IF;

  IF v_pred IS NULL
     OR v_pred NOT IN (
       '(is_system = true)',
       'is_system = true'
     ) THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: predicate categories_system_type_name_uidx tidak sesuai '
      '(diharapkan: is_system = true; aktual: [%]).',
      v_pred;
  END IF;
END $$;

-- 5.3 Penghapusan terkontrol constraint UNIQUE global lama `categories_name_type_key`
--     - Memverifikasi constraint benar-benar UNIQUE pada kolom (name, type).
--     - Memverifikasi tidak ada Foreign Key yang bergantung padanya.
--     - Menghapus constraint (otomatis menghapus backing index miliknya).
--     - Memverifikasi backing index sudah benar-benar hilang (tanpa blind DROP).
--     - Memastikan tidak ada unique constraint/index global lain yang dapat
--       menghalangi kategori pribadi dengan nama sama antar pengguna berbeda.
DO $$
DECLARE
  v_con record;
  v_con_cols name[];
  v_blocking_uniques text;
BEGIN
  SELECT
    c.oid,
    c.conname,
    c.contype,
    c.conrelid,
    c.conkey,
    c.conindid
  INTO v_con
  FROM pg_catalog.pg_constraint c
  WHERE c.conrelid = 'public.categories'::regclass
    AND c.conname = 'categories_name_type_key';

  IF FOUND THEN
    -- Pastikan benar-benar UNIQUE constraint
    IF v_con.contype <> 'u' THEN
      RAISE EXCEPTION
        'Migrasi dibatalkan: constraint categories_name_type_key bukan bertipe UNIQUE (contype=%).',
        v_con.contype;
    END IF;

    -- Pastikan kolom constraint tepat (name, type)
    SELECT pg_catalog.array_agg(a.attname ORDER BY u.ord)
    INTO v_con_cols
    FROM pg_catalog.unnest(v_con.conkey) WITH ORDINALITY AS u(attnum, ord)
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = v_con.conrelid
     AND a.attnum = u.attnum;

    IF v_con_cols IS DISTINCT FROM ARRAY['name', 'type']::name[] THEN
      RAISE EXCEPTION
        'Migrasi dibatalkan: kolom constraint categories_name_type_key bukan (name, type), melainkan [%].',
        pg_catalog.array_to_string(v_con_cols, ', ');
    END IF;

    -- Pastikan tidak ada Foreign Key yang bergantung pada constraint/index ini
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint fk
      WHERE fk.contype = 'f'
        AND fk.confrelid = 'public.categories'::regclass
        AND fk.conindid = v_con.conindid
    ) THEN
      RAISE EXCEPTION
        'Migrasi dibatalkan: terdapat Foreign Key yang bergantung pada constraint categories_name_type_key.';
    END IF;

    -- Hapus constraint lama (PostgreSQL otomatis menghapus backing index-nya)
    ALTER TABLE public.categories
      DROP CONSTRAINT categories_name_type_key;
  END IF;

  -- Verifikasi backing index bernama categories_name_type_key sudah tidak ada
  -- (Jangan melakukan blind DROP jika ternyata ada index standalone tak terduga)
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'categories'
      AND indexname = 'categories_name_type_key'
  ) THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: index categories_name_type_key masih ditemukan setelah DROP CONSTRAINT. '
      'Periksa manual apakah merupakan index standalone sebelum melanjutkan (tidak dilakukan blind DROP).';
  END IF;

  -- Verifikasi tidak ada UNIQUE constraint/index global lain pada public.categories
  -- (selain Primary Key dan 2 unique partial index Hybrid) yang dapat menghalangi
  -- kategori pribadi bernama sama antar pengguna berbeda.
  SELECT pg_catalog.string_agg(c.relname, ', ' ORDER BY c.relname)
  INTO v_blocking_uniques
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  WHERE i.indrelid = 'public.categories'::regclass
    AND i.indisunique = true
    AND NOT i.indisprimary
    AND c.relname NOT IN (
      'categories_user_type_name_uidx',
      'categories_system_type_name_uidx'
    )
    AND (
      i.indpred IS NULL
      OR pg_catalog.pg_get_indexdef(i.indexrelid) !~* '\yuser_id\y'
    );

  IF v_blocking_uniques IS NOT NULL THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: ditemukan unique constraint/index global lain pada public.categories '
      'yang berpotensi menghalangi kategori pribadi dengan nama sama antar pengguna: [%]. '
      'Tinjau manual sebelum melanjutkan (tidak dilakukan blind DROP).',
      v_blocking_uniques;
  END IF;
END $$;

-- 5.4 Performance indexes pendukung
CREATE INDEX IF NOT EXISTS categories_user_type_idx
  ON public.categories (user_id, type);

CREATE INDEX IF NOT EXISTS transactions_user_category_idx
  ON public.transactions (user_id, category_id)
  WHERE category_id IS NOT NULL;


-- -----------------------------------------------------------------------------
-- BAGIAN 6: VERIFIKASI & PERLINDUNGAN FK transactions.category_id -> categories.id
-- -----------------------------------------------------------------------------
-- Kebijakan ketat (tidak pernah DROP FK lama secara diam-diam):
--   - Jika FK dengan ON DELETE NO ACTION ('a') atau RESTRICT ('r') SUDAH ADA:
--     pertahankan apa adanya (0 perubahan pada relasi lama).
--   - Jika ditemukan FK dengan ON DELETE CASCADE ('c'), SET NULL ('n'), atau
--     SET DEFAULT ('d'): HENTIKAN migrasi dengan RAISE EXCEPTION agar ditinjau
--     secara eksplisit oleh pemilik aplikasi.
--   - Jika BELUM ADA FK sama sekali: tambahkan FK baru dengan ON DELETE RESTRICT
--     (hanya jika tidak ada category_id yatim pada public.transactions).
DO $$
DECLARE
  v_fk record;
  v_has_safe_fk boolean := false;
  v_orphan_count bigint;
BEGIN
  FOR v_fk IN
    SELECT
      c.conname,
      c.confdeltype
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.transactions'::regclass
      AND c.confrelid = 'public.categories'::regclass
      AND c.contype = 'f'
      AND a.attname = 'category_id'
  LOOP
    IF v_fk.confdeltype IN ('r', 'a') THEN
      v_has_safe_fk := true;
    ELSE
      RAISE EXCEPTION
        'Migrasi dibatalkan: FK existing % pada public.transactions(category_id) menggunakan aksi penghapusan tidak aman (confdeltype=%). '
        'Periksa hasil Bagian 0.9 dan putuskan penanganan FK secara eksplisit sebelum melanjutkan.',
        v_fk.conname, v_fk.confdeltype;
    END IF;
  END LOOP;

  IF NOT v_has_safe_fk THEN
    SELECT COUNT(*)
    INTO v_orphan_count
    FROM public.transactions t
    LEFT JOIN public.categories c ON c.id = t.category_id
    WHERE t.category_id IS NOT NULL AND c.id IS NULL;

    IF v_orphan_count > 0 THEN
      RAISE EXCEPTION
        'Migrasi dibatalkan: ditemukan % transaksi dengan category_id yatim (tidak ada di public.categories).',
        v_orphan_count;
    END IF;

    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_category_id_fkey
      FOREIGN KEY (category_id)
      REFERENCES public.categories (id)
      ON DELETE RESTRICT;
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- BAGIAN 7: TRIGGER PERLINDUNGAN INTEGRITAS, RLS, DAN CONCURRENCY (LOCKING)
-- -----------------------------------------------------------------------------
-- Mekanisme Serialisasi Race Condition Perubahan `type` vs Transaksi Baru
-- (TANPA `SELECT ... FOR SHARE`, sehingga tidak memerlukan privilege UPDATE
-- pada `public.categories` saat mencatat transaksi):
--   - Kategori sistem (`is_system = true`, termasuk 'Cicilan Kredit'):
--       * TIDAK mengambil advisory lock tambahan maupun row lock pada categories.
--       * Hanya melakukan SELECT biasa (memenuhi RLS SELECT) lalu validasi tipe.
--   - Kategori pribadi (`is_system = false`):
--       * Transaksi DB T2 (INSERT / UPDATE OF category_id, type, user_id pada transactions)
--         mengambil shared advisory lock:
--           `pg_catalog.pg_advisory_xact_lock_shared(hashtext('myfinance:cat_type'), hashtext(category_id::text))`
--         lalu membaca ulang (re-read) baris kategori agar pasti melihat nilai
--         `type` terbaru di isolasi READ COMMITTED.
--       * Transaksi DB T1 (UPDATE categories SET type = ... pada kategori pribadi)
--         mengambil exclusive advisory lock pada key yang sama:
--           `pg_catalog.pg_advisory_xact_lock(hashtext('myfinance:cat_type'), hashtext(OLD.id::text))`
--         SEBELUM mengecek `EXISTS (SELECT 1 FROM public.transactions ...)`.
--       * Trigger DELETE (`categories_guard_before_delete`) TIDAK mengambil
--         advisory lock `cat_type` agar bebas deadlock dengan FK check
--         (`FOR KEY SHARE` vs `FOR UPDATE` pada DELETE); perlindungan penghapusan
--         tetap dijamin penuh oleh FK ON DELETE RESTRICT/NO ACTION + trigger.
--   - Bebas deadlock:
--       * T1 memegang `FOR NO KEY UPDATE` pada categories -> `advisory_exclusive(cat_type)`.
--       * T2 memegang `advisory_shared(cat_type)` -> SELECT biasa -> FK `FOR KEY SHARE`
--         (yang KOMPATIBEL / tidak bentrok dengan `FOR NO KEY UPDATE` milik T1).
--       * T3 (DELETE) tidak menyentuh `advisory(cat_type)` sehingga tidak ada siklus lock.
--
-- Mekanisme Serialisasi Race Condition Nama Duplikat & Lintas Kelompok
-- (seluruh advisory lock memakai skema 2-argumen `(namespace_id, entity_hash)`):
--   - Kategori pribadi (`is_system = false`):
--       1) Mengambil SHARED lock lintas kelompok pada
--          `('myfinance:cat_name_sys', type || ':' || lower(trim(name)))`
--          -> saling eksklusif terhadap INSERT/UPDATE kategori sistem dengan nama
--          sama, namun TIDAK saling memblokir antara Pengguna A dan Pengguna B
--          yang sama-sama membuat kategori pribadi dengan nama sama.
--       2) Mengambil EXCLUSIVE lock per pengguna pada
--          `('myfinance:cat_name_usr', user_id || ':' || type || ':' || lower(trim(name)))`
--          -> menserialisasi dua request paralel dari pengguna yang sama.
--       3) Memeriksa benturan terhadap kategori sistem (`is_system = true`).
--          Keunikan sesama kategori pribadi per user dijamin atomik oleh
--          `categories_user_type_name_uidx` + lock `cat_name_usr`.
--   - Kategori sistem (`is_system = true`, pemeliharaan/admin):
--       1) Mengambil EXCLUSIVE lock lintas kelompok pada
--          `('myfinance:cat_name_sys', type || ':' || lower(trim(name)))`
--          -> terserialisasi penuh terhadap INSERT/UPDATE kategori pribadi pada
--          nama & tipe yang sama.
--       2) Memeriksa benturan dua arah terhadap kategori pribadi (`is_system = false`)
--          yang sudah ada.
--   - Hierarki lock searah (bebas deadlock):
--       ROW(categories) -> ADVISORY(cat_type) -> ADVISORY(cat_name_sys) -> ADVISORY(cat_name_usr).

-- 7.1 Trigger BEFORE INSERT OR UPDATE pada public.categories
CREATE OR REPLACE FUNCTION public.categories_guard_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_normalized_name text;
  v_caller_uid uuid;
BEGIN
  v_caller_uid := auth.uid();

  -- Rapikan spasi depan/belakang pada kategori baru atau yang diedit
  IF NEW.name IS NULL OR pg_catalog.char_length(pg_catalog.btrim(NEW.name)) = 0 THEN
    RAISE EXCEPTION 'Nama kategori tidak boleh kosong.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.type IS NULL THEN
    RAISE EXCEPTION 'Jenis kategori tidak boleh kosong.'
      USING ERRCODE = '23514';
  END IF;

  NEW.name := pg_catalog.btrim(NEW.name);
  v_normalized_name := pg_catalog.lower(NEW.name);

  IF TG_OP = 'INSERT' THEN
    -- Pertahanan berlapis untuk role authenticated (mendampingi RLS WITH CHECK)
    IF v_caller_uid IS NOT NULL THEN
      IF NEW.is_system = true THEN
        RAISE EXCEPTION 'Pengguna tidak diizinkan membuat kategori bawaan sistem.'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.user_id IS DISTINCT FROM v_caller_uid THEN
        RAISE EXCEPTION 'user_id kategori harus sesuai dengan pengguna yang masuk.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Pertahanan berlapis: pengguna tidak boleh mengubah kategori sistem
    -- maupun memanipulasi user_id / is_system.
    IF v_caller_uid IS NOT NULL THEN
      IF OLD.is_system = true THEN
        RAISE EXCEPTION 'Kategori bawaan sistem tidak dapat diubah.'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.is_system IS DISTINCT FROM OLD.is_system
         OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'Kepemilikan kategori (user_id / is_system) tidak dapat diubah.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Larang perubahan `type` jika kategori sudah dipakai transaksi.
    -- Khusus kategori pribadi (OLD.is_system = false), ambil exclusive advisory
    -- lock `myfinance:cat_type` terlebih dahulu agar terserialisasi terhadap
    -- transaksi baru yang mengambil shared advisory lock pada key yang sama.
    -- Perubahan `name` saja (tanpa ubah `type`) tidak mengambil lock ini.
    IF NEW.type IS DISTINCT FROM OLD.type THEN
      IF OLD.is_system = false THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtext('myfinance:cat_type'),
          pg_catalog.hashtext(OLD.id::text)
        );
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.category_id = OLD.id
        LIMIT 1
      ) THEN
        RAISE EXCEPTION 'Jenis kategori tidak dapat diubah karena sudah digunakan pada transaksi.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Serialisasi benturan nama lintas kelompok (kategori sistem <-> pribadi)
  -- dan duplikasi per pengguna dengan namespace 2-argumen yang konsisten.
  IF NEW.is_system = false AND NEW.user_id IS NOT NULL THEN
    -- Shared lock lintas kelompok: menserialisasi terhadap INSERT/UPDATE kategori
    -- sistem pada (type, nama) sama, namun tetap mengizinkan User A & User B
    -- membuat kategori pribadi dengan nama sama secara paralel.
    PERFORM pg_catalog.pg_advisory_xact_lock_shared(
      pg_catalog.hashtext('myfinance:cat_name_sys'),
      pg_catalog.hashtext(NEW.type || ':' || v_normalized_name)
    );

    -- Exclusive lock per pengguna: menserialisasi 2 request paralel milik user sama.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('myfinance:cat_name_usr'),
      pg_catalog.hashtext(NEW.user_id::text || ':' || NEW.type || ':' || v_normalized_name)
    );

    -- Tolak jika nama kategori pribadi bentrok (case-insensitive) dengan kategori sistem
    IF EXISTS (
      SELECT 1
      FROM public.categories c
      WHERE c.is_system = true
        AND c.type = NEW.type
        AND pg_catalog.lower(pg_catalog.btrim(c.name)) = v_normalized_name
      LIMIT 1
    ) THEN
      RAISE EXCEPTION 'Nama kategori sudah digunakan oleh kategori bawaan sistem.'
        USING ERRCODE = '23505';
    END IF;
  ELSIF NEW.is_system = true THEN
    -- Exclusive lock lintas kelompok: menserialisasi INSERT/UPDATE kategori sistem
    -- terhadap seluruh INSERT/UPDATE kategori pribadi pada (type, nama) sama.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('myfinance:cat_name_sys'),
      pg_catalog.hashtext(NEW.type || ':' || v_normalized_name)
    );

    -- Tolak jika kategori sistem baru/ubah nama bentrok dengan kategori pribadi existing
    IF EXISTS (
      SELECT 1
      FROM public.categories c
      WHERE c.is_system = false
        AND c.type = NEW.type
        AND pg_catalog.lower(pg_catalog.btrim(c.name)) = v_normalized_name
      LIMIT 1
    ) THEN
      RAISE EXCEPTION 'Nama kategori sistem bentrok dengan kategori pribadi yang sudah ada.'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_categories_guard_before_write
  BEFORE INSERT OR UPDATE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.categories_guard_before_write();


-- 7.2 Trigger BEFORE DELETE pada public.categories
--     CATATAN PENTING: Trigger DELETE sengaja TIDAK mengambil advisory lock
--     `myfinance:cat_type` agar bebas deadlock dengan FK check (FOR KEY SHARE
--     vs FOR UPDATE). Perlindungan penghapusan tetap dijamin oleh trigger ini
--     bersama FK ON DELETE RESTRICT / NO ACTION.
CREATE OR REPLACE FUNCTION public.categories_guard_before_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND OLD.is_system = true THEN
    RAISE EXCEPTION 'Kategori bawaan sistem tidak dapat dihapus.'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.category_id = OLD.id
    LIMIT 1
  ) THEN
    RAISE EXCEPTION 'Kategori ini sudah digunakan pada transaksi dan tidak dapat dihapus.'
      USING ERRCODE = '23503';
  END IF;

  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER trg_categories_guard_before_delete
  BEFORE DELETE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.categories_guard_before_delete();


-- 7.3 Trigger BEFORE INSERT OR UPDATE OF category_id, type, user_id pada public.transactions
--     - Mencakup `user_id` agar perubahan kepemilikan transaksi tidak pernah
--       meloloskan transaksi milik user lain yang menunjuk kategori pribadi user lama.
--     - Mencegah role authenticated mengubah `transactions.user_id` (pertahanan
--       berlapis mendampingi RLS USING & WITH CHECK pada public.transactions).
--     - Menggunakan SELECT biasa (TANPA FOR SHARE) sehingga hanya memerlukan
--       hak SELECT & RLS SELECT, sepenuhnya kompatibel dengan kategori sistem
--       dan RPC pay_credit_installment (SECURITY INVOKER).
--     - Khusus kategori pribadi (`is_system = false`), mengambil shared advisory
--       lock `myfinance:cat_type` lalu re-read untuk serialisasi terhadap
--       perubahan `categories.type`.
--     - Mencegah pengguna memakai kategori pribadi milik pengguna lain.
--     - Memastikan `categories.type` cocok dengan `transactions.type`.
--     - Tidak memengaruhi transaksi lama yang tidak diubah category_id/type/user_id-nya.
CREATE OR REPLACE FUNCTION public.transactions_check_category_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_cat record;
BEGIN
  -- Pertahanan berlapis: role authenticated tidak boleh memindahkan user_id transaksi
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Kepemilikan transaksi (user_id) tidak dapat diubah.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.category_id IS NOT NULL THEN
    SELECT c.id, c.type, c.is_system, c.user_id
    INTO v_cat
    FROM public.categories c
    WHERE c.id = NEW.category_id;

    IF NOT FOUND OR NOT (v_cat.is_system = true OR v_cat.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'Kategori tidak ditemukan atau bukan milik pengguna.'
        USING ERRCODE = '42501';
    END IF;

    -- Kategori sistem tidak memerlukan advisory lock tambahan.
    -- Untuk kategori pribadi, kunci secara shared lalu baca ulang (re-read)
    -- agar pasti membaca nilai `type` terbaru setelah concurrent UPDATE selesai.
    IF v_cat.is_system = false THEN
      PERFORM pg_catalog.pg_advisory_xact_lock_shared(
        pg_catalog.hashtext('myfinance:cat_type'),
        pg_catalog.hashtext(NEW.category_id::text)
      );

      SELECT c.id, c.type, c.is_system, c.user_id
      INTO v_cat
      FROM public.categories c
      WHERE c.id = NEW.category_id;

      IF NOT FOUND OR NOT (v_cat.is_system = true OR v_cat.user_id = NEW.user_id) THEN
        RAISE EXCEPTION 'Kategori tidak ditemukan atau bukan milik pengguna.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF v_cat.type IS DISTINCT FROM NEW.type THEN
      RAISE EXCEPTION 'Kategori tidak sesuai dengan jenis transaksi.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_transactions_check_category_owner
  BEFORE INSERT OR UPDATE OF category_id, type, user_id ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.transactions_check_category_owner();

-- 7.4 Penutupan hak EXECUTE eksplisit ketiga fungsi trigger (mengatasi pg_default_acl
--     schema public yang otomatis memberi EXECUTE kepada anon, authenticated, service_role).
--     Catatan PostgreSQL 17: mencabut EXECUTE pada fungsi RETURNS trigger TIDAK
--     mengganggu eksekusi trigger oleh trigger manager saat authenticated menjalankan DML.
REVOKE ALL ON FUNCTION public.categories_guard_before_write()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.categories_guard_before_delete()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.transactions_check_category_owner()
  FROM PUBLIC, anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- BAGIAN 8: ROW LEVEL SECURITY (RLS) POLICIES PADA public.categories
-- -----------------------------------------------------------------------------
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

-- 8.1 Pembuatan/penyelarasan 4 policy Hybrid secara idempotent (tanpa DROP berulang)
--     Dilakukan terlebih dahulu dalam transaksi atomik sebelum menghapus policy
--     lama `"Read categories"` agar tidak pernah ada celah tanpa akses SELECT.
--     Seluruh 4 policy diselaraskan dengan RLS produksi (`transactions` &
--     `opening_balances`) dengan mewajibkan `profiles.is_active IS TRUE`.
DO $$
BEGIN
  -- SELECT: kategori sistem + kategori pribadi milik pengguna sendiri (profil aktif)
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'categories'
      AND policyname = 'categories_select_system_or_own'
  ) THEN
    CREATE POLICY categories_select_system_or_own
      ON public.categories
      FOR SELECT
      TO authenticated
      USING (
        (is_system = true OR user_id = (SELECT auth.uid()))
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY categories_select_system_or_own
      ON public.categories
      TO authenticated
      USING (
        (is_system = true OR user_id = (SELECT auth.uid()))
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;

  -- INSERT: hanya kategori pribadi milik pengguna sendiri (profil aktif)
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'categories'
      AND policyname = 'categories_insert_own'
  ) THEN
    CREATE POLICY categories_insert_own
      ON public.categories
      FOR INSERT
      TO authenticated
      WITH CHECK (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY categories_insert_own
      ON public.categories
      TO authenticated
      WITH CHECK (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;

  -- UPDATE: hanya kategori pribadi milik pengguna sendiri (profil aktif), tanpa ubah kepemilikan
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'categories'
      AND policyname = 'categories_update_own'
  ) THEN
    CREATE POLICY categories_update_own
      ON public.categories
      FOR UPDATE
      TO authenticated
      USING (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      )
      WITH CHECK (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY categories_update_own
      ON public.categories
      TO authenticated
      USING (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      )
      WITH CHECK (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;

  -- DELETE: hanya kategori pribadi milik pengguna sendiri (profil aktif)
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'categories'
      AND policyname = 'categories_delete_own'
  ) THEN
    CREATE POLICY categories_delete_own
      ON public.categories
      FOR DELETE
      TO authenticated
      USING (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  ELSE
    ALTER POLICY categories_delete_own
      ON public.categories
      TO authenticated
      USING (
        is_system = false
        AND user_id = (SELECT auth.uid())
        AND (
          (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())) IS TRUE
        )
      );
  END IF;
END $$;

-- 8.2 Penghapusan EKSPLISIT policy lama `"Read categories"` (hasil audit aktual:
--     policyname='Read categories', cmd='SELECT', roles={authenticated}, qual='true').
--     Tidak ada blind DROP: sebelum DROP POLICY, blok memverifikasi seluruh
--     atribut tersebut. Jika ada yang tidak cocok, migrasi BERHENTI (ROLLBACK)
--     dan melaporkan kondisi aktual tanpa menghapus policy.
DO $$
DECLARE
  v_old_pol record;
  v_normalized_qual text;
BEGIN
  SELECT policyname, cmd, roles, qual
  INTO v_old_pol
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'categories'
    AND policyname = 'Read categories';

  IF FOUND THEN
    v_normalized_qual := CASE
      WHEN v_old_pol.qual IS NULL THEN NULL
      ELSE pg_catalog.lower(pg_catalog.regexp_replace(v_old_pol.qual, '[[:space:]()]+', '', 'g'))
    END;

    IF v_old_pol.policyname IS DISTINCT FROM 'Read categories'
       OR v_old_pol.cmd IS DISTINCT FROM 'SELECT'
       OR v_old_pol.roles IS DISTINCT FROM ARRAY['authenticated']::name[]
       OR v_normalized_qual IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION
        'Migrasi dibatalkan: definisi policy "Read categories" pada public.categories tidak sesuai hasil audit '
        '(diharapkan: cmd=SELECT, roles={authenticated}, qual=true; aktual: policyname=%, cmd=%, roles=%, qual=%). '
        'Policy tidak dihapus; periksa manual sebelum melanjutkan.',
        v_old_pol.policyname, v_old_pol.cmd, v_old_pol.roles, v_old_pol.qual;
    END IF;

    DROP POLICY "Read categories" ON public.categories;
  END IF;
END $$;

-- 8.3 Guard keamanan akhir: migrasi BERHENTI (ROLLBACK) jika masih ada policy
--     lain di luar 4 policy Hybrid standar yang belum didaftarkan secara eksplisit.
--     Mencegah policy permissive tak dikenal tertinggal dan membocorkan data.
DO $$
DECLARE
  v_unexpected_policies text;
BEGIN
  SELECT pg_catalog.string_agg(policyname, ', ' ORDER BY policyname)
  INTO v_unexpected_policies
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'categories'
    AND policyname NOT IN (
      'categories_select_system_or_own',
      'categories_insert_own',
      'categories_update_own',
      'categories_delete_own'
    );

  IF v_unexpected_policies IS NOT NULL THEN
    RAISE EXCEPTION
      'Migrasi dibatalkan: ditemukan policy tak terdaftar pada public.categories: [%]. '
      'Catat definisinya dari Bagian 0.10 (untuk rollback), pastikan aman diganti, lalu daftarkan penghapusannya secara eksplisit sebelum menjalankan ulang.',
      v_unexpected_policies;
  END IF;
END $$;

-- 8.4 Berikan table-level privilege INSERT, UPDATE, DELETE kepada role `authenticated`.
--     Hasil audit privilege menunjukkan `authenticated` sebelumnya hanya memiliki
--     SELECT pada public.categories. GRANT ini ditempatkan setelah RLS aktif,
--     4 policy Hybrid terpasang, guard policy lolos, dan seluruh trigger aktif
--     dalam satu transaksi atomik sehingga pembatasan keamanan tetap ditegakkan
--     oleh RLS dan trigger.
GRANT INSERT, UPDATE, DELETE ON TABLE public.categories TO authenticated;

COMMIT;


-- =============================================================================
-- BAGIAN 9: LANGKAH VERIFIKASI PASCA-MIGRASI (READ-ONLY)
-- =============================================================================
/*
-- 9.1 Pastikan seluruh 14 kategori lama bertanda is_system = true & user_id IS NULL
SELECT COUNT(*) AS total_system_categories
FROM public.categories
WHERE is_system = true AND user_id IS NULL;

SELECT id, name, type, is_system, user_id
FROM public.categories
ORDER BY is_system DESC, type, name;

-- 9.1b Pastikan kategori sistem wajib 'Cicilan Kredit' tersedia tepat 1 baris
SELECT id, name, type, is_system, user_id
FROM public.categories
WHERE name = 'Cicilan Kredit'
  AND type = 'PENGELUARAN'
  AND is_system = true
  AND user_id IS NULL;

-- 9.2 Pastikan seluruh transaksi lama tetap utuh relasinya
SELECT COUNT(*) AS total_tx_with_category
FROM public.transactions t
JOIN public.categories c ON c.id = t.category_id;

-- 9.3 Verifikasi constraint, index, FK, trigger, dan 4 RLS policy
SELECT conname, contype, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.categories'::regclass
ORDER BY conname;

-- 9.3b Pastikan constraint & backing index global lama `categories_name_type_key`
--      sudah BENAR-BENAR hilang (keduanya harus mengembalikan 0 baris)
SELECT conname, contype
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.categories'::regclass
  AND conname = 'categories_name_type_key';

SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'categories'
  AND indexname = 'categories_name_type_key';

-- 9.3c Verifikasi penuh kedua unique partial index pengganti (jumlah kolom,
--      keunikan, predicate, indisvalid = true, indisready = true)
SELECT
  c.relname AS indexname,
  am.amname,
  i.indnkeyatts,
  i.indnatts,
  i.indisunique,
  i.indisvalid,
  i.indisready,
  pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS predicate,
  pg_catalog.pg_get_indexdef(i.indexrelid) AS indexdef
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
JOIN pg_catalog.pg_am am ON am.oid = c.relam
WHERE i.indrelid = 'public.categories'::regclass
  AND c.relname IN ('categories_user_type_name_uidx', 'categories_system_type_name_uidx')
ORDER BY c.relname;

-- 9.3d Pastikan tidak ada unique index global lain selain Primary Key & 2 partial index
SELECT
  c.relname AS unexpected_unique_index,
  pg_catalog.pg_get_indexdef(i.indexrelid) AS indexdef
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
WHERE i.indrelid = 'public.categories'::regclass
  AND i.indisunique = true
  AND NOT i.indisprimary
  AND c.relname NOT IN ('categories_user_type_name_uidx', 'categories_system_type_name_uidx');

-- 9.3e Seluruh index pada categories & transactions
SELECT tablename, indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('categories', 'transactions')
ORDER BY tablename, indexname;

-- 9.3f Pastikan FK transactions_category_id_fkey tetap ada dengan confdeltype 'a'/'r'
SELECT conname, confdeltype, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.transactions'::regclass
  AND confrelid = 'public.categories'::regclass
  AND contype = 'f';

SELECT policyname, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'categories'
ORDER BY cmd, policyname;

-- 9.3g Verifikasi privilege tabel public.categories untuk role `authenticated`
--      (harus mencakup SELECT, INSERT, UPDATE, DELETE)
SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'categories'
  AND grantee = 'authenticated'
ORDER BY privilege_type;

SELECT tgrelid::regclass AS table_name, tgname, tgenabled
FROM pg_catalog.pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('public.categories'::regclass, 'public.transactions'::regclass)
ORDER BY table_name, tgname;

-- 9.3h Verifikasi hak EXECUTE 3 fungsi trigger (semua harus false untuk
--      PUBLIC direct ACL, anon, authenticated, dan service_role)
SELECT
  n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS func_sig,
  COALESCE(
    (
      SELECT BOOL_OR(a.privilege_type = 'EXECUTE')
      FROM pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))
      ) AS a
      WHERE a.grantee = 0
    ),
    false
  ) AS public_direct_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'), p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'), p.oid, 'EXECUTE') AS authenticated_exec,
  pg_catalog.has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'service_role'), p.oid, 'EXECUTE') AS service_role_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'categories_guard_before_write',
    'categories_guard_before_delete',
    'transactions_check_category_owner'
  )
ORDER BY p.proname;
*/


-- =============================================================================
-- BAGIAN 10: PROSEDUR ROLLBACK TERKONTROL
-- =============================================================================
-- PERINGATAN PENTING:
--   - Rollback PENUH (Opsi A: drop kolom `user_id` & `is_system`) TIDAK BOLEH
--     dijalankan jika sudah ada >= 1 kategori pribadi (`is_system = false` atau
--     `user_id IS NOT NULL`). Menghapus kolom kepemilikan saat ada kategori
--     pribadi akan membocorkan data pribadi ke seluruh pengguna, sedangkan
--     menghapus barisnya akan menghilangkan data milik pengguna.
--   - Jika sudah ada kategori pribadi di produksi, gunakan Opsi B (Rollback
--     Non-Destruktif / Feature Freeze): hentikan operasi tulis kategori pribadi
--     sambil TETAP mempertahankan kolom `user_id`, `is_system`, dan isolasi
--     `SELECT` agar tidak ada data yang hilang maupun bocor.
-- =============================================================================

/*
-- ---------------------------------------------------------------------------
-- OPSI A: ROLLBACK PENUH (HANYA JIKA BELUM ADA KATEGORI PRIBADI SAMA SEKALI)
-- Dilengkapi hard guard yang otomatis membatalkan rollback jika:
--   (1) ditemukan >= 1 kategori pribadi, ATAU
--   (2) terdapat duplikat (name, type) sehingga pemulihan UNIQUE global gagal.
-- Idempotent: aman jika dijalankan ulang setelah rollback sebagian/penuh.
-- ---------------------------------------------------------------------------
BEGIN;

-- Hard guard 1 & 2: cek eksistensi kolom Hybrid, jumlah kategori pribadi, dan
-- syarat keunikan (name, type) sebelum memulihkan UNIQUE global lama.
DO $$
DECLARE
  v_has_is_system boolean;
  v_has_user_id boolean;
  v_custom_count bigint := 0;
  v_dup_count bigint := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.categories'::regclass
      AND attname = 'is_system'
      AND NOT attisdropped
  ) INTO v_has_is_system;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.categories'::regclass
      AND attname = 'user_id'
      AND NOT attisdropped
  ) INTO v_has_user_id;

  IF v_has_is_system AND v_has_user_id THEN
    EXECUTE 'SELECT COUNT(*) FROM public.categories WHERE is_system = false OR user_id IS NOT NULL'
      INTO v_custom_count;
  ELSIF v_has_is_system THEN
    EXECUTE 'SELECT COUNT(*) FROM public.categories WHERE is_system = false'
      INTO v_custom_count;
  ELSIF v_has_user_id THEN
    EXECUTE 'SELECT COUNT(*) FROM public.categories WHERE user_id IS NOT NULL'
      INTO v_custom_count;
  END IF;

  IF v_custom_count > 0 THEN
    RAISE EXCEPTION
      'Rollback penuh DIBATALKAN: ditemukan % kategori pribadi. '
      'Menghapus kolom user_id/is_system atau memulihkan UNIQUE (name, type) global akan '
      'membocorkan data pribadi atau merusak data pengguna. '
      'Gunakan Opsi B (Rollback Non-Destruktif / Feature Freeze).',
      v_custom_count;
  END IF;

  SELECT COUNT(*)
  INTO v_dup_count
  FROM (
    SELECT name, type
    FROM public.categories
    GROUP BY name, type
    HAVING COUNT(*) > 1
  ) dup;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION
      'Rollback penuh DIBATALKAN: ditemukan % pasangan (name, type) duplikat sehingga '
      'constraint lama categories_name_type_key UNIQUE (name, type) tidak dapat dipulihkan.',
      v_dup_count;
  END IF;
END $$;

-- 1. Hapus 3 trigger & 3 function baru (idempotent)
DROP TRIGGER IF EXISTS trg_transactions_check_category_owner ON public.transactions;
DROP FUNCTION IF EXISTS public.transactions_check_category_owner();

DROP TRIGGER IF EXISTS trg_categories_guard_before_delete ON public.categories;
DROP FUNCTION IF EXISTS public.categories_guard_before_delete();

DROP TRIGGER IF EXISTS trg_categories_guard_before_write ON public.categories;
DROP FUNCTION IF EXISTS public.categories_guard_before_write();

-- 2. Hapus 4 policy Hybrid baru & cabut kembali privilege tulis `authenticated` (idempotent)
REVOKE INSERT, UPDATE, DELETE ON TABLE public.categories FROM authenticated;
DROP POLICY IF EXISTS categories_select_system_or_own ON public.categories;
DROP POLICY IF EXISTS categories_insert_own ON public.categories;
DROP POLICY IF EXISTS categories_update_own ON public.categories;
DROP POLICY IF EXISTS categories_delete_own ON public.categories;

-- 3. Pulihkan policy lama `"Read categories"` (hasil audit aktual Bagian 0.10:
--    FOR SELECT TO authenticated USING (true)) secara idempotent.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'categories'
      AND policyname = 'Read categories'
  ) THEN
    CREATE POLICY "Read categories"
      ON public.categories
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;
END $$;

-- 4. Pulihkan constraint UNIQUE global lama `categories_name_type_key` DAHULU
--    (otomatis membuat kembali backing index-nya; zero-gap uniqueness),
--    hanya setelah lolos hard guard v_custom_count = 0 & v_dup_count = 0.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.categories'::regclass
      AND conname = 'categories_name_type_key'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_name_type_key UNIQUE (name, type);
  END IF;
END $$;

-- 5. Hapus index & CHECK constraint baru (idempotent)
--    (FK transactions_category_id_fkey ON DELETE RESTRICT/NO ACTION TIDAK dihapus
--    karena merupakan perlindungan integritas standar.)
DROP INDEX IF EXISTS public.transactions_user_category_idx;
DROP INDEX IF EXISTS public.categories_user_type_idx;
DROP INDEX IF EXISTS public.categories_system_type_name_uidx;
DROP INDEX IF EXISTS public.categories_user_type_name_uidx;

ALTER TABLE public.categories
  DROP CONSTRAINT IF EXISTS categories_ownership_check,
  DROP CONSTRAINT IF EXISTS categories_type_check,
  DROP CONSTRAINT IF EXISTS categories_name_length_check;

-- 6. Hapus kolom baru (terjamin aman hanya karena hard guard v_custom_count = 0)
ALTER TABLE public.categories
  DROP COLUMN IF EXISTS is_system,
  DROP COLUMN IF EXISTS user_id;

COMMIT;
*/

/*
-- ---------------------------------------------------------------------------
-- OPSI B: ROLLBACK NON-DESTRUKTIF / FEATURE FREEZE
-- Gunakan opsi ini jika SUDAH ADA kategori pribadi di produksi sehingga
-- rollback penuh tidak aman.
--   - TIDAK memulihkan constraint global `categories_name_type_key` (UNIQUE (name, type))
--     karena akan gagal/merusak jika dua pengguna memiliki kategori pribadi bernama sama.
--   - TETAP mempertahankan `categories_user_type_name_uidx`, `categories_system_type_name_uidx`,
--     kolom `user_id` & `is_system`, policy `categories_select_system_or_own`,
--     FK `transactions_category_id_fkey`, serta seluruh trigger proteksi.
--   - Hanya menonaktifkan operasi tulis (INSERT/UPDATE/DELETE) kategori pribadi.
--   - Idempotent: aman jika dijalankan ulang.
-- ---------------------------------------------------------------------------
BEGIN;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.categories FROM authenticated;
DROP POLICY IF EXISTS categories_insert_own ON public.categories;
DROP POLICY IF EXISTS categories_update_own ON public.categories;
DROP POLICY IF EXISTS categories_delete_own ON public.categories;

COMMIT;
*/
