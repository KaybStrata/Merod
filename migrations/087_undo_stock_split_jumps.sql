-- Paper stock sales at a price that jumped 5×+ overnight with no trading in between (a reverse split or a bad quote —
-- e.g. ABTS $0.08 → $1.51, CIGL $0.43 → $7.83 on 2026-12-07) sold the OLD share count at the NEW price: fake profit.
-- Each such sale (last 30 days, sold at 5×+ its cost AND 5×+ the stock's typical price over the week before) is re-priced
-- to that typical price, i.e. what the shares were really worth. Cash and the trade record move by the difference, then
-- the stock's paper history is replayed so every sale's profit, the position and the bots' P&L agree.
DO $$
DECLARE
  p record; f record; ord record; d numeric; cash_d numeric; q0 numeric; avg numeric; real numeric; sum_real numeric; n int := 0;
BEGIN
  CREATE TEMP TABLE jumps ON COMMIT DROP AS
    SELECT x.id AS exec_id, o.id AS order_id, o.account_id, o.asset_id, x.quantity, x.price, w.wk AS fair
      FROM executions x JOIN orders o ON o.id = x.order_id JOIN assets a ON a.id = o.asset_id
      CROSS JOIN LATERAL (
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS wk FROM price_bars
         WHERE asset_id = o.asset_id AND timeframe = '1h' AND ts > x.executed_at - interval '8 days' AND ts < x.executed_at - interval '1 day') w
     WHERE o.is_paper AND o.side = 'sell' AND a.asset_class IN ('stock','etf') AND o.status IN ('filled','partially_filled')
       AND x.executed_at > now() - interval '30 days' AND o.realized_pnl > 0 AND o.filled_quantity > 0
       AND w.wk > 0 AND x.price / w.wk >= 5
       AND o.avg_fill_price / NULLIF(o.avg_fill_price - o.realized_pnl / o.filled_quantity, 0) >= 5
       AND NOT (o.checks @> '[{"name":"price_corrected"}]');

  FOR p IN SELECT DISTINCT account_id, asset_id FROM jumps LOOP
    cash_d := 0;
    FOR f IN SELECT * FROM jumps WHERE account_id = p.account_id AND asset_id = p.asset_id LOOP
      d := f.quantity * (f.fair - f.price);           -- negative: the sale really brought in less
      cash_d := cash_d + d;
      UPDATE executions SET price = f.fair WHERE id = f.exec_id;
      UPDATE transactions SET amount_usd = amount_usd - d, receipt = receipt || jsonb_build_object('price', f.fair, 'price_corrected', true)
       WHERE reference = f.order_id::text AND kind = 'trade';
      UPDATE orders SET checks = checks || jsonb_build_array(jsonb_build_object('name','price_corrected','ok',true,
               'message', format('Stock split / bad quote: sold at $%s but the shares were worth about $%s. Re-priced.', f.price, f.fair),
               'original_price', f.price, 'fair_price', f.fair))
       WHERE id = f.order_id;
      n := n + 1;
    END LOOP;
    UPDATE orders o2 SET avg_fill_price = x.px, notional_usd = o2.filled_quantity * x.px
      FROM (SELECT order_id, SUM(quantity * price) / NULLIF(SUM(quantity), 0) AS px FROM executions GROUP BY order_id) x
     WHERE x.order_id = o2.id AND o2.id IN (SELECT order_id FROM jumps WHERE account_id = p.account_id AND asset_id = p.asset_id);
    UPDATE trading_accounts SET cash_balance = cash_balance + cash_d WHERE id = p.account_id;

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
    UPDATE positions SET realized_pnl = sum_real,
           avg_cost = CASE WHEN quantity > 0 AND abs(quantity - q0) <= GREATEST(quantity, q0) * 0.001 THEN avg ELSE avg_cost END
     WHERE account_id = p.account_id AND asset_id = p.asset_id;
    INSERT INTO system_events (source, level, message, data)
    VALUES ('migration_087', 'warn', 'Stock split jump re-priced', jsonb_build_object('account', p.account_id, 'asset', p.asset_id, 'cash_change', cash_d, 'realized_now', sum_real));
  END LOOP;
  INSERT INTO system_events (source, level, message, data) VALUES ('migration_087', 'warn', 'Stock split jumps re-priced', jsonb_build_object('fills', n));
END $$;
