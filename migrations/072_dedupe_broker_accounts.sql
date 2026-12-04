-- The same broker account linked twice (same user, broker, paper/live keys) was counted twice in balances.
-- Keep the oldest link; disconnect later duplicates that never traded.
UPDATE trading_accounts d SET status='disconnected'
 WHERE d.kind='brokerage' AND d.status='active' AND (d.metadata->>'byo_keys')::boolean
   AND EXISTS (SELECT 1 FROM trading_accounts k WHERE k.user_id=d.user_id AND k.kind='brokerage' AND k.provider_id=d.provider_id AND k.status='active'
               AND COALESCE(k.metadata->>'environment','production')=COALESCE(d.metadata->>'environment','production') AND (k.metadata->>'byo_keys')::boolean
               AND k.created_at < d.created_at)
   AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.account_id=d.id)
   AND NOT EXISTS (SELECT 1 FROM positions p WHERE p.account_id=d.id AND p.quantity > 0);
