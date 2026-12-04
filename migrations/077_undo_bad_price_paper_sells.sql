-- Undo fake paper profits from bad DEX price ticks (2026-12-03: MU sold at $25,345,075 when it was ~$730, ANTx, ZEC,
-- JitoSOL, HYPE likewise). A paper SELL whose fill price is more than 20× away from the coin's typical price at that time
-- (median of hourly closes from 12 h before to 12 h after) is re-priced at that typical price:
--   • the order, its fill and its trade record get the fair price; the original numbers are kept in orders.checks;
--   • the fake profit comes back out of paper cash and the position's realized P&L;
--   • a platform fee charged on the fake profit is refunded in proportion;
--   • profit that was channelled into e-wallets from that sale goes back to paper cash (as far as the e-wallet still holds it).
-- Paper money only. Real-money orders are never touched.
DO $$
DECLARE
  r record; fair numeric; delta numeric; gross_old numeric; gross_new numeric; pfee_old numeric; pfee_new numeric; refund numeric; ew record; back numeric;
BEGIN
  FOR r IN
    SELECT o.id AS order_id, o.account_id, o.asset_id, o.user_id, o.realized_pnl, o.fees_usd, o.platform_fee_usd, o.source, o.source_ref,
           x.id AS exec_id, x.quantity, x.price, x.executed_at
      FROM orders o JOIN executions x ON x.order_id = o.id JOIN assets a ON a.id = o.asset_id
     WHERE o.is_paper AND o.side = 'sell' AND o.status IN ('filled','partially_filled') AND a.asset_class = 'crypto'
       AND x.executed_at > now() - interval '10 days' AND NOT (o.checks @> '[{"name":"price_corrected"}]')
  LOOP
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) INTO fair FROM price_bars
     WHERE asset_id = r.asset_id AND timeframe = '1h' AND ts BETWEEN r.executed_at - interval '12 hours' AND r.executed_at + interval '12 hours';
    IF fair IS NULL OR fair <= 0 OR (r.price / fair <= 20 AND r.price / fair >= 0.05) THEN CONTINUE; END IF;
    -- Only the hugely-too-high sells (fake profit). Too-low sells are left alone (they only cost paper money).
    IF r.price / fair < 0.05 THEN CONTINUE; END IF;

    pfee_old := COALESCE(r.platform_fee_usd, 0);
    gross_old := r.realized_pnl + r.fees_usd + pfee_old;                      -- (price − avg cost) × qty
    gross_new := gross_old + (fair - r.price) * r.quantity;                   -- (fair − avg cost) × qty
    pfee_new := CASE WHEN gross_old > 0 AND gross_new > 0 THEN pfee_old * gross_new / gross_old ELSE 0 END;
    refund := pfee_old - pfee_new;
    delta := (fair - r.price) * r.quantity + refund;                          -- change in cash and in realized P&L (negative)

    UPDATE executions SET price = fair WHERE id = r.exec_id;
    UPDATE orders SET avg_fill_price = fair, notional_usd = filled_quantity * fair, realized_pnl = realized_pnl + delta,
           platform_fee_usd = pfee_new, updated_at = now(),
           checks = checks || jsonb_build_array(jsonb_build_object('name','price_corrected','ok',true,
             'message', format('Bad price tick: filled at $%s but the coin was about $%s. Re-priced; fake profit of $%s removed.', round(r.price, 6), round(fair, 6), round(-delta, 2)),
             'original_price', r.price, 'original_realized_pnl', r.realized_pnl, 'fair_price', fair))
     WHERE id = r.order_id;
    UPDATE transactions SET amount_usd = amount_usd + (fair - r.price) * r.quantity,
           receipt = receipt || jsonb_build_object('price', fair, 'original_price', r.price, 'price_corrected', true)
     WHERE reference = r.order_id::text AND kind = 'trade';
    IF refund > 0 THEN
      INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
      VALUES (r.user_id, r.account_id, 'fee', refund, refund, 'confirmed', r.order_id::text, '{"type":"platform_fee_refund","reason":"bad price tick","simulated":true}');
    END IF;
    UPDATE positions SET realized_pnl = realized_pnl + delta WHERE account_id = r.account_id AND asset_id = r.asset_id;
    UPDATE trading_accounts SET cash_balance = cash_balance + delta WHERE id = r.account_id;
    IF r.source = 'agent' AND r.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + delta WHERE id::text = r.source_ref; END IF;

    -- E-wallet profit channelled from this sale goes back to paper cash.
    FOR ew IN SELECT e.wallet_id, SUM(e.amount) AS amt FROM e_wallet_entries e WHERE e.order_id = r.order_id AND e.kind = 'profit' AND e.is_paper GROUP BY e.wallet_id LOOP
      SELECT LEAST(ew.amt, GREATEST(balance, 0)) INTO back FROM e_wallets WHERE id = ew.wallet_id;
      IF back IS NOT NULL AND back > 0 THEN
        UPDATE e_wallets SET balance = balance - back WHERE id = ew.wallet_id;
        INSERT INTO e_wallet_entries (user_id, wallet_id, kind, amount, is_paper, order_id, note)
        VALUES (r.user_id, ew.wallet_id, 'to_trading', -back, true, r.order_id, 'Returned to trading cash: that profit came from a bad price tick');
        UPDATE trading_accounts SET cash_balance = cash_balance + back WHERE id = r.account_id;
        INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
        VALUES (r.user_id, r.account_id, 'transfer', back, back, 'confirmed', ew.wallet_id::text, jsonb_build_object('e_wallet', 'correction', 'order', r.order_id, 'simulated', true));
      END IF;
    END LOOP;

    -- (audit_logs is hash-chained by the app, so this note goes to system_events; the order keeps the originals in checks.)
    INSERT INTO system_events (source, level, message, data)
    VALUES ('migration_077', 'warn', 'Paper sell re-priced (bad price tick)',
            jsonb_build_object('order', r.order_id, 'user', r.user_id, 'original_price', r.price, 'fair_price', fair, 'quantity', r.quantity, 'profit_removed', -delta));
  END LOOP;
END $$;

-- The bad ticks themselves: remove candles more than 20× above the coin's typical hourly close of the past week, so charts
-- don't show spikes to millions. Real prices refill them.
WITH med AS (
  SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m FROM price_bars
   WHERE timeframe = '1h' AND ts > now() - interval '7 days' AND source = 'dexscreener' GROUP BY asset_id HAVING COUNT(*) >= 12
)
DELETE FROM price_bars b USING med
 WHERE b.asset_id = med.asset_id AND med.m > 0 AND b.ts > now() - interval '10 days' AND b.high > med.m * 20;
