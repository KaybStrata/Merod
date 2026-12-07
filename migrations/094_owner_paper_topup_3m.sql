-- The owner asked for $3,000,000 more paper cash (2026-12-07) after Mimic spent the account's cash. Recorded exactly like the
-- "Add paper cash" button: a paper deposit (funding request + deposit transaction), so it counts as money put in, not profit.
DO $$
DECLARE a record; req uuid;
BEGIN
  FOR a IN SELECT DISTINCT ON (t.user_id) t.id, t.user_id FROM trading_accounts t JOIN users u ON u.id=t.user_id
            WHERE u.role='super_admin' AND t.kind='paper' ORDER BY t.user_id, t.created_at LOOP
    IF EXISTS (SELECT 1 FROM funding_requests WHERE user_id=a.user_id AND idempotency_key='owner-topup-2026-12-07-3m') THEN CONTINUE; END IF;
    UPDATE trading_accounts SET cash_balance = cash_balance + 3000000 WHERE id=a.id;
    INSERT INTO funding_requests (user_id, account_id, direction, rail, amount, amount_usd, status, status_reason, idempotency_key)
    VALUES (a.user_id, a.id, 'deposit', 'paper', 3000000, 3000000, 'completed', 'Simulated (paper trading)', 'owner-topup-2026-12-07-3m') RETURNING id INTO req;
    INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
    VALUES (a.user_id, a.id, 'deposit', 3000000, 3000000, 'confirmed', req::text, '{"simulated":true,"rail":"paper","note":"Virtual funds — no real money moved"}');
  END LOOP;
END $$;
