-- 079 again with looser limits for young coins (paper only): a coin needs 12 hours of history instead of 24, and the
-- before/after prices are read 2–36 hours away from the fill instead of 12–36 (bad-tick runs lasted about an hour).
-- Real pumps and rugs are still left alone (they don't return to the old price on both sides).
-- Original 079 notes: 077/078 judged prices against the 12 hours around each trade, which
-- long bad-tick runs could pollute. Here a fill is bad only when its price is 1,000×+ away from ALL of:
--   • the coin's median hourly close over the last 15 days,
--   • the coin's price 12–36 hours BEFORE the fill, and 12–36 hours AFTER it (whichever exist).
-- A bad tick returns to normal on both sides; a real pump or rug does not, so real moves are left alone.
-- 1) Bad fills are re-priced to the coin's real price at the time (before-price, else after-price). Quantities stay;
--    cash moves by the difference (sells: less money in; buys: overpaid money back).
-- 2) Each affected coin's paper history is replayed (average cost, oldest first) so every sale's profit, the position's
--    average cost and its realized P&L agree with the corrected prices.
DO $$
DECLARE
  p record; f record; ord record; d numeric; cash_d numeric; q0 numeric; avg numeric; real numeric; sum_real numeric;
BEGIN
  CREATE TEMP TABLE med15b ON COMMIT DROP AS
    SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m FROM price_bars
     WHERE timeframe = '1h' AND ts > now() - interval '15 days' GROUP BY asset_id HAVING COUNT(*) >= 12;

  CREATE TEMP TABLE badfills2 ON COMMIT DROP AS
    SELECT x.id AS exec_id, o.id AS order_id, o.account_id, o.asset_id, o.side, x.quantity, x.price, COALESCE(w.b, w.a) AS fair
      FROM executions x JOIN orders o ON o.id = x.order_id JOIN assets a ON a.id = o.asset_id JOIN med15b ON med15b.asset_id = o.asset_id
      CROSS JOIN LATERAL (
        SELECT (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) FROM price_bars WHERE asset_id = o.asset_id AND timeframe = '1h'
                 AND ts BETWEEN x.executed_at - interval '36 hours' AND x.executed_at - interval '2 hours') AS b,
               (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) FROM price_bars WHERE asset_id = o.asset_id AND timeframe = '1h'
                 AND ts BETWEEN x.executed_at + interval '2 hours' AND x.executed_at + interval '36 hours') AS a) w
     WHERE o.is_paper AND a.asset_class = 'crypto' AND o.status IN ('filled','partially_filled') AND x.executed_at > now() - interval '30 days'
       AND med15b.m > 0 AND (x.price / med15b.m >= 1000 OR x.price / med15b.m <= 0.001)
       AND (w.b IS NOT NULL OR w.a IS NOT NULL)
       AND (w.b IS NULL OR (w.b > 0 AND (x.price / w.b >= 1000 OR x.price / w.b <= 0.001)))
       AND (w.a IS NULL OR (w.a > 0 AND (x.price / w.a >= 1000 OR x.price / w.a <= 0.001)));

  FOR p IN SELECT DISTINCT account_id, asset_id FROM badfills2 LOOP
    cash_d := 0;
    -- 1) Re-price the bad fills.
    FOR f IN SELECT * FROM badfills2 WHERE account_id = p.account_id AND asset_id = p.asset_id LOOP
      d := f.quantity * (f.fair - f.price);
      cash_d := cash_d + CASE WHEN f.side = 'sell' THEN d ELSE -d END;
      UPDATE executions SET price = f.fair WHERE id = f.exec_id;
      UPDATE transactions SET amount_usd = amount_usd + CASE WHEN f.side = 'buy' THEN d ELSE -d END,
             receipt = receipt || jsonb_build_object('price', f.fair, 'price_corrected', true)
       WHERE reference = f.order_id::text AND kind = 'trade';
      UPDATE orders SET checks = checks || jsonb_build_array(jsonb_build_object('name','price_corrected','ok',true,
               'message', format('Bad price tick: filled at $%s but the coin was about $%s. Re-priced.', f.price, f.fair),
               'original_price', f.price, 'fair_price', f.fair))
       WHERE id = f.order_id AND NOT (checks @> '[{"name":"price_corrected"}]');
    END LOOP;
    UPDATE orders o2 SET avg_fill_price = x.px, notional_usd = o2.filled_quantity * x.px
      FROM (SELECT order_id, SUM(quantity * price) / NULLIF(SUM(quantity), 0) AS px FROM executions GROUP BY order_id) x
     WHERE x.order_id = o2.id AND o2.account_id = p.account_id AND o2.asset_id = p.asset_id AND o2.is_paper AND x.px IS NOT NULL;
    UPDATE trading_accounts SET cash_balance = cash_balance + cash_d WHERE id = p.account_id;

    -- 2) Replay this coin's history at average cost.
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
    INSERT INTO system_events (source, level, message, data)
    VALUES ('migration_080', 'warn', 'Coin history replayed at real prices', jsonb_build_object('account', p.account_id, 'asset', p.asset_id, 'cash_change', cash_d, 'realized_now', sum_real));
  END LOOP;
END $$;
