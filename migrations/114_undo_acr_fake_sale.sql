-- Undo fake paper profit from coin sales at a bad price that slipped in before 113 (2026-12-10 16:00: a bot sold ACR at
-- $0.95 when it was worth ~$0.000001, booking $73.96M of profit that never existed). 077 only looked at the 24 h around
-- each sale, and those hours were full of the same bad price, so it missed this one.
-- A paper crypto SELL in the last 3 days whose fill is 20×+ above the coin's typical price is re-priced at that typical
-- price. "Typical" = median hourly close over the 3 days before the sale (bad bars were already cleaned by 113), or if
-- there are too few of those, the median over 3 days before to 1 day after.
--   • order, fill and trade record get the fair price (originals kept in orders.checks);
--   • fake profit comes out of paper cash, the position, and the bot's / agent's P&L; platform fee refunded in proportion;
--   • e-wallet money that came from it goes back to paper cash: the profit-rule entries for that sale, then
--     "take profit" moves made after it, as far as the fake profit and the wallet balance allow.
-- Paper money only. Real-money orders are never touched.
DO $$
DECLARE
  r record; fair numeric; nb int; delta numeric; gross_old numeric; gross_new numeric; pfee_old numeric; pfee_new numeric; refund numeric;
  ew record; back numeric; left_ numeric; n int := 0;
BEGIN
  FOR r IN
    SELECT o.id AS order_id, o.account_id, o.asset_id, o.user_id, o.realized_pnl, o.fees_usd, o.platform_fee_usd, o.source, o.source_ref,
           x.id AS exec_id, x.quantity, x.price, x.executed_at, a.symbol
      FROM orders o JOIN executions x ON x.order_id = o.id JOIN assets a ON a.id = o.asset_id
     WHERE o.is_paper AND o.side = 'sell' AND o.status IN ('filled','partially_filled') AND a.asset_class = 'crypto'
       AND x.executed_at > now() - interval '3 days' AND o.realized_pnl > 0
       AND NOT (o.checks @> '[{"name":"price_corrected"}]')
  LOOP
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close), COUNT(*) INTO fair, nb FROM price_bars
     WHERE asset_id = r.asset_id AND timeframe = '1h' AND ts BETWEEN r.executed_at - interval '3 days' AND r.executed_at - interval '1 hour';
    IF nb IS NULL OR nb < 6 THEN
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) INTO fair FROM price_bars
       WHERE asset_id = r.asset_id AND timeframe = '1h' AND ts BETWEEN r.executed_at - interval '3 days' AND r.executed_at + interval '1 day';
    END IF;
    IF fair IS NULL OR fair <= 0 OR r.price / fair < 20 THEN CONTINUE; END IF;

    pfee_old := COALESCE(r.platform_fee_usd, 0);
    gross_old := r.realized_pnl + r.fees_usd + pfee_old;
    gross_new := gross_old + (fair - r.price) * r.quantity;
    pfee_new := CASE WHEN gross_old > 0 AND gross_new > 0 THEN pfee_old * gross_new / gross_old ELSE 0 END;
    refund := pfee_old - pfee_new;
    delta := (fair - r.price) * r.quantity + refund;                          -- negative

    UPDATE executions SET price = fair WHERE id = r.exec_id;
    UPDATE orders SET avg_fill_price = fair, notional_usd = filled_quantity * fair, realized_pnl = realized_pnl + delta,
           platform_fee_usd = pfee_new,
           checks = checks || jsonb_build_array(jsonb_build_object('name','price_corrected','ok',true,
             'message', format('Bad price: filled at $%s but the coin was about $%s. Re-priced; fake profit of $%s removed.', r.price, fair, round(-delta, 2)),
             'original_price', r.price, 'original_realized_pnl', r.realized_pnl, 'fair_price', fair))
     WHERE id = r.order_id;
    UPDATE transactions SET amount_usd = amount_usd + (fair - r.price) * r.quantity,
           receipt = receipt || jsonb_build_object('price', fair, 'original_price', r.price, 'price_corrected', true)
     WHERE reference = r.order_id::text AND kind = 'trade';
    IF refund > 0 THEN
      INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
      VALUES (r.user_id, r.account_id, 'fee', refund, refund, 'confirmed', r.order_id::text, '{"type":"platform_fee_refund","reason":"bad price","simulated":true}');
    END IF;
    UPDATE positions SET realized_pnl = realized_pnl + delta WHERE account_id = r.account_id AND asset_id = r.asset_id;
    UPDATE trading_accounts SET cash_balance = cash_balance + delta WHERE id = r.account_id;
    IF r.source = 'agent' AND r.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + delta WHERE id::text = r.source_ref; END IF;
    IF r.source = 'bot' AND r.source_ref IS NOT NULL THEN UPDATE trading_bots SET pnl_usd = pnl_usd + delta WHERE id::text = r.source_ref; END IF;

    -- E-wallet money that came from the fake profit goes back to paper cash.
    left_ := -delta;
    FOR ew IN
      SELECT e.wallet_id, SUM(e.amount) AS amt, 1 AS pri FROM e_wallet_entries e
       WHERE e.order_id = r.order_id AND e.kind = 'profit' AND e.is_paper GROUP BY e.wallet_id
      UNION ALL
      SELECT e.wallet_id, SUM(e.amount), 2 FROM e_wallet_entries e
       WHERE e.user_id = r.user_id AND e.kind = 'take_profit' AND e.is_paper AND e.created_at >= r.executed_at
         AND (e.source IS NULL OR e.source = r.source OR e.source = 'all') GROUP BY e.wallet_id
      ORDER BY pri
    LOOP
      EXIT WHEN left_ < 0.01;
      SELECT LEAST(ew.amt, left_, GREATEST(balance, 0)) INTO back FROM e_wallets WHERE id = ew.wallet_id;
      IF back IS NOT NULL AND back > 0 THEN
        UPDATE e_wallets SET balance = balance - back WHERE id = ew.wallet_id;
        INSERT INTO e_wallet_entries (user_id, wallet_id, kind, amount, is_paper, order_id, note)
        VALUES (r.user_id, ew.wallet_id, 'to_trading', -back, true, r.order_id, 'Returned to trading cash: that profit came from a bad price');
        UPDATE trading_accounts SET cash_balance = cash_balance + back WHERE id = r.account_id;
        INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
        VALUES (r.user_id, r.account_id, 'transfer', back, back, 'confirmed', ew.wallet_id::text, jsonb_build_object('e_wallet', 'correction', 'order', r.order_id, 'simulated', true));
        left_ := left_ - back;
      END IF;
    END LOOP;

    INSERT INTO system_events (source, level, message, data)
    VALUES ('migration_114', 'warn', 'Paper sell re-priced (bad price)',
            jsonb_build_object('order', r.order_id, 'symbol', r.symbol, 'original_price', r.price, 'fair_price', fair, 'quantity', r.quantity,
                               'profit_removed', -delta, 'e_wallet_returned', -delta - left_));
    n := n + 1;
  END LOOP;
  INSERT INTO system_events (source, level, message, data) VALUES ('migration_114', 'warn', 'Bad-price coin sells re-priced', jsonb_build_object('sells', n));
END $$;
