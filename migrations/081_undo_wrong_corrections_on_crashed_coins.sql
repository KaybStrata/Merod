-- Undo corrections that 077–080 wrongly applied to coins that later crashed for real (e.g. SCAM on 2026-11-28: really
-- traded around $0.000069 that morning, later collapsed to $0.00000000015). 077 compared such trades with the crashed
-- price, called them "bad ticks" and re-priced them down, turning roughly break-even trades into big fake losses; it
-- also deleted the pre-crash candles as "spikes", so later passes couldn't tell.
-- Evidence that a corrected trade's ORIGINAL price was the real market price:
--   • it is within 20× of the median original price of OTHER fills of the same coin in the 36 hours before it
--     (at least 3 of them, from any account), and
--   • it is within 20× of the coin's remaining candles in that window, if any are left.
-- A real bad tick fails this (MU at $25,345,075: fills and candles before it were around $730), so it stays corrected.
-- Restored trades get their original price back (cash, fee refunds and e-wallet money undone), then each affected coin's
-- history is replayed at average cost so every sale's profit and the position agree.
DO $$
DECLARE
  r record; d numeric; ord record; q0 numeric; avg numeric; real numeric; sum_real numeric; p record; fee record; ew record;
BEGIN
  CREATE TEMP TABLE fills_orig ON COMMIT DROP AS
    SELECT x.id AS exec_id, o.id AS order_id, o.account_id, o.asset_id, o.side, o.user_id, x.quantity, x.price AS cur, x.executed_at,
           COALESCE((SELECT (e->>'original_price')::numeric FROM jsonb_array_elements(o.checks) e WHERE e->>'name' = 'price_corrected' LIMIT 1), x.price) AS orig,
           (o.checks @> '[{"name":"price_corrected"}]') AS corrected
      FROM executions x JOIN orders o ON o.id = x.order_id JOIN assets a ON a.id = o.asset_id
     WHERE o.is_paper AND a.asset_class = 'crypto' AND x.executed_at > now() - interval '40 days';
  CREATE INDEX ON fills_orig (asset_id, executed_at);

  CREATE TEMP TABLE restore ON COMMIT DROP AS
    SELECT f.*, w.fmed, w.bmed FROM fills_orig f
      CROSS JOIN LATERAL (
        SELECT (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY g.orig) FROM fills_orig g
                 WHERE g.asset_id = f.asset_id AND g.order_id <> f.order_id AND g.executed_at BETWEEN f.executed_at - interval '36 hours' AND f.executed_at - interval '1 minute'
                 HAVING COUNT(*) >= 3) AS fmed,
               (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY b.close) FROM price_bars b
                 WHERE b.asset_id = f.asset_id AND b.timeframe = '1h' AND b.ts BETWEEN f.executed_at - interval '36 hours' AND f.executed_at - interval '1 hour') AS bmed) w
     WHERE f.corrected AND f.orig > 0 AND f.cur > 0 AND abs(f.orig - f.cur) > 0
       AND w.fmed > 0 AND f.orig / w.fmed BETWEEN 0.05 AND 20
       AND (w.bmed IS NULL OR (w.bmed > 0 AND f.orig / w.bmed BETWEEN 0.05 AND 20));

  -- 1) Put the original prices back.
  FOR r IN SELECT * FROM restore LOOP
    d := r.quantity * (r.orig - r.cur);
    UPDATE executions SET price = r.orig WHERE id = r.exec_id;
    UPDATE transactions SET amount_usd = amount_usd + CASE WHEN r.side = 'buy' THEN d ELSE -d END,
           receipt = receipt || jsonb_build_object('price', r.orig, 'price_corrected', false)
     WHERE reference = r.order_id::text AND kind = 'trade';
    UPDATE trading_accounts SET cash_balance = cash_balance + CASE WHEN r.side = 'sell' THEN d ELSE -d END WHERE id = r.account_id;
    UPDATE orders SET checks = (SELECT jsonb_agg(CASE WHEN e->>'name' = 'price_corrected' THEN e || '{"name":"price_correction_reverted","reason":"real price before a crash"}' ELSE e END) FROM jsonb_array_elements(checks) e)
     WHERE id = r.order_id;
    IF r.side = 'sell' THEN
      FOR fee IN SELECT amount_usd FROM transactions WHERE reference = r.order_id::text AND kind = 'fee' AND receipt->>'type' = 'platform_fee_refund' LOOP
        UPDATE orders SET platform_fee_usd = platform_fee_usd + fee.amount_usd WHERE id = r.order_id;
        UPDATE trading_accounts SET cash_balance = cash_balance - fee.amount_usd WHERE id = r.account_id;
        INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
        VALUES (r.user_id, r.account_id, 'fee', -fee.amount_usd, -fee.amount_usd, 'confirmed', r.order_id::text, '{"type":"platform_fee_refund_undone","simulated":true}');
      END LOOP;
      FOR ew IN SELECT wallet_id, -SUM(amount) AS amt FROM e_wallet_entries WHERE order_id = r.order_id AND kind = 'to_trading' AND note LIKE 'Returned to trading cash%' GROUP BY wallet_id LOOP
        IF ew.amt > 0 AND NOT EXISTS (SELECT 1 FROM e_wallet_entries WHERE order_id = r.order_id AND kind = 'from_trading' AND note LIKE 'Put back%') THEN
          UPDATE e_wallets SET balance = balance + ew.amt WHERE id = ew.wallet_id;
          UPDATE trading_accounts SET cash_balance = cash_balance - ew.amt WHERE id = r.account_id;
          INSERT INTO e_wallet_entries (user_id, wallet_id, kind, amount, is_paper, order_id, note)
          VALUES (r.user_id, ew.wallet_id, 'from_trading', ew.amt, true, r.order_id, 'Put back: that trade was real, not a bad price');
          INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
          VALUES (r.user_id, r.account_id, 'transfer', -ew.amt, -ew.amt, 'confirmed', ew.wallet_id::text, jsonb_build_object('e_wallet', 'correction undone', 'order', r.order_id, 'simulated', true));
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  UPDATE orders o2 SET avg_fill_price = x.px, notional_usd = o2.filled_quantity * x.px
    FROM (SELECT order_id, SUM(quantity * price) / NULLIF(SUM(quantity), 0) AS px FROM executions WHERE order_id IN (SELECT order_id FROM restore) GROUP BY order_id) x
   WHERE x.order_id = o2.id AND x.px IS NOT NULL;

  -- 2) Replay each affected coin's history at average cost.
  FOR p IN SELECT DISTINCT account_id, asset_id FROM restore LOOP
    q0 := 0; avg := 0; sum_real := 0;
    FOR ord IN SELECT o3.*, (SELECT MIN(executed_at) FROM executions WHERE order_id = o3.id) AS t FROM orders o3
                WHERE o3.account_id = p.account_id AND o3.asset_id = p.asset_id AND o3.is_paper AND o3.status IN ('filled','partially_filled') AND o3.filled_quantity > 0
                ORDER BY t NULLS FIRST, o3.created_at LOOP
      IF ord.side = 'buy' THEN
        avg := (q0 * avg + ord.filled_quantity * ord.avg_fill_price + ord.fees_usd + COALESCE(ord.platform_fee_usd, 0)) / (q0 + ord.filled_quantity);
        q0 := q0 + ord.filled_quantity;
      ELSE
        real := (ord.avg_fill_price - avg) * ord.filled_quantity - ord.fees_usd - COALESCE(ord.platform_fee_usd, 0);
        q0 := GREATEST(q0 - ord.filled_quantity, 0);
        IF abs(real - ord.realized_pnl) > 0.005 THEN
          IF ord.source = 'agent' AND ord.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + (real - ord.realized_pnl) WHERE id::text = ord.source_ref; END IF;
          UPDATE orders SET realized_pnl = real WHERE id = ord.id;
        END IF;
        sum_real := sum_real + real;
      END IF;
    END LOOP;
    UPDATE positions SET realized_pnl = sum_real,
           avg_cost = CASE WHEN quantity > 0 AND abs(quantity - q0) <= GREATEST(quantity, q0) * 0.001 THEN avg ELSE avg_cost END
     WHERE account_id = p.account_id AND asset_id = p.asset_id;
  END LOOP;
  INSERT INTO system_events (source, level, message, data)
  SELECT 'migration_081', 'warn', 'Wrong corrections undone (real prices before a crash)',
         jsonb_build_object('fills', COUNT(*), 'sells', COUNT(*) FILTER (WHERE side = 'sell'), 'buys', COUNT(*) FILTER (WHERE side = 'buy'), 'coins', COUNT(DISTINCT asset_id))
    FROM restore;
END $$;
