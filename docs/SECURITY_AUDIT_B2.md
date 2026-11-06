# Security Audit – Phase B‑2 (MyFinance)

---

## 1. Verified Facts

### 1.1 `public.pay_credit_installment` (SQL function)

- **Authentication** – Uses `auth.uid()` to obtain the caller’s user ID.
- **Ownership Check** – Verifies that the installment being paid belongs to the authenticated user.
- **Row‑level Locking** – Issues `FOR UPDATE` on the user’s `profiles` row **and** on the target `credit_installments` row.
- **Duplicate‑payment Prevention** – Checks the installment status and aborts if it is already marked as _PAID_.
- **Balance Verification** – Reads the user’s current balance and aborts the payment when insufficient.
- **Atomic Action** – Inserts a new row into `transactions` (type _PENGELUARAN_) and updates the installment status to _PAID_ within the same transaction.
- **Security Mode** – Defined with `SECURITY INVOKER`.
- **Search Path** – Explicitly set to an empty value (`search_path = ''`).

### 1.2 Row‑Level Security (RLS)

All seven core tables have RLS enabled (`rls_forced = false`):

- `profiles`
- `transactions`
- `categories`
- `savings_goals`
- `credit_simulations`
- `credit_rate_periods`
- `credit_installments`

#### Transaction table policy

- **SELECT** – `user_id = auth.uid()`
- **INSERT** – `user_id = auth.uid()`
- **UPDATE** – `user_id = auth.uid()`
- **DELETE** – `user_id = auth.uid()`

#### Savings‑goals policy

- All operations are limited to rows where `user_id = auth.uid()`.

#### Profiles policy

- Users can read _their own_ profile row and may update their own `full_name` field only.
- `role` and `is_active` are **not** updatable by the `authenticated` role.

#### Categories policy

- All authenticated users may **SELECT** any row (e.g., the “Cicilan Kredit” category). Write privileges (INSERT/UPDATE/DELETE) have not been verified and therefore cannot be conclusively stated as unavailable.

### 1.3 Role‑based column permissions on `profiles`

| Column      | SELECT    | INSERT    | UPDATE         |
| ----------- | --------- | --------- | -------------- |
| `full_name` | ✅        | ✅        | ✅ (self only) |
| `role`      | ✅ (self) | ✅ (self) | ❌             |
| `is_active` | ✅ (self) | ✅ (self) | ❌             |

**Note on roles:**

- **ADMIN** refers to the **application‑role** stored in the `profiles` table (e.g., a user whose `role` column is set to `ADMIN`).
- **service_role** is a special Supabase database role that bypasses RLS and has elevated privileges. These two concepts are distinct and should not be confused.

### 1.4 Database Constraints (verified)

- `transactions.amount > 0`
- `transactions.type` limited to the two allowed values **PEMASUKAN** and **PENGELUARAN** (via CHECK/ENUM).
- `savings_goals.target_amount > 0`
- `credit_installments.installment_amount > 0` (enforced by the constraint `CHECK ((installment_amount > (0)::numeric))`).

---

## 2. Findings & Open Items

### 2.1 Findings

- All RLS policies that were inspected **match** the intended restriction model (user‑specific data isolation).
- The `pay_credit_installment` function correctly enforces ownership, locking, balance checking, and atomic updates.
- Column‑level permissions on `profiles` prevent ordinary users from changing privileged fields (`role`, `is_active`).
- Positive‑value constraints on `transactions.amount`, `savings_goals.target_amount`, and `credit_installments.installment_amount` are now enforced at the database level.

### 2.2 Items Not Yet Tested / Verified

| Item                                                                                                                              | Reason it remains unverified                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Isolation between normal `USER` accounts and `ADMIN application-role account**                                                  | No explicit test has been performed where two different accounts—one regular user and one admin—interact concurrently with the same tables. The audit therefore cannot confirm that the admin role is properly isolated from personal data beyond the RLS policies observed. |
| **Potential edge‑case race conditions outside the `pay_credit_installment` function** (e.g., `useAddTransaction` in the frontend) | The function uses RLS, but the client‑side mutation does not perform any extra locking. While the RLS policy blocks unauthorized rows, a rapid series of legitimate inserts could still generate temporary balance inconsistencies that are only resolved at query time.     |
| **Write privileges on `categories`**                                                                                              | The SELECT policy is verified, but INSERT/UPDATE/DELETE privileges have not been explicitly inspected; they need separate verification before concluding they are unavailable.                                                                                               |

---

## 3. Recommendations (Minimal & Safe)

1. **Run an isolation test** where a regular user and an admin (application‑role) simultaneously read/write to the tables to confirm that the admin cannot inadvertently read or modify another user’s private rows unless explicitly allowed.

2. **Document the RLS policy definitions** in the code repository (e.g., a `supabase/migrations` folder) so future reviewers can see the exact SQL used to create them without needing to query the live database.

3. **Consider adding a protective trigger** (or use the existing `pay_credit_installment` pattern) for generic transaction inserts (`useAddTransaction`) that locks the `profiles` row before checking the balance, mirroring the safe pattern used by the credit‑installment RPC.

---

## 4. Scope & Disclaimer

- This document records **only** the findings from audit phase **B‑2**. It does **not** claim that the entire MyFinance application is fully secured or production‑ready.
- All observations are based on the current repository state and the RLS / constraint definitions that could be inspected. Items marked as “not yet verified” require direct inspection of the live Supabase instance or additional testing.
- No code, migration, or database changes have been applied as part of this audit.

---

_Prepared by Antigravity (Senior Full‑Stack / Security Auditor) – 2026‑11‑06_
