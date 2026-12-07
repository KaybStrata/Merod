-- Mimic drained a paper account on 2026-12-07: "100% of the trader's size" copies were scaled to 10% of the remaining cash
-- each, and 26 wallets copying at once spent ~$890k in 45 minutes. The engine now caps copies ($100 / 2% of cash each,
-- 25% of the account across all mimics). Active wallets with no budget get the $100-per-wallet budget asked for earlier.
UPDATE copy_follows SET budget_usd = 100 WHERE status='active' AND kind='wallet' AND COALESCE(budget_usd,0) = 0;
