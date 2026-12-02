-- Owner request (2026-12-02): add $1,000,000 of paper (virtual) money to the owner's paper account.
-- Recorded exactly like a paper deposit from the Wallet page (funding request + transaction), so P&L counts it as money put in, not profit.
WITH acct AS (
  SELECT DISTINCT ON (a.user_id) a.id, a.user_id FROM trading_accounts a JOIN users u ON u.id = a.user_id
   WHERE u.role = 'super_admin' AND a.kind = 'paper' ORDER BY a.user_id, a.created_at
), fr AS (
  INSERT INTO funding_requests (user_id, account_id, direction, rail, amount, amount_usd, status, status_reason, idempotency_key)
  SELECT user_id, id, 'deposit', 'paper', 1000000, 1000000, 'completed', 'Simulated (paper trading) — owner request', 'owner-paper-million-2026-12-02' FROM acct
  ON CONFLICT DO NOTHING RETURNING id, user_id, account_id
), bal AS (
  UPDATE trading_accounts t SET cash_balance = cash_balance + 1000000 FROM fr WHERE t.id = fr.account_id RETURNING t.id
)
INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
SELECT user_id, account_id, 'deposit', 1000000, 1000000, 'confirmed', id::text, '{"simulated":true,"rail":"paper","note":"Virtual funds — no real money moved"}'::jsonb FROM fr;
