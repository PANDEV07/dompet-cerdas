CREATE OR REPLACE FUNCTION public.pay_credit_installment(p_installment_id uuid, p_payment_date date DEFAULT CURRENT_DATE, p_payment_method text DEFAULT 'TRANSFER'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_installment record;
  v_category_id uuid;
  v_transaction_id uuid;
  v_balance numeric;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Silakan login terlebih dahulu.';
  END IF;

  -- Kunci profil agar pembayaran pengguna diproses bergantian
  PERFORM 1
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profil pengguna tidak ditemukan.';
  END IF;

  -- Kunci angsuran
  SELECT *
  INTO v_installment
  FROM public.credit_installments
  WHERE id = p_installment_id
    AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Angsuran tidak ditemukan.';
  END IF;

  IF v_installment.status = 'PAID'
     OR v_installment.transaction_id IS NOT NULL THEN
    RAISE EXCEPTION 'Angsuran ini sudah dibayar.';
  END IF;

  -- Hitung saldo pengguna dari seluruh transaksi
  SELECT COALESCE(
    SUM(
      CASE
        WHEN type = 'PEMASUKAN' THEN amount
        WHEN type = 'PENGELUARAN' THEN -amount
        ELSE 0
      END
    ), 0
  )
  INTO v_balance
  FROM public.transactions
  WHERE user_id = v_user_id;

  -- Periksa kecukupan saldo
  IF v_balance < v_installment.installment_amount THEN
    RAISE EXCEPTION
      'Saldo tidak mencukupi. Saldo tersedia: Rp%, cicilan: Rp%',
      v_balance,
      v_installment.installment_amount;
  END IF;

  -- Cari kategori cicilan
  SELECT id
  INTO v_category_id
  FROM public.categories
  WHERE name = 'Cicilan Kredit'
    AND type = 'PENGELUARAN'
  LIMIT 1;

  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'Kategori Cicilan Kredit belum tersedia.';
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
    'Pembayaran cicilan kredit ke-' ||
      v_installment.installment_number,
    p_payment_method,
    v_installment.installment_amount
  )
  RETURNING id INTO v_transaction_id;

  -- Tandai angsuran sudah dibayar
  UPDATE public.credit_installments
  SET
    status = 'PAID',
    paid_at = now(),
    transaction_id = v_transaction_id
  WHERE id = p_installment_id
    AND user_id = v_user_id;

  RETURN v_transaction_id;
END;
$function$;
