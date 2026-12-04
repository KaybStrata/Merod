-- Refines 077. 077 re-priced every paper sell more than 20× from its 12-hour typical price: right for the bad DEX ticks
-- (8,800×–34,000× off), but it also caught ~900 real meme-coin trades that genuinely moved 20×+ (pumps and rugs).
--  A) Corrections where the price was less than 1,000× off are undone exactly (price, profit, cash, fees, e-wallets).
--  B) For the real bad-tick sells, BUYS of the same coin filled at the same bad prices are re-priced too: the paper
--     dollars they overpaid go back to cash, and the sale that closed the position stops showing that fake loss.
--  C) Corrected orders keep their original time (077 stamped them "now", so they showed up in "last 30 minutes").
DO $$
DECLARE
  o record; c jsonb; orig numeric; fair numeric; orig_real numeric; back numeric; ew record; fee record; b record; over numeric; total_over numeric;
BEGIN
  -- A) Undo the over-corrections.
  FOR o IN SELECT * FROM orders WHERE is_paper AND checks @> '[{"name":"price_corrected"}]' LOOP
    SELECT e INTO c FROM jsonb_array_elements(o.checks) e WHERE e->>'name' = 'price_corrected' LIMIT 1;
    orig := (c->>'original_price')::numeric; fair := (c->>'fair_price')::numeric; orig_real := (c->>'original_realized_pnl')::numeric;
    IF fair IS NULL OR fair <= 0 OR orig / fair >= 1000 OR orig_real IS NULL THEN CONTINUE; END IF;
    back := orig_real - o.realized_pnl;
    UPDATE executions SET price = orig WHERE order_id = o.id;
    UPDATE orders SET avg_fill_price = orig, notional_usd = filled_quantity * orig, realized_pnl = orig_real,
           checks = (SELECT jsonb_agg(CASE WHEN e->>'name' = 'price_corrected' THEN e || '{"name":"price_correction_reverted"}' ELSE e END) FROM jsonb_array_elements(o.checks) e)
     WHERE id = o.id;
    UPDATE transactions SET amount_usd = amount_usd + (orig - fair) * o.filled_quantity, receipt = receipt || jsonb_build_object('price', orig, 'price_corrected', false)
     WHERE reference = o.id::text AND kind = 'trade';
    FOR fee IN SELECT amount_usd FROM transactions WHERE reference = o.id::text AND kind = 'fee' AND receipt->>'type' = 'platform_fee_refund' LOOP
      UPDATE orders SET platform_fee_usd = platform_fee_usd + fee.amount_usd WHERE id = o.id;
      INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
      VALUES (o.user_id, o.account_id, 'fee', -fee.amount_usd, -fee.amount_usd, 'confirmed', o.id::text, '{"type":"platform_fee_refund_undone","simulated":true}');
    END LOOP;
    UPDATE positions SET realized_pnl = realized_pnl + back WHERE account_id = o.account_id AND asset_id = o.asset_id;
    UPDATE trading_accounts SET cash_balance = cash_balance + back WHERE id = o.account_id;
    IF o.source = 'agent' AND o.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + back WHERE id::text = o.source_ref; END IF;
    -- E-wallet money 077 pulled back for this sale goes back into the e-wallet.
    FOR ew IN SELECT wallet_id, -SUM(amount) AS amt FROM e_wallet_entries WHERE order_id = o.id AND kind = 'to_trading' AND note LIKE 'Returned to trading cash%' GROUP BY wallet_id LOOP
      IF ew.amt > 0 THEN
        UPDATE e_wallets SET balance = balance + ew.amt WHERE id = ew.wallet_id;
        UPDATE trading_accounts SET cash_balance = cash_balance - ew.amt WHERE id = o.account_id;
        INSERT INTO e_wallet_entries (user_id, wallet_id, kind, amount, is_paper, order_id, note)
        VALUES (o.user_id, ew.wallet_id, 'from_trading', ew.amt, true, o.id, 'Put back: that trade was real, not a bad price');
        INSERT INTO transactions (user_id, account_id, kind, amount, amount_usd, status, reference, receipt)
        VALUES (o.user_id, o.account_id, 'transfer', -ew.amt, -ew.amt, 'confirmed', ew.wallet_id::text, jsonb_build_object('e_wallet', 'correction undone', 'order', o.id, 'simulated', true));
      END IF;
    END LOOP;
    INSERT INTO system_events (source, level, message, data) VALUES ('migration_078', 'info', 'Correction undone (real price move)', jsonb_build_object('order', o.id, 'restored_pnl', orig_real, 'ratio', round(orig / fair, 1)));
  END LOOP;

  -- B) Bad-price BUYS behind the real bad-tick sells.
  FOR o IN SELECT * FROM orders WHERE is_paper AND side = 'sell' AND checks @> '[{"name":"price_corrected"}]' LOOP
    SELECT e INTO c FROM jsonb_array_elements(o.checks) e WHERE e->>'name' = 'price_corrected' LIMIT 1;
    fair := (c->>'fair_price')::numeric;
    IF fair IS NULL OR fair <= 0 THEN CONTINUE; END IF;
    total_over := 0;
    FOR b IN SELECT * FROM orders WHERE is_paper AND side = 'buy' AND status IN ('filled','partially_filled') AND account_id = o.account_id AND asset_id = o.asset_id
               AND avg_fill_price / fair >= 1000 AND created_at BETWEEN o.created_at - interval '3 days' AND o.created_at
               AND NOT (checks @> '[{"name":"price_corrected"}]') LOOP
      over := (b.avg_fill_price - fair) * b.filled_quantity;
      UPDATE executions SET price = fair WHERE order_id = b.id;
      UPDATE orders SET avg_fill_price = fair, notional_usd = filled_quantity * fair,
             checks = checks || jsonb_build_array(jsonb_build_object('name','price_corrected','ok',true,'message', format('Bad price tick: bought at $%s but the coin was about $%s. Re-priced; $%s overpaid returned.', round(b.avg_fill_price, 6), round(fair, 6), round(over, 2)),
               'original_price', b.avg_fill_price, 'fair_price', fair, 'overpaid', over))
       WHERE id = b.id;
      UPDATE transactions SET amount_usd = amount_usd - over, receipt = receipt || jsonb_build_object('price', fair, 'original_price', b.avg_fill_price, 'price_corrected', true)
       WHERE reference = b.id::text AND kind = 'trade';
      UPDATE trading_accounts SET cash_balance = cash_balance + over WHERE id = o.account_id;
      total_over := total_over + over;
    END LOOP;
    IF total_over > 0 THEN
      -- The loss those overpaid buys caused was booked on this sale: take it off.
      UPDATE orders SET realized_pnl = realized_pnl + total_over WHERE id = o.id;
      UPDATE positions SET realized_pnl = realized_pnl + total_over WHERE account_id = o.account_id AND asset_id = o.asset_id;
      IF o.source = 'agent' AND o.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + total_over WHERE id::text = o.source_ref; END IF;
      INSERT INTO system_events (source, level, message, data) VALUES ('migration_078', 'warn', 'Bad-price buys re-priced', jsonb_build_object('sell', o.id, 'overpaid_returned', total_over));
    END IF;
  END LOOP;

  -- C) Original times back.
  UPDATE orders oo SET updated_at = x.t
    FROM (SELECT order_id, MAX(executed_at) AS t FROM executions GROUP BY order_id) x
   WHERE x.order_id = oo.id AND oo.is_paper AND (oo.checks @> '[{"name":"price_corrected"}]' OR oo.checks @> '[{"name":"price_correction_reverted"}]');
END $$;
