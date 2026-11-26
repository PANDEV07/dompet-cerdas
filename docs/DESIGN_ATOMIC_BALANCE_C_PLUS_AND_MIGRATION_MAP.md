# MYFINANCE — DOKUMEN DESAIN FINAL ALTERNATIF C+ & PETA URUTAN MIGRASI TERPADU (REVISI 2 — KEPUTUSAN DISETUJUI)

- **Dokumen:** `docs/DESIGN_ATOMIC_BALANCE_C_PLUS_AND_MIGRATION_MAP.md`
- **Status:** **SELURUH TAHAP (0A, 1B, 2B, 3B, & TAHAP B FASE 1 + DEPLOY 4B + FASE 2) EXECUTED & POST-VERIFICATION PASS DI PRODUCTION**
- **Target Database:** Supabase Production **MyFinance** (`nxjwqqyuzktrhliaibbn`, region `eu-central-1`, PostgreSQL `17.11`)
- **Peringatan Lingkungan Produksi:** **TIDAK TERSEDIA STAGING PROJECT.** Seluruh perubahan database akan dieksekusi langsung pada database produksi aktif (`5` pengguna, `50` transaksi, `38` cicilan `PAID`, `1` baris `opening_balances`). Seluruh operasi berisiko tinggi ditandai eksplisit **`[RISIKO PRODUKSI]`**.
- **Ruang Lingkup Dokumen Ini:** Revisi final spesifikasi arsitektur **Alternatif C+** dan peta orkestrasi migrasi (**Tahap 0A → Tahap 1B → Tahap 2B → Tahap 3B → Tahap B**). Dokumen ini **tidak** mengubah kode aplikasi, SQL draft eksisting, database, privilege, konfigurasi, maupun Git.

---

## 1. Keputusan Arsitektur yang Sudah Disetujui (Locked Decisions)

Lima keputusan arsitektur berikut telah disetujui secara eksplisit dan dikunci sebagai spesifikasi wajib implementasi:

1. **Penggabungan Bagian 5B (`credit_installments`) ke Tahap B Fase 1 (Atomik):**
   - `public.pay_credit_installment(...)` diubah menjadi `SECURITY DEFINER` (ditambah lock saldo, cek `profiles.is_active IS TRUE`, rumus saldo `opening_balances`, validasi `p_payment_date >= effective_date`, dan lookup `'Cicilan Kredit' AND is_system = true`) **DAN** `REVOKE UPDATE ON TABLE public.credit_installments FROM authenticated, anon, PUBLIC, service_role;` dijalankan **pada fase yang sama (Tahap B — Fase 1, dalam 1 transaksi atomik)**.
   - Tidak ada jeda waktu di mana `pay_credit_installment` sudah `SECURITY DEFINER` sementara `UPDATE` langsung `credit_installments` masih terbuka, dan `pay_credit_installment` hanya disentuh 1 kali di produksi.
2. **Hak `EXECUTE` RPC User-Facing Hanya untuk `authenticated`:**
   - Seluruh 6 RPC user-facing Tahap B (serta 3 RPC Tahap 3B saat revisi draft 3B) memakai pola wajib:
     `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role;` diikuti `GRANT EXECUTE ON FUNCTION ... TO authenticated;`.
   - `service_role`, `anon`, dan `PUBLIC` **tidak** diberikan hak `EXECUTE` pada RPC user-facing.
3. **Penolakan Pembayaran Cicilan Sebelum `effective_date`:**
   - Di dalam `public.pay_credit_installment(...)`, apabila `public.opening_balances` tersedia untuk `v_user_id` dan `p_payment_date < v_effective_date`, fungsi **wajib menolak** (`RAISE EXCEPTION`) agar pembayaran cicilan tidak pernah melompati pengurangan saldo aktual.
4. **Penutupan Celah `TRUNCATE` `public.opening_balances` Lebih Awal (Tahap 0A — Terpisah, Minimal, & Terkontrol):**
   - Hak `TRUNCATE` (serta privilege non-DML berbahaya `REFERENCES`, `TRIGGER`, `MAINTAIN` yang tidak dipakai aplikasi) pada `public.opening_balances` ditutup **sebelum Tahap 1B** melalui tindakan keamanan darurat terpisah (**Tahap 0A**).
   - **Status terkini (2026-11-24):** **SELESAI — `EXECUTED` & `POST-VERIFICATION PASS`** di Supabase Production (`nxjwqqyuzktrhliaibbn`). Lihat rincian lengkap pada **Bagian 8 (Log Status Eksekusi Migrasi Produksi)**. *(Catatan historis awal desain: sebelumnya belum dijalankan hingga persetujuan eksekusi diberikan dan preflight Query 0.1–0.5 lulus.)*
5. **Pengaturan Privilege Fungsi Eksplisit pada Draft Tahap 1B & Tahap 3B (`pg_default_acl`):**
   - Karena audit produksi membuktikan `pg_default_acl` pada schema `public` otomatis memberikan `EXECUTE` setiap fungsi baru kepada `anon`, `authenticated`, dan `service_role`, draft **Tahap 1B** dan **Tahap 3B** wajib direvisi (sebelum eksekusi) agar secara eksplisit menjalankan `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role;` untuk seluruh fungsi trigger/internal dan `GRANT EXECUTE ... TO authenticated` hanya untuk RPC user-facing.

---

## 2. Ringkasan Fakta Produksi Terverifikasi (Baseline Audit READ-ONLY Pra-Stage 0A)

*(Catatan historis: bagian ini mempertahankan kondisi baseline produksi sebelum Stage 0A dieksekusi. Untuk perubahan ACL `public.opening_balances` pasca-eksekusi Stage 0A, lihat **Bagian 8**.)*

1. **PostgreSQL `17.11`**, owner seluruh tabel & fungsi di `public` adalah `postgres` (`rolsuper = false`, `rolbypassrls = true`).
2. **Role Inheritance:** `authenticated`, `anon`, dan `service_role` tidak mewarisi role lain (`pg_auth_members` parent = 0) dan memiliki `0` tabel di schema `public`. `PUBLIC` memiliki `false` untuk semua privilege pada `transactions` dan `opening_balances`, dan `raw_column_acl = null` di seluruh 14 kolom.
3. **`pg_default_acl`:** Owner `postgres` dan `supabase_admin` pada `public` otomatis memberi `arwdDxtm` untuk tabel baru dan `EXECUTE` untuk fungsi baru ke `anon`, `authenticated`, `service_role`.
4. **Struktur & Relasi Aktual:**
   - `public.opening_balances`: `PRIMARY KEY (user_id)`, `CHECK (amount >= 0)`, FK `user_id -> auth.users(id) ON DELETE CASCADE`, trigger `set_opening_balance_updated_at` (`BEFORE UPDATE`, `SECURITY INVOKER`, `proconfig = null`), ACL aktual `authenticated=arwdDxtm` (**mengandung `TRUNCATE` yang melewati RLS**).
   - `public.transactions`: `PRIMARY KEY (id)`, `CHECK (amount > 0)`, `CHECK (type IN ('PEMASUKAN', 'PENGELUARAN'))`, `amount numeric(15,2)`, FK `user_id -> auth.users(id) ON DELETE CASCADE`, FK `category_id -> categories(id) ON DELETE NO ACTION`, incoming FK `credit_installments.transaction_id -> transactions(id) ON DELETE SET NULL`, 0 trigger eksisting, 4 kolom `receipt_*` belum ada.
   - Seluruh 7 RLS policy pada kedua tabel mengecek `user_id = (SELECT auth.uid())` **DAN** `profiles.is_active IS TRUE`.
5. **Kondisi Data & `service_role`:**
   - `5` pengguna di `profiles`: `1` dengan `opening_balances` (saldo positif), `4` tanpa `opening_balances` (`3` positif, **`1` negatif**).
   - `50` transaksi (`7 PEMASUKAN`, `43 PENGELUARAN`), `0` invalid, `38` tertaut `credit_installments.transaction_id` (`0` orphan/mismatch/sebelum `effective_date`).
   - `0` pemakaian `SUPABASE_SERVICE_ROLE_KEY`/`supabaseAdmin` di `src/`, `0` Edge Functions di Supabase, `0` `pg_cron`/`pg_net`, dan dikonfirmasi `0` script/automation/backend eksternal yang menulis langsung ke kedua tabel via `service_role`.

---

## 3. Arsitektur Final: Alternatif C+ (*Atomic Balance Guard*)

### 3.1 Dua Lapisan Pertahanan & Batasan Tegas Pemilik Database

| Lapisan | Aktor Target | Mekanisme | Jaminan & Batasan Jujur |
|---|---|---|---|
| **Lapisan 1 — RPC Atomik + `REVOKE` DML Langsung** | `authenticated` & `service_role` | 6 RPC `SECURITY DEFINER` (`VOLATILE`, `SET search_path = ''`, owner `postgres`) mengambil `_lock_user_balance(v_user_id)` di baris pertama sebelum DML; hak tulis langsung pada `transactions`, `opening_balances`, dan `UPDATE credit_installments` dicabut (`SELECT` tetap aktif dengan RLS). | **Bebas saldo negatif**, **bebas deadlock** untuk seluruh trafik aplikasi, **anti-bypass PostgREST & batch DML**, dan **mengunci transaksi cicilan `PAID` di DB**. |
| **Lapisan 2 — 6 Trigger `AFTER STATEMENT VOLATILE` (*Defense-in-Depth*)** | Jalur `postgres` (SQL Editor / maintenance) & *safety net* internal | 3 trigger single-event pada `transactions` + 3 pada `opening_balances` (valid PG 17.11, tanpa `UPDATE OF`, *early-exit* tabel kosong / non-finansial, `ORDER BY user_id ASC`, guard `read committed`, pengecualian `ON DELETE CASCADE` dari `auth.users`). | Melindungi dari kesalahan tidak disengaja di SQL Editor selama trigger aktif dan `READ COMMITTED`. **BATASAN TEGAS: Trigger *defense-in-depth* TIDAK DAPAT melindungi dari pemilik database (`postgres` / superuser) yang dengan sengaja menonaktifkan trigger (`ALTER TABLE ... DISABLE TRIGGER`), menghapus trigger (`DROP TRIGGER`), mengubah fungsi, atau mengembalikan `GRANT`.** Perlindungan terhadap tindakan sengaja pemilik database bersifat tata kelola akses (*access governance*), bukan kunci teknis SQL. |

### 3.2 Aturan Bisnis Saldo Tetap (Tidak Berubah)
- **Rumus tunggal `_calculate_user_balance(p_user_id uuid)`** (identik dengan `src/lib/gps.ts` dan `src/routes/_authenticated/dasbor.tsx`):
  - Jika `opening_balances` tersedia: `opening_balances.amount + SUM(signed_amount transaksi dengan transaction_date >= effective_date)`.
  - Jika `opening_balances` tidak tersedia: `SUM(signed_amount seluruh transaksi)`.
- **Aturan mutasi `transactions`:**
  - Hitung `net_delta = impact(NEW, eff) - impact(OLD, eff)` (dengan `impact = 0` untuk tanggal `< effective_date` saat `opening_balances` tersedia).
  - Tolak bila **`net_delta < 0 AND saldo_akhir < 0`** (pengeluaran ditolak jika saldo kurang; edit transaksi mencakup perubahan nominal, tipe, dan perpindahan tanggal melintasi `effective_date`; hapus pemasukan ditolak bila saldo menjadi negatif; hapus pengeluaran biasa diizinkan; **1 pengguna eksisting bersaldo negatif tetap dapat menambah pemasukan atau menghapus pengeluaran biasa**).
  - Transaksi yang tertaut `credit_installments.transaction_id` **ditolak** dari `update_transaction` dan `delete_transaction`, tetapi **tetap diizinkan** mengelola 4 kolom `receipt_*` melalui `update_transaction_receipt` (selama `type = 'PENGELUARAN'`).
- **Aturan mutasi `opening_balances`:**
  - Setiap perubahan (`upsert_opening_balance`, maupun `INSERT`/`UPDATE`/`DELETE` via `postgres`) yang menghasilkan `saldo_akhir < 0` **ditolak**.
- **Aturan `pay_credit_installment`:**
  - Tetap atomik, memakai `_lock_user_balance(v_user_id)` di baris pertama sebelum `profiles FOR UPDATE` & `credit_installments FOR UPDATE`, memakai `_calculate_user_balance(v_user_id)`, memeriksa `profiles.is_active IS TRUE`, lookup `'Cicilan Kredit' AND is_system = true`, dan **menolak jika `opening_balances` ada dan `p_payment_date < v_effective_date`**.

### 3.3 Hierarki Urutan Lock Global (Bebas Siklus)
1. `pg_advisory_xact_lock(hashtextextended('myfinance:balance:' || user_id::text, 0))` *(namespace 1-argumen `bigint`, terpisah 100% dari lock 2-argumen `('myfinance:cat_type', category_id)` milik Tahap 1B!)*
2. `public.profiles (FOR UPDATE)` *(hanya `pay_credit_installment`)*
3. `public.credit_simulations (FOR UPDATE)` *(hanya Tahap 3B — tidak menyentuh #1/#2)*
4. `public.credit_installments (ORDER BY id FOR UPDATE)` *(Tahap 3B & `pay_credit_installment`)*
5. `public.opening_balances` / `public.transactions` *(RPC saldo & `pay_credit_installment`)*

---

## 4. Matriks Konsistensi Lengkap: Semua Fungsi, Signature, Hak `EXECUTE`, & Urutan `REVOKE`/`GRANT`

Seluruh fungsi pada seluruh tahap wajib mengikuti pola konsisten untuk mengatasi `pg_default_acl` schema `public`:
1. `CREATE OR REPLACE FUNCTION ...`
2. `REVOKE ALL ON FUNCTION <signature_eksak> FROM PUBLIC, anon, authenticated, service_role;`
3. *(Khusus RPC user-facing saja)* `GRANT EXECUTE ON FUNCTION <signature_eksak> TO authenticated;`

> **Catatan PostgreSQL 17 tentang Trigger Function:** Mencabut `EXECUTE` dari `PUBLIC, anon, authenticated, service_role` pada fungsi bertipe `RETURNS trigger` **tidak mengganggu** eksekusi trigger saat `authenticated` menjalankan DML/RPC, karena trigger dipanggil langsung oleh internal trigger manager PostgreSQL (`ExecCallTriggerFunc`).

### 4.1 Daftar Lengkap Fungsi & Hak `EXECUTE` (Terverifikasi Lintas Tahap)

| Tahap | Signature Eksak Fungsi | Return | Mode Keamanan | Volatility | `search_path` | Cek `auth.uid()` & `is_active` | `EXECUTE`: `auth` / `svc` / `anon` / `PUB` |
|---|---|---|---|---|---|---|---|
| **1B** *(rev)* | `public.categories_guard_before_write()` | `trigger` | `SECURITY INVOKER` | `VOLATILE` | `''` | Via RLS + trigger | `false` / `false` / `false` / `false` |
| **1B** *(rev)* | `public.categories_guard_before_delete()` | `trigger` | `SECURITY INVOKER` | `VOLATILE` | `''` | Via RLS + trigger | `false` / `false` / `false` / `false` |
| **1B** *(rev)* | `public.transactions_check_category_owner()` | `trigger` | `SECURITY INVOKER` | `VOLATILE` | `''` | Cek `NEW.user_id` + owner | `false` / `false` / `false` / `false` |
| **3B** *(rev)* | `public.create_credit_simulation(p_name text, p_credit_type text, p_asset_price numeric, p_down_payment numeric, p_tenor_months integer, p_calculation_method text, p_start_date date, p_rate_periods jsonb, p_installments jsonb)` *(verifikasi param eksak saat revisi draft 3B)* | `uuid` | `SECURITY INVOKER` | `VOLATILE` | `''` | `auth.uid()` + RLS (`is_active`) | **`true`** / `false` / `false` / `false` |
| **3B** *(rev)* | `public.update_credit_simulation(...)` *(signature eksak di draft 3B)* | `uuid` | `SECURITY INVOKER` | `VOLATILE` | `''` | `auth.uid()` + RLS (`is_active`) | **`true`** / `false` / `false` / `false` |
| **3B** *(rev)* | `public.delete_credit_simulation(p_simulation_id uuid)` | `void` | `SECURITY INVOKER` | `VOLATILE` | `''` | `auth.uid()` + RLS (`is_active`) | **`true`** / `false` / `false` / `false` |
| **3B** *(rev)* | `public.credit_installments_guard_before_delete()` | `trigger` | `SECURITY INVOKER` | `VOLATILE` | `''` | Via trigger | `false` / `false` / `false` / `false` |
| **3B** *(rev)* | `public.credit_installments_guard_before_update()` | `trigger` | `SECURITY INVOKER` | `VOLATILE` | `''` | Via trigger | `false` / `false` / `false` / `false` |
| **B-F1** | `public._lock_user_balance(p_user_id uuid)` | `void` | `SECURITY INVOKER` *(internal)* | **`VOLATILE`** | `''` | Cek `read committed` + non-null | `false` / `false` / `false` / `false` |
| **B-F1** | `public._calculate_user_balance(p_user_id uuid)` | `numeric` | `SECURITY INVOKER` *(internal)* | **`VOLATILE`** | `''` | Internal dipanggil setelah lock | `false` / `false` / `false` / `false` |
| **B-F1** | `public.create_transaction(p_type text, p_amount numeric, p_transaction_date date, p_category_id uuid DEFAULT NULL, p_description text DEFAULT NULL, p_payment_method text DEFAULT NULL, p_receipt_path text DEFAULT NULL, p_receipt_mime_type text DEFAULT NULL, p_receipt_size integer DEFAULT NULL, p_receipt_uploaded_at timestamptz DEFAULT NULL)` | `uuid` | **`SECURITY DEFINER`** | **`VOLATILE`** | `''` | **Wajib** `auth.uid()` & `is_active` | **`true`** / `false` / `false` / `false` |
| **B-F1** | `public.update_transaction(p_transaction_id uuid, p_type text, p_amount numeric, p_transaction_date date, p_category_id uuid DEFAULT NULL, p_description text DEFAULT NULL, p_payment_method text DEFAULT NULL)` | `uuid` | **`SECURITY DEFINER`** | **`VOLATILE`** | `''` | **Wajib** `auth.uid()` & `is_active` | **`true`** / `false` / `false` / `false` |
| **B-F1** | `public.delete_transaction(p_transaction_id uuid)` | `uuid` | **`SECURITY DEFINER`** | **`VOLATILE`** | `''` | **Wajib** `auth.uid()` & `is_active` | **`true`** / `false` / `false` / `false` |
| **B-F1** | `public.update_transaction_receipt(p_transaction_id uuid, p_receipt_path text DEFAULT NULL, p_receipt_mime_type text DEFAULT NULL, p_receipt_size integer DEFAULT NULL, p_receipt_uploaded_at timestamptz DEFAULT NULL)` | `uuid` | **`SECURITY DEFINER`** | **`VOLATILE`** | `''` | **Wajib** `auth.uid()` & `is_active` | **`true`** / `false` / `false` / `false` |
| **B-F1** | `public.upsert_opening_balance(p_amount numeric, p_effective_date date)` | `void` | **`SECURITY DEFINER`** | **`VOLATILE`** | `''` | **Wajib** `auth.uid()` & `is_active` | **`true`** / `false` / `false` / `false` |
| **B-F1** | `public.pay_credit_installment(p_installment_id uuid, p_payment_date date DEFAULT CURRENT_DATE, p_payment_method text DEFAULT 'TRANSFER'::text)` | `uuid` | **`SECURITY DEFINER`** | **`VOLATILE`** | `''` | **Wajib** `auth.uid()` & `is_active` | **`true`** / `false` / `false` / `false` |
| **B-F1** | `public.transactions_balance_guard_after_insert()` | `trigger` | `SECURITY INVOKER` | **`VOLATILE`** | `''` | Panggil `_lock_user_balance` | `false` / `false` / `false` / `false` |
| **B-F1** | `public.transactions_balance_guard_after_update()` | `trigger` | `SECURITY INVOKER` | **`VOLATILE`** | `''` | Early-exit jika non-finansial | `false` / `false` / `false` / `false` |
| **B-F1** | `public.transactions_balance_guard_after_delete()` | `trigger` | `SECURITY INVOKER` | **`VOLATILE`** | `''` | Kecualikan `auth.users` cascade | `false` / `false` / `false` / `false` |
| **B-F1** | `public.opening_balances_balance_guard_after_insert()` | `trigger` | `SECURITY INVOKER` | **`VOLATILE`** | `''` | Panggil `_lock_user_balance` | `false` / `false` / `false` / `false` |
| **B-F1** | `public.opening_balances_balance_guard_after_update()` | `trigger` | `SECURITY INVOKER` | **`VOLATILE`** | `''` | Panggil `_lock_user_balance` | `false` / `false` / `false` / `false` |
| **B-F1** | `public.opening_balances_balance_guard_after_delete()` | `trigger` | `SECURITY INVOKER` | **`VOLATILE`** | `''` | Kecualikan `auth.users` cascade | `false` / `false` / `false` / `false` |
| **B-F1** | `public.set_opening_balance_updated_at()` *(eksisting diperkeras)* | `trigger` | `SECURITY INVOKER` | `VOLATILE` | `''` | Hanya set `NEW.updated_at` | `false` / `false` / `false` / `false` |

### 4.2 Urutan Konsisten `REVOKE` / `GRANT` Privilege Tabel Lintas Tahap

| Tahap | Tabel Target | Operasi `REVOKE` / `GRANT` Eksak | Kondisi Akhir Hak `authenticated` | Kondisi Akhir Hak `service_role` |
|---|---|---|---|---|
| **0A** *(Darurat Terpisah — **SELESAI / PASS**)* | `public.opening_balances` | `REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.opening_balances FROM authenticated, anon, PUBLIC;` | `SELECT, INSERT, UPDATE, DELETE` *(celah `TRUNCATE` sudah tertutup di produksi)* | `ALL` *(tidak diubah di 0A)* |
| **1B** *(Belum Dieksekusi)* | `public.categories` | `GRANT INSERT, UPDATE, DELETE ON TABLE public.categories TO authenticated;` *(dengan RLS hybrid)* | `SELECT, INSERT, UPDATE, DELETE` | Tetap |
| **2B** *(Belum Dieksekusi)* | `public.transactions` & `storage.objects` | Tidak ada perubahan privilege tabel `transactions`; tambah Storage RLS `SELECT, INSERT, DELETE` bucket `transaction-receipts` | Tetap | Tetap |
| **3B** *(Belum Dieksekusi)* | `credit_simulations`, `credit_rate_periods`, `credit_installments` | Tidak ada `REVOKE UPDATE` di 3B *(dipindah ke B-F1)* | Tetap | Tetap |
| **B — Fase 1 (4A)** *(Belum Dieksekusi)* | `public.credit_installments` | *(Dalam transaksi atomik yang sama setelah `pay_credit_installment` menjadi `SECURITY DEFINER`)* `REVOKE UPDATE ON TABLE public.credit_installments FROM authenticated, anon, PUBLIC, service_role;` | `SELECT, INSERT, DELETE` *(tanpa `UPDATE`)* | `SELECT, INSERT, DELETE` *(tanpa `UPDATE`)* |
| **B — Fase 1 (4A)** *(Belum Dieksekusi)* | `public.transactions`, `public.opening_balances` | `REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.transactions, public.opening_balances FROM service_role, anon, PUBLIC;` *(DML `authenticated` masih sementara terbuka menunggu Deploy 4B)* | `SELECT, INSERT, UPDATE, DELETE` *(sementara)* | **`SELECT` saja** |
| **B — Fase 2 (4C)** *(Belum Dieksekusi)* | `public.transactions`, `public.opening_balances` | `REVOKE INSERT, UPDATE, DELETE ON TABLE public.transactions, public.opening_balances FROM authenticated;` | **`SELECT` saja** | **`SELECT` saja** |

*(Pada seluruh tahap, `anon` dan `PUBLIC` tetap memiliki `false` untuk semua privilege pada tabel-tabel finansial tersebut.)*

---

## 5. Peta Urutan Migrasi Terpadu & Realitas Ketersediaan (Bukan Zero-Downtime Mutlak)

```mermaid
flowchart TD
    S0["Tahap 0: Backup Produksi & Maintenance Window"] --> S0A["Tahap 0A (Darurat Minimal):<br/>REVOKE TRUNCATE/REFERENCES/TRIGGER/MAINTAIN<br/>pada opening_balances dari authenticated/anon/PUBLIC"]
    S0A --> S1["Tahap 1B: Category CRUD<br/>(setelah revisi REVOKE fungsi trigger)"]
    S1 --> S2["Tahap 2B: Receipt Upload<br/>(4 kolom receipt_* + CHECK + private bucket)"]
    S2 --> S3["Tahap 3B: Credit Simulations CRUD<br/>(tanpa Bagian 5B; setelah revisi REVOKE/GRANT fungsi)"]
    S3 --> SB1["Tahap B — Fase 1 (4A):<br/>Helper + 6 RPC SECURITY DEFINER (termasuk pay_credit_installment)<br/>+ REVOKE UPDATE credit_installments (Bagian 5B)<br/>+ 6 Trigger Lapisan 2 + REVOKE DML service_role<br/>+ Index CONCURRENTLY"]
    SB1 --> FE["Deploy Kode Aplikasi (4B):<br/>Tahap 1B + 2B + 3B + 6 Hook db.ts ke 5 RPC baru"]
    FE --> SB2["Tahap B — Fase 2 (4C):<br/>REVOKE INSERT/UPDATE/DELETE authenticated<br/>pada transactions & opening_balances"]
    SB2 --> VER["Verifikasi End-to-End Produksi & Pemantauan"]
```

### Peringatan Kritis: Dua Fase Tahap B **BUKAN Jaminan *Zero-Downtime* Mutlak**

Pemisahan Tahap B menjadi **Fase 1 (4A) → Deploy Frontend (4B) → Fase 2 (4C)** meminimalkan jendela ketidakcocokan skema-kode, **tetapi secara jujur TIDAK menjamin *zero-downtime* mutlak** di produksi karena 4 alasan nyata:

1. **Lock DDL singkat (*micro-downtime*):** `ALTER TABLE`, `CREATE OR REPLACE TRIGGER`, `DROP CONSTRAINT`, dan `REVOKE` membutuhkan `ACCESS EXCLUSIVE` atau `SHARE ROW EXCLUSIVE` lock pada tabel target. Bila ada query/transaksi aktif pada saat yang sama, request pengguna akan tertahan sesaat hingga lock dilepas — atau gagal bila melewati batas timeout.
2. **Tab browser dengan bundle JS lama saat Fase 2 (4C):** Pengguna yang membuka tab MyFinance sebelum Deploy 4B dan belum me-refresh halaman setelah Fase 2 (`REVOKE authenticated`) akan menerima error `42501 permission denied` hingga mereka memuat ulang halaman.
3. **Perubahan perilaku langsung sejak Fase 1 (4A):** Begitu trigger Lapisan 2 dan `pay_credit_installment` baru aktif di Fase 1, setiap pengeluaran yang membuat saldo negatif (serta pembayaran cicilan bertanggal `< effective_date`) langsung ditolak — termasuk untuk 1 pengguna eksisting bersaldo negatif yang belum memulihkan saldonya.
4. **Kegagalan `lock_timeout` saat trafik paralel:** Penggunaan `SET LOCAL lock_timeout = '5s'` melindungi produksi dari antrean panjang, namun artinya migrasi sendiri bisa sengaja batal (*abort*) dan harus diulang di waktu sepi.

---

## 6. Matriks Risiko Lock, Timeout, & Prosedur Pembatalan Migrasi (*Abort & Rollback*)

### 6.1 Standar Timeout Wajib pada Setiap Blok Migrasi Produksi
- Di awal setiap blok transaksi `BEGIN;`:
  - `SET LOCAL lock_timeout = '5s';` — mencegah antrean lock DDL menumpuk di belakang transaksi aktif dan melumpuhkan produksi.
  - `SET LOCAL statement_timeout = '30s';` — mencegah statement menggantung terlalu lama.
- Khusus `CREATE INDEX CONCURRENTLY` pada Tahap B Fase 1: dijalankan **di luar transaksi `BEGIN..COMMIT`**, dengan `SET lock_timeout = '5s';` pada sesi, lalu verifikasi `indisvalid = true` (bila gagal dan meninggalkan index `INVALID`, segera jalankan `DROP INDEX CONCURRENTLY`).

### 6.2 Risiko Lock & Prosedur Pembatalan / Rollback Per Tahap

| Tahap | Operasi `[RISIKO PRODUKSI]` | Jenis Lock PostgreSQL | Risiko Utama | Prosedur Pembatalan (*Abort*) & Rollback |
|---|---|---|---|---|
| **0A** | `REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON opening_balances` | Metadata / `ACCESS EXCLUSIVE` sangat singkat (milidetik) | Nyaris nol dampak ke aplikasi (`authenticated` tidak pernah memanggil `TRUNCATE`). | Bila `55P03` (`lock_timeout`), transaksi otomatis rollback; ulangi saat sepi. Tidak perlu rollback privilege karena `TRUNCATE` adalah celah keamanan. |
| **1B** | `ALTER TABLE categories ADD COLUMN`, `DROP CONSTRAINT categories_name_type_key`, `CREATE TRIGGER` | `ACCESS EXCLUSIVE` pada `categories` + `SHARE ROW EXCLUSIVE` pada `transactions` (`trg_transactions_check_category_owner`) | Memblokir singkat pembacaan kategori & penulisan transaksi saat DDL berjalan. | Bila gagal di dalam `BEGIN..COMMIT` → rollback otomatis 100%. Pasca-commit: jalankan blok rollback draft 1B (non-destruktif terhadap transaksi). |
| **2B** | `ALTER TABLE transactions ADD COLUMN` + 5 `CHECK` constraints | `ACCESS EXCLUSIVE` pada `transactions` | Memblokir singkat semua query ke `transactions` selama validasi 50 baris. | Bila gagal di dalam `BEGIN..COMMIT` → rollback otomatis. Pasca-commit: blok rollback draft 2B (hanya hapus kolom jika 0 transaksi ber-nota). |
| **3B** | `CHECK` constraints + 2 `CREATE TRIGGER` pada `credit_installments` | `ACCESS EXCLUSIVE` / `SHARE ROW EXCLUSIVE` pada tabel kredit | Memblokir singkat `pay_credit_installment` saat DDL berjalan. | Bila gagal di dalam `BEGIN..COMMIT` → rollback otomatis. Pasca-commit: `DROP TRIGGER` + `DROP FUNCTION` 3 RPC & 2 trigger (0 data dihapus). |
| **B — Fase 1 (4A)** | `CREATE OR REPLACE FUNCTION pay_credit_installment` + `REVOKE UPDATE credit_installments` + 6 `CREATE TRIGGER` pada `transactions` & `opening_balances` + `REVOKE service_role` | `SHARE ROW EXCLUSIVE` pada `transactions` & `opening_balances`; `ACCESS EXCLUSIVE` singkat pada `credit_installments` | `pay_credit_installment` & validasi saldo negatif langsung aktif; bila terjadi bug, pembayaran cicilan atau transaksi bisa tertolak. | **Rollback Fase 1 (non-destruktif, 0 data hilang):** 1) `DROP TRIGGER` 6 trigger saldo; 2) kembalikan `pay_credit_installment` dari salinan verbatim `docs/pay_credit_installment_baseline.sql` (`SECURITY INVOKER`); 3) `GRANT UPDATE ON credit_installments TO authenticated;` (hanya bila kembali ke baseline `SECURITY INVOKER`!); 4) `DROP FUNCTION` 5 RPC baru & 2 helper. |
| **Deploy 4B** | Push kode frontend baru (Lovable / produksi) | Tidak ada lock DB | Bug UI/RPC mismatch menyebabkan gagal mutasi di frontend. | Revert deploy frontend ke versi sebelum 4B (aman karena Fase 2 `REVOKE authenticated` belum dijalankan!). |
| **B — Fase 2 (4C)** | `REVOKE INSERT, UPDATE, DELETE` `authenticated` pada `transactions` & `opening_balances` | Metadata lock singkat (milidetik) | Tab browser lama yang belum refresh mendapat `42501 permission denied`; jika ada jalur frontend yang terlewat belum migrasi ke RPC, fitur itu akan gagal. | **Rollback darurat Fase 2 (< 1 detik, non-destruktif):** `GRANT INSERT, UPDATE, DELETE ON TABLE public.transactions, public.opening_balances TO authenticated;` *(tetap JANGAN kembalikan `TRUNCATE` maupun `service_role` DML)*. |

### 6.3 Prosedur Pembatalan Migrasi (*Abort Protocol*) — Kondisi Stop Wajib
Hentikan segera rangkaian migrasi dan **JANGAN lanjut ke tahap berikutnya** apabila salah satu kondisi ini muncul:
1. **Preflight gagal:** perubahan anomali data baru (duplikat `opening_balances`, `orphan_installment_tx_links > 0`, `categories` `'Cicilan Kredit'` tidak tepat 1, atau `pay_credit_installment` live berbeda dari `docs/pay_credit_installment_baseline.sql`).
2. **Error `55P03` (`lock_not_available`) atau `57014` (`query_canceled`):** transaksi gagal karena timeout — biarkan rollback otomatis, periksa `pg_stat_activity` secara read-only, tunggu trafik reda sebelum mencoba ulang.
3. **Verifikasi `pg_default_acl` gagal:** ditemukan fungsi internal/trigger dengan `EXECUTE = true` untuk `anon`/`authenticated`/`PUBLIC`/`service_role`, atau RPC user-facing dengan `EXECUTE = true` untuk `anon`/`PUBLIC`/`service_role`.
4. **Kegagalan uji pascamigrasi tahap berjalan:** `pay_credit_installment`, upload nota, atau pembacaan dashboard gagal — lakukan rollback tahap berjalan sebelum melanjutkan.
5. **Trafik DML langsung masih terlihat di Supabase Logs sebelum 4C:** tunda Fase 2 hingga 0 request DML langsung tersisa dari bundle frontend lama.

---

## 7. Daftar Pemeriksaan Terakhir Sebelum Implementasi (*Pre-Implementation Readiness Checklist*)

Seluruh item berikut wajib terverifikasi sebelum mulai menyusun draft SQL Tahap B, merevisi draft Tahap 1B/3B, dan mengubah kode `src/lib/db.ts`:

- [x] **Keputusan 1–5 terkunci** di dokumen ini (Bagian 5B digabung ke Tahap B Fase 1 atomik; `EXECUTE` RPC user-facing hanya `authenticated`; tolak `p_payment_date < effective_date`; Tahap 0A tutup `TRUNCATE` lebih awal; `REVOKE ALL` eksplisit pada fungsi draft 1B & 3B).
- [x] **Audit READ-ONLY produksi selesai** (PostgreSQL 17.11, struktur kolom/constraint/FK/index/RLS/ACL, 0 `service_role` aktif, 0 Edge Functions, 0 `pg_cron`/`pg_net`, 1 user eksisting bersaldo negatif teridentifikasi).
- [x] **Matriks konsistensi fungsi, signature, `EXECUTE`, dan urutan `REVOKE`/`GRANT`** telah divalidasi lintas Tahap 0A, 1B, 2B, 3B, dan B.
- [x] **Tahap 0A (Tindakan Keamanan Minimal `opening_balances`)** — draft Revisi 4 disusun (`docs/migrations/20261122_stage_0A_revoke_opening_balances_privileges_draft.sql`), preflight lulus, dieksekusi di produksi (`nxjwqqyuzktrhliaibbn`), dan **POST-VERIFICATION PASS** (lihat Bagian 8).
- [ ] **Persetujuan implementasi dari pemilik proyek** untuk tahapan berikutnya yang **BELUM DIEKSEKUSI**:
  1. Memperbarui draft **Tahap 1B** (`docs/migrations/20261121_categories_hybrid_draft.sql`) & **Tahap 3B** (`docs/migrations/20261122_credit_simulations_crud_draft.sql`) dengan `REVOKE ALL ON FUNCTION ...` eksplisit (`pg_default_acl`) dan sinkronisasi catatan Bagian 5B — *belum direvisi & belum dieksekusi*.
  2. Menyusun draft SQL **Tahap B — Fase 1** & **Tahap B — Fase 2** (`docs/migrations/20261122_atomic_balance_c_plus_phase1_draft.sql` & `phase2_draft.sql`) — *belum disusun & belum dieksekusi*.
  3. Mengimplementasikan migrasi 6 hook di `src/lib/db.ts` (+ `types.ts` + test `db.test.tsx` & `receipts.test.tsx`) dan memverifikasi `tsc`, `vitest`, `eslint`, dan `vite build` — *belum dikerjakan*.
  4. Menjalankan migrasi **Tahap 1B → Tahap 2B → Tahap 3B → Tahap B** secara berurutan di produksi setelah masing-masing mendapat persetujuan terpisah.
- [ ] **Backup manual Supabase Production (`nxjwqqyuzktrhliaibbn`)** diambil tepat sebelum jendela eksekusi Tahap 1B dan sebelum Tahap B dimulai.
- [ ] **Konfirmasi jendela waktu trafik rendah (*low-traffic window*)** & akun uji khusus milik Anda sendiri untuk verifikasi pascamigrasi di produksi.

---

## 8. Log Status Eksekusi Migrasi Produksi

### 8.1 Ringkasan Status Seluruh Tahap (Per 2026-11-26)

| Tahap | Cakupan | Status Produksi (`nxjwqqyuzktrhliaibbn`) | Catatan Bukti |
|---|---|---|---|
| **Stage 0A** | Pencabutan `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` pada `public.opening_balances` dari `authenticated`, `anon`, `PUBLIC` | **SELESAI (`EXECUTED` & `POST-VERIFICATION PASS`)** | `docs/migrations/20261122_stage_0A_revoke_opening_balances_privileges_draft.sql` (Revisi 4). Detail di Bagian 8.2. |
| **Tahap 1B** | Category CRUD Hybrid (`public.categories`) | **SELESAI (`EXECUTED` & `POST-VERIFICATION PASS`)** | `docs/migrations/20261121_categories_hybrid_draft.sql` (Revisi 10, 2026-11-24). Detail di Bagian 8.3. |
| **Tahap 2B** | Receipt Upload (`public.transactions` 4 kolom `receipt_*` + private bucket `transaction-receipts`) | **SELESAI (`EXECUTED` & `POST-VERIFICATION PASS`)** | `docs/migrations/20261122_transaction_receipts_draft.sql` (Revisi 3, 2026-11-24). Detail di Bagian 8.4. |
| **Tahap 3B** | Credit Simulations CRUD & Proteksi Cicilan `PAID` | **SELESAI (`EXECUTED` & `POST-VERIFICATION PASS`)** | `docs/migrations/20261122_credit_simulations_crud_draft.sql` (Revisi 4, 2026-11-26). Detail di Bagian 8.5. |
| **Tahap B — Fase 1 (4A)** | Helper + 6 RPC `SECURITY DEFINER` (termasuk `pay_credit_installment` + Bagian 5B `REVOKE UPDATE credit_installments`) + 6 Trigger Lapisan 2 + `REVOKE service_role` + Index `CONCURRENTLY` | **SELESAI (`EXECUTED` & `POST-VERIFICATION PASS`)** | `docs/migrations/20261126_atomic_balance_c_plus_phase1_draft.sql` (2026-11-26). Detail di Bagian 8.6. |
| **Tahap B — Deploy 4B & Fase 2 (4C)** | Deploy frontend (commit `8310bcb` ke `main` / Lovable) lalu `REVOKE INSERT/UPDATE/DELETE` `authenticated` pada `transactions` & `opening_balances` | **SELESAI (`EXECUTED` & `POST-VERIFICATION PASS`)** | `docs/migrations/20261126_atomic_balance_c_plus_phase2_draft.sql` (2026-11-26). Detail di Bagian 8.7. |

### 8.2 Catatan Eksekusi & Verifikasi Stage 0A (2026-11-24)

- **Environment:** Supabase Production
- **Project ID:** `nxjwqqyuzktrhliaibbn` (`eu-central-1`, PostgreSQL `17.11`)
- **Tabel Target:** `public.opening_balances`
- **Arsip Rancangan SQL:** `docs/migrations/20261122_stage_0A_revoke_opening_balances_privileges_draft.sql` (Revisi 4 — dipertahankan utuh sebagai arsip rancangan)
- **Status Akhir:** **`EXECUTED` dan `POST-VERIFICATION PASS`**
- **Ringkasan Eksekusi Atomik:**
  - Transaksi tunggal (`BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '15s'; REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.opening_balances FROM authenticated, anon, PUBLIC; COMMIT;`) berhasil di-`COMMIT` dalam **satu pemanggilan atomik** tanpa error.
- **Hasil Verifikasi Pasca-Eksekusi (Query 2.1, 2.2a, 2.2b, 2.3, & 2.4):**
  - **Privilege yang dicabut dari `authenticated`, `anon`, dan `PUBLIC`:** `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` (seluruhnya terkonfirmasi `false` baik pada `PUBLIC_DIRECT_ACL` maupun effective privileges `authenticated` dan `anon`).
  - **Privilege DML `authenticated`:** `SELECT`, `INSERT`, `UPDATE`, `DELETE` tetap dipertahankan (`true`), identik dengan baseline (`raw_relacl_after = {postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}`).
  - **Privilege `postgres` dan `service_role`:** Seluruh 8 privilege (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN`) tidak berubah dari baseline.
  - **Status RLS & Policies (Query 2.4):** `rls_enabled = true`, `rls_forced = false`; ketiga RLS policies (`opening_balances_insert`, `opening_balances_select`, `opening_balances_update`) tidak berubah dari baseline.
  - **Query 2.2a:** `overall_status = 'PASS'`, `failure_reason = 'NONE'`, seluruh 10 indikator boolean bernilai `true`.
  - **Query 2.2b:** Seluruh 5 principal (`PUBLIC`, `anon`, `authenticated`, `postgres`, `service_role`) bernilai `principal_status = 'PASS'` dengan `mismatched_or_missing_privileges = null`.
- **Cakupan & Batasan Eksekusi Stage 0A:**
  - Tidak ada migrasi lain, tidak ada perubahan source code aplikasi, tidak ada `commit`, `push`, maupun `deploy` dalam eksekusi Stage 0A.
- **Status Rollback SQL (Tersedia, BUKAN Dijalankan):**
  - Prosedur pemulihan presisi dari hasil preflight Query 0.5 tersedia jika suatu saat terjadi insiden darurat (**belum dan tidak dijalankan**):
    `GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE ON TABLE public.opening_balances TO authenticated;`
  - *(Catatan keamanan: rollback tidak berlaku untuk `anon` maupun `PUBLIC` karena keduanya tidak memiliki keempat privilege tersebut pada baseline pra-0A; menjalankan rollback akan membuka kembali celah bypass RLS via `TRUNCATE`.)*
- **Catatan Keamanan:** Stage 0A menutup celah privilege non-DML berbahaya pada `public.opening_balances`, **tidak** mengubah RLS, dan **bukan** pengganti Tahap 1B, Tahap 2B, Tahap 3B, maupun Tahap B (Alternatif C+).

### 8.3 Catatan Eksekusi & Verifikasi Tahap 1B — Category CRUD Hybrid (2026-11-24)
- **Arsip SQL:** `docs/migrations/20261121_categories_hybrid_draft.sql` (Revisi 10, `BEGIN;`–`COMMIT;` L128–L1182).
- **Status Akhir:** **`EXECUTED` & `POST-VERIFICATION PASS`** (dieksekusi atomik via Supabase Dashboard SQL Editor).
- **Bukti Verifikasi:** 14 kategori sistem ter-backfill (`is_system = true, user_id = null`, tepat 1 `'Cicilan Kredit'` `'PENGELUARAN'`), `categories_name_type_key` dihapus, 2 unique partial index + 2 perf index aktif, 4 RLS policy hybrid (`profiles.is_active IS TRUE`) aktif, 3 trigger aktif (`tgenabled = 'O'`), dan ke-3 fungsi trigger memiliki `EXECUTE = false` untuk `PUBLIC, anon, authenticated, service_role` (`raw_proacl = {postgres=X/postgres}`).

### 8.4 Catatan Eksekusi & Verifikasi Tahap 2B — Transaction Receipt Upload (2026-11-24)
- **Arsip SQL:** `docs/migrations/20261122_transaction_receipts_draft.sql` (Revisi 3, `BEGIN;`–`COMMIT;` L96–L364).
- **Status Akhir:** **`EXECUTED` & `POST-VERIFICATION PASS`** (lulus validasi PG 17 terisolasi, dieksekusi atomik via `supabase_mcp:execute_sql`).
- **Bukti Verifikasi:** 4 kolom nullable `receipt_*` + 5 CHECK constraints (`pg_catalog.strpos`) aktif pada `public.transactions`, private bucket `transaction-receipts` (`public = false`, 5 MiB, `image/jpeg`/`image/png`/`application/pdf`), `storage.objects.relrowsecurity = true`, tepat 3 Storage RLS policy (`SELECT`, `INSERT`, `DELETE`) untuk `{authenticated}` dengan `profiles.is_active IS TRUE` dan regex UUID/ext eksak pada `INSERT`, 0 policy `UPDATE`, seluruh 52 transaksi eksisting utuh.

### 8.5 Catatan Eksekusi & Verifikasi Tahap 3B — Credit Simulation CRUD (2026-11-26)
- **Arsip SQL:** `docs/migrations/20261122_credit_simulations_crud_draft.sql` (Revisi 4, `BEGIN;`–`COMMIT;` L121–L1086).
- **Status Akhir:** **`EXECUTED` & `POST-VERIFICATION PASS`** (lulus validasi PG 17 terisolasi 25/25, dieksekusi atomik via Supabase Dashboard SQL Editor).
- **Bukti Verifikasi:** 3 RPC `SECURITY INVOKER` (`create_credit_simulation`, `update_credit_simulation`, `delete_credit_simulation`) dengan `EXECUTE` hanya untuk `authenticated` (`{postgres=X/postgres,authenticated=X/postgres}`); 2 trigger guard `BEFORE DELETE`/`BEFORE UPDATE` aktif (`tgenabled = 'O'`) pada `public.credit_installments` dengan `EXECUTE = false` untuk seluruh 4 principal (`{postgres=X/postgres}`); `pay_credit_installment` dan seluruh data (4 simulasi, 4 periode, 96 angsuran: 39 PAID, 57 PENDING) utuh.

### 8.6 Catatan Eksekusi & Verifikasi Tahap B Fase 1 / 4A — Atomic Balance Guard (2026-11-26)
- **Arsip SQL:** `docs/migrations/20261126_atomic_balance_c_plus_phase1_draft.sql` (`BEGIN;`–`COMMIT;` L85–L1346 + Bagian 6 `CREATE INDEX CONCURRENTLY`).
- **Status Akhir:** **`EXECUTED` & `POST-VERIFICATION PASS`** (lulus validasi PG 17 terisolasi 51/51; transaksi utama dieksekusi atomik via Supabase Dashboard SQL Editor, index `CONCURRENTLY` via `supabase_mcp:execute_sql`).
- **Bukti Verifikasi:**
  - 6 RPC `SECURITY DEFINER` `VOLATILE` `search_path = ''` (`create_transaction`, `update_transaction`, `delete_transaction`, `update_transaction_receipt`, `upsert_opening_balance`, `pay_credit_installment`) aktif dengan `EXECUTE` **hanya** untuk `authenticated` (`PUBLIC/anon/service_role = false`).
  - 2 helper internal (`_lock_user_balance`, `_calculate_user_balance`) + 7 fungsi trigger (`set_opening_balance_updated_at` + 6 guard saldo) memiliki `EXECUTE = false` untuk seluruh 4 principal.
  - Seluruh 6 trigger Lapisan 2 `AFTER STATEMENT VOLATILE` aktif (`tgenabled = 'O'`) pada `transactions` & `opening_balances`.
  - Bagian 5B aktif atomik: `UPDATE` pada `public.credit_installments` bernilai `false` untuk `anon`, `authenticated`, dan `service_role`.
  - `service_role` pada `transactions` & `opening_balances` kini hanya memiliki `SELECT` (`ins/upd/del/trn = false`); `authenticated` sementara mempertahankan `SELECT/INSERT/UPDATE/DELETE` menunggu Deploy 4B & Fase 2 (4C).
  - Index `transactions_user_date_idx` terpasang dengan `indisvalid = true`, `indisready = true`. Seluruh data utuh (`52` transaksi, `1` opening balance, `96` angsuran).

### 8.7 Catatan Eksekusi & Verifikasi Deploy 4B & Tahap B Fase 2 / 4C (2026-11-26)
- **Deploy 4B:** Commit `8310bcb` (`main -> origin/main`) berisi UI dompet digital Kledo, Stage 1B–3B, dan migrasi 6 hook `src/lib/db.ts` ke 5 RPC atomik.
- **Arsip SQL 4C:** `docs/migrations/20261126_atomic_balance_c_plus_phase2_draft.sql` (`BEGIN;`–`COMMIT;` L42–L51).
- **Status Akhir:** **`EXECUTED` & `POST-VERIFICATION PASS`** (dieksekusi atomik via `supabase_mcp:execute_sql`).
- **Bukti Verifikasi:** `transactions` & `opening_balances` kini memiliki `SELECT = true` dan `INSERT/UPDATE/DELETE/TRUNCATE = false` untuk `authenticated` maupun `service_role` (`anon` seluruhnya `false`); `credit_installments` mempertahankan `UPDATE = false` untuk seluruh role.
