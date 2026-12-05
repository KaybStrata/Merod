-- Several bots selling the same coin at the same moment each sold the WHOLE position (paper). Only the first sale had real
-- coins; the rest sold coins that didn't exist, at a cost of $0, so their full price was booked as profit and added to cash.
-- (The engine now never fills a paper sell beyond what's held.) Here, for paper sells in the last 30 days that sold more than
-- was held AND came within 5 s after another sale of the same coin (the race), the extra coins are removed:
--   • the sale keeps only the coins that really existed (fully phantom sales become "rejected", their platform fee refunded),
--   • cash and the trade record lose the extra money,
--   • the coin's history is replayed so every sale's profit, the position and the bots' P&L agree.
DO $$
DECLARE
  p record; ord record; x record; q0 numeric; avg numeric; real numeric; sum_real numeric; keep numeric; excess numeric; cash_d numeric; refund numeric; n int := 0;
BEGIN
  CREATE TEMP TABLE pairs ON COMMIT DROP AS
    SELECT DISTINCT o.account_id, o.asset_id FROM orders o
     WHERE o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.filled_quantity > 0 AND o.updated_at > now() - interval '30 days';
  CREATE TEMP TABLE oversold (order_id uuid, account_id uuid, asset_id uuid, excess numeric, filled numeric) ON COMMIT DROP;

  -- 1) Find the phantom part of each sale (replay quantities, oldest first).
  FOR p IN SELECT * FROM pairs LOOP
    q0 := 0;
    FOR ord IN SELECT o3.id, o3.side, o3.filled_quantity, o3.updated_at, (SELECT MIN(executed_at) FROM executions WHERE order_id=o3.id) AS t FROM orders o3
              WHERE o3.account_id=p.account_id AND o3.asset_id=p.asset_id AND o3.is_paper AND o3.status IN ('filled','partially_filled') AND o3.filled_quantity > 0
              ORDER BY t NULLS FIRST, o3.created_at LOOP
      IF ord.side = 'buy' THEN q0 := q0 + ord.filled_quantity;
      ELSE
        IF ord.filled_quantity > q0 * 1.0001 + 1e-9 AND ord.t > now() - interval '30 days' AND EXISTS (
             SELECT 1 FROM orders s JOIN executions e ON e.order_id=s.id WHERE s.account_id=p.account_id AND s.asset_id=p.asset_id AND s.side='sell' AND s.id <> ord.id
                AND s.is_paper AND e.executed_at BETWEEN ord.t - interval '5 seconds' AND ord.t) THEN
          INSERT INTO oversold VALUES (ord.id, p.account_id, p.asset_id, ord.filled_quantity - q0, ord.filled_quantity);
          q0 := 0;
        ELSE q0 := GREATEST(q0 - ord.filled_quantity, 0);
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  -- 2) Remove the coins that didn't exist.
  FOR x IN SELECT v.*, o.avg_fill_price AS px, o.platform_fee_usd AS fee, o.fees_usd AS xfee, o.status FROM oversold v JOIN orders o ON o.id=v.order_id LOOP
    keep := GREATEST(x.filled - x.excess, 0);
    cash_d := -(x.excess * x.px);
    refund := 0;
    IF keep <= x.filled * 0.0001 THEN
      keep := 0;
      refund := COALESCE(x.fee, 0);
      DELETE FROM executions WHERE order_id = x.order_id;
      DELETE FROM transactions WHERE reference = x.order_id::text AND kind = 'fee';
      UPDATE transactions SET amount = 0, amount_usd = 0, receipt = receipt || jsonb_build_object('phantom_oversell_removed', true)
       WHERE reference = x.order_id::text AND kind = 'trade';
      UPDATE orders SET filled_quantity = 0, notional_usd = 0, platform_fee_usd = 0, status = 'rejected',
             status_reason = 'Undone: sold coins that were already sold by another bot at the same moment',
             checks = checks || jsonb_build_array(jsonb_build_object('name','oversell_corrected','ok',true,'removed_qty',x.excess,'removed_usd',x.excess*x.px))
       WHERE id = x.order_id;
      cash_d := -(x.filled * x.px - COALESCE(x.xfee, 0) - COALESCE(x.fee, 0));
    ELSE
      UPDATE executions SET quantity = quantity * (keep / x.filled) WHERE order_id = x.order_id;
      UPDATE transactions SET amount = -keep, amount_usd = amount_usd - x.excess * x.px, receipt = receipt || jsonb_build_object('phantom_oversell_removed_qty', x.excess)
       WHERE reference = x.order_id::text AND kind = 'trade';
      UPDATE orders SET filled_quantity = keep, notional_usd = keep * x.px,
             checks = checks || jsonb_build_array(jsonb_build_object('name','oversell_corrected','ok',true,'removed_qty',x.excess,'removed_usd',x.excess*x.px))
       WHERE id = x.order_id;
    END IF;
    UPDATE trading_accounts SET cash_balance = cash_balance + cash_d WHERE id = x.account_id;
    n := n + 1;
    INSERT INTO system_events (source, level, message, data)
    VALUES ('migration_086', 'warn', 'Phantom oversell removed', jsonb_build_object('order', x.order_id, 'removed_qty', x.excess, 'kept_qty', keep, 'cash_change', cash_d, 'fee_refunded', refund));
  END LOOP;

  -- 3) Replay each affected coin's profit at average cost.
  FOR p IN SELECT DISTINCT account_id, asset_id FROM oversold LOOP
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
          IF ord.source = 'bot' AND ord.source_ref IS NOT NULL THEN UPDATE trading_bots SET pnl_usd = pnl_usd + (real - ord.realized_pnl) WHERE id::text = ord.source_ref; END IF;
          UPDATE orders SET realized_pnl = real WHERE id = ord.id;
        END IF;
        sum_real := sum_real + real;
      END IF;
    END LOOP;
    -- Fully undone sales: their profit is gone too.
    FOR ord IN SELECT o4.* FROM orders o4 JOIN oversold v ON v.order_id = o4.id WHERE o4.account_id = p.account_id AND o4.asset_id = p.asset_id AND o4.status = 'rejected' AND o4.realized_pnl <> 0 LOOP
      IF ord.source = 'bot' AND ord.source_ref IS NOT NULL THEN UPDATE trading_bots SET pnl_usd = pnl_usd - ord.realized_pnl WHERE id::text = ord.source_ref; END IF;
      IF ord.source = 'agent' AND ord.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd - ord.realized_pnl WHERE id::text = ord.source_ref; END IF;
      UPDATE orders SET realized_pnl = 0 WHERE id = ord.id;
    END LOOP;
    UPDATE positions SET realized_pnl = sum_real,
           avg_cost = CASE WHEN quantity > 0 AND abs(quantity - q0) <= GREATEST(quantity, q0) * 0.001 THEN avg ELSE avg_cost END
     WHERE account_id = p.account_id AND asset_id = p.asset_id;
  END LOOP;
  INSERT INTO system_events (source, level, message, data) VALUES ('migration_086', 'warn', 'Phantom oversells removed', jsonb_build_object('orders', n));
END $$;
