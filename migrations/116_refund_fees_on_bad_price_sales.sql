-- Follow-up to 077/114. A sale at a bad price was charged its trading fee on the bad sale value (ACR: ~$80M at $0.95
-- instead of ~$92 at $0.0000011, so an ~$803k fee). The re-pricing fixed the price and the fake profit but kept that fee,
-- which then showed as an $803k loss. Each re-priced sale's fee is scaled down to the fair price; the difference goes back
-- to paper cash and comes off the loss. Paper money only.
DO $$
DECLARE
  o record; c jsonb; orig numeric; fair numeric; k numeric; refund numeric; n int := 0; total numeric := 0;
BEGIN
  FOR o IN SELECT * FROM orders WHERE is_paper AND side = 'sell' AND fees_usd > 0
             AND checks @> '[{"name":"price_corrected"}]' AND NOT (checks @> '[{"name":"fees_corrected"}]') AND NOT (checks @> '[{"name":"price_correction_reverted"}]') LOOP
    SELECT e INTO c FROM jsonb_array_elements(o.checks) e
     WHERE e->>'name' = 'price_corrected' AND (e->>'message' LIKE 'Bad price: filled%' OR e->>'message' LIKE 'Bad price tick: filled%') LIMIT 1;
    IF c IS NULL THEN CONTINUE; END IF;
    orig := (c->>'original_price')::numeric; fair := (c->>'fair_price')::numeric;
    IF orig IS NULL OR fair IS NULL OR orig <= 0 OR fair <= 0 OR fair >= orig THEN CONTINUE; END IF;
    k := fair / orig;
    refund := o.fees_usd * (1 - k);
    UPDATE executions SET fee_usd = fee_usd * k WHERE order_id = o.id;
    UPDATE orders SET fees_usd = fees_usd * k, realized_pnl = realized_pnl + refund,
           checks = checks || jsonb_build_array(jsonb_build_object('name','fees_corrected','ok',true,
             'message', format('Trading fee was charged on the bad price; $%s refunded.', round(refund, 2)), 'refund', refund))
     WHERE id = o.id;
    UPDATE transactions SET amount_usd = amount_usd - refund WHERE reference = o.id::text AND kind = 'trade';
    UPDATE trading_accounts SET cash_balance = cash_balance + refund WHERE id = o.account_id;
    UPDATE positions SET realized_pnl = realized_pnl + refund WHERE account_id = o.account_id AND asset_id = o.asset_id;
    IF o.source = 'agent' AND o.source_ref IS NOT NULL THEN UPDATE agents SET realized_pnl_usd = realized_pnl_usd + refund WHERE id::text = o.source_ref; END IF;
    IF o.source = 'bot' AND o.source_ref IS NOT NULL THEN UPDATE trading_bots SET pnl_usd = pnl_usd + refund WHERE id::text = o.source_ref; END IF;
    n := n + 1; total := total + refund;
  END LOOP;
  INSERT INTO system_events (source, level, message, data) VALUES ('migration_116', 'warn', 'Fees on bad-price sales refunded', jsonb_build_object('sales', n, 'refunded', total));
END $$;
