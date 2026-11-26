-- =============================================================================
-- MYFINANCE — TAHAP 0A (TINDAKAN KEAMANAN MINIMAL & TERKONTROL — REVISI 4)
-- DRAFT SQL: PENCABUTAN PRIVILEGE NON-DML BERBAHAYA PADA public.opening_balances
-- =============================================================================
-- File        : docs/migrations/20261122_stage_0A_revoke_opening_balances_privileges_draft.sql
-- Status      : DRAFT REVISI 4 — BELUM DIEKSEKUSI (JANGAN JALANKAN TANPA PERSETUJUAN EKSEKUSI)
-- Target DB   : Supabase Production MyFinance (PostgreSQL 17.11, schema public)
-- Lingkungan  : PRODUCTION TANPA STAGING — JALANKAN DI LOW-TRAFFIC WINDOW
--
-- TUJUAN:
--   Mencabut 4 privilege tabel yang tidak dibutuhkan aplikasi dan berisiko tinggi
--   (khususnya TRUNCATE yang melewati / bypass Row Level Security di PostgreSQL)
--   pada tabel `public.opening_balances` dari:
--     - role `authenticated`
--     - role `anon`
--     - pseudo-role `PUBLIC`
--
-- CAKUPAN KETAT TAHAP 0A:
--   - HANYA menjalankan:
--       REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
--         ON TABLE public.opening_balances
--         FROM authenticated, anon, PUBLIC;
--   - TIDAK mencabut SELECT, INSERT, UPDATE, atau DELETE dari `authenticated`
--     (jalur aplikasi `useOpeningBalance` saat ini tetap berfungsi).
--   - TIDAK mencabut privilege apa pun dari `service_role` atau `postgres`.
--   - TIDAK mengubah struktur tabel, data, constraint, index, trigger, function,
--     maupun RLS policy.
--
-- RISIKO PRODUKSI:
--   - Perintah `REVOKE` pada tabel mengambil lock metadata singkat pada
--     `public.opening_balances` (umumnya milidetik). Tetap gunakan
--     `SET LOCAL lock_timeout = '5s'` agar gagal aman (rollback otomatis)
--     jika terjadi lock contention.
--   - Dampak fungsional ke aplikasi MyFinance: nihil (aplikasi tidak pernah
--     menjalankan TRUNCATE, REFERENCES, TRIGGER, atau MAINTAIN pada tabel ini).
--
-- PERINGATAN PENTING:
--   1. REVOKE ini TIDAK mengubah Row Level Security (RLS) maupun RLS policies
--      pada `public.opening_balances`.
--   2. REVOKE ini BUKAN pengganti Tahap B (Atomic Balance Guard — Alternatif C+).
--      Tahap 0A hanya menutup celah keamanan darurat (bypass RLS via TRUNCATE
--      serta hak DDL/maintenance berlebihan) sebelum rangkaian migrasi
--      Tahap 1B -> Tahap 2B -> Tahap 3B -> Tahap B dijalankan.
--   3. Privilege `MAINTAIN` diperkenalkan pada PostgreSQL 17 (target produksi
--      terverifikasi PostgreSQL 17.11). Pastikan Query 0.1 mengonfirmasi
--      server_version_num >= 170000 sebelum mengeksekusi Bagian 1.
--   4. Pemeriksaan `PUBLIC` dipisahkan secara eksplisit sebagai `PUBLIC_DIRECT_ACL`
--      (`grantee = 0` di `aclexplode`) — TIDAK memanggil `has_table_privilege('public', ...)`.
--      Pemeriksaan effective privileges untuk role nyata (`anon`, `authenticated`,
--      `service_role`, `postgres`) menggunakan `has_table_privilege(role_oid, ...)`
--      yang secara native turut memperhitungkan warisan dari `PUBLIC` & parent role.
-- =============================================================================


-- =============================================================================
-- BAGIAN 0: PREFLIGHT READ-ONLY (WAJIB DIJALANKAN & DISIMPAN SEBELUM EKSEKUSI)
-- Jalankan Query 0.1 s.d. 0.5 satu per satu di Supabase SQL Editor.
-- Simpan seluruh outputnya (terutama `baseline_cte_row` dari Query 0.2,
-- hasil Query 0.3, dan hasil Query 0.5) sebelum menjalankan Bagian 1.
-- =============================================================================
/*
-- -----------------------------------------------------------------------------
-- Query 0.1: Versi PostgreSQL (>= 17 untuk MAINTAIN), role eksekusi,
--            keberadaan tabel public.opening_balances, owner, RLS, & raw ACL.
-- Syarat lanjut:
--   - server_version_num >= 170000 (PostgreSQL 17+)
--   - tabel public.opening_balances ditemukan (1 baris)
--   - active_current_user memiliki hak memodifikasi ACL tabel (owner = postgres)
-- -----------------------------------------------------------------------------
SELECT
  pg_catalog.version() AS pg_version,
  pg_catalog.current_setting('server_version_num')::integer AS server_version_num,
  current_user AS active_current_user,
  session_user AS active_session_user,
  n.nspname AS schema_name,
  c.relname AS table_name,
  pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  CASE
    WHEN c.relacl IS NULL THEN 'DEFAULT_ACL (relacl IS NULL)'
    ELSE 'EXPLICIT_ACL'
  END AS acl_state,
  c.relacl::text AS raw_relacl
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n
  ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname = 'opening_balances';


-- -----------------------------------------------------------------------------
-- Query 0.2: Baseline Privileges (Dipisahkan Tegas: PUBLIC Direct ACL vs
--            Real Role Effective Privileges — seluruh 8 privilege tabel PG 17).
-- Catatan:
--   - `PUBLIC_DIRECT_ACL` memeriksa grant langsung ke pseudo-role PUBLIC
--     (`grantee = 0` di `aclexplode(COALESCE(relacl, acldefault(...)))`),
--     TIDAK memanggil `has_table_privilege('public', ...)`.
--   - `REAL_ROLE_EFFECTIVE` memeriksa effective privileges role nyata
--     (`anon`, `authenticated`, `service_role`, `postgres`) melalui
--     `has_table_privilege(pr.oid, t.oid, ...)`, yang secara native sudah
--     memperhitungkan grant langsung, warisan parent role, ownership, DAN
--     warisan dari PUBLIC.
--   - Kolom `baseline_cte_row` menghasilkan 5 baris siap salin untuk CTE
--     `baseline_0_2` pada Query 2.2a dan 2.2b.
-- -----------------------------------------------------------------------------
WITH target_table AS (
  SELECT
    c.oid,
    c.relname AS table_name,
    c.relowner,
    c.relacl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = 'opening_balances'
),
real_roles(role_name) AS (
  VALUES ('anon'), ('authenticated'), ('postgres'), ('service_role')
),
real_role_effective AS (
  SELECT
    t.table_name::text AS table_name,
    'REAL_ROLE_EFFECTIVE'::text AS principal_kind,
    r.role_name::text AS principal_name,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'SELECT')     END AS can_select,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'INSERT')     END AS can_insert,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'UPDATE')     END AS can_update,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'DELETE')     END AS can_delete,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRUNCATE')   END AS can_truncate,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'REFERENCES') END AS can_references,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRIGGER')    END AS can_trigger,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'MAINTAIN')   END AS can_maintain
  FROM target_table t
  CROSS JOIN real_roles r
  LEFT JOIN pg_catalog.pg_roles pr ON pr.rolname = r.role_name
),
public_direct_acl AS (
  SELECT
    t.table_name::text AS table_name,
    'PUBLIC_DIRECT_ACL'::text AS principal_kind,
    'PUBLIC'::text AS principal_name,
    COALESCE(BOOL_OR(a.privilege_type = 'SELECT'),     false) AS can_select,
    COALESCE(BOOL_OR(a.privilege_type = 'INSERT'),     false) AS can_insert,
    COALESCE(BOOL_OR(a.privilege_type = 'UPDATE'),     false) AS can_update,
    COALESCE(BOOL_OR(a.privilege_type = 'DELETE'),     false) AS can_delete,
    COALESCE(BOOL_OR(a.privilege_type = 'TRUNCATE'),   false) AS can_truncate,
    COALESCE(BOOL_OR(a.privilege_type = 'REFERENCES'), false) AS can_references,
    COALESCE(BOOL_OR(a.privilege_type = 'TRIGGER'),    false) AS can_trigger,
    COALESCE(BOOL_OR(a.privilege_type = 'MAINTAIN'),   false) AS can_maintain
  FROM target_table t
  LEFT JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(t.relacl, pg_catalog.acldefault('r'::"char", t.relowner))
  ) AS a ON a.grantee = 0
  GROUP BY t.oid, t.table_name
),
combined AS (
  SELECT * FROM public_direct_acl
  UNION ALL
  SELECT * FROM real_role_effective
)
SELECT
  table_name,
  principal_kind,
  principal_name,
  can_select,
  can_insert,
  can_update,
  can_delete,
  can_truncate,
  can_references,
  can_trigger,
  can_maintain,
  '('
    || pg_catalog.quote_literal(principal_kind) || ', '
    || pg_catalog.quote_literal(principal_name) || ', '
    || COALESCE(can_select::text, 'NULL::boolean')     || ', '
    || COALESCE(can_insert::text, 'NULL::boolean')     || ', '
    || COALESCE(can_update::text, 'NULL::boolean')     || ', '
    || COALESCE(can_delete::text, 'NULL::boolean')     || ', '
    || COALESCE(can_truncate::text, 'NULL::boolean')   || ', '
    || COALESCE(can_references::text, 'NULL::boolean') || ', '
    || COALESCE(can_trigger::text, 'NULL::boolean')    || ', '
    || COALESCE(can_maintain::text, 'NULL::boolean')
    || ')' AS baseline_cte_row
FROM combined
ORDER BY principal_kind, principal_name;


-- -----------------------------------------------------------------------------
-- Query 0.3: Pemisahan DEFAULT ACL / OWNERSHIP / EXPLICIT / PUBLIC / INHERITED
--            (rekursif multi-tingkat) & column-level ACL.
-- Tujuan:
--   - 0.3a: Menangani `relacl IS NULL` via `pg_catalog.acldefault('r'::"char", c.relowner)`
--           sehingga default ACL, ownership, grant PUBLIC, dan grant eksplisit
--           dibedakan secara tegas.
--   - 0.3b: Menelusuri seluruh rantai membership role (`WITH RECURSIVE`) untuk
--           `authenticated` dan `anon`:
--             * Menggunakan fungsi resmi PostgreSQL 17 sebagai pemeriksaan
--               AUTHORITATIVE:
--               - `pg_has_role(start_oid, parent_oid, 'USAGE')` untuk privilege
--                 inheritance (seluruh edge pada suatu jalur harus `INHERIT TRUE`).
--               - `pg_has_role(start_oid, parent_oid, 'SET')` untuk kemampuan
--                 `SET ROLE` (seluruh edge pada suatu jalur harus `SET TRUE`).
--             * Menyertakan kolom diagnostik per jalur (`chain_inherits_all_hops`
--               dan `chain_set_all_hops`) tanpa menganggap jalur campuran
--               INHERIT/SET sebagai jalur yang dapat dijangkau.
--             * Mempertahankan jalur membership yang tidak dapat dijangkau
--               sebagai informasi diagnostik (`UNREACHABLE_MEMBERSHIP_PATH`),
--               dan tetap memberi `WARNING` (bukan `OK`) bila parent role
--               memegang salah satu dari 4 privilege target.
--             * Mendeteksi pemotongan kedalaman rekursi (`depth = 16` yang masih
--               memiliki parent lebih lanjut -> `STOP_MEMBERSHIP_DEPTH_LIMIT_EXCEEDED`,
--               TIDAK PERNAH mengembalikan status `OK`).
--   - 0.3c: Memastikan tidak ada column-level ACL eksplisit yang tertinggal.
-- -----------------------------------------------------------------------------
-- 0.3a Rincian ACL (menangani relacl IS NULL via acldefault)
SELECT
  c.relname AS table_name,
  pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
  CASE
    WHEN c.relacl IS NULL THEN 'DEFAULT_ACL (relacl IS NULL)'
    ELSE 'EXPLICIT_ACL'
  END AS acl_state,
  CASE
    WHEN a.grantee = 0 THEN 'PUBLIC'
    ELSE pg_catalog.pg_get_userbyid(a.grantee)
  END AS grantee_role,
  CASE
    WHEN c.relacl IS NULL AND a.grantee = c.relowner THEN 'DEFAULT_OWNER_PRIVILEGE'
    WHEN a.grantee = c.relowner THEN 'OWNER_ACL_ENTRY'
    WHEN a.grantee = 0 THEN 'PUBLIC_GRANT'
    ELSE 'EXPLICIT_ROLE_GRANT'
  END AS grant_source,
  pg_catalog.pg_get_userbyid(a.grantor) AS grantor_role,
  a.privilege_type,
  a.is_grantable
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(c.relacl, pg_catalog.acldefault('r'::"char", c.relowner))
) AS a ON true
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname = 'opening_balances'
ORDER BY grant_source, grantee_role, a.privilege_type, grantor_role;

-- 0.3b Pemeriksaan rekursif seluruh jalur membership role & privilege efektif parent
WITH RECURSIVE target_table AS (
  SELECT c.oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = 'opening_balances'
),
role_chain AS (
  SELECT
    mr.oid AS start_oid,
    mr.rolname::text AS start_role,
    rr.oid AS parent_oid,
    rr.rolname::text AS parent_role,
    1 AS depth,
    ARRAY[mr.oid, rr.oid] AS path_oids,
    (mr.rolname::text || ' -> ' || rr.rolname::text) AS membership_path,
    am.inherit_option AS chain_inherits_all_hops,
    am.set_option AS chain_set_all_hops
  FROM pg_catalog.pg_auth_members am
  JOIN pg_catalog.pg_roles mr ON mr.oid = am.member
  JOIN pg_catalog.pg_roles rr ON rr.oid = am.roleid
  WHERE mr.rolname IN ('authenticated', 'anon')

  UNION ALL

  SELECT
    rc.start_oid,
    rc.start_role,
    rr.oid AS parent_oid,
    rr.rolname::text AS parent_role,
    rc.depth + 1 AS depth,
    rc.path_oids || rr.oid AS path_oids,
    (rc.membership_path || ' -> ' || rr.rolname::text) AS membership_path,
    (rc.chain_inherits_all_hops AND am.inherit_option) AS chain_inherits_all_hops,
    (rc.chain_set_all_hops AND am.set_option) AS chain_set_all_hops
  FROM role_chain rc
  JOIN pg_catalog.pg_auth_members am ON am.member = rc.parent_oid
  JOIN pg_catalog.pg_roles rr ON rr.oid = am.roleid
  WHERE NOT (rr.oid = ANY(rc.path_oids))
    AND rc.depth < 16
),
evaluated_paths AS (
  SELECT
    rc.start_role,
    rc.depth,
    rc.membership_path,
    rc.parent_role,
    rc.chain_inherits_all_hops,
    rc.chain_set_all_hops,
    pg_catalog.pg_has_role(rc.start_oid, rc.parent_oid, 'USAGE') AS pg_has_usage,
    pg_catalog.pg_has_role(rc.start_oid, rc.parent_oid, 'SET')   AS pg_has_set,
    (
      rc.depth = 16
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.pg_auth_members am_more
        WHERE am_more.member = rc.parent_oid
          AND NOT (am_more.roleid = ANY(rc.path_oids))
      )
    ) AS depth_limit_truncated,
    (t.oid IS NOT NULL) AS table_exists,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'TRUNCATE')   AS parent_can_truncate,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'REFERENCES') AS parent_can_references,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'TRIGGER')    AS parent_can_trigger,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'MAINTAIN')   AS parent_can_maintain,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'SELECT')     AS parent_can_select,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'INSERT')     AS parent_can_insert,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'UPDATE')     AS parent_can_update,
    pg_catalog.has_table_privilege(rc.parent_oid, t.oid, 'DELETE')     AS parent_can_delete
  FROM role_chain rc
  LEFT JOIN target_table t ON true
),
classified AS (
  SELECT
    ep.*,
    (
      COALESCE(ep.parent_can_truncate, false)
      OR COALESCE(ep.parent_can_references, false)
      OR COALESCE(ep.parent_can_trigger, false)
      OR COALESCE(ep.parent_can_maintain, false)
    ) AS parent_holds_any_target_4
  FROM evaluated_paths ep
)
SELECT
  start_role,
  depth,
  membership_path,
  parent_role,
  chain_inherits_all_hops,
  chain_set_all_hops,
  pg_has_usage,
  pg_has_set,
  depth_limit_truncated,
  table_exists,
  CASE
    WHEN depth_limit_truncated THEN 'TRUNCATED_UNVERIFIED'
    WHEN pg_has_usage THEN 'INHERITED_IMMEDIATE'
    WHEN pg_has_set THEN 'SET_ROLE_REACHABLE_ONLY'
    ELSE 'UNREACHABLE_MEMBERSHIP_PATH'
  END AS reachability_kind,
  NULLIF(
    pg_catalog.concat_ws(
      ', ',
      CASE WHEN parent_can_truncate   THEN 'TRUNCATE'   END,
      CASE WHEN parent_can_references THEN 'REFERENCES' END,
      CASE WHEN parent_can_trigger    THEN 'TRIGGER'    END,
      CASE WHEN parent_can_maintain   THEN 'MAINTAIN'   END
    ),
    ''
  ) AS parent_target_4_privs,
  NULLIF(
    pg_catalog.concat_ws(
      ', ',
      CASE WHEN parent_can_select THEN 'SELECT' END,
      CASE WHEN parent_can_insert THEN 'INSERT' END,
      CASE WHEN parent_can_update THEN 'UPDATE' END,
      CASE WHEN parent_can_delete THEN 'DELETE' END
    ),
    ''
  ) AS parent_dml_4_privs,
  CASE
    WHEN NOT table_exists THEN 'STOP_TABLE_NOT_FOUND'
    WHEN depth_limit_truncated THEN 'STOP_MEMBERSHIP_DEPTH_LIMIT_EXCEEDED'
    WHEN parent_holds_any_target_4 AND pg_has_usage
      THEN 'STOP_INHERITED_TARGET_PRIVILEGE'
    WHEN parent_holds_any_target_4 AND pg_has_set
      THEN 'WARNING_SET_ROLE_CAN_REACH_TARGET_PRIVILEGE'
    WHEN parent_holds_any_target_4
      THEN 'WARNING_PARENT_HAS_TARGET_PRIVILEGE_UNREACHABLE_PATH_VERIFY_MANUALLY'
    ELSE 'OK_NO_TARGET_PRIVILEGE_ON_PARENT'
  END AS stop_flag
FROM classified
ORDER BY start_role, depth, membership_path;

-- 0.3c Cek apakah ada column-level ACL eksplisit pada public.opening_balances
SELECT
  a.attname AS column_name,
  a.attacl::text AS raw_column_acl
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname = 'opening_balances'
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND a.attacl IS NOT NULL
ORDER BY a.attnum;


-- -----------------------------------------------------------------------------
-- Query 0.4: Baseline RLS policies pada public.opening_balances.
-- Tujuan: bukti pembanding pasca-eksekusi bahwa RLS tidak berubah sama sekali.
-- -----------------------------------------------------------------------------
SELECT
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename = 'opening_balances'
ORDER BY cmd, policyname;


-- -----------------------------------------------------------------------------
-- Query 0.5: GENERATOR ROLLBACK EKSAK PRA-EKSEKUSI (READ-ONLY — FAIL-CLOSED)
-- Tujuan:
--   Membaca ACL aktual (`COALESCE(relacl, acldefault('r'::"char", relowner))`)
--   SEBELUM Tahap 0A dijalankan dan menghasilkan pernyataan GRANT rollback per
--   role HANYA untuk privilege di antara (TRUNCATE, REFERENCES, TRIGGER, MAINTAIN)
--   yang BENAR-BENAR dimiliki secara eksplisit / PUBLIC oleh
--   (`authenticated`, `anon`, `PUBLIC`).
--
-- Pengamanan khusus:
--   1. Menangani `relacl IS NULL` (default ACL) tanpa error & membedakan
--      status `NO_ROLLBACK_NEEDED_DEFAULT_ACL` vs `STOP_TABLE_NOT_FOUND`.
--   2. Jika `authenticated` atau `anon` adalah `relowner`, menandai
--      `STOP_TARGET_ROLE_IS_TABLE_OWNER` (REVOKE tidak mencabut hak owner).
--   3. Memeriksa `grantor` & duplikasi privilege per `(grantee, privilege_type)`:
--      - Jika 1 privilege yang sama diberikan oleh > 1 grantor berbeda
--        (`MULTI_GRANTOR`), atau
--      - Jika `grantor <> current_user` (`FOREIGN_GRANTOR`, tidak dapat
--        dipulihkan persis grantor aslinya dengan GRANT biasa oleh `current_user`),
--      maka menandai status `STOP_*` dan mengembalikan `exact_rollback_sql = NULL`
--      (TIDAK menghasilkan rollback menyesatkan).
--   4. Memisahkan `is_grantable = true` (`WITH GRANT OPTION`) vs `false` secara
--      eksak, dan memakai `DISTINCT` pada `string_agg`.
--   SIMPAN HASIL QUERY INI SEBELUM MENJALANKAN BAGIAN 1!
-- -----------------------------------------------------------------------------
WITH target_table AS (
  SELECT
    c.oid,
    c.relowner,
    pg_catalog.pg_get_userbyid(c.relowner)::text AS table_owner,
    c.relacl,
    (c.relacl IS NULL) AS is_default_acl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = 'opening_balances'
),
exploded AS (
  SELECT
    t.relowner,
    t.table_owner,
    t.is_default_acl,
    a.grantee,
    a.grantor,
    pg_catalog.pg_get_userbyid(a.grantor)::text AS grantor_role,
    CASE
      WHEN a.grantee = 0 THEN 'PUBLIC'
      ELSE pg_catalog.pg_get_userbyid(a.grantee)::text
    END AS role_label,
    CASE
      WHEN a.grantee = 0 THEN 'PUBLIC'
      ELSE pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(a.grantee)::text)
    END AS role_sql,
    a.privilege_type::text AS privilege_type,
    a.is_grantable
  FROM target_table t
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(t.relacl, pg_catalog.acldefault('r'::"char", t.relowner))
  ) AS a
  WHERE a.grantee <> t.relowner
    AND a.privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
    AND (
      a.grantee = 0
      OR pg_catalog.pg_get_userbyid(a.grantee) IN ('authenticated', 'anon')
    )
),
per_grantee_priv_check AS (
  SELECT
    grantee,
    privilege_type,
    COUNT(DISTINCT grantor) AS distinct_grantor_count
  FROM exploded
  GROUP BY grantee, privilege_type
),
role_safety AS (
  SELECT
    e.grantee,
    e.role_label,
    e.role_sql,
    BOOL_OR(pc.distinct_grantor_count > 1) AS has_multi_grantor,
    BOOL_OR(e.grantor_role IS DISTINCT FROM current_user::text) AS has_foreign_grantor,
    pg_catalog.string_agg(DISTINCT e.grantor_role, ', ' ORDER BY e.grantor_role) AS all_grantors
  FROM exploded e
  JOIN per_grantee_priv_check pc
    ON pc.grantee = e.grantee
   AND pc.privilege_type = e.privilege_type
  GROUP BY e.grantee, e.role_label, e.role_sql
),
missing_table_row AS (
  SELECT
    'STOP_TABLE_NOT_FOUND'::text AS rollback_status,
    NULL::text AS role_label,
    NULL::text AS grantor_roles,
    NULL::boolean AS is_grantable,
    NULL::text AS privileges_present_before_0a,
    'Tabel public.opening_balances tidak ditemukan. Hentikan eksekusi.'::text AS status_detail,
    NULL::text AS exact_rollback_sql
  WHERE NOT EXISTS (SELECT 1 FROM target_table)
),
owner_conflict_row AS (
  SELECT
    'STOP_TARGET_ROLE_IS_TABLE_OWNER'::text AS rollback_status,
    t.table_owner AS role_label,
    t.table_owner AS grantor_roles,
    NULL::boolean AS is_grantable,
    NULL::text AS privileges_present_before_0a,
    'Role target adalah owner tabel public.opening_balances; REVOKE tidak mencabut hak ownership. Hentikan eksekusi.'::text AS status_detail,
    NULL::text AS exact_rollback_sql
  FROM target_table t
  WHERE t.table_owner IN ('authenticated', 'anon')
),
unsafe_grantor_rows AS (
  SELECT
    CASE
      WHEN rs.has_multi_grantor THEN 'STOP_MULTI_GRANTOR_MANUAL_REVIEW'
      ELSE 'STOP_FOREIGN_GRANTOR_MANUAL_REVIEW'
    END::text AS rollback_status,
    rs.role_label,
    rs.all_grantors AS grantor_roles,
    NULL::boolean AS is_grantable,
    (
      SELECT pg_catalog.string_agg(DISTINCT e2.privilege_type, ', ' ORDER BY e2.privilege_type)
      FROM exploded e2
      WHERE e2.grantee = rs.grantee
    ) AS privileges_present_before_0a,
    CASE
      WHEN rs.has_multi_grantor THEN
        'Ditemukan multi-grantor (' || rs.all_grantors || ') pada privilege yang sama. GRANT biasa tidak dapat memulihkan ACL multi-grantor secara eksak; evaluasi manual sebelum eksekusi.'
      ELSE
        'Grantor asli (' || rs.all_grantors || ') berbeda dengan current_user (' || current_user::text || '). REVOKE/GRANT oleh role berbeda dapat gagal memulihkan grantor asli secara eksak; evaluasi manual.'
    END::text AS status_detail,
    NULL::text AS exact_rollback_sql
  FROM role_safety rs
  WHERE (rs.has_multi_grantor OR rs.has_foreign_grantor)
    AND NOT EXISTS (SELECT 1 FROM owner_conflict_row)
),
safe_rollback_rows AS (
  SELECT
    'READY'::text AS rollback_status,
    e.role_label,
    e.grantor_role AS grantor_roles,
    e.is_grantable,
    pg_catalog.string_agg(DISTINCT e.privilege_type, ', ' ORDER BY e.privilege_type) AS privileges_present_before_0a,
    'Rollback eksak siap disimpan (grantor cocok dengan current_user, tanpa duplikat/multi-grantor).'::text AS status_detail,
    (
      'GRANT '
      || pg_catalog.string_agg(DISTINCT e.privilege_type, ', ' ORDER BY e.privilege_type)
      || ' ON TABLE public.opening_balances TO '
      || e.role_sql
      || CASE WHEN e.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
      || ';'
    )::text AS exact_rollback_sql
  FROM exploded e
  JOIN role_safety rs ON rs.grantee = e.grantee
  WHERE NOT rs.has_multi_grantor
    AND NOT rs.has_foreign_grantor
    AND NOT EXISTS (SELECT 1 FROM owner_conflict_row)
  GROUP BY e.grantee, e.role_label, e.role_sql, e.grantor_role, e.is_grantable
),
no_rollback_needed_row AS (
  SELECT
    CASE
      WHEN t.is_default_acl THEN 'NO_ROLLBACK_NEEDED_DEFAULT_ACL'
      ELSE 'NO_ROLLBACK_NEEDED_ALREADY_CLEAN'
    END::text AS rollback_status,
    NULL::text AS role_label,
    NULL::text AS grantor_roles,
    NULL::boolean AS is_grantable,
    NULL::text AS privileges_present_before_0a,
    CASE
      WHEN t.is_default_acl THEN
        'relacl bernilai NULL (default ACL hanya owner). Tidak ada grant target pada authenticated/anon/PUBLIC. Catatan: menjalankan REVOKE akan mematerialisasi relacl dari NULL menjadi ACL eksplisit owner.'
      ELSE
        'Tidak ada 1 pun dari 4 privilege target pada authenticated/anon/PUBLIC sebelum Tahap 0A.'
    END::text AS status_detail,
    '-- Tidak ada perintah GRANT rollback yang diperlukan.'::text AS exact_rollback_sql
  FROM target_table t
  WHERE NOT EXISTS (SELECT 1 FROM exploded)
    AND NOT EXISTS (SELECT 1 FROM owner_conflict_row)
)
SELECT * FROM missing_table_row
UNION ALL
SELECT * FROM owner_conflict_row
UNION ALL
SELECT * FROM unsafe_grantor_rows
UNION ALL
SELECT * FROM safe_rollback_rows
UNION ALL
SELECT * FROM no_rollback_needed_row
ORDER BY rollback_status, role_label, is_grantable;
*/


-- =============================================================================
-- BAGIAN 1: EKSEKUSI TAHAP 0A (MINIMAL, ATOMIK, & TERKONTROL)
-- JANGAN JALANKAN SEBELUM PREFLIGHT (QUERY 0.1 - 0.5) LULUS & DISIMPAN.
-- Catatan:
--   - Jalankan blok BEGIN ... COMMIT ini sebagai SATU blok utuh.
--   - Hanya mencabut TRUNCATE, REFERENCES, TRIGGER, MAINTAIN dari
--     authenticated, anon, dan PUBLIC.
--   - TIDAK menyentuh SELECT, INSERT, UPDATE, DELETE.
--   - TIDAK menyentuh service_role maupun postgres.
--   - TIDAK menyentuh RLS atau data.
-- =============================================================================
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.opening_balances
  FROM authenticated, anon, PUBLIC;

COMMIT;


-- =============================================================================
-- BAGIAN 2: VERIFIKASI PASCA-EKSEKUSI (READ-ONLY — FAIL-CLOSED)
-- Jalankan seluruh query di bawah ini setelah Bagian 1 COMMIT untuk
-- memverifikasi hasil secara objektif tanpa asumsi hard-coded.
-- =============================================================================
/*
-- -----------------------------------------------------------------------------
-- Query 2.1: Matriks Pasca-Eksekusi (Dipisahkan Tegas: PUBLIC_DIRECT_ACL vs
--            REAL_ROLE_EFFECTIVE — 100% simetris dengan Query 0.2).
-- Catatan:
--   - TIDAK pernah memanggil `has_table_privilege('public', ...)`.
--   - `PUBLIC_DIRECT_ACL` membaca grant langsung `grantee = 0` di `aclexplode`.
--   - `REAL_ROLE_EFFECTIVE` membaca privilege efektif role nyata melalui
--     `has_table_privilege(pr.oid, t.oid, ...)` (termasuk warisan dari PUBLIC).
-- -----------------------------------------------------------------------------
WITH target_table AS (
  SELECT
    c.oid,
    c.relname AS table_name,
    c.relowner,
    c.relacl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = 'opening_balances'
),
real_roles(role_name) AS (
  VALUES ('anon'), ('authenticated'), ('postgres'), ('service_role')
),
real_role_effective AS (
  SELECT
    t.table_name::text AS table_name,
    'REAL_ROLE_EFFECTIVE'::text AS principal_kind,
    r.role_name::text AS principal_name,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'SELECT')     END AS can_select,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'INSERT')     END AS can_insert,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'UPDATE')     END AS can_update,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'DELETE')     END AS can_delete,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRUNCATE')   END AS can_truncate,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'REFERENCES') END AS can_references,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRIGGER')    END AS can_trigger,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'MAINTAIN')   END AS can_maintain
  FROM target_table t
  CROSS JOIN real_roles r
  LEFT JOIN pg_catalog.pg_roles pr ON pr.rolname = r.role_name
),
public_direct_acl AS (
  SELECT
    t.table_name::text AS table_name,
    'PUBLIC_DIRECT_ACL'::text AS principal_kind,
    'PUBLIC'::text AS principal_name,
    COALESCE(BOOL_OR(a.privilege_type = 'SELECT'),     false) AS can_select,
    COALESCE(BOOL_OR(a.privilege_type = 'INSERT'),     false) AS can_insert,
    COALESCE(BOOL_OR(a.privilege_type = 'UPDATE'),     false) AS can_update,
    COALESCE(BOOL_OR(a.privilege_type = 'DELETE'),     false) AS can_delete,
    COALESCE(BOOL_OR(a.privilege_type = 'TRUNCATE'),   false) AS can_truncate,
    COALESCE(BOOL_OR(a.privilege_type = 'REFERENCES'), false) AS can_references,
    COALESCE(BOOL_OR(a.privilege_type = 'TRIGGER'),    false) AS can_trigger,
    COALESCE(BOOL_OR(a.privilege_type = 'MAINTAIN'),   false) AS can_maintain
  FROM target_table t
  LEFT JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(t.relacl, pg_catalog.acldefault('r'::"char", t.relowner))
  ) AS a ON a.grantee = 0
  GROUP BY t.oid, t.table_name
)
SELECT * FROM public_direct_acl
UNION ALL
SELECT * FROM real_role_effective
ORDER BY principal_kind, principal_name;


-- -----------------------------------------------------------------------------
-- Query 2.2: VERIFIKASI PASS/FAIL BERBASIS BASELINE QUERY 0.2 (TANPA HARD-CODE)
--
-- CARA PAKAI WAJIB:
--   Tempelkan 5 baris kolom `baseline_cte_row` dari hasil Query 0.2 (pra-0A)
--   ke dalam CTE `baseline_0_2` di bawah ini, menggantikan nilai `NULL::boolean`.
--
-- SIFAT FAIL-CLOSED & PEMISAHAN PUBLIC vs REAL ROLES:
--   - Tidak pernah memanggil `has_table_privilege('public', ...)`.
--   - Jika tabel `public.opening_balances` tidak ditemukan -> FAIL (TABLE_NOT_FOUND).
--   - Jika `baseline_0_2` masih NULL / belum lengkap 5 baris -> FAIL (BASELINE_MISSING_OR_INCOMPLETE).
--   - Memverifikasi DUA hal secara terpisah & independen untuk 4 privilege target:
--       1. `public_direct_target_4_revoked_ok`: grant langsung PUBLIC (`grantee = 0`)
--          untuk TRUNCATE, REFERENCES, TRIGGER, MAINTAIN sudah tidak ada (`false`).
--       2. `real_roles_target_4_effective_revoked_ok`: effective privileges
--          `authenticated` dan `anon` (`has_table_privilege(pr.oid, ...)`, yang
--          memperhitungkan warisan PUBLIC & parent role) juga bernilai `false`.
--     (Ketiadaan grant PUBLIC TIDAK pernah dianggap otomatis cukup tanpa
--     verifikasi effective privileges `anon` dan `authenticated`!)
--   - Membandingkan seluruh 40 sel (5 entri x 8 privilege) terhadap baseline 0.2:
--       * PUBLIC_DIRECT_ACL (`PUBLIC`), `authenticated`, `anon`:
--           - SELECT, INSERT, UPDATE, DELETE WAJIB sama persis dengan baseline 0.2
--             (termasuk DELETE authenticated serta DML anon & PUBLIC).
--           - TRUNCATE, REFERENCES, TRIGGER, MAINTAIN WAJIB false.
--       * `service_role`, `postgres`:
--           - Seluruh 8 effective privileges WAJIB sama persis dengan baseline 0.2.
-- -----------------------------------------------------------------------------
-- 2.2a Ringkasan PASS/FAIL (selalu mengembalikan tepat 1 baris)
WITH baseline_0_2(
  principal_kind,
  principal_name,
  b_select, b_insert, b_update, b_delete,
  b_truncate, b_references, b_trigger, b_maintain
) AS (
  -- GANTI 5 BARIS DI BAWAH DENGAN OUTPUT `baseline_cte_row` DARI QUERY 0.2!
  VALUES
    ('PUBLIC_DIRECT_ACL',   'PUBLIC',        NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'anon',          NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'authenticated', NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'postgres',      NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'service_role',  NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean)
),
target_table AS (
  SELECT c.oid, c.relowner, c.relacl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = 'opening_balances'
),
expected_principals(principal_kind, principal_name) AS (
  VALUES
    ('PUBLIC_DIRECT_ACL',   'PUBLIC'),
    ('REAL_ROLE_EFFECTIVE', 'anon'),
    ('REAL_ROLE_EFFECTIVE', 'authenticated'),
    ('REAL_ROLE_EFFECTIVE', 'postgres'),
    ('REAL_ROLE_EFFECTIVE', 'service_role')
),
real_role_actual AS (
  SELECT
    'REAL_ROLE_EFFECTIVE'::text AS principal_kind,
    ep.principal_name::text AS principal_name,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'SELECT')     END AS a_select,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'INSERT')     END AS a_insert,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'UPDATE')     END AS a_update,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'DELETE')     END AS a_delete,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRUNCATE')   END AS a_truncate,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'REFERENCES') END AS a_references,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRIGGER')    END AS a_trigger,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'MAINTAIN')   END AS a_maintain
  FROM expected_principals ep
  JOIN target_table t ON true
  LEFT JOIN pg_catalog.pg_roles pr ON pr.rolname = ep.principal_name
  WHERE ep.principal_kind = 'REAL_ROLE_EFFECTIVE'
),
public_direct_actual AS (
  SELECT
    'PUBLIC_DIRECT_ACL'::text AS principal_kind,
    'PUBLIC'::text AS principal_name,
    COALESCE(BOOL_OR(a.privilege_type = 'SELECT'),     false) AS a_select,
    COALESCE(BOOL_OR(a.privilege_type = 'INSERT'),     false) AS a_insert,
    COALESCE(BOOL_OR(a.privilege_type = 'UPDATE'),     false) AS a_update,
    COALESCE(BOOL_OR(a.privilege_type = 'DELETE'),     false) AS a_delete,
    COALESCE(BOOL_OR(a.privilege_type = 'TRUNCATE'),   false) AS a_truncate,
    COALESCE(BOOL_OR(a.privilege_type = 'REFERENCES'), false) AS a_references,
    COALESCE(BOOL_OR(a.privilege_type = 'TRIGGER'),    false) AS a_trigger,
    COALESCE(BOOL_OR(a.privilege_type = 'MAINTAIN'),   false) AS a_maintain
  FROM target_table t
  LEFT JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(t.relacl, pg_catalog.acldefault('r'::"char", t.relowner))
  ) AS a ON a.grantee = 0
  GROUP BY t.oid
),
actual_all AS (
  SELECT * FROM public_direct_actual
  UNION ALL
  SELECT * FROM real_role_actual
),
compared AS (
  SELECT
    ep.principal_kind,
    ep.principal_name,
    b.b_select, b.b_insert, b.b_update, b.b_delete,
    b.b_truncate, b.b_references, b.b_trigger, b.b_maintain,
    a.a_select, a.a_insert, a.a_update, a.a_delete,
    a.a_truncate, a.a_references, a.a_trigger, a.a_maintain
  FROM expected_principals ep
  LEFT JOIN baseline_0_2 b
    ON b.principal_kind = ep.principal_kind
   AND b.principal_name = ep.principal_name
  LEFT JOIN actual_all a
    ON a.principal_kind = ep.principal_kind
   AND a.principal_name = ep.principal_name
),
checks AS (
  SELECT
    (SELECT COUNT(*) = 1 FROM target_table) AS table_exists,
    COALESCE(
      COUNT(*) = 5
      AND (SELECT COUNT(*) = 5 FROM baseline_0_2)
      AND BOOL_AND(
        b_select IS NOT NULL AND b_insert IS NOT NULL AND b_update IS NOT NULL AND b_delete IS NOT NULL
        AND b_truncate IS NOT NULL AND b_references IS NOT NULL AND b_trigger IS NOT NULL AND b_maintain IS NOT NULL
      ),
      false
    ) AS baseline_complete,
    COALESCE(
      COUNT(*) = 5 AND BOOL_AND(
        a_select IS NOT NULL AND a_insert IS NOT NULL AND a_update IS NOT NULL AND a_delete IS NOT NULL
        AND a_truncate IS NOT NULL AND a_references IS NOT NULL AND a_trigger IS NOT NULL AND a_maintain IS NOT NULL
      ),
      false
    ) AS all_principals_evaluated,
    COALESCE(
      BOOL_AND(
        a_truncate = false AND a_references = false AND a_trigger = false AND a_maintain = false
      ) FILTER (WHERE principal_kind = 'PUBLIC_DIRECT_ACL' AND principal_name = 'PUBLIC'),
      false
    ) AS public_direct_target_4_revoked_ok,
    COALESCE(
      BOOL_AND(
        a_truncate = false AND a_references = false AND a_trigger = false AND a_maintain = false
      ) FILTER (WHERE principal_kind = 'REAL_ROLE_EFFECTIVE' AND principal_name IN ('authenticated', 'anon')),
      false
    ) AS real_roles_target_4_effective_revoked_ok,
    COALESCE(
      BOOL_AND(
        a_select = b_select AND a_insert = b_insert AND a_update = b_update AND a_delete = b_delete
      ) FILTER (WHERE principal_kind = 'PUBLIC_DIRECT_ACL' AND principal_name = 'PUBLIC'),
      false
    ) AS public_direct_dml_4_match_baseline,
    COALESCE(
      BOOL_AND(
        a_select = b_select AND a_insert = b_insert AND a_update = b_update AND a_delete = b_delete
      ) FILTER (WHERE principal_kind = 'REAL_ROLE_EFFECTIVE' AND principal_name = 'authenticated'),
      false
    ) AS authenticated_dml_4_match_baseline,
    COALESCE(
      BOOL_AND(
        a_select = b_select AND a_insert = b_insert AND a_update = b_update AND a_delete = b_delete
      ) FILTER (WHERE principal_kind = 'REAL_ROLE_EFFECTIVE' AND principal_name = 'anon'),
      false
    ) AS anon_dml_4_match_baseline,
    COALESCE(
      BOOL_AND(
        a_select = b_select AND a_insert = b_insert AND a_update = b_update AND a_delete = b_delete
        AND a_truncate = b_truncate AND a_references = b_references AND a_trigger = b_trigger AND a_maintain = b_maintain
      ) FILTER (WHERE principal_kind = 'REAL_ROLE_EFFECTIVE' AND principal_name = 'service_role'),
      false
    ) AS service_role_8_match_baseline,
    COALESCE(
      BOOL_AND(
        a_select = b_select AND a_insert = b_insert AND a_update = b_update AND a_delete = b_delete
        AND a_truncate = b_truncate AND a_references = b_references AND a_trigger = b_trigger AND a_maintain = b_maintain
      ) FILTER (WHERE principal_kind = 'REAL_ROLE_EFFECTIVE' AND principal_name = 'postgres'),
      false
    ) AS postgres_8_match_baseline
  FROM compared
)
SELECT
  CASE
    WHEN table_exists
     AND baseline_complete
     AND all_principals_evaluated
     AND public_direct_target_4_revoked_ok
     AND real_roles_target_4_effective_revoked_ok
     AND public_direct_dml_4_match_baseline
     AND authenticated_dml_4_match_baseline
     AND anon_dml_4_match_baseline
     AND service_role_8_match_baseline
     AND postgres_8_match_baseline
    THEN 'PASS'
    ELSE 'FAIL'
  END AS overall_status,
  CASE
    WHEN NOT table_exists                             THEN 'TABLE_NOT_FOUND'
    WHEN NOT baseline_complete                        THEN 'BASELINE_MISSING_OR_INCOMPLETE'
    WHEN NOT all_principals_evaluated                 THEN 'ROLE_NOT_FOUND_OR_UNAVAILABLE'
    WHEN NOT public_direct_target_4_revoked_ok        THEN 'PUBLIC_DIRECT_TARGET_4_STILL_PRESENT'
    WHEN NOT real_roles_target_4_effective_revoked_ok THEN 'REAL_ROLE_EFFECTIVE_TARGET_4_STILL_PRESENT'
    WHEN NOT (
      public_direct_dml_4_match_baseline
      AND authenticated_dml_4_match_baseline
      AND anon_dml_4_match_baseline
      AND service_role_8_match_baseline
      AND postgres_8_match_baseline
    )                                                 THEN 'BASELINE_PRIVILEGE_MISMATCH_DETECTED'
    ELSE 'NONE'
  END AS failure_reason,
  table_exists,
  baseline_complete,
  all_principals_evaluated,
  public_direct_target_4_revoked_ok,
  real_roles_target_4_effective_revoked_ok,
  public_direct_dml_4_match_baseline,
  authenticated_dml_4_match_baseline,
  anon_dml_4_match_baseline,
  service_role_8_match_baseline,
  postgres_8_match_baseline
FROM checks;

-- 2.2b Diff diagnostik per principal (jalankan dengan baseline_0_2 yang sama jika 2.2a = FAIL)
WITH baseline_0_2(
  principal_kind,
  principal_name,
  b_select, b_insert, b_update, b_delete,
  b_truncate, b_references, b_trigger, b_maintain
) AS (
  -- GANTI 5 BARIS DI BAWAH DENGAN OUTPUT `baseline_cte_row` DARI QUERY 0.2!
  VALUES
    ('PUBLIC_DIRECT_ACL',   'PUBLIC',        NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'anon',          NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'authenticated', NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'postgres',      NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean),
    ('REAL_ROLE_EFFECTIVE', 'service_role',  NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean, NULL::boolean)
),
target_table AS (
  SELECT c.oid, c.relowner, c.relacl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname = 'opening_balances'
),
expected_principals(principal_kind, principal_name) AS (
  VALUES
    ('PUBLIC_DIRECT_ACL',   'PUBLIC'),
    ('REAL_ROLE_EFFECTIVE', 'anon'),
    ('REAL_ROLE_EFFECTIVE', 'authenticated'),
    ('REAL_ROLE_EFFECTIVE', 'postgres'),
    ('REAL_ROLE_EFFECTIVE', 'service_role')
),
real_role_actual AS (
  SELECT
    'REAL_ROLE_EFFECTIVE'::text AS principal_kind,
    ep.principal_name::text AS principal_name,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'SELECT')     END AS a_select,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'INSERT')     END AS a_insert,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'UPDATE')     END AS a_update,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'DELETE')     END AS a_delete,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRUNCATE')   END AS a_truncate,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'REFERENCES') END AS a_references,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'TRIGGER')    END AS a_trigger,
    CASE WHEN pr.oid IS NOT NULL THEN pg_catalog.has_table_privilege(pr.oid, t.oid, 'MAINTAIN')   END AS a_maintain
  FROM expected_principals ep
  JOIN target_table t ON true
  LEFT JOIN pg_catalog.pg_roles pr ON pr.rolname = ep.principal_name
  WHERE ep.principal_kind = 'REAL_ROLE_EFFECTIVE'
),
public_direct_actual AS (
  SELECT
    'PUBLIC_DIRECT_ACL'::text AS principal_kind,
    'PUBLIC'::text AS principal_name,
    COALESCE(BOOL_OR(a.privilege_type = 'SELECT'),     false) AS a_select,
    COALESCE(BOOL_OR(a.privilege_type = 'INSERT'),     false) AS a_insert,
    COALESCE(BOOL_OR(a.privilege_type = 'UPDATE'),     false) AS a_update,
    COALESCE(BOOL_OR(a.privilege_type = 'DELETE'),     false) AS a_delete,
    COALESCE(BOOL_OR(a.privilege_type = 'TRUNCATE'),   false) AS a_truncate,
    COALESCE(BOOL_OR(a.privilege_type = 'REFERENCES'), false) AS a_references,
    COALESCE(BOOL_OR(a.privilege_type = 'TRIGGER'),    false) AS a_trigger,
    COALESCE(BOOL_OR(a.privilege_type = 'MAINTAIN'),   false) AS a_maintain
  FROM target_table t
  LEFT JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(t.relacl, pg_catalog.acldefault('r'::"char", t.relowner))
  ) AS a ON a.grantee = 0
  GROUP BY t.oid
),
actual_all AS (
  SELECT * FROM public_direct_actual
  UNION ALL
  SELECT * FROM real_role_actual
),
eval AS (
  SELECT
    ep.principal_kind,
    ep.principal_name,
    b.b_select, b.b_insert, b.b_update, b.b_delete,
    b.b_truncate, b.b_references, b.b_trigger, b.b_maintain,
    CASE
      WHEN (ep.principal_kind = 'PUBLIC_DIRECT_ACL' AND ep.principal_name = 'PUBLIC')
        OR (ep.principal_kind = 'REAL_ROLE_EFFECTIVE' AND ep.principal_name IN ('authenticated', 'anon'))
      THEN false
      ELSE b.b_truncate
    END AS exp_truncate,
    CASE
      WHEN (ep.principal_kind = 'PUBLIC_DIRECT_ACL' AND ep.principal_name = 'PUBLIC')
        OR (ep.principal_kind = 'REAL_ROLE_EFFECTIVE' AND ep.principal_name IN ('authenticated', 'anon'))
      THEN false
      ELSE b.b_references
    END AS exp_references,
    CASE
      WHEN (ep.principal_kind = 'PUBLIC_DIRECT_ACL' AND ep.principal_name = 'PUBLIC')
        OR (ep.principal_kind = 'REAL_ROLE_EFFECTIVE' AND ep.principal_name IN ('authenticated', 'anon'))
      THEN false
      ELSE b.b_trigger
    END AS exp_trigger,
    CASE
      WHEN (ep.principal_kind = 'PUBLIC_DIRECT_ACL' AND ep.principal_name = 'PUBLIC')
        OR (ep.principal_kind = 'REAL_ROLE_EFFECTIVE' AND ep.principal_name IN ('authenticated', 'anon'))
      THEN false
      ELSE b.b_maintain
    END AS exp_maintain,
    a.a_select, a.a_insert, a.a_update, a.a_delete,
    a.a_truncate, a.a_references, a.a_trigger, a.a_maintain
  FROM expected_principals ep
  LEFT JOIN baseline_0_2 b
    ON b.principal_kind = ep.principal_kind
   AND b.principal_name = ep.principal_name
  LEFT JOIN actual_all a
    ON a.principal_kind = ep.principal_kind
   AND a.principal_name = ep.principal_name
)
SELECT
  principal_kind,
  principal_name,
  CASE
    WHEN a_select = b_select AND a_insert = b_insert AND a_update = b_update AND a_delete = b_delete
     AND b_truncate IS NOT NULL AND b_references IS NOT NULL AND b_trigger IS NOT NULL AND b_maintain IS NOT NULL
     AND a_truncate = exp_truncate AND a_references = exp_references AND a_trigger = exp_trigger AND a_maintain = exp_maintain
    THEN 'PASS'
    ELSE 'FAIL'
  END AS principal_status,
  NULLIF(
    pg_catalog.concat_ws(
      ', ',
      CASE WHEN a_select     IS DISTINCT FROM b_select       OR b_select     IS NULL THEN 'SELECT'     END,
      CASE WHEN a_insert     IS DISTINCT FROM b_insert       OR b_insert     IS NULL THEN 'INSERT'     END,
      CASE WHEN a_update     IS DISTINCT FROM b_update       OR b_update     IS NULL THEN 'UPDATE'     END,
      CASE WHEN a_delete     IS DISTINCT FROM b_delete       OR b_delete     IS NULL THEN 'DELETE'     END,
      CASE WHEN a_truncate   IS DISTINCT FROM exp_truncate   OR b_truncate   IS NULL THEN 'TRUNCATE'   END,
      CASE WHEN a_references IS DISTINCT FROM exp_references OR b_references IS NULL THEN 'REFERENCES' END,
      CASE WHEN a_trigger    IS DISTINCT FROM exp_trigger    OR b_trigger    IS NULL THEN 'TRIGGER'    END,
      CASE WHEN a_maintain   IS DISTINCT FROM exp_maintain   OR b_maintain   IS NULL THEN 'MAINTAIN'   END
    ),
    ''
  ) AS mismatched_or_missing_privileges
FROM eval
ORDER BY principal_kind, principal_name;


-- -----------------------------------------------------------------------------
-- Query 2.3: Verifikasi raw_relacl & aclexplode pasca-eksekusi (menangani
--            relacl IS NULL via acldefault, simetris dengan Query 0.3a).
-- -----------------------------------------------------------------------------
SELECT
  c.relname AS table_name,
  pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
  CASE
    WHEN c.relacl IS NULL THEN 'DEFAULT_ACL (relacl IS NULL)'
    ELSE 'EXPLICIT_ACL'
  END AS acl_state,
  c.relacl::text AS raw_relacl_after,
  CASE
    WHEN a.grantee = 0 THEN 'PUBLIC'
    ELSE pg_catalog.pg_get_userbyid(a.grantee)
  END AS grantee_role,
  CASE
    WHEN c.relacl IS NULL AND a.grantee = c.relowner THEN 'DEFAULT_OWNER_PRIVILEGE'
    WHEN a.grantee = c.relowner THEN 'OWNER_ACL_ENTRY'
    WHEN a.grantee = 0 THEN 'PUBLIC_GRANT'
    ELSE 'EXPLICIT_ROLE_GRANT'
  END AS grant_source,
  pg_catalog.pg_get_userbyid(a.grantor) AS grantor_role,
  a.privilege_type,
  a.is_grantable
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(c.relacl, pg_catalog.acldefault('r'::"char", c.relowner))
) AS a ON true
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname = 'opening_balances'
ORDER BY grant_source, grantee_role, a.privilege_type, grantor_role;


-- -----------------------------------------------------------------------------
-- Query 2.4: Konfirmasi RLS & policy tidak berubah (bandingkan dengan Query 0.4).
-- -----------------------------------------------------------------------------
SELECT
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'opening_balances';

SELECT
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename = 'opening_balances'
ORDER BY cmd, policyname;
*/


-- =============================================================================
-- BAGIAN 3: ROLLBACK TERPANDU & PRESISI (DIKOMENTARI — HANYA JIKA DARURAT)
-- =============================================================================
-- ATURAN WAJIB ROLLBACK:
--   1. JANGAN PERNAH menjalankan GRANT secara membabi buta untuk seluruh role
--      (`authenticated`, `anon`, `PUBLIC`)! Memberikan GRANT ke `anon` atau
--      `PUBLIC` padahal sebelumnya mereka TIDAK memiliki privilege tersebut
--      akan menciptakan celah keamanan baru yang jauh lebih buruk.
--   2. Gunakan HANYA baris `exact_rollback_sql` dari Query 0.5 yang memiliki
--      `rollback_status = 'READY'`.
--   3. Jika Query 0.5 menampilkan status `STOP_*` (multi-grantor, foreign
--      grantor, atau owner conflict), JANGAN jalankan Bagian 1 sebelum kasus
--      tersebut ditangani manual terlebih dahulu.
--   4. PERINGATAN KEAMANAN: Mengembalikan privilege `TRUNCATE` kepada
--      `authenticated` akan membuka kembali celah bypass RLS pada tabel
--      `public.opening_balances`. Rollback hanya dilakukan bila terjadi
--      insiden tak terduga yang terkonfirmasi berasal dari Tahap 0A.
--
-- PROSEDUR ROLLBACK PRESISI:
--   1. Ambil daftar baris `exact_rollback_sql` (status = 'READY') dari output
--      Query 0.5 yang Anda simpan sebelum eksekusi.
--   2. Jalankan hanya baris-baris tersebut sebagai satu blok utuh:
--
--   BEGIN;
--   SET LOCAL lock_timeout = '5s';
--   SET LOCAL statement_timeout = '15s';
--
--   -- Tempelkan HANYA baris `exact_rollback_sql` (rollback_status = 'READY')
--   -- dari output Query 0.5 pra-eksekusi.
--   -- Contoh struktur (HANYA jalankan baris role yang benar-benar muncul
--   -- dengan status READY di Query 0.5):
--   --
--   -- -- [Contoh jika Query 0.5 mencatat authenticated memiliki keempat privilege:]
--   -- GRANT MAINTAIN, REFERENCES, TRIGGER, TRUNCATE
--   --   ON TABLE public.opening_balances
--   --   TO authenticated;
--
--   COMMIT;
--
--   3. Setelah rollback, jalankan ulang Query 2.1 dan Query 2.3 lalu bandingkan
--      1:1 dengan baseline Query 0.2 dan Query 0.3a.
-- =============================================================================
