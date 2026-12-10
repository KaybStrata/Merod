-- Follow-up to 114. The ACR lot the bot sold at $0.95 had also been BOUGHT at a bad price (~$0.075 when the coin was
-- ~$0.000001), so once the sale was re-priced it showed a ~$800k loss that is just as fake as the profit was.
-- For each sale 114 re-priced: paper buys of the same coin in the same account in the 3 days before it, filled 20×+ above
-- the fair price, are re-priced at that fair price and the overpaid cash comes back. The refund is capped at the loss
-- booked on that sale, and the same amount comes off that loss, so cash, realized P&L and the open position's cost still
-- agree. Paper money only.
DO $$
DECLARE
  o record; b record; c jsonb; fair numeric; over numeric; cap numeric; take numeric; px numeric; total numeric; n int := 0;
BEGIN
  FOR o IN SELECT * FROM orders WHERE is_paper AND side = 'sell' AND realized_pnl < 0
             AND checks @> '[{"name":"price_corrected"}]' AND NOT (checks @> '[{"name":"bad_buys_corrected"}]') LOOP
    SELECT e INTO c FROM jsonb_array_elements(o.checks) e WHERE e->>'name' = 'price_corrected' AND e->>'message' LIKE 'Bad price: filled%' LIMIT 1;
    IF c IS NULL THEN CONTINUE; END IF;
    fair := (c->>'fair_price')::numeric;
    IF fair IS NULL OR fair <= 0 THEN CONTINUE; END IF;
    cap := -o.realized_pnl; total := 0;
    FOR b IN SELECT * FROM orders WHERE is_paper AND side = 'buy' AND status IN ('filled','partially_filled') AND account_id = o.account_id AND asset_id = o.asset_id
               AND filled_quantity > 0 AND avg_fill_price / fair >= 20 AND created_at BETWEEN o.created_at - interval '3 days' AND o.created_at
               AND NOT (checks @> '[{"name":"price_corrected"}]') ORDER BY avg_fill_price DESC LOOP
      EXIT WHEN cap - total < 0.01;
      over := (b.avg_fill_price - fair) * b.filled_quantity;
      take := LEAST(over, cap - total);
      -- If the refund is capped, the buy is re-priced only as far as the cap allows (its numbers stay consistent).
      px := b.avg_fill_price - take / b.filled_quantity;
      over := take;
      UPDATE executions SET price = px WHERE order_id = b.id;
      UPDATE orders SET avg_fill_price = px, notional_usd = filled_quantity * px,
             checks = checks || jsonb_build_array(jsonb_build_object('name','price_corrected','ok',true,
               'message', format('Bad price: bought at $%s but the coin was about $%s. Re-priced; $%s overpaid returned.', b.avg_fill_price, fair, round(over, 2)),
               'original_price', b.avg_fill_price, 'fair_price', fair, 'new_price', px, 'overpaid', over))
       WHERE id = b.id;
      UPDATE transactions SET amount_usd = amount_usd - over, receipt = receipt || jsonb_build_object('price', px, 'original_price', b.avg_fill_price, 'price_corrected', true)
       WHERE reference = b.id::text AND kind = 'trade';
      total := total + over;
    END LOOP;
    UPDATE orders SET checks = checks || '[{"name":"bad_buys_corrected","ok":true}]'::jsonb WHERE id = o.id;
    IF total > 0 THEN
      UPDATE trading_accounts SET cash_balance = cash_balance + total WHERE id = o.account_id;
      UPDATE orders SET realized_pnl = realized_pnl + total WHERE id = o.id;
      UPDATE positions SET realized_pnl = realized_pnl + total WHERE account_id = o.account_id AND asset_id = o.asset_id;
      IF o.source = 'agent' AND o.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + total WHERE id::text = o.source_ref; END IF;
      IF o.source = 'bot' AND o.source_ref IS NOT NULL THEN UPDATE trading_bots SET pnl_usd = pnl_usd + total WHERE id::text = o.source_ref; END IF;
      INSERT INTO system_events (source, level, message, data) VALUES ('migration_115', 'warn', 'Bad-price buys re-priced', jsonb_build_object('sell', o.id, 'overpaid_returned', total, 'loss_before', -cap));
      n := n + 1;
    END IF;
  END LOOP;
  INSERT INTO system_events (source, level, message, data) VALUES ('migration_115', 'warn', 'Bad-price buys behind 114 sales re-priced', jsonb_build_object('sells', n));
END $$;
