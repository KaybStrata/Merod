-- ACR was priced $1.0073 (its real price is about $0.0000012) by one bad DEX pool, steadily enough that the 15-minute
-- confirmation accepted it, and the owner's holdings showed $16.7 billion. Now:
--  • a price more than 20x away from the coin's 3-day typical price must hold for 24 hours (10+ updates) before it's accepted;
--  • broken prices are repaired again (the repair itself bypasses the guard), along with today's broken chart bars and records.

CREATE OR REPLACE FUNCTION assets_price_guard() RETURNS trigger AS $$
DECLARE typical NUMERIC;
BEGIN
  IF current_setting('merod.price_repair', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.last_price IS NULL OR OLD.last_price IS NULL OR OLD.last_price <= 0 OR NEW.last_price <= 0
     OR NEW.last_price IS NOT DISTINCT FROM OLD.last_price THEN
    RETURN NEW;
  END IF;
  IF NEW.last_price > OLD.last_price * 20 OR NEW.last_price < OLD.last_price / 20 THEN
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) INTO typical
      FROM price_bars WHERE asset_id = NEW.id AND ts > now() - interval '3 days' AND close > 0;
    -- Coming back to the coin's typical price is always fine.
    IF typical IS NOT NULL AND typical > 0 AND NEW.last_price BETWEEN typical / 5 AND typical * 5 THEN
      NEW.price_hold := NULL; NEW.price_hold_since := NULL; NEW.price_hold_n := 0;
      RETURN NEW;
    END IF;
    IF OLD.price_hold IS NOT NULL AND NEW.last_price BETWEEN OLD.price_hold / 2 AND OLD.price_hold * 2 THEN
      IF now() - OLD.price_hold_since >= interval '24 hours' AND OLD.price_hold_n >= 10 THEN
        NEW.price_hold := NULL; NEW.price_hold_since := NULL; NEW.price_hold_n := 0;
        RETURN NEW;
      END IF;
      NEW.price_hold := OLD.price_hold; NEW.price_hold_since := OLD.price_hold_since; NEW.price_hold_n := OLD.price_hold_n + 1;
    ELSE
      NEW.price_hold := NEW.last_price; NEW.price_hold_since := now(); NEW.price_hold_n := 1;
    END IF;
    NEW.last_price := OLD.last_price; NEW.change_24h := OLD.change_24h; NEW.price_updated_at := OLD.price_updated_at;
  ELSE
    -- A normal-sized move: clear any pending jump.
    NEW.price_hold := NULL; NEW.price_hold_since := NULL; NEW.price_hold_n := 0;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

SET LOCAL merod.price_repair = 'on';
WITH med AS (
  SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m
    FROM price_bars WHERE ts > now() - interval '3 days' AND timeframe IN ('5m','1h') AND close > 0 GROUP BY asset_id HAVING count(*) >= 5),
fixed AS (
  UPDATE assets a SET last_price = med.m, price_source = 'repaired', price_updated_at = now(), price_hold = NULL, price_hold_since = NULL, price_hold_n = 0
    FROM med WHERE a.id = med.asset_id AND a.last_price > 0 AND (a.last_price > med.m * 20 OR a.last_price < med.m / 20)
  RETURNING a.symbol)
INSERT INTO system_events (source, level, message, data)
SELECT 'prices', 'warn', 'Repaired broken prices (strict)', jsonb_build_object('assets', jsonb_agg(fixed.symbol)) FROM fixed HAVING count(*) > 0;
SET LOCAL merod.price_repair = 'off';

DELETE FROM price_bars b USING (
  SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m
    FROM price_bars WHERE ts > now() - interval '3 days' AND timeframe IN ('5m','1h') AND close > 0 GROUP BY asset_id HAVING count(*) >= 5) med
 WHERE b.asset_id = med.asset_id AND b.ts > now() - interval '2 days' AND (b.close > med.m * 20 OR b.close < med.m / 20);

DELETE FROM portfolio_snapshots s USING (
  SELECT user_id, is_paper, percentile_cont(0.5) WITHIN GROUP (ORDER BY total_value) AS m
    FROM portfolio_snapshots WHERE ts > now() - interval '7 days' GROUP BY user_id, is_paper HAVING count(*) >= 5) med
 WHERE s.user_id = med.user_id AND s.is_paper = med.is_paper AND s.ts > now() - interval '2 days' AND med.m > 0 AND s.total_value > med.m * 20;
